import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  businessModuleConfig,
  clients,
  customerFiles,
  projects,
  customerSteps,
  onboardingTemplates,
  type TavelleDb,
} from "@tavelle/db";
import {
  bytesMatchType,
  fileTypeBlocker,
  previewTypeOf,
  MAX_FILES_PER_CUSTOMER,
  MAX_FILES_PER_STEP,
  MAX_UPLOAD_BYTES,
  PortalSettingsSchema,
  TemplateStepSchema,
  stepRuleError,
  type PortalSettings,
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

export function serializeFile(f: FileRow) {
  return {
    id: f.id,
    stepId: f.stepId,
    name: f.name,
    size: f.size,
    uploadedByKind: f.uploadedByKind as "staff" | "customer",
    sharedWithCustomer: f.sharedWithCustomer,
    projectId: f.projectId,
    preview: previewTypeOf(f.name) !== null,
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
    kind: s.kind as "check" | "upload" | "answer",
    customerVisible: s.customerVisible,
    status: s.status as "open" | "done",
    position: s.position,
    doneAt: s.doneAt?.toISOString() ?? null,
    doneByKind: (s.doneByKind as "staff" | "customer" | null) ?? null,
    answer: s.answer,
    files: files.filter((f) => f.stepId === s.id).map(serializeFile),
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
    answer: null,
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

/** The customer's reply to a step that asks a question. Answering it is what completes it. */
export async function answerStep(db: TavelleDb, step: StepRow, answer: string) {
  const now = new Date();
  const patch = { answer, status: "done", doneAt: now, doneByKind: "customer", updatedAt: now };
  await db.update(customerSteps).set(patch).where(eq(customerSteps.id, step.id));
  return { ...step, ...patch } as StepRow;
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
    kind: s.kind as "check" | "upload" | "answer",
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

/** Empty, too big, or a type that isn't allowed: the checks every upload gets. */
export function fileBlocker(file: { size: number; name: string }): string | null {
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) {
    return `Files can be up to ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`;
  }
  return fileTypeBlocker(file.name);
}

export function uploadBlocker(
  step: { assignee: string; kind: string; customerVisible: boolean },
  file: { size: number; name: string },
  existingCount: number,
): string | null {
  if (step.kind !== "upload" || step.assignee !== "customer" || !step.customerVisible) {
    return "This step doesn’t take a file.";
  }
  const problem = fileBlocker(file);
  if (problem) return problem;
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

export async function sha256OfBytes(bytes: ArrayBuffer) {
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
    projectId?: string | null;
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
    projectId: opts.projectId ?? null,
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
export function looseUploadBlocker(file: { size: number; name: string }, existingCount: number): string | null {
  const problem = fileBlocker(file);
  if (problem) return problem;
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
  opts: {
    file: File;
    by: "staff" | "customer";
    userId: string;
    sharedWithCustomer: boolean;
    projectId?: string | null;
  },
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

/** What serving a stored file needs: customer files and library files both have it. */
type StoredFile = { r2Key: string; name: string; size: number };

function dispositionName(name: string) {
  const fallback = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * A download: always an opaque type, never sniffed, never rendered by the
 * app's origin. Every file can be downloaded this way.
 */
export async function downloadResponse(bucket: R2Bucket, file: StoredFile) {
  const object = await bucket.get(file.r2Key);
  if (!object) return null;
  return new Response(object.body, {
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(file.size),
      "content-disposition": `attachment; ${dispositionName(file.name)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}

/**
 * What a preview may do: show the one image or PDF, and nothing else. No
 * script, no requests out, and only inside Tavelle's own pages.
 */
export const PREVIEW_CSP =
  "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'";

/**
 * A preview, for PNG, JPEG, GIF, WebP and PDF only, and only when the bytes
 * really are that type. Anything else gets null, and the caller downloads it.
 */
export async function previewResponse(bucket: R2Bucket, file: StoredFile) {
  const type = previewTypeOf(file.name);
  if (!type) return null;
  const object = await bucket.get(file.r2Key);
  if (!object) return null;
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (!bytesMatchType(type, bytes.subarray(0, 16))) return null;
  return new Response(bytes, {
    headers: {
      "content-type": type,
      "content-length": String(bytes.byteLength),
      "content-disposition": `inline; ${dispositionName(file.name)}`,
      "content-security-policy": PREVIEW_CSP,
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "private, no-store",
    },
  });
}

/** Share or hide a file, or move it to a project (null takes it off). */
export async function updateFile(
  db: TavelleDb,
  file: FileRow,
  patch: { sharedWithCustomer?: boolean; projectId?: string | null },
) {
  const set: Partial<FileRow> = {};
  if (patch.sharedWithCustomer !== undefined) set.sharedWithCustomer = patch.sharedWithCustomer;
  if (patch.projectId !== undefined) set.projectId = patch.projectId;
  if (Object.keys(set).length > 0) {
    await db.update(customerFiles).set(set).where(eq(customerFiles.id, file.id));
  }
  return { ...file, ...set };
}

/** Whether a project is this customer's, in this business: a file can only go on one of those. */
export async function projectIsCustomers(db: TavelleDb, scope: CustomerScope, projectId: string) {
  const row = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.orgId, scope.orgId),
        eq(projects.businessId, scope.businessId),
        eq(projects.clientId, scope.clientId),
      ),
    )
    .get();
  return Boolean(row);
}
