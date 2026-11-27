import { Hono } from "hono";
import {
  ProjectFinishInputSchema,
  ProjectOps,
  ProjectSchema,
  ProjectsCreateInputSchema,
  ProjectsUpdateInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { recordActivity } from "../activity/service.js";
import { createRecurring } from "../finance/service.js";
import { tellCustomer, type CustomerEvent } from "../portal/notify.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import {
  createProject,
  getProject,
  finishProject,
  handoverFiles,
  listProjects,
  markFinalInvoiceHandled,
  parseStages,
  removeProject,
  serializeProject,
  updateProject,
} from "./service.js";

export const projectRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

/** Session + active business + Customers and Projects on + role permission. */
function guard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "crm") || !hasModule(tenant, "projects")) {
    return {
      status: 403,
      body: { error: "module_disabled", message: "Projects is turned off for this business." },
    };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

/** Domain op: projects.list — all of the business's projects, or one customer's with ?customerId= */
projectRoutes.get("/projects", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const rows = await listProjects(db, g.tenant, {
    customerId: c.req.query("customerId") || undefined,
  });
  const files = await handoverFiles(
    db,
    rows.map((r) => r.project),
  );
  return c.json({
    op: ProjectOps.list,
    projects: rows.map((r) =>
      ProjectSchema.parse(serializeProject(r.project, r.customerName, files)),
    ),
  });
});

/** Domain op: projects.create */
projectRoutes.post("/projects", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ProjectsCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const result = await createProject(db, g.tenant, parsed.data);
  if ("error" in result) {
    return c.json({ error: result.error, message: "That customer isn’t in this business." }, 400);
  }
  await recordActivity(db, g.tenant, {
    action: ProjectOps.create,
    entityType: "project",
    entityId: result.project.id,
    metadata: { clientId: result.project.clientId, name: result.project.name },
  });
  return c.json(
    {
      op: ProjectOps.create,
      project: ProjectSchema.parse(serializeProject(result.project, result.customerName)),
    },
    201,
  );
});

/**
 * What a change to a project means for the customer, if anything. Finishing
 * and pausing say more than a stage move, so they win when both happen at once.
 */
export function projectEvent(change: {
  project: { name: string; status: string; stages: string; currentStageId: string | null };
  movedTo: string | null;
  statusChanged: boolean;
}): CustomerEvent | null {
  const { project } = change;
  if (change.statusChanged && project.status === "done") {
    return { kind: "project_done", project: project.name };
  }
  if (change.statusChanged && project.status === "on_hold") {
    return { kind: "project_hold", project: project.name };
  }
  if (change.movedTo) {
    const stages = parseStages(project.stages);
    const at = stages.findIndex((s) => s.id === project.currentStageId);
    return {
      kind: "project_stage",
      project: project.name,
      stage: change.movedTo,
      position: at + 1,
      total: stages.length,
    };
  }
  return null;
}

/** Domain ops: projects.update / projects.moveStage / projects.setStatus */
projectRoutes.patch("/projects/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ProjectsUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const found = await getProject(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  const result = await updateProject(db, found.project, parsed.data);
  if ("error" in result) {
    return c.json(
      { error: result.error, message: "One of those stages isn’t part of this project." },
      400,
    );
  }
  const base = { clientId: result.project.clientId, name: result.project.name };
  // One timeline line per kind of change, so the history reads as what happened.
  if (result.movedTo) {
    await recordActivity(db, g.tenant, {
      action: ProjectOps.moveStage,
      entityType: "project",
      entityId: result.project.id,
      metadata: { ...base, to: result.movedTo },
    });
  }
  if (result.statusChanged) {
    await recordActivity(db, g.tenant, {
      action: ProjectOps.setStatus,
      entityType: "project",
      entityId: result.project.id,
      metadata: { ...base, status: result.project.status },
    });
  }
  if (!result.movedTo && !result.statusChanged) {
    await recordActivity(db, g.tenant, {
      action: ProjectOps.update,
      entityType: "project",
      entityId: result.project.id,
      metadata: base,
    });
  }

  // The customer hears about progress on a project they can see, without anyone writing to them.
  if (result.project.customerVisible && hasModule(g.tenant, "portal")) {
    const event = projectEvent(result);
    if (event) {
      const origin = c.req.header("origin") ?? new URL(c.req.url).origin;
      const work = tellCustomer(
        c.env,
        db,
        { orgId: g.tenant.orgId, businessId: g.tenant.businessId, clientId: result.project.clientId },
        event,
        origin,
      );
      try {
        c.executionCtx.waitUntil(work);
      } catch {
        void work;
      }
    }
  }
  return c.json({
    op: ProjectOps.update,
    project: ProjectSchema.parse(
      serializeProject(result.project, found.customerName, await handoverFiles(db, [result.project])),
    ),
  });
});

/**
 * Domain op: projects.finish — the work ends one of two ways: handed over for
 * the customer to run, or kept on to be managed, with a plan they pay for.
 */
projectRoutes.post("/projects/:id/finish", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ProjectFinishInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const found = await getProject(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);

  // A plan is money, so only those who run the finances can set one up.
  const seesMoney = hasModule(g.tenant, "financials") && can(g.tenant.role, "finance:manage");
  if (parsed.data.plan && !seesMoney) {
    return c.json(
      { error: "forbidden", message: "Only owners and admins can set up a plan." },
      403,
    );
  }

  const result = await finishProject(db, g.tenant, found.project, parsed.data);
  if ("error" in result) {
    return c.json(
      { error: result.error, message: "One of those files isn’t on this customer’s account." },
      400,
    );
  }

  let planStarted = false;
  if (parsed.data.plan && parsed.data.ending === "managed") {
    const made = await createRecurring(db, g.tenant, {
      name: parsed.data.plan.name,
      direction: "in",
      amountCents: parsed.data.plan.amountCents,
      gstIncluded: true,
      category: "Hosting and care plans",
      frequency: parsed.data.plan.frequency,
      nextDue: parsed.data.plan.nextDue,
      customerId: result.project.clientId,
    });
    planStarted = !("error" in made);
  }

  await recordActivity(db, g.tenant, {
    action: ProjectOps.finish,
    entityType: "project",
    entityId: result.project.id,
    metadata: {
      clientId: result.project.clientId,
      name: result.project.name,
      ending: parsed.data.ending,
      plan: planStarted,
    },
  });

  if (result.project.customerVisible && hasModule(g.tenant, "portal")) {
    const origin = c.req.header("origin") ?? new URL(c.req.url).origin;
    const work = tellCustomer(
      c.env,
      db,
      { orgId: g.tenant.orgId, businessId: g.tenant.businessId, clientId: result.project.clientId },
      { kind: "project_ended", project: result.project.name, ending: parsed.data.ending },
      origin,
    );
    try {
      c.executionCtx.waitUntil(work);
    } catch {
      void work;
    }
  }

  return c.json({
    op: ProjectOps.finish,
    planStarted,
    project: ProjectSchema.parse(serializeProject(result.project, found.customerName, result.files)),
  });
});

/** Domain op: projects.finalInvoiceDone — the balance has been invoiced, or doesn't need to be. */
projectRoutes.post("/projects/:id/final-invoice/done", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  if (!hasModule(g.tenant, "financials") || !can(g.tenant.role, "finance:manage")) {
    return c.json({ error: "forbidden", message: "Only owners and admins can manage invoices." }, 403);
  }
  const db = getDb(c.env);
  const found = await getProject(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  await markFinalInvoiceHandled(db, found.project);
  await recordActivity(db, g.tenant, {
    action: ProjectOps.finalInvoiceDone,
    entityType: "project",
    entityId: found.project.id,
    metadata: { clientId: found.project.clientId, name: found.project.name },
  });
  return c.json({ op: ProjectOps.finalInvoiceDone });
});

/** Domain op: projects.remove */
projectRoutes.delete("/projects/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const found = await getProject(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  await removeProject(db, found.project);
  await recordActivity(db, g.tenant, {
    action: ProjectOps.remove,
    entityType: "project",
    entityId: found.project.id,
    metadata: { clientId: found.project.clientId, name: found.project.name },
  });
  return c.json({ op: ProjectOps.remove, id: found.project.id });
});
