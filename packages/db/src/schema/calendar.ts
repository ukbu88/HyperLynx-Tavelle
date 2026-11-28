import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { clients } from "./crm.js";
import { projects } from "./projects.js";
import { user } from "./auth.js";

/**
 * Something booked in the business's calendar: a meeting, a call, a reminder.
 * day is a calendar day (YYYY-MM-DD); start_time and end_time are local clock
 * times (HH:MM), both null for something that lasts all day. It can be with a
 * customer, and the customer sees it in their portal only when customer_visible.
 */
export const calendarEvents = sqliteTable(
  "calendar_events",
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
    day: text("day").notNull(),
    startTime: text("start_time"),
    endTime: text("end_time"),
    /** Where it is: an address, or a video call link. */
    place: text("place"),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    customerVisible: integer("customer_visible", { mode: "boolean" }).notNull().default(false),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("calendar_events_business_idx").on(table.orgId, table.businessId, table.day),
    index("calendar_events_client_idx").on(table.businessId, table.clientId, table.day),
  ],
);
