import { CustomerFileSchema, FileOps, FileShareInputSchema } from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { recordActivity } from "../../activity/service.js";
import {
  customerExists,
  downloadResponse,
  getFileInBusiness,
  listFiles,
  previewResponse,
  projectIsCustomers,
  removeFile,
  serializeFile,
  storeLooseFile,
  updateFile,
} from "../onboarding.js";
import { fileHasSignoff } from "../signoffs.js";
import { CHECKLIST, createPortalRouter, scopeOf, staffGuard } from "./shared.js";

export const fileRoutes = createPortalRouter();

/** Staff download of a customer's file. */
fileRoutes.get("/files/:id/download", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const file = await getFileInBusiness(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  return (await downloadResponse(c.env.FILES, file)) ?? c.json({ error: "not_found" }, 404);
});

/** Staff preview of an image or PDF; anything else downloads. */
fileRoutes.get("/files/:id/view", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const file = await getFileInBusiness(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  return (
    (await previewResponse(c.env.FILES, file)) ??
    (await downloadResponse(c.env.FILES, file)) ??
    c.json({ error: "not_found" }, 404)
  );
});

/** Domain op: files.list — everything held for this customer, from both sides. */
fileRoutes.get("/customers/:id/files", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const files = await listFiles(db, scope);
  return c.json({
    op: FileOps.list,
    files: files.map((f) => CustomerFileSchema.parse(serializeFile(f))),
  });
});

/** Domain op: files.staffUpload — multipart: `file`, and `shared=1` to let the customer see it. */
fileRoutes.post("/customers/:id/files", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "invalid_body", message: "Choose a file to upload." }, 400);
  }
  const projectField = form?.get("projectId");
  const projectId = typeof projectField === "string" && projectField ? projectField : null;
  if (projectId && !(await projectIsCustomers(db, scope, projectId))) {
    return c.json({ error: "project_not_found", message: "That project isn’t this customer’s." }, 400);
  }
  const result = await storeLooseFile(db, c.env.FILES, scope, {
    file,
    by: "staff",
    userId: guard.tenant.actorUserId,
    sharedWithCustomer: form?.get("shared") === "1",
    projectId,
  });
  if ("error" in result) return c.json({ error: "upload_rejected", message: result.error }, 400);
  await recordActivity(db, guard.tenant, {
    action: FileOps.staffUpload,
    entityType: "customer_file",
    entityId: result.file.id,
    metadata: {
      clientId: scope.clientId,
      projectId: result.file.projectId,
      fileName: result.file.name,
      shared: result.file.sharedWithCustomer,
    },
  });
  return c.json(
    { op: FileOps.staffUpload, file: CustomerFileSchema.parse(serializeFile(result.file)) },
    201,
  );
});

/**
 * Domain op: files.setShared — only files the business uploaded can be shared or hidden.
 * Any of the customer's files can be moved onto one of their projects, or off it.
 */
fileRoutes.patch("/files/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = FileShareInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const file = await getFileInBusiness(db, guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  const { sharedWithCustomer, projectId } = parsed.data;
  if (projectId && !(await projectIsCustomers(db, scopeOf(guard.tenant, file.clientId), projectId))) {
    return c.json({ error: "project_not_found", message: "That project isn’t this customer’s." }, 400);
  }
  if (sharedWithCustomer === undefined || sharedWithCustomer === file.sharedWithCustomer) {
    const moved = await updateFile(db, file, { projectId });
    return c.json({ op: FileOps.setShared, file: CustomerFileSchema.parse(serializeFile(moved)) });
  }
  if (file.uploadedByKind !== "staff") {
    return c.json(
      { error: "customer_file", message: "The customer sent this file, so they can always see it." },
      409,
    );
  }
  if (!sharedWithCustomer && (await fileHasSignoff(db, file.id))) {
    return c.json(
      {
        error: "file_in_use",
        message: "This file was sent for approval or signature, so it stays shared.",
      },
      409,
    );
  }
  const updated = await updateFile(db, file, { sharedWithCustomer, projectId });
  await recordActivity(db, guard.tenant, {
    action: FileOps.setShared,
    entityType: "customer_file",
    entityId: file.id,
    metadata: { clientId: file.clientId, fileName: file.name, shared: updated.sharedWithCustomer },
  });
  return c.json({ op: FileOps.setShared, file: CustomerFileSchema.parse(serializeFile(updated)) });
});

/** Domain op: files.remove — a file that was sent for approval or signature is kept as the record. */
fileRoutes.delete("/files/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const file = await getFileInBusiness(db, guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  if (await fileHasSignoff(db, file.id)) {
    return c.json(
      {
        error: "file_in_use",
        message: "This file was sent for approval or signature, so it’s kept as the record.",
      },
      409,
    );
  }
  await removeFile(db, c.env.FILES, file);
  await recordActivity(db, guard.tenant, {
    action: FileOps.remove,
    entityType: "customer_file",
    entityId: file.id,
    metadata: { clientId: file.clientId, fileName: file.name },
  });
  return c.json({ op: FileOps.remove, id: file.id });
});
