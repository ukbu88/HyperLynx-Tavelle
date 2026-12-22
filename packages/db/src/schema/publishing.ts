import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { user } from "./auth.js";
import { clients } from "./crm.js";

/**
 * Operational repair records captured from physical benches, mobile web,
 * voice agents, smart glasses, or external APIs. Always kept separate from
 * generated marketing/website content.
 */
export const repairRecords = sqliteTable(
  "repair_records",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    technicianUserId: text("technician_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    technicianName: text("technician_name").notNull(),
    captureSource: text("capture_source").notNull().default("web_mobile"),
    captureStatus: text("capture_status").notNull().default("completed"),
    sourceSystem: text("source_system").notNull().default("tavelle"),
    sourceReference: text("source_reference"),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    deviceCategory: text("device_category").notNull(),
    manufacturer: text("manufacturer").notNull(),
    model: text("model").notNull(),
    reportedFault: text("reported_fault").notNull(),
    initialCondition: text("initial_condition").notNull().default(""),
    diagnosedFault: text("diagnosed_fault").notNull().default(""),
    diagnosisAndRepair: text("diagnosis_and_repair").notNull(),
    componentsInvolved: text("components_involved").notNull().default("[]"),
    testingValidation: text("testing_validation").notNull().default(""),
    repairOutcome: text("repair_outcome").notNull(),
    technicianNotes: text("technician_notes").notNull().default(""),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    submittedAt: integer("submitted_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("repair_records_biz_submitted_idx").on(
      table.orgId,
      table.businessId,
      table.submittedAt,
    ),
    index("repair_records_biz_status_idx").on(
      table.orgId,
      table.businessId,
      table.captureStatus,
      table.updatedAt,
    ),
  ],
);

/**
 * Private original repair photos stored in R2. Never exposed publicly by default.
 */
export const repairMedia = sqliteTable(
  "repair_media",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    repairRecordId: text("repair_record_id")
      .notNull()
      .references(() => repairRecords.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("before"),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    r2Key: text("r2_key").notNull(),
    sha256: text("sha256"),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("repair_media_record_idx").on(
      table.orgId,
      table.businessId,
      table.repairRecordId,
    ),
  ],
);

/**
 * Generated, editable, approvable website content items derived from a repair
 * record. Editing or regenerating never mutates `repair_records`.
 */
export const contentItems = sqliteTable(
  "content_items",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    repairRecordId: text("repair_record_id")
      .notNull()
      .references(() => repairRecords.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("draft"),
    contentType: text("content_type").notNull().default("repair_case"),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    faultDescription: text("fault_description").notNull(),
    diagnosisSummary: text("diagnosis_summary").notNull().default(""),
    workSummary: text("work_summary").notNull(),
    outcomeSummary: text("outcome_summary").notNull(),
    deviceCategory: text("device_category").notNull(),
    serviceCategories: text("service_categories").notNull().default("[]"),
    seoTitle: text("seo_title").notNull().default(""),
    seoDescription: text("seo_description").notNull().default(""),
    searchKeywords: text("search_keywords").notNull().default("[]"),
    selectedMedia: text("selected_media").notNull().default("[]"),
    privacyFlags: text("privacy_flags").notNull().default("[]"),
    privacyReviewed: integer("privacy_reviewed", { mode: "boolean" })
      .notNull()
      .default(false),
    generatedByModel: text("generated_by_model"),
    generatedAt: integer("generated_at", { mode: "timestamp_ms" }),
    approvedByUserId: text("approved_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
    scheduledFor: integer("scheduled_for", { mode: "timestamp_ms" }),
    scheduledConnectionId: text("scheduled_connection_id").references(
      () => websiteConnections.id,
      { onDelete: "set null" },
    ),
    rejectionReason: text("rejection_reason"),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("content_items_biz_status_idx").on(
      table.orgId,
      table.businessId,
      table.status,
      table.updatedAt,
    ),
    index("content_items_repair_idx").on(table.repairRecordId),
    index("content_items_scheduled_idx").on(table.status, table.scheduledFor),
  ],
);

/**
 * Individually scoped, revocable server-to-server publishing destinations.
 */
export const websiteConnections = sqliteTable(
  "website_connections",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    endpointUrl: text("endpoint_url").notNull(),
    protocolVersion: text("protocol_version").notNull().default("2026-01"),
    credentialPrefix: text("credential_prefix").notNull(),
    credentialHash: text("credential_hash").notNull(),
    credentialCiphertext: text("credential_ciphertext").notNull(),
    status: text("status").notNull().default("active"),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    lastSuccessAt: integer("last_success_at", { mode: "timestamp_ms" }),
    lastError: text("last_error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("website_connections_biz_status_idx").on(
      table.orgId,
      table.businessId,
      table.status,
    ),
    uniqueIndex("website_connections_cred_hash_uidx").on(table.credentialHash),
  ],
);

/**
 * Auditable publication ledger tracking every publish, update, and unpublish
 * request sent to a website connector.
 */
export const publications = sqliteTable(
  "publications",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    contentItemId: text("content_item_id")
      .notNull()
      .references(() => contentItems.id, { onDelete: "cascade" }),
    websiteConnectionId: text("website_connection_id")
      .notNull()
      .references(() => websiteConnections.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    status: text("status").notNull().default("pending"),
    idempotencyKey: text("idempotency_key").notNull(),
    externalId: text("external_id"),
    liveUrl: text("live_url"),
    attemptCount: integer("attempt_count").notNull().default(0),
    lastAttemptAt: integer("last_attempt_at", { mode: "timestamp_ms" }),
    lastHttpStatus: integer("last_http_status"),
    lastError: text("last_error"),
    payloadHash: text("payload_hash"),
    publishedByUserId: text("published_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    unpublishedAt: integer("unpublished_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("publications_biz_content_idx").on(
      table.orgId,
      table.businessId,
      table.contentItemId,
    ),
    index("publications_connection_idx").on(table.websiteConnectionId),
    uniqueIndex("publications_idempotency_uidx").on(table.idempotencyKey),
  ],
);
