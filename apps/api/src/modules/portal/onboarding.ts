import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  businessModuleConfig,
  clients,
  customerFiles,
  customerRequests,
  customerSteps,
  onboardingTemplates,
  type TavelleDb,
} from "@tavelle/db";
import {
  MAX_FILES_PER_CUSTOMER,
  MAX_FILES_PER_STEP,
  MAX_UPLOAD_BYTES,
  PortalSettingsSchema,
  TemplateStepSchema,
  stepRuleError,
  type PortalSettings,
  type RequestUpdateInput,
  type StepCreateInput,
  type StepUpdateInput,
  type TemplateStep,
} from "@tavelle/contracts";
import { z } from "zod";
import { newId } from "../../lib/ids.js";

/** Org + business + customer: every query here is pinned to all three. */
export type CustomerScope = { orgId: string; businessId: string; clientId: string };

type StepRow = typeof customerSteps.$inferSelect;
type FileRow = typeof customerFiles.$inferSelect;
type RequestRow = typeof customerRequests.$inferSelect;

export function serializeFile(f: FileRow) {
  return {
    id: f.id,
    stepId: f.stepId,
    name: f.name,
    size: f.size,
    uploadedByKind: f.uploadedByKind as "staff" | "customer",
    sharedWithCustomer: f.sharedWithCustomer,
    createdAt: f.createdAt.toISOString(),
  };
}

export function serializeStep(s: StepRow, files: FileRow[]) {
  return {
    id: s.id,
    clientId: s.clientId,
    title: s.title,
    description: s.description,
    assignee: s.assignee as "business" | "customer",
    kind: s.kind as "check" | "upload",
    customerVisible: s.customerVisible,
    status: s.status as "open" | "done",
    position: s.position,
    doneAt: s.doneAt?.toISOString() ?? null,
    doneByKind: (s.doneByKind as "staff" | "customer" | null) ?? null,
    files: files.filter((f) => f.stepId === s.id).map(serializeFile),
  };
}

export function serializeRequest(r: RequestRow) {
  return {
    id: r.id,
    clientId: r.clientId,
    authorName: r.authorName,
    body: r.body,
    status: r.status as "open" | "answered" | "closed",
    reply: r.reply,
    repliedAt: r.repliedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function customerExists(db: TavelleDb, scope: CustomerScope) {
  const row = await db
    .select({ id: clients.id })
    .from(clients)
    .where(
      and(
        eq(clients.id, scope.clientId),
        eq(clients.orgId, scope.orgId),
        eq(clients.businessId, scope.businessId),
        isNull(clients.deletedAt),
      ),
    )
    .get();
  return Boolean(row);
}

/* ——— Portal settings (per business) ——— */

export function parsePortalSettings(raw: string | null | undefined): PortalSettings {
  if (!raw) return PortalSettingsSchema.parse({});
  try {
    return PortalSettingsSchema.parse(JSON.parse(raw));
  } catch {
    return PortalSettingsSchema.parse({});
  }
}

async function portalConfigRow(db: TavelleDb, orgId: string, businessId: string) {
  return db
    .select()
    .from(businessModuleConfig)
    .where(
      and(
        eq(businessModuleConfig.orgId, orgId),
        eq(businessModuleConfig.businessId, businessId),
        eq(businessModuleConfig.moduleKey, "portal"),
      ),
    )
    .get();
}

export async function getPortalSettings(db: TavelleDb, orgId: string, businessId: string) {
  return parsePortalSettings((await portalConfigRow(db, orgId, businessId))?.settings);
}

export async function setPortalSettings(
  db: TavelleDb,
  orgId: string,
  businessId: string,
  settings: PortalSettings,
) {
  const row = await portalConfigRow(db, orgId, businessId);
  const now = new Date();
  if (row) {
    await db
      .update(businessModuleConfig)
      .set({ settings: JSON.stringify(settings), updatedAt: now })
      .where(eq(businessModuleConfig.id, row.id));
  } else {
    // Settings can be prepared before the feature is switched on.
    await db.insert(businessModuleConfig).values({
      id: newId(),
      orgId,
      businessId,
      moduleKey: "portal",
      enabled: false,
      settings: JSON.stringify(settings),
      createdAt: now,
      updatedAt: now,
    });
  }
  return settings;
}

/* ——— Steps ——— */

function stepWhere(scope: CustomerScope) {
  return and(
    eq(customerSteps.orgId, scope.orgId),
    eq(customerSteps.businessId, scope.businessId),
    eq(customerSteps.clientId, scope.clientId),
  );
}

function fileWhere(scope: CustomerScope) {
  return and(
    eq(customerFiles.orgId, scope.orgId),
    eq(customerFiles.businessId, scope.businessId),
    eq(customerFiles.clientId, scope.clientId),
  );
}

export async function listSteps(db: TavelleDb, scope: CustomerScope) {
  const [steps, files] = await Promise.all([
    db
      .select()
      .from(customerSteps)
      .where(stepWhere(scope))
      .orderBy(asc(customerSteps.position), asc(customerSteps.createdAt))
      .all(),
    db.select().from(customerFiles).where(fileWhere(scope)).orderBy(asc(customerFiles.createdAt)).all(),
  ]);
  return { steps, files };
}

async function nextPosition(db: TavelleDb, scope: CustomerScope) {
  const row = await db
    .select({ max: sql<number | null>`max(${customerSteps.position})` })
    .from(customerSteps)
    .where(stepWhere(scope))
    .get();
  return (row?.max ?? 0) + 1;
}

export async function createStep(db: TavelleDb, scope: CustomerScope, input: StepCreateInput) {
  const now = new Date();
  const row: StepRow = {
    id: newId(),
    ...scope,
    title: input.title,
    description: input.description ?? null,
    assignee: input.assignee,
    kind: input.kind,
    customerVisible: input.customerVisible,
    status: "open",
    position: await nextPosition(db, scope),
    doneAt: null,
    doneByKind: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(customerSteps).values(row);
  return row;
}

/** A step looked up by id alone, then checked against the business — never trust the id. */
export async function getStepInBusiness(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  stepId: string,
) {
  return db
    .select()
    .from(customerSteps)
    .where(
      and(
        eq(customerSteps.id, stepId),
        eq(customerSteps.orgId, where.orgId),
        eq(customerSteps.businessId, where.businessId),
      ),
    )
    .get();
}

export async function updateStep(
  db: TavelleDb,
  step: StepRow,
  input: StepUpdateInput,
  by: "staff" | "customer",
) {
  const now = new Date();
  const customerVisible = input.customerVisible ?? step.customerVisible;
  const ruleError = stepRuleError({ assignee: step.assignee, kind: step.kind, customerVisible });
  if (ruleError) return { error: ruleError };

  const statusPatch =
    input.status === undefined || input.status === step.status
      ? {}
      : input.status === "done"
        ? { status: "done", doneAt: now, doneByKind: by }
        : { status: "open", doneAt: null, doneByKind: null };
  const patch = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    customerVisible,
    ...statusPatch,
    updatedAt: now,
  };
  await db.update(customerSteps).set(patch).where(eq(customerSteps.id, step.id));
  return { step: { ...step, ...patch } as StepRow };
}

export async function removeStep(db: TavelleDb, step: StepRow) {
  // Files uploaded against the step stay on the customer (step_id becomes null).
  await db.delete(customerSteps).where(eq(customerSteps.id, step.id));
}

/** Per customer, how many visible checklist steps are still theirs to do. */
export async function customerStepsWaiting(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
) {
  const rows = await db
    .select({
      clientId: customerSteps.clientId,
      customerName: clients.name,
      count: sql<number>`count(*)`,
    })
    .from(customerSteps)
    .innerJoin(clients, eq(clients.id, customerSteps.clientId))
    .where(
      and(
        eq(customerSteps.orgId, where.orgId),
        eq(customerSteps.businessId, where.businessId),
        eq(customerSteps.assignee, "customer"),
        eq(customerSteps.status, "open"),
        eq(customerSteps.customerVisible, true),
        isNull(clients.deletedAt),
      ),
    )
    .groupBy(customerSteps.clientId, clients.name)
    .all();
  return rows.map((r) => ({ ...r, count: Number(r.count) }));
}

/* ——— Templates ——— */

function parseTemplateSteps(raw: string): TemplateStep[] {
  try {
    return z.array(TemplateStepSchema).parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

export async function listTemplates(db: TavelleDb, where: { orgId: string; businessId: string }) {
  const rows = await db
    .select()
    .from(onboardingTemplates)
    .where(
      and(
        eq(onboardingTemplates.orgId, where.orgId),
        eq(onboardingTemplates.businessId, where.businessId),
      ),
    )
    .orderBy(asc(onboardingTemplates.name))
    .all();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    steps: parseTemplateSteps(r.steps),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function saveTemplateFromCustomer(
  db: TavelleDb,
  scope: CustomerScope,
  name: string,
) {
  const { steps } = await listSteps(db, scope);
  if (steps.length === 0) return { error: "empty_checklist" as const };
  const templateSteps: TemplateStep[] = steps.map((s) => ({
    title: s.title,
    description: s.description,
    assignee: s.assignee as "business" | "customer",
    kind: s.kind as "check" | "upload",
    customerVisible: s.customerVisible,
  }));
  const id = newId();
  const createdAt = new Date();
  await db.insert(onboardingTemplates).values({
    id,
    orgId: scope.orgId,
    businessId: scope.businessId,
    name,
    steps: JSON.stringify(templateSteps),
    createdAt,
  });
  return { template: { id, name, steps: templateSteps, createdAt: createdAt.toISOString() } };
}

export async function removeTemplate(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  templateId: string,
) {
  const row = await db
    .select()
    .from(onboardingTemplates)
    .where(
      and(
        eq(onboardingTemplates.id, templateId),
        eq(onboardingTemplates.orgId, where.orgId),
        eq(onboardingTemplates.businessId, where.businessId),
      ),
    )
    .get();
  if (!row) return false;
  await db.delete(onboardingTemplates).where(eq(onboardingTemplates.id, row.id));
  return true;
}

/** Adds the template's steps to the end of the customer's checklist. */
export async function applyTemplate(db: TavelleDb, scope: CustomerScope, templateId: string) {
  const template = (await listTemplates(db, scope)).find((t) => t.id === templateId);
  if (!template) return null;
  let position = await nextPosition(db, scope);
  const now = new Date();
  for (const s of template.steps) {
    await db.insert(customerSteps).values({
      id: newId(),
      ...scope,
      title: s.title,
      description: s.description ?? null,
      assignee: s.assignee,
      kind: s.kind,
      customerVisible: s.customerVisible,
      status: "open",
      position: position++,
      createdAt: now,
      updatedAt: now,
    });
  }
  return template.steps.length;
}

/* ——— Files (bytes in R2, index in D1) ——— */

/** Keep a readable name but nothing that could act as a path or control sequence. */
export function safeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 180);
  return cleaned || "file";
}

export function uploadBlocker(
  step: { assignee: string; kind: string; customerVisible: boolean },
  file: { size: number },
  existingCount: number,
): string | null {
  if (step.kind !== "upload" || step.assignee !== "customer" || !step.customerVisible) {
    return "This step doesn’t take a file.";
  }
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) {
    return `Files can be up to ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`;
  }
  if (existingCount >= MAX_FILES_PER_STEP) {
    return `This step already has ${MAX_FILES_PER_STEP} files.`;
  }
  return null;
}

export async function storeCustomerUpload(
  db: TavelleDb,
  bucket: R2Bucket,
  scope: CustomerScope,
  opts: { step: StepRow; file: File; userId: string },
) {
  const existing = await db
    .select({ count: sql<number>`count(*)` })
    .from(customerFiles)
    .where(eq(customerFiles.stepId, opts.step.id))
    .get();
  const blocker = uploadBlocker(opts.step, opts.file, Number(existing?.count ?? 0));
  if (blocker) return { error: blocker };

  const row = await putFile(db, bucket, scope, {
    file: opts.file,
    stepId: opts.step.id,
    by: "customer",
    userId: opts.userId,
    sharedWithCustomer: false,
  });
  // Supplying the file is what completes the step; staff can reopen it.
  await updateStep(db, opts.step, { status: "done" }, "customer");
  return { file: row };
}

async function sha256OfBytes(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Bytes to R2, index row to D1. Every upload, from either side, goes through here. */
async function putFile(
  db: TavelleDb,
  bucket: R2Bucket,
  scope: CustomerScope,
  opts: {
    file: File;
    stepId: string | null;
    by: "staff" | "customer";
    userId: string;
    sharedWithCustomer: boolean;
  },
) {
  const id = newId();
  const name = safeFileName(opts.file.name);
  const r2Key = `org/${scope.orgId}/business/${scope.businessId}/customer/${scope.clientId}/${id}`;
  const bytes = await opts.file.arrayBuffer();
  await bucket.put(r2Key, bytes, {
    httpMetadata: { contentType: "application/octet-stream" },
    customMetadata: { originalName: name },
  });
  const row: FileRow = {
    id,
    ...scope,
    stepId: opts.stepId,
    name,
    contentType: opts.file.type || "application/octet-stream",
    size: opts.file.size,
    r2Key,
    uploadedByKind: opts.by,
    uploadedByUserId: opts.userId,
    sharedWithCustomer: opts.sharedWithCustomer,
    sha256: await sha256OfBytes(bytes),
    createdAt: new Date(),
  };
  await db.insert(customerFiles).values(row);
  return row;
}

/** Size and count limits for a file that isn't tied to a checklist step. */
export function looseUploadBlocker(file: { size: number }, existingCount: number): string | null {
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) {
    return `Files can be up to ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`;
  }
  if (existingCount >= MAX_FILES_PER_CUSTOMER) {
    return `This account already holds ${MAX_FILES_PER_CUSTOMER} files. Remove some first.`;
  }
  return null;
}

/** A file sent outside the checklist: by staff for the customer, or by the customer at any time. */
export async function storeLooseFile(
  db: TavelleDb,
  bucket: R2Bucket,
  scope: CustomerScope,
  opts: { file: File; by: "staff" | "customer"; userId: string; sharedWithCustomer: boolean },
) {
  const existing = await db
    .select({ count: sql<number>`count(*)` })
    .from(customerFiles)
    .where(fileWhere(scope))
    .get();
  const blocker = looseUploadBlocker(opts.file, Number(existing?.count ?? 0));
  if (blocker) return { error: blocker };
  return { file: await putFile(db, bucket, scope, { ...opts, stepId: null }) };
}

export async function listFiles(db: TavelleDb, scope: CustomerScope) {
  return db
    .select()
    .from(customerFiles)
    .where(fileWhere(scope))
    .orderBy(desc(customerFiles.createdAt))
    .all();
}

export async function setFileShared(db: TavelleDb, file: FileRow, sharedWithCustomer: boolean) {
  await db
    .update(customerFiles)
    .set({ sharedWithCustomer })
    .where(eq(customerFiles.id, file.id));
  return { ...file, sharedWithCustomer };
}

export async function removeFile(db: TavelleDb, bucket: R2Bucket, file: FileRow) {
  await db.delete(customerFiles).where(eq(customerFiles.id, file.id));
  await bucket.delete(file.r2Key);
}

/** What a customer may open: anything they sent, and staff files shared with them. */
export function customerCanSeeFile(file: { uploadedByKind: string; sharedWithCustomer: boolean }) {
  return file.uploadedByKind === "customer" || file.sharedWithCustomer;
}

export async function getFile(db: TavelleDb, scope: CustomerScope, fileId: string) {
  return db
    .select()
    .from(customerFiles)
    .where(and(eq(customerFiles.id, fileId), fileWhere(scope)))
    .get();
}

export async function getFileInBusiness(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  fileId: string,
) {
  return db
    .select()
    .from(customerFiles)
    .where(
      and(
        eq(customerFiles.id, fileId),
        eq(customerFiles.orgId, where.orgId),
        eq(customerFiles.businessId, where.businessId),
      ),
    )
    .get();
}

/**
 * Uploaded bytes are never rendered by the app's origin: always a download,
 * always an opaque type, never sniffed.
 */
export async function downloadResponse(bucket: R2Bucket, file: FileRow) {
  const object = await bucket.get(file.r2Key);
  if (!object) return null;
  const fallback = file.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(object.body, {
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(file.size),
      "content-disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}

/* ——— Requests ——— */

export async function listRequests(db: TavelleDb, scope: CustomerScope) {
  return db
    .select()
    .from(customerRequests)
    .where(
      and(
        eq(customerRequests.orgId, scope.orgId),
        eq(customerRequests.businessId, scope.businessId),
        eq(customerRequests.clientId, scope.clientId),
      ),
    )
    .orderBy(desc(customerRequests.createdAt))
    .all();
}

export async function createRequest(
  db: TavelleDb,
  scope: CustomerScope,
  author: { userId: string; name: string },
  body: string,
) {
  const row: RequestRow = {
    id: newId(),
    ...scope,
    authorName: author.name,
    authorUserId: author.userId,
    body,
    status: "open",
    reply: null,
    repliedByUserId: null,
    repliedAt: null,
    createdAt: new Date(),
  };
  await db.insert(customerRequests).values(row);
  return row;
}

export async function getRequestInBusiness(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  requestId: string,
) {
  return db
    .select()
    .from(customerRequests)
    .where(
      and(
        eq(customerRequests.id, requestId),
        eq(customerRequests.orgId, where.orgId),
        eq(customerRequests.businessId, where.businessId),
      ),
    )
    .get();
}

export async function updateRequest(
  db: TavelleDb,
  request: RequestRow,
  input: RequestUpdateInput,
  staffUserId: string,
) {
  const now = new Date();
  const patch = {
    ...(input.reply !== undefined
      ? { reply: input.reply, repliedByUserId: staffUserId, repliedAt: now }
      : {}),
    // Replying answers the request unless a status was chosen explicitly.
    status: input.status ?? (input.reply !== undefined ? "answered" : request.status),
  };
  await db.update(customerRequests).set(patch).where(eq(customerRequests.id, request.id));
  return { ...request, ...patch } as RequestRow;
}

/** Open requests per customer, for badges on the staff side. */
export async function openRequestCounts(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  clientIds: string[],
) {
  if (clientIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({ clientId: customerRequests.clientId, count: sql<number>`count(*)` })
    .from(customerRequests)
    .where(
      and(
        eq(customerRequests.orgId, where.orgId),
        eq(customerRequests.businessId, where.businessId),
        eq(customerRequests.status, "open"),
        inArray(customerRequests.clientId, clientIds),
      ),
    )
    .groupBy(customerRequests.clientId)
    .all();
  return new Map(rows.map((r) => [r.clientId, Number(r.count)]));
}

/** Every open request in the business, newest first, with the customer's name. */
export async function listOpenRequests(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
) {
  return db
    .select({
      id: customerRequests.id,
      clientId: customerRequests.clientId,
      customerName: clients.name,
      authorName: customerRequests.authorName,
      body: customerRequests.body,
      createdAt: customerRequests.createdAt,
    })
    .from(customerRequests)
    .innerJoin(clients, eq(clients.id, customerRequests.clientId))
    .where(
      and(
        eq(customerRequests.orgId, where.orgId),
        eq(customerRequests.businessId, where.businessId),
        eq(customerRequests.status, "open"),
        isNull(clients.deletedAt),
      ),
    )
    .orderBy(desc(customerRequests.createdAt))
    .limit(50)
    .all();
}
