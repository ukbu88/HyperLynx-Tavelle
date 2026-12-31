import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { ocpBusinessKnowledge } from "@tavelle/db";
import {
  OcpDecisionActionInputSchema,
  OcpDecisionCreateInputSchema,
  OcpDecisionStatusSchema,
  OcpExperimentCreateInputSchema,
  OcpExperimentStatusSchema,
  OcpKnowledgeEpistemicStatusSchema,
  OcpKnowledgeScopeSchema,
  OcpProviderPolicySchema,
  OcpResearchTopicSchema,
} from "@hyperlynx/ocp-contracts";
import { DecisionGovernanceError } from "@hyperlynx/ocp-host";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { requireSessionUser } from "../../middleware/session.js";
import { requireTenant } from "../../middleware/tenant.js";
import { can } from "../../modules/permissions/can.js";
import { createTavelleOcpHost } from "../adapter/d1-storage.js";
import { resolveScopedOrgBusinesses } from "../monitoring/service.js";

export const ocpLifecycleRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function parseLimit(raw: string | undefined, fallback = 50, max = 200): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, n));
}

function isAllowedBusiness(
  allowedBusinessIds: readonly string[] | null,
  businessId: string | null | undefined,
): boolean {
  if (allowedBusinessIds === null) return true;
  if (!businessId) return false;
  return allowedBusinessIds.includes(businessId);
}

function areAllBusinessesAllowed(
  allowedBusinessIds: readonly string[] | null,
  businessIds: readonly string[],
): boolean {
  if (allowedBusinessIds === null) return true;
  return businessIds.length > 0 && businessIds.every((id) => allowedBusinessIds.includes(id));
}

function actorPermissionsForRole(role: string): string[] {
  const perms: string[] = [];
  if (can(role as "owner" | "admin" | "member" | "viewer", "org:manage")) perms.push("org:manage", "content:publish");
  if (can(role as "owner" | "admin" | "member" | "viewer", "finance:manage")) perms.push("finance:manage");
  if (can(role as "owner" | "admin" | "member" | "viewer", "client:read")) perms.push("client:read");
  return perms;
}

async function authScope(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  opts?: { requireManage?: boolean },
) {
  const user = requireSessionUser(c);
  if (!user) return { status: 401 as const, body: { error: "unauthorized" } };
  const tenant = requireTenant(c);
  if (!tenant) return { status: 403 as const, body: { error: "forbidden" } };
  if (opts?.requireManage && !can(tenant.role, "org:manage")) {
    return { status: 403 as const, body: { error: "forbidden" } };
  }
  return { user, tenant };
}

/* ——— Phase 06: External Research & System 2 ——— */

const RunResearchBodySchema = z.object({
  query: z.string().trim().min(2).max(320),
  topic: OcpResearchTopicSchema.optional(),
  searchDepth: z.enum(["basic", "advanced"]).optional(),
  maxResults: z.number().int().min(1).max(10).optional(),
  days: z.number().int().min(1).max(365).optional(),
});

ocpLifecycleRoutes.post("/ocp/v1/investigations/:id/research", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = RunResearchBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid research query." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const inv = await host.investigations.get(auth.tenant.orgId, c.req.param("id"));
  if (!inv || !areAllBusinessesAllowed(scope.allowedBusinessIds, inv.affectedBusinessIds)) {
    return c.json({ error: "not_found" }, 404);
  }

  const res = await host.research.execute({
    orgId: auth.tenant.orgId,
    businessId: inv.affectedBusinessIds[0] ?? null,
    investigationId: inv.id,
    query: parsed.data.query,
    topic: parsed.data.topic,
    searchDepth: parsed.data.searchDepth,
    maxResults: parsed.data.maxResults,
    days: parsed.data.days,
    informationGapVerified: Boolean(inv.externalResearchUseful || inv.dataLimitations.length > 0),
  });
  return c.json(res);
});

ocpLifecycleRoutes.post("/ocp/v1/investigations/:id/reason", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const body = (await c.req.json().catch(() => ({}))) as { force?: boolean } | null;

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const inv = await host.investigations.get(auth.tenant.orgId, c.req.param("id"));
  if (!inv || !areAllBusinessesAllowed(scope.allowedBusinessIds, inv.affectedBusinessIds)) {
    return c.json({ error: "not_found" }, 404);
  }

  const primaryBusinessId = inv.affectedBusinessIds[0] ?? null;
  const [businessContext, researchRecords, knowledgeEntries] = await Promise.all([
    primaryBusinessId ? host.context.get({ orgId: auth.tenant.orgId, businessId: primaryBusinessId }) : Promise.resolve(null),
    host.research.list(auth.tenant.orgId, { investigationId: inv.id, limit: 10 }),
    primaryBusinessId
      ? host.knowledge.query(auth.tenant.orgId, { businessId: primaryBusinessId, includePortfolioAnonymized: true, limit: 10 })
      : Promise.resolve([]),
  ]);

  const outcome = await host.system2.run(auth.tenant.orgId, inv.id, {
    businessContext,
    researchRecords,
    knowledgeEntries,
    force: Boolean(body?.force),
  });
  return c.json({ ok: true, ...outcome });
});

ocpLifecycleRoutes.get("/ocp/v1/research", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const records = await host.research.list(auth.tenant.orgId, {
    investigationId: c.req.query("investigationId")?.trim() || undefined,
    limit: parseLimit(c.req.query("limit")),
  });
  const filtered = records.filter((r) => isAllowedBusiness(scope.allowedBusinessIds, r.businessId));
  return c.json({ records: filtered });
});

ocpLifecycleRoutes.get("/ocp/v1/system2-runs", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const investigationId = c.req.query("investigationId")?.trim() || undefined;
  if (investigationId && scope.allowedBusinessIds !== null) {
    const inv = await host.investigations.get(auth.tenant.orgId, investigationId);
    if (!inv || !areAllBusinessesAllowed(scope.allowedBusinessIds, inv.affectedBusinessIds)) {
      return c.json({ error: "not_found" }, 404);
    }
  }
  const runs = await host.system2.listRuns(auth.tenant.orgId, {
    investigationId,
    limit: parseLimit(c.req.query("limit")),
  });
  if (scope.allowedBusinessIds === null) {
    return c.json({ runs });
  }
  const allowedCache = new Map<string, boolean>();
  const filteredRuns = [];
  for (const run of runs) {
    const invId = run.investigationId;
    if (!invId) continue;
    let allowed = allowedCache.get(invId);
    if (allowed === undefined) {
      const inv = await host.investigations.get(auth.tenant.orgId, invId);
      allowed = Boolean(inv && areAllBusinessesAllowed(scope.allowedBusinessIds, inv.affectedBusinessIds));
      allowedCache.set(invId, allowed);
    }
    if (allowed) filteredRuns.push(run);
  }
  return c.json({ runs: filteredRuns });
});

/* ——— Phase 07: Decision Management & Governed Execution ——— */

ocpLifecycleRoutes.get("/ocp/v1/decisions", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const businessId = c.req.query("businessId")?.trim() || undefined;
  if (businessId && !isAllowedBusiness(scope.allowedBusinessIds, businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const statusParsed = OcpDecisionStatusSchema.safeParse(c.req.query("status"));
  const host = createTavelleOcpHost(db, c.env);
  const decisions = await host.decisions.list(auth.tenant.orgId, {
    businessId,
    status: statusParsed.success ? statusParsed.data : undefined,
    limit: parseLimit(c.req.query("limit")),
  });
  return c.json({
    decisions: decisions.filter((d) => isAllowedBusiness(scope.allowedBusinessIds, d.businessId)),
  });
});

ocpLifecycleRoutes.post("/ocp/v1/decisions", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = OcpDecisionCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid decision payload." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  if (!isAllowedBusiness(scope.allowedBusinessIds, parsed.data.businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const host = createTavelleOcpHost(db, c.env);
  try {
    const decision = await host.decisions.create(auth.tenant.orgId, parsed.data, {
      actorId: auth.tenant.actorUserId,
      actorKind: "human",
    });
    return c.json({ ok: true, decision }, 201);
  } catch (err) {
    if (err instanceof DecisionGovernanceError) {
      return c.json({ error: err.code, message: err.message }, 400);
    }
    throw err;
  }
});

ocpLifecycleRoutes.get("/ocp/v1/decisions/:id", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const decision = await host.decisions.get(auth.tenant.orgId, c.req.param("id"));
  if (!decision || !isAllowedBusiness(scope.allowedBusinessIds, decision.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  const executions = await host.decisions.listExecutions(auth.tenant.orgId, { decisionId: decision.id, limit: 20 });
  return c.json({ decision, executions });
});

ocpLifecycleRoutes.patch("/ocp/v1/decisions/:id", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const existing = await host.decisions.get(auth.tenant.orgId, c.req.param("id"));
  if (!existing || !isAllowedBusiness(scope.allowedBusinessIds, existing.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  try {
    const decision = await host.decisions.update(auth.tenant.orgId, c.req.param("id"), body, {
      actorId: auth.tenant.actorUserId,
    });
    return c.json({ ok: true, decision });
  } catch (err) {
    if (err instanceof DecisionGovernanceError) {
      return c.json({ error: err.code, message: err.message }, err.code === "DECISION_NOT_FOUND" ? 404 : 400);
    }
    throw err;
  }
});

ocpLifecycleRoutes.post("/ocp/v1/decisions/:id/action", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = OcpDecisionActionInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid decision action." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const existing = await host.decisions.get(auth.tenant.orgId, c.req.param("id"));
  if (!existing || !isAllowedBusiness(scope.allowedBusinessIds, existing.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  try {
    const decision = await host.decisions.action(auth.tenant.orgId, c.req.param("id"), parsed.data, {
      actorId: auth.tenant.actorUserId,
      actorKind: "human",
      actorPermissions: actorPermissionsForRole(auth.tenant.role),
    });
    return c.json({ ok: true, decision });
  } catch (err) {
    if (err instanceof DecisionGovernanceError) {
      return c.json({ error: err.code, message: err.message }, err.code === "DECISION_NOT_FOUND" ? 404 : 400);
    }
    throw err;
  }
});

const ExecuteDecisionBodySchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(160),
  mode: z.enum(["dry_run", "simulated"]).default("dry_run"),
});

ocpLifecycleRoutes.post("/ocp/v1/decisions/:id/execute", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = ExecuteDecisionBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Provide idempotencyKey." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const existing = await host.decisions.get(auth.tenant.orgId, c.req.param("id"));
  if (!existing || !isAllowedBusiness(scope.allowedBusinessIds, existing.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  try {
    const result = await host.decisions.execute(auth.tenant.orgId, c.req.param("id"), {
      actorId: auth.tenant.actorUserId,
      actorPermissions: actorPermissionsForRole(auth.tenant.role),
      idempotencyKey: parsed.data.idempotencyKey,
      mode: parsed.data.mode,
    });
    return c.json(result, result.ok ? 200 : 409);
  } catch (err) {
    if (err instanceof DecisionGovernanceError) {
      return c.json({ error: err.code, message: err.message }, err.code === "DECISION_NOT_FOUND" ? 404 : 409);
    }
    throw err;
  }
});

const RollbackBodySchema = z.object({
  executionId: z.string().trim().min(1).max(160),
  reason: z.string().trim().min(3).max(500),
});

ocpLifecycleRoutes.post("/ocp/v1/decisions/:id/rollback", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = RollbackBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Provide executionId and reason." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const decisionId = c.req.param("id");
  const existing = await host.decisions.get(auth.tenant.orgId, decisionId);
  if (!existing || !isAllowedBusiness(scope.allowedBusinessIds, existing.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  const executions = await host.decisions.listExecutions(auth.tenant.orgId, { decisionId, limit: 100 });
  if (!executions.some((e) => e.id === parsed.data.executionId)) {
    return c.json({ error: "not_found" }, 404);
  }
  try {
    const result = await host.decisions.rollback(auth.tenant.orgId, parsed.data.executionId, {
      actorId: auth.tenant.actorUserId,
      reason: parsed.data.reason,
    });
    return c.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof DecisionGovernanceError) {
      return c.json({ error: err.code, message: err.message }, err.code === "DECISION_NOT_FOUND" ? 404 : 409);
    }
    throw err;
  }
});

/* ——— Phase 08: Experiments, Outcome Evaluations & Business Knowledge ——— */

ocpLifecycleRoutes.get("/ocp/v1/experiments", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const businessId = c.req.query("businessId")?.trim() || undefined;
  if (businessId && !isAllowedBusiness(scope.allowedBusinessIds, businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const statusParsed = OcpExperimentStatusSchema.safeParse(c.req.query("status"));
  const host = createTavelleOcpHost(db, c.env);
  const experiments = await host.experiments.list(auth.tenant.orgId, {
    businessId,
    status: statusParsed.success ? statusParsed.data : undefined,
    limit: parseLimit(c.req.query("limit")),
  });
  return c.json({
    experiments: experiments.filter((e) => isAllowedBusiness(scope.allowedBusinessIds, e.businessId)),
  });
});

ocpLifecycleRoutes.post("/ocp/v1/experiments", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = OcpExperimentCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid experiment payload." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  if (!isAllowedBusiness(scope.allowedBusinessIds, parsed.data.businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const host = createTavelleOcpHost(db, c.env);
  const experiment = await host.experiments.create(auth.tenant.orgId, parsed.data);
  return c.json({ ok: true, experiment }, 201);
});

ocpLifecycleRoutes.get("/ocp/v1/experiments/:id", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const experiment = await host.experiments.get(auth.tenant.orgId, c.req.param("id"));
  if (!experiment || !isAllowedBusiness(scope.allowedBusinessIds, experiment.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  return c.json({ experiment });
});

ocpLifecycleRoutes.post("/ocp/v1/experiments/:id/analyze", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const body = (await c.req.json().catch(() => ({}))) as { guardrailsBreached?: string[] } | null;
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const host = createTavelleOcpHost(db, c.env);
  const existing = await host.experiments.get(auth.tenant.orgId, c.req.param("id"));
  if (!existing || !isAllowedBusiness(scope.allowedBusinessIds, existing.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  try {
    const result = await host.experiments.analyze(auth.tenant.orgId, c.req.param("id"), {
      guardrailsBreached: Array.isArray(body?.guardrailsBreached) ? body.guardrailsBreached : undefined,
    });
    return c.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof Error && /not found/i.test(err.message)) {
      return c.json({ error: "not_found" }, 404);
    }
    throw err;
  }
});

ocpLifecycleRoutes.get("/ocp/v1/evaluations", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const businessId = c.req.query("businessId")?.trim() || undefined;
  if (businessId && !isAllowedBusiness(scope.allowedBusinessIds, businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const host = createTavelleOcpHost(db, c.env);
  const evaluations = await host.evaluations.list(auth.tenant.orgId, {
    decisionId: c.req.query("decisionId")?.trim() || undefined,
    businessId,
    limit: parseLimit(c.req.query("limit")),
  });
  return c.json({
    evaluations: evaluations.filter((e) => isAllowedBusiness(scope.allowedBusinessIds, e.businessId)),
  });
});

const CreateEvaluationBodySchema = z.object({
  decisionId: z.string().trim().min(1),
  businessId: z.string().trim().min(1),
  experimentId: z.string().trim().min(1).nullable().optional(),
  windowDays: z.union([z.literal(7), z.literal(14), z.literal(30)]).default(14),
  beforeMetrics: z.record(z.string(), z.number().finite().nullable()),
  afterMetrics: z.record(z.string(), z.number().finite().nullable()),
  primaryMetricKey: z.string().trim().optional(),
  trafficMixChanged: z.boolean().optional(),
  seasonalityNote: z.string().trim().max(500).optional(),
  delayedOutcomesPending: z.boolean().optional(),
});

ocpLifecycleRoutes.post("/ocp/v1/evaluations", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = CreateEvaluationBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid evaluation payload." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  if (!isAllowedBusiness(scope.allowedBusinessIds, parsed.data.businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const host = createTavelleOcpHost(db, c.env);
  const decision = await host.decisions.get(auth.tenant.orgId, parsed.data.decisionId);
  if (!decision || !isAllowedBusiness(scope.allowedBusinessIds, decision.businessId)) {
    return c.json({ error: "not_found" }, 404);
  }
  const evaluation = await host.evaluations.evaluate(auth.tenant.orgId, {
    ...parsed.data,
    experimentId: parsed.data.experimentId ?? undefined,
  });
  return c.json({ ok: true, evaluation }, 201);
});

ocpLifecycleRoutes.get("/ocp/v1/knowledge", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  const businessId = c.req.query("businessId")?.trim() || scope.businessLabels[0]?.id;
  if (!businessId) return c.json({ knowledge: [] });
  if (!isAllowedBusiness(scope.allowedBusinessIds, businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const host = createTavelleOcpHost(db, c.env);
  const knowledge = await host.knowledge.query(auth.tenant.orgId, {
    businessId,
    industry: c.req.query("industry")?.trim() || undefined,
    workflow: c.req.query("workflow")?.trim() || undefined,
    includePortfolioAnonymized: c.req.query("includePortfolio") !== "false",
    includeSuperseded: c.req.query("includeSuperseded") === "true",
    limit: parseLimit(c.req.query("limit")),
  });
  return c.json({ knowledge });
});

const CreateKnowledgeBodySchema = z.object({
  businessId: z.string().trim().nullable().optional(),
  scope: OcpKnowledgeScopeSchema,
  epistemicStatus: OcpKnowledgeEpistemicStatusSchema.default("tentative_learning"),
  title: z.string().trim().min(2).max(200),
  summary: z.string().trim().min(2).max(2000),
  hypothesis: z.string().trim().max(500).nullable().optional(),
  decisionId: z.string().trim().nullable().optional(),
  evaluationId: z.string().trim().nullable().optional(),
  evidenceQuality: z.string().trim().min(1).max(160).default("moderate"),
  limitations: z.array(z.string().trim().max(300)).default([]),
  applicableIndustry: z.string().trim().max(120).nullable().optional(),
  applicableWorkflow: z.string().trim().max(120).nullable().optional(),
});

ocpLifecycleRoutes.post("/ocp/v1/knowledge", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = CreateKnowledgeBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid knowledge payload." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  if (scope.allowedBusinessIds !== null) {
    if (
      parsed.data.scope === "portfolio_anonymized" ||
      !isAllowedBusiness(scope.allowedBusinessIds, parsed.data.businessId)
    ) {
      return c.json({ error: "forbidden" }, 403);
    }
  }
  const host = createTavelleOcpHost(db, c.env);
  const entry = await host.knowledge.record(auth.tenant.orgId, {
    ...parsed.data,
    businessId: parsed.data.businessId ?? null,
  });
  return c.json({ ok: true, entry }, 201);
});

ocpLifecycleRoutes.post("/ocp/v1/knowledge/:id/supersede", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = CreateKnowledgeBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid replacement knowledge payload." }, 400);

  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  if (scope.allowedBusinessIds !== null) {
    const existing = await db
      .select({ businessId: ocpBusinessKnowledge.businessId, scope: ocpBusinessKnowledge.scope })
      .from(ocpBusinessKnowledge)
      .where(
        and(
          eq(ocpBusinessKnowledge.orgId, auth.tenant.orgId),
          eq(ocpBusinessKnowledge.id, c.req.param("id")),
        ),
      )
      .get();
    if (!existing || existing.scope === "portfolio_anonymized" || !isAllowedBusiness(scope.allowedBusinessIds, existing.businessId)) {
      return c.json({ error: "not_found" }, 404);
    }
    if (
      parsed.data.scope === "portfolio_anonymized" ||
      !isAllowedBusiness(scope.allowedBusinessIds, parsed.data.businessId)
    ) {
      return c.json({ error: "forbidden" }, 403);
    }
  }
  const host = createTavelleOcpHost(db, c.env);
  try {
    const res = await host.knowledge.supersede(auth.tenant.orgId, c.req.param("id"), {
      ...parsed.data,
      businessId: parsed.data.businessId ?? null,
    });
    return c.json({ ok: true, ...res });
  } catch (err) {
    if (err instanceof Error && /not found/i.test(err.message)) {
      return c.json({ error: "not_found" }, 404);
    }
    throw err;
  }
});

/* ——— Provider Configuration (strictly non-secret!) ——— */

ocpLifecycleRoutes.get("/ocp/v1/providers/config", async (c) => {
  const auth = await authScope(c);
  if ("status" in auth) return c.json(auth.body, auth.status);
  const db = getDb(c.env);
  const host = createTavelleOcpHost(db, c.env);
  const policies = await host.providers.listConfigs(auth.tenant.orgId);

  return c.json({
    liveExecutionAllowed: c.env.OCP_LIVE_EXECUTION_ENABLED === "1",
    providers: [
      {
        provider: "jev",
        role: "System 1 (Signal Triage)",
        configured: Boolean(c.env.JEV_API_KEY || c.env.JEV_API_URL),
        defaultModel: c.env.JEV_MODEL || "jev-latest",
        policy: policies.find((p) => p.provider === "jev") ?? null,
      },
      {
        provider: "tavily",
        role: "External Research (Quarantined)",
        configured: Boolean(c.env.TAVILY_API_KEY),
        defaultModel: "search-api",
        policy: policies.find((p) => p.provider === "tavily") ?? null,
      },
      {
        provider: "gemini",
        role: "System 2 (Deep Reasoning)",
        configured: Boolean(c.env.GEMINI_API_KEY),
        defaultModel: c.env.GEMINI_SYSTEM2_MODEL || c.env.GEMINI_MODEL || "gemini-2.5-flash",
        policy: policies.find((p) => p.provider === "gemini") ?? null,
      },
    ],
  });
});

ocpLifecycleRoutes.put("/ocp/v1/providers/config", async (c) => {
  const auth = await authScope(c, { requireManage: true });
  if ("status" in auth) return c.json(auth.body, auth.status);
  const parsed = OcpProviderPolicySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid provider policy (secrets forbidden)." },
      400,
    );
  }
  const db = getDb(c.env);
  const scope = await resolveScopedOrgBusinesses(db, auth.tenant.orgId, auth.tenant.membershipId, auth.tenant.role);
  if (scope.isRestricted) {
    return c.json({ error: "forbidden" }, 403);
  }
  const host = createTavelleOcpHost(db, c.env);
  const policy = await host.providers.upsertConfig(auth.tenant.orgId, parsed.data, {
    updatedBy: auth.tenant.actorUserId,
  });
  return c.json({ ok: true, policy });
});
