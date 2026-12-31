import {
  MessageOps,
  MessageSchema,
  MessageSendInputSchema,
  MessageTurnIntoInputSchema,
  MessageUpdateInputSchema,
  messageTitle,
} from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { resolvePublicOrigin } from "../../../lib/origin.js";
import { requireSessionUser } from "../../../middleware/session.js";
import { hasModule } from "../../../middleware/tenant.js";
import { recordActivity } from "../../activity/service.js";
import { can } from "../../permissions/can.js";
import { listFinalInvoicesDue } from "../../projects/service.js";
import { listUnpaidInvoices } from "../billing.js";
import { listDepositsToInvoice } from "../journey.js";
import { markMessagesSeen, processUnseenMessageNudges } from "../message-nudges.js";
import {
  getMessageInBusiness,
  listAwaitingReply,
  listMessages,
  sendMessage,
  serializeMessage,
  setRequestStatus,
  turnMessageInto,
  unansweredCounts,
} from "../messages.js";
import { customerExists, customerStepsWaiting } from "../onboarding.js";
import { listOutstandingSignoffs } from "../signoffs.js";
import {
  createPortalRouter,
  messageProblemFor,
  scopeOf,
  staffGuard,
  tellLater,
} from "./shared.js";

export const messageRoutes = createPortalRouter();

/** Domain op: messages.list — the whole conversation with one customer. */
messageRoutes.get("/customers/:id/messages", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  await markMessagesSeen(db, scope, "staff");
  const { rows, files } = await listMessages(db, scope);
  return c.json({
    op: MessageOps.list,
    messages: rows.map((m) => MessageSchema.parse(serializeMessage(m, files))),
  });
});

/** Domain op: messages.send */
messageRoutes.post("/customers/:id/messages", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = MessageSendInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  }
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const user = requireSessionUser(c)!;
  const result = await sendMessage(db, scope, parsed.data, {
    kind: "staff",
    userId: guard.tenant.actorUserId,
    // With no name on the staff account, the customer reads the business's name instead.
    name: user.name?.trim() ?? "",
  });
  if ("error" in result) {
    return c.json({ error: result.error, message: messageProblemFor(result.error) }, 400);
  }
  // The conversation is its own record; only what changes the work goes on the timeline.
  tellLater(c, scope, {
    kind: "message",
    body: result.message.body,
    hasFile: result.message.fileId !== null,
  });
  return c.json(
    { op: MessageOps.send, message: MessageSchema.parse(serializeMessage(result.message, result.files)) },
    201,
  );
});

/** Customers whose last word in the conversation is still theirs. */
messageRoutes.get("/messages/awaiting-reply", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const rows = await listAwaitingReply(getDb(c.env), guard.tenant);
  return c.json({
    op: MessageOps.list,
    requests: rows.map((r) => ({
      id: r.id,
      clientId: r.clientId,
      customerName: r.customerName,
      authorName: r.authorName,
      body: r.body,
      createdAt: r.createdAt.toISOString(),
    })),
  });
});

/** Manual/operator trigger for the 30-min unseen message SMS + Email sweep (normally runs via Worker cron). */
messageRoutes.post("/messages/run-nudges", async (c) => {
  const guard = staffGuard(c, "org:manage");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const rawSec = c.req.query("minAgeSeconds");
  const minAgeMs =
    rawSec !== undefined && /^\d+$/.test(rawSec) ? Number(rawSec) * 1000 : undefined;
  const origin = resolvePublicOrigin(c.env, c.req.url);
  const result = await processUnseenMessageNudges(c.env, getDb(c.env), {
    minAgeMs,
    origin,
    orgId: guard.tenant.orgId,
  });
  return c.json({ ok: true, ...result });
});

/**
 * What is waiting, across the business: approvals and signatures still with a
 * customer, ones that came back asking for changes, and checklist steps that
 * are the customer's to do.
 */
messageRoutes.get("/waiting", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  // Money is for owners and admins; everyone else gets an empty list, not an error.
  const seesMoney = hasModule(guard.tenant, "financials") && can(guard.tenant.role, "finance:manage");
  const [signoffs, steps, unpaid, deposits, finals] = await Promise.all([
    listOutstandingSignoffs(db, guard.tenant),
    customerStepsWaiting(db, guard.tenant),
    seesMoney ? listUnpaidInvoices(db, guard.tenant) : [],
    seesMoney ? listDepositsToInvoice(db, guard.tenant) : [],
    seesMoney && hasModule(guard.tenant, "projects") ? listFinalInvoicesDue(db, guard.tenant) : [],
  ]);
  const view = (s: (typeof signoffs)[number]) => ({
    id: s.id,
    clientId: s.clientId,
    customerName: s.customerName,
    kind: s.kind,
    title: s.title,
    note: s.responseNote,
    createdAt: s.createdAt.toISOString(),
    respondedAt: s.respondedAt?.toISOString() ?? null,
  });
  return c.json({
    withCustomer: signoffs.filter((s) => s.status === "pending").map(view),
    changesRequested: signoffs.filter((s) => s.status === "changes_requested").map(view),
    steps,
    invoices: unpaid.map((i) => ({
      id: i.id,
      clientId: i.clientId,
      customerName: i.customerName,
      number: i.number,
      title: i.title,
      amountCents: i.amountCents,
      dueOn: i.dueOn,
      claimedPaidAt: i.claimedPaidAt?.toISOString() ?? null,
    })),
    deposits: deposits.map((d) => ({
      clientId: d.clientId,
      customerName: d.customerName,
      depositCents: d.depositCents ?? 0,
      lockedInAt: d.lockedInAt?.toISOString() ?? null,
    })),
    finals,
  });
});

/** Unanswered customer messages for a set of customers (badges). ?ids=a,b,c */
messageRoutes.get("/messages/unanswered-counts", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean).slice(0, 200);
  const counts = await unansweredCounts(getDb(c.env), guard.tenant, ids);
  return c.json({ counts: Object.fromEntries(counts) });
});

/** Domain op: messages.setRequest — make it a change request, move it along, or undo that. */
messageRoutes.patch("/messages/:id", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = MessageUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const message = await getMessageInBusiness(db, guard.tenant, c.req.param("id"));
  if (!message) return c.json({ error: "not_found" }, 404);
  const updated = await setRequestStatus(db, message, parsed.data.requestStatus);
  await recordActivity(db, guard.tenant, {
    action: MessageOps.setRequest,
    entityType: "customer_message",
    entityId: updated.id,
    metadata: {
      clientId: updated.clientId,
      status: updated.requestStatus,
      title: messageTitle(updated.body),
    },
  });
  const { files } = await listMessages(db, scopeOf(guard.tenant, updated.clientId));
  return c.json({
    op: MessageOps.setRequest,
    message: MessageSchema.parse(serializeMessage(updated, files)),
  });
});

/** Domain op: messages.turnInto — an opportunity or a project that remembers where it came from. */
messageRoutes.post("/messages/:id/turn-into", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = MessageTurnIntoInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const needs = { opportunity: "sales", project: "projects", task: "tasks" } as const;
  const named = { sales: "Sales", projects: "Projects", tasks: "Tasks" } as const;
  const module = needs[parsed.data.kind];
  if (!hasModule(guard.tenant, module)) {
    return c.json(
      { error: "module_disabled", message: `${named[module]} is turned off for this business.` },
      403,
    );
  }
  const db = getDb(c.env);
  const message = await getMessageInBusiness(db, guard.tenant, c.req.param("id"));
  if (!message) return c.json({ error: "not_found" }, 404);
  const result = await turnMessageInto(db, guard.tenant, message, parsed.data.kind);
  if ("error" in result) {
    return c.json({ error: result.error, message: messageProblemFor(result.error) }, 400);
  }
  await recordActivity(db, guard.tenant, {
    action: MessageOps.turnInto,
    entityType: "customer_message",
    entityId: message.id,
    metadata: {
      clientId: message.clientId,
      into: parsed.data.kind,
      title: messageTitle(message.body),
    },
  });
  const { files } = await listMessages(db, scopeOf(guard.tenant, message.clientId));
  return c.json({
    op: MessageOps.turnInto,
    message: MessageSchema.parse(serializeMessage(result.message, files)),
  });
});
