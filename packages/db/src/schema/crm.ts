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

/**
 * CRM clients (domain op surface: customers.*).
 * Soft-delete via deleted_at; always query with org_id + business_id from TenantContext.
 */
export const clients = sqliteTable(
  "clients",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: text("status").notNull().default("active"),
    /** Relationship details. All optional: nothing here is needed to start a relationship. */
    legalName: text("legal_name"),
    customerType: text("customer_type").notNull().default("company"),
    abn: text("abn"),
    industry: text("industry"),
    website: text("website"),
    source: text("source"),
    ownerUserId: text("owner_user_id").references(() => user.id, { onDelete: "set null" }),
    billingAddress: text("billing_address"),
    businessAddress: text("business_address"),
    /** Lead priority label (e.g. Major cold lead, High, A, B, Warm, Partner). */
    priority: text("priority"),
    /** Verification note for website presence (e.g. No standalone site found). */
    websiteStatus: text("website_status"),
    /** JSON array of Instagram URLs / handles. */
    instagram: text("instagram").notNull().default("[]"),
    /** JSON array of LinkedIn URLs. */
    linkedin: text("linkedin").notNull().default("[]"),
    /** JSON array of extra public links (ABR, directories, extra sites). */
    otherLinks: text("other_links").notNull().default("[]"),
    /** Stable import key for idempotent bulk ingestion. */
    externalId: text("external_id"),
    /** JSON array of short strings. */
    tags: text("tags").notNull().default("[]"),
    /** When a lead said yes and onboarding began. Null for a lead, and for customers from before this existed. */
    lockedInAt: integer("locked_in_at", { mode: "timestamp_ms" }),
    /** The deposit due at lock-in, in whole cents, and when its invoice was dealt with. */
    depositCents: integer("deposit_cents"),
    depositHandledAt: integer("deposit_handled_at", { mode: "timestamp_ms" }),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("clients_org_idx").on(table.orgId),
    index("clients_org_business_idx").on(table.orgId, table.businessId),
    uniqueIndex("clients_external_id_uidx")
      .on(table.orgId, table.businessId, table.externalId)
      .where(sql`${table.externalId} IS NOT NULL`),
  ],
);

export const contacts = sqliteTable(
  "contacts",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    /** Their role at the customer, e.g. "Owner" or "Office manager". */
    role: text("role"),
    isPrimary: integer("is_primary", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("contacts_org_idx").on(table.orgId),
    index("contacts_org_business_idx").on(table.orgId, table.businessId),
    index("contacts_org_client_idx").on(table.orgId, table.clientId),
    // At most one primary contact per customer (SQLite partial unique index).
    uniqueIndex("contacts_one_primary_uidx")
      .on(table.orgId, table.clientId)
      .where(sql`${table.isPrimary} = 1`),
  ],
);

/** Notes attached to a CRM client (distinct from workspace_notes tenancy proof). */
export const clientNotes = sqliteTable(
  "client_notes",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    /** internal (staff only, the default) | customer (shown in their portal). */
    visibility: text("visibility").notNull().default("internal"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("client_notes_org_idx").on(table.orgId),
    index("client_notes_org_business_idx").on(table.orgId, table.businessId),
    index("client_notes_org_client_idx").on(table.orgId, table.clientId),
  ],
);

/** Append-only activity / audit trail for domain actions. */
export const activityEvents = sqliteTable(
  "activity_events",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id").references(() => businesses.id, {
      onDelete: "set null",
    }),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    metadata: text("metadata"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("activity_events_org_created_idx").on(table.orgId, table.createdAt),
    index("activity_events_org_business_created_idx").on(
      table.orgId,
      table.businessId,
      table.createdAt,
    ),
  ],
);
