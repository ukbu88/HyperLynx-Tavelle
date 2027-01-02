import { Hono } from "hono";
import { OcpBusinessContextInputSchema } from "@hyperlynx/ocp-contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { guardBusiness } from "../../middleware/guards.js";
import { can } from "../../modules/permissions/can.js";
import {
  getAiAgentsReport,
  getAttributionSummary,
  getBlueprintById,
  getBusinessContext,
  getCommercialFunnelReport,
  getConfigurableFunnels,
  getContentPerformance,
  getDeploymentComparisons,
  getExperimentComparisons,
  getHeatmapReport,
  getIntelligenceContextBundle,
  getInteractionsReport,
  getLocationsReport,
  getMediaReport,
  getObservabilityOverview,
  getPageAndSectionReport,
  getStructuredEventsAndReleases,
  getVisitorJourneys,
  getWebsiteHealth,
  listBlueprints,
  upsertBusinessContext,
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

ocpObservabilityRoutes.get("/ocp/v1/observability/locations", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getLocationsReport(getDb(c.env), g.tenant, parseFilters(c.req.query()));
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

ocpObservabilityRoutes.get("/ocp/v1/blueprints", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const q = c.req.query();
  const limitRaw = q.limit ? Number.parseInt(q.limit, 10) : 50;
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, limitRaw)) : 50;
  const blueprints = await listBlueprints(getDb(c.env), g.tenant, {
    environmentId: q.environmentId?.trim() || undefined,
    limit,
  });
  return c.json({ blueprints });
});

ocpObservabilityRoutes.get("/ocp/v1/blueprints/:id", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const detail = await getBlueprintById(getDb(c.env), g.tenant, c.req.param("id"));
  if (!detail) {
    return c.json({ ok: false, error: "not_found", message: "Blueprint not found." }, 404);
  }
  return c.json(detail);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/funnels", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getConfigurableFunnels(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/interactions", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getInteractionsReport(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/media", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getMediaReport(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/pages", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getPageAndSectionReport(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/deployments", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getDeploymentComparisons(getDb(c.env), g.tenant, parseFilters(c.req.query()));
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/experiments", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getExperimentComparisons(
    getDb(c.env),
    g.tenant,
    parseFilters(c.req.query()),
    { canSeeFinance: can(g.tenant.role, "finance:manage") },
  );
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/observability/commercial", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const data = await getCommercialFunnelReport(
    getDb(c.env),
    g.tenant,
    parseFilters(c.req.query()),
    { canSeeFinance: can(g.tenant.role, "finance:manage") },
  );
  return c.json(data);
});

ocpObservabilityRoutes.get("/ocp/v1/context", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const environmentId = c.req.query("environmentId")?.trim() || null;
  const context = await getBusinessContext(getDb(c.env), g.tenant, environmentId);
  return c.json({ environmentId, context });
});

ocpObservabilityRoutes.put("/ocp/v1/context", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }

  let environmentId: string | null = c.req.query("environmentId")?.trim() || null;
  let candidate: unknown = rawBody;
  if (
    rawBody &&
    typeof rawBody === "object" &&
    !Array.isArray(rawBody) &&
    "context" in rawBody
  ) {
    const wrapper = rawBody as { environmentId?: unknown; context?: unknown };
    if (typeof wrapper.environmentId === "string" && wrapper.environmentId.trim()) {
      environmentId = wrapper.environmentId.trim();
    } else if (wrapper.environmentId === null) {
      environmentId = null;
    }
    candidate = wrapper.context;
  }

  const parsed = OcpBusinessContextInputSchema.safeParse(candidate);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid business context payload.",
      },
      400,
    );
  }

  const saved = await upsertBusinessContext(getDb(c.env), g.tenant, parsed.data, {
    environmentId,
    updatedBy: g.tenant.actorUserId,
  });
  return c.json({ ok: true, environmentId, context: saved });
});

ocpObservabilityRoutes.get("/ocp/v1/intelligence/bundle", async (c) => {
  const g = guardBusiness(c, CRM_GUARD);
  if ("status" in g) return c.json(g.body, g.status);
  const filters = parseFilters(c.req.query());
  const data = await getIntelligenceContextBundle(
    getDb(c.env),
    g.tenant,
    { days: filters.days, ...(filters.environmentId ? { environmentId: filters.environmentId } : {}) },
    { canSeeFinance: can(g.tenant.role, "finance:manage") },
  );
  return c.json(data);
});
