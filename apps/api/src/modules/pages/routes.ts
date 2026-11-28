import { Hono } from "hono";
import {
  PageCreateInputSchema,
  PageKindSchema,
  PageOps,
  PageSchema,
  PageSummarySchema,
  PageUpdateInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { recordActivity } from "../activity/service.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import {
  archivePage,
  createPage,
  getPageRow,
  listPages,
  loadPage,
  makeTasksFromChecklist,
  serializePageSummary,
  updatePage,
} from "./service.js";

export const pageRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

/** Pages are internal writing: anyone in the business can read, writers can write. */
function guard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "pages")) {
    return { status: 403, body: { error: "module_disabled", message: "Pages is turned off for this business." } };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

const MESSAGES: Record<string, string> = {
  customer_not_found: "That customer isn’t in this business.",
  project_not_found: "That project isn’t in this business.",
  project_customer_mismatch: "That project belongs to a different customer.",
  parent_not_found: "That page couldn’t be found.",
  parent_is_self: "A page can’t sit inside itself.",
  event_not_found: "That meeting couldn’t be found.",
  bad_content: "That page couldn’t be read.",
  too_long: "This page is too long to save. Split it into a few pages.",
};
const problem = (code: string | undefined) => ({ error: code ?? "invalid", message: code ? MESSAGES[code] : undefined });

/**
 * Domain op: pages.list.
 * ?kind= ?customerId= ?projectId= narrow it; ?top=1 keeps to pages at the top level; ?q= searches.
 */
pageRoutes.get("/pages", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const kind = PageKindSchema.safeParse(c.req.query("kind"));
  const rows = await listPages(getDb(c.env), g.tenant, {
    kind: kind.success ? kind.data : undefined,
    customerId: c.req.query("customerId") || undefined,
    projectId: c.req.query("projectId") || undefined,
    parentId: c.req.query("top") === "1" ? null : undefined,
    q: c.req.query("q") || undefined,
  });
  return c.json({ op: PageOps.list, pages: rows.map((r) => PageSummarySchema.parse(serializePageSummary(r))) });
});

pageRoutes.get("/pages/:id", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const found = await getPageRow(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  return c.json({ page: PageSchema.parse(await loadPage(db, g.tenant, found)) });
});

/** Domain op: pages.create */
pageRoutes.post("/pages", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = PageCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  const db = getDb(c.env);
  const result = await createPage(db, g.tenant, parsed.data, g.tenant.actorUserId);
  if ("error" in result) return c.json(problem(result.error), 400);
  const page = result.found.page;
  if (page.clientId) {
    await recordActivity(db, g.tenant, {
      action: PageOps.create,
      entityType: "page",
      entityId: page.id,
      metadata: { clientId: page.clientId, title: page.title || "Untitled page", kind: page.kind },
    });
  }
  return c.json({ op: PageOps.create, page: PageSchema.parse(await loadPage(db, g.tenant, result.found)) }, 201);
});

/** Domain op: pages.update — saved as you write, so it records nothing on the timeline. */
pageRoutes.patch("/pages/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = PageUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  const db = getDb(c.env);
  const found = await getPageRow(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  const result = await updatePage(db, g.tenant, found.page, parsed.data, g.tenant.actorUserId);
  if ("error" in result) return c.json(problem(result.error), 400);
  return c.json({ op: PageOps.update, page: PageSchema.parse(await loadPage(db, g.tenant, result.found)) });
});

/** Domain op: pages.makeTasks — open checklist items become tasks on the page's customer. */
pageRoutes.post("/pages/:id/tasks", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  if (!hasModule(g.tenant, "tasks")) {
    return c.json({ error: "module_disabled", message: "Tasks is turned off for this business." }, 403);
  }
  const db = getDb(c.env);
  const found = await getPageRow(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  const result = await makeTasksFromChecklist(db, g.tenant, found.page, g.tenant.actorUserId);
  return c.json({
    op: PageOps.makeTasks,
    made: result.made,
    page: PageSchema.parse(await loadPage(db, g.tenant, result.found)),
  });
});

/** Domain op: pages.archive */
pageRoutes.delete("/pages/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const found = await getPageRow(db, g.tenant, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  await archivePage(db, g.tenant, found.page);
  return c.json({ op: PageOps.archive, id: found.page.id });
});
