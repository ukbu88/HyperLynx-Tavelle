import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { clients } from "./crm.js";

/**
 * A piece of work being delivered to a customer.
 * status: active | on_hold | done. due_date is a calendar day (YYYY-MM-DD).
 * `stages` is the ordered list of stages as JSON ([{ id, name }]); the stage
 * in progress is current_stage_id, and every stage before it is finished.
 */
export const projects = sqliteTable(
  "projects",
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
    summary: text("summary"),
    status: text("status").notNull().default("active"),
    customerVisible: integer("customer_visible", { mode: "boolean" }).notNull().default(true),
    dueDate: text("due_date"),
    stages: text("stages").notNull().default("[]"),
    currentStageId: text("current_stage_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("projects_business_idx").on(table.orgId, table.businessId, table.status),
    index("projects_client_idx").on(table.businessId, table.clientId),
  ],
);
