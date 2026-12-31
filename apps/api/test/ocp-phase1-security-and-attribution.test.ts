import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  businesses,
  businessModuleConfig,
  createDb,
  memberships,
  ocpDailyIntentMetrics,
  ocpDailyPageMetrics,
  ocpDeployments,
  ocpEnvironments,
  ocpEventsRaw,
  ocpHandshakeReplays,
  ocpLeadAttributions,
  ocpSessions,
  opportunities,
  organisations,
  pipelines,
  pipelineStages,
  user,
  websiteConnections,
} from "@tavelle/db";
import { OCP_PROTOCOL_VERSION } from "@hyperlynx/ocp-contracts";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { sha256Hex } from "../src/lib/hash.js";
import { encryptSecret, signConnectorPayload } from "../src/modules/publishing/crypto.js";
import { connectorEncryptionKey } from "../src/modules/publishing/service.js";
import { getAttributionSummary, getObservabilityOverview } from "../src/ocp/observability/service.js";
import {
  pruneExpiredHandshakeReplays,
  rotateEnvironmentHandshakeSecret,
} from "../src/ocp/registry/service.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "phase1-test-secret-with-at-least-32-chars",
    BETTER_AUTH_URL: "https://tavelle.example.com",
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

async function seedTenant(d1: D1Database, env: Env, label: string) {
  const db = createDb(d1);
  const orgId = `org_${label}`;
  const bizId = `biz_${label}`;
  const userId = `usr_${label}`;
  const connSecret = `tvl_conn_${label}_secret_1234567890`;
  const leadToken = `tvl_lead_${label}_token_1234567890`;
  const analyticsKey = `tvl_an_${label}_key_1234567890`;
  const ingestKey = `ocp_pub_${label}_ingest_1234567890`;
  const envId = `env_${label}`;
  const siteKey = `ocp_site_${label}_001`;
  const now = new Date();

  await db.insert(organisations).values({
    id: orgId,
    name: `Org ${label}`,
    slug: `org-${label}`,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(user).values({
    id: userId,
    name: `User ${label}`,
    email: `${label}@example.test`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(memberships).values({
    id: `mem_${label}`,
    orgId,
    userId,
    role: "owner",
    status: "active",
    createdAt: now,
  });
  await db.insert(businesses).values({
    id: bizId,
    orgId,
    name: `Biz ${label}`,
    slug: `biz-${label}`,
    status: "active",
    kind: "service",
    inboundLeadToken: leadToken,
    analyticsKey,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(businessModuleConfig).values([
    { id: `mod_crm_${label}`, orgId, businessId: bizId, moduleKey: "crm", enabled: true, updatedAt: now },
    { id: `mod_sales_${label}`, orgId, businessId: bizId, moduleKey: "sales", enabled: true, updatedAt: now },
  ]);
  await db.insert(pipelines).values({
    id: `pipe_${label}`,
    orgId,
    businessId: bizId,
    name: "Default",
    position: 0,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(pipelineStages).values({
    id: `stage_${label}_new`,
    orgId,
    businessId: bizId,
    pipelineId: `pipe_${label}`,
    name: "New",
    position: 0,
    createdAt: now,
  });
  await db.insert(websiteConnections).values({
    id: `conn_${label}`,
    orgId,
    businessId: bizId,
    name: `Conn ${label}`,
    endpointUrl: `https://${label}.example.test/api/tavelle/v1/publications`,
    protocolVersion: "2026-01",
    credentialPrefix: connSecret.slice(0, 16),
    credentialHash: await sha256Hex(connSecret),
    credentialCiphertext: await encryptSecret(connSecret, connectorEncryptionKey(env)),
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(ocpEnvironments).values({
    id: envId,
    orgId,
    businessId: bizId,
    appId: `${label}-web`,
    name: `${label} Web`,
    kind: "website",
    platform: "ocp",
    environment: "production",
    origin: `https://${label}.example.test`,
    siteKey,
    ingestKey,
    strictOrigin: true,
    appVersion: "1.0.0",
    sdkVersion: "0.3.0",
    protocolVersion: OCP_PROTOCOL_VERSION,
    capabilitiesJson: JSON.stringify(["observability.traffic", "observability.events"]),
    privacyConfigJson: "{}",
    manifestJson: JSON.stringify({
      manifestVersion: "1",
      appId: `${label}-web`,
      name: `${label} Web`,
      platform: "ocp",
      kind: "website",
      appVersion: "1.0.0",
      protocolVersion: OCP_PROTOCOL_VERSION,
      intents: [{ id: "tap_pilot_request", category: "demo_interest" }],
    }),
    retentionDays: 30,
    status: "active",
    healthStatus: "healthy",
    createdAt: now,
    updatedAt: now,
  });

  return { db, orgId, bizId, userId, connSecret, leadToken, analyticsKey, ingestKey, envId, siteKey };
}

async function signHandshakeRequest(
  secret: string,
  payload: Record<string, unknown>,
  opts?: { timestamp?: string; protocolHeader?: string; nonceHeader?: string },
) {
  const body = JSON.stringify(payload);
  const ts = opts?.timestamp ?? new Date().toISOString();
  const sig = await signConnectorPayload(ts, body, secret);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${secret}`,
    "x-tavelle-timestamp": ts,
    "x-tavelle-signature": sig,
    "x-tavelle-protocol-version": opts?.protocolHeader ?? String(payload.protocolVersion ?? OCP_PROTOCOL_VERSION),
  };
  if (opts?.nonceHeader) headers["x-tavelle-nonce"] = opts.nonceHeader;
  return new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
    method: "POST",
    headers,
    body,
  });
}

describe("OCP Phase 01: authority, handshake replay protection, attribution & compatibility", () => {
  it("enforces public ingest authority (HLX-SEC-010) and closes legacy /api/collect bypass", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const t = await seedTenant(d1, env, "alpha");

      // 1. Forged conversion_confirmed rejected with 400 unauthorised_event_type.
      const forged = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${t.ingestKey}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://alpha.example.test" },
          body: JSON.stringify({
            schemaVersion: "2026-03.1",
            sessionId: "sess_forge_1234",
            events: [
              {
                eventId: "evt_forged_conv",
                type: "conversion_confirmed",
                path: "/thanks",
                kind: "booking_submitted",
              },
            ],
          }),
        }),
        env,
        dummyCtx,
      );
      expect(forged.status).toBe(400);
      expect(await forged.json()).toMatchObject({ ok: false, error: "unauthorised_event_type" });

      // 2. Reserved conversion-impersonating custom_event names rejected.
      for (const badName of ["booking_confirmed", "conversion_confirmed", "lead_created", "conversion.won"]) {
        const res = await app.fetch(
          new Request(`https://tavelle.example.com/api/ocp/v1/events/${t.ingestKey}`, {
            method: "POST",
            headers: { "content-type": "application/json", origin: "https://alpha.example.test" },
            body: JSON.stringify({
              schemaVersion: "2026-03",
              sessionId: "sess_forge_custom",
              events: [{ eventId: `evt_bad_${badName.slice(0, 8)}`, type: "custom_event", path: "/", name: badName }],
            }),
          }),
          env,
          dummyCtx,
        );
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ ok: false, error: "unauthorised_event_type" });
      }

      // 3. Unsupported schemaVersion rejected with structured error.
      const badSchema = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${t.ingestKey}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://alpha.example.test" },
          body: JSON.stringify({
            schemaVersion: "2025-01",
            sessionId: "sess_old_schema",
            events: [{ eventId: "evt_old_1", type: "pageview", path: "/" }],
          }),
        }),
        env,
        dummyCtx,
      );
      expect(badSchema.status).toBe(400);
      expect(await badSchema.json()).toMatchObject({ ok: false, error: "unsupported_schema_version" });

      // 4. Benign custom_event accepted and never counts as conversion.
      const benign = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${t.ingestKey}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://alpha.example.test" },
          body: JSON.stringify({
            schemaVersion: "2026-03",
            sessionId: "sess_benign_1234",
            events: [
              { eventId: "evt_benign_pv", type: "pageview", path: "/pricing" },
              { eventId: "evt_benign_ce", type: "custom_event", path: "/pricing", name: "pricing_expanded" },
            ],
          }),
        }),
        env,
        dummyCtx,
      );
      expect(benign.status).toBe(202);

      // 5. Legacy /api/collect/:key browser beacon cannot write conversion_confirmed into OCP.
      const legacy = await app.fetch(
        new Request(`https://tavelle.example.com/api/collect/${t.analyticsKey}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://alpha.example.test" },
          body: JSON.stringify({
            type: "booking_submitted",
            path: "/book/done",
            visitId: "sess_benign_1234",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(legacy.status).toBe(202);

      const rawConvs = await t.db
        .select()
        .from(ocpEventsRaw)
        .where(eq(ocpEventsRaw.eventType, "conversion_confirmed"))
        .all();
      expect(rawConvs).toHaveLength(0);

      const session = await t.db
        .select()
        .from(ocpSessions)
        .where(eq(ocpSessions.sessionKey, "sess_benign_1234"))
        .get();
      expect(session?.converted).toBe(false);

      const daily = await t.db.select().from(ocpDailyPageMetrics).all();
      expect(daily.reduce((s, r) => s + r.bookings + r.enquiries, 0)).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  it("enforces handshake replay protection, concurrency, expiry, scope binding, and deployment idempotency (HLX-SEC-011)", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const t = await seedTenant(d1, env, "bravo");
      const rotated = await rotateEnvironmentHandshakeSecret(env, t.db, { orgId: t.orgId, businessId: t.bizId }, t.envId);
      const envSecret = rotated!.handshakeSecret;

      const basePayload = {
        protocolVersion: "2026-03",
        appId: "bravo-web",
        name: "Bravo Web",
        kind: "website",
        platform: "ocp",
        environment: "production",
        origin: "https://bravo.example.test",
        appVersion: "2.0.0",
        sdkVersion: "0.3.0",
        capabilities: ["observability.traffic", "observability.events"],
      };

      // 1. Unsupported protocol version -> 400.
      const badProto = await app.fetch(
        await signHandshakeRequest(envSecret, { ...basePayload, protocolVersion: "2024-01" }),
        env,
        dummyCtx,
      );
      expect(badProto.status).toBe(400);
      expect(await badProto.json()).toMatchObject({
        ok: false,
        error: "unsupported_protocol_version",
        supportedProtocolVersions: ["2026-03", "2026-04", "2026-05", "2026-06"],
      });

      // 2. Expired timestamp (> 5m old) and future timestamp -> 401.
      const stale = await app.fetch(
        await signHandshakeRequest(envSecret, basePayload, {
          timestamp: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
        }),
        env,
        dummyCtx,
      );
      expect(stale.status).toBe(401);
      expect(await stale.json()).toMatchObject({ ok: false, error: "handshake_timestamp_expired" });

      const future = await app.fetch(
        await signHandshakeRequest(envSecret, basePayload, {
          timestamp: new Date(Date.now() + 6 * 60 * 1000).toISOString(),
        }),
        env,
        dummyCtx,
      );
      expect(future.status).toBe(401);

      // 3. Cross-environment / cross-app ocp_hs_* secret -> 403.
      const crossEnv = await app.fetch(
        await signHandshakeRequest(envSecret, { ...basePayload, environment: "staging" }),
        env,
        dummyCtx,
      );
      expect(crossEnv.status).toBe(403);
      expect(await crossEnv.json()).toMatchObject({ ok: false, error: "environment_scope_mismatch" });

      // 4. Wrong credential -> 401.
      const badCred = await app.fetch(
        await signHandshakeRequest("ocp_hs_wrong_secret_1234567890", basePayload),
        env,
        dummyCtx,
      );
      expect(badCred.status).toBe(401);

      // 5. Concurrent identical signed requests without nonce (legacy style): 1x 200, 2x 409.
      const sharedTs = new Date().toISOString();
      const sharedBody = JSON.stringify(basePayload);
      const sharedSig = await signConnectorPayload(sharedTs, sharedBody, envSecret);
      const mkReq = () =>
        app.fetch(
          new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${envSecret}`,
              "x-tavelle-timestamp": sharedTs,
              "x-tavelle-signature": sharedSig,
              "x-tavelle-protocol-version": "2026-03",
            },
            body: sharedBody,
          }),
          env,
          dummyCtx,
        );
      const concurrent = await Promise.all([mkReq(), mkReq(), mkReq()]);
      const statuses = concurrent.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409, 409]);

      // 6. Freshly signed retry with nonce + same release -> 200, deploymentRecorded: false (idempotent).
      const nonce1 = "nonce_first_12345678";
      const retry = await app.fetch(
        await signHandshakeRequest(envSecret, { ...basePayload, nonce: nonce1 }, { nonceHeader: nonce1 }),
        env,
        dummyCtx,
      );
      expect(retry.status).toBe(200);
      const retryJson = (await retry.json()) as { deploymentRecorded: boolean; deploymentId: string };
      expect(retryJson.deploymentRecorded).toBe(false);

      // 7. Reusing same nonce with fresh timestamp -> 409.
      const reuseNonce = await app.fetch(
        await signHandshakeRequest(
          envSecret,
          { ...basePayload, nonce: nonce1 },
          { timestamp: new Date(Date.now() + 1000).toISOString(), nonceHeader: nonce1 },
        ),
        env,
        dummyCtx,
      );
      expect(reuseNonce.status).toBe(409);

      // 8. New version -> deploymentRecorded: true (2 total deployment rows).
      const nonce2 = "nonce_deploy_2_12345";
      const deploy2 = await app.fetch(
        await signHandshakeRequest(
          envSecret,
          { ...basePayload, appVersion: "2.1.0", nonce: nonce2 },
          { nonceHeader: nonce2 },
        ),
        env,
        dummyCtx,
      );
      expect(deploy2.status).toBe(200);
      expect(((await deploy2.json()) as { deploymentRecorded: boolean }).deploymentRecorded).toBe(true);
      expect(await t.db.select().from(ocpDeployments).all()).toHaveLength(2);

      // 9. Expired replay record pruning works cleanly.
      await t.db
        .update(ocpHandshakeReplays)
        .set({ expiresAt: new Date(Date.now() - 60_000) });
      const pruned = await pruneExpiredHandshakeReplays(t.db);
      expect(pruned).toBeGreaterThanOrEqual(2);
      expect(await t.db.select().from(ocpHandshakeReplays).all()).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  it("preserves experiments, appVersion, deploymentId, generic intents, and honest nulls end-to-end", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const t = await seedTenant(d1, env, "charlie");
      const other = await seedTenant(d1, env, "delta");

      // Record a deployment via handshake.
      const hsRes = await app.fetch(
        await signHandshakeRequest(t.connSecret, {
          protocolVersion: "2026-03",
          appId: "charlie-web",
          name: "Charlie Web",
          kind: "website",
          platform: "ocp",
          environment: "production",
          origin: "https://charlie.example.test",
          appVersion: "2.4.0",
          sdkVersion: "0.3.0",
          gitSha: "abc1234",
          capabilities: ["observability.traffic", "observability.events"],
          intents: [{ id: "tap_pilot_request", category: "demo_interest" }],
        }),
        env,
        dummyCtx,
      );
      expect(hsRes.status).toBe(200);
      const hsData = (await hsRes.json()) as { deploymentId: string };

      // Send browser telemetry with experiments + custom site-declared intent.
      const evRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${t.ingestKey}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://charlie.example.test" },
          body: JSON.stringify({
            schemaVersion: "2026-03",
            siteKey: t.siteKey,
            siteVersion: "2.4.0",
            environment: "production",
            sessionId: "sess_charlie_exp_1",
            deviceCategory: "desktop",
            viewportBucket: "lg",
            experiments: { hero_cta: "variant_b" },
            events: [
              { eventId: "evt_ch_pv_1", type: "pageview", path: "/tap" },
              { eventId: "evt_ch_ci_1", type: "conversion_intent", path: "/tap", intent: "tap_pilot_request" },
              { eventId: "evt_ch_ci_2", type: "conversion_intent", path: "/tap", intent: "pricing_view" },
            ],
          }),
        }),
        env,
        dummyCtx,
      );
      expect(evRes.status).toBe(202);

      // Submit lead WITH attribution + experiments.
      const leadRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${t.leadToken}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Acme Ops",
            email: "ops@acme.example.test",
            wants: "TAP pilot",
            valueCents: 150_000,
            externalId: "HLX-001",
            leadKind: "enquiry",
            ocpAttribution: {
              websiteKey: t.siteKey,
              sessionId: "sess_charlie_exp_1",
              entryPath: "/tap",
              conversionPath: "/contact",
              experiments: { hero_cta: "variant_b" },
              appVersion: "2.4.0",
              touchedContentSlugs: ["nexrail-case"],
            },
          }),
        }),
        env,
        dummyCtx,
      );
      expect(leadRes.status).toBe(201);
      const leadJson = (await leadRes.json()) as { opportunityId: string | null };
      expect(leadJson.opportunityId).toBeTruthy();

      // Mark opportunity won to verify experiment revenue rollup.
      await t.db
        .update(opportunities)
        .set({ status: "won", valueCents: 150_000 })
        .where(eq(opportunities.id, leadJson.opportunityId!));

      // Submit lead WITHOUT attribution -> must persist null paths (never "/book").
      const bareLead = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${t.leadToken}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Bare Lead",
            email: "bare@acme.example.test",
            externalId: "HLX-002",
            leadKind: "enquiry",
          }),
        }),
        env,
        dummyCtx,
      );
      expect(bareLead.status).toBe(201);

      const attrs = await t.db
        .select()
        .from(ocpLeadAttributions)
        .where(eq(ocpLeadAttributions.businessId, t.bizId))
        .all();
      const withExp = attrs.find((a) => a.externalReference === "HLX-001");
      const bare = attrs.find((a) => a.externalReference === "HLX-002");

      expect(JSON.parse(withExp!.experimentsJson!)).toEqual({ hero_cta: "variant_b" });
      expect(withExp!.appVersion).toBe("2.4.0");
      expect(withExp!.deploymentId).toBe(hsData.deploymentId);
      expect(bare!.entryPath).toBeNull();
      expect(bare!.conversionPath).toBeNull();

      // Host-confirmed raw event persisted with authoritative marker.
      const hostConv = await t.db
        .select()
        .from(ocpEventsRaw)
        .where(
          and(
            eq(ocpEventsRaw.businessId, t.bizId),
            eq(ocpEventsRaw.eventType, "conversion_confirmed"),
          ),
        )
        .all();
      expect(hostConv.length).toBe(2);
      expect(hostConv.every((r) => r.eventAuthority === "host_confirmed")).toBe(true);

      // Attribution summary exposes experiments + won revenue.
      const summary = await getAttributionSummary(
        t.db,
        { orgId: t.orgId, businessId: t.bizId },
        { days: 30 },
        { canSeeFinance: true },
      );
      expect(summary.byExperiment).toEqual([
        {
          experiment: "hero_cta",
          variant: "variant_b",
          leads: 1,
          wonDeals: 1,
          attributedRevenueCents: 150_000,
        },
      ]);
      expect(summary.recentAttributions.find((r) => r.externalReference === "HLX-001")?.appVersion).toBe("2.4.0");

      // Generic intent rollups surfaced in overview while preserving legacy fields.
      const overview = await getObservabilityOverview(
        t.db,
        { orgId: t.orgId, businessId: t.bizId },
        { days: 30 },
      );
      expect(overview.intentsByCategory.some((c) => c.category === "demo_interest" && c.count === 1)).toBe(true);
      expect(overview.intentsByCategory.some((c) => c.category === "product_interest" && c.count === 1)).toBe(true);
      expect(overview.intentsByCategory.some((c) => c.category === "conversion_event" && c.count === 2)).toBe(true);

      // Tenant isolation check.
      const otherSummary = await getAttributionSummary(
        t.db,
        { orgId: other.orgId, businessId: other.bizId },
        { days: 30 },
        { canSeeFinance: true },
      );
      expect(otherSummary.totals.attributedLeads).toBe(0);
      expect(
        await t.db
          .select()
          .from(ocpDailyIntentMetrics)
          .where(eq(ocpDailyIntentMetrics.businessId, other.bizId))
          .all(),
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  it("accepts legacy ocp-web@0.1.0 and ocp-web@0.2.0 wire fixtures over HTTP", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const t = await seedTenant(d1, env, "echo");
      const fx010 = JSON.parse(
        readFileSync(resolve(process.cwd(), "test/fixtures/ocp/ocp-web-0.1.0-fixtures.json"), "utf8"),
      );
      const fx020 = JSON.parse(
        readFileSync(resolve(process.cwd(), "test/fixtures/ocp/ocp-web-0.2.0-fixtures.json"), "utf8"),
      );

      for (const fx of [fx010, fx020]) {
        const hs = await app.fetch(
          await signHandshakeRequest(t.connSecret, fx.handshake),
          env,
          dummyCtx,
        );
        expect(hs.status).toBe(200);
        const hsJson = (await hs.json()) as { environmentId: string };
        const envRow = await t.db
          .select()
          .from(ocpEnvironments)
          .where(eq(ocpEnvironments.id, hsJson.environmentId))
          .get();

        const ing = await app.fetch(
          new Request(`https://tavelle.example.com/api/ocp/v1/events/${envRow!.ingestKey}`, {
            method: "POST",
            headers: { "content-type": "application/json", origin: fx.handshake.origin },
            body: JSON.stringify(fx.batch),
          }),
          env,
          dummyCtx,
        );
        expect(ing.status).toBe(202);
        const ingJson = (await ing.json()) as { accepted: number };
        expect(ingJson.accepted).toBe(fx.batch.events.length);
      }
    } finally {
      sqlite.close();
    }
  });
});
