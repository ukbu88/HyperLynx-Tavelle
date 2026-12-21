import { and, asc, desc, eq, isNull } from "drizzle-orm";
import {
  businessModuleConfig,
  businesses,
  clientNotes,
  clients,
  contacts,
  portalAccess,
  type TavelleDb,
} from "@tavelle/db";
import {
  previewTypeOf,
  type PortalAccessStatus,
  type PortalHome,
} from "@tavelle/contracts";
import type { BusinessTenantContext } from "../../env.js";
import { sha256Hex } from "../../lib/hash.js";
import { newId, newToken } from "../../lib/ids.js";
import {
  customerCanSeeFile,
  getPortalSettings,
  listSteps,
} from "./onboarding.js";
import { meetingsForCustomer } from "../calendar/service.js";
import { buildBilling } from "./billing.js";
import { projectHappenings } from "./notify.js";
import { listMessages, serializeMessageForCustomer } from "./messages.js";
import {
  listSignoffs,
  replacedIds,
  serializeSignoffForCustomer,
  todayUtc,
} from "./signoffs.js";
import { listProjectsForCustomer, handoverFiles, serializeProjectForCustomer } from "../projects/service.js";

export {
  generateReadablePassword,
  provisionPortalAccount,
  resetPortalAccountPassword,
} from "./provisioning.js";

const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

type AccessRow = typeof portalAccess.$inferSelect;

export function serializeAccess(row: AccessRow) {
  return {
    id: row.id,
    clientId: row.clientId,
    contactId: row.contactId,
    name: row.name,
    email: row.email,
    status: row.status as PortalAccessStatus,
    hasAccount: row.userId !== null,
    inviteExpiresAt: row.inviteExpiresAt?.toISOString() ?? null,
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function customerInTenant(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
) {
  return db
    .select()
    .from(clients)
    .where(
      and(
        eq(clients.id, clientId),
        eq(clients.orgId, tenant.orgId),
        eq(clients.businessId, tenant.businessId),
        isNull(clients.deletedAt),
      ),
    )
    .get();
}

/** Access rows are always resolved inside the staff member's active business. */
async function accessInTenant(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  accessId: string,
) {
  return db
    .select()
    .from(portalAccess)
    .where(
      and(
        eq(portalAccess.id, accessId),
        eq(portalAccess.orgId, tenant.orgId),
        eq(portalAccess.businessId, tenant.businessId),
      ),
    )
    .get();
}

async function freshInvite() {
  const rawToken = newToken(32);
  return {
    rawToken,
    inviteTokenHash: await sha256Hex(rawToken),
    inviteExpiresAt: new Date(Date.now() + INVITE_TTL_MS),
  };
}

export async function listAccessForCustomer(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
) {
  if (!(await customerInTenant(db, tenant, clientId))) return null;
  return db
    .select()
    .from(portalAccess)
    .where(
      and(
        eq(portalAccess.orgId, tenant.orgId),
        eq(portalAccess.businessId, tenant.businessId),
        eq(portalAccess.clientId, clientId),
      ),
    )
    .orderBy(asc(portalAccess.createdAt))
    .all();
}

export async function inviteContact(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
  contactId: string,
) {
  if (!(await customerInTenant(db, tenant, clientId))) {
    return { error: "not_found" as const };
  }
  const contact = await db
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.clientId, clientId),
        eq(contacts.orgId, tenant.orgId),
        eq(contacts.businessId, tenant.businessId),
      ),
    )
    .get();
  if (!contact) return { error: "not_found" as const };
  if (!contact.email) return { error: "contact_needs_email" as const };

  const email = contact.email.trim().toLowerCase();
  const existing = await db
    .select()
    .from(portalAccess)
    .where(and(eq(portalAccess.clientId, clientId), eq(portalAccess.email, email)))
    .get();
  if (existing && existing.status !== "invited") {
    return { error: "already_has_access" as const };
  }

  const invite = await freshInvite();
  const now = new Date();
  if (existing) {
    const patch = {
      inviteTokenHash: invite.inviteTokenHash,
      inviteExpiresAt: invite.inviteExpiresAt,
      contactId: contact.id,
      name: contact.name,
      updatedAt: now,
    };
    await db.update(portalAccess).set(patch).where(eq(portalAccess.id, existing.id));
    return { access: { ...existing, ...patch }, rawToken: invite.rawToken };
  }

  const row: AccessRow = {
    id: newId(),
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    clientId,
    contactId: contact.id,
    email,
    name: contact.name,
    userId: null,
    status: "invited",
    inviteTokenHash: invite.inviteTokenHash,
    inviteExpiresAt: invite.inviteExpiresAt,
    invitedByUserId: tenant.actorUserId,
    acceptedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(portalAccess).values(row);
  return { access: row, rawToken: invite.rawToken };
}

export async function resendInvite(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  accessId: string,
) {
  const row = await accessInTenant(db, tenant, accessId);
  if (!row) return { error: "not_found" as const };
  if (row.status !== "invited") return { error: "already_has_access" as const };
  const invite = await freshInvite();
  const patch = {
    inviteTokenHash: invite.inviteTokenHash,
    inviteExpiresAt: invite.inviteExpiresAt,
    updatedAt: new Date(),
  };
  await db.update(portalAccess).set(patch).where(eq(portalAccess.id, row.id));
  return { access: { ...row, ...patch }, rawToken: invite.rawToken };
}

/**
 * Suspend pauses an accepted account; restore re-opens it. A pending invite has
 * no account to pause — remove it instead.
 */
export function statusChangeBlocker(
  current: string,
  next: "active" | "suspended",
): "not_accepted_yet" | "no_change" | null {
  if (current === "invited") return "not_accepted_yet";
  if (current === next) return "no_change";
  return null;
}

export async function setAccessStatus(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  accessId: string,
  status: "active" | "suspended",
) {
  const row = await accessInTenant(db, tenant, accessId);
  if (!row) return { error: "not_found" as const };
  const blocker = statusChangeBlocker(row.status, status);
  if (blocker === "not_accepted_yet") return { error: blocker };
  if (blocker === null) {
    await db
      .update(portalAccess)
      .set({ status, updatedAt: new Date() })
      .where(eq(portalAccess.id, row.id));
  }
  return { access: { ...row, status } };
}

export async function removeAccess(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  accessId: string,
) {
  const row = await accessInTenant(db, tenant, accessId);
  if (!row) return null;
  await db.delete(portalAccess).where(eq(portalAccess.id, row.id));
  return row;
}

export async function moduleEnabled(db: TavelleDb, businessId: string, moduleKey: string) {
  const row = await db
    .select({ enabled: businessModuleConfig.enabled })
    .from(businessModuleConfig)
    .where(
      and(
        eq(businessModuleConfig.businessId, businessId),
        eq(businessModuleConfig.moduleKey, moduleKey),
      ),
    )
    .get();
  return row?.enabled === true;
}

/**
 * The one place that decides what a customer can see. Used by the portal itself
 * and by the staff preview, so the preview can never drift from the truth.
 *
 * - Only notes explicitly marked `customer` are included.
 * - Steps hidden from the customer are left out, and so do not count in progress.
 * - A section the business has switched off is null.
 */
export async function buildPortalHome(
  db: TavelleDb,
  scope: { orgId: string; businessId: string; clientId: string },
): Promise<PortalHome | null> {
  const [business, customer] = await Promise.all([
    db.select().from(businesses).where(eq(businesses.id, scope.businessId)).get(),
    db
      .select()
      .from(clients)
      .where(
        and(
          eq(clients.id, scope.clientId),
          eq(clients.orgId, scope.orgId),
          eq(clients.businessId, scope.businessId),
          isNull(clients.deletedAt),
        ),
      )
      .get(),
  ]);
  if (!business || !customer) return null;

  const settings = await getPortalSettings(db, scope.orgId, scope.businessId);
  const show = settings.sections;

  // Projects need both the portal section and the Projects feature itself.
  const projectsOn = show.projects && (await moduleEnabled(db, scope.businessId, "projects"));

  // Billing needs both the portal section and the Finances feature itself.
  const billingOn = show.billing && (await moduleEnabled(db, scope.businessId, "financials"));

  // Meetings need the Calendar feature; only ones the business chose to show come back.
  const calendarOn = await moduleEnabled(db, scope.businessId, "calendar");

  const [people, updates, checklist, conversation, signoffs, projectRows, billing, happenings, meetings] = await Promise.all([
    show.people
      ? db
          .select()
          .from(contacts)
          .where(
            and(eq(contacts.clientId, scope.clientId), eq(contacts.businessId, scope.businessId)),
          )
          .orderBy(desc(contacts.isPrimary), asc(contacts.name))
          .all()
      : null,
    show.updates
      ? db
          .select()
          .from(clientNotes)
          .where(
            and(
              eq(clientNotes.clientId, scope.clientId),
              eq(clientNotes.businessId, scope.businessId),
              eq(clientNotes.visibility, "customer"),
            ),
          )
          .orderBy(desc(clientNotes.createdAt))
          .all()
      : null,
    show.onboarding || show.documents ? listSteps(db, scope) : null,
    show.requests ? listMessages(db, scope) : null,
    show.approvals ? listSignoffs(db, scope, { forCustomer: true }) : null,
    projectsOn ? listProjectsForCustomer(db, scope) : null,
    billingOn ? buildBilling(db, scope, settings.payment) : null,
    projectsOn ? projectHappenings(db, scope) : [],
    calendarOn ? meetingsForCustomer(db, scope, todayUtc()) : [],
  ]);
  const replaced = replacedIds(signoffs?.rows ?? []);
  const passedOn = projectRows ? await handoverFiles(db, projectRows) : [];

  const visibleSteps = (checklist?.steps ?? []).filter((s) => s.customerVisible);
  // Customers see files they supplied, and staff files that were shared with them.
  const customerFiles = (checklist?.files ?? []).filter(customerCanSeeFile);
  const fileView = (f: (typeof customerFiles)[number]) => ({
    id: f.id,
    name: f.name,
    size: f.size,
    createdAt: f.createdAt.toISOString(),
  });

  return {
    business: { name: business.name },
    customer: { name: customer.name },
    welcome: settings.welcome,
    onboarding:
      show.onboarding && checklist
        ? {
            done: visibleSteps.filter((s) => s.status === "done").length,
            total: visibleSteps.length,
            steps: visibleSteps.map((s) => ({
              id: s.id,
              title: s.title,
              description: s.description,
              assignee: s.assignee as "business" | "customer",
              kind: s.kind as "check" | "upload" | "answer",
              status: s.status as "open" | "done",
              answer: s.answer,
              files: customerFiles.filter((f) => f.stepId === s.id).map(fileView),
            })),
          }
        : null,
    projects: projectRows
      ? projectRows.map((p) => serializeProjectForCustomer(p, passedOn))
      : null,
    approvals: signoffs
      ? signoffs.rows.map((r) => serializeSignoffForCustomer(r, signoffs.files, todayUtc(), replaced))
      : null,
    updates: updates
      ? updates.map((u) => ({ id: u.id, body: u.body, createdAt: u.createdAt.toISOString() }))
      : null,
    messages: conversation
      ? conversation.rows.map((m) => serializeMessageForCustomer(m, conversation.files))
      : null,
    billing,
    meetings,
    happenings,
    documents: show.documents
      ? [...customerFiles]
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((f) => {
            // Only name a project they can see; a hidden project's files just sit loose.
            const project = f.projectId ? projectRows?.find((p) => p.id === f.projectId) : undefined;
            return {
              ...fileView(f),
              from: f.uploadedByKind === "customer" ? ("customer" as const) : ("business" as const),
              projectId: project?.id ?? null,
              projectName: project?.name ?? null,
              preview: previewTypeOf(f.name) !== null,
            };
          })
      : null,
    contacts: people
      ? people.map((p) => ({
          name: p.name,
          email: p.email,
          phone: p.phone,
          isPrimary: p.isPrimary,
        }))
      : null,
  };
}

export async function previewForCustomer(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
) {
  return buildPortalHome(db, {
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    clientId,
  });
}

/* ——— Customer side ——— */

export async function acceptPortalInvite(
  db: TavelleDb,
  opts: { token: string; userId: string; userEmail: string },
) {
  const tokenHash = await sha256Hex(opts.token);
  const row = await db
    .select()
    .from(portalAccess)
    .where(
      and(eq(portalAccess.inviteTokenHash, tokenHash), eq(portalAccess.status, "invited")),
    )
    .get();
  if (!row) return { ok: false as const, error: "invalid_invite" };
  if (!row.inviteExpiresAt || row.inviteExpiresAt.getTime() < Date.now()) {
    return { ok: false as const, error: "expired_invite" };
  }
  if (row.email !== opts.userEmail.trim().toLowerCase()) {
    return { ok: false as const, error: "email_mismatch" };
  }
  const now = new Date();
  await db
    .update(portalAccess)
    .set({
      userId: opts.userId,
      status: "active",
      inviteTokenHash: null,
      inviteExpiresAt: null,
      acceptedAt: now,
      updatedAt: now,
    })
    .where(eq(portalAccess.id, row.id));
  return { ok: true as const, accessId: row.id };
}

/**
 * Accounts a signed-in person can open: access must be active, the business
 * active, the Client portal feature on, and the customer not deleted.
 */
export async function listAccountsForUser(db: TavelleDb, userId: string) {
  return db
    .select({
      accessId: portalAccess.id,
      orgId: portalAccess.orgId,
      businessId: portalAccess.businessId,
      clientId: portalAccess.clientId,
      businessName: businesses.name,
      customerName: clients.name,
      personName: portalAccess.name,
    })
    .from(portalAccess)
    .innerJoin(businesses, eq(businesses.id, portalAccess.businessId))
    .innerJoin(clients, eq(clients.id, portalAccess.clientId))
    .innerJoin(
      businessModuleConfig,
      and(
        eq(businessModuleConfig.businessId, portalAccess.businessId),
        eq(businessModuleConfig.moduleKey, "portal"),
        eq(businessModuleConfig.enabled, true),
      ),
    )
    .where(
      and(
        eq(portalAccess.userId, userId),
        eq(portalAccess.status, "active"),
        eq(businesses.status, "active"),
        isNull(clients.deletedAt),
      ),
    )
    .orderBy(asc(businesses.name), asc(clients.name))
    .all();
}
