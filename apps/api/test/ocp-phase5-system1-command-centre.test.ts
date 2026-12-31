import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  businesses,
  createDb,
  membershipBusinessAccess,
  memberships,
  ocpBlueprints,
  ocpDailyPageMetrics,
  ocpEnvironments,
  organisations,
} from "@tavelle/db";
import {
  OCP_BLUEPRINT_SCHEMA_VERSION,
  OCP_PROTOCOL_VERSION,
  canonicalJsonStringify,
  type OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import { summarizeBlueprint } from "@hyperlynx/ocp-host";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "phase5-test-secret-with-at-least-32-chars",
    BETTER_AUTH_URL: "https://tavelle.example.com",
  };
}

const dummyCtx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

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

function hashOf(obj: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalJsonStringify(obj)).digest("hex");
}

function buildPartialTwoSectionBlueprint(appId: string): OcpSiteBlueprint {
  const sec1Base = { id: "hero", label: "Hero", order: 0, interactions: [] };
  const sec2Base = { id: "contact", label: "Contact", order: 0, interactions: [] };
  const makePage = (id: string, path: string, title: string, sec?: Record<string, unknown>) => {
    const base = {
      id,
      path,
      title,
      kind: "content" as const,
      headings: [title],
      wordCount: 50,
      technicalMeta: { title },
      sections: sec ? [{ ...sec, contentHash: hashOf(sec) }] : [],
      interactions: [],
    };
    return { ...base, contentHash: hashOf(base as unknown as Record<string, unknown>) };
  };
  const bpBase: Omit<OcpSiteBlueprint, "contentHash"> = {
    schemaVersion: OCP_BLUEPRINT_SCHEMA_VERSION,
    appId,
    appVersion: "1.0.0",
    environment: "production",
    generator: {
      name: "@hyperlynx/ocp-web",
      version: "0.5.0",
      extractedAt: new Date().toISOString(),
      mode: "programmatic",
    },
    technical: { framework: "nextjs", router: "app", locale: "en-GB", consentMode: "notice_opt_out" },
    pages: [
      makePage("home", "/", "Home", sec1Base),
      makePage("services", "/services", "Services"),
      makePage("pricing", "/pricing", "Pricing"),
      makePage("about", "/about", "About"),
      makePage("contact", "/contact", "Contact", sec2Base),
    ],
    funnels: [],
    offers: [],
    designConstraints: {},
    permittedChangeTargets: [],
    experiments: [],
  };
  return {
    ...bpBase,
    contentHash: hashOf(bpBase as unknown as Record<string, unknown>),
  };
}

describe("OCP Phase 05: System 1, Signals, Clusters, Investigations, RBAC & Multi-Tenant Isolation", () => {
  it("runs migration 0041, enforces RBAC, lifecycle validation, cluster/config CRUD, sweeps, digests, and Org/business isolation", async () => {
    const { sqlite, d1, appliedMigrations } = createMigratedTestDb();
    try {
      expect(appliedMigrations.some((m) => m.includes("0041_ocp_phase5"))).toBe(true);

      // Verify all 8 Phase 05 tables exist in SQLite/D1.
      const tableRows = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ocp_%'")
        .all() as Array<{ name: string }>;
      const tableNames = new Set(tableRows.map((r) => r.name));
      for (const expected of [
        "ocp_business_clusters",
        "ocp_monitoring_configs",
        "ocp_signals",
        "ocp_signal_groups",
        "ocp_investigations",
        "ocp_monitoring_jobs",
        "ocp_system1_cache",
        "ocp_inference_usage_daily",
      ]) {
        expect(tableNames.has(expected), `Missing table ${expected}`).toBe(true);
      }

      const env = makeEnv(d1);
      const db = createDb(d1);
      const now = new Date();
      const todayDay = now.toISOString().slice(0, 10);

      // Users
      const ownerA = await signUpSessionCookie(env, "owner.a@p5.test", "Owner A");
      const viewerA = await signUpSessionCookie(env, "viewer.a@p5.test", "Viewer A");
      const restrictedA = await signUpSessionCookie(env, "restricted.a@p5.test", "Restricted A");
      const ownerB = await signUpSessionCookie(env, "owner.b@p5.test", "Owner B");

      // Orgs & businesses
      const orgA = "org_p5_a";
      const bizA1 = "biz_p5_a1"; // partial 2-section blueprint
      const bizA2 = "biz_p5_a2"; // high JS error rate
      const bizA3 = "biz_p5_a3"; // high JS error rate (shares group with bizA2!)
      const orgB = "org_p5_b";
      const bizB1 = "biz_p5_b1";

      await db.insert(organisations).values([
        { id: orgA, name: "Org P5 A", slug: "org-p5-a", status: "active", createdAt: now, updatedAt: now },
        { id: orgB, name: "Org P5 B", slug: "org-p5-b", status: "active", createdAt: now, updatedAt: now },
      ]);
      await db.insert(memberships).values([
        { id: "mem_p5_oa", orgId: orgA, userId: ownerA.userId, role: "owner", status: "active", createdAt: now },
        { id: "mem_p5_va", orgId: orgA, userId: viewerA.userId, role: "viewer", status: "active", createdAt: now },
        { id: "mem_p5_ra", orgId: orgA, userId: restrictedA.userId, role: "viewer", status: "active", createdAt: now },
        { id: "mem_p5_ob", orgId: orgB, userId: ownerB.userId, role: "owner", status: "active", createdAt: now },
      ]);
      await db.insert(businesses).values([
        { id: bizA1, orgId: orgA, name: "Alpha Dispatch", slug: "alpha-dispatch", status: "active", kind: "agency", createdAt: now, updatedAt: now },
        { id: bizA2, orgId: orgA, name: "Alpha Repair One", slug: "alpha-repair-1", status: "active", kind: "service", createdAt: now, updatedAt: now },
        { id: bizA3, orgId: orgA, name: "Alpha Repair Two", slug: "alpha-repair-2", status: "active", kind: "service", createdAt: now, updatedAt: now },
        { id: bizB1, orgId: orgB, name: "Beta Private", slug: "beta-private", status: "active", kind: "service", createdAt: now, updatedAt: now },
      ]);

      // Restrict restrictedA to ONLY bizA1.
      await db.insert(membershipBusinessAccess).values({
        id: "mba_p5_ra_a1",
        orgId: orgA,
        membershipId: "mem_p5_ra",
        businessId: bizA1,
        createdAt: now,
      });

      const caps = JSON.stringify([
        "observability.traffic",
        "observability.engagement",
        "observability.events",
        "observability.health",
        "context.blueprint",
      ]);

      await db.insert(ocpEnvironments).values([
        {
          id: "env_p5_a1",
          orgId: orgA,
          businessId: bizA1,
          appId: "alpha-dispatch",
          name: "Alpha Dispatch Site",
          kind: "website",
          platform: "ocp",
          environment: "production",
          origin: "https://dispatch.example.test",
          siteKey: "ocp_site_p5_a1",
          ingestKey: "ocp_pub_p5_a1_ingest",
          strictOrigin: true,
          appVersion: "1.0.0",
          sdkVersion: "0.5.0",
          protocolVersion: OCP_PROTOCOL_VERSION,
          capabilitiesJson: caps,
          privacyConfigJson: "{}",
          retentionDays: 30,
          status: "active",
          healthStatus: "healthy",
          lastEventAt: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "env_p5_a2",
          orgId: orgA,
          businessId: bizA2,
          appId: "alpha-repair-1",
          name: "Alpha Repair 1 Site",
          kind: "website",
          platform: "ocp",
          environment: "production",
          origin: "https://repair1.example.test",
          siteKey: "ocp_site_p5_a2",
          ingestKey: "ocp_pub_p5_a2_ingest",
          strictOrigin: true,
          appVersion: "1.0.0",
          sdkVersion: "0.5.0",
          protocolVersion: OCP_PROTOCOL_VERSION,
          capabilitiesJson: caps,
          privacyConfigJson: "{}",
          retentionDays: 30,
          status: "active",
          healthStatus: "healthy",
          lastEventAt: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "env_p5_a3",
          orgId: orgA,
          businessId: bizA3,
          appId: "alpha-repair-2",
          name: "Alpha Repair 2 Site",
          kind: "website",
          platform: "ocp",
          environment: "production",
          origin: "https://repair2.example.test",
          siteKey: "ocp_site_p5_a3",
          ingestKey: "ocp_pub_p5_a3_ingest",
          strictOrigin: true,
          appVersion: "1.0.0",
          sdkVersion: "0.5.0",
          protocolVersion: OCP_PROTOCOL_VERSION,
          capabilitiesJson: caps,
          privacyConfigJson: "{}",
          retentionDays: 30,
          status: "active",
          healthStatus: "healthy",
          lastEventAt: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "env_p5_b1",
          orgId: orgB,
          businessId: bizB1,
          appId: "beta-private",
          name: "Beta Private Site",
          kind: "website",
          platform: "ocp",
          environment: "production",
          origin: "https://beta.example.test",
          siteKey: "ocp_site_p5_b1",
          ingestKey: "ocp_pub_p5_b1_ingest",
          strictOrigin: true,
          appVersion: "1.0.0",
          sdkVersion: "0.5.0",
          protocolVersion: OCP_PROTOCOL_VERSION,
          capabilitiesJson: caps,
          privacyConfigJson: "{}",
          retentionDays: 30,
          status: "active",
          healthStatus: "healthy",
          lastEventAt: now,
          createdAt: now,
          updatedAt: now,
        },
      ]);

      // Seed partial 2-section Blueprint on bizA1 to trigger instrumentation_gap.
      const partialBp = buildPartialTwoSectionBlueprint("alpha-dispatch");
      await db.insert(ocpBlueprints).values({
        id: "bp_p5_a1",
        orgId: orgA,
        businessId: bizA1,
        environmentId: "env_p5_a1",
        appId: "alpha-dispatch",
        appVersion: "1.0.0",
        schemaVersion: OCP_BLUEPRINT_SCHEMA_VERSION,
        contentHash: partialBp.contentHash,
        blueprintJson: JSON.stringify(partialBp),
        summaryJson: JSON.stringify(summarizeBlueprint(partialBp)),
        pageCount: 5,
        sectionCount: 2,
        interactionCount: 0,
        funnelCount: 0,
        createdAt: now,
      });

      // Seed daily metrics: bizA1 healthy, bizA2 & bizA3 high client error rates (shared spike!).
      await db.insert(ocpDailyPageMetrics).values([
        {
          id: "dpm_p5_a1",
          orgId: orgA,
          businessId: bizA1,
          environmentId: "env_p5_a1",
          day: todayDay,
          path: "/",
          deviceCategory: "desktop",
          sourceChannel: "organic",
          pageviews: 220,
          sessions: 120,
          entries: 120,
          exits: 30,
          jsErrors: 0,
          failedRequests: 0,
          lcpSumMs: 1200 * 20,
          lcpCount: 20,
          updatedAt: now,
        },
        {
          id: "dpm_p5_a2",
          orgId: orgA,
          businessId: bizA2,
          environmentId: "env_p5_a2",
          day: todayDay,
          path: "/",
          deviceCategory: "desktop",
          sourceChannel: "organic",
          pageviews: 180,
          sessions: 100,
          entries: 100,
          exits: 25,
          jsErrors: 18,
          failedRequests: 4,
          lcpSumMs: 1500 * 20,
          lcpCount: 20,
          updatedAt: now,
        },
        {
          id: "dpm_p5_a3",
          orgId: orgA,
          businessId: bizA3,
          environmentId: "env_p5_a3",
          day: todayDay,
          path: "/",
          deviceCategory: "desktop",
          sourceChannel: "organic",
          pageviews: 200,
          sessions: 110,
          entries: 110,
          exits: 28,
          jsErrors: 22,
          failedRequests: 5,
          lcpSumMs: 1400 * 20,
          lcpCount: 20,
          updatedAt: now,
        },
      ]);

      const ownerACookie = `${ownerA.cookie}; ${ACTIVE_ORG_COOKIE}=${orgA}; ${ACTIVE_BUSINESS_COOKIE}=${bizA1}`;
      const viewerACookie = `${viewerA.cookie}; ${ACTIVE_ORG_COOKIE}=${orgA}; ${ACTIVE_BUSINESS_COOKIE}=${bizA1}`;
      const restrictedACookie = `${restrictedA.cookie}; ${ACTIVE_ORG_COOKIE}=${orgA}; ${ACTIVE_BUSINESS_COOKIE}=${bizA1}`;
      const ownerBCookie = `${ownerB.cookie}; ${ACTIVE_ORG_COOKIE}=${orgB}; ${ACTIVE_BUSINESS_COOKIE}=${bizB1}`;

      // 1. Cluster CRUD + RBAC
      const viewerCreateCluster = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/clusters", {
          method: "POST",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            name: "Should Fail",
            slug: "should-fail",
            criteria: { businessIds: [bizA2, bizA3] },
          }),
        }),
        env,
        dummyCtx,
      );
      expect(viewerCreateCluster.status).toBe(403);

      const createClusterRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/clusters", {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            name: "Repair Group",
            slug: "repair-group",
            description: "Alpha repair sites",
            criteria: { businessIds: [bizA2, bizA3] },
            minCohortSize: 2,
            enabled: true,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(createClusterRes.status).toBe(200);
      const createdClusterData = (await createClusterRes.json()) as { ok: boolean; cluster: { id: string; slug: string } };
      expect(createdClusterData.ok).toBe(true);
      expect(createdClusterData.cluster.slug).toBe("repair-group");

      const listClustersRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/clusters", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(listClustersRes.status).toBe(200);
      const listClustersData = (await listClustersRes.json()) as { clusters: Array<{ id: string }> };
      expect(listClustersData.clusters.some((c) => c.id === createdClusterData.cluster.id)).toBe(true);

      // 2. Monitoring config GET/PUT + RBAC
      const viewerPutConfig = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/config", {
          method: "PUT",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            scopeKind: "portfolio",
            scopeTargetId: orgA,
            enabled: true,
            cadences: [],
            notificationPolicy: {
              urgentSeverityThreshold: "high",
              cooldownMinutes: 120,
              digestEnabled: true,
              suppressInsufficientEvidence: true,
              maxAlertsPerDay: 5,
            },
            budget: {
              dailyModelCallLimit: 10,
              dailyTokenLimit: 25000,
              dailyCostMicroUsdLimit: 50000,
              maxConcurrency: 2,
              cacheTtlMinutes: 360,
            },
          }),
        }),
        env,
        dummyCtx,
      );
      expect(viewerPutConfig.status).toBe(403);

      const getCfgRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/config", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(getCfgRes.status).toBe(200);
      const getCfgData = (await getCfgRes.json()) as { config: { cadences: unknown[]; budget: { dailyModelCallLimit: number } } };
      expect(getCfgData.config.cadences.length).toBeGreaterThan(0);

      const putCfgRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/config", {
          method: "PUT",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            scopeKind: "portfolio",
            scopeTargetId: orgA,
            enabled: true,
            cadences: getCfgData.config.cadences,
            notificationPolicy: {
              urgentSeverityThreshold: "high",
              cooldownMinutes: 120,
              digestEnabled: true,
              suppressInsufficientEvidence: true,
              maxAlertsPerDay: 10,
            },
            budget: {
              dailyModelCallLimit: 1,
              dailyTokenLimit: 10000,
              dailyCostMicroUsdLimit: 20000,
              maxConcurrency: 2,
              cacheTtlMinutes: 360,
            },
          }),
        }),
        env,
        dummyCtx,
      );
      expect(putCfgRes.status).toBe(200);
      const putCfgData = (await putCfgRes.json()) as { config: { budget: { dailyModelCallLimit: number } } };
      expect(putCfgData.config.budget.dailyModelCallLimit).toBe(1);

      // 3. Trigger monitoring sweep (viewer forbidden, owner succeeds, duplicate skipped)
      const viewerRunRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/run", {
          method: "POST",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify({ cadence: "statistical_performance" }),
        }),
        env,
        dummyCtx,
      );
      expect(viewerRunRes.status).toBe(403);

      const runRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/run", {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            scopeKind: "portfolio",
            cadence: "statistical_performance",
            windowDays: 30,
            force: false,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(runRes.status, await runRes.clone().text()).toBe(200);
      const runData = (await runRes.json()) as {
        status: string;
        businessesChecked: number;
        signalsDetected: number;
        groupsCreatedOrUpdated: number;
        investigationsPrepared: number;
        error?: string;
      };
      expect(runData.status, runData.error ?? JSON.stringify(runData)).toBe("completed");
      expect(runData.businessesChecked).toBe(3);
      expect(runData.signalsDetected).toBeGreaterThanOrEqual(3);

      const dupRunRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/run", {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({
            scopeKind: "portfolio",
            cadence: "statistical_performance",
            windowDays: 30,
            force: false,
          }),
        }),
        env,
        dummyCtx,
      );
      expect(dupRunRes.status).toBe(200);
      const dupRunData = (await dupRunRes.json()) as { status: string };
      expect(dupRunData.status).toBe("skipped_duplicate");

      // 4. Read Command Centre, signals, groups, investigations, jobs, usage, daily & weekly digest
      const ccRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/command-centre", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(ccRes.status).toBe(200);
      const cc = (await ccRes.json()) as {
        summary: { totalBusinesses: number; openSignalsCount: number; groupedIssueCount: number };
        businesses: Array<{ id: string }>;
        usageSummary: { dailyModelCallLimit: number };
      };
      expect(cc.summary.totalBusinesses).toBe(3);
      expect(cc.summary.openSignalsCount).toBeGreaterThanOrEqual(3);
      expect(cc.usageSummary.dailyModelCallLimit).toBe(1);

      const sigsRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/signals", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(sigsRes.status).toBe(200);
      const sigsData = (await sigsRes.json()) as {
        signals: Array<{ id: string; businessId: string | null; category: string; signalCode: string; status: string }>;
      };
      const gapSignal = sigsData.signals.find((s) => s.businessId === bizA1 && s.category === "instrumentation_gap");
      const errSignalA2 = sigsData.signals.find((s) => s.businessId === bizA2 && s.category === "reliability");
      expect(gapSignal).toBeDefined();
      expect(errSignalA2).toBeDefined();

      const groupsRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/signals/groups", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(groupsRes.status).toBe(200);
      const groupsData = (await groupsRes.json()) as { groups: Array<{ affectedBusinessIds: string[]; category: string }> };
      expect(groupsData.groups.some((g) => g.affectedBusinessIds.includes(bizA2) && g.affectedBusinessIds.includes(bizA3))).toBe(true);

      const invRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/investigations", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(invRes.status).toBe(200);
      const invData = (await invRes.json()) as { investigations: Array<{ id: string; recommendedSystem2Provider: string }> };
      expect(invData.investigations.length).toBeGreaterThanOrEqual(1);
      expect(invData.investigations[0]?.recommendedSystem2Provider).toBe("gemini");

      const patchInvRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/investigations/${invData.investigations[0]!.id}`, {
          method: "PATCH",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ status: "in_review" }),
        }),
        env,
        dummyCtx,
      );
      expect(patchInvRes.status).toBe(200);

      const jobsRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/jobs", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(jobsRes.status).toBe(200);
      const jobsData = (await jobsRes.json()) as { jobs: Array<{ status: string }> };
      expect(jobsData.jobs.length).toBeGreaterThanOrEqual(1);

      const usageRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/usage?days=7", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(usageRes.status).toBe(200);
      const usageData = (await usageRes.json()) as { budget: { dailyModelCallLimit: number }; totals: { deterministicSkips: number } };
      expect(usageData.budget.dailyModelCallLimit).toBe(1);
      expect(usageData.totals.deterministicSkips).toBeGreaterThanOrEqual(1);

      const dailyDigestRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/digest?kind=daily", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(dailyDigestRes.status).toBe(200);
      expect(((await dailyDigestRes.json()) as { digest: { kind: string } }).digest.kind).toBe("daily");

      const weeklyDigestRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/digest?kind=weekly", {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(weeklyDigestRes.status).toBe(200);
      expect(((await weeklyDigestRes.json()) as { digest: { kind: string } }).digest.kind).toBe("weekly");

      // 5. Signal lifecycle actions (dismiss without reason -> 400, with reason -> 200, ack/snooze/resolve/reopen)
      const targetId = errSignalA2!.id;
      const viewerAction = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/signals/${targetId}/action`, {
          method: "POST",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify({ action: "acknowledge" }),
        }),
        env,
        dummyCtx,
      );
      expect(viewerAction.status).toBe(403);

      const dismissEmpty = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/signals/${targetId}/action`, {
          method: "POST",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify({ action: "dismiss", reason: "" }),
        }),
        env,
        dummyCtx,
      );
      expect(dismissEmpty.status).toBe(400);

      for (const payload of [
        { action: "acknowledge", expected: "acknowledged" },
        { action: "snooze", snoozeUntil: new Date(Date.now() + 3600_000).toISOString(), expected: "snoozed" },
        { action: "dismiss", reason: "Known deploy issue under rollback", expected: "dismissed" },
        { action: "resolve", expected: "resolved" },
        { action: "reopen", expected: "reopened" },
      ]) {
        const res = await app.fetch(
          new Request(`https://tavelle.example.com/api/ocp/v1/signals/${targetId}/action`, {
            method: "POST",
            headers: { cookie: ownerACookie, "content-type": "application/json" },
            body: JSON.stringify({
              action: payload.action,
              ...("reason" in payload ? { reason: payload.reason } : {}),
              ...("snoozeUntil" in payload ? { snoozeUntil: payload.snoozeUntil } : {}),
            }),
          }),
          env,
          dummyCtx,
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { ok: boolean; signal: { status: string } };
        expect(body.ok).toBe(true);
        expect(body.signal.status).toBe(payload.expected);
      }

      // 6. Org B isolation (sees ZERO Org A records)
      const bSigs = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/signals", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { signals: unknown[] };
      expect(bSigs.signals).toHaveLength(0);

      const bClusters = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/clusters", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { clusters: unknown[] };
      expect(bClusters.clusters).toHaveLength(0);

      const bInv = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/investigations", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { investigations: unknown[] };
      expect(bInv.investigations).toHaveLength(0);

      const bJobs = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/monitoring/jobs", { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      )).json()) as { jobs: unknown[] };
      expect(bJobs.jobs).toHaveLength(0);

      // 7. Restricted-member allowedBusinessIds filtering
      const rForbiddenQuery = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/signals?businessId=${bizA2}`, {
          headers: { cookie: restrictedACookie },
        }),
        env,
        dummyCtx,
      );
      expect(rForbiddenQuery.status).toBe(403);

      const rForbiddenDetail = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/signals/${targetId}`, {
          headers: { cookie: restrictedACookie },
        }),
        env,
        dummyCtx,
      );
      expect(rForbiddenDetail.status).toBe(404);

      const rSigs = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/signals", { headers: { cookie: restrictedACookie } }),
        env,
        dummyCtx,
      )).json()) as { signals: Array<{ businessId: string | null }> };
      expect(rSigs.signals.length).toBeGreaterThanOrEqual(1);
      expect(rSigs.signals.every((s) => s.businessId === bizA1)).toBe(true);

      const rCc = (await (await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/command-centre", { headers: { cookie: restrictedACookie } }),
        env,
        dummyCtx,
      )).json()) as { businesses: Array<{ id: string }> };
      expect(rCc.businesses.map((b) => b.id)).toEqual([bizA1]);

      // 8. Delete cluster cleanup
      const delRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/monitoring/clusters/${createdClusterData.cluster.id}`, {
          method: "DELETE",
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(delRes.status).toBe(200);
    } finally {
      sqlite.close();
    }
  });
});
