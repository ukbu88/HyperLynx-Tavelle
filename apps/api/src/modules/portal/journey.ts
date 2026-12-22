import { and, asc, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { clients, customerSteps, opportunities, projects, type TavelleDb } from "@tavelle/db";
import {
  CustomersCreateInputSchema,
  CustomersUpdateInputSchema,
  agreementPreamble,
  depositFor,
  formatAud,
  journeyStage,
  type CustomerJourney,
  type LeadCreateInput,
  type LockInInput,
  type LockInResult,
} from "@tavelle/contracts";
import type { BusinessTenantContext } from "../../env.js";
import {
  createClientNote,
  createContact,
  createCustomer,
  getCustomerInTenant,
  updateCustomer,
} from "../crm/service.js";
import {
  createProject,
  latestEnding,
  listFinalInvoicesDue,
  setProjectMoney,
} from "../projects/service.js";
import {
  createOpportunity,
  getOpportunity,
  listPipelines,
  updateOpportunity,
} from "../sales/service.js";
import { applyTemplate, type CustomerScope } from "./onboarding.js";
import { inviteContact } from "./service.js";
import { createSignoff } from "./signoffs.js";

/**
 * The two moments in a customer's path that staff drive by hand: taking down
 * a new lead, and locking one in. Each does in one step what would otherwise
 * be several, using the same services those steps use on their own.
 */

/** A lead, their contact, what they're after and a note, straight after a call or website form. */
export async function addLead(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  input: LeadCreateInput,
  opts: { salesOn: boolean },
) {
  if (input.externalId) {
    const existing = await db
      .select()
      .from(clients)
      .where(
        and(
          eq(clients.orgId, tenant.orgId),
          eq(clients.businessId, tenant.businessId),
          eq(clients.externalId, input.externalId),
          isNull(clients.deletedAt),
        ),
      )
      .get();
    if (existing) {
      const existingOpp = await db
        .select({ id: opportunities.id })
        .from(opportunities)
        .where(
          and(
            eq(opportunities.orgId, tenant.orgId),
            eq(opportunities.businessId, tenant.businessId),
            eq(opportunities.clientId, existing.id),
          ),
        )
        .get();
      return {
        customer: existing,
        opportunityId: existingOpp?.id ?? null,
        duplicate: true,
      };
    }
  }

  const leadKindTag =
    input.leadKind === "booking_request"
      ? "booking-request"
      : input.leadKind === "confirmed_booking"
        ? "confirmed-booking"
        : input.leadKind === "enquiry"
          ? "enquiry"
          : null;
  const tagSet = new Set<string>(input.tags ?? []);
  if (leadKindTag) tagSet.add(leadKindTag);
  const tags = tagSet.size > 0 ? [...tagSet].slice(0, 20) : undefined;

  const made = await createCustomer(
    db,
    tenant,
    CustomersCreateInputSchema.parse({
      name: input.name,
      status: "prospect",
      source: input.source,
      externalId: input.externalId ?? undefined,
      tags,
    }),
  );
  if ("error" in made) return { error: made.error };
  const customer = made.customer;

  if (input.contactName || input.phone || input.email) {
    await createContact(db, tenant, {
      clientId: customer.id,
      // With no person named, the business name stands in until there is one.
      name: input.contactName ?? input.name,
      email: input.email,
      phone: input.phone,
      isPrimary: true,
    });
  }

  let opportunityId: string | null = null;
  if (opts.salesOn && (input.wants || input.valueCents > 0 || input.deviceSummary)) {
    const pipeline = (await listPipelines(db, tenant))[0];
    if (pipeline) {
      const prefix =
        input.leadKind === "booking_request"
          ? "[Booking] "
          : input.leadKind === "confirmed_booking"
            ? "[Confirmed] "
            : input.leadKind === "enquiry"
              ? "[Enquiry] "
              : "";
      const rawTitle = input.wants ?? input.deviceSummary ?? `Work for ${input.name}`;
      const opp = await createOpportunity(db, tenant, {
        clientId: customer.id,
        pipelineId: pipeline.id,
        title: `${prefix}${rawTitle}`.slice(0, 160),
        valueCents: input.valueCents,
        nextFollowUp: input.nextFollowUp ?? null,
      });
      if (!("error" in opp)) opportunityId = opp.opportunity.id;
    }
  }

  const metaLines = [
    input.externalId ? `Reference: ${input.externalId}` : null,
    input.leadKind ? `Type: ${input.leadKind.replace(/_/g, " ")}` : null,
    input.deviceSummary ? `Device: ${input.deviceSummary}` : null,
    input.submittedAt ? `Submitted: ${input.submittedAt}` : null,
    input.landingPage ? `Landing page: ${input.landingPage}` : null,
    input.referrer ? `Referrer: ${input.referrer}` : null,
  ].filter((line): line is string => Boolean(line));
  const noteBody = [metaLines.join("\n"), input.note].filter(Boolean).join("\n\n").slice(0, 4000);

  if (noteBody) {
    await createClientNote(db, tenant, {
      clientId: customer.id,
      body: noteBody,
      visibility: "internal",
    });
  }

  return { customer, opportunityId, duplicate: false };
}

/** Where a customer is up to, and what is owed from lock-in. */
export async function customerJourney(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
  opts: { seesMoney: boolean },
): Promise<CustomerJourney | null> {
  const customer = await getCustomerInTenant(db, tenant, clientId);
  if (!customer) return null;
  const scopeWhere = { orgId: tenant.orgId, businessId: tenant.businessId, clientId };
  const [ending, finals] = await Promise.all([
    latestEnding(db, tenant, clientId),
    opts.seesMoney ? listFinalInvoicesDue(db, tenant, clientId) : [],
  ]);
  const [steps, work] = await Promise.all([
    db
      .select({ id: customerSteps.id })
      .from(customerSteps)
      .where(
        and(
          eq(customerSteps.orgId, scopeWhere.orgId),
          eq(customerSteps.businessId, scopeWhere.businessId),
          eq(customerSteps.clientId, clientId),
          eq(customerSteps.customerVisible, true),
          ne(customerSteps.status, "done"),
        ),
      )
      .all(),
    db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.orgId, scopeWhere.orgId),
          eq(projects.businessId, scopeWhere.businessId),
          eq(projects.clientId, clientId),
          eq(projects.status, "active"),
        ),
      )
      .all(),
  ]);
  return {
    stage: journeyStage({
      status: customer.status,
      lockedIn: customer.lockedInAt !== null,
      openSteps: steps.length,
      activeProjects: work.length,
    }),
    lockedInAt: customer.lockedInAt?.toISOString() ?? null,
    deposit:
      opts.seesMoney && customer.depositCents && customer.depositCents > 0
        ? { cents: customer.depositCents, handled: customer.depositHandledAt !== null }
        : null,
    ending,
    finalInvoices: finals.map((f) => ({
      projectId: f.projectId,
      projectName: f.projectName,
      balanceCents: f.balanceCents,
    })),
  };
}

/**
 * Locks a lead in: the deal is won, they become a customer, and their
 * onboarding starts. Each part that was asked for is done in turn; a part that
 * can't be done (an invitation with no email address, say) is reported rather
 * than undoing the rest, because the lead has still said yes.
 */
export async function lockIn(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
  input: LockInInput,
  opts: { portalOn: boolean; projectsOn: boolean; salesOn: boolean; canInvite: boolean },
): Promise<{ error: "not_found" | "already_locked_in" | "opportunity_not_found" } | { result: LockInResult; rawInviteToken: string | null; invitedEmail: string | null; accessId: string | null }> {
  const customer = await getCustomerInTenant(db, tenant, clientId);
  if (!customer) return { error: "not_found" };
  if (customer.lockedInAt) return { error: "already_locked_in" };

  const scope: CustomerScope = { orgId: tenant.orgId, businessId: tenant.businessId, clientId };
  const depositCents = depositFor(input.valueCents, input.depositPercent);

  // 1. The deal: check it is theirs before anything is changed.
  let opportunityWon = false;
  if (input.opportunityId && opts.salesOn) {
    const opp = await getOpportunity(db, tenant, input.opportunityId);
    if (!opp || opp.clientId !== clientId) return { error: "opportunity_not_found" };
    if (opp.status === "open") {
      const won = await updateOpportunity(db, tenant, opp.id, {
        status: "won",
        valueCents: input.valueCents,
      });
      opportunityWon = !("error" in won);
    }
  }

  // 2. They are a customer now, and the deposit is owed.
  await updateCustomer(db, tenant, clientId, CustomersUpdateInputSchema.parse({ status: "active" }));
  await db
    .update(clients)
    .set({ lockedInAt: new Date(), depositCents, depositHandledAt: null })
    .where(eq(clients.id, clientId));

  // 3. Their way in.
  let invited: string | null = null;
  let inviteProblem: string | null = null;
  let rawInviteToken: string | null = null;
  let accessId: string | null = null;
  if (input.inviteContactId && opts.portalOn) {
    if (!opts.canInvite) {
      inviteProblem = "You don’t have permission to invite people to the portal.";
    } else {
      const invite = await inviteContact(db, tenant, clientId, input.inviteContactId);
      if ("error" in invite) {
        inviteProblem =
          invite.error === "contact_needs_email"
            ? "That contact has no email address, so they weren’t invited."
            : invite.error === "already_has_access"
              ? "That person already has portal access."
              : "That contact couldn’t be found.";
        if (invite.error === "already_has_access") inviteProblem = null;
      } else {
        invited = invite.access.email;
        rawInviteToken = invite.rawToken;
        accessId = invite.access.id;
      }
    }
  }

  // 4. What they need to do, and sign.
  let stepsAdded = 0;
  if (input.templateId && opts.portalOn) {
    stepsAdded = (await applyTemplate(db, scope, input.templateId)) ?? 0;
  }
  let agreementSent = false;
  if (input.agreement && opts.portalOn) {
    const preamble = agreementPreamble(
      formatAud(input.valueCents),
      formatAud(depositCents),
      input.depositPercent,
    );
    const sent = await createSignoff(
      db,
      scope,
      {
        kind: "signature",
        title: input.agreement.title,
        body: [preamble, input.agreement.terms].filter(Boolean).join("\n\n"),
        fileId: input.agreement.fileId ?? null,
      },
      tenant.actorUserId,
    );
    agreementSent = !("error" in sent);
  }

  // 5. The work itself.
  let projectStarted = false;
  if (input.projectName && opts.projectsOn) {
    const made = await createProject(db, tenant, {
      customerId: clientId,
      name: input.projectName,
      customerVisible: true,
    });
    projectStarted = !("error" in made);
    // The job remembers its price, so the balance is known when it finishes.
    if (!("error" in made)) {
      await setProjectMoney(db, made.project.id, { agreedCents: input.valueCents, depositCents });
    }
  }

  return {
    result: {
      opportunityWon,
      invited,
      inviteProblem,
      stepsAdded,
      agreementSent,
      projectStarted,
      depositCents,
    },
    rawInviteToken,
    invitedEmail: invited,
    accessId,
  };
}

/** The deposit invoice has been dealt with: raised and added, or not needed after all. */
export async function markDepositHandled(db: TavelleDb, scope: CustomerScope) {
  await db
    .update(clients)
    .set({ depositHandledAt: new Date() })
    .where(
      and(
        eq(clients.id, scope.clientId),
        eq(clients.orgId, scope.orgId),
        eq(clients.businessId, scope.businessId),
        isNotNull(clients.depositCents),
        isNull(clients.depositHandledAt),
      ),
    );
}

/** Across the business: customers locked in whose deposit invoice hasn't been raised yet. */
export async function listDepositsToInvoice(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
) {
  const rows = await db
    .select({
      clientId: clients.id,
      customerName: clients.name,
      depositCents: clients.depositCents,
      lockedInAt: clients.lockedInAt,
    })
    .from(clients)
    .where(
      and(
        eq(clients.orgId, where.orgId),
        eq(clients.businessId, where.businessId),
        isNotNull(clients.lockedInAt),
        isNotNull(clients.depositCents),
        isNull(clients.depositHandledAt),
        isNull(clients.deletedAt),
      ),
    )
    .orderBy(asc(clients.lockedInAt))
    .limit(100)
    .all();
  return rows.filter((r) => (r.depositCents ?? 0) > 0);
}
