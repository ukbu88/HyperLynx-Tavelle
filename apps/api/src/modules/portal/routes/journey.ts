import {
  CustomerJourneySchema,
  JourneyOps,
  LeadCreateInputSchema,
  LockInInputSchema,
  LockInResultSchema,
} from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { hasModule } from "../../../middleware/tenant.js";
import { recordActivity } from "../../activity/service.js";
import { getBusinessInOrgAnyStatus } from "../../businesses/service.js";
import { sendTransactionalEmail } from "../../identity/email.js";
import { can } from "../../permissions/can.js";
import { addLead, customerJourney, lockIn, markDepositHandled } from "../journey.js";
import { customerExists } from "../onboarding.js";
import {
  acceptUrlFor,
  createPortalRouter,
  moneyGuard,
  scopeOf,
  staffGuard,
} from "./shared.js";

export const journeyRoutes = createPortalRouter();

/** Domain op: leads.add — a prospect, their contact, what they're after and a note, in one step. */
journeyRoutes.post("/leads", async (c) => {
  const guard = staffGuard(c, "client:write", { portal: false });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = LeadCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const made = await addLead(db, guard.tenant, parsed.data, {
    salesOn: hasModule(guard.tenant, "sales"),
  });
  if ("error" in made) return c.json({ error: made.error }, 400);
  return c.json(
    { op: JourneyOps.addLead, customerId: made.customer.id, opportunityId: made.opportunityId },
    201,
  );
});

/** Where a customer is up to: lead, onboarding, in delivery or live. */
journeyRoutes.get("/customers/:id/journey", async (c) => {
  const guard = staffGuard(c, "client:read", { portal: false });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const journey = await customerJourney(getDb(c.env), guard.tenant, c.req.param("id"), {
    seesMoney: hasModule(guard.tenant, "financials") && can(guard.tenant.role, "finance:manage"),
  });
  if (!journey) return c.json({ error: "not_found" }, 404);
  return c.json({ journey: CustomerJourneySchema.parse(journey) });
});

/** Domain op: customers.lockIn — the lead said yes; start everything that follows. */
journeyRoutes.post("/customers/:id/lock-in", async (c) => {
  const guard = staffGuard(c, "client:write", { portal: false });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = LockInInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const clientId = c.req.param("id");
  const done = await lockIn(db, guard.tenant, clientId, parsed.data, {
    portalOn: hasModule(guard.tenant, "portal"),
    projectsOn: hasModule(guard.tenant, "projects"),
    salesOn: hasModule(guard.tenant, "sales"),
    canInvite: can(guard.tenant.role, "portal:invite"),
  });
  if ("error" in done) {
    if (done.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json(
      {
        error: done.error,
        message:
          done.error === "already_locked_in"
            ? "This customer is already locked in."
            : "That opportunity isn’t this customer’s.",
      },
      409,
    );
  }
  let inviteUrl: string | null = null;
  if (done.rawInviteToken && done.invitedEmail) {
    const biz = await getBusinessInOrgAnyStatus(db, guard.tenant.orgId, guard.tenant.businessId);
    const acceptUrl = acceptUrlFor(c.env, c.req.url, done.rawInviteToken);
    // Shown to the person who locked them in, so they can pass it on however suits.
    inviteUrl = acceptUrl;
    await sendTransactionalEmail(c.env, {
      to: done.invitedEmail,
      fromName: biz?.name?.trim() || "Tavelle",
      subject: "Your customer portal invitation",
      text: `You have been invited to a customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
    });
  }
  await recordActivity(db, guard.tenant, {
    action: JourneyOps.lockIn,
    entityType: "customer",
    entityId: clientId,
    metadata: {
      clientId,
      invited: Boolean(done.result.invited),
      agreement: done.result.agreementSent,
      project: done.result.projectStarted,
      steps: done.result.stepsAdded,
    },
  });
  return c.json({
    op: JourneyOps.lockIn,
    result: LockInResultSchema.parse(done.result),
    inviteUrl,
  });
});

/** Domain op: customers.depositDone — the deposit prompt is no longer needed. */
journeyRoutes.post("/customers/:id/deposit/done", async (c) => {
  const guard = moneyGuard(c);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  await markDepositHandled(db, scope);
  await recordActivity(db, guard.tenant, {
    action: JourneyOps.depositDone,
    entityType: "customer",
    entityId: scope.clientId,
    metadata: { clientId: scope.clientId },
  });
  return c.json({ op: JourneyOps.depositDone });
});
