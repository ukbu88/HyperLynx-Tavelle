import { Hono } from "hono";
import {
  CustomerActivityItemSchema,
  OpportunitiesCreateInputSchema,
  OpportunitiesUpdateInputSchema,
  OpportunityOps,
  OpportunitySchema,
  PipelineOps,
  PipelineSchema,
  PipelinesCreateInputSchema,
  PipelinesUpdateInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import {
  createOpportunity,
  createPipeline,
  listOpportunities,
  listOpportunityHistory,
  listPipelines,
  serializeOpportunity,
  updateOpportunity,
  updatePipeline,
} from "./service.js";

export const salesRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

/** Session + active business + Customers and Sales pipeline on + role permission. */
function guard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "crm") || !hasModule(tenant, "sales")) {
    return {
      status: 403,
      body: {
        error: "module_disabled",
        message: "Sales pipeline is turned off for this business.",
      },
    };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

const MESSAGES: Record<string, string> = {
  customer_not_found: "That customer isn’t in this business.",
  pipeline_not_found: "That pipeline isn’t in this business.",
  stage_not_in_pipeline: "That stage isn’t part of this pipeline.",
  owner_not_member: "The owner has to be someone in this organisation.",
  unknown_stage: "One of those stages isn’t part of this pipeline.",
};

function messageFor(code: string | undefined) {
  return code ? MESSAGES[code] : undefined;
}

/** Domain op: pipelines.list */
salesRoutes.get("/pipelines", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listPipelines(getDb(c.env), g.tenant);
  return c.json({ op: PipelineOps.list, pipelines: rows.map((p) => PipelineSchema.parse(p)) });
});

/** Domain op: pipelines.create */
salesRoutes.post("/pipelines", async (c) => {
  const g = guard(c, "org:manage");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = PipelinesCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const id = await createPipeline(db, g.tenant, parsed.data);
  const pipeline = (await listPipelines(db, g.tenant)).find((p) => p.id === id);
  return c.json({ op: PipelineOps.create, pipeline: PipelineSchema.parse(pipeline) }, 201);
});

/** Domain op: pipelines.update — rename, and add, rename, reorder or remove stages. */
salesRoutes.patch("/pipelines/:id", async (c) => {
  const g = guard(c, "org:manage");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = PipelinesUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const result = await updatePipeline(getDb(c.env), g.tenant, c.req.param("id"), parsed.data);
  if ("error" in result) {
    if (result.error === "not_found") return c.json({ error: "not_found" }, 404);
    if (result.error === "stage_in_use") {
      return c.json(
        {
          error: result.error,
          message: `Move the open opportunities out of ${result.stages.join(", ")} first.`,
        },
        409,
      );
    }
    return c.json({ error: result.error, message: messageFor(result.error) }, 400);
  }
  return c.json({ op: PipelineOps.update, pipeline: PipelineSchema.parse(result.pipeline) });
});

/** Domain op: opportunities.list — ?pipelineId= and/or ?customerId= */
salesRoutes.get("/opportunities", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listOpportunities(getDb(c.env), g.tenant, {
    pipelineId: c.req.query("pipelineId") || undefined,
    clientId: c.req.query("customerId") || undefined,
  });
  return c.json({
    op: OpportunityOps.list,
    opportunities: rows.map((r) => OpportunitySchema.parse(serializeOpportunity(r))),
  });
});

/** Domain op: opportunities.create */
salesRoutes.post("/opportunities", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = OpportunitiesCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const result = await createOpportunity(getDb(c.env), g.tenant, parsed.data);
  if ("error" in result) {
    return c.json({ error: result.error, message: messageFor(result.error) }, 400);
  }
  return c.json(
    {
      op: OpportunityOps.create,
      opportunity: OpportunitySchema.parse(serializeOpportunity(result.opportunity)),
    },
    201,
  );
});

/**
 * Domain ops: opportunities.update / moveStage / markWon / markLost / reopen.
 * One endpoint; the history records which of those it was.
 */
salesRoutes.patch("/opportunities/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = OpportunitiesUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const result = await updateOpportunity(getDb(c.env), g.tenant, c.req.param("id"), parsed.data);
  if ("error" in result) {
    if (result.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json({ error: result.error, message: messageFor(result.error) }, 400);
  }
  return c.json({
    op: OpportunityOps.update,
    opportunity: OpportunitySchema.parse(serializeOpportunity(result.opportunity)),
  });
});

/** Domain op: opportunities.history */
salesRoutes.get("/opportunities/:id/history", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listOpportunityHistory(getDb(c.env), g.tenant, c.req.param("id"));
  if (!rows) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: OpportunityOps.history,
    history: rows.map((r) => {
      let metadata: Record<string, unknown> | null = null;
      try {
        metadata = r.metadata ? (JSON.parse(r.metadata) as Record<string, unknown>) : null;
      } catch {
        metadata = null;
      }
      return CustomerActivityItemSchema.parse({
        id: r.id,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        actorName: r.actorName || r.actorEmail || null,
        metadata,
        createdAt: r.createdAt.toISOString(),
      });
    }),
  });
});
