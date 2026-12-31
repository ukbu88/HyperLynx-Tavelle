import { z } from "zod";
import { DeploymentEnvSchema, OCP_PROTOCOL_VERSION } from "./capabilities.js";

export const OCP_EVENT_SCHEMA_VERSION = OCP_PROTOCOL_VERSION;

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

export const OcpUtmSchema = z.object({
  source: z.string().trim().max(100).optional(),
  medium: z.string().trim().max(100).optional(),
  campaign: z.string().trim().max(140).optional(),
  content: z.string().trim().max(140).optional(),
  term: z.string().trim().max(140).optional(),
});
export type OcpUtm = z.infer<typeof OcpUtmSchema>;

const BaseEventFields = {
  eventId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/, "eventId must be 8–64 URL-safe characters."),
  occurredAt: z.string().trim().max(64).optional(),
  path: z.string().trim().min(1).max(500),
  pageVersion: z.string().trim().max(40).optional(),
};

export const OcpEventItemSchema = z.discriminatedUnion("type", [
  z.object({
    ...BaseEventFields,
    type: z.literal("pageview"),
    referrer: z.string().trim().max(500).nullable().optional(),
    utm: OcpUtmSchema.optional(),
    title: z.string().trim().max(160).optional(),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("session_end"),
    maxScrollPct: z.number().int().min(0).max(100).default(0),
    lastSectionId: z.string().trim().max(80).nullable().optional(),
    activeTimeMs: z.number().int().min(0).max(86_400_000).optional(),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("scroll_milestone"),
    depthPct: z.union([z.literal(25), z.literal(50), z.literal(75), z.literal(100)]),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("section_engagement"),
    sectionId: z.string().trim().min(1).max(80),
    activeViewMs: z.number().int().min(0).max(3_600_000),
    exitedAfter: z.boolean().optional(),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("interaction_click"),
    sectionId: z.string().trim().max(80).nullable().optional(),
    semanticTarget: z.string().trim().max(120).nullable().optional(),
    label: z.string().trim().max(120).nullable().optional(),
    gridX: z.number().int().min(0).max(49).optional(),
    gridY: z.number().int().min(0).max(99).optional(),
    isInteractive: z.boolean().default(true),
    frustration: z.boolean().default(false),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("conversion_intent"),
    intent: z.enum([
      "call_click",
      "whatsapp_click",
      "booking_click",
      "contact_visit",
      "form_start",
      "email_click",
      "cta_click",
      "demo_view",
      "outbound_click",
      "form_error",
    ]),
    label: z.string().trim().max(120).nullable().optional(),
    sectionId: z.string().trim().max(80).nullable().optional(),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("custom_event"),
    name: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9_.-]{1,63}$/, "name must be lowercase identifier (2–64 chars)."),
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
  }),
  z.object({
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
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("conversion_confirmed"),
    kind: z.enum(["enquiry_submitted", "booking_submitted", "confirmed_booking"]),
    reference: z.string().trim().max(120).nullable().optional(),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("web_vital"),
    metric: z.enum(["LCP", "INP", "CLS", "TTFB"]),
    value: z.number().finite().nonnegative().max(120_000),
    rating: z.enum(["good", "needs-improvement", "poor"]).optional(),
  }),
  z.object({
    ...BaseEventFields,
    type: z.literal("client_error"),
    errorKind: z.enum(["js_error", "unhandled_rejection", "failed_request", "nav_error"]),
    message: z.string().trim().max(240).optional(),
    statusCode: z.number().int().min(100).max(599).optional(),
  }),
  z.object({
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
  }),
]);
export type OcpEventItem = z.infer<typeof OcpEventItemSchema>;

export const OcpEventBatchInputSchema = z.object({
  schemaVersion: z.string().trim().min(1).max(20).default(OCP_EVENT_SCHEMA_VERSION),
  siteKey: z.string().trim().max(120).optional(),
  siteVersion: z.string().trim().max(40).optional(),
  environment: DeploymentEnvSchema.optional(),
  sessionId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/, "sessionId must be 8–64 URL-safe characters."),
  deviceCategory: OcpDeviceCategorySchema.default("unknown"),
  browserFamily: z.string().trim().max(40).optional(),
  viewportBucket: OcpViewportBucketSchema.default("md"),
  experiments: z
    .record(z.string().trim().max(40), z.string().trim().max(40))
    .refine((obj) => Object.keys(obj).length <= 8, {
      message: "experiments supports at most 8 keys.",
    })
    .optional(),
  sentAt: z.string().trim().max(64).optional(),
  events: z.array(OcpEventItemSchema).min(1).max(50),
});
export type OcpEventBatchInput = z.infer<typeof OcpEventBatchInputSchema>;

export const OcpAttributionSnapshotSchema = z.object({
  websiteKey: z.string().trim().max(120).optional(),
  sessionId: z.string().trim().max(64),
  entryPath: z.string().trim().max(200).optional(),
  conversionPath: z.string().trim().max(200).optional(),
  referrerHost: z.string().trim().max(120).optional(),
  utm: OcpUtmSchema.optional(),
  experiments: z
    .record(z.string().trim().max(40), z.string().trim().max(40))
    .refine((obj) => Object.keys(obj).length <= 8, {
      message: "experiments supports at most 8 keys.",
    })
    .optional(),
  touchedContentSlugs: z.array(z.string().trim().max(120)).max(10).default([]),
});
export type OcpAttributionSnapshot = z.infer<typeof OcpAttributionSnapshotSchema>;
