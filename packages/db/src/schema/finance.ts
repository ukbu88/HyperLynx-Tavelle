import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { clients } from "./crm.js";
import { projects } from "./projects.js";
import { user } from "./auth.js";
import { customerFiles } from "./portal.js";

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

/**
 * An invoice a customer can see and pay. The invoice itself is made in the
 * business's accounting tool; this is the copy the customer is shown, with the
 * PDF attached. status: due | paid | void. Amounts are whole cents, AUD,
 * including any GST. Dates are calendar days (YYYY-MM-DD).
 * claimed_paid_at is the customer saying they have paid; only the business
 * marking it paid settles it, which can also record the money in the ledger.
 */
export const customerInvoices = sqliteTable(
  "customer_invoices",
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
    number: text("number").notNull(),
    title: text("title").notNull().default(""),
    amountCents: integer("amount_cents").notNull(),
    gstCents: integer("gst_cents").notNull().default(0),
    issuedOn: text("issued_on").notNull(),
    dueOn: text("due_on").notNull(),
    status: text("status").notNull().default("due"),
    paidOn: text("paid_on"),
    claimedPaidAt: integer("claimed_paid_at", { mode: "timestamp_ms" }),
    claimedByName: text("claimed_by_name"),
    fileId: text("file_id").references(() => customerFiles.id, { onDelete: "set null" }),
    /** The ledger entry made when this was marked paid, so un-marking can take it back. */
    entryId: text("entry_id").references(() => financeEntries.id, { onDelete: "set null" }),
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
    index("customer_invoices_client_idx").on(table.businessId, table.clientId, table.dueOn),
    index("customer_invoices_status_idx").on(table.businessId, table.status),
  ],
);
