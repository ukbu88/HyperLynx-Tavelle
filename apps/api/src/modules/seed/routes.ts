import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { organisations, orgBranding, memberships, type TavelleDb } from "@tavelle/db";
import type { AppSessionUser, AppVariables, Env } from "../../env.js";
import { tenantCookieOpts } from "../../lib/cookies.js";
import { getDb } from "../../lib/db.js";
import { newId } from "../../lib/ids.js";
import { allowsSeedTools } from "../../lib/runtime.js";
import { requireSessionUser } from "../../middleware/session.js";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_ORG_COOKIE,
} from "../../middleware/tenant.js";
import { isPlatformAdmin } from "../orgs/platform.js";
import { provisionOrganisation } from "../orgs/service.js";
import {
  ensureBusiness,
  ensureModuleEnabled,
  listBusinessesForOrg,
} from "../businesses/service.js";

/**
 * Staging/local helpers for tenancy demos.
 * Gated to platform admins. Idempotent by slug.
 */
export const seedRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const HYPERLYNX = {
  name: "HyperLynx",
  slug: "hyperlynx",
  displayName: "HyperLynx",
};

const HYPERLYNX_BUSINESSES = [
  { name: "Dispatch Sites", slug: "dispatch-sites", kind: "service" },
  { name: "NexRail", slug: "nexrail", kind: "software" },
] as const;

type SeedAdminResult =
  | { user: AppSessionUser }
  | { status: 401 | 403; body: { error: string; message?: string } };

function guardSeedAdmin(c: {
  env: Env;
  get: <K extends keyof AppVariables>(key: K) => AppVariables[K];
}): SeedAdminResult {
  if (!allowsSeedTools(c.env)) {
    return { status: 403, body: { error: "forbidden" } };
  }
  const user = requireSessionUser(c);
  if (!user) return { status: 401, body: { error: "unauthorized" } };
  if (!isPlatformAdmin(c.env, user.email, user.emailVerified)) {
    return {
      status: 403,
      body: {
        error: "forbidden",
        message: user.emailVerified
          ? "Platform admin required"
          : "Verify your email before using platform-admin actions.",
      },
    };
  }
  return { user };
}

async function ensureMembership(db: TavelleDb, orgId: string, userId: string) {
  const membership = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
    .get();
  if (!membership) {
    await db.insert(memberships).values({
      id: newId(),
      orgId,
      userId,
      role: "owner",
      status: "active",
      createdAt: new Date(),
    });
  }
}

async function ensureOrgBranding(db: TavelleDb, orgId: string, displayName: string) {
  const branding = await db
    .select()
    .from(orgBranding)
    .where(eq(orgBranding.orgId, orgId))
    .get();
  if (!branding) {
    await db.insert(orgBranding).values({ orgId, displayName });
  }
}

async function ensureHyperlynxWorkspace(db: TavelleDb, userId: string) {
  const existing = await db
    .select()
    .from(organisations)
    .where(eq(organisations.slug, HYPERLYNX.slug))
    .get();

  let orgId: string;
  if (existing) {
    orgId = existing.id;
    await ensureMembership(db, orgId, userId);
    await ensureOrgBranding(db, orgId, HYPERLYNX.displayName);
  } else {
    const provisioned = await provisionOrganisation(db, HYPERLYNX, userId, {
      businesses: [...HYPERLYNX_BUSINESSES],
    });
    orgId = provisioned.orgId;
  }

  const seededBusinesses: { id: string; name: string; slug: string }[] = [];
  for (const biz of HYPERLYNX_BUSINESSES) {
    const row = await ensureBusiness(db, orgId, biz);
    await ensureModuleEnabled(db, orgId, row.id, "crm");
    seededBusinesses.push({ id: row.id, name: row.name, slug: row.slug });
  }

  return { orgId, seededBusinesses };
}

/** Seed HyperLynx org + Dispatch Sites + NexRail with CRM module enabled. */
seedRoutes.post("/seed/hyperlynx", async (c) => {
  const g = guardSeedAdmin(c);
  if ("status" in g) return c.json(g.body, g.status);

  const db = getDb(c.env);
  const { orgId, seededBusinesses } = await ensureHyperlynxWorkspace(db, g.user.id);

  const opts = tenantCookieOpts(c.env);
  setCookie(c, ACTIVE_ORG_COOKIE, orgId, opts);
  const dispatch = seededBusinesses.find((b) => b.slug === "dispatch-sites");
  if (dispatch) {
    setCookie(c, ACTIVE_BUSINESS_COOKIE, dispatch.id, opts);
  }

  return c.json({
    orgId,
    businesses: seededBusinesses,
    activeBusinessId: dispatch?.id ?? null,
    message:
      "HyperLynx org with Dispatch Sites + NexRail (CRM enabled). Switch businesses in the workspace UI.",
  });
});

seedRoutes.post("/seed/demo-orgs", async (c) => {
  const g = guardSeedAdmin(c);
  if ("status" in g) return c.json(g.body, g.status);

  const db = getDb(c.env);
  const { orgId } = await ensureHyperlynxWorkspace(db, g.user.id);

  // Second org for isolation demos (gets a default business via provisionOrganisation).
  const alphaSlug = "demo-tenant-alpha";
  const alphaExisting = await db
    .select()
    .from(organisations)
    .where(eq(organisations.slug, alphaSlug))
    .get();
  let alphaId: string;
  if (alphaExisting) {
    alphaId = alphaExisting.id;
    await ensureMembership(db, alphaId, g.user.id);
  } else {
    const provisioned = await provisionOrganisation(
      db,
      {
        name: "Demo Tenant Alpha",
        slug: alphaSlug,
        displayName: "Demo Tenant Alpha",
      },
      g.user.id,
    );
    alphaId = provisioned.orgId;
  }

  const bizRows = await listBusinessesForOrg(db, orgId);
  const opts = tenantCookieOpts(c.env);
  setCookie(c, ACTIVE_ORG_COOKIE, orgId, opts);
  const dispatch = bizRows.find((b) => b.slug === "dispatch-sites");
  if (dispatch) {
    setCookie(c, ACTIVE_BUSINESS_COOKIE, dispatch.id, opts);
  }

  return c.json({
    orgIds: [orgId, alphaId],
    count: 2,
    hyperlynx: {
      orgId,
      businesses: bizRows.map((b) => ({
        id: b.id,
        name: b.name,
        slug: b.slug,
      })),
    },
  });
});
