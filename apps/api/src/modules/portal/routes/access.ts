import {
  PortalAccessSchema,
  PortalHomeSchema,
  PortalInviteInputSchema,
  PortalOps,
  PortalProvisionInputSchema,
  PortalResetPasswordInputSchema,
  PortalSetStatusInputSchema,
  PortalSettingsSchema,
} from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { resolvePublicOrigin } from "../../../lib/origin.js";
import { requireSessionUser } from "../../../middleware/session.js";
import { requireTenant } from "../../../middleware/tenant.js";
import { recordActivity } from "../../activity/service.js";
import { getBusinessInOrgAnyStatus, resolveAllowedBusinessIds } from "../../businesses/service.js";
import { sendTransactionalEmail } from "../../identity/email.js";
import { sendTransactionalSms } from "../../identity/sms.js";
import { parsePlatformAdminEmails } from "../../orgs/platform.js";
import { can } from "../../permissions/can.js";
import { getPortalSettings, setPortalSettings } from "../onboarding.js";
import {
  inviteContact,
  listAccessForCustomer,
  previewForCustomer,
  provisionPortalAccount,
  removeAccess,
  resendInvite,
  resetPortalAccountPassword,
  serializeAccess,
  setAccessStatus,
} from "../service.js";
import { acceptUrlFor, createPortalRouter, staffGuard } from "./shared.js";

function loginUrlFor(env: { BETTER_AUTH_URL?: string }, requestUrl: string, email: string, accessId: string) {
  const base = resolvePublicOrigin(env, requestUrl);
  const next = `/portal?account=${encodeURIComponent(accessId)}`;
  return `${base}/sign-in?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}`;
}

export const accessRoutes = createPortalRouter();

/** Domain op: portal.access.list */
accessRoutes.get("/customers/:id/portal", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const rows = await listAccessForCustomer(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!rows) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: PortalOps.listAccess,
    access: rows.map((r) => PortalAccessSchema.parse(serializeAccess(r))),
  });
});

/** Domain op: portal.access.invite — give one of the customer's contacts a login. */
accessRoutes.post("/customers/:id/portal/invites", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = PortalInviteInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const result = await inviteContact(
    db,
    guard.tenant,
    c.req.param("id"),
    parsed.data.contactId,
  );
  if ("error" in result) {
    if (result.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json(
      {
        error: result.error,
        message:
          result.error === "contact_needs_email"
            ? "Add an email address to this contact first."
            : "This person already has portal access.",
      },
      409,
    );
  }

  const biz = await getBusinessInOrgAnyStatus(db, guard.tenant.orgId, guard.tenant.businessId);
  const fromName = biz?.name?.trim() || "Tavelle";
  const acceptUrl = acceptUrlFor(c.env, c.req.url, result.rawToken);
  const emailRes = await sendTransactionalEmail(c.env, {
    to: result.access.email,
    fromName,
    subject: "Your customer portal invitation",
    text: `You have been invited to a customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
  });
  await recordActivity(db, guard.tenant, {
    action: PortalOps.invite,
    entityType: "portal_access",
    entityId: result.access.id,
    metadata: {
      clientId: result.access.clientId,
      contactId: result.access.contactId,
      name: result.access.name,
    },
  });
  return c.json(
    {
      op: PortalOps.invite,
      access: PortalAccessSchema.parse(serializeAccess(result.access)),
      acceptUrl,
      emailed: emailRes === "sent",
    },
    201,
  );
});

/**
 * Domain op: portal.access.provision — create an immediately active portal login
 * with an auto-generated (or staff-entered) password and direct sign-in link.
 */
accessRoutes.post("/customers/:id/portal/provision", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = PortalProvisionInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the contact details." },
      400,
    );
  }

  const requestedEmail = parsed.data.email?.trim().toLowerCase();
  if (requestedEmail && parsePlatformAdminEmails(c.env).has(requestedEmail)) {
    return c.json(
      { error: "forbidden", message: "Platform administrator emails cannot be provisioned as portal accounts." },
      403,
    );
  }

  const db = getDb(c.env);
  const result = await provisionPortalAccount(db, guard.tenant, c.req.param("id"), parsed.data);
  if ("error" in result) {
    if (result.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json(
      { error: result.error, message: "Add an email address to this contact first." },
      409,
    );
  }

  const loginUrl = loginUrlFor(c.env, c.req.url, result.access.email, result.access.id);
  let emailed = false;
  let texted = false;

  if (parsed.data.sendEmail) {
    const pwLine = result.password
      ? `Password: ${result.password}\n`
      : "Use your existing Tavelle password to sign in.\n";
    const emailRes = await sendTransactionalEmail(c.env, {
      to: result.access.email,
      fromName: result.businessName || "Tavelle",
      subject: `Your ${result.businessName} client portal is ready`,
      text: [
        `Hi ${result.access.name},`,
        "",
        `Your client portal with ${result.businessName} is ready.`,
        "",
        `Portal link: ${loginUrl}`,
        `Email: ${result.access.email}`,
        pwLine.trimEnd(),
        "",
        "Open the link above to view your onboarding steps, agreements, files, and messages.",
      ].join("\n"),
    });
    emailed = emailRes === "sent";
  }

  if (parsed.data.sendSms && result.phone) {
    const smsText = result.password
      ? `${result.businessName}: Your client portal is ready. Sign in at ${loginUrl} with ${result.access.email} / ${result.password}`
      : `${result.businessName}: Your client portal is ready. Sign in at ${loginUrl}`;
    const smsRes = await sendTransactionalSms(c.env, { to: result.phone, body: smsText });
    texted = smsRes === "sent";
  }

  await recordActivity(db, guard.tenant, {
    action: PortalOps.provision,
    entityType: "portal_access",
    entityId: result.access.id,
    metadata: {
      clientId: result.access.clientId,
      contactId: result.access.contactId,
      name: result.access.name,
      emailed,
      texted,
    },
  });

  return c.json(
    {
      op: PortalOps.provision,
      access: PortalAccessSchema.parse(serializeAccess(result.access)),
      loginUrl,
      email: result.access.email,
      password: result.password,
      passwordSet: result.passwordSet,
      businessName: result.businessName,
      emailed,
      texted,
    },
    201,
  );
});

/** Domain op: portal.access.resetPassword — generate a fresh password for an existing client login. */
accessRoutes.post("/portal-access/:id/reset-password", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const body = await c.req.json().catch(() => ({}));
  const parsed = PortalResetPasswordInputSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const result = await resetPortalAccountPassword(
    db,
    guard.tenant,
    c.req.param("id"),
    parsed.data.password,
  );
  if ("error" in result) {
    if (result.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json(
      {
        error: result.error,
        message: "This email belongs to a team member account, so its password cannot be reset from the client portal.",
      },
      409,
    );
  }

  const loginUrl = loginUrlFor(c.env, c.req.url, result.access.email, result.access.id);
  let emailed = false;
  let texted = false;

  if (parsed.data.sendEmail) {
    const emailRes = await sendTransactionalEmail(c.env, {
      to: result.access.email,
      fromName: result.businessName || "Tavelle",
      subject: `Your new ${result.businessName} portal password`,
      text: [
        `Hi ${result.access.name},`,
        "",
        `Here is your new password for your ${result.businessName} client portal:`,
        "",
        `Portal link: ${loginUrl}`,
        `Email: ${result.access.email}`,
        `New password: ${result.password}`,
      ].join("\n"),
    });
    emailed = emailRes === "sent";
  }

  if (parsed.data.sendSms && result.phone) {
    const smsRes = await sendTransactionalSms(c.env, {
      to: result.phone,
      body: `${result.businessName}: Your new portal password is ${result.password}. Sign in at ${loginUrl}`,
    });
    texted = smsRes === "sent";
  }

  await recordActivity(db, guard.tenant, {
    action: PortalOps.resetPassword,
    entityType: "portal_access",
    entityId: result.access.id,
    metadata: { clientId: result.access.clientId, name: result.access.name, emailed, texted },
  });

  return c.json({
    op: PortalOps.resetPassword,
    access: PortalAccessSchema.parse(serializeAccess(result.access)),
    loginUrl,
    email: result.access.email,
    password: result.password,
    businessName: result.businessName,
    emailed,
    texted,
  });
});

/** Domain op: portal.access.resendInvite — replaces the old link. */
accessRoutes.post("/portal-access/:id/resend", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const result = await resendInvite(db, guard.tenant, c.req.param("id"));
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json({ error: result.error, message: "This person has already accepted." }, 409);
  }
  const biz = await getBusinessInOrgAnyStatus(db, guard.tenant.orgId, guard.tenant.businessId);
  const fromName = biz?.name?.trim() || "Tavelle";
  const acceptUrl = acceptUrlFor(c.env, c.req.url, result.rawToken);
  const emailRes = await sendTransactionalEmail(c.env, {
    to: result.access.email,
    fromName,
    subject: "Your customer portal invitation",
    text: `Here is a new link to your customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
  });
  return c.json({
    op: PortalOps.resend,
    access: PortalAccessSchema.parse(serializeAccess(result.access)),
    acceptUrl,
    emailed: emailRes === "sent",
  });
});

/** Domain op: portal.access.setStatus — suspend or restore, effective immediately. */
accessRoutes.patch("/portal-access/:id", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = PortalSetStatusInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const result = await setAccessStatus(db, guard.tenant, c.req.param("id"), parsed.data.status);
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json(
          { error: result.error, message: "This invite hasn’t been accepted yet." },
          409,
        );
  }
  await recordActivity(db, guard.tenant, {
    action: PortalOps.setStatus,
    entityType: "portal_access",
    entityId: result.access.id,
    metadata: {
      clientId: result.access.clientId,
      name: result.access.name,
      status: parsed.data.status,
    },
  });
  return c.json({
    op: PortalOps.setStatus,
    access: PortalAccessSchema.parse(serializeAccess(result.access)),
  });
});

/** Domain op: portal.access.remove — the login stops working; CRM records are untouched. */
accessRoutes.delete("/portal-access/:id", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const removed = await removeAccess(db, guard.tenant, c.req.param("id"));
  if (!removed) return c.json({ error: "not_found" }, 404);
  await recordActivity(db, guard.tenant, {
    action: PortalOps.remove,
    entityType: "portal_access",
    entityId: removed.id,
    metadata: { clientId: removed.clientId, name: removed.name },
  });
  return c.json({ op: PortalOps.remove, id: removed.id });
});

/** Domain op: portal.preview — exactly what this customer sees, without signing in as them. */
accessRoutes.get("/customers/:id/portal/preview", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const home = await previewForCustomer(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!home) return c.json({ error: "not_found" }, 404);
  return c.json({ op: PortalOps.preview, home: PortalHomeSchema.parse(home) });
});

/** What this business shows its customers. Readable by staff, changed by owners and admins. */
accessRoutes.get("/businesses/:id/portal-settings", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  const db = getDb(c.env);
  const businessId = c.req.param("id");
  const allowedIds = await resolveAllowedBusinessIds(db, tenant);
  if (allowedIds !== null && !allowedIds.includes(businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, businessId);
  if (!business) return c.json({ error: "not_found" }, 404);
  return c.json({ settings: await getPortalSettings(db, tenant.orgId, business.id) });
});

accessRoutes.put("/businesses/:id/portal-settings", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const parsed = PortalSettingsSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const businessId = c.req.param("id");
  const allowedIds = await resolveAllowedBusinessIds(db, tenant);
  if (allowedIds !== null && !allowedIds.includes(businessId)) {
    return c.json({ error: "forbidden" }, 403);
  }
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, businessId);
  if (!business) return c.json({ error: "not_found" }, 404);
  const settings = await setPortalSettings(db, tenant.orgId, business.id, parsed.data);
  return c.json({ settings });
});
