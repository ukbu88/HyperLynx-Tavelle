import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  businessModuleConfig,
  businesses,
  contentItems,
  createDb,
  memberships,
  ocpEnvironments,
  ocpLeadAttributions,
  ocpSessions,
  opportunities,
  organisations,
  publications,
  repairRecords,
  user,
  websiteConnections,
} from "@tavelle/db";
import { OCP_EVENT_SCHEMA_VERSION } from "@hyperlynx/ocp-contracts";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { ingestOcpEventBatch } from "../src/ocp/ingest/service.js";
import {
  getAiAgentsReport,
  getAttributionSummary,
  getContentPerformance,
  getHeatmapReport,
  getObservabilityOverview,
  getStructuredEventsAndReleases,
  getVisitorJourneys,
  getWebsiteHealth,
} from "../src/ocp/observability/service.js";
import {
  processOcpHandshake,
  purgeEnvironmentData,
  rotateEnvironmentHandshakeSecret,
} from "../src/ocp/registry/service.js";
import { signConnectorPayload } from "../src/modules/publishing/crypto.js";
import { INTELLIGENCE_TOOLS, isToolAuthorised } from "../src/modules/intelligence/tools.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters-99",
    BETTER_AUTH_URL: "https://tavelle.example.com",
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

async function seedTenant(d1: D1Database, label: string, tokenSuffix: string) {
  const db = createDb(d1);
  const now = new Date();
  const orgId = `org_${label}`;
  const bizId = `biz_${label}`;
  const userId = `usr_${label}`;
  const envId = `env_${label}`;
  const connId = `conn_${label}`;
  const inboundToken = `tvl_in_${tokenSuffix}_1234567890`;
  const ingestKey = `ocp_pub_${tokenSuffix}_1234567890`;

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
    name: `Owner ${label}`,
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
    inboundLeadToken: inboundToken,
    createdAt: now,
    updatedAt: now,
  });
  for (const mod of ["crm", "sales", "publishing"]) {
    await db.insert(businessModuleConfig).values({
      id: `bm_${label}_${mod}`,
      orgId,
      businessId: bizId,
      moduleKey: mod,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });
  }
  await db.insert(websiteConnections).values({
    id: connId,
    orgId,
    businessId: bizId,
    name: `Conn ${label}`,
    endpointUrl: `https://${label}.example.com/api/tavelle/v1/publications`,
    protocolVersion: "2026-01",
    credentialPrefix: "tvl_conn_",
    credentialHash: `hash_${label}`,
    credentialCiphertext: `cipher_${label}`,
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
    origin: `https://${label}.example.com`,
    siteKey: `ocp_site_${label}`,
    ingestKey,
    connectionId: connId,
    appVersion: "0.2.0",
    sdkVersion: "0.1.0",
    protocolVersion: "2026-03",
    retentionDays: 30,
    status: "active",
    healthStatus: "pending",
    createdAt: now,
    updatedAt: now,
  });

  const envRow = await db.select().from(ocpEnvironments).where(eq(ocpEnvironments.id, envId)).get();
  return { db, orgId, bizId, userId, envId, connId, inboundToken, ingestKey, envRow: envRow! };
}

describe("OCP observability, attribution, revenue gating & PII-free Intelligence tools", () => {
  it("tracks journeys, heatmaps, CWVs, lead attribution, server-confirmed conversions, content timeline, and isolates tenants", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const husky = await seedTenant(d1, "husky", "husky");
      const other = await seedTenant(d1, "other", "other");
      const now = new Date();

      // Seed a repair record + published content item for Husky
      const repairId = "rep_ipod_1";
      const contentId = "cnt_ipod_1";
      await husky.db.insert(repairRecords).values({
        id: repairId,
        orgId: husky.orgId,
        businessId: husky.bizId,
        technicianName: "Luke",
        deviceCategory: "ipods",
        manufacturer: "Apple",
        model: "iPod Classic 7th Gen",
        reportedFault: "Dead hard drive",
        diagnosisAndRepair: "Fitted iFlash Quad + 3000mAh battery",
        repairOutcome: "Resolved",
        submittedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      await husky.db.insert(contentItems).values({
        id: contentId,
        orgId: husky.orgId,
        businessId: husky.bizId,
        repairRecordId: repairId,
        status: "published",
        contentType: "repair_case",
        slug: "ipod-classic-7th-gen-flash",
        title: "iPod Classic 7th Gen Flash Upgrade",
        faultDescription: "Dead hard drive",
        workSummary: "Installed iFlash Quad",
        outcomeSummary: "Passed 24h playback test",
        deviceCategory: "ipods",
        createdAt: now,
        updatedAt: now,
      });
      await husky.db.insert(publications).values({
        id: "pub_ipod_1",
        orgId: husky.orgId,
        businessId: husky.bizId,
        contentItemId: contentId,
        websiteConnectionId: husky.connId,
        action: "publish",
        status: "published",
        idempotencyKey: "idem_pub_1",
        liveUrl: "https://husky.example.com/work/ipod-classic-7th-gen-flash",
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
      });

      // Ingest a multi-page session with scroll, section engagement, click & frustration, CWV, and sanitised error
      await ingestOcpEventBatch(husky.db, husky.envRow, {
        schemaVersion: OCP_EVENT_SCHEMA_VERSION,
        siteKey: husky.envRow.siteKey,
        siteVersion: "v2",
        sessionId: "sess_journey_01",
        deviceCategory: "mobile",
        browserFamily: "Safari",
        viewportBucket: "xs",
        events: [
          {
            eventId: "evt_pv_home_01",
            type: "pageview",
            path: "/",
            pageVersion: "v2",
            referrer: "https://www.google.com.au/search?q=ipod+repair",
          },
          { eventId: "evt_scr_25_01", type: "scroll_milestone", path: "/", depthPct: 25 },
          { eventId: "evt_scr_75_01", type: "scroll_milestone", path: "/", depthPct: 75 },
          {
            eventId: "evt_sec_hero_01",
            type: "section_engagement",
            path: "/",
            sectionId: "hero",
            activeViewMs: 4200,
            exitedAfter: false,
          },
          {
            eventId: "evt_clk_hero_01",
            type: "interaction_click",
            path: "/",
            pageVersion: "v2",
            sectionId: "hero",
            semanticTarget: "cta-book",
            gridX: 25,
            gridY: 18,
            isInteractive: true,
            frustration: true,
          },
          {
            eventId: "evt_pv_work_01",
            type: "pageview",
            path: "/work/ipod-classic-7th-gen-flash",
            pageVersion: "v2",
          },
          {
            eventId: "evt_pv_book_01",
            type: "pageview",
            path: "/book",
            pageVersion: "v2",
          },
          {
            eventId: "evt_int_form_01",
            type: "conversion_intent",
            path: "/book",
            intent: "form_start",
            sectionId: "booking-flow",
          },
          { eventId: "evt_cwv_lcp_01", type: "web_vital", path: "/", metric: "LCP", value: 1850 },
          { eventId: "evt_cwv_cls_01", type: "web_vital", path: "/", metric: "CLS", value: 0.04 },
          {
            eventId: "evt_err_js_01",
            type: "client_error",
            path: "/",
            errorKind: "js_error",
            message: "Boom for alice@example.com with ocp_pub_secret123",
          },
          {
            eventId: "evt_end_01",
            type: "session_end",
            path: "/book",
            maxScrollPct: 75,
            lastSectionId: "booking-flow",
          },
        ],
      });

      // Submit inbound lead with explicit ocpAttribution snapshot
      const leadRes = await app.request(
        `https://tavelle.example.com/api/inbound/leads/${husky.inboundToken}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Alice Private",
            email: "alice@example.com",
            phone: "0412345678",
            wants: "iPod Classic SSD upgrade",
            externalId: "HUS-009001",
            leadKind: "booking_request",
            landingPage: "/book",
            ocpAttribution: {
              websiteKey: husky.envRow.siteKey,
              sessionId: "sess_journey_01",
              entryPath: "/",
              conversionPath: "/book",
              referrerHost: "google.com.au",
              touchedContentSlugs: ["ipod-classic-7th-gen-flash"],
            },
          }),
        },
        env,
        dummyCtx,
      );
      expect(leadRes.status).toBe(201);
      const leadJson = (await leadRes.json()) as { customerId: string; opportunityId: string | null };

      // Mark opportunity won with value so revenue gating can be tested
      if (leadJson.opportunityId) {
        await husky.db
          .update(opportunities)
          .set({ status: "won", valueCents: 24900 })
          .where(eq(opportunities.id, leadJson.opportunityId));
      }

      // Verify attribution link & session converted flag
      const attrRows = await husky.db
        .select()
        .from(ocpLeadAttributions)
        .where(eq(ocpLeadAttributions.businessId, husky.bizId))
        .all();
      expect(attrRows.length).toBe(1);
      expect(attrRows[0]?.sourceChannel).toBe("organic");
      const sess = await husky.db
        .select()
        .from(ocpSessions)
        .where(eq(ocpSessions.sessionKey, "sess_journey_01"))
        .get();
      expect(sess?.converted).toBe(true);

      const scope = { orgId: husky.orgId, businessId: husky.bizId };
      const overview = await getObservabilityOverview(husky.db, scope, { days: 30 });
      expect(overview.measured.pageviews).toBe(3);
      expect(overview.measured.confirmedBookings).toBe(1);
      expect(overview.estimated.sessions).toBe(1);
      expect(overview.channels.some((c) => c.channel === "organic")).toBe(true);

      const journeys = await getVisitorJourneys(husky.db, scope, { days: 30 });
      expect(journeys.funnel.confirmedLeads).toBe(1);
      expect(journeys.commonPaths[0]?.sequence).toEqual([
        "/",
        "/work/ipod-classic-7th-gen-flash",
        "/book",
      ]);

      const heatmaps = await getHeatmapReport(husky.db, scope, { days: 30, path: "/" });
      expect(heatmaps.grid.length).toBe(1);
      expect(heatmaps.grid[0]?.frustrationClicks).toBe(1);
      expect(heatmaps.scrollFunnel.depth75).toBe(1);
      expect(heatmaps.sections[0]?.sectionId).toBe("hero");

      const contentPerf = await getContentPerformance(husky.db, scope, { days: 30 });
      expect(contentPerf.searchConsoleReady).toBe(false);
      expect(contentPerf.items[0]?.slug).toBe("ipod-classic-7th-gen-flash");
      expect(contentPerf.items[0]?.attributedLeads).toBe(1);
      expect(contentPerf.items[0]?.pageviews).toBe(1);

      const health = await getWebsiteHealth(husky.db, scope, { days: 30 });
      expect(health.vitals.lcp.avgMs).toBe(1850);
      expect(health.vitals.lcp.rating).toBe("good");
      expect(health.errorTotals.jsErrors).toBe(1);
      expect(health.recentErrors[0]?.message).not.toContain("alice@example.com");
      expect(health.recentErrors[0]?.message).not.toContain("ocp_pub_secret123");

      // Revenue gating: owner sees value, member gets null
      const ownerAttr = await getAttributionSummary(husky.db, scope, { days: 30 }, { canSeeFinance: true });
      expect(ownerAttr.totals.attributedRevenueCents).toBe(leadJson.opportunityId ? 24900 : 0);
      const memberAttr = await getAttributionSummary(husky.db, scope, { days: 30 }, { canSeeFinance: false });
      expect(memberAttr.totals.attributedRevenueCents).toBeNull();
      expect(memberAttr.byChannel[0]?.attributedRevenueCents).toBeNull();

      // Strict tenant isolation: other org sees zero rows
      const otherOverview = await getObservabilityOverview(
        other.db,
        { orgId: other.orgId, businessId: other.bizId },
        { days: 30 },
      );
      expect(otherOverview.measured.pageviews).toBe(0);
      expect(otherOverview.measured.attributedLeads).toBe(0);

      // Intelligence tool permission gating & zero raw PII
      const attrTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_lead_attribution_summary")!;
      expect(
        isToolAuthorised(attrTool, { enabledModules: ["crm"], role: "member" }),
      ).toBe(true);
      expect(
        isToolAuthorised(attrTool, { enabledModules: [], role: "owner" }),
      ).toBe(false);

      const toolOut = await attrTool.execute(
        { days: 30 },
        {
          db: husky.db,
          ctx: {
            orgId: husky.orgId,
            businessId: husky.bizId,
            role: "member",
            enabledModules: ["crm", "sales", "publishing"],
          } as never,
          addCitation() {},
          addUiAction() {},
        },
      );
      const serialized = JSON.stringify(toolOut);
      expect(serialized).not.toContain("Alice Private");
      expect(serialized).not.toContain("alice@example.com");
      expect(serialized).not.toContain("0412345678");
      expect(serialized).toContain('"attributedRevenueCents":null');
    } finally {
      sqlite.close();
    }
  });

  it("tracks AI agent hits strictly separate from human sessions/pageviews with deduplication and tenant isolation", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const husky = await seedTenant(d1, "husky-agents", "ha1");
      const other = await seedTenant(d1, "other-agents", "oa1");
      const nowIso = new Date().toISOString();

      const ingestRes = await ingestOcpEventBatch(husky.db, husky.envRow, {
        schemaVersion: OCP_EVENT_SCHEMA_VERSION,
        siteKey: husky.envRow.siteKey,
        environment: "production",
        sessionId: "agent_sess_001",
        deviceCategory: "unknown",
        viewportBucket: "md",
        sentAt: nowIso,
        events: [
          {
            eventId: "aevt_chatgpt_1",
            type: "ai_agent_hit",
            path: "/repair/ipods",
            occurredAt: nowIso,
            agentName: "ChatGPT-User",
            agentOperator: "OpenAI",
            agentClass: "ai_user_fetch",
            detectionMethod: "user_agent",
            confidence: "self_declared_ua",
            httpMethod: "GET",
            userAgentSnippet: "ChatGPT-User/1.0",
            isJsRuntime: false,
          },
          {
            eventId: "aevt_chatgpt_1",
            type: "ai_agent_hit",
            path: "/repair/ipods",
            occurredAt: nowIso,
            agentName: "ChatGPT-User",
            agentOperator: "OpenAI",
            agentClass: "ai_user_fetch",
            detectionMethod: "user_agent",
            confidence: "self_declared_ua",
            httpMethod: "GET",
            userAgentSnippet: "ChatGPT-User/1.0",
            isJsRuntime: false,
          },
          {
            eventId: "aevt_claude_1",
            type: "ai_agent_hit",
            path: "/llms.txt",
            occurredAt: nowIso,
            agentName: "Claude-User",
            agentOperator: "Anthropic",
            agentClass: "ai_user_fetch",
            detectionMethod: "signature_agent_header",
            confidence: "cryptographic_header_present",
            httpMethod: "GET",
            signatureAgent: "claude.ai",
            userAgentSnippet: "Claude-User/1.0",
            isJsRuntime: false,
          },
          {
            eventId: "aevt_pplx_1",
            type: "ai_agent_hit",
            path: "/work",
            occurredAt: nowIso,
            agentName: "PerplexityBot",
            agentOperator: "Perplexity",
            agentClass: "ai_search_crawler",
            detectionMethod: "user_agent",
            confidence: "self_declared_ua",
            httpMethod: "GET",
            userAgentSnippet: "PerplexityBot/1.0",
            isJsRuntime: false,
          },
        ],
      });

      expect(ingestRes.accepted).toBe(3);
      expect(ingestRes.deduplicated).toBe(1);

      // Human pageviews & sessions MUST remain zero!
      const overview = await getObservabilityOverview(
        husky.db,
        { orgId: husky.orgId, businessId: husky.bizId },
        { days: 30 },
      );
      expect(overview.measured.pageviews).toBe(0);
      expect(overview.estimated.sessions).toBe(0);

      // AI Agents report returns exact counts
      const report = await getAiAgentsReport(
        husky.db,
        { orgId: husky.orgId, businessId: husky.bizId },
        { days: 30 },
      );
      expect(report.totals.totalHits).toBe(3);
      expect(report.totals.liveUserFetches).toBe(2);
      expect(report.totals.searchCrawlerHits).toBe(1);
      expect(report.totals.trainingCrawlerHits).toBe(0);
      expect(report.totals.uniqueAgents).toBe(3);
      expect(report.agents.some((a) => a.agentName === "Claude-User" && a.confidence === "cryptographic_header_present")).toBe(true);

      // Strict tenant isolation
      const otherReport = await getAiAgentsReport(
        other.db,
        { orgId: other.orgId, businessId: other.bizId },
        { days: 30 },
      );
      expect(otherReport.totals.totalHits).toBe(0);

      // Intelligence tool registered & gated
      const aiTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_ai_agent_activity")!;
      expect(aiTool).toBeDefined();
      expect(isToolAuthorised(aiTool, { enabledModules: ["crm"], role: "member" })).toBe(true);
      expect(isToolAuthorised(aiTool, { enabledModules: [], role: "owner" })).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  it("ignores orphan web_vital and session_end events when no session exists", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const tenant = await seedTenant(d1, "orphan", "or1");
      const nowIso = new Date().toISOString();

      const res = await ingestOcpEventBatch(tenant.db, tenant.envRow, {
        schemaVersion: OCP_EVENT_SCHEMA_VERSION,
        siteKey: tenant.envRow.siteKey,
        environment: "production",
        sessionId: "sess_orphan_001",
        deviceCategory: "desktop",
        viewportBucket: "lg",
        sentAt: nowIso,
        events: [
          { eventId: "evt_orphan_lcp", type: "web_vital", path: "/", metric: "LCP", value: 9500 },
          { eventId: "evt_orphan_end", type: "session_end", path: "/", maxScrollPct: 0, lastSectionId: null },
        ],
      });

      expect(res.accepted).toBe(2);
      const sessions = await tenant.db
        .select()
        .from(ocpSessions)
        .where(eq(ocpSessions.businessId, tenant.bizId))
        .all();
      expect(sessions).toHaveLength(0);

      const scope = { orgId: tenant.orgId, businessId: tenant.bizId };
      const overview = await getObservabilityOverview(tenant.db, scope, { days: 30 });
      expect(overview.estimated.sessions).toBe(0);

      const health = await getWebsiteHealth(tenant.db, scope, { days: 30 });
      expect(health.vitals.lcp.samples).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  it("enforces strict production origin guard, scrubs custom event PII, caps cardinality, records handshake deployments, and purges data", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const tenant = await seedTenant(d1, "gov", "gv1");
      const env = makeEnv(d1);
      const scope = { orgId: tenant.orgId, businessId: tenant.bizId };

      // 1. Strict production origin guard drops localhost and mismatched hosts cleanly.
      const blockedLocal = await ingestOcpEventBatch(
        tenant.db,
        tenant.envRow,
        {
          schemaVersion: OCP_EVENT_SCHEMA_VERSION,
          siteKey: tenant.envRow.siteKey,
          environment: "development",
          sessionId: "sess_local_block_1",
          deviceCategory: "desktop",
          viewportBucket: "lg",
          events: [{ eventId: "evt_local_pv1", type: "pageview", path: "/" }],
        },
        "localhost",
      );
      expect(blockedLocal).toEqual({
        ok: true,
        accepted: 0,
        deduplicated: 0,
        dropped: 1,
        dropReason: "origin_mismatch",
      });

      const allowedProd = await ingestOcpEventBatch(
        tenant.db,
        tenant.envRow,
        {
          schemaVersion: OCP_EVENT_SCHEMA_VERSION,
          siteKey: tenant.envRow.siteKey,
          siteVersion: "1.2.0",
          environment: "production",
          experiments: { hero: "b" },
          sessionId: "sess_prod_ok_001",
          deviceCategory: "desktop",
          viewportBucket: "lg",
          events: [
            { eventId: "evt_prod_pv1", type: "pageview", path: "/" },
            {
              eventId: "evt_prod_ce1",
              type: "custom_event",
              path: "/",
              name: "pilot_cta_clicked",
              category: "conversion",
              value: 5,
              props: { note: "contact alice@example.com or ocp_hs_secret123" },
            },
            {
              eventId: "evt_prod_mp1",
              type: "media_progress",
              path: "/",
              mediaId: "nexrail-demo",
              milestone: 50,
            },
            {
              eventId: "evt_prod_end",
              type: "session_end",
              path: "/",
              maxScrollPct: 80,
              activeTimeMs: 4200,
            },
          ],
        },
        new URL(tenant.envRow.origin).hostname,
      );
      expect(allowedProd.accepted).toBe(4);

      const sessionRow = await tenant.db
        .select()
        .from(ocpSessions)
        .where(eq(ocpSessions.businessId, tenant.bizId))
        .get();
      expect(sessionRow?.activeTimeMs).toBe(4200);
      expect(sessionRow?.appVersion).toBe("1.2.0");
      expect(JSON.parse(sessionRow?.experimentsJson ?? "{}")).toEqual({ hero: "b" });

      // 2. Per-environment handshake secret records release markers on version/gitSha change.
      const rotated = await rotateEnvironmentHandshakeSecret(env, tenant.db, scope, tenant.envRow.id);
      expect(rotated?.handshakeSecret.startsWith("ocp_hs_")).toBe(true);
      const hsPayload = {
        protocolVersion: OCP_EVENT_SCHEMA_VERSION,
        appId: tenant.envRow.appId,
        name: tenant.envRow.name,
        kind: "website" as const,
        platform: "ocp" as const,
        environment: "production" as const,
        origin: tenant.envRow.origin,
        appVersion: "1.2.1",
        sdkVersion: "0.2.0",
        gitSha: "abc1234",
        capabilities: ["observability.traffic" as const, "observability.events" as const],
      };
      const rawBody = JSON.stringify(hsPayload);
      const ts = new Date().toISOString();
      const sig = await signConnectorPayload(ts, rawBody, rotated!.handshakeSecret);
      const headers = new Headers({
        Authorization: `Bearer ${rotated!.handshakeSecret}`,
        "x-tavelle-timestamp": ts,
        "x-tavelle-signature": sig,
      });
      const hsRes1 = await processOcpHandshake(env, tenant.db, headers, rawBody, hsPayload);
      expect(hsRes1.ok).toBe(true);
      if (hsRes1.ok) expect(hsRes1.response.deploymentRecorded).toBe(true);

      // Exact replay of the same signed handshake is rejected (HLX-SEC-011).
      const hsReplay = await processOcpHandshake(env, tenant.db, headers, rawBody, hsPayload);
      expect(hsReplay.ok).toBe(false);
      if (!hsReplay.ok) expect(hsReplay.status).toBe(409);

      // A freshly signed retry for the unchanged release is accepted idempotently.
      const ts2 = new Date(Date.now() + 1000).toISOString();
      const sig2 = await signConnectorPayload(ts2, rawBody, rotated!.handshakeSecret);
      const headers2 = new Headers({
        Authorization: `Bearer ${rotated!.handshakeSecret}`,
        "x-tavelle-timestamp": ts2,
        "x-tavelle-signature": sig2,
      });
      const hsRes2 = await processOcpHandshake(env, tenant.db, headers2, rawBody, hsPayload);
      expect(hsRes2.ok).toBe(true);
      if (hsRes2.ok) expect(hsRes2.response.deploymentRecorded).toBe(false);

      const report = await getStructuredEventsAndReleases(tenant.db, scope, { days: 30 });
      const ce = report.customEvents.find((e) => e.eventName === "pilot_cta_clicked");
      expect(ce?.count).toBe(1);
      expect(ce?.valueSum).toBe(5);
      expect(ce?.sampleProps).toEqual({
        note: "contact [redacted-email] or [redacted-key]",
      });
      expect(report.customEvents.find((e) => e.eventName === "media:nexrail-demo:50")?.count).toBe(1);
      expect(report.deployments).toHaveLength(1);
      expect(report.deployments[0]?.gitSha).toBe("abc1234");

      // 3. Cardinality cap drops event #101 per (env, day).
      const envNow = await tenant.db
        .select()
        .from(ocpEnvironments)
        .where(eq(ocpEnvironments.id, tenant.envRow.id))
        .get();
      const flood = Array.from({ length: 100 }, (_, i) => ({
        eventId: `evt_cap_${String(i).padStart(4, "0")}`,
        type: "custom_event" as const,
        name: `cap_ev_${i}`,
        path: "/",
      }));
      const flood1 = await ingestOcpEventBatch(
        tenant.db,
        envNow!,
        {
          schemaVersion: OCP_EVENT_SCHEMA_VERSION,
          environment: "production",
          sessionId: "sess_prod_ok_001",
          deviceCategory: "desktop",
          viewportBucket: "lg",
          events: flood.slice(0, 50),
        },
        new URL(tenant.envRow.origin).hostname,
      );
      const flood2 = await ingestOcpEventBatch(
        tenant.db,
        envNow!,
        {
          schemaVersion: OCP_EVENT_SCHEMA_VERSION,
          environment: "production",
          sessionId: "sess_prod_ok_001",
          deviceCategory: "desktop",
          viewportBucket: "lg",
          events: flood.slice(50, 100),
        },
        new URL(tenant.envRow.origin).hostname,
      );
      expect((flood1.dropped ?? 0) + (flood2.dropped ?? 0)).toBe(2);

      // 4. Purge clears all telemetry and resets healthStatus to pending.
      const purged = await purgeEnvironmentData(tenant.db, scope, tenant.envRow.id, { scope: "all" });
      expect(purged?.environment.healthStatus).toBe("pending");
      const afterPurge = await getStructuredEventsAndReleases(tenant.db, scope, { days: 30 });
      expect(afterPurge.customEvents).toHaveLength(0);

      // 5. Intelligence tool registered & permission-gated.
      const evTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_website_events_and_releases");
      expect(evTool).toBeDefined();
      expect(isToolAuthorised(evTool!, { enabledModules: ["crm"], role: "member" })).toBe(true);
      expect(isToolAuthorised(evTool!, { enabledModules: [], role: "owner" })).toBe(false);
    } finally {
      sqlite.close();
    }
  });
});
