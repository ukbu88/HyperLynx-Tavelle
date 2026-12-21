import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { intelligenceMessages, intelligenceSessions, type TavelleDb } from "@tavelle/db";
import {
  IntelligenceMessageSchema,
  IntelligenceOps,
  IntelligenceSessionSummarySchema,
  IntelligenceTurnInputSchema,
  IntelligenceTurnResponseSchema,
  type IntelligenceCitation,
  type IntelligenceStreamEvent,
  type IntelligenceTurnInput,
  type IntelligenceUiAction,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { newId } from "../../lib/ids.js";
import { guardBusiness } from "../../middleware/guards.js";
import { resolveIntelligenceContext } from "./context.js";
import { runIntelligenceTurn } from "./gemini.js";

type AppContext = Context<{ Bindings: Env; Variables: AppVariables }>;

export const intelligenceRoutes = new Hono<{
  Bindings: Env;
  Variables: AppVariables;
}>();

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function summarizeSessionPreview(raw: string): string {
  const withoutBlocks = raw.replace(/```[\s\S]*?```/g, " ");
  const clean = withoutBlocks
    .replace(/[*_`>#~]+/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > 110 ? `${clean.slice(0, 107).trimEnd()}…` : clean;
}

/** List recent Tavelle Intelligence sessions for the current staff user + business. */
intelligenceRoutes.get("/intelligence/sessions", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);

  const db = getDb(c.env);
  const rows = await db
    .select()
    .from(intelligenceSessions)
    .where(
      and(
        eq(intelligenceSessions.orgId, guard.tenant.orgId),
        eq(intelligenceSessions.businessId, guard.tenant.businessId),
        eq(intelligenceSessions.userId, guard.tenant.actorUserId),
      ),
    )
    .orderBy(desc(intelligenceSessions.updatedAt))
    .limit(50)
    .all();

  const metaBySession = new Map<string, { messageCount: number; preview?: string }>();
  if (rows.length > 0) {
    const msgs = await db
      .select({
        sessionId: intelligenceMessages.sessionId,
        content: intelligenceMessages.content,
      })
      .from(intelligenceMessages)
      .where(inArray(intelligenceMessages.sessionId, rows.map((r) => r.id)))
      .orderBy(desc(intelligenceMessages.createdAt))
      .all();

    for (const m of msgs) {
      const cur = metaBySession.get(m.sessionId);
      if (!cur) {
        const preview = summarizeSessionPreview(m.content);
        metaBySession.set(m.sessionId, {
          messageCount: 1,
          ...(preview ? { preview } : {}),
        });
      } else {
        cur.messageCount += 1;
        if (!cur.preview) {
          const preview = summarizeSessionPreview(m.content);
          if (preview) cur.preview = preview;
        }
      }
    }
  }

  return c.json({
    op: IntelligenceOps.listSessions,
    sessions: rows.map((s) => {
      const meta = metaBySession.get(s.id);
      return IntelligenceSessionSummarySchema.parse({
        id: s.id,
        title: s.title,
        updatedAt: s.updatedAt.toISOString(),
        messageCount: meta?.messageCount ?? 0,
        ...(meta?.preview ? { preview: meta.preview } : {}),
      });
    }),
  });
});

/** Load messages for one owned intelligence session. */
intelligenceRoutes.get("/intelligence/sessions/:id", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);

  const db = getDb(c.env);
  const sess = await db
    .select()
    .from(intelligenceSessions)
    .where(
      and(
        eq(intelligenceSessions.id, c.req.param("id")),
        eq(intelligenceSessions.orgId, guard.tenant.orgId),
        eq(intelligenceSessions.businessId, guard.tenant.businessId),
        eq(intelligenceSessions.userId, guard.tenant.actorUserId),
      ),
    )
    .get();
  if (!sess) return c.json({ error: "not_found" }, 404);

  const msgs = await db
    .select()
    .from(intelligenceMessages)
    .where(eq(intelligenceMessages.sessionId, sess.id))
    .orderBy(asc(intelligenceMessages.createdAt))
    .limit(100)
    .all();

  return c.json({
    op: IntelligenceOps.getSession,
    session: IntelligenceSessionSummarySchema.parse({
      id: sess.id,
      title: sess.title,
      updatedAt: sess.updatedAt.toISOString(),
    }),
    messages: msgs.map((m) =>
      IntelligenceMessageSchema.parse({
        id: m.id,
        role: m.role as "user" | "assistant",
        content: m.content,
        citations: parseJsonArray<IntelligenceCitation>(m.citationsJson),
        uiActions: parseJsonArray<IntelligenceUiAction>(m.uiActionsJson),
        usedTools: parseJsonArray<string>(m.usedToolsJson),
        createdAt: m.createdAt.toISOString(),
      }),
    ),
  });
});

/** Delete an owned intelligence session. */
intelligenceRoutes.delete("/intelligence/sessions/:id", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);

  const db = getDb(c.env);
  const deleted = await db
    .delete(intelligenceSessions)
    .where(
      and(
        eq(intelligenceSessions.id, c.req.param("id")),
        eq(intelligenceSessions.orgId, guard.tenant.orgId),
        eq(intelligenceSessions.businessId, guard.tenant.businessId),
        eq(intelligenceSessions.userId, guard.tenant.actorUserId),
      ),
    )
    .returning({ id: intelligenceSessions.id })
    .get();
  if (!deleted) return c.json({ error: "not_found" }, 404);
  return c.json({ op: IntelligenceOps.deleteSession, id: deleted.id });
});

async function prepareTurn(c: AppContext) {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return { errorRes: c.json(guard.body, guard.status) };
  const sessionUser = c.get("sessionUser");
  if (!sessionUser) return { errorRes: c.json({ error: "unauthorized" }, 401) };

  const parsed = IntelligenceTurnInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return {
      errorRes: c.json(
        {
          error: "invalid_body",
          message: parsed.error.issues[0]?.message ?? "Check your question and try again.",
        },
        400,
      ),
    };
  }

  const db = getDb(c.env);
  const ctx = await resolveIntelligenceContext(
    db,
    guard.tenant,
    sessionUser,
    parsed.data.uiContext,
  );
  if (!ctx) return { errorRes: c.json({ error: "no_active_business" }, 400) };

  let sessionId = parsed.data.sessionId;
  let sessionTitle = parsed.data.message.slice(0, 64);
  const now = new Date();

  if (sessionId) {
    const existing = await db
      .select()
      .from(intelligenceSessions)
      .where(
        and(
          eq(intelligenceSessions.id, sessionId),
          eq(intelligenceSessions.orgId, guard.tenant.orgId),
          eq(intelligenceSessions.businessId, guard.tenant.businessId),
          eq(intelligenceSessions.userId, guard.tenant.actorUserId),
        ),
      )
      .get();
    if (!existing) return { errorRes: c.json({ error: "not_found" }, 404) };
    sessionTitle = existing.title;
  } else {
    sessionId = newId();
    await db.insert(intelligenceSessions).values({
      id: sessionId,
      orgId: guard.tenant.orgId,
      businessId: guard.tenant.businessId,
      userId: guard.tenant.actorUserId,
      title: sessionTitle,
      createdAt: now,
      updatedAt: now,
    });
  }

  const priorRows = await db
    .select()
    .from(intelligenceMessages)
    .where(eq(intelligenceMessages.sessionId, sessionId))
    .orderBy(asc(intelligenceMessages.createdAt))
    .limit(20)
    .all();

  const attachment =
    parsed.data.imageBase64 && parsed.data.imageMimeType
      ? { base64: parsed.data.imageBase64, mimeType: parsed.data.imageMimeType }
      : undefined;

  return {
    db,
    orgId: guard.tenant.orgId,
    ctx,
    parsedData: parsed.data,
    sessionId,
    sessionTitle,
    priorRows,
    attachment,
  };
}

async function persistTurn(
  db: TavelleDb,
  orgId: string,
  sessionId: string,
  parsedData: IntelligenceTurnInput,
  result: {
    reply: string;
    citations: IntelligenceCitation[];
    uiActions: IntelligenceUiAction[];
    usedTools: string[];
  },
) {
  const userMsgAt = new Date();
  const assistantMsgAt = new Date(userMsgAt.getTime() + 1);
  await db.insert(intelligenceMessages).values([
    {
      id: newId(),
      sessionId,
      orgId,
      role: "user",
      content: parsedData.message,
      uiContextJson: parsedData.uiContext ? JSON.stringify(parsedData.uiContext) : null,
      citationsJson: null,
      uiActionsJson: null,
      usedToolsJson: null,
      createdAt: userMsgAt,
    },
    {
      id: newId(),
      sessionId,
      orgId,
      role: "assistant",
      content: result.reply,
      uiContextJson: null,
      citationsJson: JSON.stringify(result.citations),
      uiActionsJson: JSON.stringify(result.uiActions),
      usedToolsJson: JSON.stringify(result.usedTools),
      createdAt: assistantMsgAt,
    },
  ]);

  await db
    .update(intelligenceSessions)
    .set({ updatedAt: assistantMsgAt })
    .where(eq(intelligenceSessions.id, sessionId));
}

/** Execute a conversational Tavelle Intelligence turn. */
intelligenceRoutes.post("/intelligence/turn", async (c) => {
  const prep = await prepareTurn(c);
  if ("errorRes" in prep) return prep.errorRes;

  const result = await runIntelligenceTurn({
    env: c.env,
    db: prep.db,
    ctx: prep.ctx,
    history: prep.priorRows.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    })),
    userMessage: prep.parsedData.message,
    attachment: prep.attachment,
  });

  if (!result.ok) {
    return c.json({ error: "intelligence_error", message: result.error }, result.status as 502 | 503);
  }

  await persistTurn(prep.db, prep.orgId, prep.sessionId, prep.parsedData, result);

  return c.json(
    IntelligenceTurnResponseSchema.parse({
      op: IntelligenceOps.turn,
      sessionId: prep.sessionId,
      sessionTitle: prep.sessionTitle,
      reply: result.reply,
      citations: result.citations,
      uiActions: result.uiActions,
      usedTools: result.usedTools,
      model: result.model,
    }),
  );
});

/** Stream a Tavelle Intelligence turn as Server-Sent Events (status, text deltas, ui_action, done/error). */
intelligenceRoutes.post("/intelligence/turn/stream", async (c) => {
  const prep = await prepareTurn(c);
  if ("errorRes" in prep) return prep.errorRes;

  const encoder = new TextEncoder();
  const signal = c.req.raw.signal;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: IntelligenceStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        const result = await runIntelligenceTurn({
          env: c.env,
          db: prep.db,
          ctx: prep.ctx,
          history: prep.priorRows.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          })),
          userMessage: prep.parsedData.message,
          attachment: prep.attachment,
          signal,
          onEvent: (ev) => send(ev),
        });

        if (!result.ok) {
          send({ type: "error", message: result.error });
          return;
        }

        await persistTurn(prep.db, prep.orgId, prep.sessionId, prep.parsedData, result);

        send({
          type: "done",
          sessionId: prep.sessionId,
          sessionTitle: prep.sessionTitle,
          reply: result.reply,
          citations: result.citations,
          uiActions: result.uiActions,
          usedTools: result.usedTools,
          model: result.model,
        });
      } catch (err) {
        if (!signal.aborted) {
          console.error("intelligence_stream_error", err);
          send({ type: "error", message: "Stream interrupted while generating response." });
        }
      } finally {
        if (!closed) {
          try {
            controller.close();
          } catch {
            // Stream already closed by client abort.
          }
          closed = true;
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
});
