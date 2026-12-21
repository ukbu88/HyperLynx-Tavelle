import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organisations } from "./orgs.js";
import { businesses } from "./businesses.js";
import { user } from "./auth.js";

/**
 * Tavelle Intelligence conversational sessions scoped to org, business, and staff user.
 */
export const intelligenceSessions = sqliteTable(
  "intelligence_sessions",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id").references(() => businesses.id, {
      onDelete: "set null",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("intelligence_sessions_user_biz_idx").on(
      table.orgId,
      table.userId,
      table.businessId,
      table.updatedAt,
    ),
  ],
);

export const intelligenceMessages = sqliteTable(
  "intelligence_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => intelligenceSessions.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // "user" | "assistant"
    content: text("content").notNull(),
    uiContextJson: text("ui_context_json"),
    citationsJson: text("citations_json"),
    uiActionsJson: text("ui_actions_json"),
    usedToolsJson: text("used_tools_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("intelligence_messages_session_idx").on(table.sessionId, table.createdAt),
  ],
);
