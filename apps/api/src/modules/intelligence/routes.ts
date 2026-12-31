import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import {
  businesses,
  intelligenceMessages,
  intelligenceSessions,
  pushSubscriptions,
  type TavelleDb,
} from "@tavelle/db";
import {
  AgentMemoryCreateInputSchema,
  AgentMemoryUpdateInputSchema,
  AgentReminderCreateInputSchema,
  AgentReminderUpdateInputSchema,
  IntelligenceMessageSchema,
  IntelligenceOps,
  IntelligenceSessionSummarySchema,
  IntelligenceTurnInputSchema,
  IntelligenceTurnResponseSchema,
  PortalNotificationSchema,
  PushSubscribeInputSchema,
  PushUnsubscribeInputSchema,
  StaffNotificationPrefsUpdateSchema,
  type AgentProposalStatus,
  type IntelligenceCitation,
  type IntelligenceStreamEvent,
  type IntelligenceTurnInput,
  type IntelligenceUiAction,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { newId } from "../../lib/ids.js";
import { guardBusiness } from "../../middleware/guards.js";
import { requireSessionUser } from "../../middleware/session.js";
import { sendTransactionalEmail } from "../identity/email.js";
import { listAccountsForUser } from "../portal/service.js";
import {
  latestNotificationFor,
  removePushSubscription,
  savePushSubscription,
} from "../portal/notify.js";
import { resolveIntelligenceContext } from "./context.js";
import { runIntelligenceTurn } from "./gemini.js";
import {
  deleteUserMemory,
  listUserMemories,
  updateUserMemory,
  upsertUserMemory,
} from "./memory.js";
import {
  createStaffNotification,
  getOrDefaultPrefs,
  latestStaffNotificationForUser,
  listStaffNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  updatePrefs,
} from "./notifications.js";
import {
  approveAndExecuteProposal,
  dismissProposal,
  listProposals,
} from "./proposals.js";
import {
  createReminder,
  deleteReminder,
  listReminders,
  updateReminder,
} from "./reminders.js";
import { processAgentWatcher } from "./watcher.js";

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
    sessionId: prep.sessionId,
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
          sessionId: prep.sessionId,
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

/* ——— Persistent per-user memories ——— */

intelligenceRoutes.get("/intelligence/memories", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const memories = await listUserMemories(getDb(c.env), {
    orgId: guard.tenant.orgId,
    userId: guard.tenant.actorUserId,
    businessId: guard.tenant.businessId,
    limit: 100,
  });
  return c.json({ op: IntelligenceOps.listMemories, memories });
});

intelligenceRoutes.post("/intelligence/memories", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = AgentMemoryCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid memory." },
      400,
    );
  }
  const memory = await upsertUserMemory(getDb(c.env), {
    orgId: guard.tenant.orgId,
    userId: guard.tenant.actorUserId,
    businessId: guard.tenant.businessId,
    input: parsed.data,
    source: "user",
  });
  return c.json({ op: IntelligenceOps.createMemory, memory }, 201);
});

intelligenceRoutes.patch("/intelligence/memories/:id", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = AgentMemoryUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body" }, 400);
  }
  const memory = await updateUserMemory(getDb(c.env), {
    orgId: guard.tenant.orgId,
    userId: guard.tenant.actorUserId,
    id: c.req.param("id"),
    patch: parsed.data,
  });
  if (!memory) return c.json({ error: "not_found" }, 404);
  return c.json({ op: IntelligenceOps.updateMemory, memory });
});

intelligenceRoutes.delete("/intelligence/memories/:id", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const deleted = await deleteUserMemory(getDb(c.env), {
    orgId: guard.tenant.orgId,
    userId: guard.tenant.actorUserId,
    id: c.req.param("id"),
  });
  if (!deleted) return c.json({ error: "not_found" }, 404);
  return c.json({ op: IntelligenceOps.deleteMemory, id: c.req.param("id") });
});

/* ——— Inline action proposals (ask before acting) ——— */

intelligenceRoutes.get("/intelligence/proposals", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const sessionId = c.req.query("sessionId") || undefined;
  const status = c.req.query("status") as AgentProposalStatus | undefined;
  const proposals = await listProposals(getDb(c.env), guard.tenant, {
    sessionId,
    status,
  });
  return c.json({ op: IntelligenceOps.listProposals, proposals });
});

intelligenceRoutes.post("/intelligence/proposals/:id/approve", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const res = await approveAndExecuteProposal(
    c.env,
    getDb(c.env),
    guard.tenant,
    c.req.param("id"),
  );
  if (!res.ok) {
    return c.json(
      {
        error: "proposal_failed",
        message: res.error,
        ...(res.proposal ? { proposal: res.proposal } : {}),
      },
      res.status,
    );
  }
  return c.json({ op: IntelligenceOps.approveProposal, proposal: res.proposal });
});

intelligenceRoutes.post("/intelligence/proposals/:id/dismiss", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const res = await dismissProposal(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!res.ok) return c.json({ error: "proposal_rejected", message: res.error }, res.status);
  return c.json({ op: IntelligenceOps.dismissProposal, proposal: res.proposal });
});

/* ——— Personal reminders ——— */

intelligenceRoutes.get("/intelligence/reminders", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const statusParam = c.req.query("status") as
    | "open"
    | "pending"
    | "notified"
    | "done"
    | "dismissed"
    | "all"
    | undefined;
  const reminders = await listReminders(getDb(c.env), {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
    status: statusParam ?? "all",
  });
  return c.json({ op: IntelligenceOps.listReminders, reminders });
});

intelligenceRoutes.post("/intelligence/reminders", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = AgentReminderCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid reminder." },
      400,
    );
  }
  const res = await createReminder(getDb(c.env), {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
    input: parsed.data,
  });
  if (!res.ok) return c.json({ error: "invalid_due_at", message: res.error }, 400);
  return c.json({ op: IntelligenceOps.createReminder, reminder: res.reminder }, 201);
});

intelligenceRoutes.patch("/intelligence/reminders/:id", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = AgentReminderUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body" }, 400);
  }
  const res = await updateReminder(getDb(c.env), {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
    id: c.req.param("id"),
    input: parsed.data,
  });
  if (!res.ok) return c.json({ error: "reminder_error", message: res.error }, res.status);
  return c.json({ op: IntelligenceOps.updateReminder, reminder: res.reminder });
});

intelligenceRoutes.delete("/intelligence/reminders/:id", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const deleted = await deleteReminder(getDb(c.env), {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
    id: c.req.param("id"),
  });
  if (!deleted) return c.json({ error: "not_found" }, 404);
  return c.json({ op: IntelligenceOps.deleteReminder, id: c.req.param("id") });
});

/* ——— Staff notifications, Web Push & proactive watcher ——— */

intelligenceRoutes.get("/notifications/push/key", (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const publicKey = c.env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = c.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const ready = Boolean(publicKey && privateKey);
  return c.json({ publicKey: ready ? publicKey : null });
});

intelligenceRoutes.post("/notifications/push/subscribe", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PushSubscribeInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  }
  await savePushSubscription(getDb(c.env), user.id, parsed.data);
  return c.json({ ok: true }, 201);
});

intelligenceRoutes.post("/notifications/push/unsubscribe", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PushUnsubscribeInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  await removePushSubscription(getDb(c.env), user.id, parsed.data.endpoint);
  return c.json({ ok: true });
});

intelligenceRoutes.post("/notifications/push/test", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const sessionUser = requireSessionUser(c);
  if (!sessionUser) return c.json({ error: "unauthorized" }, 401);

  const rawBody = await c.req.json().catch(() => ({}));
  const includeEmail =
    rawBody && typeof rawBody === "object" && "includeEmail" in rawBody
      ? Boolean((rawBody as { includeEmail?: unknown }).includeEmail)
      : true;

  const db = getDb(c.env);
  const [subRow, business] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)` })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, guard.tenant.actorUserId))
      .get(),
    db
      .select({ name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, guard.tenant.businessId))
      .get(),
  ]);
  const subCount = Number(subRow?.count ?? 0);
  const businessName = business?.name ?? "Tavelle";

  const created = await createStaffNotification(db, c.env, {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
    kind: "new_lead",
    dedupeKey: null,
    title: "[Tavelle] Instant lead alerts are active",
    body: `Test push from ${businessName} — website leads now alert immediately.`,
    href: "/app",
    allowPush: true,
    urgency: "high",
  });

  let emailResult: "sent" | "logged" | "undelivered" | "skipped" = "skipped";
  if (includeEmail && sessionUser.email) {
    const origin = (c.env.BETTER_AUTH_URL || new URL(c.req.url).origin).replace(/\/$/, "");
    const fromName = businessName === "Tavelle" ? "Tavelle" : `${businessName} via Tavelle`;
    emailResult = await sendTransactionalEmail(c.env, {
      to: sessionUser.email,
      fromName,
      subject: "[Tavelle] Test lead notification",
      text: `Instant lead alerts are active for ${businessName}.\n\nNew website leads will trigger both an email and a push notification straight away.\n\nOpen Tavelle: ${origin}/app\n`,
    }).catch(() => "undelivered" as const);
  }

  return c.json({
    ok: true,
    vapidConfigured: Boolean(
      c.env.VAPID_PUBLIC_KEY?.trim() && c.env.VAPID_PRIVATE_KEY?.trim(),
    ),
    subscriptions: subCount,
    pushed: created.pushedCount ?? (created.pushed ? 1 : 0),
    emailed: emailResult === "sent",
    notificationId: created.notificationId,
  });
});

/** Zero-payload Service Worker fetch: staff alert first, then portal fallback. */
intelligenceRoutes.get("/notifications/latest", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const db = getDb(c.env);
  const staffLatest = await latestStaffNotificationForUser(db, user.id);
  if (staffLatest) {
    return c.json({ notification: PortalNotificationSchema.parse(staffLatest) });
  }
  const accounts = await listAccountsForUser(db, user.id);
  const portalLatest = await latestNotificationFor(db, accounts);
  return c.json({
    notification: portalLatest ? PortalNotificationSchema.parse(portalLatest) : null,
  });
});

intelligenceRoutes.get("/notifications", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const data = await listStaffNotifications(getDb(c.env), {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
  });
  return c.json({ op: IntelligenceOps.listNotifications, ...data });
});

intelligenceRoutes.post("/notifications/:id/read", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const ok = await markNotificationRead(getDb(c.env), user.id, c.req.param("id"));
  if (!ok) return c.json({ error: "not_found" }, 404);
  return c.json({ op: IntelligenceOps.markNotificationRead, id: c.req.param("id") });
});

intelligenceRoutes.post("/notifications/read-all", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const count = await markAllNotificationsRead(getDb(c.env), {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
  });
  return c.json({ op: IntelligenceOps.markAllNotificationsRead, count });
});

intelligenceRoutes.get("/notifications/prefs", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const prefs = await getOrDefaultPrefs(getDb(c.env), user.id);
  return c.json({ op: IntelligenceOps.getNotificationPrefs, prefs });
});

intelligenceRoutes.patch("/notifications/prefs", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = StaffNotificationPrefsUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const prefs = await updatePrefs(getDb(c.env), user.id, parsed.data);
  return c.json({ op: IntelligenceOps.updateNotificationPrefs, prefs });
});

intelligenceRoutes.post("/notifications/check-now", async (c) => {
  const guard = guardBusiness(c, { permission: "member:read" });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const summary = await processAgentWatcher(c.env, db, {
    onlyUserId: guard.tenant.actorUserId,
    onlyBusinessId: guard.tenant.businessId,
  });
  const data = await listStaffNotifications(db, {
    orgId: guard.tenant.orgId,
    businessId: guard.tenant.businessId,
    userId: guard.tenant.actorUserId,
  });
  return c.json({
    op: IntelligenceOps.checkNotificationsNow,
    summary,
    ...data,
  });
});
