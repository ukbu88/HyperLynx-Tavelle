import { Hono } from "hono";
import { DocumentOps, DocumentSchema, DocumentViewSchema } from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { recordActivity } from "../activity/service.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import { downloadResponse, previewResponse } from "../portal/onboarding.js";
import {
  getLibraryFile,
  listDocuments,
  removeLibraryFile,
  serializeLibraryFile,
  storeLibraryFile,
} from "./service.js";

export const documentRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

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
  if (!hasModule(tenant, "documents")) {
    return { status: 403, body: { error: "module_disabled", message: "Documents is turned off for this business." } };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

/**
 * Domain op: documents.list — customers' files and the library together.
 * ?view= all | from_customers | shared | private | library; ?customerId= ?projectId= ?q= narrow it.
 */
documentRoutes.get("/documents", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const view = DocumentViewSchema.catch("all").parse(c.req.query("view"));
  const documents = await listDocuments(getDb(c.env), g.tenant, {
    view,
    customerId: c.req.query("customerId") || undefined,
    projectId: c.req.query("projectId") || undefined,
    q: c.req.query("q")?.slice(0, 100) || undefined,
  });
  return c.json({ op: DocumentOps.list, documents: documents.map((d) => DocumentSchema.parse(d)) });
});

/** Domain op: documents.libraryUpload — multipart: `file`. */
documentRoutes.post("/documents/library", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "invalid_body", message: "Choose a file to upload." }, 400);
  }
  const db = getDb(c.env);
  const result = await storeLibraryFile(db, c.env.FILES, g.tenant, { file, userId: g.tenant.actorUserId });
  if ("error" in result) return c.json({ error: "upload_rejected", message: result.error }, 400);
  await recordActivity(db, g.tenant, {
    action: DocumentOps.libraryUpload,
    entityType: "library_file",
    entityId: result.file.id,
    metadata: { fileName: result.file.name },
  });
  return c.json(
    { op: DocumentOps.libraryUpload, document: DocumentSchema.parse(serializeLibraryFile(result.file, null)) },
    201,
  );
});

documentRoutes.get("/documents/library/:id/download", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const file = await getLibraryFile(getDb(c.env), g.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  return (await downloadResponse(c.env.FILES, file)) ?? c.json({ error: "not_found" }, 404);
});

/** A preview of an image or PDF in the library; anything else downloads. */
documentRoutes.get("/documents/library/:id/view", async (c) => {
  const g = guard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const file = await getLibraryFile(getDb(c.env), g.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  return (
    (await previewResponse(c.env.FILES, file)) ??
    (await downloadResponse(c.env.FILES, file)) ??
    c.json({ error: "not_found" }, 404)
  );
});

/** Domain op: documents.libraryRemove */
documentRoutes.delete("/documents/library/:id", async (c) => {
  const g = guard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const file = await getLibraryFile(db, g.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  await removeLibraryFile(db, c.env.FILES, file);
  await recordActivity(db, g.tenant, {
    action: DocumentOps.libraryRemove,
    entityType: "library_file",
    entityId: file.id,
    metadata: { fileName: file.name },
  });
  return c.json({ op: DocumentOps.libraryRemove, id: file.id });
});
