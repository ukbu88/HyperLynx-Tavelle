import { Hono } from "hono";
import {
  CalendarEventCreateInputSchema,
  CalendarEventSchema,
  CalendarEventUpdateInputSchema,
  CalendarItemSchema,
  CalendarOps,
  CalendarRangeSchema,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { recordActivity } from "../activity/service.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import { tellCustomer } from "../portal/notify.js";
import { pageIdsForEvents } from "../pages/service.js";
import {
  calendarFeed,
  createEvent,
  getEvent,
  removeEvent,
  serializeEvent,
  updateEvent,
} from "./service.js";

export const calendarRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

function guard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "calendar")) {
    return { status: 403, body: { error: "module_disabled", message: "Calendar is turned off for this business." } };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

const MESSAGES: Record<string, string> = {
  customer_not_found: "That customer isn’t in this business.",
  project_not_found: "That project isn’t in this business.",
  project_customer_mismatch: "That project belongs to a different customer.",
  bad_times: "The end time has to be after the start.",
};
const problem = (code: string | undefined) => ({ error: code ?? "invalid", message: code ? MESSAGES[code] : undefined });

/** Domain op: calendar.feed — everything dated between ?from= and ?to=, inclusive. */
calendarRoutes.get("/calendar", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const range = CalendarRangeSchema.safeParse({ from: c.req.query("from"), to: c.req.query("to") });
  if (!range.success) {
    return c.json({ error: "invalid_range", message: range.error.issues[0]?.message }, 400);
  }
  const t = g.tenant;
  const items = await calendarFeed(getDb(c.env), t, range.data, {
    sales: hasModule(t, "crm") && hasModule(t, "sales"),
    projects: hasModule(t, "crm") && hasModule(t, "projects"),
    tasks: hasModule(t, "tasks"),
    money: hasModule(t, "financials") && can(t.role, "finance:manage"),
  });
  return c.json({ op: CalendarOps.feed, items: items.map((i) => CalendarItemSchema.parse(i)) });
});

calendarRoutes.get("/calendar/events/:id", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const found = await getEvent(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  const pages = await pageIdsForEvents(db, g.tenant, [found.event.id]);
  return c.json({ event: CalendarEventSchema.parse(serializeEvent(found, pages.get(found.event.id) ?? null)) });
});

function tellAboutMeeting(
  c: {
    env: Env;
    req: { url: string; header: (name: string) => string | undefined };
    executionCtx: { waitUntil: (work: Promise<unknown>) => void };
  },
  tenant: BusinessTenantContext,
  event: { clientId: string | null; title: string; day: string; startTime: string | null },
) {
  if (!event.clientId || !hasModule(tenant, "portal")) return;
  const origin = c.req.header("origin") ?? new URL(c.req.url).origin;
  const work = tellCustomer(
    c.env,
    getDb(c.env),
    { orgId: tenant.orgId, businessId: tenant.businessId, clientId: event.clientId },
    { kind: "meeting", title: event.title, day: event.day, startTime: event.startTime },
    origin,
  );
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    void work;
  }
}

/** Domain op: calendar.events.create */
calendarRoutes.post("/calendar/events", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = CalendarEventCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." }, 400);
  }
  const db = getDb(c.env);
  const result = await createEvent(db, g.tenant, parsed.data, g.tenant.actorUserId);
  if ("error" in result) return c.json(problem(result.error), 400);
  const e = result.found.event;
  if (e.clientId) {
    await recordActivity(db, g.tenant, {
      action: CalendarOps.create,
      entityType: "calendar_event",
      entityId: e.id,
      metadata: { clientId: e.clientId, title: e.title, day: e.day },
    });
  }
  if (e.customerVisible) tellAboutMeeting(c, g.tenant, e);
  return c.json({ op: CalendarOps.create, event: CalendarEventSchema.parse(serializeEvent(result.found)) }, 201);
});

/** Domain op: calendar.events.update */
calendarRoutes.patch("/calendar/events/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = CalendarEventUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." }, 400);
  }
  const db = getDb(c.env);
  const found = await getEvent(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  const result = await updateEvent(db, g.tenant, found.event, parsed.data);
  if ("error" in result) return c.json(problem(result.error), 400);
  // Shown to the customer for the first time: tell them, as if it had just been booked.
  if (result.newlyShown) tellAboutMeeting(c, g.tenant, result.found.event);
  const pages = await pageIdsForEvents(db, g.tenant, [found.event.id]);
  return c.json({
    op: CalendarOps.update,
    event: CalendarEventSchema.parse(serializeEvent(result.found, pages.get(found.event.id) ?? null)),
  });
});

/** Domain op: calendar.events.remove */
calendarRoutes.delete("/calendar/events/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const found = await getEvent(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  await removeEvent(db, found.event);
  return c.json({ op: CalendarOps.remove, id: found.event.id });
});
