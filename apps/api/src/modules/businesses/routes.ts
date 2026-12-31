import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { businesses, invitations, memberships, organisations, orgBranding } from "@tavelle/db";
import {
  BusinessModuleConfigSchema,
  BusinessOps,
  BusinessSchema,
  BusinessesConfigureModulesInputSchema,
  BusinessesCreateInputSchema,
  BusinessesUpdateInputSchema,
  OrgOverviewSchema,
  SwitchBusinessSchema,
  isAvailableModule,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import {
  ACTIVE_BUSINESS_COOKIE,
  requireTenant,
} from "../../middleware/tenant.js";
import { tenantCookieOpts } from "../../lib/cookies.js";
import { getDb } from "../../lib/db.js";
import { newToken } from "../../lib/ids.js";
import { can } from "../permissions/can.js";
import { recordActivity } from "../activity/service.js";
import {
  createBusiness,
  customerCountsByBusiness,
  enabledModulesByBusiness,
  getBusinessInOrg,
  getBusinessInOrgAnyStatus,
  isBusinessAllowedForUser,
  listAllBusinessesForOrg,
  listAllowedBusinessesForUser,
  listModuleConfigForBusiness,
  resolveAllowedBusinessIds,
  setModuleEnabled,
  updateBusiness,
} from "./service.js";

export const businessRoutes = new Hono<{
  Bindings: Env;
  Variables: AppVariables;
}>();

function serializeBusiness(
  row: {
    id: string;
    orgId: string;
    name: string;
    slug: string;
    status: string;
    kind: string;
    createdAt: Date;
  },
  modules: readonly string[] = [],
) {
  return BusinessSchema.parse({
    id: row.id,
    orgId: row.orgId,
    name: row.name,
    slug: row.slug,
    status: row.status,
    kind: row.kind,
    modules: [...modules],
    createdAt: row.createdAt.toISOString(),
  });
}

/** Domain op: businesses.list */
businessRoutes.get("/businesses", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);

  const db = getDb(c.env);
  const rows = await listAllowedBusinessesForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
  );
  const modules = await enabledModulesByBusiness(db, tenant.orgId);
  return c.json({
    op: BusinessOps.list,
    businesses: rows.map((b) => serializeBusiness(b, modules.get(b.id))),
    activeBusinessId: tenant.businessId,
  });
});

/** Domain op: businesses.setActive — membership/org ownership verified server-side. */
businessRoutes.post("/businesses/switch", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);

  const parsed = SwitchBusinessSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body" }, 400);
  }

  // Reject forged business IDs — must belong to the active org.
  const db = getDb(c.env);
  const business = await getBusinessInOrg(
    db,
    tenant.orgId,
    parsed.data.businessId,
  );
  if (!business) {
    return c.json(
      { error: "forbidden", message: "Business not in active organisation" },
      403,
    );
  }
  const allowed = await isBusinessAllowedForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
    business.id,
  );
  if (!allowed) {
    return c.json(
      { error: "forbidden", message: "You do not have access to this business." },
      403,
    );
  }

  setCookie(c, ACTIVE_BUSINESS_COOKIE, business.id, tenantCookieOpts(c.env));

  return c.json({
    op: BusinessOps.setActive,
    activeBusinessId: business.id,
    business: serializeBusiness(business),
  });
});

/** Domain op: businesses.create — organisation managers only. */
businessRoutes.post("/businesses", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);

  const parsed = BusinessesCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const created = await createBusiness(db, tenant.orgId, parsed.data);
  await recordActivity(
    db,
    { ...tenant, businessId: created.id },
    {
      action: BusinessOps.create,
      entityType: "business",
      entityId: created.id,
      metadata: { name: created.name, kind: created.kind, modules: created.modules },
    },
  );
  return c.json(
    {
      op: BusinessOps.create,
      business: serializeBusiness(created, created.modules),
    },
    201,
  );
});

/** Domain op: businesses.update — rename, change type, archive or restore. */
businessRoutes.patch("/businesses/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);

  const parsed = BusinessesUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const businessId = c.req.param("id");
  const allowed = await isBusinessAllowedForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
    businessId,
  );
  if (!allowed) return c.json({ error: "forbidden" }, 403);
  const result = await updateBusiness(db, tenant.orgId, businessId, parsed.data);
  if ("error" in result) {
    if (result.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json(
      {
        error: result.error,
        message: "An organisation needs at least one active business.",
      },
      409,
    );
  }

  await recordActivity(
    db,
    { ...tenant, businessId: result.business.id },
    {
      action: BusinessOps.update,
      entityType: "business",
      entityId: result.business.id,
      metadata: parsed.data,
    },
  );
  const modules = await enabledModulesByBusiness(db, tenant.orgId);
  return c.json({
    op: BusinessOps.update,
    business: serializeBusiness(result.business, modules.get(result.business.id)),
  });
});

/** Domain op: businesses.configureModules — switching off keeps the records. */
businessRoutes.put("/businesses/:id/modules", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);

  const parsed = BusinessesConfigureModulesInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const unavailable = Object.keys(parsed.data.modules).filter(
    (key) => !isAvailableModule(key),
  );
  if (unavailable.length > 0) {
    return c.json(
      {
        error: "module_unavailable",
        message: `Not available yet: ${unavailable.join(", ")}`,
      },
      400,
    );
  }

  const db = getDb(c.env);
  const businessId = c.req.param("id");
  const allowed = await isBusinessAllowedForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
    businessId,
  );
  if (!allowed) return c.json({ error: "forbidden" }, 403);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, businessId);
  if (!business) return c.json({ error: "not_found" }, 404);

  for (const [key, enabled] of Object.entries(parsed.data.modules)) {
    await setModuleEnabled(db, tenant.orgId, business.id, key, enabled);
  }
  await recordActivity(
    db,
    { ...tenant, businessId: business.id },
    {
      action: BusinessOps.configureModules,
      entityType: "business",
      entityId: business.id,
      metadata: parsed.data.modules,
    },
  );
  const modules = await enabledModulesByBusiness(db, tenant.orgId);
  return c.json({
    op: BusinessOps.configureModules,
    business: serializeBusiness(business, modules.get(business.id)),
  });
});

/** Organisation management: every business (archived included) with headline counts. */
businessRoutes.get("/org/overview", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);

  const db = getDb(c.env);
  const [org, branding, rows, allowedIds, modules, customerCounts, memberCount, inviteCount] =
    await Promise.all([
      db.select().from(organisations).where(eq(organisations.id, tenant.orgId)).get(),
      db.select().from(orgBranding).where(eq(orgBranding.orgId, tenant.orgId)).get(),
      listAllBusinessesForOrg(db, tenant.orgId),
      resolveAllowedBusinessIds(db, tenant),
      enabledModulesByBusiness(db, tenant.orgId),
      customerCountsByBusiness(db, tenant.orgId),
      db
        .select({ count: sql<number>`count(*)` })
        .from(memberships)
        .where(and(eq(memberships.orgId, tenant.orgId), eq(memberships.status, "active")))
        .get(),
      db
        .select({ count: sql<number>`count(*)` })
        .from(invitations)
        .where(
          and(
            eq(invitations.orgId, tenant.orgId),
            isNull(invitations.acceptedAt),
            gt(invitations.expiresAt, new Date()),
          ),
        )
        .get(),
    ]);

  const visibleRows =
    allowedIds === null ? rows : rows.filter((b) => allowedIds.includes(b.id));

  return c.json(
    OrgOverviewSchema.parse({
      org: {
        id: tenant.orgId,
        name: branding?.displayName ?? org?.name ?? "Organisation",
      },
      businesses: visibleRows.map((b) => ({
        ...serializeBusiness(b, modules.get(b.id)),
        customerCount: customerCounts.get(b.id) ?? 0,
      })),
      memberCount: Number(memberCount?.count ?? 0),
      pendingInviteCount: Number(inviteCount?.count ?? 0),
    }),
  );
});

/** Domain op: businesses.getModules */
businessRoutes.get("/businesses/:id/modules", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);

  const businessId = c.req.param("id");
  const db = getDb(c.env);
  const allowed = await isBusinessAllowedForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
    businessId,
  );
  if (!allowed) return c.json({ error: "forbidden" }, 403);
  const business = await getBusinessInOrg(db, tenant.orgId, businessId);
  if (!business) return c.json({ error: "not_found" }, 404);

  const rows = await listModuleConfigForBusiness(db, tenant.orgId, businessId);
  return c.json({
    op: BusinessOps.getModules,
    modules: rows.map((r) =>
      BusinessModuleConfigSchema.parse({
        moduleKey: r.moduleKey,
        enabled: r.enabled,
        settings: r.settings ? (JSON.parse(r.settings) as Record<string, unknown>) : null,
      }),
    ),
  });
});

/** Inbound website lead webhook management (owners & admins only). */
businessRoutes.get("/businesses/:id/lead-webhook", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const db = getDb(c.env);
  const businessId = c.req.param("id");
  const allowed = await isBusinessAllowedForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
    businessId,
  );
  if (!allowed) return c.json({ error: "forbidden" }, 403);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, businessId);
  if (!business) return c.json({ error: "not_found" }, 404);
  return c.json({ token: business.inboundLeadToken ?? null });
});

businessRoutes.post("/businesses/:id/lead-webhook/rotate", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const db = getDb(c.env);
  const businessId = c.req.param("id");
  const allowed = await isBusinessAllowedForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
    businessId,
  );
  if (!allowed) return c.json({ error: "forbidden" }, 403);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, businessId);
  if (!business) return c.json({ error: "not_found" }, 404);
  const token = newToken(24);
  await db
    .update(businesses)
    .set({ inboundLeadToken: token, updatedAt: new Date() })
    .where(eq(businesses.id, business.id));
  return c.json({ token });
});

businessRoutes.delete("/businesses/:id/lead-webhook", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const db = getDb(c.env);
  const businessId = c.req.param("id");
  const allowed = await isBusinessAllowedForUser(
    db,
    tenant.orgId,
    tenant.membershipId,
    tenant.role,
    businessId,
  );
  if (!allowed) return c.json({ error: "forbidden" }, 403);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, businessId);
  if (!business) return c.json({ error: "not_found" }, 404);
  await db
    .update(businesses)
    .set({ inboundLeadToken: null, updatedAt: new Date() })
    .where(eq(businesses.id, business.id));
  return c.json({ token: null });
});
