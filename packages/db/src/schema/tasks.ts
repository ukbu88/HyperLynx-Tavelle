import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { clients } from "./crm.js";
import { projects } from "./projects.js";
import { user } from "./auth.js";

/**
 * Something someone in the business has to do. It can stand on its own, or be
 * about a customer or one of their projects. due_date is a calendar day
 * (YYYY-MM-DD). A task is done when done_at is set. Tasks are internal: the
 * customer never sees them.
 */
export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    notes: text("notes").notNull().default(""),
    dueDate: text("due_date"),
    assigneeUserId: text("assignee_user_id").references(() => user.id, { onDelete: "set null" }),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** The customer message it came from, when it was made from one. */
    messageId: text("message_id"),
    /** The page whose checklist it came from, when it was made from one. */
    pageId: text("page_id"),
    doneAt: integer("done_at", { mode: "timestamp_ms" }),
    doneByUserId: text("done_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("tasks_business_idx").on(table.orgId, table.businessId, table.doneAt, table.dueDate),
    index("tasks_client_idx").on(table.businessId, table.clientId),
    index("tasks_assignee_idx").on(table.businessId, table.assigneeUserId),
  ],
);
