import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  businesses,
  contentItems,
  publications,
  repairMedia,
  repairRecords,
  websiteConnections,
  type TavelleDb,
} from "@tavelle/db";
import {
  CONNECTOR_PROTOCOL_VERSION,
  MAX_REPAIR_MEDIA_PER_RECORD,
  type CaptureSource,
  type CaptureStatus,
  type ContentItem,
  type ContentLifecycleStatus,
  type ContentType,
  type ContentUpdateInput,
  type DeviceCategory,
  type PrivacyFlag,
  type Publication,
  type RepairContentSummary,
  type RepairCreateInput,
  type RepairMedia,
  type RepairMediaRole,
  type RepairOutcome,
  type RepairRecord,
  type RepairSourceSystem,
  type RepairUpdateInput,
  type ScheduleCadence,
  type SelectedMedia,
  type WebsiteConnection,
} from "@tavelle/contracts";
import type { BusinessTenantContext, Env } from "../../env.js";
import { newId } from "../../lib/ids.js";
import { runtimeOf } from "../../lib/runtime.js";
import { slugify } from "../../lib/slug.js";
import { safeFileName, sha256OfBytes } from "../portal/onboarding.js";
import { encryptSecret, generateConnectorCredential } from "./crypto.js";
import { generateRepairContentDraft } from "./generate.js";
import { validateRepairImage } from "./media-sanitize.js";
import { scanAndRedactSensitiveInfo } from "./privacy.js";

type Scope = { orgId: string; businessId: string };
type RepairRow = typeof repairRecords.$inferSelect;
type MediaRow = typeof repairMedia.$inferSelect;
type ContentRow = typeof contentItems.$inferSelect;
type ConnectionRow = typeof websiteConnections.$inferSelect;
type PublicationRow = typeof publications.$inferSelect;

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function connectorEncryptionKey(env: Env): string {
  const key = env.CONNECTOR_SECRET_KEY?.trim() || env.BETTER_AUTH_SECRET?.trim();
  if (!key) {
    throw new Error("BETTER_AUTH_SECRET or CONNECTOR_SECRET_KEY is required to store connector credentials.");
  }
  return key;
}

export function serializeMedia(m: MediaRow): RepairMedia {
  return {
    id: m.id,
    orgId: m.orgId,
    businessId: m.businessId,
    repairRecordId: m.repairRecordId,
    role: m.role as RepairMediaRole,
    fileName: m.fileName,
    contentType: m.contentType,
    size: m.size,
    sortOrder: m.sortOrder,
    viewUrl: `/api/repairs/${m.repairRecordId}/media/${m.id}/view`,
    createdAt: m.createdAt.toISOString(),
  };
}

export function serializeContent(row: ContentRow): ContentItem {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    repairRecordId: row.repairRecordId,
    status: row.status as ContentLifecycleStatus,
    contentType: (row.contentType as ContentType) || "repair_case",
    slug: row.slug,
    title: row.title,
    summary: row.summary ?? "",
    faultDescription: row.faultDescription,
    diagnosisSummary: row.diagnosisSummary ?? "",
    workSummary: row.workSummary,
    outcomeSummary: row.outcomeSummary,
    deviceCategory: row.deviceCategory as DeviceCategory,
    serviceCategories: parseJson<string[]>(row.serviceCategories, []),
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    searchKeywords: parseJson<string[]>(row.searchKeywords, []),
    selectedMedia: parseJson<SelectedMedia[]>(row.selectedMedia, []),
    privacyFlags: parseJson<PrivacyFlag[]>(row.privacyFlags, []),
    privacyReviewed: Boolean(row.privacyReviewed),
    generatedByModel: row.generatedByModel ?? null,
    generatedAt: row.generatedAt?.toISOString() ?? null,
    approvedByUserId: row.approvedByUserId ?? null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    scheduledFor: row.scheduledFor?.toISOString() ?? null,
    scheduledConnectionId: row.scheduledConnectionId ?? null,
    rejectionReason: row.rejectionReason ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function summarizeContent(row: ContentRow): RepairContentSummary {
  const flags = parseJson<PrivacyFlag[]>(row.privacyFlags, []);
  return {
    id: row.id,
    status: row.status as ContentLifecycleStatus,
    contentType: (row.contentType as ContentType) || "repair_case",
    title: row.title,
    version: row.version,
    privacyReviewed: Boolean(row.privacyReviewed),
    unresolvedFlagCount: flags.filter((f) => !f.resolved).length,
    scheduledFor: row.scheduledFor?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializeRepair(
  row: RepairRow,
  opts?: {
    media?: MediaRow[];
    mediaCount?: number;
    latestContent?: ContentRow | null;
  },
): RepairRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    technicianUserId: row.technicianUserId ?? null,
    technicianName: row.technicianName,
    captureSource: row.captureSource as CaptureSource,
    captureStatus: ((row.captureStatus as CaptureStatus) || "completed"),
    sourceSystem: ((row.sourceSystem as RepairSourceSystem) || "tavelle"),
    sourceReference: row.sourceReference ?? null,
    clientId: row.clientId ?? null,
    deviceCategory: row.deviceCategory as DeviceCategory,
    manufacturer: row.manufacturer,
    model: row.model,
    reportedFault: row.reportedFault,
    initialCondition: row.initialCondition ?? "",
    diagnosedFault: row.diagnosedFault ?? "",
    diagnosisAndRepair: row.diagnosisAndRepair,
    componentsInvolved: parseJson<string[]>(row.componentsInvolved, []),
    testingValidation: row.testingValidation ?? "",
    repairOutcome: row.repairOutcome as RepairOutcome,
    technicianNotes: row.technicianNotes,
    completedAt: row.completedAt?.toISOString() ?? null,
    submittedAt: row.submittedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    mediaCount: opts?.mediaCount ?? opts?.media?.length,
    media: opts?.media ? opts.media.map(serializeMedia) : undefined,
    latestContent: opts?.latestContent ? summarizeContent(opts.latestContent) : null,
  };
}

export function serializeConnection(row: ConnectionRow): WebsiteConnection {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    name: row.name,
    endpointUrl: row.endpointUrl,
    protocolVersion: row.protocolVersion,
    credentialPrefix: row.credentialPrefix,
    status: row.status as "active" | "revoked",
    createdByUserId: row.createdByUserId ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
    lastError: row.lastError ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializePublication(
  row: PublicationRow,
  extra?: { websiteName?: string; contentTitle?: string; contentSlug?: string },
): Publication {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    contentItemId: row.contentItemId,
    websiteConnectionId: row.websiteConnectionId,
    websiteName: extra?.websiteName,
    contentTitle: extra?.contentTitle,
    contentSlug: extra?.contentSlug,
    action: row.action as "publish" | "update" | "unpublish",
    status: row.status as "pending" | "published" | "unpublished" | "failed",
    idempotencyKey: row.idempotencyKey,
    externalId: row.externalId ?? null,
    liveUrl: row.liveUrl ?? null,
    attemptCount: row.attemptCount,
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    lastHttpStatus: row.lastHttpStatus ?? null,
    lastError: row.lastError ?? null,
    publishedByUserId: row.publishedByUserId ?? null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    unpublishedAt: row.unpublishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/* ——— Repairs & private media ——— */

export async function createRepairRecord(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  actorName: string,
  input: RepairCreateInput,
): Promise<RepairRow> {
  const id = newId();
  const now = new Date();
  const captureStatus: CaptureStatus = input.captureStatus ?? "completed";
  await db.insert(repairRecords).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    technicianUserId: tenant.actorUserId,
    technicianName: actorName.trim() || "Technician",
    captureSource: input.captureSource,
    captureStatus,
    sourceSystem: input.sourceSystem ?? "tavelle",
    sourceReference: input.sourceReference?.trim() || null,
    clientId: input.clientId?.trim() || null,
    deviceCategory: input.deviceCategory,
    manufacturer: input.manufacturer,
    model: input.model,
    reportedFault: input.reportedFault,
    initialCondition: input.initialCondition ?? "",
    diagnosedFault: input.diagnosedFault ?? "",
    diagnosisAndRepair: input.diagnosisAndRepair ?? "",
    componentsInvolved: JSON.stringify(input.componentsInvolved ?? []),
    testingValidation: input.testingValidation ?? "",
    repairOutcome: input.repairOutcome ?? "repaired",
    technicianNotes: input.technicianNotes ?? "",
    completedAt: captureStatus === "completed" ? now : null,
    submittedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  const row = await db
    .select()
    .from(repairRecords)
    .where(eq(repairRecords.id, id))
    .get();
  return row!;
}

export async function updateRepairRecord(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  repairId: string,
  patch: RepairUpdateInput,
): Promise<
  | { repair: RepairRow; justCompleted: boolean }
  | { error: string; status: 400 | 404 }
> {
  const existing = await getRepairRecordRow(db, tenant, repairId);
  if (!existing) return { error: "Repair record not found.", status: 404 };

  const nextStatus: CaptureStatus =
    patch.captureStatus ?? ((existing.captureStatus as CaptureStatus) || "completed");
  const nextDiagnosisAndRepair =
    patch.diagnosisAndRepair !== undefined
      ? patch.diagnosisAndRepair
      : existing.diagnosisAndRepair;

  if (nextStatus === "completed" && nextDiagnosisAndRepair.trim().length === 0) {
    return {
      error: "Describe the diagnosis and repair performed before completing.",
      status: 400,
    };
  }

  const justCompleted =
    existing.captureStatus !== "completed" && nextStatus === "completed";
  const now = new Date();
  await db
    .update(repairRecords)
    .set({
      captureStatus: nextStatus,
      sourceSystem: patch.sourceSystem ?? existing.sourceSystem,
      sourceReference:
        patch.sourceReference !== undefined
          ? patch.sourceReference?.trim() || null
          : existing.sourceReference,
      clientId:
        patch.clientId !== undefined
          ? patch.clientId?.trim() || null
          : existing.clientId,
      deviceCategory: patch.deviceCategory ?? existing.deviceCategory,
      manufacturer: patch.manufacturer ?? existing.manufacturer,
      model: patch.model ?? existing.model,
      reportedFault: patch.reportedFault ?? existing.reportedFault,
      initialCondition: patch.initialCondition ?? existing.initialCondition,
      diagnosedFault: patch.diagnosedFault ?? existing.diagnosedFault,
      diagnosisAndRepair: nextDiagnosisAndRepair,
      componentsInvolved:
        patch.componentsInvolved !== undefined
          ? JSON.stringify(patch.componentsInvolved)
          : existing.componentsInvolved,
      testingValidation: patch.testingValidation ?? existing.testingValidation,
      repairOutcome: patch.repairOutcome ?? existing.repairOutcome,
      technicianNotes: patch.technicianNotes ?? existing.technicianNotes,
      completedAt:
        nextStatus === "completed" ? existing.completedAt ?? now : null,
      updatedAt: now,
    })
    .where(eq(repairRecords.id, existing.id));

  const updated = (await getRepairRecordRow(db, tenant, existing.id))!;
  return { repair: updated, justCompleted };
}

export async function getRepairRecordRow(
  db: TavelleDb,
  scope: Scope,
  repairId: string,
): Promise<RepairRow | null> {
  const row = await db
    .select()
    .from(repairRecords)
    .where(
      and(
        eq(repairRecords.id, repairId),
        eq(repairRecords.orgId, scope.orgId),
        eq(repairRecords.businessId, scope.businessId),
      ),
    )
    .get();
  return row ?? null;
}

export async function listRepairRecords(
  db: TavelleDb,
  scope: Scope,
): Promise<RepairRecord[]> {
  const rows = await db
    .select()
    .from(repairRecords)
    .where(
      and(
        eq(repairRecords.orgId, scope.orgId),
        eq(repairRecords.businessId, scope.businessId),
      ),
    )
    .orderBy(desc(repairRecords.submittedAt))
    .limit(250)
    .all();

  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const mediaByRepair = new Map<string, MediaRow[]>();
  const contentByRepair = new Map<string, ContentRow>();

  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const mediaRows = await db
      .select()
      .from(repairMedia)
      .where(
        and(
          eq(repairMedia.orgId, scope.orgId),
          eq(repairMedia.businessId, scope.businessId),
          inArray(repairMedia.repairRecordId, chunk),
        ),
      )
      .orderBy(asc(repairMedia.sortOrder), asc(repairMedia.createdAt))
      .all();
    for (const m of mediaRows) {
      const list = mediaByRepair.get(m.repairRecordId) ?? [];
      list.push(m);
      mediaByRepair.set(m.repairRecordId, list);
    }

    const cRows = await db
      .select()
      .from(contentItems)
      .where(
        and(
          eq(contentItems.orgId, scope.orgId),
          eq(contentItems.businessId, scope.businessId),
          inArray(contentItems.repairRecordId, chunk),
        ),
      )
      .orderBy(desc(contentItems.updatedAt))
      .all();
    for (const c of cRows) {
      if (!contentByRepair.has(c.repairRecordId)) {
        contentByRepair.set(c.repairRecordId, c);
      }
    }
  }

  return rows.map((r) =>
    serializeRepair(r, {
      media: mediaByRepair.get(r.id) ?? [],
      latestContent: contentByRepair.get(r.id) ?? null,
    }),
  );
}

export async function getRepairRecordWithDetails(
  db: TavelleDb,
  scope: Scope,
  repairId: string,
): Promise<{
  repair: RepairRecord;
  contentItems: ContentItem[];
} | null> {
  const row = await getRepairRecordRow(db, scope, repairId);
  if (!row) return null;

  const [mediaRows, cRows] = await Promise.all([
    db
      .select()
      .from(repairMedia)
      .where(
        and(
          eq(repairMedia.orgId, scope.orgId),
          eq(repairMedia.businessId, scope.businessId),
          eq(repairMedia.repairRecordId, repairId),
        ),
      )
      .orderBy(asc(repairMedia.sortOrder), asc(repairMedia.createdAt))
      .all(),
    db
      .select()
      .from(contentItems)
      .where(
        and(
          eq(contentItems.orgId, scope.orgId),
          eq(contentItems.businessId, scope.businessId),
          eq(contentItems.repairRecordId, repairId),
        ),
      )
      .orderBy(desc(contentItems.updatedAt))
      .all(),
  ]);

  return {
    repair: serializeRepair(row, {
      media: mediaRows,
      latestContent: cRows[0] ?? null,
    }),
    contentItems: cRows.map(serializeContent),
  };
}

export async function storeRepairMedia(
  db: TavelleDb,
  bucket: R2Bucket,
  tenant: BusinessTenantContext,
  input: {
    repairRecordId: string;
    role: RepairMediaRole;
    file: File;
  },
): Promise<{ media: MediaRow } | { error: string; status: 400 | 404 }> {
  const repair = await getRepairRecordRow(db, tenant, input.repairRecordId);
  if (!repair) return { error: "Repair record not found.", status: 404 };

  const existing = await db
    .select({ id: repairMedia.id })
    .from(repairMedia)
    .where(
      and(
        eq(repairMedia.orgId, tenant.orgId),
        eq(repairMedia.businessId, tenant.businessId),
        eq(repairMedia.repairRecordId, repair.id),
      ),
    )
    .all();
  if (existing.length >= MAX_REPAIR_MEDIA_PER_RECORD) {
    return {
      error: `Each repair can hold up to ${MAX_REPAIR_MEDIA_PER_RECORD} photos.`,
      status: 400,
    };
  }

  const arrayBuf = await input.file.arrayBuffer();
  const rawBytes = new Uint8Array(arrayBuf);
  const validation = validateRepairImage(input.file, rawBytes);
  if (!validation.ok) return { error: validation.message, status: 400 };

  const id = newId();
  const safeName = safeFileName(input.file.name || `photo.${validation.extension}`);
  const r2Key = `org/${tenant.orgId}/biz/${tenant.businessId}/repairs/${repair.id}/${id}.${validation.extension}`;
  const sha256 = await sha256OfBytes(arrayBuf);

  // Store original photo privately in R2 (never publicly exposed by default).
  await bucket.put(r2Key, rawBytes, {
    httpMetadata: {
      contentType: validation.contentType,
      cacheControl: "private, max-age=3600",
    },
  });

  const now = new Date();
  await db.insert(repairMedia).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    repairRecordId: repair.id,
    role: input.role,
    fileName: safeName,
    contentType: validation.contentType,
    size: rawBytes.byteLength,
    r2Key,
    sha256,
    uploadedByUserId: tenant.actorUserId,
    sortOrder: existing.length,
    createdAt: now,
  });

  const row = await db
    .select()
    .from(repairMedia)
    .where(eq(repairMedia.id, id))
    .get();
  return { media: row! };
}

export async function getRepairMediaRow(
  db: TavelleDb,
  scope: Scope,
  repairId: string,
  mediaId: string,
): Promise<MediaRow | null> {
  const row = await db
    .select()
    .from(repairMedia)
    .where(
      and(
        eq(repairMedia.id, mediaId),
        eq(repairMedia.repairRecordId, repairId),
        eq(repairMedia.orgId, scope.orgId),
        eq(repairMedia.businessId, scope.businessId),
      ),
    )
    .get();
  return row ?? null;
}

export async function deleteRepairMedia(
  db: TavelleDb,
  bucket: R2Bucket,
  media: MediaRow,
) {
  await bucket.delete(media.r2Key).catch(() => {});
  await db
    .delete(repairMedia)
    .where(
      and(
        eq(repairMedia.id, media.id),
        eq(repairMedia.orgId, media.orgId),
        eq(repairMedia.businessId, media.businessId),
      ),
    );
}

/* ——— Content items & approval lifecycle ——— */

export async function generateContentForRepair(
  env: Env,
  db: TavelleDb,
  tenant: BusinessTenantContext,
  repairId: string,
): Promise<{ content: ContentRow } | { error: string; status: 404 }> {
  const repair = await getRepairRecordRow(db, tenant, repairId);
  if (!repair) return { error: "Repair record not found.", status: 404 };

  const [mediaRows, biz] = await Promise.all([
    db
      .select()
      .from(repairMedia)
      .where(
        and(
          eq(repairMedia.orgId, tenant.orgId),
          eq(repairMedia.businessId, tenant.businessId),
          eq(repairMedia.repairRecordId, repair.id),
        ),
      )
      .orderBy(asc(repairMedia.sortOrder), asc(repairMedia.createdAt))
      .all(),
    db
      .select({ name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, tenant.businessId))
      .get(),
  ]);

  const generated = await generateRepairContentDraft(env, {
    id: repair.id,
    deviceCategory: repair.deviceCategory as DeviceCategory,
    manufacturer: repair.manufacturer,
    model: repair.model,
    reportedFault: repair.reportedFault,
    initialCondition: repair.initialCondition ?? "",
    diagnosedFault: repair.diagnosedFault ?? "",
    diagnosisAndRepair: repair.diagnosisAndRepair,
    componentsInvolved: parseJson<string[]>(repair.componentsInvolved, []),
    testingValidation: repair.testingValidation ?? "",
    repairOutcome: repair.repairOutcome as RepairOutcome,
    technicianNotes: repair.technicianNotes,
    businessContext: biz ? { name: biz.name } : undefined,
    media: mediaRows.map((m) => ({
      id: m.id,
      role: m.role as RepairMediaRole,
      fileName: m.fileName,
      sortOrder: m.sortOrder,
    })),
  });

  const existing = await db
    .select()
    .from(contentItems)
    .where(
      and(
        eq(contentItems.orgId, tenant.orgId),
        eq(contentItems.businessId, tenant.businessId),
        eq(contentItems.repairRecordId, repair.id),
      ),
    )
    .orderBy(desc(contentItems.updatedAt))
    .get();

  const now = new Date();
  if (existing) {
    // Regenerating resets status to draft and clears previous approval so
    // explicit re-approval is always required before publishing.
    await db
      .update(contentItems)
      .set({
        status: "draft",
        contentType: "repair_case",
        slug: generated.slug,
        title: generated.title,
        summary: generated.summary,
        faultDescription: generated.faultDescription,
        diagnosisSummary: generated.diagnosisSummary,
        workSummary: generated.workSummary,
        outcomeSummary: generated.outcomeSummary,
        deviceCategory: generated.deviceCategory,
        serviceCategories: JSON.stringify(generated.serviceCategories),
        seoTitle: generated.seoTitle,
        seoDescription: generated.seoDescription,
        searchKeywords: JSON.stringify(generated.searchKeywords),
        selectedMedia: JSON.stringify(generated.selectedMedia),
        privacyFlags: JSON.stringify(generated.privacyFlags),
        privacyReviewed: false,
        generatedByModel: generated.generatedByModel,
        generatedAt: now,
        approvedByUserId: null,
        approvedAt: null,
        scheduledFor: null,
        scheduledConnectionId: null,
        rejectionReason: null,
        version: existing.version + 1,
        updatedAt: now,
      })
      .where(eq(contentItems.id, existing.id));

    const updated = await db
      .select()
      .from(contentItems)
      .where(eq(contentItems.id, existing.id))
      .get();
    return { content: updated! };
  }

  const id = newId();
  await db.insert(contentItems).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    repairRecordId: repair.id,
    status: "draft",
    contentType: "repair_case",
    slug: generated.slug,
    title: generated.title,
    summary: generated.summary,
    faultDescription: generated.faultDescription,
    diagnosisSummary: generated.diagnosisSummary,
    workSummary: generated.workSummary,
    outcomeSummary: generated.outcomeSummary,
    deviceCategory: generated.deviceCategory,
    serviceCategories: JSON.stringify(generated.serviceCategories),
    seoTitle: generated.seoTitle,
    seoDescription: generated.seoDescription,
    searchKeywords: JSON.stringify(generated.searchKeywords),
    selectedMedia: JSON.stringify(generated.selectedMedia),
    privacyFlags: JSON.stringify(generated.privacyFlags),
    privacyReviewed: false,
    generatedByModel: generated.generatedByModel,
    generatedAt: now,
    approvedByUserId: null,
    approvedAt: null,
    rejectionReason: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  const created = await db
    .select()
    .from(contentItems)
    .where(eq(contentItems.id, id))
    .get();
  return { content: created! };
}

export async function listContentItems(
  db: TavelleDb,
  scope: Scope,
  status?: ContentLifecycleStatus,
): Promise<ContentRow[]> {
  return db
    .select()
    .from(contentItems)
    .where(
      and(
        eq(contentItems.orgId, scope.orgId),
        eq(contentItems.businessId, scope.businessId),
        status ? eq(contentItems.status, status) : undefined,
      ),
    )
    .orderBy(desc(contentItems.updatedAt))
    .limit(250)
    .all();
}

export async function getContentItemRow(
  db: TavelleDb,
  scope: Scope,
  contentId: string,
): Promise<ContentRow | null> {
  const row = await db
    .select()
    .from(contentItems)
    .where(
      and(
        eq(contentItems.id, contentId),
        eq(contentItems.orgId, scope.orgId),
        eq(contentItems.businessId, scope.businessId),
      ),
    )
    .get();
  return row ?? null;
}

export async function updateContentItem(
  db: TavelleDb,
  scope: Scope,
  contentId: string,
  patch: ContentUpdateInput,
): Promise<ContentRow | null> {
  const existing = await getContentItemRow(db, scope, contentId);
  if (!existing) return null;

  // Validate any selectedMedia IDs belong to this repair record & tenant.
  let nextSelectedMedia = existing.selectedMedia;
  if (patch.selectedMedia !== undefined) {
    const validMedia = await db
      .select({ id: repairMedia.id })
      .from(repairMedia)
      .where(
        and(
          eq(repairMedia.orgId, scope.orgId),
          eq(repairMedia.businessId, scope.businessId),
          eq(repairMedia.repairRecordId, existing.repairRecordId),
        ),
      )
      .all();
    const validIds = new Set(validMedia.map((m) => m.id));
    const filtered = patch.selectedMedia.filter((m) => validIds.has(m.mediaId));
    nextSelectedMedia = JSON.stringify(filtered);
  }

  // Re-scan edited text fields for sensitive info when content copy changes.
  const currentFlags =
    patch.privacyFlags ?? parseJson<PrivacyFlag[]>(existing.privacyFlags, []);
  const copyChanged =
    patch.title !== undefined ||
    patch.summary !== undefined ||
    patch.faultDescription !== undefined ||
    patch.diagnosisSummary !== undefined ||
    patch.workSummary !== undefined ||
    patch.outcomeSummary !== undefined ||
    patch.seoTitle !== undefined ||
    patch.seoDescription !== undefined ||
    patch.selectedMedia !== undefined;

  let nextFlags = currentFlags;
  if (copyChanged) {
    const scan = scanAndRedactSensitiveInfo(
      {
        title: patch.title ?? existing.title,
        summary: patch.summary ?? existing.summary,
        faultDescription: patch.faultDescription ?? existing.faultDescription,
        diagnosisSummary: patch.diagnosisSummary ?? existing.diagnosisSummary,
        workSummary: patch.workSummary ?? existing.workSummary,
        outcomeSummary: patch.outcomeSummary ?? existing.outcomeSummary,
        seoTitle: patch.seoTitle ?? existing.seoTitle,
        seoDescription: patch.seoDescription ?? existing.seoDescription,
      },
      currentFlags,
    );
    nextFlags = scan.flags;
  }

  // Editing substantive copy on an approved/scheduled/published/rejected item returns it to draft
  // so an approver signs off on the exact version that goes live.
  const contentEdited =
    copyChanged || patch.slug !== undefined || patch.serviceCategories !== undefined;
  const resetToDraft =
    contentEdited &&
    (existing.status === "approved" ||
      existing.status === "scheduled" ||
      existing.status === "published" ||
      existing.status === "rejected");

  const nextSlug =
    patch.slug !== undefined
      ? slugify(patch.slug) || existing.slug
      : existing.slug;

  const now = new Date();
  await db
    .update(contentItems)
    .set({
      slug: nextSlug,
      title: patch.title ?? existing.title,
      summary: patch.summary ?? existing.summary,
      faultDescription: patch.faultDescription ?? existing.faultDescription,
      diagnosisSummary: patch.diagnosisSummary ?? existing.diagnosisSummary,
      workSummary: patch.workSummary ?? existing.workSummary,
      outcomeSummary: patch.outcomeSummary ?? existing.outcomeSummary,
      deviceCategory: patch.deviceCategory ?? existing.deviceCategory,
      serviceCategories:
        patch.serviceCategories !== undefined
          ? JSON.stringify(patch.serviceCategories)
          : existing.serviceCategories,
      seoTitle: patch.seoTitle ?? existing.seoTitle,
      seoDescription: patch.seoDescription ?? existing.seoDescription,
      searchKeywords:
        patch.searchKeywords !== undefined
          ? JSON.stringify(patch.searchKeywords)
          : existing.searchKeywords,
      selectedMedia: nextSelectedMedia,
      privacyFlags: JSON.stringify(nextFlags),
      privacyReviewed:
        patch.privacyReviewed !== undefined
          ? patch.privacyReviewed
          : resetToDraft
            ? false
            : existing.privacyReviewed,
      status: resetToDraft ? "draft" : existing.status,
      approvedByUserId: resetToDraft ? null : existing.approvedByUserId,
      approvedAt: resetToDraft ? null : existing.approvedAt,
      scheduledFor: resetToDraft ? null : existing.scheduledFor,
      scheduledConnectionId: resetToDraft ? null : existing.scheduledConnectionId,
      rejectionReason: resetToDraft ? null : existing.rejectionReason,
      version: contentEdited ? existing.version + 1 : existing.version,
      updatedAt: now,
    })
    .where(eq(contentItems.id, existing.id));

  return (await getContentItemRow(db, scope, existing.id))!;
}

export async function approveContentItem(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contentId: string,
): Promise<{ content: ContentRow } | { error: string; status: 400 | 404 }> {
  const existing = await getContentItemRow(db, tenant, contentId);
  if (!existing) return { error: "Content draft not found.", status: 404 };

  const flags = parseJson<PrivacyFlag[]>(existing.privacyFlags, []);
  const unresolved = flags.filter((f) => f?.resolved !== true);
  if (unresolved.length > 0) {
    return {
      error: `Resolve ${unresolved.length} privacy flag${unresolved.length === 1 ? "" : "s"} before approving.`,
      status: 400,
    };
  }
  if (!existing.privacyReviewed) {
    return {
      error: "Confirm the privacy and accuracy review before approving.",
      status: 400,
    };
  }

  const now = new Date();
  await db
    .update(contentItems)
    .set({
      status: "approved",
      approvedByUserId: tenant.actorUserId,
      approvedAt: now,
      rejectionReason: null,
      updatedAt: now,
    })
    .where(eq(contentItems.id, existing.id));

  return { content: (await getContentItemRow(db, tenant, existing.id))! };
}

export async function rejectContentItem(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contentId: string,
  reason: string,
): Promise<{ content: ContentRow } | { error: string; status: 404 }> {
  const existing = await getContentItemRow(db, tenant, contentId);
  if (!existing) return { error: "Content draft not found.", status: 404 };

  const now = new Date();
  await db
    .update(contentItems)
    .set({
      status: "rejected",
      approvedByUserId: null,
      approvedAt: null,
      scheduledFor: null,
      scheduledConnectionId: null,
      rejectionReason: reason.trim(),
      updatedAt: now,
    })
    .where(eq(contentItems.id, existing.id));

  return { content: (await getContentItemRow(db, tenant, existing.id))! };
}

/* ——— Scheduling & batch review ——— */

const AEST_OFFSET_MS = 10 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Computes natural morning release slots (09:30 AEST / UTC+10) for batch-scheduled
 * repair cases so a week's bench work trickles out steadily instead of all at once.
 */
export function computeNaturalScheduleSlots(
  count: number,
  cadence: ScheduleCadence,
  startFrom: Date = new Date(),
): Date[] {
  if (count <= 0) return [];
  const slots: Date[] = [];

  // Start at 09:30 AEST on the reference day (shifted to next day if already past).
  const aestNow = new Date(startFrom.getTime() + AEST_OFFSET_MS);
  const cursor = new Date(
    Date.UTC(
      aestNow.getUTCFullYear(),
      aestNow.getUTCMonth(),
      aestNow.getUTCDate(),
      9,
      30,
      0,
      0,
    ),
  );
  if (cursor.getTime() <= aestNow.getTime() + 60_000) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const pushCurrent = () => {
    slots.push(new Date(cursor.getTime() - AEST_OFFSET_MS));
  };

  if (cadence === "weekends") {
    while (slots.length < count) {
      const dow = cursor.getUTCDay();
      if (dow === 0 || dow === 6) {
        pushCurrent();
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return slots;
  }

  if (cadence === "spread_week") {
    // Mon (1), Wed (3), Fri (5), Sun (0) release cadence.
    const allowed = new Set([0, 1, 3, 5]);
    while (slots.length < count) {
      if (allowed.has(cursor.getUTCDay())) {
        pushCurrent();
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return slots;
  }

  const stepDays = cadence === "every_2_days" ? 2 : 1;
  for (let i = 0; i < count; i++) {
    slots.push(new Date(cursor.getTime() - AEST_OFFSET_MS + i * stepDays * DAY_MS));
  }
  return slots;
}

export async function scheduleContentItem(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contentId: string,
  input: { websiteConnectionId: string; scheduledFor: string },
): Promise<{ content: ContentRow } | { error: string; status: 400 | 404 }> {
  const existing = await getContentItemRow(db, tenant, contentId);
  if (!existing) return { error: "Content draft not found.", status: 404 };
  if (existing.status !== "approved" && existing.status !== "scheduled") {
    return { error: "Approve the draft before scheduling publication.", status: 400 };
  }

  const conn = await getWebsiteConnectionRow(db, tenant, input.websiteConnectionId);
  if (!conn) return { error: "Website connection not found.", status: 404 };
  if (conn.status !== "active") {
    return { error: "That website connection has been revoked.", status: 400 };
  }

  const whenMs = Date.parse(input.scheduledFor);
  if (Number.isNaN(whenMs)) {
    return { error: "Enter a valid publish date and time.", status: 400 };
  }
  const scheduledDate = new Date(whenMs);
  const now = new Date();

  await db
    .update(contentItems)
    .set({
      status: "scheduled",
      scheduledFor: scheduledDate,
      scheduledConnectionId: conn.id,
      updatedAt: now,
    })
    .where(eq(contentItems.id, existing.id));

  return { content: (await getContentItemRow(db, tenant, existing.id))! };
}

export async function unscheduleContentItem(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contentId: string,
): Promise<{ content: ContentRow } | { error: string; status: 400 | 404 }> {
  const existing = await getContentItemRow(db, tenant, contentId);
  if (!existing) return { error: "Content draft not found.", status: 404 };
  if (existing.status !== "scheduled") {
    return { error: "Only scheduled items can be unscheduled.", status: 400 };
  }
  await db
    .update(contentItems)
    .set({
      status: "approved",
      scheduledFor: null,
      scheduledConnectionId: null,
      updatedAt: new Date(),
    })
    .where(eq(contentItems.id, existing.id));
  return { content: (await getContentItemRow(db, tenant, existing.id))! };
}

export async function batchApproveContentItems(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contentItemIds: string[],
): Promise<{
  approved: ContentRow[];
  skipped: Array<{ id: string; reason: string }>;
}> {
  const approved: ContentRow[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  const unique = [...new Set(contentItemIds)];

  for (const id of unique) {
    const res = await approveContentItem(db, tenant, id);
    if ("error" in res) {
      skipped.push({ id, reason: res.error });
    } else {
      approved.push(res.content);
    }
  }
  return { approved, skipped };
}

export async function batchScheduleContentItems(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  input: {
    contentItemIds: string[];
    websiteConnectionId: string;
    cadence: ScheduleCadence;
    startFrom?: string;
  },
): Promise<
  | { scheduled: ContentRow[]; skipped: Array<{ id: string; reason: string }> }
  | { error: string; status: 400 | 404 }
> {
  const conn = await getWebsiteConnectionRow(db, tenant, input.websiteConnectionId);
  if (!conn) return { error: "Website connection not found.", status: 404 };
  if (conn.status !== "active") {
    return { error: "That website connection has been revoked.", status: 400 };
  }

  const startMs = input.startFrom ? Date.parse(input.startFrom) : Number.NaN;
  const startDate = Number.isNaN(startMs) ? new Date() : new Date(startMs);
  const unique = [...new Set(input.contentItemIds)];

  const eligible: ContentRow[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];

  for (const id of unique) {
    const row = await getContentItemRow(db, tenant, id);
    if (!row) {
      skipped.push({ id, reason: "Draft not found." });
      continue;
    }
    if (row.status !== "approved" && row.status !== "scheduled") {
      skipped.push({ id, reason: "Approve this draft before scheduling." });
      continue;
    }
    eligible.push(row);
  }

  const slots = computeNaturalScheduleSlots(eligible.length, input.cadence, startDate);
  const scheduled: ContentRow[] = [];
  const now = new Date();

  for (let i = 0; i < eligible.length; i++) {
    const row = eligible[i]!;
    const slot = slots[i]!;
    await db
      .update(contentItems)
      .set({
        status: "scheduled",
        scheduledFor: slot,
        scheduledConnectionId: conn.id,
        updatedAt: now,
      })
      .where(eq(contentItems.id, row.id));
    scheduled.push((await getContentItemRow(db, tenant, row.id))!);
  }

  return { scheduled, skipped };
}

/* ——— Website connections ——— */

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateOrInternalHost(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/\.+$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }

  if (host.startsWith("[") && host.endsWith("]")) {
    const v6 = host.slice(1, -1);
    if (
      v6 === "::1" ||
      v6 === "::" ||
      v6 === "0:0:0:0:0:0:0:1" ||
      v6 === "0:0:0:0:0:0:0:0" ||
      /^fe[89ab][0-9a-f]?:/.test(v6) ||
      /^f[cd][0-9a-f]{2}:/.test(v6) ||
      v6.startsWith("::ffff:")
    ) {
      return true;
    }
  }

  const ipv4 = IPV4_RE.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

export function validateConnectorEndpoint(
  env: Env,
  rawUrl: string,
): { ok: true; url: string } | { ok: false; message: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, message: "Enter a valid endpoint URL." };
  }
  const isLoopback =
    parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  const isDev = runtimeOf(env) === "development";
  if (parsed.protocol !== "https:" && !(isDev && isLoopback && parsed.protocol === "http:")) {
    return {
      ok: false,
      message: "Website connector endpoints must use HTTPS.",
    };
  }
  if (!isDev && isPrivateOrInternalHost(parsed.hostname)) {
    return {
      ok: false,
      message: "Website connector endpoints cannot point to private or local addresses.",
    };
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, "") };
}

export async function listWebsiteConnections(
  db: TavelleDb,
  scope: Scope,
): Promise<ConnectionRow[]> {
  return db
    .select()
    .from(websiteConnections)
    .where(
      and(
        eq(websiteConnections.orgId, scope.orgId),
        eq(websiteConnections.businessId, scope.businessId),
      ),
    )
    .orderBy(desc(websiteConnections.createdAt))
    .all();
}

export async function getWebsiteConnectionRow(
  db: TavelleDb,
  scope: Scope,
  connectionId: string,
): Promise<ConnectionRow | null> {
  const row = await db
    .select()
    .from(websiteConnections)
    .where(
      and(
        eq(websiteConnections.id, connectionId),
        eq(websiteConnections.orgId, scope.orgId),
        eq(websiteConnections.businessId, scope.businessId),
      ),
    )
    .get();
  return row ?? null;
}

export async function createWebsiteConnection(
  env: Env,
  db: TavelleDb,
  tenant: BusinessTenantContext,
  input: { name: string; endpointUrl: string },
): Promise<
  { connection: ConnectionRow; secret: string } | { error: string; status: 400 }
> {
  const check = validateConnectorEndpoint(env, input.endpointUrl);
  if (!check.ok) return { error: check.message, status: 400 };

  const cred = await generateConnectorCredential();
  const ciphertext = await encryptSecret(cred.secret, connectorEncryptionKey(env));
  const id = newId();
  const now = new Date();

  await db.insert(websiteConnections).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    name: input.name,
    endpointUrl: check.url,
    protocolVersion: CONNECTOR_PROTOCOL_VERSION,
    credentialPrefix: cred.prefix,
    credentialHash: cred.hash,
    credentialCiphertext: ciphertext,
    status: "active",
    createdByUserId: tenant.actorUserId,
    createdAt: now,
    updatedAt: now,
  });

  const row = await getWebsiteConnectionRow(db, tenant, id);
  return { connection: row!, secret: cred.secret };
}

export async function revokeWebsiteConnection(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  connectionId: string,
): Promise<ConnectionRow | null> {
  const existing = await getWebsiteConnectionRow(db, tenant, connectionId);
  if (!existing) return null;
  const now = new Date();
  await db
    .update(websiteConnections)
    .set({ status: "revoked", revokedAt: now, updatedAt: now })
    .where(eq(websiteConnections.id, existing.id));
  return getWebsiteConnectionRow(db, tenant, existing.id);
}

/* ——— Publications ledger ——— */

export async function listPublications(
  db: TavelleDb,
  scope: Scope,
  contentItemId?: string,
): Promise<Publication[]> {
  const rows = await db
    .select({
      pub: publications,
      websiteName: websiteConnections.name,
      contentTitle: contentItems.title,
      contentSlug: contentItems.slug,
    })
    .from(publications)
    .innerJoin(
      websiteConnections,
      eq(websiteConnections.id, publications.websiteConnectionId),
    )
    .innerJoin(contentItems, eq(contentItems.id, publications.contentItemId))
    .where(
      and(
        eq(publications.orgId, scope.orgId),
        eq(publications.businessId, scope.businessId),
        contentItemId ? eq(publications.contentItemId, contentItemId) : undefined,
      ),
    )
    .orderBy(desc(publications.createdAt))
    .limit(200)
    .all();

  return rows.map((r) =>
    serializePublication(r.pub, {
      websiteName: r.websiteName,
      contentTitle: r.contentTitle,
      contentSlug: r.contentSlug,
    }),
  );
}
