import { Hono } from "hono";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { guardBusiness } from "../../middleware/guards.js";
import { can } from "../../modules/permissions/can.js";
import {
  getAiAgentsReport,
  getAttributionSummary,
  getContentPerformance,
  getHeatmapReport,
  getObservabilityOverview,
  getStructuredEventsAndReleases,
  getVisitorJourneys,
  getWebsiteHealth,
  type ObservabilityFilters,
} from "./service.js";

export const ocpObservabilityRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function parseFilters(query: Record<string, string | undefined>): ObservabilityFilters {
  const daysRaw = query.days;
  const days: 7 | 30 | 90 = daysRaw === "7" ? 7 : daysRaw === "90" ? 90 : 30;
  return {
    days,
    environmentId: query.environmentId?.trim() || undefined,
    device: query.device?.trim() || undefined,
    channel: query.channel?.trim() || undefined,
    campaign: query.campaign?.trim() || undefined,
    path: query.path?.trim() || undefined,
  };
}

const CRM_GUARD = {
  permission: "client:read" as const,
  modules: [{ key: "crm", message: "CRM is turned off for this business." }],
};

ocpObservabilityRoutes.get("/ocp/v1/observability/overview", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getObservabilityOverview(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/journeys", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getVisitorJourneys(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/heatmaps", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const q = c.req.query();
  const data = await getHeatmapReport(getDb(c.env), g.tenant, {
    ...parseFilters(q),
    pageVersion: q.pageVersion?.trim() || undefined,
    viewportBucket: q.viewportBucket?.trim() || undefined,
    month: q.month?.trim() || undefined,
  });
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/content", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getContentPerformance(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/attribution", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getAttributionSummary(getDb(c.env), g.tenant, parseFilters(c.req.query()), {
    canSeeFinance: can(g.tenant.role, "finance:manage"),
    includeIdentifiers: true,
  });
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/health", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getWebsiteHealth(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/ai-agents", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getAiAgentsReport(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/events", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getStructuredEventsAndReleases(
    getDb(c.env),
    g.tenant,
    parseFilters(c.req.query()),
  );
  return c.json(data);
});
