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
import { opportunities } from "./sales.js";
import { projects } from "./projects.js";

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

/**
 * A customer's checklist: onboarding steps and things the business has asked for.
 * assignee: business | customer. kind: check (tick it off) | upload (customer
 * supplies a file) | answer (customer writes a reply, kept in `answer`).
 * customer_visible=false keeps a step internal.
 */
export const customerSteps = sqliteTable(
  "customer_steps",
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
    title: text("title").notNull(),
    description: text("description"),
    assignee: text("assignee").notNull().default("business"),
    kind: text("kind").notNull().default("check"),
    customerVisible: integer("customer_visible", { mode: "boolean" })
      .notNull()
      .default(true),
    status: text("status").notNull().default("open"),
    position: integer("position").notNull().default(0),
    doneAt: integer("done_at", { mode: "timestamp_ms" }),
    doneByKind: text("done_by_kind"),
    /** What the customer wrote, for a step that asks a question. */
    answer: text("answer"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("customer_steps_client_idx").on(table.businessId, table.clientId, table.position),
  ],
);

/** Files stored in R2 for a customer. Bytes live in R2 under r2_key; this row is the index. */
export const customerFiles = sqliteTable(
  "customer_files",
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
    stepId: text("step_id").references(() => customerSteps.id, { onDelete: "set null" }),
    /** The project it belongs to, if any. The file stays on the customer if the project goes. */
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    r2Key: text("r2_key").notNull(),
    uploadedByKind: text("uploaded_by_kind").notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** Staff files are private until shared. A customer always sees what they uploaded. */
    sharedWithCustomer: integer("shared_with_customer", { mode: "boolean" })
      .notNull()
      .default(false),
    /** SHA-256 of the stored bytes, so a signature can be tied to an exact file. */
    sha256: text("sha256"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("customer_files_client_idx").on(table.businessId, table.clientId),
    index("customer_files_step_idx").on(table.stepId),
    index("customer_files_project_idx").on(table.businessId, table.projectId),
  ],
);

/** Something a customer asked for from their portal. status: open | answered | closed */
export const customerRequests = sqliteTable(
  "customer_requests",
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
    authorName: text("author_name").notNull(),
    authorUserId: text("author_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    status: text("status").notNull().default("open"),
    reply: text("reply"),
    repliedByUserId: text("replied_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    repliedAt: integer("replied_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("customer_requests_client_idx").on(table.businessId, table.clientId, table.createdAt),
    index("customer_requests_status_idx").on(table.businessId, table.status),
  ],
);

/** A reusable checklist for a business. steps is JSON: TemplateStep[]. */
export const onboardingTemplates = sqliteTable(
  "onboarding_templates",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    steps: text("steps").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [index("onboarding_templates_business_idx").on(table.businessId)],
);

/**
 * Reusable signable agreement templates per business (e.g. Master Services Agreement,
 * Statement of Work, Ongoing Services Agreement). Clauses and summary rows live as JSON
 * so templates can be revised cleanly and stamped with client + issuer details on signing.
 */
export const agreementTemplates = sqliteTable(
  "agreement_templates",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    version: text("version").notNull().default("1.0"),
    name: text("name").notNull(),
    subtitle: text("subtitle").notNull().default(""),
    summaryRows: text("summary_rows").notNull().default("[]"),
    sections: text("sections").notNull().default("[]"),
    footerNote: text("footer_note").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [index("agreement_templates_business_idx").on(table.businessId)],
);

/**
 * Something sent to a customer to approve, to sign, or (a quote) to accept.
 * kind: approval | signature | quote. status: pending | approved | changes_requested | withdrawn.
 * A signature or an accepted quote records who agreed, when, from where, and
 * the hash of the file they were shown.
 */
export const customerSignoffs = sqliteTable(
  "customer_signoffs",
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
    kind: text("kind").notNull().default("approval"),
    title: text("title").notNull(),
    body: text("body"),
    linkUrl: text("link_url"),
    fileId: text("file_id").references(() => customerFiles.id, { onDelete: "set null" }),
    status: text("status").notNull().default("pending"),
    requestedByUserId: text("requested_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    responseNote: text("response_note"),
    respondedByName: text("responded_by_name"),
    respondedByUserId: text("responded_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    respondedAt: integer("responded_at", { mode: "timestamp_ms" }),
    signedName: text("signed_name"),
    signedIp: text("signed_ip"),
    signedUserAgent: text("signed_user_agent"),
    signedFileSha256: text("signed_file_sha256"),
    /** Quotes only. JSON: [{ description, amountCents }]. The total is worked out from these. */
    quoteItems: text("quote_items"),
    /** Whether the line amounts already include GST. If not, it is added on top. */
    gstIncluded: integer("gst_included", { mode: "boolean" }).notNull().default(true),
    /** The last day the quote can be accepted (YYYY-MM-DD), if it runs out. */
    validUntil: text("valid_until"),
    /** The opportunity this quote is for; accepting the quote wins it. */
    opportunityId: text("opportunity_id").references(() => opportunities.id, {
      onDelete: "set null",
    }),
    /** Start a project for the work when the quote is accepted. */
    startProject: integer("start_project", { mode: "boolean" }).notNull().default(false),
    /** The project that acceptance started. */
    projectId: text("project_id"),
    /** A new version of something sent before: which one it replaces, and its number. */
    previousId: text("previous_id"),
    version: integer("version").notNull().default(1),
    /** Unguessable share token for viewing/accepting a quote or signing an agreement without portal login. */
    publicToken: text("public_token"),
    /** Structured agreement reference (e.g. DS-MSA-001-7F3A) when sent from an agreement template. */
    agreementRef: text("agreement_ref"),
    /** Structured agreement JSON snapshot (template clauses + issuer/client details + signatures). */
    agreementData: text("agreement_data"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("customer_signoffs_client_idx").on(table.businessId, table.clientId, table.createdAt),
    index("customer_signoffs_status_idx").on(table.businessId, table.status),
    uniqueIndex("customer_signoffs_public_token_uidx").on(table.publicToken),
  ],
);

/**
 * The running conversation between a business and one customer.
 * author_kind: customer | staff. A message may carry one file, say what it is
 * about (a project or something sent to approve), and be a change request
 * (request_status: open | in_progress | done; null when it is just a message).
 * linked_* records what staff turned the message into, so the work keeps a
 * way back to the words that started it.
 */
export const customerMessages = sqliteTable(
  "customer_messages",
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
    authorKind: text("author_kind").notNull(),
    authorUserId: text("author_user_id").references(() => user.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    body: text("body").notNull().default(""),
    fileId: text("file_id").references(() => customerFiles.id, { onDelete: "set null" }),
    aboutKind: text("about_kind"),
    aboutId: text("about_id"),
    aboutLabel: text("about_label"),
    requestStatus: text("request_status"),
    linkedKind: text("linked_kind"),
    linkedId: text("linked_id"),
    /** When the other side first viewed this message (cancels the 30-min unseen SMS/email nudge). */
    seenAt: integer("seen_at", { mode: "timestamp_ms" }),
    /** When the 30-min unseen SMS/email nudge was dispatched (prevents duplicate alerts). */
    nudgedAt: integer("nudged_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("customer_messages_client_idx").on(table.businessId, table.clientId, table.createdAt),
    index("customer_messages_request_idx").on(table.businessId, table.requestStatus),
    index("customer_messages_unseen_idx").on(table.seenAt, table.nudgedAt, table.createdAt),
  ],
);

/**
 * Something a customer has been told about: sent for approval, a new message,
 * an invoice. One row per event, whatever channels carried it. A phone asks
 * for the latest one when a push arrives, so no content travels with the push.
 * view is where in the portal it leads: home | messages | billing.
 */
export const customerNotifications = sqliteTable(
  "customer_notifications",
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
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    view: text("view").notNull().default("home"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("customer_notifications_client_idx").on(table.businessId, table.clientId, table.createdAt),
  ],
);

/**
 * A phone or browser a person has allowed to notify them. Belongs to the
 * person, not to one account, so it covers every account they can open.
 */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull().default(""),
    auth: text("auth").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_uidx").on(table.endpoint),
    index("push_subscriptions_user_idx").on(table.userId),
  ],
);
