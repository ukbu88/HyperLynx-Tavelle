import { z } from "zod";
import { DeploymentEnvSchema } from "./capabilities.js";
import { OcpBuiltinIntentKindSchema, OcpIntentCategorySchema } from "./intents.js";
import { OCP_PROTOCOL_VERSION, isSupportedEventSchemaVersion } from "./versioning.js";

export const OCP_EVENT_SCHEMA_VERSION = OCP_PROTOCOL_VERSION;

/**
 * Event authority and trust boundaries.
 * - browser_observed: emitted by untrusted public browsers (ocp_pub_* write-only key).
 * - server_observed: emitted by authenticated website servers (e.g. AI crawler logs).
 * - host_confirmed: emitted exclusively by an authoritative business host (e.g. CRM lead persisted).
 */
export const OcpEventAuthoritySchema = z.enum([
  "browser_observed",
  "server_observed",
  "host_confirmed",
]);
export type OcpEventAuthority = z.infer<typeof OcpEventAuthoritySchema>;

export const OcpEventTrustLevelSchema = z.enum([
  "untrusted_public",
  "authenticated_server",
  "authoritative_host",
]);
export type OcpEventTrustLevel = z.infer<typeof OcpEventTrustLevelSchema>;

export const EVENT_AUTHORITY_TRUST_LEVEL: Record<OcpEventAuthority, OcpEventTrustLevel> = {
  browser_observed: "untrusted_public",
  server_observed: "authenticated_server",
  host_confirmed: "authoritative_host",
};

const RESERVED_CONVERSION_EVENT_NAMES = new Set([
  "conversion_confirmed",
  "confirmed_conversion",
  "confirmed_booking",
  "booking_confirmed",
  "booking_submitted",
  "enquiry_confirmed",
  "enquiry_submitted",
  "lead_confirmed",
  "lead_created",
  "deal_won",
  "revenue_recorded",
  "payment_confirmed",
  "payment_received",
  "order_completed",
  "invoice_paid",
]);

/**
 * Prevents custom_event or conversion_intent names from impersonating
 * host-confirmed commercial outcomes or bypassing authority boundaries.
 */
export function isReservedConversionCustomEventName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return false;
  if (RESERVED_CONVERSION_EVENT_NAMES.has(normalized)) return true;
  if (
    normalized.startsWith("ocp.conversion.") ||
    normalized.startsWith("ocp_conversion_") ||
    normalized.startsWith("conversion.") ||
    normalized.startsWith("conversion_confirmed")
  ) {
    return true;
  }
  return false;
}

export const OcpSourceChannelSchema = z.enum([
  "direct",
  "organic",
  "social",
  "paid",
  "ai_assistant",
  "referral",
  "unknown",
]);
export type OcpSourceChannel = z.infer<typeof OcpSourceChannelSchema>;

export const OcpDeviceCategorySchema = z.enum(["mobile", "tablet", "desktop", "unknown"]);
export type OcpDeviceCategory = z.infer<typeof OcpDeviceCategorySchema>;

export const OcpViewportBucketSchema = z.enum(["xs", "sm", "md", "lg", "xl"]);
export type OcpViewportBucket = z.infer<typeof OcpViewportBucketSchema>;

export const OcpAiAgentClassSchema = z.enum([
  "ai_user_fetch",
  "ai_search_crawler",
  "ai_training_crawler",
  "ai_browser_agent",
]);
export type OcpAiAgentClass = z.infer<typeof OcpAiAgentClassSchema>;

export const OcpAiDetectionMethodSchema = z.enum([
  "signature_agent_header",
  "user_agent",
  "browser_automation",
]);
export type OcpAiDetectionMethod = z.infer<typeof OcpAiDetectionMethodSchema>;

export const OcpAiConfidenceSchema = z.enum([
  "cryptographic_header_present",
  "self_declared_ua",
  "heuristic_browser",
]);
export type OcpAiConfidence = z.infer<typeof OcpAiConfidenceSchema>;

function optionalCleanText(max: number) {
  return z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined))
    .pipe(z.string().optional());
}

export const OcpUtmSchema = z.object({
  source: optionalCleanText(100),
  medium: optionalCleanText(100),
  campaign: optionalCleanText(140),
  content: optionalCleanText(140),
  term: optionalCleanText(140),
});
export type OcpUtm = z.infer<typeof OcpUtmSchema>;

export const OcpExperimentsMapSchema = z
  .record(z.string().trim().min(1).max(40), z.string().trim().min(1).max(40))
  .refine((obj) => Object.keys(obj).length <= 8, {
    message: "experiments supports at most 8 keys.",
  });
export type OcpExperimentsMap = z.infer<typeof OcpExperimentsMapSchema>;

const BaseEventFields = {
  eventId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/, "eventId must be 8–64 URL-safe characters."),
  occurredAt: z.string().trim().max(64).optional(),
  path: z.string().trim().min(1).max(500),
  pageVersion: z.string().trim().max(40).optional(),
};

const OcpPageviewEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("pageview"),
  referrer: z.string().trim().max(500).nullable().optional(),
  utm: OcpUtmSchema.optional(),
  title: z.string().trim().max(160).optional(),
});

const OcpSessionEndEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("session_end"),
  maxScrollPct: z.number().int().min(0).max(100).default(0),
  lastSectionId: z.string().trim().max(80).nullable().optional(),
  activeTimeMs: z.number().int().min(0).max(86_400_000).optional(),
});

const OcpScrollMilestoneEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("scroll_milestone"),
  depthPct: z.union([z.literal(25), z.literal(50), z.literal(75), z.literal(100)]),
});

const OcpSectionEngagementEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("section_engagement"),
  sectionId: z.string().trim().min(1).max(80),
  activeViewMs: z.number().int().min(0).max(3_600_000),
  exitedAfter: z.boolean().optional(),
});

const OcpInteractionClickEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("interaction_click"),
  sectionId: z.string().trim().max(80).nullable().optional(),
  semanticTarget: z.string().trim().max(120).nullable().optional(),
  label: z.string().trim().max(120).nullable().optional(),
  gridX: z.number().int().min(0).max(49).optional(),
  gridY: z.number().int().min(0).max(99).optional(),
  isInteractive: z.boolean().default(true),
  frustration: z.boolean().default(false),
});

const OcpConversionIntentEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("conversion_intent"),
  intent: z
    .union([
      OcpBuiltinIntentKindSchema,
      z
        .string()
        .trim()
        .regex(/^[a-z0-9][a-z0-9_.-]{1,63}$/, "intent must be 2–64 lowercase identifier chars."),
    ])
    .refine((v) => !isReservedConversionCustomEventName(v), {
      message: "Reserved conversion event names cannot be emitted via conversion_intent.",
    }),
  intentCategory: OcpIntentCategorySchema.optional(),
  label: z.string().trim().max(120).nullable().optional(),
  sectionId: z.string().trim().max(80).nullable().optional(),
});

const OcpCustomEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("custom_event"),
  name: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_.-]{1,63}$/, "name must be lowercase identifier (2–64 chars).")
    .refine((v) => !isReservedConversionCustomEventName(v), {
      message: "Reserved conversion event names cannot be emitted via custom_event.",
    }),
  category: z.string().trim().max(40).optional(),
  sectionId: z.string().trim().max(80).nullable().optional(),
  value: z.number().finite().min(-1_000_000_000).max(1_000_000_000).optional(),
  props: z
    .record(
      z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,40}$/),
      z.union([z.string().trim().max(80), z.number().finite(), z.boolean()]),
    )
    .refine((obj) => Object.keys(obj).length <= 12, {
      message: "props supports at most 12 keys.",
    })
    .optional(),
});

const SAFE_FIELD_ID_RE = /^[a-zA-Z0-9_.-]{1,64}$/;

const OcpMediaProgressEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("media_progress"),
  mediaId: z.string().trim().min(1).max(80),
  milestone: z.union([
    z.literal("play"),
    z.literal(25),
    z.literal(50),
    z.literal(75),
    z.literal(100),
  ]),
  sectionId: z.string().trim().max(80).nullable().optional(),
});

/**
 * Browser-observed CTA impression event (visibility tracking for CTR calculation).
 */
export const OcpCtaImpressionEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("cta_impression"),
  targetId: z.string().trim().min(1).max(120),
  sectionId: z.string().trim().max(80).nullable().optional(),
  label: z.string().trim().max(120).nullable().optional(),
  intent: z.string().trim().max(64).nullable().optional(),
});
export type OcpCtaImpressionEvent = z.infer<typeof OcpCtaImpressionEventSchema>;

/**
 * Browser-observed navigation click event.
 */
export const OcpNavigationClickEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("navigation_click"),
  targetId: z.string().trim().max(120).nullable().optional(),
  label: z.string().trim().max(120).nullable().optional(),
  destinationPath: z.string().trim().min(1).max(500),
  navRegion: z
    .enum(["header", "footer", "sidebar", "inline", "breadcrumb", "mobile"])
    .optional(),
});
export type OcpNavigationClickEvent = z.infer<typeof OcpNavigationClickEventSchema>;

/**
 * Browser-observed form interaction event.
 * Field identifiers strictly reject spaces, `@`, `=`, quotes, and long values to
 * guarantee zero PII or arbitrary user-entered field values are ever accepted.
 */
export const OcpFormInteractionEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("form_interaction"),
  formId: z
    .string()
    .trim()
    .regex(SAFE_FIELD_ID_RE, "formId must be 1–64 safe identifier chars."),
  action: z.enum(["start", "submit_attempt", "validation_error", "abandon"]),
  sectionId: z.string().trim().max(80).nullable().optional(),
  lastFocusedField: z
    .string()
    .trim()
    .regex(SAFE_FIELD_ID_RE, "lastFocusedField must be 1–64 safe identifier chars.")
    .nullable()
    .optional(),
  errorFields: z
    .array(
      z
        .string()
        .trim()
        .regex(SAFE_FIELD_ID_RE, "errorField must be 1–64 safe identifier chars."),
    )
    .max(10)
    .optional(),
  errorCount: z.number().int().min(0).max(100).optional(),
  fieldCount: z.number().int().min(0).max(200).optional(),
});
export type OcpFormInteractionEvent = z.infer<typeof OcpFormInteractionEventSchema>;

const OcpWebVitalEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("web_vital"),
  metric: z.enum(["LCP", "INP", "CLS", "TTFB"]),
  value: z.number().finite().nonnegative().max(120_000),
  rating: z.enum(["good", "needs-improvement", "poor"]).optional(),
});

const OcpClientErrorEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("client_error"),
  errorKind: z.enum(["js_error", "unhandled_rejection", "failed_request", "nav_error"]),
  message: z.string().trim().max(240).optional(),
  statusCode: z.number().int().min(100).max(599).optional(),
});

const OcpAiAgentHitEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("ai_agent_hit"),
  agentName: z.string().trim().min(1).max(80),
  agentOperator: z.string().trim().min(1).max(60),
  agentClass: OcpAiAgentClassSchema,
  detectionMethod: OcpAiDetectionMethodSchema,
  confidence: OcpAiConfidenceSchema,
  httpMethod: z.enum(["GET", "HEAD", "POST", "OPTIONS"]).default("GET"),
  signatureAgent: z.string().trim().max(120).nullable().optional(),
  userAgentSnippet: z.string().trim().max(120).nullable().optional(),
  isJsRuntime: z.boolean().default(false),
});

/**
 * Authoritative host-confirmed commercial outcome event.
 * MUST NEVER be accepted via public write-only `ocp_pub_*` ingestion credentials.
 */
export const OcpConversionConfirmedEventSchema = z.object({
  ...BaseEventFields,
  type: z.literal("conversion_confirmed"),
  kind: z.enum([
    "enquiry_submitted",
    "booking_submitted",
    "confirmed_booking",
    "lead_created",
    "conversion_completed",
    "deal_won",
  ]),
  conversionName: z.string().trim().max(80).optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  authority: z.literal("host_confirmed").optional(),
});
export type OcpConversionConfirmedEvent = z.infer<typeof OcpConversionConfirmedEventSchema>;

/**
 * Events permitted on the public browser/write-only ingestion plane (`ocp_pub_*`).
 * Strictly excludes `conversion_confirmed`.
 */
export const OcpPublicEventItemSchema = z.discriminatedUnion("type", [
  OcpPageviewEventSchema,
  OcpSessionEndEventSchema,
  OcpScrollMilestoneEventSchema,
  OcpSectionEngagementEventSchema,
  OcpInteractionClickEventSchema,
  OcpConversionIntentEventSchema,
  OcpCustomEventSchema,
  OcpMediaProgressEventSchema,
  OcpCtaImpressionEventSchema,
  OcpNavigationClickEventSchema,
  OcpFormInteractionEventSchema,
  OcpWebVitalEventSchema,
  OcpClientErrorEventSchema,
  OcpAiAgentHitEventSchema,
]);
export type OcpPublicEventItem = z.infer<typeof OcpPublicEventItemSchema>;

/**
 * Full internal event union including host-confirmed commercial outcomes.
 */
export const OcpEventItemSchema = z.discriminatedUnion("type", [
  OcpPageviewEventSchema,
  OcpSessionEndEventSchema,
  OcpScrollMilestoneEventSchema,
  OcpSectionEngagementEventSchema,
  OcpInteractionClickEventSchema,
  OcpConversionIntentEventSchema,
  OcpCustomEventSchema,
  OcpMediaProgressEventSchema,
  OcpCtaImpressionEventSchema,
  OcpNavigationClickEventSchema,
  OcpFormInteractionEventSchema,
  OcpConversionConfirmedEventSchema,
  OcpWebVitalEventSchema,
  OcpClientErrorEventSchema,
  OcpAiAgentHitEventSchema,
]);
export type OcpEventItem = z.infer<typeof OcpEventItemSchema>;

const BaseBatchFields = {
  schemaVersion: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .default(OCP_EVENT_SCHEMA_VERSION)
    .refine(isSupportedEventSchemaVersion, {
      message: "Unsupported OCP event schema version.",
    }),
  siteKey: z.string().trim().max(120).optional(),
  siteVersion: z.string().trim().max(40).optional(),
  deploymentId: z.string().trim().max(120).optional(),
  environment: DeploymentEnvSchema.optional(),
  sessionId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/, "sessionId must be 8–64 URL-safe characters."),
  deviceCategory: OcpDeviceCategorySchema.default("unknown"),
  browserFamily: z.string().trim().max(40).optional(),
  viewportBucket: OcpViewportBucketSchema.default("md"),
  experiments: OcpExperimentsMapSchema.optional(),
  sentAt: z.string().trim().max(64).optional(),
};

/** Public write-only event batch schema (`ocp_pub_*` endpoint). */
export const OcpPublicEventBatchInputSchema = z.object({
  ...BaseBatchFields,
  events: z.array(OcpPublicEventItemSchema).min(1).max(50),
});
export type OcpPublicEventBatchInput = z.infer<typeof OcpPublicEventBatchInputSchema>;

/** Full internal event batch schema (supports host-confirmed conversion events). */
export const OcpEventBatchInputSchema = z.object({
  ...BaseBatchFields,
  authority: OcpEventAuthoritySchema.optional(),
  events: z.array(OcpEventItemSchema).min(1).max(50),
});
export type OcpEventBatchInput = z.infer<typeof OcpEventBatchInputSchema>;

/**
 * Canonical first-party attribution snapshot carried from browser -> website server
 * -> host inbound lead webhook -> CRM / attribution storage -> commercial outcomes.
 * Missing fields remain omitted/undefined (never fabricated).
 */
export const OcpAttributionSnapshotSchema = z.object({
  websiteKey: optionalCleanText(120),
  sessionId: z.string().trim().min(4).max(64),
  entryPath: optionalCleanText(200),
  conversionPath: optionalCleanText(200),
  referrerHost: optionalCleanText(120),
  utm: OcpUtmSchema.optional(),
  experiments: OcpExperimentsMapSchema.optional(),
  appVersion: optionalCleanText(40),
  deploymentId: optionalCleanText(120),
  touchedContentSlugs: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
});
export type OcpAttributionSnapshot = z.infer<typeof OcpAttributionSnapshotSchema>;
