import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  businesses,
  businessModuleConfig,
  memberships,
  organisations,
  pushSubscriptions,
  staffNotifications,
  user,
} from "@tavelle/db";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import { formatFromHeader } from "../src/modules/identity/email.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

const b64url = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("base64url");

async function makeVapidKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = b64url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  return {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: jwk.d!,
    VAPID_SUBJECT: "mailto:alerts@tavelle.test",
  };
}

function makeEnv(d1: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters-00",
    BETTER_AUTH_URL: "https://tavelle.example.com",
    EMAIL_API_KEY: "re_test_key",
    EMAIL_FROM: "Dispatch Sites <alerts@tavelle.test>",
    ...overrides,
  };
}

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext;
  return { ctx, flush: () => Promise.all(pending) };
}

describe("instant website lead alerts (email + high-urgency web push)", () => {
  it("sends email, creates new_lead notification, sends high-urgency VAPID push, enforces tenant isolation, and deduplicates retries", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    const vapid = await makeVapidKeys();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.resend.com/emails")) {
        return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
      }
      if (url.includes("web.push.apple.com")) {
        return new Response(null, { status: 201 });
      }
      return new Response("unexpected", { status: 500 });
    });

    try {
      const orgA = "org_alpha";
      const bizA = "biz_hyperlynx";
      const tokenA = "tok_alpha_1234567890abcdef";
      const ownerA = "usr_owner_a";
      const adminA = "usr_admin_a";
      const orgB = "org_beta";
      const ownerB = "usr_owner_b";

      await db.insert(user).values([
        { id: ownerA, name: "Owner A", email: "owner-a@tavelle.test", emailVerified: true },
        { id: adminA, name: "Admin A", email: "admin-a@tavelle.test", emailVerified: true },
        { id: ownerB, name: "Owner B", email: "owner-b@tavelle.test", emailVerified: true },
      ]);
      await db.insert(organisations).values([
        { id: orgA, name: "Alpha Org", slug: "alpha-org" },
        { id: orgB, name: "Beta Org", slug: "beta-org" },
      ]);
      await db.insert(memberships).values([
        { id: "mem_oa", orgId: orgA, userId: ownerA, role: "owner", status: "active" },
        { id: "mem_aa", orgId: orgA, userId: adminA, role: "admin", status: "active" },
        { id: "mem_ob", orgId: orgB, userId: ownerB, role: "owner", status: "active" },
      ]);
      await db.insert(businesses).values({
        id: bizA,
        orgId: orgA,
        name: "HyperLynx",
        slug: "hyperlynx",
        kind: "service",
        inboundLeadToken: tokenA,
      });
      await db.insert(businessModuleConfig).values({
        id: "mod_crm_a",
        orgId: orgA,
        businessId: bizA,
        moduleKey: "crm",
        enabled: true,
      });
      await db.insert(pushSubscriptions).values([
        {
          id: "sub_owner_a",
          userId: ownerA,
          endpoint: "https://web.push.apple.com/owner-a-device",
          p256dh: "k",
          auth: "a",
        },
        {
          id: "sub_owner_b",
          userId: ownerB,
          endpoint: "https://web.push.apple.com/owner-b-device",
          p256dh: "k",
          auth: "a",
        },
      ]);

      const env = makeEnv(d1, vapid);
      const payload = JSON.stringify({
        name: "Taylor Prospect",
        contactName: "Taylor Prospect",
        email: "taylor@prospect.test",
        externalId: "HLX-LIVE-001",
        leadKind: "enquiry",
        wants: "TAP pilot enquiry",
      });

      const first = makeCtx();
      const res1 = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${tokenA}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload,
        }),
        env,
        first.ctx,
      );
      expect(res1.status).toBe(201);
      await first.flush();

      // Email sent to Org A owner & admin only.
      const emailCalls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).includes("api.resend.com/emails"),
      );
      expect(emailCalls).toHaveLength(2);
      const emailBodies = emailCalls.map(([, init]) => JSON.parse(String(init?.body ?? "{}")));
      expect(emailBodies.map((b) => b.to[0]).sort()).toEqual([
        "admin-a@tavelle.test",
        "owner-a@tavelle.test",
      ]);
      expect(emailBodies[0].subject).toBe("[HyperLynx] New website enquiry: Taylor Prospect");
      expect(emailBodies[0].from).toBe("HyperLynx via Tavelle <alerts@tavelle.test>");
      expect(emailBodies[0].from).not.toContain("Dispatch Sites");

      // Staff notifications created for Org A owner & admin only (not Org B).
      const notifs = await db.select().from(staffNotifications).all();
      expect(notifs).toHaveLength(2);
      expect(notifs.map((n) => n.userId).sort()).toEqual([adminA, ownerA]);
      for (const n of notifs) {
        expect(n.kind).toBe("new_lead");
        expect(n.title).toBe("[HyperLynx] New website enquiry: Taylor Prospect");
        expect(n.body).toContain("HLX-LIVE-001");
        expect(n.body).toContain("TAP pilot enquiry");
        expect(n.orgId).toBe(orgA);
        expect(n.businessId).toBe(bizA);
      }
      const ownerNotif = notifs.find((n) => n.userId === ownerA);
      expect(ownerNotif?.pushedAt).not.toBeNull();

      // VAPID-signed high-urgency push sent ONLY to Org A subscribed device.
      const pushCalls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).includes("web.push.apple.com"),
      );
      expect(pushCalls).toHaveLength(1);
      expect(String(pushCalls[0]![0])).toBe("https://web.push.apple.com/owner-a-device");
      const pushHeaders = new Headers(pushCalls[0]![1]?.headers);
      expect(pushHeaders.get("authorization")).toMatch(/^vapid t=/);
      expect(pushHeaders.get("urgency")).toBe("high");

      // Duplicate retry returns 200 and sends ZERO extra email or push calls.
      const retry = makeCtx();
      const res2 = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${tokenA}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload,
        }),
        env,
        retry.ctx,
      );
      expect(res2.status).toBe(200);
      expect(await res2.json()).toMatchObject({ duplicate: true });
      await retry.flush();

      expect(
        fetchSpy.mock.calls.filter(([url]) => String(url).includes("api.resend.com/emails")),
      ).toHaveLength(2);
      expect(
        fetchSpy.mock.calls.filter(([url]) => String(url).includes("web.push.apple.com")),
      ).toHaveLength(1);
      expect(
        await db.select().from(staffNotifications).where(eq(staffNotifications.orgId, orgB)).all(),
      ).toHaveLength(0);
    } finally {
      vi.restoreAllMocks();
      sqlite.close();
    }
  });

  it("supports POST /api/notifications/push/test with accurate push & email counts", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    const vapid = await makeVapidKeys();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.resend.com/emails")) {
        return new Response(JSON.stringify({ id: "email_test" }), { status: 200 });
      }
      if (url.includes("web.push.apple.com")) {
        return new Response(null, { status: 201 });
      }
      return new Response("unexpected", { status: 500 });
    });

    try {
      const orgId = "org_test";
      const bizId = "biz_test";
      const userId = "usr_test";

      await db.insert(user).values({
        id: userId,
        name: "Founder",
        email: "founder@tavelle.test",
        emailVerified: true,
      });
      await db.insert(organisations).values({ id: orgId, name: "Founder Org", slug: "founder-org" });
      await db.insert(memberships).values({
        id: "mem_f",
        orgId,
        userId,
        role: "owner",
        status: "active",
      });
      await db.insert(businesses).values({
        id: bizId,
        orgId,
        name: "HyperLynx",
        slug: "hyperlynx",
        kind: "service",
      });
      await db.insert(pushSubscriptions).values({
        id: "sub_f",
        userId,
        endpoint: "https://web.push.apple.com/founder-iphone",
        p256dh: "k",
        auth: "a",
      });

      const env = makeEnv(d1, {
        ...vapid,
        ENVIRONMENT: "development",
        DEV_AUTH_BYPASS: "1",
        DEV_AUTH_EMAIL: "founder@tavelle.test",
      });

      const ctx = makeCtx();
      const res = await app.fetch(
        new Request("http://127.0.0.1:5173/api/notifications/push/test", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: `${ACTIVE_ORG_COOKIE}=${orgId}; ${ACTIVE_BUSINESS_COOKIE}=${bizId}`,
          },
          body: JSON.stringify({ includeEmail: true }),
        }),
        env,
        ctx.ctx,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        vapidConfigured: boolean;
        subscriptions: number;
        pushed: number;
        emailed: boolean;
        notificationId: string | null;
      };
      expect(body).toMatchObject({
        ok: true,
        vapidConfigured: true,
        subscriptions: 1,
        pushed: 1,
        emailed: true,
      });
      expect(body.notificationId).toBeTruthy();

      const pushCalls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).includes("web.push.apple.com"),
      );
      expect(pushCalls).toHaveLength(1);
      expect(new Headers(pushCalls[0]![1]?.headers).get("urgency")).toBe("high");

      const emailCalls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).includes("api.resend.com/emails"),
      );
      expect(emailCalls).toHaveLength(1);
      const sentEmail = JSON.parse(String(emailCalls[0]![1]?.body ?? "{}"));
      expect(sentEmail.from).toBe("HyperLynx via Tavelle <alerts@tavelle.test>");
      expect(sentEmail.from).not.toContain("Dispatch Sites");
    } finally {
      vi.restoreAllMocks();
      sqlite.close();
    }
  });

  it("rewrites /portal.webmanifest to /app.webmanifest for /app HTML responses only", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const assets = {
        async fetch() {
          return new Response(
            '<!doctype html><html><head><link rel="manifest" id="app-manifest" href="/portal.webmanifest" /></head></html>',
            {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8", "content-length": "109" },
            },
          );
        },
      } as unknown as Fetcher;

      const env = makeEnv(d1, { ASSETS: assets });
      const appRes = await app.fetch(
        new Request("https://tavelle.example.com/app"),
        env,
        makeCtx().ctx,
      );
      expect(appRes.status).toBe(200);
      expect(await appRes.text()).toContain('href="/app.webmanifest"');

      const appSubRes = await app.fetch(
        new Request("https://tavelle.example.com/app/customers/123"),
        env,
        makeCtx().ctx,
      );
      expect(appSubRes.status).toBe(200);
      expect(await appSubRes.text()).toContain('href="/app.webmanifest"');

      const portalRes = await app.fetch(
        new Request("https://tavelle.example.com/portal"),
        env,
        makeCtx().ctx,
      );
      expect(portalRes.status).toBe(200);
      expect(await portalRes.text()).toContain('href="/portal.webmanifest"');
    } finally {
      sqlite.close();
    }
  });
});

describe("formatFromHeader", () => {
  it("replaces display name while preserving the verified sending address", () => {
    expect(
      formatFromHeader("Dispatch Sites <alerts@tavelle.test>", "Husky Tech Repairs via Tavelle"),
    ).toBe("Husky Tech Repairs via Tavelle <alerts@tavelle.test>");
  });

  it("handles bare email EMAIL_FROM values", () => {
    expect(formatFromHeader("alerts@tavelle.test", "Husky Tech Repairs")).toBe(
      "Husky Tech Repairs <alerts@tavelle.test>",
    );
  });

  it("returns baseFrom unchanged when fromName is missing or blank", () => {
    expect(formatFromHeader("Dispatch Sites <alerts@tavelle.test>")).toBe(
      "Dispatch Sites <alerts@tavelle.test>",
    );
    expect(formatFromHeader("Dispatch Sites <alerts@tavelle.test>", "   \r\n  ")).toBe(
      "Dispatch Sites <alerts@tavelle.test>",
    );
  });

  it("sanitizes CRLF/angle brackets and quotes RFC 5322 specials", () => {
    expect(formatFromHeader("Dispatch Sites <alerts@tavelle.test>", "Acme\r\n<Evil> \"Co\"")).toBe(
      "Acme Evil Co <alerts@tavelle.test>",
    );
    expect(formatFromHeader("Dispatch Sites <alerts@tavelle.test>", "Smith, Jones (AU)")).toBe(
      '"Smith, Jones (AU)" <alerts@tavelle.test>',
    );
  });
});
