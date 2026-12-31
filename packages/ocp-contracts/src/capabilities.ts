import { z } from "zod";

export const OCP_PROTOCOL_VERSION = "2026-03" as const;
export const LEGACY_CONNECTOR_PROTOCOL_VERSION = "2026-01" as const;

export const PlatformKindSchema = z.enum(["ocp", "tap"]);
export type PlatformKind = z.infer<typeof PlatformKindSchema>;

export const EnvironmentKindSchema = z.enum(["website", "web_app", "service", "edge"]);
export type EnvironmentKind = z.infer<typeof EnvironmentKindSchema>;

export const DeploymentEnvSchema = z.enum(["development", "staging", "production"]);
export type DeploymentEnv = z.infer<typeof DeploymentEnvSchema>;

export const CapabilityKeySchema = z.enum([
  "observability.traffic",
  "observability.engagement",
  "observability.heatmaps",
  "observability.health",
  "observability.ai_agents",
  "observability.events",
  "publishing.repair_cases",
  "publishing.articles",
  "leads.inbound",
  "attribution.outcomes",
]);
export type CapabilityKey = z.infer<typeof CapabilityKeySchema>;

export const CapabilityDefinitionSchema = z.object({
  key: CapabilityKeySchema,
  plane: z.enum(["control", "telemetry", "internal"]),
  access: z.enum(["read", "write", "execute"]),
  requiredAuth: z.string(),
  privacyClass: z.enum(["public_anonymous", "pseudonymous", "personal_linked", "internal_ops"]),
  schemaVersion: z.string(),
  description: z.string(),
});
export type CapabilityDefinition = z.infer<typeof CapabilityDefinitionSchema>;

/**
 * Canonical HyperLynx capability registry. Single source of truth consumed by
 * OCP control-plane APIs, Platform Admin, and AI coding agents.
 */
export const HYPERLYNX_CAPABILITIES: readonly CapabilityDefinition[] = [
  {
    key: "observability.traffic",
    plane: "telemetry",
    access: "write",
    requiredAuth: "ingest_key (ocp_pub_*, write-only)",
    privacyClass: "pseudonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    description:
      "Cookieless pageviews, estimated sessions, entry/exit paths, UTMs, device/viewport buckets, and channel classification.",
  },
  {
    key: "observability.engagement",
    plane: "telemetry",
    access: "write",
    requiredAuth: "ingest_key (ocp_pub_*, write-only)",
    privacyClass: "pseudonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    description:
      "Scroll milestones (25/50/75/100), max scroll depth, and tab-visibility-aware active viewing time per semantic section.",
  },
  {
    key: "observability.heatmaps",
    plane: "telemetry",
    access: "write",
    requiredAuth: "ingest_key (ocp_pub_*, write-only)",
    privacyClass: "public_anonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    description:
      "Aggregated normalised click hotspots, semantic element clicks, non-interactive clicks, and frustration clicks per layout version.",
  },
  {
    key: "observability.health",
    plane: "telemetry",
    access: "write",
    requiredAuth: "ingest_key (ocp_pub_*, write-only)",
    privacyClass: "public_anonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    description:
      "Core Web Vitals (LCP, INP, CLS, TTFB) and sanitised JS runtime / navigation error metrics.",
  },
  {
    key: "observability.ai_agents",
    plane: "telemetry",
    access: "write",
    requiredAuth: "ingest_key (ocp_pub_*, write-only)",
    privacyClass: "public_anonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    description:
      "Server-side and browser AI agent & crawler activity (live user fetchers, search crawlers, training crawlers, and browser agents) kept strictly separate from human traffic.",
  },
  {
    key: "observability.events",
    plane: "telemetry",
    access: "write",
    requiredAuth: "ingest_key (ocp_pub_*, write-only)",
    privacyClass: "pseudonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    description:
      "Structured custom events, media engagement milestones, declarative CTA intents, experiment variant tags, and deployment version markers.",
  },
  {
    key: "publishing.repair_cases",
    plane: "control",
    access: "execute",
    requiredAuth: "HMAC-SHA256 + Bearer connector secret",
    privacyClass: "public_anonymous",
    schemaVersion: LEGACY_CONNECTOR_PROTOCOL_VERSION,
    description: "Publish, update, and unpublish privacy-reviewed repair gallery cases.",
  },
  {
    key: "publishing.articles",
    plane: "control",
    access: "execute",
    requiredAuth: "HMAC-SHA256 + Bearer connector secret",
    privacyClass: "public_anonymous",
    schemaVersion: LEGACY_CONNECTOR_PROTOCOL_VERSION,
    description: "Publish, update, and unpublish educational articles grounded in repair knowledge.",
  },
  {
    key: "leads.inbound",
    plane: "control",
    access: "write",
    requiredAuth: "Per-business inbound lead webhook token (server-side only)",
    privacyClass: "personal_linked",
    schemaVersion: LEGACY_CONNECTOR_PROTOCOL_VERSION,
    description:
      "Server-confirmed enquiry and booking ingestion into CRM with idempotent externalId deduplication.",
  },
  {
    key: "attribution.outcomes",
    plane: "internal",
    access: "read",
    requiredAuth: "Staff session + RBAC (finance:manage for revenue fields)",
    privacyClass: "personal_linked",
    schemaVersion: OCP_PROTOCOL_VERSION,
    description:
      "Explicit reference correlation between website sessions, content slugs, CRM leads, repairs, response times, and revenue.",
  },
] as const;
