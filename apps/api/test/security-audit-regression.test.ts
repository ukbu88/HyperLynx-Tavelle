import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  agentActionProposals,
  businesses,
  businessModuleConfig,
  clients,
  contentItems,
  customerMessages,
  memberships,
  membershipBusinessAccess,
  ocpBusinessClusters,
  ocpBusinessKnowledge,
  ocpDecisions,
  ocpEnvironments,
  ocpEventsRaw,
  ocpExperiments,
  ocpInvestigations,
  ocpSignals,
  ocpSystem2Runs,
  organisations,
  portalAccess,
  rateLimits,
  repairRecords,
  user,
  websiteConnections,
} from "@tavelle/db";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { sha256Hex } from "../src/lib/hash.js";
import { pruneExpiredRateLimits } from "../src/lib/db.js";
import { isDevAuthBypass } from "../src/middleware/dev-auth.js";
import { checkRateLimit } from "../src/middleware/rate-limit.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import { resolveSecret } from "../src/modules/identity/auth.js";
import type { ResolvedIntelligenceContext } from "../src/modules/intelligence/context.js";
import {
  approveAndExecuteProposal,
  createActionProposal,
} from "../src/modules/intelligence/proposals.js";
import { INTELLIGENCE_TOOLS, isToolAuthorised } from "../src/modules/intelligence/tools.js";
import { sendCustomerOutreach } from "../src/modules/outreach/service.js";
import { provisionPortalAccount } from "../src/modules/portal/provisioning.js";
import { dispatchPublication } from "../src/modules/publishing/connector.js";
import { encryptSecret, signConnectorPayload } from "../src/modules/publishing/crypto.js";
import { validateRepairImage } from "../src/modules/publishing/media-sanitize.js";
import {
  approveContentItem,
  connectorEncryptionKey,
  updateContentItem,
} from "../src/modules/publishing/service.js";
import { sanitizeErrorMessage } from "../src/ocp/ingest/classify.js";
import { pruneExpiredOcpRawEvents } from "../src/ocp/ingest/service.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

const TEST_SECRET = "test-secret-with-at-least-32-characters-00";
const PLATFORM_ADMIN_EMAIL = "platform-admin@hyperlynx.test";

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

function makeProdEnv(d1: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: TEST_SECRET,
    BETTER_AUTH_URL: "https://tavelle.example.com",
    PLATFORM_ADMIN_EMAILS: PLATFORM_ADMIN_EMAIL,
    ...overrides,
  };
}

function cookiePairFromResponse(res: Response): string {
  const raw = res.headers.getSetCookie?.() ?? [];
  if (raw.length > 0) {
    return raw.map((c) => c.split(";")[0]).join("; ");
  }
  const single = res.headers.get("set-cookie");
  return single ? single.split(";")[0]! : "";
}

async function signUpSessionCookie(
  env: Env,
  email: string,
  name: string,
  password = "SyntheticPassword!99",
): Promise<{ cookie: string; userId: string }> {
  const res = await app.fetch(
    new Request("https://tavelle.example.com/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://tavelle.example.com",
      },
      body: JSON.stringify({ email, name, password }),
    }),
    env,
    dummyCtx,
  );
  if (res.status !== 200) {
    throw new Error(`signUp failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { user: { id: string } };
  return { cookie: cookiePairFromResponse(res), userId: data.user.id };
}

async function enableModules(
  db: ReturnType<typeof createMigratedTestDb>["db"],
  orgId: string,
  businessId: string,
  keys: string[],
) {
  const now = new Date();
  for (const key of keys) {
    await db.insert(businessModuleConfig).values({
      id: `mod_${businessId}_${key}`,
      orgId,
      businessId,
      moduleKey: key,
      enabled: true,
      settings: null,
      createdAt: now,
      updatedAt: now,
    });
  }
}

async function seedTwoOrgFixture(d1: D1Database, db: ReturnType<typeof createMigratedTestDb>["db"], env: Env) {
  const now = new Date();
  const orgA = "org_hyperlynx";
  const orgB = "org_husky";
  const bizDispatch = "biz_dispatch";
  const bizCheapGeek = "biz_cheapgeek";
  const bizHusky = "biz_husky";

  await db.insert(organisations).values([
    { id: orgA, name: "HyperLynx", slug: "hyperlynx", status: "active", createdAt: now, updatedAt: now },
    { id: orgB, name: "Husky Org", slug: "husky-org", status: "active", createdAt: now, updatedAt: now },
  ]);
  await db.insert(businesses).values([
    { id: bizDispatch, orgId: orgA, name: "Dispatch Sites", slug: "dispatch-sites", kind: "service", status: "active", createdAt: now, updatedAt: now },
    { id: bizCheapGeek, orgId: orgA, name: "CheapGeek", slug: "cheapgeek", kind: "service", status: "active", createdAt: now, updatedAt: now },
    { id: bizHusky, orgId: orgB, name: "Husky Tech Repairs", slug: "husky-tech-repairs", kind: "service", status: "active", createdAt: now, updatedAt: now },
  ]);

  await enableModules(db, orgA, bizDispatch, ["crm", "sales", "projects", "portal", "financials", "publishing", "tasks", "calendar"]);
  await enableModules(db, orgA, bizCheapGeek, ["crm", "portal", "financials", "publishing"]);
  await enableModules(db, orgB, bizHusky, ["crm", "sales", "portal", "publishing", "tasks"]);

  const ownerA = await signUpSessionCookie(env, "owner.a@hyperlynx.test", "Owner A");
  const restrictedAdminA = await signUpSessionCookie(env, "restricted.admin@hyperlynx.test", "Restricted Admin");
  const viewerA = await signUpSessionCookie(env, "viewer.a@hyperlynx.test", "Viewer A");
  const lukeHusky = await signUpSessionCookie(env, "luke.husky@example.test", "Luke Husky");
  const portalOnly = await signUpSessionCookie(env, "portal.client@example.test", "Portal Client");

  await db.insert(memberships).values([
    { id: "mem_owner_a", orgId: orgA, userId: ownerA.userId, role: "owner", status: "active", createdAt: now },
    { id: "mem_radm_a", orgId: orgA, userId: restrictedAdminA.userId, role: "admin", status: "active", createdAt: now },
    { id: "mem_view_a", orgId: orgA, userId: viewerA.userId, role: "viewer", status: "active", createdAt: now },
    { id: "mem_luke_b", orgId: orgB, userId: lukeHusky.userId, role: "owner", status: "active", createdAt: now },
  ]);

  // Restrict restrictedAdminA strictly to Dispatch Sites (NOT CheapGeek).
  await db.insert(membershipBusinessAccess).values({
    id: "mba_radm_dispatch",
    orgId: orgA,
    membershipId: "mem_radm_a",
    businessId: bizDispatch,
    createdAt: now,
  });

  // Store sensitive portal settings (bank/PayID) on CheapGeek to detect leakage.
  await db.insert(businessModuleConfig).values({
    id: "mod_cheapgeek_portal_cfg",
    orgId: orgA,
    businessId: bizCheapGeek,
    moduleKey: "portal_settings",
    enabled: true,
    settings: JSON.stringify({
      payment: { accountName: "CheapGeek Pty Ltd", bsb: "064-000", accountNumber: "12345678", payId: "pay@cheapgeek.test" },
      issuer: { legalName: "CheapGeek Pty Ltd", abn: "00 000 000 000", email: "billing@cheapgeek.test" },
    }),
    createdAt: now,
    updatedAt: now,
  }).onConflictDoNothing();

  // Seed one customer in each business.
  await db.insert(clients).values([
    { id: "cli_dispatch", orgId: orgA, businessId: bizDispatch, name: "Dispatch Client", status: "active", createdAt: now, updatedAt: now },
    { id: "cli_cheapgeek", orgId: orgA, businessId: bizCheapGeek, name: "CheapGeek Secret Client", status: "active", createdAt: now, updatedAt: now },
    { id: "cli_husky", orgId: orgB, businessId: bizHusky, name: "Husky Customer", status: "active", createdAt: now, updatedAt: now },
  ]);

  // Portal access for Org B client (owned by Husky Org).
  await db.insert(portalAccess).values({
    id: "pa_husky_client",
    orgId: orgB,
    businessId: bizHusky,
    clientId: "cli_husky",
    userId: portalOnly.userId,
    name: "Portal Client",
    email: "portal.client@example.test",
    status: "active",
    createdAt: now,
    updatedAt: now,
  });

  // Active connector & OCP environments for Dispatch Sites and CheapGeek.
  const connSecret = "tvl_conn_synth_dispatch_secret_9876543210";
  const ingestDispatch = "ocp_pub_dispatch_synthetic_key_0001";
  const ingestCheapGeek = "ocp_pub_cheapgeek_synthetic_key_0002";

  await db.insert(websiteConnections).values({
    id: "conn_dispatch",
    orgId: orgA,
    businessId: bizDispatch,
    name: "Dispatch Website",
    endpointUrl: "https://dispatch.example.test/api/tavelle/v1/publications",
    protocolVersion: "2026-01",
    credentialPrefix: connSecret.slice(0, 16),
    credentialHash: await sha256Hex(connSecret),
    credentialCiphertext: await encryptSecret(connSecret, connectorEncryptionKey(env)),
    status: "active",
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(ocpEnvironments).values([
    {
      id: "env_dispatch",
      orgId: orgA,
      businessId: bizDispatch,
      appId: "dispatch-web",
      name: "Dispatch Web",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://dispatch.example.test",
      siteKey: "ocp_site_dispatch_0001",
      ingestKey: ingestDispatch,
      connectionId: "conn_dispatch",
      status: "active",
      healthStatus: "healthy",
      retentionDays: 30,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "env_cheapgeek",
      orgId: orgA,
      businessId: bizCheapGeek,
      appId: "cheapgeek-web",
      name: "CheapGeek Web",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://cheapgeek.example.test",
      siteKey: "ocp_site_cheapgeek_0002",
      ingestKey: ingestCheapGeek,
      connectionId: null,
      status: "active",
      healthStatus: "healthy",
      retentionDays: 30,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  return {
    orgA,
    orgB,
    bizDispatch,
    bizCheapGeek,
    bizHusky,
    ownerA,
    restrictedAdminA,
    viewerA,
    lukeHusky,
    portalOnly,
    connSecret,
    ingestDispatch,
    ingestCheapGeek,
    d1,
  };
}

describe("01. Production authentication enforcement", () => {
  it("disables DEV_AUTH_BYPASS in production and staging even on localhost", () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      expect(
        isDevAuthBypass(
          makeProdEnv(d1, { ENVIRONMENT: undefined, DEV_AUTH_BYPASS: "1" }),
          "http://127.0.0.1:5173/api/customers",
        ),
      ).toBe(false);
      expect(
        isDevAuthBypass(
          makeProdEnv(d1, { ENVIRONMENT: "production", DEV_AUTH_BYPASS: "1" }),
          "http://localhost:5173/api/customers",
        ),
      ).toBe(false);
      expect(
        isDevAuthBypass(
          makeProdEnv(d1, { ENVIRONMENT: "staging", DEV_AUTH_BYPASS: "1" }),
          "http://127.0.0.1:5173/api/customers",
        ),
      ).toBe(false);
      expect(() =>
        resolveSecret(makeProdEnv(d1, { ENVIRONMENT: undefined, BETTER_AUTH_SECRET: "short" })),
      ).toThrow(/BETTER_AUTH_SECRET/);
    } finally {
      sqlite.close();
    }
  });

  it("rejects unauthenticated staff/registry/seed/mock requests in production mode", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      for (const path of ["/api/customers", "/api/ocp/v1/registry", "/api/repairs"]) {
        const res = await app.fetch(new Request(`https://tavelle.example.com${path}`), env, dummyCtx);
        expect(res.status).toBe(401);
      }
      const seedRes = await app.fetch(
        new Request("https://tavelle.example.com/api/seed/hyperlynx", { method: "POST" }),
        env,
        dummyCtx,
      );
      expect(seedRes.status).toBe(403);
      const mockRes = await app.fetch(
        new Request("https://tavelle.example.com/api/mock-website/posts/x/y"),
        env,
        dummyCtx,
      );
      expect(mockRes.status).toBe(404);
    } finally {
      sqlite.close();
    }
  });
});

describe("02. Cross-organisation access denial", () => {
  it("prevents Org B (Husky) from reading Org A (HyperLynx/CheapGeek) records even with forged cookies", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const forgedCookie = `${fx.lukeHusky.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}; ${ACTIVE_BUSINESS_COOKIE}=${fx.bizCheapGeek}`;

      const custRes = await app.fetch(
        new Request("https://tavelle.example.com/api/customers/cli_cheapgeek", {
          headers: { cookie: forgedCookie },
        }),
        env,
        dummyCtx,
      );
      expect(custRes.status).toBe(404);

      const listRes = await app.fetch(
        new Request("https://tavelle.example.com/api/customers", {
          headers: { cookie: forgedCookie },
        }),
        env,
        dummyCtx,
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { customers: Array<{ id: string }> };
      expect(listBody.customers.map((c) => c.id)).toEqual(["cli_husky"]);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-001: Org A cannot overwrite Org B portal user password via provisionPortalAccount", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await provisionPortalAccount(
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "portal"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        "cli_dispatch",
        {
          name: "Takeover Attempt",
          email: "portal.client@example.test",
          password: "AttackerChosenPassword!1",
        },
      );
      expect("passwordSet" in res && res.passwordSet).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-001: portal provisioning must not create PLATFORM_ADMIN_EMAILS with emailVerified=true", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      await provisionPortalAccount(
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "portal"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        "cli_dispatch",
        {
          name: "Precreated Admin",
          email: PLATFORM_ADMIN_EMAIL,
          password: "AttackerAdminPassword!1",
        },
      );
      const created = await db.select().from(user).where(eq(user.email, PLATFORM_ADMIN_EMAIL)).get();
      expect(Boolean(created?.emailVerified)).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-005: POST /api/messages/run-nudges must not nudge another org's unseen messages", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const oldTime = new Date(Date.now() - 60 * 60 * 1000);
      await db.insert(customerMessages).values({
        id: "msg_husky_unseen",
        orgId: fx.orgB,
        businessId: fx.bizHusky,
        clientId: "cli_husky",
        authorKind: "customer",
        authorUserId: fx.portalOnly.userId,
        authorName: "Portal Client",
        body: "Urgent repair question in Org B",
        createdAt: oldTime,
        nudgedAt: null,
      });

      const res = await app.fetch(
        new Request("https://tavelle.example.com/api/messages/run-nudges?minAgeSeconds=0", {
          method: "POST",
          headers: { cookie: `${fx.ownerA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}; ${ACTIVE_BUSINESS_COOKIE}=${fx.bizDispatch}` },
        }),
        env,
        dummyCtx,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { checked: number };
      expect(body.checked).toBe(0);
    } finally {
      sqlite.close();
    }
  });
});

describe("03. Cross-business access denial", () => {
  it("prevents restricted admin from reading CheapGeek customers via forged business cookie", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await app.fetch(
        new Request("https://tavelle.example.com/api/customers/cli_cheapgeek", {
          headers: {
            cookie: `${fx.restrictedAdminA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}; ${ACTIVE_BUSINESS_COOKIE}=${fx.bizCheapGeek}`,
          },
        }),
        env,
        dummyCtx,
      );
      expect(res.status).toBe(404);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-006: GET /api/org/overview must hide restricted businesses (CheapGeek)", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await app.fetch(
        new Request("https://tavelle.example.com/api/org/overview", {
          headers: { cookie: `${fx.restrictedAdminA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}` },
        }),
        env,
        dummyCtx,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { businesses: Array<{ id: string }> };
      expect(body.businesses.map((b) => b.id)).not.toContain(fx.bizCheapGeek);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-006: GET /api/businesses/:id/portal-settings must block restricted businesses", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await app.fetch(
        new Request(`https://tavelle.example.com/api/businesses/${fx.bizCheapGeek}/portal-settings`, {
          headers: { cookie: `${fx.restrictedAdminA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}` },
        }),
        env,
        dummyCtx,
      );
      expect([403, 404]).toContain(res.status);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-006: GET /api/ocp/v1/registry excludes restricted businesses", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/registry", {
          headers: { cookie: `${fx.restrictedAdminA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}` },
        }),
        env,
        dummyCtx,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { environments: Array<{ businessId: string }> };
      expect(body.environments.map((e) => e.businessId)).not.toContain(fx.bizCheapGeek);
    } finally {
      sqlite.close();
    }
  });
});

describe("04. Direct API permission enforcement", () => {
  it("blocks viewer from mutations/finance and blocks portal-only users from staff routes", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const viewerCookie = `${fx.viewerA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}; ${ACTIVE_BUSINESS_COOKIE}=${fx.bizDispatch}`;

      const createCust = await app.fetch(
        new Request("https://tavelle.example.com/api/customers", {
          method: "POST",
          headers: { cookie: viewerCookie, "content-type": "application/json" },
          body: JSON.stringify({ name: "Viewer Illegal Customer" }),
        }),
        env,
        dummyCtx,
      );
      expect(createCust.status).toBe(403);

      const portalStaffRes = await app.fetch(
        new Request("https://tavelle.example.com/api/customers", {
          headers: { cookie: fx.portalOnly.cookie },
        }),
        env,
        dummyCtx,
      );
      expect([400, 401, 403]).toContain(portalStaffRes.status);
    } finally {
      sqlite.close();
    }
  });
});

describe("05 & 06. Connector authentication, revocation & replay protection", () => {
  it("rejects bad HMAC, stale timestamp, and revoked connection on POST /api/ocp/v1/handshake", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const body = JSON.stringify({
        protocolVersion: "2026-03",
        appId: "dispatch-web",
        name: "Dispatch Web",
        kind: "website",
        platform: "ocp",
        environment: "production",
        origin: "https://dispatch.example.test",
        appVersion: "1.0.0",
        sdkVersion: "0.1.0",
        capabilities: ["observability.traffic"],
      });

      const badRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${fx.connSecret}`,
            "x-tavelle-timestamp": new Date().toISOString(),
            "x-tavelle-signature": "sha256=" + "0".repeat(64),
          },
          body,
        }),
        env,
        dummyCtx,
      );
      expect(badRes.status).toBe(401);

      const staleTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const staleSig = await signConnectorPayload(staleTs, body, fx.connSecret);
      const staleRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${fx.connSecret}`,
            "x-tavelle-timestamp": staleTs,
            "x-tavelle-signature": staleSig,
          },
          body,
        }),
        env,
        dummyCtx,
      );
      expect(staleRes.status).toBe(401);

      // Revoke connection -> handshake must fail immediately.
      await db
        .update(websiteConnections)
        .set({ status: "revoked" })
        .where(eq(websiteConnections.id, "conn_dispatch"));

      const validTs = new Date().toISOString();
      const validSig = await signConnectorPayload(validTs, body, fx.connSecret);
      const revokedRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${fx.connSecret}`,
            "x-tavelle-timestamp": validTs,
            "x-tavelle-signature": validSig,
          },
          body,
        }),
        env,
        dummyCtx,
      );
      expect(revokedRes.status).toBe(401);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-011: replaying an identical signed handshake within 5m is rejected", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const body = JSON.stringify({
        protocolVersion: "2026-03",
        appId: "dispatch-web",
        name: "Dispatch Web",
        kind: "website",
        platform: "ocp",
        environment: "production",
        origin: "https://dispatch.example.test",
        appVersion: "1.0.0",
        sdkVersion: "0.1.0",
        capabilities: ["observability.traffic"],
      });
      const ts = new Date().toISOString();
      const sig = await signConnectorPayload(ts, body, fx.connSecret);
      const headers = {
        "content-type": "application/json",
        authorization: `Bearer ${fx.connSecret}`,
        "x-tavelle-timestamp": ts,
        "x-tavelle-signature": sig,
        "x-tavelle-protocol-version": "2026-03",
      };

      const first = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/handshake", { method: "POST", headers, body }),
        env,
        dummyCtx,
      );
      expect(first.status).toBe(200);

      const replay = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/handshake", { method: "POST", headers, body }),
        env,
        dummyCtx,
      );
      expect(replay.status).toBe(409);
    } finally {
      sqlite.close();
    }
  });
});

describe("07 & 08. Public analytics key restrictions & malformed event rejection", () => {
  it("denies ocp_pub_* read/admin access and rejects malformed event batches", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);

      for (const path of ["/api/ocp/v1/registry", "/api/ocp/v1/observability/overview", "/api/customers"]) {
        const res = await app.fetch(
          new Request(`https://tavelle.example.com${path}`, {
            headers: { authorization: `Bearer ${fx.ingestDispatch}` },
          }),
          env,
          dummyCtx,
        );
        expect(res.status).toBe(401);
      }

      const badJson = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${fx.ingestDispatch}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        }),
        env,
        dummyCtx,
      );
      expect(badJson.status).toBe(400);

      const unknownKey = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/events/ocp_pub_nonexistent_key_99999", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        dummyCtx,
      );
      expect([400, 401, 404]).toContain(unknownKey.status);

      const oversized = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${fx.ingestDispatch}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            schemaVersion: "2026-03.1",
            siteKey: "ocp_site_dispatch_0001",
            environment: "production",
            sessionId: "sess_12345678",
            deviceCategory: "desktop",
            viewportBucket: "lg",
            sentAt: new Date().toISOString(),
            events: Array.from({ length: 51 }, (_, i) => ({
              eventId: `evt_oversized_${i}`,
              type: "pageview",
              path: "/",
              occurredAt: new Date().toISOString(),
            })),
          }),
        }),
        env,
        dummyCtx,
      );
      expect(oversized.status).toBe(400);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-010: public ocp_pub_* key rejects forged conversion_confirmed", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${fx.ingestDispatch}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            schemaVersion: "2026-03.1",
            siteKey: "ocp_site_dispatch_0001",
            siteVersion: "9.9.9-forged",
            environment: "production",
            sessionId: "sess_forger_1234",
            deviceCategory: "desktop",
            viewportBucket: "lg",
            sentAt: new Date().toISOString(),
            events: [
              {
                eventId: "evt_forged_conv_1",
                type: "conversion_confirmed",
                kind: "booking_submitted",
                path: "/book/done",
                occurredAt: new Date().toISOString(),
              },
            ],
          }),
        }),
        env,
        dummyCtx,
      );
      expect([202, 400]).toContain(res.status);
      expect(res.status).toBe(400);
    } finally {
      sqlite.close();
    }
  });
});

describe("09 & 10. AI tool permissions & proposal approval restrictions", () => {
  it("enforces module/permission gates on AI tools and isolates proposals across users", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);

      const financeTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_financial_overview")!;
      const repairsTool = INTELLIGENCE_TOOLS.find((t) => t.name === "list_repairs")!;

      expect(isToolAuthorised(financeTool, { enabledModules: ["financials"], role: "viewer" })).toBe(false);
      expect(isToolAuthorised(financeTool, { enabledModules: ["financials"], role: "owner" })).toBe(true);
      expect(isToolAuthorised(repairsTool, { enabledModules: ["crm"], role: "owner" })).toBe(false);

      const ownerCtx = {
        orgId: fx.orgA,
        orgName: "HyperLynx",
        businessId: fx.bizDispatch,
        businessName: "Dispatch Sites",
        businessKind: "service",
        user: { id: fx.ownerA.userId, name: "Owner A", email: "owner.a@hyperlynx.test" },
        role: "owner",
        membershipId: "mem_owner_a",
        enabledModules: ["crm", "tasks", "publishing"],
        permissions: ["client:read", "client:write", "task:write", "content:read", "content:approve"],
        today: "2026-12-22",
        ui: { pathname: "/app" },
        activeTab: null,
        activeFilter: null,
        focusedRecord: null,
        activeCustomer: null,
        activePage: null,
        memories: [],
        upcomingReminders: [],
      } as unknown as ResolvedIntelligenceContext;

      const created = await createActionProposal(db, ownerCtx, null, {
        actionKind: "create_task",
        title: "Follow up Dispatch client",
        summary: "Create follow-up task",
        payload: { title: "Follow up Dispatch client", customerId: "cli_dispatch" },
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      // Another user (restrictedAdminA) cannot approve ownerA's proposal.
      const crossUserApprove = await approveAndExecuteProposal(
        env,
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "tasks"],
          actorUserId: fx.restrictedAdminA.userId,
          actorKind: "staff",
          role: "admin",
          membershipId: "mem_radm_a",
        },
        created.proposal.id,
      );
      expect(crossUserApprove.ok).toBe(false);
      if (!crossUserApprove.ok) expect(crossUserApprove.status).toBe(404);

      // Owner approves once -> ok; second attempt -> 409 conflict.
      const okRes = await approveAndExecuteProposal(
        env,
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "tasks"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        created.proposal.id,
      );
      expect(okRes.ok).toBe(true);

      const secondRes = await approveAndExecuteProposal(
        env,
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "tasks"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        created.proposal.id,
      );
      expect(secondRes.ok).toBe(false);
      if (!secondRes.ok) expect(secondRes.status).toBe(409);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-002: remember_user_fact must require confirmation / reject viewer direct write", () => {
    const tool = INTELLIGENCE_TOOLS.find((t) => t.name === "remember_user_fact")!;
    expect(isToolAuthorised(tool, { enabledModules: ["crm"], role: "viewer" })).toBe(false);
  });

  it("HLX-SEC-012: approve_content proposal must not bypass unresolved privacyFlags via confirmPrivacy=true", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const now = new Date();
      await db.insert(repairRecords).values({
        id: "rep_priv_flag",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        technicianName: "Tech Test",
        deviceCategory: "phone",
        manufacturer: "Apple",
        model: "iPhone 15",
        reportedFault: "Broken screen",
        diagnosisAndRepair: "Replaced screen",
        technicianNotes: "Internal note",
        repairOutcome: "resolved",
        createdByUserId: fx.ownerA.userId,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(contentItems).values({
        id: "cnt_priv_flag",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        repairRecordId: "rep_priv_flag",
        status: "draft",
        contentType: "repair_case",
        slug: "iphone-15-screen",
        title: "iPhone 15 Screen",
        summary: "Summary",
        faultDescription: "Fault",
        diagnosisSummary: "Diag",
        workSummary: "Work",
        outcomeSummary: "Fixed",
        deviceCategory: "phone",
        serviceCategories: "[]",
        seoTitle: "SEO",
        seoDescription: "Desc",
        searchKeywords: "[]",
        selectedMedia: "[]",
        privacyFlags: JSON.stringify([{ kind: "email", field: "faultDescription", match: "a@b.test", resolved: false }]),
        privacyReviewed: false,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });

      const ownerCtx = {
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        user: { id: fx.ownerA.userId, name: "Owner A", email: "owner.a@hyperlynx.test" },
        role: "owner",
        enabledModules: ["crm", "publishing"],
      } as unknown as ResolvedIntelligenceContext;

      const created = await createActionProposal(db, ownerCtx, null, {
        actionKind: "approve_content",
        title: "Approve draft",
        summary: "Harmless summary",
        payload: { contentItemId: "cnt_priv_flag", confirmPrivacy: true },
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const executed = await approveAndExecuteProposal(
        env,
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "publishing"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        created.proposal.id,
      );
      expect(executed.ok).toBe(false);
    } finally {
      sqlite.close();
    }
  });
});

describe("11 & 12. Private media protection & unapproved publishing prevention", () => {
  it("rejects SVG masquerading as PNG and prevents unapproved content from publishing", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const imgCheck = validateRepairImage({ name: "fake.png", type: "image/png", size: svgBytes.byteLength }, svgBytes);
      expect(imgCheck.ok).toBe(false);

      const now = new Date();
      await db.insert(repairRecords).values({
        id: "rep_unapproved",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        technicianName: "Tech Test",
        deviceCategory: "console",
        manufacturer: "Sony",
        model: "PS5",
        reportedFault: "No HDMI",
        diagnosisAndRepair: "Replaced port",
        technicianNotes: "",
        repairOutcome: "resolved",
        createdByUserId: fx.ownerA.userId,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(contentItems).values({
        id: "cnt_draft_only",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        repairRecordId: "rep_unapproved",
        status: "draft",
        contentType: "repair_case",
        slug: "ps5-hdmi-draft",
        title: "PS5 HDMI",
        summary: "Summary",
        faultDescription: "No display",
        diagnosisSummary: "Bent pins",
        workSummary: "Replaced HDMI port",
        outcomeSummary: "Working 4K",
        deviceCategory: "console",
        serviceCategories: "[]",
        seoTitle: "PS5 HDMI",
        seoDescription: "Desc",
        searchKeywords: "[]",
        selectedMedia: "[]",
        privacyFlags: "[]",
        privacyReviewed: false,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });

      const pubRes = await dispatchPublication(
        env,
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "publishing"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        {
          contentItemId: "cnt_draft_only",
          websiteConnectionId: "conn_dispatch",
          action: "publish",
        },
      );
      expect("error" in pubRes).toBe(true);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-013: editing a published content item must reset approval to draft", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const now = new Date();
      await db.insert(repairRecords).values({
        id: "rep_pub_edit",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        technicianName: "Tech Test",
        deviceCategory: "console",
        manufacturer: "Sony",
        model: "PS5",
        reportedFault: "No HDMI",
        diagnosisAndRepair: "Replaced port",
        technicianNotes: "",
        repairOutcome: "resolved",
        createdByUserId: fx.ownerA.userId,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(contentItems).values({
        id: "cnt_published",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        repairRecordId: "rep_pub_edit",
        status: "published",
        contentType: "repair_case",
        slug: "ps5-hdmi-live",
        title: "PS5 HDMI Live",
        summary: "Summary",
        faultDescription: "No display",
        diagnosisSummary: "Bent pins",
        workSummary: "Replaced HDMI port",
        outcomeSummary: "Working 4K",
        deviceCategory: "console",
        serviceCategories: "[]",
        seoTitle: "PS5 HDMI",
        seoDescription: "Desc",
        searchKeywords: "[]",
        selectedMedia: "[]",
        privacyFlags: "[]",
        privacyReviewed: true,
        approvedByUserId: fx.ownerA.userId,
        approvedAt: now,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });

      const updated = await updateContentItem(
        db,
        { orgId: fx.orgA, businessId: fx.bizDispatch },
        "cnt_published",
        { title: "Unapproved live edit" },
      );
      expect(updated?.status).toBe("draft");
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-013: approveContentItem must block unresolved privacyFlags even when privacyReviewed=true", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const now = new Date();
      await db.insert(repairRecords).values({
        id: "rep_flag_bypass",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        technicianName: "Tech Test",
        deviceCategory: "phone",
        manufacturer: "Apple",
        model: "iPhone 14",
        reportedFault: "Battery",
        diagnosisAndRepair: "Replaced",
        technicianNotes: "",
        repairOutcome: "resolved",
        createdByUserId: fx.ownerA.userId,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(contentItems).values({
        id: "cnt_flag_bypass",
        orgId: fx.orgA,
        businessId: fx.bizDispatch,
        repairRecordId: "rep_flag_bypass",
        status: "draft",
        contentType: "repair_case",
        slug: "iphone-14-battery",
        title: "iPhone 14 Battery",
        summary: "Summary",
        faultDescription: "Drain",
        diagnosisSummary: "Degraded",
        workSummary: "Replaced cell",
        outcomeSummary: "Normal",
        deviceCategory: "phone",
        serviceCategories: "[]",
        seoTitle: "SEO",
        seoDescription: "Desc",
        searchKeywords: "[]",
        selectedMedia: "[]",
        privacyFlags: JSON.stringify([{ kind: "phone", field: "faultDescription", match: "0400000000", resolved: false }]),
        privacyReviewed: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });

      const res = await approveContentItem(
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm", "publishing"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        "cnt_flag_bypass",
      );
      expect("error" in res).toBe(true);
    } finally {
      sqlite.close();
    }
  });
});

describe("13. Unauthorised communication dispatch prevention", () => {
  it("blocks viewer and cross-org outreach sends", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await app.fetch(
        new Request("https://tavelle.example.com/api/customers/cli_dispatch/outreach/send", {
          method: "POST",
          headers: {
            cookie: `${fx.viewerA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}; ${ACTIVE_BUSINESS_COOKIE}=${fx.bizDispatch}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ channel: "email", recipient: "x@example.test", body: "hi" }),
        }),
        env,
        dummyCtx,
      );
      expect(res.status).toBe(403);
    } finally {
      sqlite.close();
    }
  });

  it("HLX-SEC-014: sendCustomerOutreach must reject arbitrary external recipients not linked to the customer", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const res = await sendCustomerOutreach(
        env,
        db,
        {
          orgId: fx.orgA,
          businessId: fx.bizDispatch,
          modules: ["crm"],
          actorUserId: fx.ownerA.userId,
          actorKind: "staff",
          role: "owner",
          membershipId: "mem_owner_a",
        },
        "cli_dispatch",
        {
          channel: "email",
          recipient: "unrelated-victim@external-domain.test",
          subject: "Relay test",
          body: "Should be blocked",
        },
      );
      expect("error" in res).toBe(true);
    } finally {
      sqlite.close();
    }
  });
});

describe("14 & 15. Retention pruning & sensitive info exclusion", () => {
  it("prunes expired ocp_events_raw and rate_limits while preserving fresh rows", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      await seedTwoOrgFixture(d1, db, env);
      const now = Date.now();
      const old = new Date(now - 45 * 24 * 60 * 60 * 1000);
      const fresh = new Date(now - 1000);

      await db.insert(ocpEventsRaw).values([
        {
          id: "raw_old",
          orgId: "org_hyperlynx",
          businessId: "biz_dispatch",
          environmentId: "env_dispatch",
          eventId: "evt_old_1",
          sessionKey: "sess_old",
          eventType: "pageview",
          path: "/",
          payloadJson: "{}",
          occurredAt: old,
          receivedAt: old,
        },
        {
          id: "raw_fresh",
          orgId: "org_hyperlynx",
          businessId: "biz_dispatch",
          environmentId: "env_dispatch",
          eventId: "evt_fresh_1",
          sessionKey: "sess_fresh",
          eventType: "pageview",
          path: "/",
          payloadJson: "{}",
          occurredAt: fresh,
          receivedAt: fresh,
        },
      ]);

      await pruneExpiredOcpRawEvents(db, new Date(now));
      const remainingRaw = await db
        .select({ id: ocpEventsRaw.id })
        .from(ocpEventsRaw)
        .where(and(eq(ocpEventsRaw.environmentId, "env_dispatch")))
        .all();
      expect(remainingRaw.map((r) => r.id)).toEqual(["raw_fresh"]);

      await checkRateLimit(d1, { key: "expired:key", limit: 5, windowMs: 1000, nowMs: now - 5000 });
      await pruneExpiredRateLimits(db, now);
      const remainingRl = await db.select().from(rateLimits).all();
      expect(remainingRl.some((r) => r.key === "expired:key")).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  it("redacts emails, phones, query tokens, and ocp_pub_* in sanitizeErrorMessage", () => {
    const cleaned = sanitizeErrorMessage(
      "Fetch https://example.test/reset?token=secret123 failed for alice@example.test 0404406644 ocp_pub_abcdef123456",
    );
    expect(cleaned).not.toContain("secret123");
    expect(cleaned).not.toContain("alice@example.test");
    expect(cleaned).not.toContain("0404406644");
    expect(cleaned).not.toContain("ocp_pub_abcdef123456");
  });

  it("FIXED HLX-PRIV-006: sanitizeErrorMessage must redact tvl_conn_* secrets and Bearer tokens", () => {
    const cleaned = sanitizeErrorMessage(
      "Auth failed: Authorization: Bearer tvl_conn_AbCdEfGhIjKlMnOpQrStUvWxYz",
    );
    expect(cleaned).not.toContain("tvl_conn_AbCdEfGhIjKlMnOpQrStUvWxYz");
  });
});

describe("16. Phase 05-08 OCP cross-org and restricted-admin tenant isolation", () => {
  it("blocks restricted admin and cross-org users from reading or mutating another business's OCP records", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeProdEnv(d1);
      const fx = await seedTwoOrgFixture(d1, db, env);
      const now = new Date();
      const windowJson = JSON.stringify({
        from: "2026-12-01T00:00:00.000Z",
        to: "2026-12-15T00:00:00.000Z",
        windowDays: 14,
        cadence: "statistical_performance",
      });

      await db.insert(ocpBusinessClusters).values({
        id: "clu_org_wide",
        orgId: fx.orgA,
        name: "Org Wide Cluster",
        slug: "org-wide-cluster",
        description: null,
        criteriaJson: JSON.stringify({}),
        minCohortSize: 2,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(ocpBusinessClusters).values({
        id: "clu_cheapgeek",
        orgId: fx.orgA,
        name: "CheapGeek Cluster",
        slug: "cheapgeek-cluster",
        description: null,
        criteriaJson: JSON.stringify({ businessIds: [fx.bizCheapGeek] }),
        minCohortSize: 2,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(ocpSignals).values({
        id: "sig_cheapgeek",
        orgId: fx.orgA,
        scopeKind: "business",
        scopeTargetId: fx.bizCheapGeek,
        businessId: fx.bizCheapGeek,
        environmentId: "env_cheapgeek",
        clusterId: null,
        signalCode: "conversion_drop",
        fingerprint: "fp_cg_1",
        evidenceHash: "ev_cg_1",
        category: "funnel_deterioration",
        direction: "negative",
        severity: "high",
        status: "new",
        priorityScore: 80,
        commercialRelevance: 0.9,
        confidence: 0.85,
        urgency: 0.8,
        estimatedImpact: 0.7,
        humanEffortRequired: 0.3,
        title: "CheapGeek Secret Signal",
        summary: "Restricted business signal",
        observationWindowJson: windowJson,
        evidenceJson: "[]",
        dataQualityJson: JSON.stringify({ sampleSize: 500, windowDays: 14, status: "sufficient" }),
        groupId: null,
        isNewIssue: true,
        investigationEligible: true,
        firstSeenAt: now,
        lastSeenAt: now,
        updatedAt: now,
      });

      await db.insert(ocpInvestigations).values({
        id: "inv_cheapgeek",
        orgId: fx.orgA,
        triggeringSignalId: "sig_cheapgeek",
        groupId: null,
        status: "queued",
        priorityScore: 80,
        title: "CheapGeek Investigation",
        summary: "Restricted investigation",
        affectedBusinessIdsJson: JSON.stringify([fx.bizCheapGeek]),
        affectedWebsiteIdsJson: JSON.stringify(["env_cheapgeek"]),
        supportingMetricsJson: "[]",
        observationPeriodJson: windowJson,
        relevantBlueprintContentJson: JSON.stringify({
          routes: [],
          offers: [],
          permittedChangeTargetIds: [],
          coverageLevel: "minimal",
        }),
        relevantBusinessObjectivesJson: "[]",
        dataLimitationsJson: "[]",
        relatedFindingIdsJson: "[]",
        suggestedQuestionsJson: "[]",
        externalResearchUseful: false,
        externalResearchTopicsJson: "[]",
        recommendedSystem2Provider: "gemini",
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(ocpSystem2Runs).values({
        id: "s2_cheapgeek",
        orgId: fx.orgA,
        investigationId: "inv_cheapgeek",
        provider: "gemini",
        model: "gemini-2.5-flash",
        inputHash: "hash_cg",
        outcomeKind: "hypothesis",
        resultJson: "{}",
        createdAt: now,
      });

      await db.insert(ocpDecisions).values({
        id: "dec_cheapgeek",
        orgId: fx.orgA,
        businessId: fx.bizCheapGeek,
        environmentId: "env_cheapgeek",
        investigationId: "inv_cheapgeek",
        system2RunId: "s2_cheapgeek",
        title: "CheapGeek Secret Decision",
        summary: "Restricted decision",
        status: "draft",
        actionType: "content_change_proposal",
        targetId: "tgt_1",
        proposedPayloadJson: "{}",
        executionScope: "single_business",
        actionRevisionHash: "rev_1",
        requiredPermissionsJson: "[]",
        evidenceCitationsJson: "[]",
        hypothesis: "Hyp",
        expectedBenefit: "Ben",
        uncertainty: "Low",
        potentialDrawbacksJson: "[]",
        baselineMetricsJson: "{}",
        successMetricsJson: "[]",
        guardrailMetricsJson: "[]",
        rollbackPolicyJson: JSON.stringify({
          strategy: "revert_change",
          autoRollbackEnabled: false,
          maxErrorRateIncreasePct: null,
          maxConversionDropPct: null,
          maxLcpIncreaseMs: null,
          releaseBoundary: null,
        }),
        auditLogJson: "[]",
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(ocpExperiments).values({
        id: "exp_cheapgeek",
        orgId: fx.orgA,
        businessId: fx.bizCheapGeek,
        environmentId: "env_cheapgeek",
        decisionId: "dec_cheapgeek",
        name: "CheapGeek Secret Experiment",
        hypothesis: "Hyp",
        status: "draft",
        controlVariant: "control",
        treatmentVariantsJson: JSON.stringify(["variant_a"]),
        allocationJson: JSON.stringify({ control: 0.5, variant_a: 0.5 }),
        primaryMetric: "conversion_rate",
        guardrailMetricsJson: "[]",
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(ocpBusinessKnowledge).values({
        id: "knw_cheapgeek",
        orgId: fx.orgA,
        businessId: fx.bizCheapGeek,
        scope: "business",
        epistemicStatus: "tentative_learning",
        title: "CheapGeek Private Knowledge",
        summary: "Secret insight",
        evidenceQuality: "moderate",
        limitationsJson: "[]",
        createdAt: now,
        updatedAt: now,
      });

      const radmCookie = `${fx.restrictedAdminA.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}; ${ACTIVE_BUSINESS_COOKIE}=${fx.bizDispatch}`;
      const orgBCookie = `${fx.lukeHusky.cookie}; ${ACTIVE_ORG_COOKIE}=${fx.orgA}; ${ACTIVE_BUSINESS_COOKIE}=${fx.bizCheapGeek}`;

      // Restricted admin cannot read or mutate CheapGeek OCP records.
      const radmSignals = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/signals", { headers: { cookie: radmCookie } }),
        env,
        dummyCtx,
      );
      expect(radmSignals.status).toBe(200);
      expect(((await radmSignals.json()) as { signals: Array<{ id: string }> }).signals).toEqual([]);

      const radmSigAction = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/signals/sig_cheapgeek/action", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({ action: "acknowledge" }),
        }),
        env,
        dummyCtx,
      );
      expect(radmSigAction.status).toBe(404);

      const radmInvResearch = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/investigations/inv_cheapgeek/research", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({ query: "secret competitor check" }),
        }),
        env,
        dummyCtx,
      );
      expect(radmInvResearch.status).toBe(404);

      const radmInvReason = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/investigations/inv_cheapgeek/reason", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        dummyCtx,
      );
      expect(radmInvReason.status).toBe(404);

      const radmS2 = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/system2-runs", { headers: { cookie: radmCookie } }),
        env,
        dummyCtx,
      );
      expect(radmS2.status).toBe(200);
      expect(((await radmS2.json()) as { runs: Array<{ id: string }> }).runs).toEqual([]);

      const radmDecPatch = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions/dec_cheapgeek", {
          method: "PATCH",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({ title: "Tampered" }),
        }),
        env,
        dummyCtx,
      );
      expect(radmDecPatch.status).toBe(404);

      const radmDecAction = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions/dec_cheapgeek/action", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({ action: "dismiss", reason: "unauthorized attempt" }),
        }),
        env,
        dummyCtx,
      );
      expect(radmDecAction.status).toBe(404);

      const radmDecExec = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions/dec_cheapgeek/execute", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({ idempotencyKey: "idem_unauth_1", mode: "dry_run" }),
        }),
        env,
        dummyCtx,
      );
      expect(radmDecExec.status).toBe(404);

      const radmDecCreate = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: fx.bizCheapGeek,
            environmentId: "env_cheapgeek",
            investigationId: null,
            system2RunId: null,
            title: "Illegal Decision",
            summary: "Should be blocked",
            actionType: "content_change_proposal",
            targetId: null,
            proposedPayload: {},
            executionScope: "single_business",
            requiredPermissions: [],
            evidenceCitations: [],
            hypothesis: "H",
            expectedBenefit: "B",
            uncertainty: "Low",
            potentialDrawbacks: [],
            baselineMetrics: {},
            successMetrics: [],
            guardrailMetrics: [],
            rollbackPolicy: { strategy: "revert_change", autoRollbackEnabled: false, maxErrorRateIncreasePct: null, maxConversionDropPct: null, maxLcpIncreaseMs: null, releaseBoundary: null },
            scheduledFor: null,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(radmDecCreate.status).toBe(403);

      const radmExpAnalyze = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/experiments/exp_cheapgeek/analyze", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        env,
        dummyCtx,
      );
      expect(radmExpAnalyze.status).toBe(404);

      const radmExpCreate = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/experiments", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: fx.bizCheapGeek,
            environmentId: "env_cheapgeek",
            decisionId: null,
            name: "Illegal Exp",
            hypothesis: "Hypothesis to test",
            controlVariant: "control",
            treatmentVariants: ["variant_a"],
            allocation: { control: 50, variant_a: 50 },
            primaryMetric: "conversion_rate",
            guardrailMetrics: [],
            baselineMetrics: {},
          }),
        }),
        env,
        dummyCtx,
      );
      expect(radmExpCreate.status).toBe(403);

      const radmKnowledgeGet = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/knowledge?businessId=${fx.bizCheapGeek}`, {
          headers: { cookie: radmCookie },
        }),
        env,
        dummyCtx,
      );
      expect(radmKnowledgeGet.status).toBe(403);

      const radmKnowledgePost = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/knowledge", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: fx.bizCheapGeek,
            scope: "business",
            title: "Illegal Knowledge",
            summary: "Should be blocked",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(radmKnowledgePost.status).toBe(403);

      const radmKnowledgePortfolio = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/knowledge", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: null,
            scope: "portfolio_anonymized",
            title: "Illegal Portfolio Knowledge",
            summary: "Should be blocked",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(radmKnowledgePortfolio.status).toBe(403);

      const radmKnowledgeSupersede = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/knowledge/knw_cheapgeek/supersede", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({
            businessId: fx.bizDispatch,
            scope: "business",
            title: "Overwrite attempt",
            summary: "Should be blocked",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(radmKnowledgeSupersede.status).toBe(404);

      const radmClusters = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/clusters", { headers: { cookie: radmCookie } }),
        env,
        dummyCtx,
      );
      expect(radmClusters.status).toBe(200);
      expect(((await radmClusters.json()) as { clusters: Array<{ id: string }> }).clusters).toEqual([]);

      const radmDelCluster = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/clusters/clu_org_wide", {
          method: "DELETE",
          headers: { cookie: radmCookie },
        }),
        env,
        dummyCtx,
      );
      expect(radmDelCluster.status).toBe(404);

      const radmRun = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/run", {
          method: "POST",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({ businessIds: [fx.bizCheapGeek] }),
        }),
        env,
        dummyCtx,
      );
      expect(radmRun.status).toBe(403);

      const radmCfg = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/config?scopeKind=portfolio", {
          headers: { cookie: radmCookie },
        }),
        env,
        dummyCtx,
      );
      expect(radmCfg.status).toBe(403);

      const radmProvidersPut = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/providers/config", {
          method: "PUT",
          headers: { cookie: radmCookie, "content-type": "application/json" },
          body: JSON.stringify({
            provider: "gemini",
            mode: "mock",
            model: "gemini-2.5-flash",
            dailyCallLimit: 10,
            dailyTokenLimit: 10000,
            dailyCostMicroUsdLimit: 100000,
            timeoutMs: 30000,
            cacheTtlMinutes: 60,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(radmProvidersPut.status).toBe(403);

      // Cross-org user (Org B / Husky) with forged cookies cannot access Org A OCP records.
      for (const path of [
        "/api/ocp/v1/signals/sig_cheapgeek",
        "/api/ocp/v1/investigations/inv_cheapgeek",
        "/api/ocp/v1/decisions/dec_cheapgeek",
        "/api/ocp/v1/experiments/exp_cheapgeek",
      ]) {
        const res = await app.fetch(
          new Request(`https://tavelle.example.com${path}`, { headers: { cookie: orgBCookie } }),
          env,
          dummyCtx,
        );
        expect(res.status).toBe(404);
      }

      const orgBDecList = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/decisions", { headers: { cookie: orgBCookie } }),
        env,
        dummyCtx,
      );
      expect(orgBDecList.status).toBe(200);
      expect(((await orgBDecList.json()) as { decisions: Array<{ id: string }> }).decisions).toEqual([]);
    } finally {
      sqlite.close();
    }
  });
});
