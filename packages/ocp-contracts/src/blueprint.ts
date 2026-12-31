import { z } from "zod";
import { DeploymentEnvSchema } from "./capabilities.js";
import { OcpEventAuthoritySchema } from "./events.js";
import { OcpIntentCategorySchema } from "./intents.js";
import { OCP_BLUEPRINT_SCHEMA_VERSION } from "./versioning.js";

/**
 * Pure JavaScript deterministic JSON serializer (zero `node:*` imports).
 * - Sorts object keys recursively in lexicographical order.
 * - Omits `undefined`, `function`, and `symbol` object properties like `JSON.stringify`.
 * - Converts `undefined`, `function`, `symbol`, and non-finite number array elements to `null`.
 * - Invokes `.toJSON()` on objects that define it (e.g. `Date`).
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null) return "null";

  const valueType = typeof value;
  if (valueType === "boolean" || valueType === "string") {
    return JSON.stringify(value);
  }
  if (valueType === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : "null";
  }
  if (valueType === "undefined" || valueType === "function" || valueType === "symbol") {
    return "null";
  }

  if (typeof (value as { toJSON?: unknown }).toJSON === "function") {
    const jsonValue = (value as { toJSON: () => unknown }).toJSON();
    if (jsonValue !== value) {
      return canonicalJsonStringify(jsonValue);
    }
  }

  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let i = 0; i < value.length; i++) {
      parts.push(canonicalJsonStringify(value[i]));
    }
    return `[${parts.join(",")}]`;
  }

  if (valueType === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const key of keys) {
      const propValue = record[key];
      const propType = typeof propValue;
      if (propType === "undefined" || propType === "function" || propType === "symbol") {
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${canonicalJsonStringify(propValue)}`);
    }
    return `{${parts.join(",")}}`;
  }

  return "null";
}

export const OcpSha256HexSchema = z
  .string()
  .trim()
  .regex(/^[a-f0-9]{64}$/i, "Expected 64-character hex SHA-256 hash.");
export type OcpSha256Hex = z.infer<typeof OcpSha256HexSchema>;

const SAFE_FIELD_NAME_RE = /^[a-zA-Z0-9_.-]{1,64}$/;

export const OcpBlueprintInteractionKindSchema = z.enum([
  "cta",
  "link",
  "form",
  "media",
  "nav",
  "intent",
]);
export type OcpBlueprintInteractionKind = z.infer<typeof OcpBlueprintInteractionKindSchema>;

export const OcpBlueprintInteractionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  kind: OcpBlueprintInteractionKindSchema,
  label: z.string().trim().max(160).optional(),
  target: z.string().trim().max(300).optional(),
  intent: z.string().trim().max(64).optional(),
  intentCategory: OcpIntentCategorySchema.optional(),
  sectionId: z.string().trim().max(80).optional(),
  destinationPath: z.string().trim().max(500).optional(),
  fieldNames: z
    .array(
      z
        .string()
        .trim()
        .regex(SAFE_FIELD_NAME_RE, "fieldName must be 1–64 safe identifier chars."),
    )
    .max(40)
    .optional(),
});
export type OcpBlueprintInteraction = z.infer<typeof OcpBlueprintInteractionSchema>;

export const OcpBlueprintSectionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().max(160).optional(),
  heading: z.string().trim().max(240).optional(),
  order: z.number().int().min(0),
  summary: z.string().trim().max(600).optional(),
  wordCount: z.number().int().min(0).optional(),
  contentHash: OcpSha256HexSchema.optional(),
  interactions: z.array(OcpBlueprintInteractionSchema).default([]),
});
export type OcpBlueprintSection = z.infer<typeof OcpBlueprintSectionSchema>;

export const OcpBlueprintRenderingModeSchema = z.enum([
  "ssg",
  "isr",
  "ssr",
  "ppr",
  "client",
  "unknown",
]);
export type OcpBlueprintRenderingMode = z.infer<typeof OcpBlueprintRenderingModeSchema>;

export const OcpBlueprintPageTechnicalMetaSchema = z.object({
  title: z.string().trim().max(240).optional(),
  description: z.string().trim().max(500).optional(),
  canonicalPath: z.string().trim().max(500).optional(),
  hasOpenGraph: z.boolean().optional(),
  hasStructuredData: z.boolean().optional(),
  renderingMode: OcpBlueprintRenderingModeSchema.optional(),
  isDynamic: z.boolean().optional(),
  revalidateSeconds: z.number().int().min(0).nullable().optional(),
  robotsIndex: z.boolean().optional(),
});
export type OcpBlueprintPageTechnicalMeta = z.infer<typeof OcpBlueprintPageTechnicalMetaSchema>;

export const OcpBlueprintPageKindSchema = z.enum([
  "landing",
  "product",
  "service",
  "content",
  "conversion",
  "legal",
  "collection",
  "other",
]);
export type OcpBlueprintPageKind = z.infer<typeof OcpBlueprintPageKindSchema>;

export const OcpBlueprintPageSchema = z.object({
  id: z.string().trim().min(1).max(160),
  path: z.string().trim().min(1).max(500),
  title: z.string().trim().max(240).optional(),
  routePattern: z.string().trim().max(300).optional(),
  kind: OcpBlueprintPageKindSchema.optional(),
  headings: z.array(z.string().trim().max(240)).default([]),
  wordCount: z.number().int().min(0).default(0),
  contentHash: OcpSha256HexSchema,
  technicalMeta: OcpBlueprintPageTechnicalMetaSchema.default({}),
  sections: z.array(OcpBlueprintSectionSchema).default([]),
  interactions: z.array(OcpBlueprintInteractionSchema).default([]),
  filePath: z.string().trim().max(300).optional(),
});
export type OcpBlueprintPage = z.infer<typeof OcpBlueprintPageSchema>;

export const OcpFunnelStepMatchKindSchema = z.enum([
  "page_view",
  "section_view",
  "cta_click",
  "cta_impression",
  "intent",
  "form_start",
  "form_submit_attempt",
  "conversion_confirmed",
  "navigation_click",
  "custom_event",
]);
export type OcpFunnelStepMatchKind = z.infer<typeof OcpFunnelStepMatchKindSchema>;

/**
 * Funnel step matcher. Note: `conversion_confirmed` is host-authoritative only;
 * public browsers can never assert it.
 */
export const OcpFunnelStepMatchSchema = z.object({
  kind: OcpFunnelStepMatchKindSchema,
  value: z.string().trim().min(1).max(300),
});
export type OcpFunnelStepMatch = z.infer<typeof OcpFunnelStepMatchSchema>;

export const OcpFunnelStepSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(160),
  match: OcpFunnelStepMatchSchema,
  authority: OcpEventAuthoritySchema.optional(),
});
export type OcpFunnelStep = z.infer<typeof OcpFunnelStepSchema>;

export const OcpFunnelDefinitionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(400).optional(),
  primary: z.boolean().optional(),
  steps: z.array(OcpFunnelStepSchema).min(2).max(12),
});
export type OcpFunnelDefinition = z.infer<typeof OcpFunnelDefinitionSchema>;

export const OcpOfferKindSchema = z.enum([
  "product",
  "service",
  "package",
  "plan",
  "pilot",
  "other",
]);
export type OcpOfferKind = z.infer<typeof OcpOfferKindSchema>;

export const OcpOfferSummarySchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(160),
  kind: OcpOfferKindSchema,
  summary: z.string().trim().max(500).optional(),
  routePath: z.string().trim().max(500).optional(),
  priceHint: z.string().trim().max(120).optional(),
  audience: z.string().trim().max(240).optional(),
  active: z.boolean().optional(),
});
export type OcpOfferSummary = z.infer<typeof OcpOfferSummarySchema>;

export const OcpDesignConstraintsSchema = z.object({
  brandVoice: z.string().trim().max(400).optional(),
  tone: z.string().trim().max(240).optional(),
  colorTokens: z.record(z.string().trim().min(1).max(64), z.string().trim().max(120)).optional(),
  typographyNotes: z.string().trim().max(400).optional(),
  layoutRules: z.array(z.string().trim().max(300)).optional(),
  prohibitedClaims: z.array(z.string().trim().max(300)).optional(),
  accessibilityNotes: z.array(z.string().trim().max(300)).optional(),
});
export type OcpDesignConstraints = z.infer<typeof OcpDesignConstraintsSchema>;

export const OcpPermittedChangeTargetKindSchema = z.enum([
  "headline",
  "copy",
  "cta_label",
  "cta_href",
  "meta",
  "section_order",
  "faq",
  "media",
  "experiment_slot",
  "other",
]);
export type OcpPermittedChangeTargetKind = z.infer<typeof OcpPermittedChangeTargetKindSchema>;

export const OcpPermittedChangeTargetSchema = z.object({
  id: z.string().trim().min(1).max(80),
  kind: OcpPermittedChangeTargetKindSchema,
  routePath: z.string().trim().max(500).optional(),
  sectionId: z.string().trim().max(80).optional(),
  description: z.string().trim().max(400).optional(),
  maxLength: z.number().int().min(1).optional(),
  requiresHumanApproval: z.literal(true).default(true),
});
export type OcpPermittedChangeTarget = z.infer<typeof OcpPermittedChangeTargetSchema>;

export const OcpExperimentStatusSchema = z.enum(["draft", "active", "paused", "completed"]);
export type OcpExperimentStatus = z.infer<typeof OcpExperimentStatusSchema>;

export const OcpExperimentDefinitionSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(160),
  hypothesis: z.string().trim().max(500).optional(),
  status: OcpExperimentStatusSchema.optional(),
  variants: z.array(z.string().trim().min(1).max(64)).min(1).max(8),
  primaryMetric: z.string().trim().max(120).optional(),
  routePaths: z.array(z.string().trim().max(500)).optional(),
});
export type OcpExperimentDefinition = z.infer<typeof OcpExperimentDefinitionSchema>;

export const OcpBlueprintGeneratorModeSchema = z.enum([
  "build_extract",
  "config_only",
  "hybrid",
  "programmatic",
]);
export type OcpBlueprintGeneratorMode = z.infer<typeof OcpBlueprintGeneratorModeSchema>;

export const OcpBlueprintGeneratorSchema = z.object({
  name: z.string().trim().min(1).max(120),
  version: z.string().trim().min(1).max(40),
  framework: z.string().trim().max(80).optional(),
  extractedAt: z.string().trim().min(1).max(64),
  mode: OcpBlueprintGeneratorModeSchema,
});
export type OcpBlueprintGenerator = z.infer<typeof OcpBlueprintGeneratorSchema>;

export const OcpBlueprintTechnicalSchema = z.object({
  framework: z.string().trim().max(80).optional(),
  router: z.string().trim().max(80).optional(),
  renderingDefaults: z.string().trim().max(120).optional(),
  locale: z.string().trim().max(40).optional(),
  sitemapPresent: z.boolean().optional(),
  robotsPresent: z.boolean().optional(),
  analyticsProviders: z.array(z.string().trim().max(80)).optional(),
  consentMode: z.enum(["notice_opt_out", "explicit_opt_in"]).optional(),
});
export type OcpBlueprintTechnical = z.infer<typeof OcpBlueprintTechnicalSchema>;

export const OcpSiteBlueprintSchema = z.object({
  schemaVersion: z.literal(OCP_BLUEPRINT_SCHEMA_VERSION).default(OCP_BLUEPRINT_SCHEMA_VERSION),
  appId: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "appId must be lowercase kebab-case"),
  appVersion: z.string().trim().min(1).max(40),
  environment: DeploymentEnvSchema.optional(),
  gitSha: z.string().trim().max(64).nullable().optional(),
  contentHash: OcpSha256HexSchema,
  generator: OcpBlueprintGeneratorSchema,
  technical: OcpBlueprintTechnicalSchema.default({}),
  pages: z.array(OcpBlueprintPageSchema).default([]),
  funnels: z.array(OcpFunnelDefinitionSchema).default([]),
  offers: z.array(OcpOfferSummarySchema).default([]),
  designConstraints: OcpDesignConstraintsSchema.default({}),
  permittedChangeTargets: z.array(OcpPermittedChangeTargetSchema).default([]),
  experiments: z.array(OcpExperimentDefinitionSchema).default([]),
});
export type OcpSiteBlueprint = z.infer<typeof OcpSiteBlueprintSchema>;

export const OcpBlueprintSummaryRouteSchema = z.object({
  path: z.string(),
  title: z.string().optional(),
  kind: OcpBlueprintPageKindSchema.optional(),
  sectionCount: z.number().int().min(0),
  interactionCount: z.number().int().min(0),
});
export type OcpBlueprintSummaryRoute = z.infer<typeof OcpBlueprintSummaryRouteSchema>;

export const OcpBlueprintSummaryFunnelSchema = z.object({
  id: z.string(),
  name: z.string(),
  stepCount: z.number().int().min(0),
  primary: z.boolean().optional(),
});
export type OcpBlueprintSummaryFunnel = z.infer<typeof OcpBlueprintSummaryFunnelSchema>;

export const OcpBlueprintSummaryOfferSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: OcpOfferKindSchema,
  routePath: z.string().optional(),
});
export type OcpBlueprintSummaryOffer = z.infer<typeof OcpBlueprintSummaryOfferSchema>;

export const OcpBlueprintSummaryTargetSchema = z.object({
  id: z.string(),
  kind: OcpPermittedChangeTargetKindSchema,
  routePath: z.string().optional(),
  sectionId: z.string().optional(),
});
export type OcpBlueprintSummaryTarget = z.infer<typeof OcpBlueprintSummaryTargetSchema>;

export const OcpBlueprintSummarySchema = z.object({
  id: z.string().optional(),
  contentHash: OcpSha256HexSchema,
  appId: z.string(),
  appVersion: z.string(),
  gitSha: z.string().nullable().optional(),
  extractedAt: z.string(),
  pageCount: z.number().int().min(0),
  sectionCount: z.number().int().min(0),
  interactionCount: z.number().int().min(0),
  funnelCount: z.number().int().min(0),
  offerCount: z.number().int().min(0),
  permittedTargetCount: z.number().int().min(0),
  experimentCount: z.number().int().min(0),
  routes: z.array(OcpBlueprintSummaryRouteSchema),
  funnels: z.array(OcpBlueprintSummaryFunnelSchema),
  offers: z.array(OcpBlueprintSummaryOfferSchema),
  permittedChangeTargets: z.array(OcpBlueprintSummaryTargetSchema),
});
export type OcpBlueprintSummary = z.infer<typeof OcpBlueprintSummarySchema>;

export const OcpBlueprintDiffSchema = z.object({
  fromHash: z.string().nullable(),
  toHash: z.string(),
  addedPages: z.array(z.string()),
  removedPages: z.array(z.string()),
  changedPages: z.array(z.string()),
  addedSections: z.array(z.string()),
  removedSections: z.array(z.string()),
  changedSections: z.array(z.string()),
  addedInteractions: z.array(z.string()),
  removedInteractions: z.array(z.string()),
  addedFunnels: z.array(z.string()),
  removedFunnels: z.array(z.string()),
  changedFunnels: z.array(z.string()),
});
export type OcpBlueprintDiff = z.infer<typeof OcpBlueprintDiffSchema>;
