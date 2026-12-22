import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { businesses } from "@tavelle/db";
import {
  WebsiteAnalyticsSummarySchema,
  WebsiteEventCollectInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { newToken } from "../../lib/ids.js";
import { guardBusiness } from "../../middleware/guards.js";
import { requireSessionUser } from "../../middleware/session.js";
import { requireTenant } from "../../middleware/tenant.js";
import { getBusinessInOrgAnyStatus } from "../businesses/service.js";
import { can } from "../permissions/can.js";
import { getWebsiteAnalyticsSummary, recordWebsiteEvent } from "./service.js";

export const analyticsRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const COLLECT_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
} as const;

/* ——— Public write-only browser event collector (separate analytics_key) ——— */

analyticsRoutes.options("/collect/:key", (c) => c.body(null, 204, COLLECT_CORS));

analyticsRoutes.post("/collect/:key", async (c) => {
  const key = c.req.param("key");
  if (!key || key.length < 16) {
    return c.json({ error: "not_found" }, 404, COLLECT_CORS);
  }

  let payload: unknown = null;
  try {
    const raw = await c.req.text();
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    return c.json({ error: "invalid_body" }, 400, COLLECT_CORS);
  }

  const parsed = WebsiteEventCollectInputSchema.safeParse(payload);
  if (!parsed.success) {
    return c.json({ error: "invalid_body" }, 400, COLLECT_CORS);
  }

  const db = getDb(c.env);
  const business = await db
    .select({ id: businesses.id, orgId: businesses.orgId })
    .from(businesses)
    .where(and(eq(businesses.analyticsKey, key), eq(businesses.status, "active")))
    .get();
  if (!business) {
    return c.json({ error: "not_found" }, 404, COLLECT_CORS);
  }

  let originHost: string | null = null;
  const originHeader = c.req.header("origin");
  if (originHeader) {
    try {
      originHost = new URL(originHeader).hostname;
    } catch {
      originHost = null;
    }
  }

  await recordWebsiteEvent(
    db,
    { orgId: business.orgId, businessId: business.id },
    parsed.data,
    originHost,
  );

  return c.json({ ok: true }, 202, COLLECT_CORS);
});

/* ——— Authenticated analytics summary ——— */

analyticsRoutes.get("/analytics/website", async (c) => {
  const g = guardBusiness(c, {
    permission: "client:read",
    modules: [{ key: "crm", message: "CRM is off for this business." }],
  });
  if ("status" in g) return c.json(g.body, g.status);

  const daysParam = c.req.query("days");
  const rangeDays: 7 | 30 = daysParam === "7" ? 7 : 30;
  const db = getDb(c.env);
  const biz = await db
    .select({ analyticsKey: businesses.analyticsKey })
    .from(businesses)
    .where(and(eq(businesses.id, g.tenant.businessId), eq(businesses.orgId, g.tenant.orgId)))
    .get();

  const summary = await getWebsiteAnalyticsSummary(db, g.tenant, {
    rangeDays,
    analyticsEnabled: Boolean(biz?.analyticsKey),
  });
  return c.json(WebsiteAnalyticsSummarySchema.parse(summary));
});

/* ——— Per-business write-only analytics key management (owners & admins) ——— */

analyticsRoutes.get("/businesses/:id/analytics-key", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const business = await getBusinessInOrgAnyStatus(getDb(c.env), tenant.orgId, c.req.param("id"));
  if (!business) return c.json({ error: "not_found" }, 404);
  return c.json({ key: business.analyticsKey ?? null });
});

analyticsRoutes.post("/businesses/:id/analytics-key/rotate", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const db = getDb(c.env);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, c.req.param("id"));
  if (!business) return c.json({ error: "not_found" }, 404);
  const key = `tvl_an_${newToken(20)}`;
  await db
    .update(businesses)
    .set({ analyticsKey: key, updatedAt: new Date() })
    .where(eq(businesses.id, business.id));
  return c.json({ key });
});

analyticsRoutes.delete("/businesses/:id/analytics-key", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const db = getDb(c.env);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, c.req.param("id"));
  if (!business) return c.json({ error: "not_found" }, 404);
  await db
    .update(businesses)
    .set({ analyticsKey: null, updatedAt: new Date() })
    .where(eq(businesses.id, business.id));
  return c.json({ key: null });
});
