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
import { clients, contacts } from "./crm.js";
import { user } from "./auth.js";

/**
 * Customer accounts: a person's access to one customer's portal in one business.
 * Staff own the whole lifecycle (invite, suspend, restore, remove); the person
 * only ever sees what the business has explicitly shared.
 * status: invited (no user yet) | active | suspended
 */
export const portalAccess = sqliteTable(
  "portal_access",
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
    contactId: text("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),
    email: text("email").notNull(),
    name: text("name").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("invited"),
    /** SHA-256 of the single-use invite token; cleared on acceptance. */
    inviteTokenHash: text("invite_token_hash"),
    inviteExpiresAt: integer("invite_expires_at", { mode: "timestamp_ms" }),
    invitedByUserId: text("invited_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("portal_access_org_business_idx").on(table.orgId, table.businessId),
    index("portal_access_user_idx").on(table.userId),
    index("portal_access_token_idx").on(table.inviteTokenHash),
    uniqueIndex("portal_access_client_email_uidx").on(table.clientId, table.email),
  ],
);
