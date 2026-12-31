import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  businesses,
  createDb,
  memberships,
  ocpDailyPageMetrics,
  ocpEnvironments,
  ocpEventsRaw,
  ocpHeatmapBuckets,
  ocpSessions,
  organisations,
  user,
  websiteConnections,
} from "@tavelle/db";
import {
  HyperlynxAppManifestSchema,
  OCP_EVENT_SCHEMA_VERSION,
  OCP_PROTOCOL_VERSION,
} from "@hyperlynx/ocp-contracts";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { sha256Hex } from "../src/lib/hash.js";
import { encryptSecret, signConnectorPayload } from "../src/modules/publishing/crypto.js";
import { connectorEncryptionKey } from "../src/modules/publishing/service.js";
import { classifyAcquisition, sanitizeErrorMessage } from "../src/ocp/ingest/classify.js";
import { pruneExpiredOcpRawEvents } from "../src/ocp/ingest/service.js";
import { buildArchitectureGraph, buildRegistrySnapshot } from "../src/ocp/registry/service.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters-00",
    BETTER_AUTH_URL: "https://tavelle.example.com",
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

async function seedBusinessWithConnection(d1: D1Database, env: Env, label: string) {
  const db = createDb(d1);
  const orgId = `org_${label}`;
  const bizId = `biz_${label}`;
  const userId = `usr_${label}`;
  const connId = `conn_${label}`;
  const secret = `tvl_conn_secret_${label}_1234567890`;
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
    email: `${label}@example.com`,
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
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(websiteConnections).values({
    id: connId,
    orgId,
    businessId: bizId,
    name: `Conn ${label}`,
    endpointUrl: `https://${label}.example.com/api/tavelle/v1/publications`,
    protocolVersion: "2026-01",
    credentialPrefix: secret.slice(0, 16),
    credentialHash: await sha256Hex(secret),
    credentialCiphertext: await encryptSecret(secret, connectorEncryptionKey(env)),
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  return { db, orgId, bizId, connId, secret };
}

describe("OCP foundation: schema, handshake, registry, ingest, and TTL pruning", () => {
  it("validates hyperlynx.manifest.json in Tavelle and portable reference fixtures", () => {
    const tavelleManifest = JSON.parse(
      readFileSync(resolve(process.cwd(), "../../hyperlynx.manifest.json"), "utf8"),
    );
    expect(HyperlynxAppManifestSchema.parse(tavelleManifest).appId).toBe("hyperlynx-tavelle");

    for (const [fixture, expectedAppId] of [
      ["husky-manifest.json", "husky-tech-repairs"],
      ["hyperlynx-manifest.json", "hyperlynx-web"],
      ["dispatch-manifest.json", "dispatch-sites"],
      ["synthetic-saas-manifest.json", "synthetic-saas"],
    ] as const) {
      const manifest = JSON.parse(
        readFileSync(resolve(process.cwd(), "test/fixtures/ocp", fixture), "utf8"),
      );
      expect(HyperlynxAppManifestSchema.parse(manifest).appId).toBe(expectedAppId);
    }
  });

  it("classifies paid, ai_assistant, organic, social, direct, and unknown sources honestly", () => {
    expect(
      classifyAcquisition({ referrer: "https://chatgpt.com/c/123" }),
    ).toEqual({ referrerHost: "chatgpt.com", sourceChannel: "ai_assistant" });
    expect(
      classifyAcquisition({ referrer: "https://google.com.au/search?q=ipod", utm: { medium: "cpc" } }),
    ).toEqual({ referrerHost: "google.com.au", sourceChannel: "paid" });
    expect(
      classifyAcquisition({ referrer: "https://www.google.com.au/search?q=ipod" }),
    ).toEqual({ referrerHost: "google.com.au", sourceChannel: "organic" });
    expect(classifyAcquisition({ referrer: "https://instagram.com/reel/1" })).toEqual({
      referrerHost: "instagram.com",
      sourceChannel: "social",
    });
    expect(classifyAcquisition({ referrer: "" })).toEqual({
      referrerHost: "direct",
      sourceChannel: "direct",
    });
    expect(classifyAcquisition({ referrer: "opaque" })).toEqual({
      referrerHost: "unknown",
      sourceChannel: "unknown",
    });
    expect(sanitizeErrorMessage("err user@test.com ocp_pub_abcdef")).not.toContain("user@test.com");
  });

  it("applies 0036 migration, runs HMAC handshake, ingests batched events with dedupe, isolates tenants, and prunes raw TTL", async () => {
    const { sqlite, d1, appliedMigrations } = createMigratedTestDb();
    try {
      expect(appliedMigrations.some((t) => t.startsWith("0036_"))).toBe(true);
      const env = makeEnv(d1);
      const husky = await seedBusinessWithConnection(d1, env, "husky");
      const cheapgeek = await seedBusinessWithConnection(d1, env, "cheapgeek");

      // 1. Handshake with valid HMAC succeeds
      const hsBody = JSON.stringify({
        protocolVersion: OCP_PROTOCOL_VERSION,
        appId: "husky-tech-repairs",
        name: "Husky Tech Repairs",
        kind: "website",
        platform: "ocp",
        environment: "production",
        origin: "https://huskytechrepairs.com.au",
        appVersion: "1.2.0",
        sdkVersion: "0.1.0",
        capabilities: ["observability.traffic", "observability.engagement", "observability.heatmaps"],
      });
      const ts = new Date().toISOString();
      const sig = await signConnectorPayload(ts, hsBody, husky.secret);

      const hsRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${husky.secret}`,
            "x-tavelle-protocol-version": OCP_PROTOCOL_VERSION,
            "x-tavelle-timestamp": ts,
            "x-tavelle-signature": sig,
          },
          body: hsBody,
        }),
        env,
        dummyCtx,
      );
      expect(hsRes.status).toBe(200);
      const hsData = (await hsRes.json()) as { ok: boolean; environmentId: string; siteKey: string };
      expect(hsData.ok).toBe(true);

      // Bad signature rejected
      const badHs = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${husky.secret}`,
            "x-tavelle-protocol-version": OCP_PROTOCOL_VERSION,
            "x-tavelle-timestamp": ts,
            "x-tavelle-signature": "sha256=deadbeef",
          },
          body: hsBody,
        }),
        env,
        dummyCtx,
      );
      expect(badHs.status).toBe(401);

      // Read provisioned write-only ingest key
      const envRow = await husky.db
        .select()
        .from(ocpEnvironments)
        .where(eq(ocpEnvironments.id, hsData.environmentId))
        .get();
      expect(envRow?.ingestKey?.startsWith("ocp_pub_")).toBe(true);

      // Private connector secret must NOT work on telemetry ingest endpoint
      const privOnIngest = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${husky.secret}`, {
          method: "POST",
          body: "{}",
        }),
        env,
        dummyCtx,
      );
      expect(privOnIngest.status).toBe(404);

      // 2. Batched ingest + idempotent dedupe
      const batchBody = JSON.stringify({
        schemaVersion: OCP_EVENT_SCHEMA_VERSION,
        sessionId: "sess_test_123456",
        deviceCategory: "mobile",
        browserFamily: "Safari",
        viewportBucket: "xs",
        events: [
          {
            eventId: "evt_pv_12345",
            type: "pageview",
            path: "/repair/ipods",
            referrer: "https://perplexity.ai/search",
          },
          {
            eventId: "evt_sc_12345",
            type: "scroll_milestone",
            path: "/repair/ipods",
            depthPct: 75,
          },
          {
            eventId: "evt_cl_12345",
            type: "interaction_click",
            path: "/repair/ipods",
            sectionId: "hero",
            semanticTarget: "cta-book",
            gridX: 22,
            gridY: 14,
            isInteractive: true,
            frustration: false,
          },
          {
            eventId: "evt_in_12345",
            type: "conversion_intent",
            path: "/repair/ipods",
            intent: "booking_click",
          },
        ],
      });

      const ing1 = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${envRow!.ingestKey}`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: batchBody,
        }),
        env,
        dummyCtx,
      );
      expect(ing1.status).toBe(202);
      expect(await ing1.json()).toEqual({ ok: true, accepted: 4, deduplicated: 0 });

      // Duplicate replay accepted 0, deduplicated 4
      const ing2 = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${envRow!.ingestKey}`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: batchBody,
        }),
        env,
        dummyCtx,
      );
      expect(ing2.status).toBe(202);
      expect(await ing2.json()).toEqual({ ok: true, accepted: 0, deduplicated: 4 });

      // Rollups verified
      const sessions = await husky.db.select().from(ocpSessions).all();
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.sourceChannel).toBe("ai_assistant");
      expect(sessions[0]!.maxScrollPct).toBe(75);
      expect(sessions[0]!.intentCount).toBe(1);

      const daily = await husky.db.select().from(ocpDailyPageMetrics).all();
      expect(daily).toHaveLength(1);
      expect(daily[0]!.pageviews).toBe(1);
      expect(daily[0]!.scroll75).toBe(1);
      expect(daily[0]!.bookingClicks).toBe(1);

      const heatmaps = await husky.db.select().from(ocpHeatmapBuckets).all();
      expect(heatmaps).toHaveLength(1);
      expect(heatmaps[0]!.clicks).toBe(1);

      // 3. Registry snapshot & architecture graph enforce org isolation
      const orgSnap = await buildRegistrySnapshot(husky.db, { scope: "org", orgId: cheapgeek.orgId });
      expect(orgSnap.environments).toHaveLength(0);
      const platformGraph = await buildArchitectureGraph(husky.db, { scope: "platform" });
      expect(platformGraph.mermaid).toContain("flowchart LR");
      expect(platformGraph.mermaid).toContain("Husky Tech Repairs");

      // 4. Raw TTL pruning removes expired raw rows while keeping rollups
      const oldDate = new Date(Date.now() - 45 * 86_400_000);
      await husky.db
        .update(ocpEventsRaw)
        .set({ receivedAt: oldDate })
        .where(eq(ocpEventsRaw.environmentId, envRow!.id));

      const pruned = await pruneExpiredOcpRawEvents(husky.db);
      expect(pruned).toBe(4);
      expect(await husky.db.select().from(ocpEventsRaw).all()).toHaveLength(0);
      expect(await husky.db.select().from(ocpDailyPageMetrics).all()).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });
});
