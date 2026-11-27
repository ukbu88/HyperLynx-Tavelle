import { Hono } from "hono";
import {
  TaskCreateInputSchema,
  TaskOps,
  TaskSchema,
  TaskUpdateInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { recordActivity } from "../activity/service.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import { createTask, getTask, listTasks, removeTask, serializeTask, updateTask } from "./service.js";

export const taskRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

/** Session + active business + Tasks on + role permission. Tasks don't need Customers. */
function guard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "tasks")) {
    return {
      status: 403,
      body: { error: "module_disabled", message: "Tasks is turned off for this business." },
    };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

const MESSAGES: Record<string, string> = {
  customer_not_found: "That customer isn’t in this business.",
  project_not_found: "That project isn’t in this business.",
  project_customer_mismatch: "That project belongs to a different customer.",
  assignee_not_member: "That person isn’t part of this organisation.",
};

/**
 * Domain op: tasks.list.
 * ?for=me (mine and nobody's) | all. ?customerId= ?projectId= narrow it. ?done=1 adds the last 30 days' finished ones.
 */
taskRoutes.get("/tasks", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listTasks(getDb(c.env), g.tenant, {
    forUserId: c.req.query("for") === "me" ? g.tenant.actorUserId : undefined,
    customerId: c.req.query("customerId") || undefined,
    projectId: c.req.query("projectId") || undefined,
    includeDone: c.req.query("done") === "1",
  });
  return c.json({ op: TaskOps.list, tasks: rows.map((r) => TaskSchema.parse(serializeTask(r))) });
});

/** Domain op: tasks.create */
taskRoutes.post("/tasks", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = TaskCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." }, 400);
  }
  const db = getDb(c.env);
  const result = await createTask(db, g.tenant, parsed.data, g.tenant.actorUserId);
  if ("error" in result) return c.json({ error: result.error, message: MESSAGES[result.error ?? ""] }, 400);
  const task = result.found.task;
  await recordActivity(db, g.tenant, {
    action: TaskOps.create,
    entityType: "task",
    entityId: task.id,
    metadata: { ...(task.clientId ? { clientId: task.clientId } : {}), title: task.title },
  });
  return c.json({ op: TaskOps.create, task: TaskSchema.parse(serializeTask(result.found)) }, 201);
});

/** Domain ops: tasks.update / tasks.complete / tasks.reopen */
taskRoutes.patch("/tasks/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = TaskUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." }, 400);
  }
  const db = getDb(c.env);
  const found = await getTask(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  const result = await updateTask(db, g.tenant, found.task, parsed.data, g.tenant.actorUserId);
  if ("error" in result) return c.json({ error: result.error, message: MESSAGES[result.error ?? ""] }, 400);
  const task = result.found.task;
  const action = result.finishing ? TaskOps.complete : result.reopening ? TaskOps.reopen : TaskOps.update;
  // Ticking off and reopening are worth a line in the history; small edits aren't.
  if (action !== TaskOps.update) {
    await recordActivity(db, g.tenant, {
      action,
      entityType: "task",
      entityId: task.id,
      metadata: { ...(task.clientId ? { clientId: task.clientId } : {}), title: task.title },
    });
  }
  return c.json({ op: action, task: TaskSchema.parse(serializeTask(result.found)) });
});

/** Domain op: tasks.remove */
taskRoutes.delete("/tasks/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const found = await getTask(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  await removeTask(db, found.task);
  return c.json({ op: TaskOps.remove, id: found.task.id });
});
