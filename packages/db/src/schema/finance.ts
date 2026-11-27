import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { clients } from "./crm.js";
import { projects } from "./projects.js";
import { user } from "./auth.js";

/**
 * Something that comes in or goes out on a schedule: a retainer, a hosting bill.
 * It never posts by itself; recording it creates a finance entry and moves
 * next_due on. direction: in | out. frequency: weekly | fortnightly | monthly |
 * quarterly | yearly. Money is whole cents, AUD, including any GST.
 */
export const financeRecurring = sqliteTable(
  "finance_recurring",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    direction: text("direction").notNull(),
    amountCents: integer("amount_cents").notNull(),
    gstIncluded: integer("gst_included", { mode: "boolean" }).notNull().default(true),
    category: text("category").notNull(),
    frequency: text("frequency").notNull(),
    nextDue: text("next_due").notNull(),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [index("finance_recurring_business_idx").on(table.orgId, table.businessId, table.nextDue)],
);

/**
 * Money that actually came in or went out. entry_date is a calendar day
 * (YYYY-MM-DD). amount_cents is the full amount; gst_cents is the GST inside it
 * (0 when there is none).
 */
export const financeEntries = sqliteTable(
  "finance_entries",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    entryDate: text("entry_date").notNull(),
    direction: text("direction").notNull(),
    amountCents: integer("amount_cents").notNull(),
    gstCents: integer("gst_cents").notNull().default(0),
    category: text("category").notNull(),
    description: text("description").notNull().default(""),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    recurringId: text("recurring_id").references(() => financeRecurring.id, {
      onDelete: "set null",
    }),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("finance_entries_business_idx").on(table.orgId, table.businessId, table.entryDate),
    index("finance_entries_client_idx").on(table.businessId, table.clientId),
  ],
);
