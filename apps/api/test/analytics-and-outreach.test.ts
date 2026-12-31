import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  activityEvents,
  businessModuleConfig,
  businesses,
  clients,
  contacts,
  memberships,
  organisations,
  outreachMessages,
  user,
} from "@tavelle/db";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters-00",
    BETTER_AUTH_URL: "https://tavelle.example.com",
    ENVIRONMENT: "development",
    DEV_AUTH_BYPASS: "1",
    DEV_AUTH_EMAIL: "owner@tavelle.test",
    ...overrides,
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

async function seedTwoBusinesses(db: ReturnType<typeof createMigratedTestDb>["db"]) {
  await db.insert(user).values({
    id: "usr_1",
    name: "Owner",
    email: "owner@tavelle.test",
    emailVerified: true,
  });
  await db.insert(organisations).values({ id: "org_1", name: "Org 1", slug: "org-1" });
  await db.insert(memberships).values({
    id: "mem_1",
    orgId: "org_1",
    userId: "usr_1",
    role: "owner",
    status: "active",
  });
  await db.insert(businesses).values([
    {
      id: "biz_a",
      orgId: "org_1",
      name: "Husky Tech Repairs",
      slug: "husky",
      kind: "service",
      inboundLeadToken: "lead_token_secret_1234567890",
      analyticsKey: "tvl_an_public_write_key_123456",
    },
    {
      id: "biz_b",
      orgId: "org_1",
      name: "Other Biz",
      slug: "other",
      kind: "service",
    },
  ]);
  await db.insert(businessModuleConfig).values([
    { id: "m_a_crm", orgId: "org_1", businessId: "biz_a", moduleKey: "crm", enabled: true },
    { id: "m_b_crm", orgId: "org_1", businessId: "biz_b", moduleKey: "crm", enabled: true },
  ]);
  await db.insert(clients).values([
    { id: "cli_a", orgId: "org_1", businessId: "biz_a", name: "Jordan Lee", status: "prospect" },
    { id: "cli_b", orgId: "org_1", businessId: "biz_b", name: "Other Lead", status: "prospect" },
  ]);
  await db.insert(contacts).values({
    id: "con_a",
    orgId: "org_1",
    businessId: "biz_a",
    clientId: "cli_a",
    name: "Jordan Lee",
    email: "jordan@example.com",
    phone: "0412 345 678",
    isPrimary: true,
  });
}

describe("website analytics collection & summary", () => {
  it("accepts write-only beacon events, separates lead token, classifies referrers, and isolates businesses", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    try {
      await seedTwoBusinesses(db);
      const env = makeEnv(d1);

      // Private lead webhook token MUST NOT work on the public analytics collector.
      const badKey = await app.fetch(
        new Request("http://127.0.0.1:5173/api/collect/lead_token_secret_1234567890", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: JSON.stringify({ type: "pageview", path: "/" }),
        }),
        env,
        dummyCtx,
      );
      expect(badKey.status).toBe(404);

      // SendBeacon-style text/plain payloads with separate analytics_key succeed.
      const events = [
        {
          type: "pageview",
          path: "/repair/phones?utm_source=test",
          visitId: "visit_abc12345",
          referrer: "https://www.google.com/search?q=phone+repair+brisbane",
        },
        {
          type: "pageview",
          path: "/book/",
          visitId: "visit_abc12345",
          referrer: "https://www.huskytechrepairs.com.au/repair/phones",
        },
        { type: "call_click", path: "/repair/phones", visitId: "visit_abc12345" },
        { type: "booking_submitted", path: "/book/done", visitId: "visit_abc12345" },
      ];
      for (const ev of events) {
        const res = await app.fetch(
          new Request("http://127.0.0.1:5173/api/collect/tvl_an_public_write_key_123456", {
            method: "POST",
            headers: {
              "content-type": "text/plain",
              origin: "https://www.huskytechrepairs.com.au",
            },
            body: JSON.stringify(ev),
          }),
          env,
          dummyCtx,
        );
        expect(res.status).toBe(202);
      }

      const summaryRes = await app.fetch(
        new Request("http://127.0.0.1:5173/api/analytics/website?days=30", {
          headers: {
            cookie: `${ACTIVE_ORG_COOKIE}=org_1; ${ACTIVE_BUSINESS_COOKIE}=biz_a`,
          },
        }),
        env,
        dummyCtx,
      );
      expect(summaryRes.status).toBe(200);
      const summary = (await summaryRes.json()) as {
        analyticsEnabled: boolean;
        totals: {
          pageViews: number;
          estimatedVisits: number;
          bookings: number;
          enquiries: number;
          callClicks: number;
          conversionRate: number | null;
        };
        topPages: Array<{ path: string; views: number }>;
        sources: Array<{ host: string; channel: string; views: number }>;
      };
      expect(summary.analyticsEnabled).toBe(true);
      expect(summary.totals).toMatchObject({
        pageViews: 2,
        estimatedVisits: 1,
        bookings: 1,
        enquiries: 0,
        callClicks: 1,
        conversionRate: 100,
      });
      expect(summary.topPages.map((p) => p.path)).toEqual(["/repair/phones", "/book"]);
      expect(summary.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ host: "google.com", channel: "organic", views: 1 }),
          expect.objectContaining({ host: "direct", channel: "direct", views: 1 }),
        ]),
      );

      // Business B must see zero events.
      const otherRes = await app.fetch(
        new Request("http://127.0.0.1:5173/api/analytics/website?days=30", {
          headers: {
            cookie: `${ACTIVE_ORG_COOKIE}=org_1; ${ACTIVE_BUSINESS_COOKIE}=biz_b`,
          },
        }),
        env,
        dummyCtx,
      );
      const other = (await otherRes.json()) as { totals: { pageViews: number } };
      expect(other.totals.pageViews).toBe(0);
    } finally {
      sqlite.close();
    }
  });
});

describe("outreach templates & manual SMS/email history", () => {
  it("seeds default templates, supports CRUD, sends SMS/email, logs history, and isolates tenants", async () => {
    const { sqlite, d1, db } = createMigratedTestDb();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.twilio.com")) {
        return new Response(JSON.stringify({ sid: "SM_OUT_1" }), { status: 201 });
      }
      if (url.includes("api.resend.com")) {
        return new Response(JSON.stringify({ id: "em_out_1" }), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    });

    try {
      await seedTwoBusinesses(db);
      const env = makeEnv(d1, {
        TWILIO_ACCOUNT_SID: "AC_TEST",
        TWILIO_AUTH_TOKEN: "tok",
        TWILIO_FROM: "+61400000000",
        EMAIL_API_KEY: "re_test",
        EMAIL_FROM: "Husky <team@husky.test>",
      });
      const cookieA = `${ACTIVE_ORG_COOKIE}=org_1; ${ACTIVE_BUSINESS_COOKIE}=biz_a`;
      const cookieB = `${ACTIVE_ORG_COOKIE}=org_1; ${ACTIVE_BUSINESS_COOKIE}=biz_b`;

      // Default templates seeded on first list.
      const listRes = await app.fetch(
        new Request("http://127.0.0.1:5173/api/outreach/templates", {
          headers: { cookie: cookieA },
        }),
        env,
        dummyCtx,
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { templates: Array<{ id: string; name: string }> };
      expect(listBody.templates.length).toBe(4);

      // Send manual SMS.
      const smsRes = await app.fetch(
        new Request("http://127.0.0.1:5173/api/customers/cli_a/outreach/send", {
          method: "POST",
          headers: { cookie: cookieA, "content-type": "application/json" },
          body: JSON.stringify({
            channel: "sms",
            recipient: "0412 345 678",
            templateId: listBody.templates[0]!.id,
            body: "Hi Jordan, your device is ready!",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(smsRes.status).toBe(201);
      expect(await smsRes.json()).toMatchObject({ deliveryStatus: "sent" });

      // Send manual Email.
      const emailRes = await app.fetch(
        new Request("http://127.0.0.1:5173/api/customers/cli_a/outreach/send", {
          method: "POST",
          headers: { cookie: cookieA, "content-type": "application/json" },
          body: JSON.stringify({
            channel: "email",
            recipient: "jordan@example.com",
            subject: "Update on your repair",
            body: "All fixed and ready for handover.",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(emailRes.status).toBe(201);
      expect(await emailRes.json()).toMatchObject({ deliveryStatus: "sent" });

      // Verify both messages logged + activity emitted.
      const logged = await db
        .select()
        .from(outreachMessages)
        .where(eq(outreachMessages.clientId, "cli_a"))
        .all();
      expect(logged).toHaveLength(2);
      const acts = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.action, "outreach.send"))
        .all();
      expect(acts).toHaveLength(2);

      // Business B cannot read Business A's customer outreach history.
      const crossRes = await app.fetch(
        new Request("http://127.0.0.1:5173/api/customers/cli_a/outreach", {
          headers: { cookie: cookieB },
        }),
        env,
        dummyCtx,
      );
      expect(crossRes.status).toBe(404);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      sqlite.close();
    }
  });
});
