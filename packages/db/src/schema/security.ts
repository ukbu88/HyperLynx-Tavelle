import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Fixed-window rate limit counters stored in D1 for cross-isolate enforcement. */
export const rateLimits = sqliteTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [index("rate_limits_expires_idx").on(table.expiresAt)],
);
