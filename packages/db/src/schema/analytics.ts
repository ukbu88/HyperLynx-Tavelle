import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";

/**
 * Lightweight, privacy-safe website analytics events collected via each
 * business's separate write-only `analytics_key`. No IP addresses or cookies.
 */
export const websiteEvents = sqliteTable(
  "website_events",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** pageview | call_click | whatsapp_click | booking_click | enquiry_submitted | booking_submitted */
    eventType: text("event_type").notNull(),
    path: text("path").notNull(),
    visitId: text("visit_id"),
    referrerHost: text("referrer_host").notNull().default("direct"),
    /** direct | organic | social | referral */
    sourceChannel: text("source_channel").notNull().default("direct"),
    label: text("label"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("website_events_biz_created_idx").on(
      table.orgId,
      table.businessId,
      table.createdAt,
    ),
    index("website_events_biz_type_created_idx").on(
      table.orgId,
      table.businessId,
      table.eventType,
      table.createdAt,
    ),
  ],
);
