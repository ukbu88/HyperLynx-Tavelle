import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  businesses,
  businessModuleConfig,
  clients,
  createDb,
  memberships,
  ocpBlueprints,
  ocpDeployments,
  ocpEnvironments,
  ocpEventsRaw,
  opportunities,
  organisations,
  pipelines,
  pipelineStages,
  user,
} from "@tavelle/db";
import {
  OCP_BLUEPRINT_SCHEMA_VERSION,
  OCP_PROTOCOL_VERSION,
  canonicalJsonStringify,
  type OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import { rotateEnvironmentHandshakeSecret } from "../src/ocp/registry/service.js";
import { createMigratedTestDb } from "./sqlite-d1.js";

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    FILES: {} as R2Bucket,
    BETTER_AUTH_SECRET: "phase3-4-test-secret-with-at-least-32-chars",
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

function signedHandshakeRequest(
  secret: string,
  payload: Record<string, unknown>,
  nonce: string,
): Request {
  const timestamp = new Date().toISOString();
  const body = JSON.stringify({
    protocolVersion: OCP_PROTOCOL_VERSION,
    ...payload,
    nonce,
  });
  const signature = `sha256=${createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex")}`;
  return new Request("https://tavelle.example.com/api/ocp/v1/handshake", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${secret}`,
      "x-tavelle-protocol-version": OCP_PROTOCOL_VERSION,
      "x-tavelle-timestamp": timestamp,
      "x-tavelle-signature": signature,
      "x-tavelle-nonce": nonce,
    },
    body,
  });
}

function hashBlueprintCanonical(bp: Record<string, unknown>): string {
  const copy: Record<string, unknown> = { ...bp };
  delete copy.contentHash;
  if (copy.generator && typeof copy.generator === "object" && !Array.isArray(copy.generator)) {
    const gen = { ...(copy.generator as Record<string, unknown>) };
    delete gen.extractedAt;
    copy.generator = gen;
  }
  return createHash("sha256").update(canonicalJsonStringify(copy)).digest("hex");
}

function buildTestBlueprint(appId: string, appVersion: string, gitSha: string): OcpSiteBlueprint {
  const hashOf = (obj: Record<string, unknown>) =>
    createHash("sha256").update(canonicalJsonStringify(obj)).digest("hex");

  const homeSectionBase = {
    id: "hero",
    label: "Hero",
    order: 0,
    interactions: [
      { id: "hero-cta", kind: "cta" as const, label: "Request Pilot", intent: "demo_request", sectionId: "hero" },
    ],
  };
  const homePageBase = {
    id: "home",
    path: "/",
    title: "Home",
    kind: "landing" as const,
    headings: ["Enterprise Platform"],
    wordCount: 120,
    technicalMeta: { title: "Home" },
    sections: [{ ...homeSectionBase, contentHash: hashOf(homeSectionBase) }],
    interactions: [
      { id: "hero-cta", kind: "cta" as const, label: "Request Pilot", intent: "demo_request", sectionId: "hero" },
    ],
  };
  const pilotSectionBase = {
    id: "pilot-form-section",
    label: "Pilot Form",
    order: 0,
    interactions: [
      { id: "pilot-form", kind: "form" as const, sectionId: "pilot-form-section", fieldNames: ["name", "email", "company"] },
    ],
  };
  const pilotPageBase = {
    id: "pilot",
    path: "/pilot",
    title: "Request Pilot",
    kind: "conversion" as const,
    headings: ["Start your pilot"],
    wordCount: 80,
    technicalMeta: { title: "Request Pilot" },
    sections: [{ ...pilotSectionBase, contentHash: hashOf(pilotSectionBase) }],
    interactions: [
      { id: "pilot-form", kind: "form" as const, sectionId: "pilot-form-section", fieldNames: ["name", "email", "company"] },
    ],
  };

  const base: Omit<OcpSiteBlueprint, "contentHash"> = {
    schemaVersion: OCP_BLUEPRINT_SCHEMA_VERSION,
    appId,
    appVersion,
    environment: "production",
    gitSha,
    generator: {
      name: "@hyperlynx/ocp-web",
      version: "0.4.0",
      extractedAt: new Date().toISOString(),
      mode: "programmatic",
    },
    technical: { framework: "nextjs", router: "app", locale: "en-GB", consentMode: "notice_opt_out" },
    pages: [
      { ...homePageBase, contentHash: hashOf(homePageBase) },
      { ...pilotPageBase, contentHash: hashOf(pilotPageBase) },
    ],
    funnels: [
      {
        id: "pilot-funnel",
        name: "Pilot Acquisition Funnel",
        primary: true,
        steps: [
          { id: "land", label: "Landing", match: { kind: "page_view", value: "/" } },
          { id: "cta", label: "Hero CTA", match: { kind: "cta_click", value: "hero-cta" } },
          { id: "start", label: "Form Start", match: { kind: "form_start", value: "pilot-form" } },
          { id: "confirmed", label: "Confirmed Lead", match: { kind: "conversion_confirmed", value: "conversion_confirmed" }, authority: "host_confirmed" },
        ],
      },
    ],
    offers: [
      { id: "tap-pilot", name: "TAP Pilot", kind: "pilot", routePath: "/pilot", active: true },
    ],
    designConstraints: {
      brandVoice: "Authoritative and concise",
      prohibitedClaims: ["100% uptime guaranteed"],
    },
    permittedChangeTargets: [
      { id: "hero-headline", kind: "headline", routePath: "/", sectionId: "hero", maxLength: 80, requiresHumanApproval: true },
    ],
    experiments: [
      { id: "hero_copy", name: "Hero Copy", status: "active", variants: ["control", "b2b_focus"], primaryMetric: "conversionRatePct", routePaths: ["/"] },
    ],
  };
  return {
    ...base,
    contentHash: hashBlueprintCanonical(base as unknown as Record<string, unknown>),
  };
}

describe("OCP Phase 03 + Phase 04: Blueprints, Business Context, Analytics, RBAC & Isolation", () => {
  it("supports hash-first blueprint handshake, phase 04 telemetry, all analytics APIs, RBAC, finance gating, and tenant isolation", async () => {
    const { sqlite, d1 } = createMigratedTestDb();
    try {
      const env = makeEnv(d1);
      const db = createDb(d1);
      const now = new Date();

      // Users
      const ownerA = await signUpSessionCookie(env, "owner.a@p34.test", "Owner A");
      const viewerA = await signUpSessionCookie(env, "viewer.a@p34.test", "Viewer A");
      const ownerB = await signUpSessionCookie(env, "owner.b@p34.test", "Owner B");

      // Seed Org A / Biz A
      const orgA = "org_p34_a";
      const bizA = "biz_p34_a";
      const envAId = "env_p34_a";
      const siteKeyA = "ocp_site_p34_a_001";
      const ingestKeyA = "ocp_pub_p34_a_ingest_1234567890";
      const leadTokenA = "tvl_lead_p34_a_1234567890";

      // Seed Org B / Biz B
      const orgB = "org_p34_b";
      const bizB = "biz_p34_b";
      const envBId = "env_p34_b";

      await db.insert(organisations).values([
        { id: orgA, name: "Org A", slug: "org-p34-a", status: "active", createdAt: now, updatedAt: now },
        { id: orgB, name: "Org B", slug: "org-p34-b", status: "active", createdAt: now, updatedAt: now },
      ]);
      await db.insert(memberships).values([
        { id: "mem_p34_oa", orgId: orgA, userId: ownerA.userId, role: "owner", status: "active", createdAt: now },
        { id: "mem_p34_va", orgId: orgA, userId: viewerA.userId, role: "viewer", status: "active", createdAt: now },
        { id: "mem_p34_ob", orgId: orgB, userId: ownerB.userId, role: "owner", status: "active", createdAt: now },
      ]);
      await db.insert(businesses).values([
        { id: bizA, orgId: orgA, name: "Alpha Co", slug: "alpha-p34", status: "active", kind: "service", inboundLeadToken: leadTokenA, createdAt: now, updatedAt: now },
        { id: bizB, orgId: orgB, name: "Beta Co", slug: "beta-p34", status: "active", kind: "service", inboundLeadToken: "tvl_lead_p34_b_1234567890", createdAt: now, updatedAt: now },
      ]);
      await db.insert(businessModuleConfig).values([
        { id: "bm_a_crm", orgId: orgA, businessId: bizA, moduleKey: "crm", enabled: true, updatedAt: now },
        { id: "bm_a_sales", orgId: orgA, businessId: bizA, moduleKey: "sales", enabled: true, updatedAt: now },
        { id: "bm_b_crm", orgId: orgB, businessId: bizB, moduleKey: "crm", enabled: true, updatedAt: now },
        { id: "bm_b_sales", orgId: orgB, businessId: bizB, moduleKey: "sales", enabled: true, updatedAt: now },
      ]);
      await db.insert(pipelines).values({
        id: "pipe_p34_a",
        orgId: orgA,
        businessId: bizA,
        name: "Enterprise Sales",
        position: 0,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(pipelineStages).values({
        id: "stage_p34_a_new",
        orgId: orgA,
        businessId: bizA,
        pipelineId: "pipe_p34_a",
        name: "New",
        position: 0,
        createdAt: now,
      });
      await db.insert(ocpEnvironments).values([
        {
          id: envAId,
          orgId: orgA,
          businessId: bizA,
          appId: "alpha-site",
          name: "Alpha Site",
          kind: "website",
          platform: "ocp",
          environment: "production",
          origin: "https://alpha.example.test",
          siteKey: siteKeyA,
          ingestKey: ingestKeyA,
          strictOrigin: true,
          appVersion: "3.0.0",
          sdkVersion: "0.4.0",
          protocolVersion: OCP_PROTOCOL_VERSION,
          capabilitiesJson: JSON.stringify([
            "observability.traffic",
            "observability.engagement",
            "observability.events",
            "observability.health",
            "context.blueprint",
          ]),
          privacyConfigJson: "{}",
          retentionDays: 30,
          status: "active",
          healthStatus: "healthy",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: envBId,
          orgId: orgB,
          businessId: bizB,
          appId: "beta-site",
          name: "Beta Site",
          kind: "website",
          platform: "ocp",
          environment: "production",
          origin: "https://beta.example.test",
          siteKey: "ocp_site_p34_b_001",
          ingestKey: "ocp_pub_p34_b_ingest_1234567890",
          strictOrigin: true,
          appVersion: "1.0.0",
          sdkVersion: "0.4.0",
          protocolVersion: OCP_PROTOCOL_VERSION,
          capabilitiesJson: JSON.stringify(["observability.traffic", "context.blueprint"]),
          privacyConfigJson: "{}",
          retentionDays: 30,
          status: "active",
          healthStatus: "healthy",
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const rotatedA = await rotateEnvironmentHandshakeSecret(
        env,
        db,
        { orgId: orgA, businessId: bizA, membershipId: "mem_p34_oa", actorUserId: ownerA.userId, role: "owner", businessName: "Alpha Co", businessSlug: "alpha-p34", businessKind: "service" },
        envAId,
      );
      expect(rotatedA).not.toBeNull();
      const hsSecretA = rotatedA!.handshakeSecret;

      const ownerACookie = `${ownerA.cookie}; ${ACTIVE_ORG_COOKIE}=${orgA}; ${ACTIVE_BUSINESS_COOKIE}=${bizA}`;
      const viewerACookie = `${viewerA.cookie}; ${ACTIVE_ORG_COOKIE}=${orgA}; ${ACTIVE_BUSINESS_COOKIE}=${bizA}`;
      const ownerBCookie = `${ownerB.cookie}; ${ACTIVE_ORG_COOKIE}=${orgB}; ${ACTIVE_BUSINESS_COOKIE}=${bizB}`;

      // 1. Hash-first Blueprint handshake: needed -> stored -> unchanged
      const blueprintV1 = buildTestBlueprint("alpha-site", "4.0.0", "aaaa1111bbbb2222cccc3333dddd4444eeee5555");
      const baseHsPayload = {
        appId: "alpha-site",
        name: "Alpha Site",
        kind: "website",
        platform: "ocp",
        environment: "production",
        origin: "https://alpha.example.test",
        appVersion: "4.0.0",
        sdkVersion: "0.4.0",
        gitSha: "aaaa1111bbbb2222cccc3333dddd4444eeee5555",
        capabilities: [
          "observability.traffic",
          "observability.engagement",
          "observability.events",
          "observability.health",
          "context.blueprint",
        ],
      };

      const hs1 = await app.fetch(
        signedHandshakeRequest(hsSecretA, { ...baseHsPayload, blueprintHash: blueprintV1.contentHash }, "nonce_p34_00001"),
        env,
        dummyCtx,
      );
      expect(hs1.status).toBe(200);
      const hs1Data = (await hs1.json()) as { ok: boolean; blueprintStatus: string; deploymentId: string; deploymentRecorded: boolean };
      expect(hs1Data.ok).toBe(true);
      expect(hs1Data.blueprintStatus).toBe("needed");
      expect(hs1Data.deploymentRecorded).toBe(true);
      expect(hs1Data.deploymentId).toBeTruthy();

      const hs2 = await app.fetch(
        signedHandshakeRequest(
          hsSecretA,
          { ...baseHsPayload, blueprintHash: blueprintV1.contentHash, blueprint: blueprintV1 },
          "nonce_p34_00002",
        ),
        env,
        dummyCtx,
      );
      expect(hs2.status).toBe(200);
      const hs2Data = (await hs2.json()) as { ok: boolean; blueprintStatus: string; blueprintId: string; blueprintHash: string };
      expect(hs2Data.ok).toBe(true);
      expect(hs2Data.blueprintStatus).toBe("stored");
      expect(hs2Data.blueprintId).toBeTruthy();
      expect(hs2Data.blueprintHash).toBe(blueprintV1.contentHash);

      const hs3 = await app.fetch(
        signedHandshakeRequest(hsSecretA, { ...baseHsPayload, blueprintHash: blueprintV1.contentHash }, "nonce_p34_00003"),
        env,
        dummyCtx,
      );
      expect(hs3.status).toBe(200);
      const hs3Data = (await hs3.json()) as { ok: boolean; blueprintStatus: string };
      expect(hs3Data.blueprintStatus).toBe("unchanged");

      // Deployment linkage check
      const depsRows = await db.select().from(ocpDeployments).where(eq(ocpDeployments.environmentId, envAId)).all();
      expect(depsRows.some((d) => d.id === hs1Data.deploymentId && d.blueprintHash === blueprintV1.contentHash)).toBe(true);
      const bpRows = await db.select().from(ocpBlueprints).where(eq(ocpBlueprints.environmentId, envAId)).all();
      expect(bpRows).toHaveLength(1);

      // Blueprint history & detail API
      const listBpRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/blueprints?environmentId=${envAId}`, {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(listBpRes.status).toBe(200);
      const listBpData = (await listBpRes.json()) as { blueprints: Array<{ id: string; contentHash: string }> };
      expect(listBpData.blueprints).toHaveLength(1);
      expect(listBpData.blueprints[0]!.id).toBe(hs2Data.blueprintId);
      expect(listBpData.blueprints[0]!.contentHash).toBe(blueprintV1.contentHash);

      const detailBpRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/blueprints/${hs2Data.blueprintId}`, {
          headers: { cookie: ownerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(detailBpRes.status).toBe(200);
      const detailBpData = (await detailBpRes.json()) as { blueprint: OcpSiteBlueprint };
      expect(detailBpData.blueprint.contentHash).toBe(blueprintV1.contentHash);

      // 2. Phase 04 telemetry ingestion + late event + HLX-SEC-010 forged conversion rejection
      const nowIso = new Date().toISOString();
      const lateIso = new Date(Date.now() - 10 * 60_000).toISOString();
      const ingestRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${ingestKeyA}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://alpha.example.test",
          },
          body: JSON.stringify({
            schemaVersion: OCP_PROTOCOL_VERSION,
            siteKey: siteKeyA,
            siteVersion: "4.0.0",
            deploymentId: hs1Data.deploymentId,
            sessionId: "sess_p34_001",
            deviceCategory: "desktop",
            viewportBucket: "lg",
            experiments: { hero_copy: "b2b_focus" },
            sentAt: nowIso,
            events: [
              { eventId: "evt_p34_01", type: "pageview", path: "/", occurredAt: nowIso },
              { eventId: "evt_p34_02", type: "cta_impression", path: "/", targetId: "hero-cta", sectionId: "hero", label: "Request Pilot", intent: "demo_request", occurredAt: nowIso },
              { eventId: "evt_p34_03", type: "interaction_click", path: "/", sectionId: "hero", semanticTarget: "hero-cta", label: "Request Pilot", isInteractive: true, frustration: false, occurredAt: nowIso },
              { eventId: "evt_p34_04", type: "navigation_click", path: "/", destinationPath: "/pilot", targetId: "hero-cta", label: "Request Pilot", navRegion: "inline", occurredAt: nowIso },
              { eventId: "evt_p34_05", type: "pageview", path: "/pilot", occurredAt: nowIso },
              { eventId: "evt_p34_06", type: "form_interaction", path: "/pilot", formId: "pilot-form", action: "start", sectionId: "pilot-form-section", lastFocusedField: "name", fieldCount: 3, occurredAt: nowIso },
              { eventId: "evt_p34_07", type: "form_interaction", path: "/pilot", formId: "pilot-form", action: "validation_error", sectionId: "pilot-form-section", lastFocusedField: "email", errorFields: ["email"], errorCount: 1, fieldCount: 3, occurredAt: nowIso },
              { eventId: "evt_p34_08", type: "form_interaction", path: "/pilot", formId: "pilot-form", action: "submit_attempt", sectionId: "pilot-form-section", lastFocusedField: "company", fieldCount: 3, occurredAt: nowIso },
              { eventId: "evt_p34_09", type: "media_progress", path: "/", mediaId: "intro-video", milestone: "play", sectionId: "hero", occurredAt: nowIso },
              { eventId: "evt_p34_10", type: "media_progress", path: "/", mediaId: "intro-video", milestone: 100, sectionId: "hero", occurredAt: nowIso },
              { eventId: "evt_p34_late", type: "pageview", path: "/", occurredAt: lateIso },
            ],
          }),
        }),
        env,
        dummyCtx,
      );
      expect(ingestRes.status, await ingestRes.clone().text()).toBe(202);

      const lateRaw = await db
        .select()
        .from(ocpEventsRaw)
        .where(and(eq(ocpEventsRaw.environmentId, envAId), eq(ocpEventsRaw.eventId, "evt_p34_late")))
        .get();
      expect(lateRaw?.isLate).toBe(true);

      // HLX-SEC-010: forged conversion_confirmed rejected
      const forgedRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/events/${ingestKeyA}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://alpha.example.test",
          },
          body: JSON.stringify({
            schemaVersion: OCP_PROTOCOL_VERSION,
            siteKey: siteKeyA,
            sessionId: "sess_p34_forge",
            events: [
              { eventId: "e_forge_1", type: "conversion_confirmed", path: "/pilot", kind: "lead_created" },
            ],
          }),
        }),
        env,
        dummyCtx,
      );
      expect(forgedRes.status).toBe(400);

      // Record authoritative host conversion via inbound lead webhook & mark opportunity won with revenue
      const leadRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/inbound/leads/${leadTokenA}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Enterprise Buyer",
            email: "buyer@enterprise.test",
            wants: "TAP Pilot",
            externalId: "P34-LEAD-001",
            leadKind: "enquiry",
            ocpAttribution: {
              websiteKey: siteKeyA,
              sessionId: "sess_p34_001",
              entryPath: "/",
              conversionPath: "/pilot",
              experiments: { hero_copy: "b2b_focus" },
              appVersion: "4.0.0",
              deploymentId: hs1Data.deploymentId,
              touchedContentSlugs: [],
            },
          }),
        }),
        env,
        dummyCtx,
      );
      expect(leadRes.status).toBe(201);
      const leadData = (await leadRes.json()) as { opportunityId: string; customerId: string };

      await db
        .update(opportunities)
        .set({ status: "won", valueCents: 250_000, updatedAt: new Date() })
        .where(eq(opportunities.id, leadData.opportunityId));

      // Sanity check client exists
      expect(await db.select().from(clients).where(eq(clients.id, leadData.customerId)).get()).toBeTruthy();

      // 3. Business Context PUT/GET RBAC (owner succeeds, viewer gets 403)
      const ctxBody = {
        environmentId: envAId,
        context: {
          industry: "Enterprise SaaS",
          commercialObjectives: [{ id: "obj-1", title: "Book TAP pilots", priority: "primary" }],
          primaryConversions: ["Confirmed pilot enquiry"],
          geographicMarkets: ["GB", "US"],
          brandPrinciples: ["Evidence-led claims only"],
        },
      };

      const viewerPutRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/context", {
          method: "PUT",
          headers: { cookie: viewerACookie, "content-type": "application/json" },
          body: JSON.stringify(ctxBody),
        }),
        env,
        dummyCtx,
      );
      expect(viewerPutRes.status).toBe(403);

      const ownerPutRes = await app.fetch(
        new Request("https://tavelle.example.com/api/ocp/v1/context", {
          method: "PUT",
          headers: { cookie: ownerACookie, "content-type": "application/json" },
          body: JSON.stringify(ctxBody),
        }),
        env,
        dummyCtx,
      );
      expect(ownerPutRes.status).toBe(200);

      const getCtxRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/context?environmentId=${envAId}`, {
          headers: { cookie: viewerACookie },
        }),
        env,
        dummyCtx,
      );
      expect(getCtxRes.status).toBe(200);
      const getCtxData = (await getCtxRes.json()) as { context: { industry: string; primaryConversions: string[] } };
      expect(getCtxData.context.industry).toBe("Enterprise SaaS");
      expect(getCtxData.context.primaryConversions).toEqual(["Confirmed pilot enquiry"]);

      // 4. All new Phase 04 GET analytics endpoints
      const funnelsRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/funnels?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(funnelsRes.status).toBe(200);
      const funnelsData = (await funnelsRes.json()) as { funnels: Array<{ id: string; source: string; steps: Array<{ sessions: number }> }> };
      expect(funnelsData.funnels[0]?.id).toBe("pilot-funnel");
      expect(funnelsData.funnels[0]?.source).toBe("blueprint");
      expect(funnelsData.funnels[0]?.steps[0]?.sessions).toBe(1);
      expect(funnelsData.funnels[0]?.steps[3]?.sessions).toBe(1);

      const interactionsRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/interactions?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(interactionsRes.status).toBe(200);
      const interactionsData = (await interactionsRes.json()) as {
        ctas: Array<{ targetId: string; impressions: number; clicks: number }>;
        navigationFlows: Array<{ fromPath: string; destinationPath: string }>;
      };
      expect(interactionsData.ctas.some((c) => c.targetId === "hero-cta" && c.impressions >= 1 && c.clicks >= 1)).toBe(true);
      expect(interactionsData.navigationFlows.some((n) => n.fromPath === "/" && n.destinationPath === "/pilot")).toBe(true);

      const mediaRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/media?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(mediaRes.status).toBe(200);
      const mediaData = (await mediaRes.json()) as { items: Array<{ mediaId: string; plays: number; completions: number }> };
      expect(mediaData.items.some((m) => m.mediaId === "intro-video" && m.plays >= 1 && m.completions >= 1)).toBe(true);

      const pagesRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/pages?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(pagesRes.status).toBe(200);
      const pagesData = (await pagesRes.json()) as { pages: Array<{ path: string }> };
      expect(pagesData.pages.some((p) => p.path === "/")).toBe(true);

      const deploymentsRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/deployments?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(deploymentsRes.status).toBe(200);
      const deploymentsData = (await deploymentsRes.json()) as { deployments: Array<{ deploymentId: string; blueprintHash: string }> };
      expect(deploymentsData.deployments.some((d) => d.deploymentId === hs1Data.deploymentId && d.blueprintHash === blueprintV1.contentHash)).toBe(true);

      const experimentsRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/experiments?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(experimentsRes.status).toBe(200);
      const experimentsData = (await experimentsRes.json()) as { experiments: Array<{ experimentId: string }> };
      expect(experimentsData.experiments.some((e) => e.experimentId === "hero_copy")).toBe(true);

      // 5. Finance gating on /commercial and /intelligence/bundle
      const commOwnerRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/commercial?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(commOwnerRes.status).toBe(200);
      const commOwner = (await commOwnerRes.json()) as { wonCount: number; wonRevenueCents: number | null; revenueVisible: boolean };
      expect(commOwner.wonCount).toBe(1);
      expect(commOwner.wonRevenueCents).toBe(250_000);
      expect(commOwner.revenueVisible).toBe(true);

      const commViewerRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/commercial?days=30&environmentId=${envAId}`, { headers: { cookie: viewerACookie } }),
        env,
        dummyCtx,
      );
      expect(commViewerRes.status).toBe(200);
      const commViewer = (await commViewerRes.json()) as { wonRevenueCents: number | null; revenueVisible: boolean };
      expect(commViewer.wonRevenueCents).toBeNull();
      expect(commViewer.revenueVisible).toBe(false);

      const bundleOwnerRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/intelligence/bundle?days=30&environmentId=${envAId}`, { headers: { cookie: ownerACookie } }),
        env,
        dummyCtx,
      );
      expect(bundleOwnerRes.status).toBe(200);
      const bundleOwner = (await bundleOwnerRes.json()) as {
        dataQuality: { lateEventsCount: number };
        blueprintSummary: { contentHash: string } | null;
        businessContext: { industry: string } | null;
        commercialOutcomes: { wonRevenueCents: number | null };
        revenueVisible: boolean;
      };
      expect(bundleOwner.dataQuality.lateEventsCount).toBeGreaterThanOrEqual(1);
      expect(bundleOwner.blueprintSummary?.contentHash).toBe(blueprintV1.contentHash);
      expect(bundleOwner.businessContext?.industry).toBe("Enterprise SaaS");
      expect(bundleOwner.commercialOutcomes.wonRevenueCents).toBe(250_000);
      expect(bundleOwner.revenueVisible).toBe(true);

      const bundleViewerRes = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/intelligence/bundle?days=30&environmentId=${envAId}`, { headers: { cookie: viewerACookie } }),
        env,
        dummyCtx,
      );
      expect(bundleViewerRes.status).toBe(200);
      const bundleViewer = (await bundleViewerRes.json()) as { commercialOutcomes: { wonRevenueCents: number | null }; revenueVisible: boolean };
      expect(bundleViewer.commercialOutcomes.wonRevenueCents).toBeNull();
      expect(bundleViewer.revenueVisible).toBe(false);

      // 6. Tenant isolation: Org B cannot read Org A's blueprints, context, or analytics
      const bListBp = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/blueprints?environmentId=${envAId}`, { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      );
      expect(bListBp.status).toBe(200);
      const bListBpData = (await bListBp.json()) as { blueprints: unknown[] };
      expect(bListBpData.blueprints).toHaveLength(0);

      const bDetailBp = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/blueprints/${hs2Data.blueprintId}`, { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      );
      expect(bDetailBp.status).toBe(404);

      const bCtx = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/context?environmentId=${envAId}`, { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      );
      expect(bCtx.status).toBe(200);
      const bCtxData = (await bCtx.json()) as { context: unknown };
      expect(bCtxData.context).toBeNull();

      const bFunnels = await app.fetch(
        new Request(`https://tavelle.example.com/api/ocp/v1/observability/funnels?days=30&environmentId=${envAId}`, { headers: { cookie: ownerBCookie } }),
        env,
        dummyCtx,
      );
      expect(bFunnels.status).toBe(200);
      const bFunnelsData = (await bFunnels.json()) as { funnels: Array<{ id: string }> };
      expect(bFunnelsData.funnels.some((f) => f.id === "pilot-funnel")).toBe(false);
    } finally {
      sqlite.close();
    }
  });
});
