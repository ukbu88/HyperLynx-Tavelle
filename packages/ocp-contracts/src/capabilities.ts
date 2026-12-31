import { z } from "zod";
import {
  LEGACY_CONNECTOR_PROTOCOL_VERSION,
  OCP_PROTOCOL_VERSION,
  OCP_PUBLISHING_PROTOCOL_VERSION,
} from "./versioning.js";

export { OCP_PROTOCOL_VERSION, LEGACY_CONNECTOR_PROTOCOL_VERSION, OCP_PUBLISHING_PROTOCOL_VERSION };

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
  "publishing.content",
  "publishing.repair_cases",
  "publishing.articles",
  "leads.inbound",
  "attribution.outcomes",
  "context.blueprint",
  "analytics.funnels",
  "analytics.intelligence_read",
  "intelligence.system1",
  "intelligence.portfolio",
  "intelligence.attention",
  "research.external",
  "intelligence.system2",
  "decisions.governance",
  "experiments.managed",
  "learning.memory",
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
  status: z.enum(["active", "legacy_alias"]).optional(),
});
export type CapabilityDefinition = z.infer<typeof CapabilityDefinitionSchema>;

/**
 * Canonical HyperLynx capability registry. Single source of truth consumed by
 * OCP control-plane APIs, Platform Admin, hosts, and AI coding agents.
 */
export const HYPERLYNX_CAPABILITIES: readonly CapabilityDefinition[] = [
  {
    key: "observability.traffic",
    plane: "telemetry",
    access: "write",
    requiredAuth: "ingest_key (ocp_pub_*, write-only)",
    privacyClass: "pseudonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    status: "active",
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
    status: "active",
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
    status: "active",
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
    status: "active",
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
    status: "active",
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
    status: "active",
    description:
      "Structured custom events, media engagement milestones, declarative CTA intents, experiment variant tags, and deployment version markers.",
  },
  {
    key: "publishing.content",
    plane: "control",
    access: "execute",
    requiredAuth: "HMAC-SHA256 + Bearer connector secret",
    privacyClass: "public_anonymous",
    schemaVersion: OCP_PUBLISHING_PROTOCOL_VERSION,
    status: "active",
    description:
      "Generic, industry-independent publish, update, and unpublish protocol for structured website content items.",
  },
  {
    key: "publishing.repair_cases",
    plane: "control",
    access: "execute",
    requiredAuth: "HMAC-SHA256 + Bearer connector secret",
    privacyClass: "public_anonymous",
    schemaVersion: LEGACY_CONNECTOR_PROTOCOL_VERSION,
    status: "legacy_alias",
    description:
      "Legacy alias for publishing privacy-reviewed repair gallery cases (prefer publishing.content for new integrations).",
  },
  {
    key: "publishing.articles",
    plane: "control",
    access: "execute",
    requiredAuth: "HMAC-SHA256 + Bearer connector secret",
    privacyClass: "public_anonymous",
    schemaVersion: LEGACY_CONNECTOR_PROTOCOL_VERSION,
    status: "active",
    description: "Publish, update, and unpublish educational articles and knowledge content.",
  },
  {
    key: "leads.inbound",
    plane: "control",
    access: "write",
    requiredAuth: "Per-business inbound lead webhook token (server-side only)",
    privacyClass: "personal_linked",
    schemaVersion: LEGACY_CONNECTOR_PROTOCOL_VERSION,
    status: "active",
    description:
      "Server-confirmed enquiry and booking ingestion into a host CRM with idempotent externalId deduplication.",
  },
  {
    key: "attribution.outcomes",
    plane: "internal",
    access: "read",
    requiredAuth: "Staff session + RBAC (finance:manage for revenue fields)",
    privacyClass: "personal_linked",
    schemaVersion: OCP_PROTOCOL_VERSION,
    status: "active",
    description:
      "Explicit reference correlation between website sessions, experiments, content slugs, host leads, response times, and commercial outcomes.",
  },
  {
    key: "context.blueprint",
    plane: "control",
    access: "write",
    requiredAuth: "HMAC-SHA256 handshake secret",
    privacyClass: "public_anonymous",
    schemaVersion: OCP_PROTOCOL_VERSION,
    status: "active",
    description:
      "Versioned site structural, section, interaction, funnel, offer, and permitted change-target Blueprint exchange.",
  },
  {
    key: "analytics.funnels",
    plane: "internal",
    access: "read",
    requiredAuth: "Staff session + RBAC",
    privacyClass: "pseudonymous",
    schemaVersion: "2026-04",
    status: "active",
    description:
      "Configurable Blueprint-driven funnel calculation and form/interaction friction analytics.",
  },
  {
    key: "analytics.intelligence_read",
    plane: "internal",
    access: "read",
    requiredAuth: "Staff session + RBAC (finance:manage for revenue fields)",
    privacyClass: "personal_linked",
    schemaVersion: "2026-04",
    status: "active",
    description:
      "Compact, deterministic intelligence-ready context bundle retrieval combining telemetry, Blueprint, and business context.",
  },
  {
    key: "intelligence.system1",
    plane: "internal",
    access: "execute",
    requiredAuth: "Host background worker / org:manage",
    privacyClass: "pseudonymous",
    schemaVersion: "2026-05",
    status: "active",
    description:
      "Lightweight provider-independent System 1 triage such as Jev over compact aggregated evidence.",
  },
  {
    key: "intelligence.portfolio",
    plane: "internal",
    access: "read",
    requiredAuth: "Staff session + org/business allowlist",
    privacyClass: "pseudonymous",
    schemaVersion: "2026-05",
    status: "active",
    description:
      "Single-organisation cluster and portfolio trend monitoring without customer-level PII.",
  },
  {
    key: "intelligence.attention",
    plane: "internal",
    access: "execute",
    requiredAuth: "Staff session + RBAC",
    privacyClass: "internal_ops",
    schemaVersion: "2026-05",
    status: "active",
    description:
      "Signal deduplication, grouping, suppression, snoozing, dismissal, digests, and Phase 06 investigation queueing.",
  },
  {
    key: "research.external",
    plane: "internal",
    access: "execute",
    requiredAuth: "Host background worker / org:manage",
    privacyClass: "public_anonymous",
    schemaVersion: "2026-06",
    status: "active",
    description:
      "Sanitised, taint-marked external research retrieval (e.g. Tavily) with caching, budget enforcement, and source quality scoring.",
  },
  {
    key: "intelligence.system2",
    plane: "internal",
    access: "execute",
    requiredAuth: "Host background worker / org:manage",
    privacyClass: "pseudonymous",
    schemaVersion: "2026-06",
    status: "active",
    description:
      "Deeper provider-independent System 2 investigation reasoning and evidence-grounded recommendation drafting requiring human approval.",
  },
  {
    key: "decisions.governance",
    plane: "control",
    access: "execute",
    requiredAuth: "Staff session + RBAC + revision-bound human approval",
    privacyClass: "internal_ops",
    schemaVersion: "2026-06",
    status: "active",
    description:
      "Revision-bound human approval governance, audit trail, rollback policies, preflight checks, and idempotent execution receipts.",
  },
  {
    key: "experiments.managed",
    plane: "internal",
    access: "execute",
    requiredAuth: "Staff session + RBAC",
    privacyClass: "pseudonymous",
    schemaVersion: "2026-06",
    status: "active",
    description:
      "Controlled experiment lifecycle, SRM validation, sequential always-valid statistics, guardrails, and outcome evaluation.",
  },
  {
    key: "learning.memory",
    plane: "internal",
    access: "read",
    requiredAuth: "Staff session + tenant allowlist",
    privacyClass: "internal_ops",
    schemaVersion: "2026-06",
    status: "active",
    description:
      "Tenant-isolated institutional learning memory separating verified learnings, tentative learnings, failed assumptions, and anonymised portfolio patterns.",
  },
] as const;

export const SUPPORTED_CAPABILITY_KEYS: readonly CapabilityKey[] = HYPERLYNX_CAPABILITIES.map(
  (c) => c.key,
);
