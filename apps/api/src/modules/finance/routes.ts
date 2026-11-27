import { Hono } from "hono";
import {
  FinanceEntryCreateInputSchema,
  FinanceEntrySchema,
  FinanceEntryUpdateInputSchema,
  FinanceOps,
  FinanceSummarySchema,
  RecurringCreateInputSchema,
  RecurringRecordInputSchema,
  RecurringSchema,
  RecurringUpdateInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { recordActivity } from "../activity/service.js";
import { getDb } from "../orgs/service.js";
import { can } from "../permissions/can.js";
import {
  buildSummary,
  createEntry,
  createRecurring,
  listEntries,
  listRecurring,
  recordRecurring,
  removeEntry,
  removeRecurring,
  serializeEntry,
  serializeRecurring,
  updateEntry,
  updateRecurring,
} from "./service.js";

export const financeRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

/** Session + active business + Finances on + an owner or admin. Reading and writing are the same right. */
function guard(c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] }): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "financials")) {
    return {
      status: 403,
      body: { error: "module_disabled", message: "Finances is turned off for this business." },
    };
  }
  if (!can(tenant.role, "finance:manage")) {
    return {
      status: 403,
      body: { error: "forbidden", message: "Only owners and admins can see finances." },
    };
  }
  return { tenant };
}

const MESSAGES: Record<string, string> = {
  customer_not_found: "That customer isn’t in this business.",
  project_not_found: "That project isn’t in this business.",
  project_customer_mismatch: "That project belongs to a different customer.",
  paused: "This item is paused. Resume it before recording it.",
};

function messageFor(code: string | undefined) {
  return (code && MESSAGES[code]) || "Check the details.";
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function dayParam(value: string | undefined) {
  return value && DAY.test(value) ? value : undefined;
}

/** The caller's own "today", since the server's clock is not in their time zone. */
function todayFrom(value: string | undefined) {
  return dayParam(value) ?? new Date().toISOString().slice(0, 10);
}

function issue(parsed: { error: { issues: Array<{ message: string }> } }) {
  return { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." };
}

/** Domain op: finance.entries.list — ?from=&to=&customerId= */
financeRoutes.get("/finance/entries", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listEntries(getDb(c.env), g.tenant, {
    from: dayParam(c.req.query("from")),
    to: dayParam(c.req.query("to")),
    customerId: c.req.query("customerId") || undefined,
  });
  return c.json({
    op: FinanceOps.listEntries,
    entries: rows.map((r) => FinanceEntrySchema.parse(serializeEntry(r.entry, r))),
  });
});

/** Domain op: finance.entries.create */
financeRoutes.post("/finance/entries", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = FinanceEntryCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json(issue(parsed), 400);
  const db = getDb(c.env);
  const result = await createEntry(db, g.tenant, parsed.data, g.tenant.actorUserId);
  if ("error" in result) return c.json({ error: result.error, message: messageFor(result.error) }, 400);
  // Deliberately no clientId in the metadata: money never shows on a customer's timeline.
  await recordActivity(db, g.tenant, {
    action: FinanceOps.createEntry,
    entityType: "finance_entry",
    entityId: result.found.entry.id,
  });
  return c.json(
    {
      op: FinanceOps.createEntry,
      entry: FinanceEntrySchema.parse(serializeEntry(result.found.entry, result.found)),
    },
    201,
  );
});

/** Domain op: finance.entries.update */
financeRoutes.patch("/finance/entries/:id", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = FinanceEntryUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json(issue(parsed), 400);
  const db = getDb(c.env);
  const result = await updateEntry(db, g.tenant, c.req.param("id"), parsed.data);
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json({ error: result.error, message: messageFor(result.error) }, 400);
  }
  await recordActivity(db, g.tenant, {
    action: FinanceOps.updateEntry,
    entityType: "finance_entry",
    entityId: result.found.entry.id,
  });
  return c.json({
    op: FinanceOps.updateEntry,
    entry: FinanceEntrySchema.parse(serializeEntry(result.found.entry, result.found)),
  });
});

/** Domain op: finance.entries.remove */
financeRoutes.delete("/finance/entries/:id", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const removed = await removeEntry(db, g.tenant, c.req.param("id"));
  if (!removed) return c.json({ error: "not_found" }, 404);
  await recordActivity(db, g.tenant, {
    action: FinanceOps.removeEntry,
    entityType: "finance_entry",
    entityId: removed.id,
    metadata: { amountCents: removed.amountCents, direction: removed.direction, date: removed.entryDate },
  });
  return c.json({ op: FinanceOps.removeEntry, id: removed.id });
});

/** Domain op: finance.recurring.list */
financeRoutes.get("/finance/recurring", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listRecurring(getDb(c.env), g.tenant);
  return c.json({
    op: FinanceOps.listRecurring,
    recurring: rows.map((r) => RecurringSchema.parse(serializeRecurring(r.item, r.customerName))),
  });
});

/** Domain op: finance.recurring.create */
financeRoutes.post("/finance/recurring", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = RecurringCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json(issue(parsed), 400);
  const result = await createRecurring(getDb(c.env), g.tenant, parsed.data);
  if ("error" in result) return c.json({ error: result.error, message: messageFor(result.error) }, 400);
  return c.json(
    {
      op: FinanceOps.createRecurring,
      recurring: RecurringSchema.parse(serializeRecurring(result.found.item, result.found.customerName)),
    },
    201,
  );
});

/** Domain op: finance.recurring.update — including pausing and resuming. */
financeRoutes.patch("/finance/recurring/:id", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = RecurringUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json(issue(parsed), 400);
  const result = await updateRecurring(getDb(c.env), g.tenant, c.req.param("id"), parsed.data);
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json({ error: result.error, message: messageFor(result.error) }, 400);
  }
  return c.json({
    op: FinanceOps.updateRecurring,
    recurring: RecurringSchema.parse(serializeRecurring(result.found.item, result.found.customerName)),
  });
});

/** Domain op: finance.recurring.remove — entries already recorded from it are kept. */
financeRoutes.delete("/finance/recurring/:id", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const removed = await removeRecurring(getDb(c.env), g.tenant, c.req.param("id"));
  if (!removed) return c.json({ error: "not_found" }, 404);
  return c.json({ op: FinanceOps.removeRecurring, id: removed.id });
});

/** Domain op: finance.recurring.record — one occurrence into the ledger, then on to the next due date. */
financeRoutes.post("/finance/recurring/:id/record", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = RecurringRecordInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json(issue(parsed), 400);
  const db = getDb(c.env);
  const result = await recordRecurring(
    db,
    g.tenant,
    c.req.param("id"),
    parsed.data,
    g.tenant.actorUserId,
  );
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json({ error: result.error, message: messageFor(result.error) }, 409);
  }
  await recordActivity(db, g.tenant, {
    action: FinanceOps.recordRecurring,
    entityType: "finance_entry",
    entityId: result.entry.entry.id,
  });
  return c.json(
    {
      op: FinanceOps.recordRecurring,
      entry: FinanceEntrySchema.parse(serializeEntry(result.entry.entry, result.entry)),
      nextDue: result.nextDue,
    },
    201,
  );
});

/** Domain op: finance.summary — ?today=YYYY-MM-DD (the caller's own date) &months=3..24 */
financeRoutes.get("/finance/summary", async (c) => {
  const g = guard(c);
  if ("status" in g) return c.json(g.body, g.status);
  const months = Math.min(24, Math.max(3, Number(c.req.query("months")) || 6));
  const summary = await buildSummary(
    getDb(c.env),
    g.tenant,
    todayFrom(c.req.query("today")),
    Math.round(months),
  );
  return c.json({ op: FinanceOps.summary, summary: FinanceSummarySchema.parse(summary) });
});
