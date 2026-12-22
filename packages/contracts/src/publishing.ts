import { z } from "zod";

/**
 * Repairs & Publishing contracts.
 *
 * Interface-independent domain ops designed so mobile web, desktop web, voice
 * agents, smart glasses and external integrations all target the same API and
 * records. Original repair records and media are kept separate from generated,
 * publishable website content.
 */

export const PublishingOps = {
  repairsList: "repairs.list",
  repairsGet: "repairs.get",
  repairsCreate: "repairs.create",
  repairsMediaUpload: "repairs.mediaUpload",
  repairsMediaDelete: "repairs.mediaDelete",
  contentList: "content.list",
  contentGet: "content.get",
  contentGenerate: "content.generate",
  contentUpdate: "content.update",
  contentApprove: "content.approve",
  contentReject: "content.reject",
  connectorsList: "connectors.list",
  connectorsCreate: "connectors.create",
  connectorsRevoke: "connectors.revoke",
  publicationsList: "publications.list",
  publicationsPublish: "publications.publish",
  publicationsUnpublish: "publications.unpublish",
  publicationsRetry: "publications.retry",
} as const;

export const CONNECTOR_PROTOCOL_VERSION = "2026-01" as const;

export const REPAIR_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type RepairImageMimeType = (typeof REPAIR_IMAGE_MIME_TYPES)[number];

export const MAX_REPAIR_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_REPAIR_MEDIA_PER_RECORD = 12;

export const CaptureSourceSchema = z.enum([
  "web_mobile",
  "web_desktop",
  "voice_agent",
  "smart_glasses",
  "api",
]);
export type CaptureSource = z.infer<typeof CaptureSourceSchema>;

export const DeviceCategorySchema = z.enum([
  "phone",
  "laptop",
  "tablet",
  "desktop",
  "console",
  "other",
]);
export type DeviceCategory = z.infer<typeof DeviceCategorySchema>;

export const DEVICE_CATEGORY_LABEL: Record<DeviceCategory, string> = {
  phone: "Phone",
  laptop: "Laptop",
  tablet: "Tablet",
  desktop: "Desktop",
  console: "Console",
  other: "Other",
};

export const RepairOutcomeSchema = z.enum([
  "repaired",
  "partially_repaired",
  "diagnostic_only",
  "awaiting_parts",
  "unrepairable",
]);
export type RepairOutcome = z.infer<typeof RepairOutcomeSchema>;

export const REPAIR_OUTCOME_LABEL: Record<RepairOutcome, string> = {
  repaired: "Repaired",
  partially_repaired: "Partially repaired",
  diagnostic_only: "Diagnostic only",
  awaiting_parts: "Awaiting parts",
  unrepairable: "Unrepairable",
};

export const RepairMediaRoleSchema = z.enum(["before", "after", "detail"]);
export type RepairMediaRole = z.infer<typeof RepairMediaRoleSchema>;

export const ContentLifecycleStatusSchema = z.enum([
  "draft",
  "approved",
  "rejected",
  "published",
  "unpublished",
]);
export type ContentLifecycleStatus = z.infer<typeof ContentLifecycleStatusSchema>;

export const PublicationActionSchema = z.enum([
  "publish",
  "update",
  "unpublish",
]);
export type PublicationAction = z.infer<typeof PublicationActionSchema>;

export const PublicationStatusSchema = z.enum([
  "pending",
  "published",
  "unpublished",
  "failed",
]);
export type PublicationStatus = z.infer<typeof PublicationStatusSchema>;

export const PrivacyFlagKindSchema = z.enum([
  "email",
  "phone",
  "serial",
  "address",
  "name",
  "credential",
  "other",
]);
export type PrivacyFlagKind = z.infer<typeof PrivacyFlagKindSchema>;

export const PrivacyFlagSchema = z.object({
  kind: PrivacyFlagKindSchema,
  excerpt: z.string().min(1).max(200),
  reason: z.string().min(1).max(300),
  resolved: z.boolean().default(false),
});
export type PrivacyFlag = z.infer<typeof PrivacyFlagSchema>;

export const SelectedMediaSchema = z.object({
  mediaId: z.string().min(1),
  role: RepairMediaRoleSchema,
  caption: z.string().max(300).default(""),
  altText: z.string().max(300).default(""),
  sortOrder: z.number().int().min(0).max(100).default(0),
});
export type SelectedMedia = z.infer<typeof SelectedMediaSchema>;

/* ——— Repair records & private media ——— */

export const RepairCreateInputSchema = z.object({
  deviceCategory: DeviceCategorySchema,
  manufacturer: z.string().trim().min(1).max(100),
  model: z.string().trim().min(1).max(140),
  reportedFault: z.string().trim().min(1).max(2000),
  diagnosisAndRepair: z.string().trim().min(1).max(4000),
  repairOutcome: RepairOutcomeSchema,
  technicianNotes: z.string().trim().max(2000).optional().default(""),
  captureSource: CaptureSourceSchema.optional().default("web_mobile"),
});
export type RepairCreateInput = z.infer<typeof RepairCreateInputSchema>;

export const RepairMediaSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  repairRecordId: z.string(),
  role: RepairMediaRoleSchema,
  fileName: z.string(),
  contentType: z.string(),
  size: z.number().int().nonnegative(),
  sortOrder: z.number().int().nonnegative(),
  viewUrl: z.string(),
  createdAt: z.string(),
});
export type RepairMedia = z.infer<typeof RepairMediaSchema>;

export const RepairContentSummarySchema = z.object({
  id: z.string(),
  status: ContentLifecycleStatusSchema,
  title: z.string(),
  version: z.number().int().positive(),
  privacyReviewed: z.boolean(),
  unresolvedFlagCount: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type RepairContentSummary = z.infer<typeof RepairContentSummarySchema>;

export const RepairRecordSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  technicianUserId: z.string().nullable(),
  technicianName: z.string(),
  captureSource: CaptureSourceSchema,
  deviceCategory: DeviceCategorySchema,
  manufacturer: z.string(),
  model: z.string(),
  reportedFault: z.string(),
  diagnosisAndRepair: z.string(),
  repairOutcome: RepairOutcomeSchema,
  technicianNotes: z.string(),
  submittedAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  mediaCount: z.number().int().nonnegative().optional(),
  media: z.array(RepairMediaSchema).optional(),
  latestContent: RepairContentSummarySchema.nullable().optional(),
});
export type RepairRecord = z.infer<typeof RepairRecordSchema>;

/* ——— Generated content items ——— */

export const ContentItemSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  repairRecordId: z.string(),
  status: ContentLifecycleStatusSchema,
  slug: z.string(),
  title: z.string(),
  faultDescription: z.string(),
  workSummary: z.string(),
  outcomeSummary: z.string(),
  deviceCategory: DeviceCategorySchema,
  serviceCategories: z.array(z.string()),
  seoTitle: z.string(),
  seoDescription: z.string(),
  searchKeywords: z.array(z.string()),
  selectedMedia: z.array(SelectedMediaSchema),
  privacyFlags: z.array(PrivacyFlagSchema),
  privacyReviewed: z.boolean(),
  generatedByModel: z.string().nullable(),
  generatedAt: z.string().nullable(),
  approvedByUserId: z.string().nullable(),
  approvedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  version: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ContentItem = z.infer<typeof ContentItemSchema>;

export const ContentUpdateInputSchema = z.object({
  slug: z.string().trim().min(1).max(160).optional(),
  title: z.string().trim().min(1).max(180).optional(),
  faultDescription: z.string().trim().min(1).max(4000).optional(),
  workSummary: z.string().trim().min(1).max(6000).optional(),
  outcomeSummary: z.string().trim().min(1).max(2000).optional(),
  deviceCategory: DeviceCategorySchema.optional(),
  serviceCategories: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  seoTitle: z.string().trim().max(120).optional(),
  seoDescription: z.string().trim().max(320).optional(),
  searchKeywords: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  selectedMedia: z.array(SelectedMediaSchema).max(MAX_REPAIR_MEDIA_PER_RECORD).optional(),
  privacyFlags: z.array(PrivacyFlagSchema).max(50).optional(),
  privacyReviewed: z.boolean().optional(),
});
export type ContentUpdateInput = z.infer<typeof ContentUpdateInputSchema>;

export const ContentRejectInputSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
});
export type ContentRejectInput = z.infer<typeof ContentRejectInputSchema>;

/* ——— Website connections & publications ——— */

export const WebsiteConnectionStatusSchema = z.enum(["active", "revoked"]);
export type WebsiteConnectionStatus = z.infer<typeof WebsiteConnectionStatusSchema>;

export const WebsiteConnectionSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  name: z.string(),
  endpointUrl: z.string(),
  protocolVersion: z.string(),
  credentialPrefix: z.string(),
  status: WebsiteConnectionStatusSchema,
  createdByUserId: z.string().nullable(),
  revokedAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WebsiteConnection = z.infer<typeof WebsiteConnectionSchema>;

export const WebsiteConnectionCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  endpointUrl: z.string().trim().url().max(500),
});
export type WebsiteConnectionCreateInput = z.infer<
  typeof WebsiteConnectionCreateInputSchema
>;

export const PublicationSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  contentItemId: z.string(),
  websiteConnectionId: z.string(),
  websiteName: z.string().optional(),
  contentTitle: z.string().optional(),
  contentSlug: z.string().optional(),
  action: PublicationActionSchema,
  status: PublicationStatusSchema,
  idempotencyKey: z.string(),
  externalId: z.string().nullable(),
  liveUrl: z.string().nullable(),
  attemptCount: z.number().int().nonnegative(),
  lastAttemptAt: z.string().nullable(),
  lastHttpStatus: z.number().int().nullable(),
  lastError: z.string().nullable(),
  publishedByUserId: z.string().nullable(),
  publishedAt: z.string().nullable(),
  unpublishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Publication = z.infer<typeof PublicationSchema>;

export const PublishRequestInputSchema = z.object({
  websiteConnectionId: z.string().min(1),
});
export type PublishRequestInput = z.infer<typeof PublishRequestInputSchema>;

/* ——— Universal Website Connector protocol (v2026-01) ——— */

export const ConnectorMediaPayloadSchema = z.object({
  id: z.string(),
  role: RepairMediaRoleSchema,
  fileName: z.string(),
  contentType: z.enum(REPAIR_IMAGE_MIME_TYPES),
  caption: z.string(),
  altText: z.string(),
  sortOrder: z.number().int().nonnegative(),
  base64Data: z.string(),
});
export type ConnectorMediaPayload = z.infer<typeof ConnectorMediaPayloadSchema>;

export const ConnectorPublishPayloadSchema = z.object({
  protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
  action: z.enum(["publish", "update"]),
  idempotencyKey: z.string().min(1),
  contentId: z.string().min(1),
  slug: z.string().min(1),
  version: z.number().int().positive(),
  title: z.string().min(1),
  faultDescription: z.string().min(1),
  workSummary: z.string().min(1),
  outcomeSummary: z.string().min(1),
  deviceCategory: DeviceCategorySchema,
  serviceCategories: z.array(z.string()),
  seo: z.object({
    title: z.string(),
    description: z.string(),
    keywords: z.array(z.string()),
  }),
  media: z.array(ConnectorMediaPayloadSchema),
  approvedAt: z.string(),
  publishedAt: z.string(),
});
export type ConnectorPublishPayload = z.infer<
  typeof ConnectorPublishPayloadSchema
>;

export const ConnectorUnpublishPayloadSchema = z.object({
  protocolVersion: z.literal(CONNECTOR_PROTOCOL_VERSION),
  action: z.literal("unpublish"),
  idempotencyKey: z.string().min(1),
  contentId: z.string().min(1),
  externalId: z.string().nullable().optional(),
  slug: z.string().min(1),
  unpublishedAt: z.string(),
});
export type ConnectorUnpublishPayload = z.infer<
  typeof ConnectorUnpublishPayloadSchema
>;

export const ConnectorResponseSchema = z.object({
  ok: z.boolean(),
  externalId: z.string().nullable().optional(),
  liveUrl: z.string().nullable().optional(),
  status: z.enum(["published", "unpublished"]),
  receivedAt: z.string().optional(),
  message: z.string().optional(),
});
export type ConnectorResponse = z.infer<typeof ConnectorResponseSchema>;
