import { Hono } from "hono";
import { z } from "zod";
import {
  OcpBusinessClusterInputSchema,
  OcpInvestigationStatusSchema,
  OcpMonitoringCadenceSchema,
  OcpMonitoringConfigInputSchema,
  OcpSignalActionInputSchema,
  OcpSignalCategorySchema,
  OcpSignalLifecycleStatusSchema,
  OcpSignalScopeKindSchema,
  OcpSignalSeveritySchema,
} from "@hyperlynx/ocp-contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { requireSessionUser } from "../../middleware/session.js";
import { requireTenant } from "../../middleware/tenant.js";
import { can } from "../../modules/permissions/can.js";
import {
  deleteOrgCluster,
  getCommandCentre,
  getOrgMonitoringConfig,
  getScopedDigest,
  getScopedInvestigation,
  getScopedMonitoringUsage,
  getScopedSignal,
  listScopedClusters,
  listScopedInvestigations,
  listScopedMonitoringJobs,
  listScopedSignalGroups,
  listScopedSignals,
  patchInvestigationStatus,
  performSignalAction,
  resolveScopedOrgBusinesses,
  runManualMonitoringSweep,
  upsertOrgCluster,
  upsertOrgMonitoringConfig,
} from "./service.js";

export const ocpMonitoringRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const PatchInvestigationBodySchema = z.object({
  status: OcpInvestigationStatusSchema,
});

const RunMonitoringBodySchema = z.object({
  scopeKind: OcpSignalScopeKindSchema.optional(),
  scopeTargetId: z.string().trim().min(1).max(160).optional(),
  clusterId: z.string().trim().min(1).max(160).optional(),
  businessIds: z.array(z.string().trim().min(1).max(120)).optional(),
  cadence: OcpMonitoringCadenceSchema.optional(),
  windowDays: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
  force: z.boolean().optional(),
});

function parseLimit(raw: string | undefined, fallback: number, max = 500): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(1, parsed));
}

async function authenticateAndScope(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  opts?: { requireManage?: boolean },
) {
  const user = requireSessionUser(c);
  if (!user) {
    return { status: 401 as const, body: { error: "unauthorized" } };
  }
  const tenant = requireTenant(c);
  if (!tenant) {
    return { status: 403 as const, body: { error: "forbidden" } };
  }
  if (opts?.requireManage && !can(tenant.role, "org:manage")) {
    return { status: 403 as const, body: { error: "forbidden" } };
  }
  return { user, tenant };
}

ocpMonitoringRoutes.get("/ocp/v1/command-centre", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const snapshot = await getCommandCentre(db, c.env, {
    orgId: auth.tenant.orgId,
    allowedBusinessIds: scope.allowedBusinessIds,
    canReadFinance: can(auth.tenant.role, "finance:manage"),
    businessLabels: scope.businessLabels,
  });
  return c.json(snapshot);
});

// Registered BEFORE /ocp/v1/signals/:id so "groups" is not treated as a signal ID.
ocpMonitoringRoutes.get("/ocp/v1/signals/groups", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const q = c.req.query();
  const statusParsed = q.status
    ? OcpSignalLifecycleStatusSchema.safeParse(q.status)
    : undefined;
  if (statusParsed && !statusParsed.success) {
    return c.json({ ok: false, error: "invalid_query", message: "Invalid status filter." }, 400);
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const groups = await listScopedSignalGroups(db, auth.tenant.orgId, {
    allowedBusinessIds: scope.allowedBusinessIds,
    ...(statusParsed?.data ? { status: statusParsed.data } : {}),
    limit: parseLimit(q.limit, 100, 200),
  });
  return c.json({ groups });
});

ocpMonitoringRoutes.get("/ocp/v1/signals", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const q = c.req.query();
  const statusParsed = q.status
    ? OcpSignalLifecycleStatusSchema.safeParse(q.status)
    : undefined;
  const categoryParsed = q.category
    ? OcpSignalCategorySchema.safeParse(q.category)
    : undefined;
  const severityParsed = q.severity
    ? OcpSignalSeveritySchema.safeParse(q.severity)
    : undefined;

  if (
    (statusParsed && !statusParsed.success) ||
    (categoryParsed && !categoryParsed.success) ||
    (severityParsed && !severityParsed.success)
  ) {
    return c.json({ ok: false, error: "invalid_query", message: "Invalid signal filter." }, 400);
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const res = await listScopedSignals(db, auth.tenant.orgId, {
    allowedBusinessIds: scope.allowedBusinessIds,
    ...(statusParsed?.data ? { status: statusParsed.data } : {}),
    ...(categoryParsed?.data ? { category: categoryParsed.data } : {}),
    ...(severityParsed?.data ? { severity: severityParsed.data } : {}),
    ...(q.businessId?.trim() ? { businessId: q.businessId.trim() } : {}),
    limit: parseLimit(q.limit, 200, 500),
  });
  if (res.forbidden) {
    return c.json({ error: "forbidden" }, 403);
  }
  return c.json({ signals: res.signals });
});

ocpMonitoringRoutes.get("/ocp/v1/signals/:id", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const signal = await getScopedSignal(
    db,
    auth.tenant.orgId,
    c.req.param("id"),
    scope.allowedBusinessIds,
  );
  if (!signal) {
    return c.json({ ok: false, error: "not_found", message: "Signal not found." }, 404);
  }
  return c.json({ signal });
});

ocpMonitoringRoutes.post("/ocp/v1/signals/:id/action", async (c) => {
  const auth = await authenticateAndScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }
  const parsed = OcpSignalActionInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid signal action payload.",
      },
      400,
    );
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const updated = await performSignalAction(
    db,
    auth.tenant.orgId,
    c.req.param("id"),
    parsed.data,
    scope.allowedBusinessIds,
  );
  if (!updated) {
    return c.json({ ok: false, error: "not_found", message: "Signal not found." }, 404);
  }
  return c.json({ ok: true, signal: updated });
});

ocpMonitoringRoutes.get("/ocp/v1/investigations", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const q = c.req.query();
  const statusParsed = q.status
    ? OcpInvestigationStatusSchema.safeParse(q.status)
    : undefined;
  if (statusParsed && !statusParsed.success) {
    return c.json({ ok: false, error: "invalid_query", message: "Invalid investigation status." }, 400);
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const investigations = await listScopedInvestigations(db, auth.tenant.orgId, {
    allowedBusinessIds: scope.allowedBusinessIds,
    ...(statusParsed?.data ? { status: statusParsed.data } : {}),
    limit: parseLimit(q.limit, 100, 200),
  });
  return c.json({ investigations });
});

ocpMonitoringRoutes.get("/ocp/v1/investigations/:id", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const investigation = await getScopedInvestigation(
    db,
    auth.tenant.orgId,
    c.req.param("id"),
    scope.allowedBusinessIds,
  );
  if (!investigation) {
    return c.json({ ok: false, error: "not_found", message: "Investigation not found." }, 404);
  }
  return c.json({ investigation });
});

ocpMonitoringRoutes.patch("/ocp/v1/investigations/:id", async (c) => {
  const auth = await authenticateAndScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }
  const parsed = PatchInvestigationBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid investigation status payload.",
      },
      400,
    );
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const investigation = await patchInvestigationStatus(
    db,
    auth.tenant.orgId,
    c.req.param("id"),
    parsed.data.status,
    scope.allowedBusinessIds,
  );
  if (!investigation) {
    return c.json({ ok: false, error: "not_found", message: "Investigation not found." }, 404);
  }
  return c.json({ ok: true, investigation });
});

ocpMonitoringRoutes.get("/ocp/v1/monitoring/clusters", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const clusters = await listScopedClusters(db, auth.tenant.orgId, scope.allowedBusinessIds);
  const visibleClusters =
    scope.allowedBusinessIds === null
      ? clusters
      : clusters.filter((cl) => {
          const ids = cl.criteria.businessIds;
          return Boolean(
            ids && ids.length > 0 && ids.every((id) => scope.allowedBusinessIds!.includes(id)),
          );
        });
  return c.json({ clusters: visibleClusters });
});

ocpMonitoringRoutes.post("/ocp/v1/monitoring/clusters", async (c) => {
  const auth = await authenticateAndScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }
  const optionalId =
    rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) && typeof (rawBody as { id?: unknown }).id === "string"
      ? (rawBody as { id: string }).id.trim() || undefined
      : undefined;

  const parsed = OcpBusinessClusterInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid business cluster payload.",
      },
      400,
    );
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  if (scope.allowedBusinessIds !== null) {
    const allowedSet = new Set(scope.allowedBusinessIds);
    const reqIds = parsed.data.criteria.businessIds;
    if (!reqIds || reqIds.length === 0 || !reqIds.every((id) => allowedSet.has(id))) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (optionalId) {
      const existingClusters = await listScopedClusters(db, auth.tenant.orgId, null);
      const existing = existingClusters.find((cl) => cl.id === optionalId);
      if (
        existing &&
        (!existing.criteria.businessIds ||
          existing.criteria.businessIds.length === 0 ||
          !existing.criteria.businessIds.every((id) => allowedSet.has(id)))
      ) {
        return c.json({ error: "forbidden" }, 403);
      }
    }
  }
  const cluster = await upsertOrgCluster(db, auth.tenant.orgId, parsed.data, optionalId);
  return c.json({ ok: true, cluster });
});

ocpMonitoringRoutes.delete("/ocp/v1/monitoring/clusters/:id", async (c) => {
  const auth = await authenticateAndScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);

  const db = getDb(c.env);
  const clusterId = c.req.param("id");
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  if (scope.allowedBusinessIds !== null) {
    const allowedSet = new Set(scope.allowedBusinessIds);
    const allClusters = await listScopedClusters(db, auth.tenant.orgId, null);
    const existing = allClusters.find((cl) => cl.id === clusterId);
    if (
      !existing ||
      !existing.criteria.businessIds ||
      existing.criteria.businessIds.length === 0 ||
      !existing.criteria.businessIds.every((id) => allowedSet.has(id))
    ) {
      return c.json({ ok: false, error: "not_found", message: "Cluster not found." }, 404);
    }
  }
  await deleteOrgCluster(db, auth.tenant.orgId, clusterId);
  return c.json({ ok: true });
});

ocpMonitoringRoutes.get("/ocp/v1/monitoring/config", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const q = c.req.query();
  const scopeKindParsed = q.scopeKind
    ? OcpSignalScopeKindSchema.safeParse(q.scopeKind)
    : undefined;
  if (scopeKindParsed && !scopeKindParsed.success) {
    return c.json({ ok: false, error: "invalid_query", message: "Invalid scopeKind." }, 400);
  }
  const scopeKind = scopeKindParsed?.data ?? "portfolio";
  const scopeTargetId = q.scopeTargetId?.trim() || auth.tenant.orgId;

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  if (
    scope.allowedBusinessIds !== null &&
    (scopeKind !== "business" || !scope.allowedBusinessIds.includes(scopeTargetId))
  ) {
    return c.json({ error: "forbidden" }, 403);
  }

  const config = await getOrgMonitoringConfig(
    db,
    auth.tenant.orgId,
    scopeKind,
    scopeTargetId,
  );
  return c.json({ config });
});

ocpMonitoringRoutes.put("/ocp/v1/monitoring/config", async (c) => {
  const auth = await authenticateAndScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }
  const parsed = OcpMonitoringConfigInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid monitoring config payload.",
      },
      400,
    );
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  if (
    scope.allowedBusinessIds !== null &&
    (parsed.data.scopeKind !== "business" ||
      !scope.allowedBusinessIds.includes(parsed.data.scopeTargetId))
  ) {
    return c.json({ error: "forbidden" }, 403);
  }

  const config = await upsertOrgMonitoringConfig(
    db,
    auth.tenant.orgId,
    parsed.data,
    auth.tenant.actorUserId,
  );
  return c.json({ ok: true, config });
});

ocpMonitoringRoutes.get("/ocp/v1/monitoring/jobs", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const jobs = await listScopedMonitoringJobs(db, auth.tenant.orgId, {
    allowedBusinessIds: scope.allowedBusinessIds,
    limit: parseLimit(c.req.query("limit"), 50, 200),
  });
  return c.json({ jobs });
});

ocpMonitoringRoutes.get("/ocp/v1/monitoring/usage", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const days = parseLimit(c.req.query("days"), 7, 90);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const summary = await getScopedMonitoringUsage(db, auth.tenant.orgId, {
    allowedBusinessIds: scope.allowedBusinessIds,
    days,
  });
  return c.json(summary);
});

ocpMonitoringRoutes.get("/ocp/v1/monitoring/digest", async (c) => {
  const auth = await authenticateAndScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);

  const kindRaw = c.req.query("kind");
  const kind: "daily" | "weekly" = kindRaw === "weekly" ? "weekly" : "daily";
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  const digest = await getScopedDigest(db, auth.tenant.orgId, {
    kind,
    allowedBusinessIds: scope.allowedBusinessIds,
    totalBusinesses: scope.businessLabels.length,
  });
  return c.json({ digest });
});

ocpMonitoringRoutes.post("/ocp/v1/monitoring/run", async (c) => {
  const auth = await authenticateAndScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);

  let rawBody: unknown = {};
  const text = await c.req.text().catch(() => "");
  if (text.trim()) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return c.json({ ok: false, error: "invalid_json", message: "Request body must be valid JSON." }, 400);
    }
  }
  const parsed = RunMonitoringBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid monitoring run payload.",
      },
      400,
    );
  }

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(
    db,
    auth.tenant.orgId,
    auth.tenant.membershipId,
    auth.tenant.role,
  );
  if (scope.allowedBusinessIds !== null) {
    const allowedSet = new Set(scope.allowedBusinessIds);
    if (
      parsed.data.businessIds &&
      parsed.data.businessIds.some((id) => !allowedSet.has(id))
    ) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (
      parsed.data.scopeKind === "business" &&
      parsed.data.scopeTargetId &&
      !allowedSet.has(parsed.data.scopeTargetId)
    ) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (parsed.data.clusterId) {
      const allClusters = await listScopedClusters(db, auth.tenant.orgId, null);
      const cl = allClusters.find((item) => item.id === parsed.data.clusterId);
      if (
        !cl ||
        !cl.criteria.businessIds ||
        cl.criteria.businessIds.length === 0 ||
        !cl.criteria.businessIds.every((id) => allowedSet.has(id))
      ) {
        return c.json({ error: "forbidden" }, 403);
      }
    }
  }
  const result = await runManualMonitoringSweep(db, c.env, {
    orgId: auth.tenant.orgId,
    ...parsed.data,
    businessProfiles: scope.businessProfiles,
    allowedBusinessIds: scope.allowedBusinessIds,
    allowedBusinessIdList: scope.allowedBusinessIdList,
    canReadFinance: can(auth.tenant.role, "finance:manage"),
  });
  return c.json(result);
});
