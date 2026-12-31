import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { clients } from "./crm.js";
import { opportunities } from "./sales.js";
import { repairRecords, websiteConnections } from "./publishing.js";

/**
 * Registry of reusable HyperLynx OCP & TAP packages, versions, and compatibility.
 */
export const ocpPackages = sqliteTable(
  "ocp_packages",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    platform: text("platform").notNull().default("ocp"), // "ocp" | "tap"
    version: text("version").notNull(),
    protocolVersion: text("protocol_version").notNull(),
    description: text("description").notNull(),
    capabilitiesJson: text("capabilities_json").notNull().default("[]"),
    compatibilityJson: text("compatibility_json").notNull().default("{}"),
    docsPath: text("docs_path"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [uniqueIndex("ocp_packages_name_uidx").on(table.name)],
);

/**
 * First-class registered environments (websites, web apps, services, edge nodes)
 * across OCP and future TAP platforms. Strictly scoped to (orgId, businessId).
 */
export const ocpEnvironments = sqliteTable(
  "ocp_environments",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("website"), // website | web_app | service | edge
    platform: text("platform").notNull().default("ocp"), // ocp | tap
    environment: text("environment").notNull().default("production"), // development | staging | production
    origin: text("origin").notNull(),
    siteKey: text("site_key").notNull(),
    /** Write-only public telemetry ingestion key (ocp_pub_*). Zero read/admin access. */
    ingestKey: text("ingest_key"),
    /** Encrypted per-environment server-to-server handshake secret (ocp_hs_*). */
    handshakeSecretCiphertext: text("handshake_secret_ciphertext"),
    handshakeSecretPrefix: text("handshake_secret_prefix"),
    /** When true on production environments, drop events from mismatched or localhost origins. */
    strictOrigin: integer("strict_origin", { mode: "boolean" }).notNull().default(true),
    connectionId: text("connection_id").references(() => websiteConnections.id, {
      onDelete: "set null",
    }),
    appVersion: text("app_version").notNull().default("0.1.0"),
    sdkVersion: text("sdk_version").notNull().default("0.1.0"),
    protocolVersion: text("protocol_version").notNull().default("2026-03"),
    capabilitiesJson: text("capabilities_json").notNull().default("[]"),
    privacyConfigJson: text("privacy_config_json").notNull().default("{}"),
    manifestJson: text("manifest_json"),
    retentionDays: integer("retention_days").notNull().default(30),
    status: text("status").notNull().default("active"), // active | disabled
    healthStatus: text("health_status").notNull().default("pending"), // pending | healthy | degraded | offline
    lastHandshakeAt: integer("last_handshake_at", { mode: "timestamp_ms" }),
    lastEventAt: integer("last_event_at", { mode: "timestamp_ms" }),
    lastError: text("last_error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    uniqueIndex("ocp_environments_site_key_uidx").on(table.siteKey),
    uniqueIndex("ocp_environments_ingest_key_uidx").on(table.ingestKey),
    uniqueIndex("ocp_environments_biz_app_env_uidx").on(
      table.orgId,
      table.businessId,
      table.appId,
      table.environment,
    ),
    index("ocp_environments_org_biz_idx").on(table.orgId, table.businessId),
  ],
);

/**
 * Pseudonymous per-environment visitor sessions (no cross-site tracking).
 */
export const ocpSessions = sqliteTable(
  "ocp_sessions",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    sessionKey: text("session_key").notNull(),
    entryPath: text("entry_path").notNull(),
    exitPath: text("exit_path").notNull(),
    pageCount: integer("page_count").notNull().default(0),
    pageSequenceJson: text("page_sequence_json").notNull().default("[]"),
    referrerHost: text("referrer_host").notNull().default("direct"),
    sourceChannel: text("source_channel").notNull().default("direct"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    deviceCategory: text("device_category").notNull().default("unknown"),
    browserFamily: text("browser_family"),
    viewportBucket: text("viewport_bucket").notNull().default("md"),
    maxScrollPct: integer("max_scroll_pct").notNull().default(0),
    lastSectionId: text("last_section_id"),
    intentCount: integer("intent_count").notNull().default(0),
    activeTimeMs: integer("active_time_ms").notNull().default(0),
    appVersion: text("app_version"),
    deploymentId: text("deployment_id"),
    eventsSummaryJson: text("events_summary_json"),
    experimentsJson: text("experiments_json"),
    converted: integer("converted", { mode: "boolean" }).notNull().default(false),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_sessions_env_key_uidx").on(table.environmentId, table.sessionKey),
    index("ocp_sessions_biz_started_idx").on(
      table.orgId,
      table.businessId,
      table.environmentId,
      table.startedAt,
    ),
  ],
);

/**
 * Short-TTL hot raw event buffer for idempotent deduplication.
 * Pruned automatically by Cron according to each environment's retentionDays.
 */
export const ocpEventsRaw = sqliteTable(
  "ocp_events_raw",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    sessionKey: text("session_key").notNull(),
    eventType: text("event_type").notNull(),
    eventAuthority: text("event_authority").notNull().default("browser_observed"),
    path: text("path").notNull(),
    payloadJson: text("payload_json").notNull(),
    isLate: integer("is_late", { mode: "boolean" }).notNull().default(false),
    occurredAt: integer("occurred_at", { mode: "timestamp_ms" }).notNull(),
    receivedAt: integer("received_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_events_raw_env_evt_uidx").on(table.environmentId, table.eventId),
    index("ocp_events_raw_env_recv_idx").on(table.environmentId, table.receivedAt),
  ],
);

/**
 * Compact daily page rollups — fast queries without scanning raw event logs.
 */
export const ocpDailyPageMetrics = sqliteTable(
  "ocp_daily_page_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(), // YYYY-MM-DD
    path: text("path").notNull(),
    deviceCategory: text("device_category").notNull().default("unknown"),
    sourceChannel: text("source_channel").notNull().default("direct"),
    pageviews: integer("pageviews").notNull().default(0),
    sessions: integer("sessions").notNull().default(0),
    entries: integer("entries").notNull().default(0),
    exits: integer("exits").notNull().default(0),
    scroll25: integer("scroll_25").notNull().default(0),
    scroll50: integer("scroll_50").notNull().default(0),
    scroll75: integer("scroll_75").notNull().default(0),
    scroll100: integer("scroll_100").notNull().default(0),
    maxScrollSum: integer("max_scroll_sum").notNull().default(0),
    callClicks: integer("call_clicks").notNull().default(0),
    whatsappClicks: integer("whatsapp_clicks").notNull().default(0),
    bookingClicks: integer("booking_clicks").notNull().default(0),
    formStarts: integer("form_starts").notNull().default(0),
    enquiries: integer("enquiries").notNull().default(0),
    bookings: integer("bookings").notNull().default(0),
    lcpSumMs: integer("lcp_sum_ms").notNull().default(0),
    lcpCount: integer("lcp_count").notNull().default(0),
    inpSumMs: integer("inp_sum_ms").notNull().default(0),
    inpCount: integer("inp_count").notNull().default(0),
    clsSumMilli: integer("cls_sum_milli").notNull().default(0),
    clsCount: integer("cls_count").notNull().default(0),
    jsErrors: integer("js_errors").notNull().default(0),
    failedRequests: integer("failed_requests").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_page_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.path,
      table.deviceCategory,
      table.sourceChannel,
    ),
    index("ocp_daily_page_metrics_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Daily section-level engagement rollups (active viewing time + exits + CTA clicks).
 */
export const ocpDailySectionMetrics = sqliteTable(
  "ocp_daily_section_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    path: text("path").notNull(),
    sectionId: text("section_id").notNull(),
    deviceCategory: text("device_category").notNull().default("unknown"),
    impressions: integer("impressions").notNull().default(0),
    activeViewMsSum: integer("active_view_ms_sum").notNull().default(0),
    exitsAfter: integer("exits_after").notNull().default(0),
    ctaClicks: integer("cta_clicks").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_section_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.path,
      table.sectionId,
      table.deviceCategory,
    ),
  ],
);

/**
 * Monthly aggregated click heatmap grid buckets (50x100 normalised grid).
 */
export const ocpHeatmapBuckets = sqliteTable(
  "ocp_heatmap_buckets",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    month: text("month").notNull(), // YYYY-MM
    path: text("path").notNull(),
    pageVersion: text("page_version").notNull().default("v1"),
    viewportBucket: text("viewport_bucket").notNull().default("md"),
    sectionId: text("section_id").notNull().default(""),
    semanticTarget: text("semantic_target").notNull().default(""),
    gridX: integer("grid_x").notNull(),
    gridY: integer("grid_y").notNull(),
    clicks: integer("clicks").notNull().default(0),
    frustrationClicks: integer("frustration_clicks").notNull().default(0),
    nonInteractiveClicks: integer("non_interactive_clicks").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_heatmap_buckets_uidx").on(
      table.environmentId,
      table.month,
      table.path,
      table.pageVersion,
      table.viewportBucket,
      table.sectionId,
      table.semanticTarget,
      table.gridX,
      table.gridY,
    ),
  ],
);

/**
 * Explicit attribution links connecting website sessions and touched content slugs
 * to real CRM leads, pipeline jobs, and repair records (zero fingerprinting).
 */
export const ocpLeadAttributions = sqliteTable(
  "ocp_lead_attributions",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id").references(() => ocpEnvironments.id, {
      onDelete: "set null",
    }),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    opportunityId: text("opportunity_id").references(() => opportunities.id, {
      onDelete: "set null",
    }),
    repairRecordId: text("repair_record_id").references(() => repairRecords.id, {
      onDelete: "set null",
    }),
    externalReference: text("external_reference"),
    sessionKey: text("session_key"),
    entryPath: text("entry_path"),
    conversionPath: text("conversion_path"),
    referrerHost: text("referrer_host").notNull().default("direct"),
    sourceChannel: text("source_channel").notNull().default("direct"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    experimentsJson: text("experiments_json"),
    appVersion: text("app_version"),
    deploymentId: text("deployment_id"),
    touchedContentSlugsJson: text("touched_content_slugs_json").notNull().default("[]"),
    submittedAt: integer("submitted_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("ocp_lead_attr_biz_client_idx").on(table.orgId, table.businessId, table.clientId),
    index("ocp_lead_attr_biz_session_idx").on(table.orgId, table.businessId, table.sessionKey),
  ],
);

/**
 * Daily rollups of AI agent & crawler requests (live user fetchers, search crawlers,
 * training crawlers, and browser agents). Strictly separate from human sessions/pageviews.
 */
export const ocpDailyAiAgentMetrics = sqliteTable(
  "ocp_daily_ai_agent_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(), // YYYY-MM-DD
    path: text("path").notNull(),
    agentName: text("agent_name").notNull(),
    agentOperator: text("agent_operator").notNull(),
    agentClass: text("agent_class").notNull(),
    detectionMethod: text("detection_method").notNull(),
    confidence: text("confidence").notNull(),
    hits: integer("hits").notNull().default(0),
    jsHits: integer("js_hits").notNull().default(0),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_ai_agent_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.path,
      table.agentName,
      table.agentClass,
      table.detectionMethod,
    ),
    index("ocp_daily_ai_agent_metrics_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Daily rollups of structured custom events and media progress milestones.
 * Distinct event names per (environment, day) are capped at ingest to guard D1 cardinality.
 */
export const ocpDailyCustomEvents = sqliteTable(
  "ocp_daily_custom_events",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(), // YYYY-MM-DD
    eventName: text("event_name").notNull(),
    category: text("category").notNull().default("general"),
    path: text("path").notNull(),
    deviceCategory: text("device_category").notNull().default("unknown"),
    count: integer("count").notNull().default(0),
    valueSum: integer("value_sum").notNull().default(0),
    propsSampleJson: text("props_sample_json"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_custom_events_uidx").on(
      table.environmentId,
      table.day,
      table.eventName,
      table.path,
      table.deviceCategory,
    ),
    index("ocp_daily_custom_events_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Deployment / release timeline markers recorded from authenticated OCP handshakes.
 */
export const ocpDeployments = sqliteTable(
  "ocp_deployments",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    appVersion: text("app_version").notNull(),
    sdkVersion: text("sdk_version").notNull(),
    gitSha: text("git_sha"),
    manifestHash: text("manifest_hash"),
    blueprintId: text("blueprint_id"),
    blueprintHash: text("blueprint_hash"),
    source: text("source").notNull().default("handshake"),
    deployedAt: integer("deployed_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("ocp_deployments_biz_env_idx").on(
      table.orgId,
      table.businessId,
      table.environmentId,
      table.deployedAt,
    ),
  ],
);

/**
 * Atomic replay-protection ledger for signed OCP control-plane handshakes.
 * Records expire shortly after the signature skew window and are pruned by Cron.
 */
export const ocpHandshakeReplays = sqliteTable(
  "ocp_handshake_replays",
  {
    replayKey: text("replay_key").primaryKey(),
    environmentId: text("environment_id"),
    credentialScope: text("credential_scope").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("ocp_handshake_replays_expires_idx").on(table.expiresAt)],
);

/**
 * Daily rollups of generic, industry-independent intents and media milestones.
 */
export const ocpDailyIntentMetrics = sqliteTable(
  "ocp_daily_intent_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(), // YYYY-MM-DD
    intentCategory: text("intent_category").notNull(),
    intentName: text("intent_name").notNull(),
    path: text("path").notNull(),
    deviceCategory: text("device_category").notNull().default("unknown"),
    count: integer("count").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_intent_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.intentCategory,
      table.intentName,
      table.path,
      table.deviceCategory,
    ),
    index("ocp_daily_intent_metrics_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Versioned site structural Blueprints exchanged via signed OCP handshakes.
 * Deduplicated per (environmentId, contentHash).
 */
export const ocpBlueprints = sqliteTable(
  "ocp_blueprints",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    appVersion: text("app_version").notNull(),
    gitSha: text("git_sha"),
    schemaVersion: text("schema_version").notNull().default("1.0"),
    contentHash: text("content_hash").notNull(),
    blueprintJson: text("blueprint_json").notNull(),
    summaryJson: text("summary_json").notNull(),
    pageCount: integer("page_count").notNull().default(0),
    sectionCount: integer("section_count").notNull().default(0),
    interactionCount: integer("interaction_count").notNull().default(0),
    funnelCount: integer("funnel_count").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_blueprints_env_hash_uidx").on(table.environmentId, table.contentHash),
    index("ocp_blueprints_biz_env_created_idx").on(
      table.orgId,
      table.businessId,
      table.environmentId,
      table.createdAt,
    ),
  ],
);

/**
 * Daily rollups of browser-observed form interaction & friction metrics.
 * Contains only safe field identifiers (zero field values or PII).
 */
export const ocpDailyFormMetrics = sqliteTable(
  "ocp_daily_form_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    formId: text("form_id").notNull(),
    path: text("path").notNull(),
    deviceCategory: text("device_category").notNull().default("unknown"),
    starts: integer("starts").notNull().default(0),
    submitAttempts: integer("submit_attempts").notNull().default(0),
    validationErrors: integer("validation_errors").notNull().default(0),
    abandons: integer("abandons").notNull().default(0),
    lastFocusedFieldsJson: text("last_focused_fields_json").notNull().default("{}"),
    errorFieldsJson: text("error_fields_json").notNull().default("{}"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_form_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.formId,
      table.path,
      table.deviceCategory,
    ),
    index("ocp_daily_form_metrics_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Daily rollups of CTA impressions and clicks for CTR calculation.
 */
export const ocpDailyCtaMetrics = sqliteTable(
  "ocp_daily_cta_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    targetId: text("target_id").notNull(),
    sectionId: text("section_id").notNull().default(""),
    intent: text("intent").notNull().default(""),
    path: text("path").notNull(),
    deviceCategory: text("device_category").notNull().default("unknown"),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_cta_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.targetId,
      table.sectionId,
      table.path,
      table.deviceCategory,
    ),
    index("ocp_daily_cta_metrics_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Daily rollups of media play and progress milestones (25/50/75/100%).
 */
export const ocpDailyMediaMetrics = sqliteTable(
  "ocp_daily_media_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    mediaId: text("media_id").notNull(),
    sectionId: text("section_id").notNull().default(""),
    path: text("path").notNull(),
    deviceCategory: text("device_category").notNull().default("unknown"),
    plays: integer("plays").notNull().default(0),
    progress25: integer("progress_25").notNull().default(0),
    progress50: integer("progress_50").notNull().default(0),
    progress75: integer("progress_75").notNull().default(0),
    progress100: integer("progress_100").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_media_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.mediaId,
      table.sectionId,
      table.path,
      table.deviceCategory,
    ),
    index("ocp_daily_media_metrics_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Daily rollups of navigation click transitions between routes and regions.
 */
export const ocpDailyNavigationMetrics = sqliteTable(
  "ocp_daily_navigation_metrics",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id")
      .notNull()
      .references(() => ocpEnvironments.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    fromPath: text("from_path").notNull(),
    toPath: text("to_path").notNull(),
    navRegion: text("nav_region").notNull().default("inline"),
    label: text("label").notNull().default(""),
    deviceCategory: text("device_category").notNull().default("unknown"),
    clicks: integer("clicks").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_daily_navigation_metrics_uidx").on(
      table.environmentId,
      table.day,
      table.fromPath,
      table.toPath,
      table.navRegion,
      table.deviceCategory,
    ),
    index("ocp_daily_navigation_metrics_biz_day_idx").on(
      table.orgId,
      table.businessId,
      table.day,
    ),
  ],
);

/**
 * Structured business and commercial context used by intelligence-ready exports.
 * `environmentId` defaults to '' for business-wide default contexts so SQLite's
 * unique index treats missing environment scope deterministically.
 */
export const ocpBusinessContexts = sqliteTable(
  "ocp_business_contexts",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    environmentId: text("environment_id").notNull().default(""),
    contextJson: text("context_json").notNull(),
    updatedBy: text("updated_by"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_business_contexts_scope_uidx").on(
      table.orgId,
      table.businessId,
      table.environmentId,
    ),
  ],
);

/**
 * Organisation-scoped business clusters for cross-business cohort monitoring (Phase 05).
 */
export const ocpBusinessClusters = sqliteTable(
  "ocp_business_clusters",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    criteriaJson: text("criteria_json").notNull().default("{}"),
    minCohortSize: integer("min_cohort_size").notNull().default(3),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [uniqueIndex("ocp_business_clusters_org_slug_uidx").on(table.orgId, table.slug)],
);

/**
 * Configurable monitoring cadences, notification policies, and inference budgets (Phase 05).
 */
export const ocpMonitoringConfigs = sqliteTable(
  "ocp_monitoring_configs",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    scopeKind: text("scope_kind").notNull(),
    scopeTargetId: text("scope_target_id").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    cadencesJson: text("cadences_json").notNull().default("[]"),
    notificationPolicyJson: text("notification_policy_json").notNull().default("{}"),
    budgetJson: text("budget_json").notNull().default("{}"),
    updatedBy: text("updated_by"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_monitoring_configs_scope_uidx").on(
      table.orgId,
      table.scopeKind,
      table.scopeTargetId,
    ),
  ],
);

/**
 * Deduplicated deterministic signals with lifecycle state and System 1 summary (Phase 05).
 */
export const ocpSignals = sqliteTable(
  "ocp_signals",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    scopeKind: text("scope_kind").notNull(),
    scopeTargetId: text("scope_target_id").notNull(),
    businessId: text("business_id"),
    environmentId: text("environment_id"),
    clusterId: text("cluster_id"),
    signalCode: text("signal_code").notNull(),
    fingerprint: text("fingerprint").notNull(),
    evidenceHash: text("evidence_hash").notNull(),
    category: text("category").notNull(),
    direction: text("direction").notNull(),
    severity: text("severity").notNull(),
    status: text("status").notNull(),
    priorityScore: real("priority_score").notNull(),
    commercialRelevance: real("commercial_relevance").notNull(),
    confidence: real("confidence").notNull(),
    urgency: real("urgency").notNull(),
    estimatedImpact: real("estimated_impact").notNull(),
    humanEffortRequired: real("human_effort_required").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    observationWindowJson: text("observation_window_json").notNull(),
    evidenceJson: text("evidence_json").notNull().default("[]"),
    dataQualityJson: text("data_quality_json").notNull(),
    groupId: text("group_id"),
    isNewIssue: integer("is_new_issue", { mode: "boolean" }).notNull().default(true),
    investigationEligible: integer("investigation_eligible", { mode: "boolean" })
      .notNull()
      .default(false),
    system1SummaryJson: text("system1_summary_json"),
    dismissalReason: text("dismissal_reason"),
    suppressionReason: text("suppression_reason"),
    snoozedUntil: integer("snoozed_until", { mode: "timestamp_ms" }),
    occurrenceCount: integer("occurrence_count").notNull().default(1),
    materialChangeCount: integer("material_change_count").notNull().default(0),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
    resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_signals_scope_fp_uidx").on(
      table.orgId,
      table.scopeKind,
      table.scopeTargetId,
      table.fingerprint,
    ),
    index("ocp_signals_org_status_prio_idx").on(table.orgId, table.status, table.priorityScore),
    index("ocp_signals_org_biz_status_idx").on(table.orgId, table.businessId, table.status),
  ],
);

/**
 * Grouped cross-business or correlated signal clusters (Phase 05).
 */
export const ocpSignalGroups = sqliteTable(
  "ocp_signal_groups",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    groupKey: text("group_key").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    category: text("category").notNull(),
    severity: text("severity").notNull(),
    priorityScore: real("priority_score").notNull(),
    affectedBusinessIdsJson: text("affected_business_ids_json").notNull().default("[]"),
    affectedBusinessNamesJson: text("affected_business_names_json").notNull().default("[]"),
    signalIdsJson: text("signal_ids_json").notNull().default("[]"),
    memberCount: integer("member_count").notNull().default(1),
    status: text("status").notNull(),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [uniqueIndex("ocp_signal_groups_org_key_uidx").on(table.orgId, table.groupKey)],
);

/**
 * Phase 06-ready structured investigation queue prepared by Phase 05 System 1 triage.
 */
export const ocpInvestigations = sqliteTable(
  "ocp_investigations",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    triggeringSignalId: text("triggering_signal_id"),
    groupId: text("group_id"),
    status: text("status").notNull(),
    priorityScore: real("priority_score").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    affectedBusinessIdsJson: text("affected_business_ids_json").notNull().default("[]"),
    affectedWebsiteIdsJson: text("affected_website_ids_json").notNull().default("[]"),
    supportingMetricsJson: text("supporting_metrics_json").notNull().default("[]"),
    observationPeriodJson: text("observation_period_json").notNull(),
    relevantBlueprintContentJson: text("relevant_blueprint_content_json").notNull().default("{}"),
    relevantBusinessObjectivesJson: text("relevant_business_objectives_json")
      .notNull()
      .default("[]"),
    dataLimitationsJson: text("data_limitations_json").notNull().default("[]"),
    relatedFindingIdsJson: text("related_finding_ids_json").notNull().default("[]"),
    suggestedQuestionsJson: text("suggested_questions_json").notNull().default("[]"),
    externalResearchUseful: integer("external_research_useful", { mode: "boolean" })
      .notNull()
      .default(false),
    externalResearchTopicsJson: text("external_research_topics_json").notNull().default("[]"),
    recommendedSystem2Provider: text("recommended_system2_provider").notNull().default("gemini"),
    system1Classification: text("system1_classification"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("ocp_investigations_org_status_prio_idx").on(
      table.orgId,
      table.status,
      table.priorityScore,
    ),
    index("ocp_investigations_org_trigger_idx").on(table.orgId, table.triggeringSignalId),
  ],
);

/**
 * Idempotent monitoring sweep jobs with retry metadata and checkpointing (Phase 05).
 */
export const ocpMonitoringJobs = sqliteTable(
  "ocp_monitoring_jobs",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    dedupeKey: text("dedupe_key").notNull(),
    scopeKind: text("scope_kind").notNull(),
    scopeTargetId: text("scope_target_id").notNull(),
    cadence: text("cadence").notNull(),
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(1),
    maxAttempts: integer("max_attempts").notNull().default(3),
    nextRetryAt: integer("next_retry_at", { mode: "timestamp_ms" }),
    checkpointJson: text("checkpoint_json")
      .notNull()
      .default('{"completedBusinessIds":[]}'),
    checksRun: integer("checks_run").notNull().default(0),
    signalsDetected: integer("signals_detected").notNull().default(0),
    modelCalls: integer("model_calls").notNull().default(0),
    cacheHits: integer("cache_hits").notNull().default(0),
    deterministicSkips: integer("deterministic_skips").notNull().default(0),
    errorMessage: text("error_message"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_monitoring_jobs_dedupe_uidx").on(table.dedupeKey),
    index("ocp_monitoring_jobs_org_created_idx").on(table.orgId, table.createdAt),
  ],
);

/**
 * Evidence-hash keyed System 1 assessment cache with TTL expiration (Phase 05).
 */
export const ocpSystem1Cache = sqliteTable(
  "ocp_system1_cache",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    evidenceHash: text("evidence_hash").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    assessmentJson: text("assessment_json").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_system1_cache_uidx").on(
      table.orgId,
      table.evidenceHash,
      table.provider,
      table.model,
    ),
    index("ocp_system1_cache_expires_idx").on(table.expiresAt),
  ],
);

/**
 * Daily System 1 inference usage counters for cost governance and budget enforcement.
 * `businessId` defaults to '' for org/portfolio rollups so SQLite unique indexes are deterministic.
 */
export const ocpInferenceUsageDaily = sqliteTable(
  "ocp_inference_usage_daily",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id").notNull().default(""),
    day: text("day").notNull(),
    modelCalls: integer("model_calls").notNull().default(0),
    cacheHits: integer("cache_hits").notNull().default(0),
    deterministicSkips: integer("deterministic_skips").notNull().default(0),
    fallbackCalls: integer("fallback_calls").notNull().default(0),
    budgetBlockedCalls: integer("budget_blocked_calls").notNull().default(0),
    tokensUsed: integer("tokens_used").notNull().default(0),
    estimatedCostMicroUsd: integer("estimated_cost_micro_usd").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("ocp_inference_usage_daily_uidx").on(table.orgId, table.businessId, table.day),
  ],
);
