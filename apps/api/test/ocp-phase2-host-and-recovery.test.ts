import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  businesses,
  businessModuleConfig,
  clients,
  createDb,
  memberships,
  ocpEnvironments,
  ocpEventsRaw,
  ocpLeadAttributions,
  ocpSessions,
  opportunities,
  organisations,
  pipelines,
  pipelineStages,
  user,
} from "@tavelle/db";
import { OCP_PROTOCOL_VERSION } from "@hyperlynx/ocp-contracts";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "phase2-test-secret-with-at-least-32-chars",
    BETTER_AUTH_URL: "https://tavelle.example.com",
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

describe("OCP Phase 02A: @hyperlynx/ocp-host adapter & attribution retry recovery", () => {
  it("recovers missing attribution on duplicate externalId retries with zero duplicate CRM rows", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const db = createDb(d1);
      const now = new Date();
      const orgId = "org_rec";
      const bizId = "biz_rec";
      const leadToken = "tvl_lead_recovery_1234567890";
      const ingestKey = "ocp_pub_recovery_1234567890";
      const siteKey = "ocp_site_recovery_001";

      await db.insert(organisations).values({
        id: orgId,
        name: "Recovery Org",
        slug: "recovery-org",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(user).values({
        id: "usr_rec",
        name: "Owner",
        email: "owner@rec.test",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(memberships).values({
        id: "mem_rec",
        orgId,
        userId: "usr_rec",
        role: "owner",
        status: "active",
        createdAt: now,
      });
      await db.insert(businesses).values({
        id: bizId,
        orgId,
        name: "Recovery Biz",
        slug: "recovery-biz",
        status: "active",
        kind: "service",
        inboundLeadToken: leadToken,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(businessModuleConfig).values([
        { id: "bm_rec_crm", orgId, businessId: bizId, moduleKey: "crm", enabled: true, updatedAt: now },
        { id: "bm_rec_sales", orgId, businessId: bizId, moduleKey: "sales", enabled: true, updatedAt: now },
      ]);
      await db.insert(pipelines).values({
        id: "pipe_rec",
        orgId,
        businessId: bizId,
        name: "Default",
        position: 0,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(pipelineStages).values({
        id: "stage_rec",
        orgId,
        businessId: bizId,
        pipelineId: "pipe_rec",
        name: "New",
        position: 0,
        createdAt: now,
      });
      await db.insert(ocpEnvironments).values({
        id: "env_rec",
        orgId,
        businessId: bizId,
        appId: "rec-web",
        name: "Recovery Web",
        kind: "website",
        platform: "ocp",
        environment: "production",
        origin: "https://rec.example.test",
        siteKey,
        ingestKey,
        strictOrigin: true,
        appVersion: "2.0.0",
        sdkVersion: "0.3.0",
        protocolVersion: OCP_PROTOCOL_VERSION,
        capabilitiesJson: JSON.stringify(["observability.traffic", "observability.events"]),
        privacyConfigJson: "{}",
        retentionDays: 30,
        status: "active",
        healthStatus: "healthy",
        createdAt: now,
        updatedAt: now,
      });

      // Seed browser session with experiments.
      await db.insert(ocpSessions).values({
        id: "srow_rec",
        orgId,
        businessId: bizId,
        environmentId: "env_rec",
        sessionKey: "sess_rec_12345",
        entryPath: "/",
        exitPath: "/contact",
        pageCount: 2,
        pageSequenceJson: JSON.stringify(["/", "/contact"]),
        referrerHost: "google.com",
        sourceChannel: "organic",
        deviceCategory: "desktop",
        viewportBucket: "lg",
        maxScrollPct: 75,
        intentCount: 1,
        activeTimeMs: 4000,
        appVersion: "2.0.0",
        experimentsJson: JSON.stringify({ headline: "v2" }),
        converted: false,
        startedAt: now,
        lastSeenAt: now,
      });

      // Simulate an interrupted first request: CRM client + opportunity exist, attribution row missing!
      await db.insert(clients).values({
        id: "cust_existing",
        orgId,
        businessId: bizId,
        name: "Interrupted Customer",
        status: "prospect",
        externalId: "EXT-INTERRUPTED-1",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(opportunities).values({
        id: "opp_existing",
        orgId,
        businessId: bizId,
        clientId: "cust_existing",
        pipelineId: "pipe_rec",
        stageId: "stage_rec",
        title: "Interrupted Opportunity",
        status: "open",
        valueCents: 100_000,
        createdAt: now,
        updatedAt: now,
      });

      const leadPayload = {
        name: "Interrupted Customer",
        email: "retry@rec.test",
        wants: "Recovery test",
        externalId: "EXT-INTERRUPTED-1",
        leadKind: "enquiry",
        ocpAttribution: {
          websiteKey: siteKey,
          sessionId: "sess_rec_12345",
          entryPath: "/",
          conversionPath: "/contact",
          experiments: { headline: "v2" },
          appVersion: "2.0.0",
          touchedContentSlugs: ["case-study"],
        },
      };

      // Retry #1 heals missing attribution without duplicating CRM rows.
      const r1 = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${leadToken}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(leadPayload),
        }),
        env,
        dummyCtx,
      );
      expect(r1.status).toBe(200);
      expect(await r1.json()).toMatchObject({
        ok: true,
        duplicate: true,
        customerId: "cust_existing",
        opportunityId: "opp_existing",
        attributionRecorded: true,
      });

      // Retry #2 is a complete no-op.
      const r2 = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${leadToken}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(leadPayload),
        }),
        env,
        dummyCtx,
      );
      expect(r2.status).toBe(200);
      expect(await r2.json()).toMatchObject({
        ok: true,
        duplicate: true,
        customerId: "cust_existing",
        attributionRecorded: false,
      });

      expect(await db.select().from(clients).where(eq(clients.businessId, bizId)).all()).toHaveLength(1);
      expect(await db.select().from(opportunities).where(eq(opportunities.businessId, bizId)).all()).toHaveLength(1);

      const attrs = await db
        .select()
        .from(ocpLeadAttributions)
        .where(eq(ocpLeadAttributions.businessId, bizId))
        .all();
      expect(attrs).toHaveLength(1);
      expect(JSON.parse(attrs[0]!.experimentsJson!)).toEqual({ headline: "v2" });
      expect(attrs[0]!.appVersion).toBe("2.0.0");

      const sess = await db.select().from(ocpSessions).where(eq(ocpSessions.id, "srow_rec")).get();
      expect(sess?.converted).toBe(true);

      const convRaw = await db
        .select()
        .from(ocpEventsRaw)
        .where(eq(ocpEventsRaw.eventType, "conversion_confirmed"))
        .all();
      expect(convRaw).toHaveLength(1);
      expect(convRaw[0]!.eventAuthority).toBe("host_confirmed");
    } finally {
      sqlite.close();
    }
  });
});
