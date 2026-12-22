import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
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
  type ContentItem,
  type ContentLifecycleStatus,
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
    slug: row.slug,
    title: row.title,
    faultDescription: row.faultDescription,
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
    title: row.title,
    version: row.version,
    privacyReviewed: Boolean(row.privacyReviewed),
    unresolvedFlagCount: flags.filter((f) => !f.resolved).length,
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
    deviceCategory: row.deviceCategory as DeviceCategory,
    manufacturer: row.manufacturer,
    model: row.model,
    reportedFault: row.reportedFault,
    diagnosisAndRepair: row.diagnosisAndRepair,
    repairOutcome: row.repairOutcome as RepairOutcome,
    technicianNotes: row.technicianNotes,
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
  await db.insert(repairRecords).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    technicianUserId: tenant.actorUserId,
    technicianName: actorName.trim() || "Technician",
    captureSource: input.captureSource,
    deviceCategory: input.deviceCategory,
    manufacturer: input.manufacturer,
    model: input.model,
    reportedFault: input.reportedFault,
    diagnosisAndRepair: input.diagnosisAndRepair,
    repairOutcome: input.repairOutcome,
    technicianNotes: input.technicianNotes ?? "",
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

  const mediaRows = await db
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
    .all();

  const generated = await generateRepairContentDraft(env, {
    id: repair.id,
    deviceCategory: repair.deviceCategory as DeviceCategory,
    manufacturer: repair.manufacturer,
    model: repair.model,
    reportedFault: repair.reportedFault,
    diagnosisAndRepair: repair.diagnosisAndRepair,
    repairOutcome: repair.repairOutcome as RepairOutcome,
    technicianNotes: repair.technicianNotes,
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
        slug: generated.slug,
        title: generated.title,
        faultDescription: generated.faultDescription,
        workSummary: generated.workSummary,
        outcomeSummary: generated.outcomeSummary,
        deviceCategory: generated.deviceCategory,
        serviceCategories: JSON.stringify(generated.serviceCategories),
        seoTitle: generated.seoTitle,
        seoDescription: generated.seoDescription,
        searchKeywords: JSON.stringify(generated.searchKeywords),
        selectedMedia: JSON.stringify(generated.selectedMedia),
        privacyFlags: JSON.stringify(generated.privacyFlags),
        privacyReviewed: generated.privacyFlags.length === 0 ? false : false,
        generatedByModel: generated.generatedByModel,
        generatedAt: now,
        approvedByUserId: null,
        approvedAt: null,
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
    slug: generated.slug,
    title: generated.title,
    faultDescription: generated.faultDescription,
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
    patch.faultDescription !== undefined ||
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
        faultDescription: patch.faultDescription ?? existing.faultDescription,
        workSummary: patch.workSummary ?? existing.workSummary,
        outcomeSummary: patch.outcomeSummary ?? existing.outcomeSummary,
        seoTitle: patch.seoTitle ?? existing.seoTitle,
        seoDescription: patch.seoDescription ?? existing.seoDescription,
      },
      currentFlags,
    );
    nextFlags = scan.flags;
  }

  // Editing substantive copy on an approved/rejected item returns it to draft
  // so an approver signs off on the exact version that goes live.
  const contentEdited = copyChanged || patch.slug !== undefined || patch.serviceCategories !== undefined;
  const resetToDraft =
    contentEdited &&
    (existing.status === "approved" || existing.status === "rejected");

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
      faultDescription: patch.faultDescription ?? existing.faultDescription,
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
  const unresolved = flags.filter((f) => !f.resolved);
  if (unresolved.length > 0 && !existing.privacyReviewed) {
    return {
      error: `Resolve ${unresolved.length} privacy flag${unresolved.length === 1 ? "" : "s"} or confirm privacy review before approving.`,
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
      rejectionReason: reason.trim(),
      updatedAt: now,
    })
    .where(eq(contentItems.id, existing.id));

  return { content: (await getContentItemRow(db, tenant, existing.id))! };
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
