import { Hono } from "hono";
import {
  PortalAcceptInputSchema,
  PortalAccessSchema,
  PortalHomeSchema,
  PortalInviteInputSchema,
  PortalMeSchema,
  PortalOps,
  PortalSetStatusInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { recordActivity } from "../activity/service.js";
import { sendTransactionalEmail } from "../identity/email.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import {
  acceptPortalInvite,
  buildPortalHome,
  inviteContact,
  listAccessForCustomer,
  listAccountsForUser,
  previewForCustomer,
  removeAccess,
  resendInvite,
  serializeAccess,
  setAccessStatus,
} from "./service.js";

type Ctx = { Bindings: Env; Variables: AppVariables };

export const portalRoutes = new Hono<Ctx>();

/* ——— Staff side: full control over customer accounts ——— */

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

/** Session + active business + Client portal feature on + role permission. */
function staffGuard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "portal")) {
    return {
      status: 403,
      body: {
        error: "module_disabled",
        message: "Client portal is turned off for this business.",
      },
    };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

function acceptUrlFor(env: Env, requestUrl: string, rawToken: string) {
  const base = env.BETTER_AUTH_URL?.replace(/\/$/, "") ?? new URL(requestUrl).origin;
  return `${base}/portal/accept?token=${rawToken}`;
}

/** Domain op: portal.access.list */
portalRoutes.get("/customers/:id/portal", async (c) => {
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
portalRoutes.post("/customers/:id/portal/invites", async (c) => {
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

  const acceptUrl = acceptUrlFor(c.env, c.req.url, result.rawToken);
  await sendTransactionalEmail(c.env, {
    to: result.access.email,
    subject: "Your customer portal invitation",
    text: `You have been invited to a customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
  });
  await recordActivity(db, guard.tenant, {
    action: PortalOps.invite,
    entityType: "portal_access",
    entityId: result.access.id,
    metadata: { clientId: result.access.clientId, contactId: result.access.contactId },
  });
  return c.json(
    {
      op: PortalOps.invite,
      access: PortalAccessSchema.parse(serializeAccess(result.access)),
      // Convenience while email is stubbed — a single-use link, never a password.
      acceptUrl,
    },
    201,
  );
});

/** Domain op: portal.access.resendInvite — replaces the old link. */
portalRoutes.post("/portal-access/:id/resend", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const result = await resendInvite(db, guard.tenant, c.req.param("id"));
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json({ error: result.error, message: "This person has already accepted." }, 409);
  }
  const acceptUrl = acceptUrlFor(c.env, c.req.url, result.rawToken);
  await sendTransactionalEmail(c.env, {
    to: result.access.email,
    subject: "Your customer portal invitation",
    text: `Here is a new link to your customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
  });
  return c.json({
    op: PortalOps.resend,
    access: PortalAccessSchema.parse(serializeAccess(result.access)),
    acceptUrl,
  });
});

/** Domain op: portal.access.setStatus — suspend or restore, effective immediately. */
portalRoutes.patch("/portal-access/:id", async (c) => {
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
    metadata: { status: parsed.data.status },
  });
  return c.json({
    op: PortalOps.setStatus,
    access: PortalAccessSchema.parse(serializeAccess(result.access)),
  });
});

/** Domain op: portal.access.remove — the login stops working; CRM records are untouched. */
portalRoutes.delete("/portal-access/:id", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const removed = await removeAccess(db, guard.tenant, c.req.param("id"));
  if (!removed) return c.json({ error: "not_found" }, 404);
  await recordActivity(db, guard.tenant, {
    action: PortalOps.remove,
    entityType: "portal_access",
    entityId: removed.id,
    metadata: { clientId: removed.clientId, email: removed.email },
  });
  return c.json({ op: PortalOps.remove, id: removed.id });
});

/** Domain op: portal.preview — exactly what this customer sees, without signing in as them. */
portalRoutes.get("/customers/:id/portal/preview", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const home = await previewForCustomer(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!home) return c.json({ error: "not_found" }, 404);
  return c.json({ op: PortalOps.preview, home: PortalHomeSchema.parse(home) });
});

/* ——— Customer side: resolved from the session only, never from staff tenancy ——— */

portalRoutes.get("/portal/me", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const accounts = await listAccountsForUser(getDb(c.env), user.id);
  return c.json(
    PortalMeSchema.parse({
      user: { email: user.email, name: user.name },
      accounts: accounts.map((a) => ({
        accessId: a.accessId,
        businessName: a.businessName,
        customerName: a.customerName,
      })),
    }),
  );
});

/** Domain op: portal.home */
portalRoutes.get("/portal/accounts/:accessId/home", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const db = getDb(c.env);
  // Only accounts this user may open right now; anything else is indistinguishable from missing.
  const account = (await listAccountsForUser(db, user.id)).find(
    (a) => a.accessId === c.req.param("accessId"),
  );
  if (!account) return c.json({ error: "not_found" }, 404);
  const home = await buildPortalHome(db, account);
  if (!home) return c.json({ error: "not_found" }, 404);
  return c.json({ op: PortalOps.home, home: PortalHomeSchema.parse(home) });
});

/** Domain op: portal.acceptInvite — must be signed in as the invited email. */
portalRoutes.post("/portal/accept", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PortalAcceptInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const result = await acceptPortalInvite(getDb(c.env), {
    token: parsed.data.token,
    userId: user.id,
    userEmail: user.email,
  });
  if (!result.ok) {
    const message =
      result.error === "email_mismatch"
        ? "This invite was sent to a different email address. Sign in with that address."
        : result.error === "expired_invite"
          ? "This invite has expired. Ask for a new link."
          : "This invite link isn’t valid any more. Ask for a new link.";
    return c.json({ error: result.error, message }, 400);
  }
  return c.json({ op: PortalOps.accept, accessId: result.accessId });
});
