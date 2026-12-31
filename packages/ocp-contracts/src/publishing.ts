import { z } from "zod";
import { OCP_PUBLISHING_PROTOCOL_VERSION } from "./versioning.js";

/**
 * Canonical OCP publishing contracts.
 * Provides both:
 * 1. Generic, industry-independent publishing payloads (`OcpPublish*`) for new integrations.
 * 2. Wire-compatible `2026-01` connector payloads (`OcpLegacyConnector*`) preserving
 *    existing reference integrations without requiring simultaneous upgrades.
 */
export const OCP_PUBLISHING_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type OcpPublishingImageMimeType = (typeof OCP_PUBLISHING_IMAGE_MIME_TYPES)[number];

export const OcpPublishSeoSchema = z.object({
  title: z.string(),
  description: z.string(),
  keywords: z.array(z.string()),
});
export type OcpPublishSeo = z.infer<typeof OcpPublishSeoSchema>;

export const OcpPublishMediaItemSchema = z.object({
  id: z.string().min(1),
  role: z.string().min(1).max(40),
  fileName: z.string().min(1),
  contentType: z.enum(OCP_PUBLISHING_IMAGE_MIME_TYPES),
  caption: z.string(),
  altText: z.string(),
  sortOrder: z.number().int().nonnegative(),
  base64Data: z.string(),
});
export type OcpPublishMediaItem = z.infer<typeof OcpPublishMediaItemSchema>;

/** Generic, industry-independent content publish/update payload. */
export const OcpPublishContentPayloadSchema = z.object({
  protocolVersion: z.string().min(1).max(40).default(OCP_PUBLISHING_PROTOCOL_VERSION),
  action: z.enum(["publish", "update"]),
  idempotencyKey: z.string().min(1),
  contentId: z.string().min(1),
  contentType: z.string().min(1).max(60),
  slug: z.string().min(1),
  version: z.number().int().positive(),
  title: z.string().min(1),
  summary: z.string().optional(),
  body: z.string().optional(),
  structuredFields: z.record(z.string(), z.unknown()).optional(),
  categories: z.array(z.string()).default([]),
  seo: OcpPublishSeoSchema,
  media: z.array(OcpPublishMediaItemSchema).default([]),
  approvedAt: z.string(),
  publishedAt: z.string(),
});
export type OcpPublishContentPayload = z.infer<typeof OcpPublishContentPayloadSchema>;

/** Generic content unpublish payload. */
export const OcpUnpublishContentPayloadSchema = z.object({
  protocolVersion: z.string().min(1).max(40).default(OCP_PUBLISHING_PROTOCOL_VERSION),
  action: z.literal("unpublish"),
  idempotencyKey: z.string().min(1),
  contentId: z.string().min(1),
  externalId: z.string().nullable().optional(),
  slug: z.string().min(1),
  unpublishedAt: z.string(),
});
export type OcpUnpublishContentPayload = z.infer<typeof OcpUnpublishContentPayloadSchema>;

/** Standard response returned by a website publishing receiver. */
export const OcpPublishResponseSchema = z.object({
  ok: z.boolean(),
  externalId: z.string().nullable().optional(),
  liveUrl: z.string().nullable().optional(),
  status: z.enum(["published", "unpublished"]),
  receivedAt: z.string().optional(),
  message: z.string().optional(),
});
export type OcpPublishResponse = z.infer<typeof OcpPublishResponseSchema>;

/* ——— Legacy `2026-01` wire-compatible publishing connector schemas ——— */

export const OcpLegacyConnectorMediaPayloadSchema = z.object({
  id: z.string(),
  role: z.enum(["before", "after", "detail"]),
  fileName: z.string(),
  contentType: z.enum(OCP_PUBLISHING_IMAGE_MIME_TYPES),
  caption: z.string(),
  altText: z.string(),
  sortOrder: z.number().int().nonnegative(),
  base64Data: z.string(),
});
export type OcpLegacyConnectorMediaPayload = z.infer<typeof OcpLegacyConnectorMediaPayloadSchema>;

export const OcpLegacyConnectorPublishPayloadSchema = z.object({
  protocolVersion: z.literal(OCP_PUBLISHING_PROTOCOL_VERSION),
  action: z.enum(["publish", "update"]),
  idempotencyKey: z.string().min(1),
  contentId: z.string().min(1),
  contentType: z.enum(["repair_case", "educational_article"]).optional().default("repair_case"),
  slug: z.string().min(1),
  version: z.number().int().positive(),
  title: z.string().min(1),
  summary: z.string().optional(),
  faultDescription: z.string().min(1),
  diagnosisSummary: z.string().optional(),
  workSummary: z.string().min(1),
  outcomeSummary: z.string().min(1),
  deviceCategory: z.enum(["phone", "laptop", "tablet", "desktop", "console", "other"]),
  serviceCategories: z.array(z.string()),
  seo: OcpPublishSeoSchema,
  media: z.array(OcpLegacyConnectorMediaPayloadSchema),
  approvedAt: z.string(),
  publishedAt: z.string(),
});
export type OcpLegacyConnectorPublishPayload = z.infer<
  typeof OcpLegacyConnectorPublishPayloadSchema
>;

export const OcpLegacyConnectorUnpublishPayloadSchema = z.object({
  protocolVersion: z.literal(OCP_PUBLISHING_PROTOCOL_VERSION),
  action: z.literal("unpublish"),
  idempotencyKey: z.string().min(1),
  contentId: z.string().min(1),
  externalId: z.string().nullable().optional(),
  slug: z.string().min(1),
  unpublishedAt: z.string(),
});
export type OcpLegacyConnectorUnpublishPayload = z.infer<
  typeof OcpLegacyConnectorUnpublishPayloadSchema
>;

export const OcpLegacyConnectorResponseSchema = OcpPublishResponseSchema;
export type OcpLegacyConnectorResponse = OcpPublishResponse;
