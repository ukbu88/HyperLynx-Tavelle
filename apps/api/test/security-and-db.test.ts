import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  activityEvents,
  businesses,
  businessModuleConfig,
  clientNotes,
  clients,
  customerInvoices,
  customerMessages,
  intelligenceSessions,
  memberships,
  organisations,
  rateLimits,
  tasks,
  user,
} from "@tavelle/db";
import type { IntelligenceUiAction } from "@tavelle/contracts";
import { ROLE_PERMISSIONS } from "@tavelle/contracts";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { pruneExpiredRateLimits } from "../src/lib/db.js";
import { checkRateLimit } from "../src/middleware/rate-limit.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import type { ResolvedIntelligenceContext } from "../src/modules/intelligence/context.js";
import { INTELLIGENCE_TOOLS, isToolAuthorised } from "../src/modules/intelligence/tools.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters-00",
    BETTER_AUTH_URL: "https://tavelle.example.com",
    ...overrides,
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

describe("database migrations & schema integrity", () => {
  it("applies every migration 0000-0033 cleanly with foreign keys enabled", () => {
    const { sqlite, appliedMigrations } = createMigratedTestDb();
    try {
      expect(appliedMigrations.length).toBeGreaterThanOrEqual(34);
      expect(appliedMigrations.some((t) => t.startsWith("0033_"))).toBe(true);

      const tables = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const names = new Set(tables.map((t) => t.name));

      for (const expected of [
        "organisations",
        "businesses",
        "rate_limits",
        "intelligence_sessions",
        "clients",
        "customer_signoffs",
        "repair_records",
        "repair_media",
        "content_items",
        "website_connections",
        "publications",
        "website_events",
        "outreach_templates",
        "outreach_messages",
      ]) {
        expect(names.has(expected)).toBe(true);
      }
    } finally {
      sqlite.close();
    }
  });
});

describe("security headers middleware", () => {
  it("sets baseline security headers and HSTS in production", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const res = await app.fetch(
        new Request("https://tavelle.example.com/api/health"),
        makeEnv(d1),
        dummyCtx,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("strict-transport-security")).toBe(
        "max-age=31536000; includeSubDomains",
      );
    } finally {
      sqlite.close();
    }
  });
});

describe("D1 rate limiting & cleanup", () => {
  it("enforces fixed-window limits on inbound lead endpoints and prunes expired rows", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const url = "https://tavelle.example.com/api/inbound/leads/0123456789abcdef0123456789abcdef";

      for (let i = 1; i <= 20; i += 1) {
        const res = await app.fetch(
          new Request(url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "cf-connecting-ip": "203.0.113.10",
            },
            body: JSON.stringify({ name: "Test Lead" }),
          }),
          env,
          dummyCtx,
        );
        // Token does not exist so route returns 404, but rate-limit counter still increments.
        expect(res.status).toBe(404);
        expect(res.headers.get("x-ratelimit-limit")).toBe("20");
      }

      const blocked = await app.fetch(
        new Request(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.10",
          },
          body: JSON.stringify({ name: "Test Lead" }),
        }),
        env,
        dummyCtx,
      );
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      expect(blocked.headers.get("x-ratelimit-remaining")).toBe("0");

      // Insert an already-expired rate-limit row and confirm prune removes only expired rows.
      const now = Date.now();
      await checkRateLimit(d1, {
        key: "unit:expired",
        limit: 5,
        windowMs: 1000,
        nowMs: now - 10_000,
      });
      await pruneExpiredRateLimits(db, now);

      const remaining = await db.select().from(rateLimits).all();
      expect(remaining.some((r) => r.key === "unit:expired")).toBe(false);
      expect(remaining.some((r) => r.key === "inbound:203.0.113.10")).toBe(true);
    } finally {
      sqlite.close();
    }
  });
});

describe("cross-business isolation & inbound webhook actor selection", () => {
  it("isolates intelligence sessions by active businessId", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const userId = "usr_1";
      const orgId = "org_1";
      const bizA = "biz_a";
      const bizB = "biz_b";
      const sessId = "sess_a";

      await db.insert(user).values({
        id: userId,
        name: "Staff User",
        email: "staff@tavelle.test",
        emailVerified: true,
      });
      await db.insert(organisations).values({ id: orgId, name: "Org 1", slug: "org-1" });
      await db.insert(memberships).values({
        id: "mem_1",
        orgId,
        userId,
        role: "owner",
        status: "active",
      });
      await db.insert(businesses).values([
        { id: bizA, orgId, name: "Alpha", slug: "alpha", kind: "service" },
        { id: bizB, orgId, name: "Beta", slug: "beta", kind: "service" },
      ]);
      await db.insert(intelligenceSessions).values({
        id: sessId,
        orgId,
        businessId: bizA,
        userId,
        title: "Alpha-only session",
      });

      const env = makeEnv(d1, {
        ENVIRONMENT: "development",
        DEV_AUTH_BYPASS: "1",
        DEV_AUTH_EMAIL: "staff@tavelle.test",
      });

      const resWrongBiz = await app.fetch(
        new Request(`http://127.0.0.1:5173/api/intelligence/sessions/${sessId}`, {
          headers: {
            cookie: `${ACTIVE_ORG_COOKIE}=${orgId}; ${ACTIVE_BUSINESS_COOKIE}=${bizB}`,
          },
        }),
        env,
        dummyCtx,
      );
      expect(resWrongBiz.status).toBe(404);

      const resRightBiz = await app.fetch(
        new Request(`http://127.0.0.1:5173/api/intelligence/sessions/${sessId}`, {
          headers: {
            cookie: `${ACTIVE_ORG_COOKIE}=${orgId}; ${ACTIVE_BUSINESS_COOKIE}=${bizA}`,
          },
        }),
        env,
        dummyCtx,
      );
      expect(resRightBiz.status).toBe(200);
      const body = (await resRightBiz.json()) as { session: { id: string; title: string } };
      expect(body.session.id).toBe(sessId);
    } finally {
      sqlite.close();
    }
  });

  it("attributes inbound lead webhook activity to an owner rather than a viewer", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const orgId = "org_lead";
      const bizId = "biz_lead";
      const viewerId = "usr_viewer";
      const ownerId = "usr_owner";
      const token = "lead_tok_1234567890abcdef";

      await db.insert(user).values([
        { id: viewerId, name: "Viewer", email: "viewer@tavelle.test", emailVerified: true },
        { id: ownerId, name: "Owner", email: "owner@tavelle.test", emailVerified: true },
      ]);
      await db.insert(organisations).values({ id: orgId, name: "Lead Org", slug: "lead-org" });
      // Insert viewer first so a naive `.get()` without role filtering would have picked viewer.
      await db.insert(memberships).values([
        { id: "mem_v", orgId, userId: viewerId, role: "viewer", status: "active" },
        { id: "mem_o", orgId, userId: ownerId, role: "owner", status: "active" },
      ]);
      await db.insert(businesses).values({
        id: bizId,
        orgId,
        name: "Lead Biz",
        slug: "lead-biz",
        kind: "service",
        inboundLeadToken: token,
      });
      await db.insert(businessModuleConfig).values({
        id: "mod_crm",
        orgId,
        businessId: bizId,
        moduleKey: "crm",
        enabled: true,
      });

      const res = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${token}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Acme Repairs",
            contactName: "Sam",
            email: "sam@acme.test",
          }),
        }),
        makeEnv(d1),
        dummyCtx,
      );
      expect(res.status).toBe(201);

      const events = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.businessId, bizId))
        .all();
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.actorUserId === ownerId)).toBe(true);
    } finally {
      sqlite.close();
    }
  });

  it("sends one Twilio SMS to the business phone on booking_request and skips duplicate replays", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ sid: "SM123" }), { status: 201 }),
    );
    try {
      const orgId = "org_sms";
      const bizId = "biz_sms";
      const ownerId = "usr_sms_owner";
      const token = "sms_tok_1234567890abcdef123456";

      await db.insert(user).values({
        id: ownerId,
        name: "Owner",
        email: "team@huskytechrepairs.com.au",
        emailVerified: true,
      });
      await db.insert(organisations).values({ id: orgId, name: "Husky", slug: "husky" });
      await db.insert(memberships).values({
        id: "mem_sms",
        orgId,
        userId: ownerId,
        role: "owner",
        status: "active",
      });
      await db.insert(businesses).values({
        id: bizId,
        orgId,
        name: "Husky Tech Repairs",
        slug: "husky-tech-repairs",
        kind: "service",
        inboundLeadToken: token,
      });
      await db.insert(businessModuleConfig).values([
        {
          id: "mod_sms_crm",
          orgId,
          businessId: bizId,
          moduleKey: "crm",
          enabled: true,
        },
        {
          id: "mod_sms_portal",
          orgId,
          businessId: bizId,
          moduleKey: "portal",
          enabled: false,
          settings: JSON.stringify({
            issuer: {
              tradingName: "Husky Tech Repairs",
              email: "team@huskytechrepairs.com.au",
              phone: "0404 406 644",
            },
          }),
        },
      ]);

      const waitUntilPromises: Promise<unknown>[] = [];
      const ctx = {
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(p);
        },
        passThroughOnException() {},
      } as unknown as ExecutionContext;

      const env = makeEnv(d1, {
        TWILIO_ACCOUNT_SID: "AC_TEST_SID",
        TWILIO_AUTH_TOKEN: "test-auth-token",
        TWILIO_FROM: "+61400000000",
      });

      const payload = JSON.stringify({
        name: "Jordan Lee",
        contactName: "Jordan Lee",
        email: "jordan@example.com",
        phone: "0412345678",
        externalId: "HUS-001042",
        leadKind: "booking_request",
        wants: "Apple iPhone 15 — screen-cracked",
        deviceSummary: "Apple iPhone 15",
      });

      const res1 = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${token}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload,
        }),
        env,
        ctx,
      );
      expect(res1.status).toBe(201);
      await Promise.all(waitUntilPromises);

      const twilioCalls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).includes("api.twilio.com"),
      );
      expect(twilioCalls).toHaveLength(1);
      const formBody = new URLSearchParams(String(twilioCalls[0]?.[1]?.body ?? ""));
      expect(formBody.get("To")).toBe("+61404406644");
      expect(formBody.get("Body")).toContain("New booking request: Jordan Lee");
      expect(formBody.get("Body")).toContain("HUS-001042");
      expect(formBody.get("Body")).toContain("Apple iPhone 15 — screen-cracked");
      expect(formBody.get("Body")).toContain("0412345678");
      expect(formBody.get("Body")).toContain("/app/customers/");

      // Replaying the same externalId must return 200 duplicate without sending a second SMS.
      const res2 = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${token}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload,
        }),
        env,
        ctx,
      );
      expect(res2.status).toBe(200);
      expect(await res2.json()).toMatchObject({ duplicate: true });
      await Promise.all(waitUntilPromises);
      expect(
        fetchSpy.mock.calls.filter(([url]) => String(url).includes("api.twilio.com")),
      ).toHaveLength(1);
    } finally {
      vi.restoreAllMocks();
      sqlite.close();
    }
  });
});

describe("Tavelle Intelligence ui_focus_record & ui_stage_draft DB integration", () => {
  it("focuses an active-business invoice, rejects cross-business and member access, and stages drafts without mutating D1", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const orgId = "org_intel";
      const bizA = "biz_intel_a";
      const bizB = "biz_intel_b";
      const custA = "cust_intel_a";
      const custB = "cust_intel_b";
      const invA = "inv_intel_a";
      const invB = "inv_intel_b";
      const userId = "usr_intel";

      await db.insert(user).values({
        id: userId,
        name: "Owner",
        email: "owner@intel.test",
        emailVerified: true,
      });
      await db.insert(organisations).values({ id: orgId, name: "Intel Org", slug: "intel-org" });
      await db.insert(businesses).values([
        { id: bizA, orgId, name: "Biz A", slug: "biz-a", kind: "service" },
        { id: bizB, orgId, name: "Biz B", slug: "biz-b", kind: "service" },
      ]);
      await db.insert(clients).values([
        { id: custA, orgId, businessId: bizA, name: "Harbourline" },
        { id: custB, orgId, businessId: bizB, name: "Other Co" },
      ]);
      await db.insert(customerInvoices).values([
        {
          id: invA,
          orgId,
          businessId: bizA,
          clientId: custA,
          number: "INV-001",
          amountCents: 260000,
          issuedOn: "2026-12-01",
          dueOn: "2026-12-10",
        },
        {
          id: invB,
          orgId,
          businessId: bizB,
          clientId: custB,
          number: "INV-002",
          amountCents: 150000,
          issuedOn: "2026-12-01",
          dueOn: "2026-12-10",
        },
      ]);

      const focusTool = INTELLIGENCE_TOOLS.find((t) => t.name === "ui_focus_record")!;
      const stageTool = INTELLIGENCE_TOOLS.find((t) => t.name === "ui_stage_draft")!;

      const ownerCtx: ResolvedIntelligenceContext = {
        orgId,
        orgName: "Intel Org",
        businessId: bizA,
        businessName: "Biz A",
        businessKind: "service",
        enabledModules: ["crm", "tasks", "portal", "financials"],
        user: { id: userId, name: "Owner", email: "owner@intel.test", emailVerified: true },
        role: "owner",
        permissions: ROLE_PERMISSIONS.owner,
        today: "2026-12-18",
        ui: { pathname: "/app", env: "business" },
        activeCustomer: null,
        activePage: null,
        activeTab: null,
        activeFilter: null,
        focusedRecord: null,
      };
      const memberCtx: ResolvedIntelligenceContext = {
        ...ownerCtx,
        role: "member",
        permissions: ROLE_PERMISSIONS.member,
      };

      // 1. Valid invoice in active business succeeds and emits focus_record action.
      const actions: IntelligenceUiAction[] = [];
      const focusOk = await focusTool.execute(
        { kind: "invoice", id: invA, label: "Focus INV-001" },
        { db, ctx: ownerCtx, addCitation: () => {}, addUiAction: (a) => actions.push(a) },
      );
      expect(focusOk).toEqual({
        ok: true,
        focused: {
          kind: "invoice",
          id: invA,
          to: `/app/customers/${custA}?tab=billing`,
        },
      });
      expect(actions).toEqual([
        {
          type: "focus_record",
          kind: "invoice",
          id: invA,
          to: `/app/customers/${custA}?tab=billing`,
          label: "Focus INV-001",
        },
      ]);

      // 2. Cross-business invoice is rejected without emitting a UI action.
      const crossActions: IntelligenceUiAction[] = [];
      const focusCross = await focusTool.execute(
        { kind: "invoice", id: invB },
        { db, ctx: ownerCtx, addCitation: () => {}, addUiAction: (a) => crossActions.push(a) },
      );
      expect(focusCross).toHaveProperty("error");
      expect(crossActions).toEqual([]);

      // 3. Member role cannot focus an invoice (finance:manage required).
      const memberActions: IntelligenceUiAction[] = [];
      const focusMember = await focusTool.execute(
        { kind: "invoice", id: invA },
        { db, ctx: memberCtx, addCitation: () => {}, addUiAction: (a) => memberActions.push(a) },
      );
      expect(focusMember).toHaveProperty("error");
      expect(memberActions).toEqual([]);

      // 4. ui_stage_draft emits stage_draft without mutating D1.
      const stagedActions: IntelligenceUiAction[] = [];
      expect(isToolAuthorised(stageTool, ownerCtx)).toBe(true);
      const stageOk = await stageTool.execute(
        {
          draftKind: "client_message",
          customerId: custA,
          body: "Hi Harbourline, following up on INV-001.",
          label: "Draft follow-up message",
        },
        { db, ctx: ownerCtx, addCitation: () => {}, addUiAction: (a) => stagedActions.push(a) },
      );
      expect(stageOk).toEqual({
        ok: true,
        staged: "client_message",
        requiresUserConfirmation: true,
      });
      expect(stagedActions).toEqual([
        {
          type: "stage_draft",
          draftKind: "client_message",
          customerId: custA,
          customerName: "Harbourline",
          body: "Hi Harbourline, following up on INV-001.",
          label: "Draft follow-up message",
        },
      ]);

      expect(await db.select().from(tasks).all()).toHaveLength(0);
      expect(await db.select().from(clientNotes).all()).toHaveLength(0);
      expect(await db.select().from(customerMessages).all()).toHaveLength(0);

      // 5. Cross-business customerId on ui_stage_draft is rejected.
      const crossStageActions: IntelligenceUiAction[] = [];
      const stageCross = await stageTool.execute(
        {
          draftKind: "client_note",
          customerId: custB,
          body: "Should fail",
        },
        { db, ctx: ownerCtx, addCitation: () => {}, addUiAction: (a) => crossStageActions.push(a) },
      );
      expect(stageCross).toHaveProperty("error");
      expect(crossStageActions).toEqual([]);
    } finally {
      sqlite.close();
    }
  });

  it("decrypts secrets encrypted with legacy BETTER_AUTH_SECRET after CONNECTOR_SECRET_KEY is configured", async () => {
    const { encryptOcpSecret } = await import("@hyperlynx/ocp-host");
    const { createTavelleOcpHost } = await import("../src/ocp/adapter/d1-storage.js");
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      const legacyKey = "legacy-better-auth-secret-32-chars-min";
      const newKey = "dedicated-connector-secret-key-32-chars";
      const ciphertext = await encryptOcpSecret("ocp_hs_legacy_test_value", legacyKey);

      const host = createTavelleOcpHost(db, {
        ...makeEnv(d1),
        BETTER_AUTH_SECRET: legacyKey,
        CONNECTOR_SECRET_KEY: newKey,
      });

      const decrypted = await host.deps.secrets.decrypt(ciphertext);
      expect(decrypted).toBe("ocp_hs_legacy_test_value");

      const newCipher = await host.deps.secrets.encrypt("ocp_hs_new_value");
      expect(await host.deps.secrets.decrypt(newCipher)).toBe("ocp_hs_new_value");
    } finally {
      sqlite.close();
    }
  });
});
