import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { clients } from "./crm.js";
import { projects } from "./projects.js";
import { calendarEvents } from "./calendar.js";
import { user } from "./auth.js";

/**
 * A page of writing: meeting notes, a project brief, how the business does
 * something, an idea. Internal: customers never see pages.
 * kind: note | meeting | brief | sop | idea. content is the editor's document
 * as JSON; text is its plain words, kept for search and previews. A page can
 * sit under another page, and on a customer, a project or a meeting.
 */
export const pages = sqliteTable(
  "pages",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    kind: text("kind").notNull().default("note"),
    content: text("content").notNull().default('{"type":"doc","content":[]}'),
    text: text("text").notNull().default(""),
    parentId: text("parent_id").references((): AnySQLiteColumn => pages.id, { onDelete: "set null" }),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    eventId: text("event_id").references(() => calendarEvents.id, { onDelete: "set null" }),
    createdByUserId: text("created_by_user_id").references(() => user.id, { onDelete: "set null" }),
    updatedByUserId: text("updated_by_user_id").references(() => user.id, { onDelete: "set null" }),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("pages_business_idx").on(table.orgId, table.businessId, table.updatedAt),
    index("pages_client_idx").on(table.businessId, table.clientId),
    index("pages_project_idx").on(table.businessId, table.projectId),
    index("pages_event_idx").on(table.businessId, table.eventId),
    index("pages_parent_idx").on(table.businessId, table.parentId),
  ],
);

/**
 * What a page mentions: customers, projects and tasks named with @. Rebuilt
 * each time the page is saved, so a record can list the pages that talk about it.
 */
export const pageLinks = sqliteTable(
  "page_links",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    pageId: text("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    targetId: text("target_id").notNull(),
  },
  (table) => [
    index("page_links_target_idx").on(table.businessId, table.kind, table.targetId),
    index("page_links_page_idx").on(table.pageId),
  ],
);
