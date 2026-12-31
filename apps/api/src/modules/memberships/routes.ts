import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import {
  AcceptInviteSchema,
  InviteStaffSchema,
  MemberSchema,
  PendingInviteSchema,
  UpdateMemberBusinessesSchema,
  UpdateMemberRoleSchema,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import {
  ACTIVE_ORG_COOKIE,
  requireTenant,
} from "../../middleware/tenant.js";
import { can } from "../permissions/can.js";
import { tenantCookieOpts } from "../../lib/cookies.js";
import { getDb } from "../../lib/db.js";
import { resolvePublicOrigin } from "../../lib/origin.js";
import {
  businessAccessByMembership,
  replaceMemberBusinessAccess,
} from "../businesses/service.js";
import {
  acceptStaffInvite,
  createStaffInvite,
  getMemberInOrg,
  listMembers,
  listPendingInvites,
  roleChangeBlocker,
  setMemberRole,
} from "./service.js";
import { sendTransactionalEmail } from "../identity/email.js";

export const membershipRoutes = new Hono<{
  Bindings: Env;
  Variables: AppVariables;
}>();

membershipRoutes.post("/invites", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);

  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);

  if (!can(tenant.role, "member:invite")) {
    return c.json({ error: "forbidden" }, 403);
  }

  const parsed = InviteStaffSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const invite = await createStaffInvite(db, {
    orgId: tenant.orgId,
    invitedByUserId: user.id,
    input: parsed.data,
  });

  const base = resolvePublicOrigin(c.env, c.req.url);
  const acceptUrl = `${base}/accept-invite?token=${invite.rawToken}`;

  await sendTransactionalEmail(c.env, {
    to: parsed.data.email,
    fromName: "Tavelle",
    subject: "You're invited to Tavelle",
    text: `You have been invited to join an organisation on Tavelle.\n\nAccept: ${acceptUrl}\n\nExpires: ${invite.expiresAt.toISOString()}\n`,
  });

  return c.json(
    {
      id: invite.id,
      email: parsed.data.email,
      role: parsed.data.role,
      expiresAt: invite.expiresAt.toISOString(),
      // Dev/staging convenience when email is stubbed — never a password/secret.
      acceptUrl,
    },
    201,
  );
});

membershipRoutes.post("/invites/accept", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);

  const parsed = AcceptInviteSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body" }, 400);
  }

  const db = getDb(c.env);
  const result = await acceptStaffInvite(db, {
    token: parsed.data.token,
    userId: user.id,
    userEmail: user.email,
  });

  if (!result.ok) {
    const status =
      result.error === "expired_invite"
        ? 410
        : result.error === "email_mismatch"
          ? 403
          : 400;
    return c.json({ error: result.error }, status);
  }

  setCookie(c, ACTIVE_ORG_COOKIE, result.orgId, tenantCookieOpts(c.env));

  return c.json({
    orgId: result.orgId,
    orgName: result.orgName,
    role: result.role,
  });
});

/** Domain op: members.list — people in the active organisation plus open invites. */
membershipRoutes.get("/members", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "member:read")) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env);
  const [members, invites, accessMap] = await Promise.all([
    listMembers(db, tenant.orgId),
    can(tenant.role, "member:invite") ? listPendingInvites(db, tenant.orgId) : [],
    businessAccessByMembership(db, tenant.orgId),
  ]);

  return c.json({
    op: "members.list",
    members: members.map((m) =>
      MemberSchema.parse({
        id: m.id,
        userId: m.userId,
        name: m.name,
        email: m.email,
        role: m.role,
        joinedAt: m.joinedAt.toISOString(),
        isYou: m.userId === user.id,
        businessIds: m.role === "owner" ? [] : (accessMap.get(m.id) ?? []),
      }),
    ),
    invites: invites.map((i) =>
      PendingInviteSchema.parse({
        id: i.id,
        email: i.email,
        role: i.role,
        createdAt: i.createdAt.toISOString(),
        expiresAt: i.expiresAt.toISOString(),
      }),
    ),
  });
});

/** Domain op: members.updateRole */
membershipRoutes.patch("/members/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);

  const parsed = UpdateMemberRoleSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const target = await getMemberInOrg(db, tenant.orgId, c.req.param("id"));
  if (!target) return c.json({ error: "not_found" }, 404);

  const blocker = roleChangeBlocker({
    actorCanManage: can(tenant.role, "org:manage"),
    actorIsTarget: target.userId === user.id,
    targetRole: target.role,
  });
  if (blocker) return c.json({ error: blocker }, 403);

  await setMemberRole(db, target.id, parsed.data.role);
  return c.json({ op: "members.updateRole", id: target.id, role: parsed.data.role });
});

/** Domain op: members.updateBusinesses — restrict non-owner member to specific businesses (empty = all). */
membershipRoutes.put("/members/:id/businesses", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);

  const parsed = UpdateMemberBusinessesSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const target = await getMemberInOrg(db, tenant.orgId, c.req.param("id"));
  if (!target) return c.json({ error: "not_found" }, 404);

  const blocker = roleChangeBlocker({
    actorCanManage: can(tenant.role, "org:manage"),
    actorIsTarget: target.userId === user.id,
    targetRole: target.role,
  });
  if (blocker) return c.json({ error: blocker }, 403);

  const result = await replaceMemberBusinessAccess(
    db,
    tenant.orgId,
    target.id,
    parsed.data.businessIds,
  );
  if (!result.ok) {
    return c.json({ error: result.error, message: "One or more businesses were not found in this organisation." }, 400);
  }

  return c.json({
    op: "members.updateBusinesses",
    id: target.id,
    businessIds: result.businessIds,
  });
});
