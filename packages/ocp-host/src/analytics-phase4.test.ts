import { describe, expect, it } from "vitest";
import {
  OcpIntelligenceContextBundleSchema,
  OcpInteractionsReportSchema,
  OcpMediaReportSchema,
  type OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import {
  computeBlueprintCanonicalHash,
  computeDataQuality,
  createInMemoryOutcomesAdapter,
  createMemoryOcpHost,
  matchPathPattern,
  type OcpEnvironmentRecord,
} from "./index.js";

const SCOPE = { orgId: "org_1", businessId: "biz_1" };
const FIXED_NOW = new Date("2026-04-30T12:00:00.000Z");
const FAKE_HASH_A = "a".repeat(64);
const FAKE_HASH_B = "b".repeat(64);
const FAKE_HASH_C = "c".repeat(64);

function makeEnv(
  id: string,
  capabilities: readonly string[],
  overrides: Partial<OcpEnvironmentRecord> = {},
): OcpEnvironmentRecord {
  return {
    id,
    orgId: SCOPE.orgId,
    businessId: SCOPE.businessId,
    appId: "demo-site",
    name: `Env ${id}`,
    kind: "website",
    platform: "ocp",
    environment: "production",
    origin: "https://example.test",
    siteKey: `site_${id}`,
    ingestKey: `ocp_pub_${id}`,
    handshakeSecretCiphertext: null,
    handshakeSecretPrefix: null,
    strictOrigin: true,
    connectionId: null,
    appVersion: "2.0.0",
    sdkVersion: "0.4.0",
    protocolVersion: "2026-03",
    capabilitiesJson: JSON.stringify(capabilities),
    privacyConfigJson: "{}",
    manifestJson: null,
    retentionDays: 30,
    status: "active",
    healthStatus: "healthy",
    lastHandshakeAt: FIXED_NOW,
    lastEventAt: FIXED_NOW,
    lastError: null,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  };
}

async function buildBlueprint(
  partial: Omit<OcpSiteBlueprint, "contentHash">,
): Promise<OcpSiteBlueprint> {
  const contentHash = await computeBlueprintCanonicalHash(partial);
  return { ...partial, contentHash };
}

function dayOffset(daysAgo: number): string {
  return new Date(FIXED_NOW.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

function dateOffset(daysAgo: number): Date {
  return new Date(FIXED_NOW.getTime() - daysAgo * 86_400_000);
}

function makeHost() {
  const outcomes = createInMemoryOutcomesAdapter();
  const { host, storage } = createMemoryOcpHost({
    outcomes,
    clock: { now: () => FIXED_NOW },
  });
  return { host, storage, outcomes };
}

describe("Phase 04 analytics & data quality helpers", () => {
  it("distinguishes not_instrumented vs no_activity vs low_sample vs sufficient", () => {
    const notInstrumented = computeDataQuality({
      sampleSize: 0,
      windowDays: 30,
      instrumentedCapabilities: ["observability.traffic"],
      requiredCapabilities: ["observability.events"],
    });
    expect(notInstrumented.status).toBe("not_instrumented");
    expect(notInstrumented.missingCapabilities).toEqual(["observability.events"]);

    const noActivity = computeDataQuality({
      sampleSize: 0,
      windowDays: 30,
      instrumentedCapabilities: ["observability.events"],
      requiredCapabilities: ["observability.events"],
    });
    expect(noActivity.status).toBe("no_activity");
    expect(noActivity.missingCapabilities).toEqual([]);

    const lowSample = computeDataQuality({
      sampleSize: 12,
      windowDays: 30,
      instrumentedCapabilities: ["observability.events"],
      requiredCapabilities: ["observability.events"],
    });
    expect(lowSample.status).toBe("low_sample");

    const sufficient = computeDataQuality({
      sampleSize: 30,
      windowDays: 30,
      instrumentedCapabilities: ["observability.events"],
      requiredCapabilities: ["observability.events"],
    });
    expect(sufficient.status).toBe("sufficient");
  });

  it("matches exact, prefix wildcard, and dynamic [slug] path patterns", () => {
    expect(matchPathPattern("/pricing", "/pricing")).toBe(true);
    expect(matchPathPattern("/pricing-faq", "/pricing")).toBe(false);
    expect(matchPathPattern("/guides/getting-started", "/guides/*")).toBe(true);
    expect(matchPathPattern("/guides", "/guides/*")).toBe(true);
    expect(matchPathPattern("/catalog/item-42", "/catalog/[slug]")).toBe(true);
    expect(matchPathPattern("/catalog/a/b", "/catalog/[slug]")).toBe(false);
    expect(matchPathPattern("/docs/a/b/c", "/docs/[...path]")).toBe(true);
  });
});

describe("getConfigurableFunnels", () => {
  it("evaluates Blueprint-driven ordered progression and enforces host_confirmed conversions", async () => {
    const { host, storage } = makeHost();
    const env = makeEnv("env_1", ["observability.traffic", "observability.events"]);
    await storage.insertEnvironment(env);

    const bp = await buildBlueprint({
      schemaVersion: "1.0",
      appId: "demo-site",
      appVersion: "2.0.0",
      generator: {
        name: "test-gen",
        version: "1.0.0",
        extractedAt: FIXED_NOW.toISOString(),
        mode: "config_only",
      },
      technical: {},
      pages: [
        {
          id: "home",
          path: "/",
          title: "Home",
          kind: "landing",
          headings: ["Welcome"],
          wordCount: 100,
          contentHash: FAKE_HASH_A,
          technicalMeta: {},
          sections: [
            { id: "hero", label: "Hero", order: 0, interactions: [] },
          ],
          interactions: [],
        },
      ],
      funnels: [
        {
          id: "primary_signup",
          name: "Primary Acquisition Funnel",
          primary: true,
          steps: [
            { id: "land", label: "Land on Home", match: { kind: "page_view", value: "/" } },
            { id: "item", label: "View Detail Page", match: { kind: "page_view", value: "/catalog/[slug]" } },
            { id: "cta", label: "Click Primary CTA", match: { kind: "cta_click", value: "hero_cta" } },
            { id: "form", label: "Start Form", match: { kind: "form_start", value: "contact_form" } },
            { id: "conv", label: "Host-Confirmed Lead", match: { kind: "conversion_confirmed", value: "/contact" } },
          ],
        },
      ],
      offers: [],
      designConstraints: {},
      permittedChangeTargets: [],
      experiments: [],
    });
    const stored = await host.blueprints.store(env, bp);
    expect(stored.ok).toBe(true);

    // Session 1: completes all steps + has host-confirmed leadAttribution
    await storage.insertSession({
      id: "sess_1",
      ...SCOPE,
      environmentId: env.id,
      sessionKey: "sk_1",
      entryPath: "/",
      exitPath: "/contact",
      pageCount: 3,
      pageSequenceJson: JSON.stringify(["/", "/catalog/alpha", "/contact"]),
      referrerHost: "google.com",
      sourceChannel: "organic",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      deviceCategory: "desktop",
      browserFamily: "chrome",
      viewportBucket: "lg",
      maxScrollPct: 90,
      lastSectionId: "hero",
      intentCount: 1,
      activeTimeMs: 4000,
      appVersion: "2.0.0",
      deploymentId: "dep_2",
      eventsSummaryJson: JSON.stringify({
        sections: ["hero"],
        ctaImpressions: ["hero_cta"],
        ctaClicks: ["hero_cta"],
        navDestinations: ["/contact"],
        intents: ["demo_request"],
        formStarts: ["contact_form"],
        formAttempts: ["contact_form"],
        mediaPlays: [],
        customEvents: [],
      }),
      experimentsJson: null,
      converted: true,
      startedAt: dateOffset(2),
      lastSeenAt: dateOffset(2),
    });

    // Session 2: attempts to fake conversion via browser event + converted flag WITHOUT leadAttribution!
    await storage.insertSession({
      id: "sess_2",
      ...SCOPE,
      environmentId: env.id,
      sessionKey: "sk_2",
      entryPath: "/",
      exitPath: "/contact",
      pageCount: 3,
      pageSequenceJson: JSON.stringify(["/", "/catalog/beta", "/contact"]),
      referrerHost: "direct",
      sourceChannel: "direct",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      deviceCategory: "mobile",
      browserFamily: "safari",
      viewportBucket: "sm",
      maxScrollPct: 75,
      lastSectionId: "hero",
      intentCount: 1,
      activeTimeMs: 2500,
      appVersion: "2.0.0",
      deploymentId: "dep_2",
      eventsSummaryJson: JSON.stringify({
        sections: ["hero"],
        ctaImpressions: ["hero_cta"],
        ctaClicks: ["hero_cta"],
        navDestinations: [],
        intents: ["conversion_confirmed"],
        formStarts: ["contact_form"],
        formAttempts: [],
        mediaPlays: [],
        customEvents: ["conversion_confirmed"],
      }),
      experimentsJson: null,
      converted: true,
      startedAt: dateOffset(3),
      lastSeenAt: dateOffset(3),
    });

    // Session 3: visits detail BEFORE home (out-of-order) -> should not advance to step 2
    await storage.insertSession({
      id: "sess_3",
      ...SCOPE,
      environmentId: env.id,
      sessionKey: "sk_3",
      entryPath: "/catalog/gamma",
      exitPath: "/",
      pageCount: 2,
      pageSequenceJson: JSON.stringify(["/catalog/gamma", "/"]),
      referrerHost: "direct",
      sourceChannel: "direct",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      deviceCategory: "desktop",
      browserFamily: "chrome",
      viewportBucket: "lg",
      maxScrollPct: 40,
      lastSectionId: null,
      intentCount: 0,
      activeTimeMs: 1000,
      appVersion: "2.0.0",
      deploymentId: "dep_2",
      eventsSummaryJson: JSON.stringify({
        sections: [],
        ctaImpressions: [],
        ctaClicks: [],
        navDestinations: [],
        intents: [],
        formStarts: [],
        formAttempts: [],
        mediaPlays: [],
        customEvents: [],
      }),
      experimentsJson: null,
      converted: false,
      startedAt: dateOffset(1),
      lastSeenAt: dateOffset(1),
    });

    // Only session 1 has a host-confirmed lead attribution!
    await storage.insertLeadAttribution({
      id: "attr_1",
      ...SCOPE,
      environmentId: env.id,
      clientId: "cli_1",
      opportunityId: "opp_1",
      repairRecordId: null,
      externalReference: "ref_1",
      sessionKey: "sk_1",
      entryPath: "/",
      conversionPath: "/contact",
      referrerHost: "google.com",
      sourceChannel: "organic",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      experimentsJson: null,
      appVersion: "2.0.0",
      deploymentId: "dep_2",
      touchedContentSlugsJson: "[]",
      submittedAt: dateOffset(2),
      createdAt: dateOffset(2),
      updatedAt: dateOffset(2),
    });

    const result = await host.analytics.funnels(SCOPE, { days: 30 });
    expect(result.funnels).toHaveLength(1);
    const funnel = result.funnels[0]!;
    expect(funnel.source).toBe("blueprint");
    expect(funnel.steps.map((s) => s.sessions)).toEqual([3, 2, 2, 2, 1]);
    expect(funnel.steps[4]?.authority).toBe("host_confirmed");
    expect(funnel.steps[4]?.events).toBe(1);
    expect(funnel.overallConversionRatePct).toBe(33.3);
  });

  it("uses neutral generic fallback funnel when no custom or Blueprint funnel exists", async () => {
    const { host, storage } = makeHost();
    await storage.insertEnvironment(makeEnv("env_fb", ["observability.traffic"]));

    const result = await host.analytics.funnels(SCOPE, { days: 30 });
    expect(result.funnels).toHaveLength(1);
    expect(result.funnels[0]?.source).toBe("fallback");
    expect(result.funnels[0]?.id).toBe("generic_conversion");
    expect(result.dataQuality.status).toBe("no_activity");
  });
});

describe("Phase 04 interaction, form, media, and page/section reports", () => {
  it("computes form friction, CTA CTR, navigation matrix, and media completion", async () => {
    const { host, storage } = makeHost();
    const env = makeEnv("env_1", ["observability.traffic", "observability.events"]);
    await storage.insertEnvironment(env);

    await storage.incrementDailyFormMetric(
      {
        id: "f_1",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        formId: "lead_form",
        path: "/contact",
        deviceCategory: "mobile",
      },
      { starts: 10, submitAttempts: 6, validationErrors: 3, abandons: 4, lastFocusedField: "phone", errorFields: ["email", "email", "phone"] },
      FIXED_NOW,
    );
    await storage.incrementDailyFormMetric(
      {
        id: "f_2",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        formId: "lead_form",
        path: "/contact",
        deviceCategory: "mobile",
      },
      { starts: 0, submitAttempts: 0, validationErrors: 0, abandons: 0, lastFocusedField: "phone" },
      FIXED_NOW,
    );

    await storage.incrementDailyCtaMetric(
      {
        id: "c_1",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        targetId: "cta_primary",
        sectionId: "hero",
        intent: "request_demo",
        path: "/",
        deviceCategory: "desktop",
      },
      { impressions: 20, clicks: 5 },
      FIXED_NOW,
    );

    await storage.incrementDailyNavigationMetric(
      {
        id: "n_1",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        fromPath: "/",
        toPath: "/contact",
        navRegion: "header",
        label: "Contact",
        deviceCategory: "desktop",
      },
      FIXED_NOW,
    );

    await storage.incrementDailyMediaMetric(
      {
        id: "m_1",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        mediaId: "intro_video",
        sectionId: "overview",
        path: "/",
        deviceCategory: "desktop",
      },
      { plays: 40, progress25: 32, progress50: 24, progress75: 18, progress100: 10 },
      FIXED_NOW,
    );

    const friction = await host.analytics.formFriction(SCOPE, { days: 30 });
    expect(friction.items).toHaveLength(1);
    const f = friction.items[0]!;
    expect(f.starts).toBe(10);
    expect(f.submitAttempts).toBe(6);
    expect(f.validationErrors).toBe(3);
    expect(f.abandons).toBe(4);
    expect(f.completionAttemptRatePct).toBe(60);
    expect(f.validationErrorRatePct).toBe(30);
    expect(f.abandonRatePct).toBe(40);
    expect(f.lastFocusedFields[0]).toEqual({ field: "phone", count: 2 });
    expect(f.errorFields).toEqual([
      { field: "email", count: 2 },
      { field: "phone", count: 1 },
    ]);

    const interactions = await host.analytics.interactions(SCOPE, { days: 30 });
    expect(() => OcpInteractionsReportSchema.parse(interactions)).not.toThrow();
    expect(interactions.ctas[0]?.ctrPct).toBe(25);
    expect(interactions.navigationFlows[0]?.destinationPath).toBe("/contact");
    expect(interactions.formFriction.items).toHaveLength(1);

    const media = await host.analytics.media(SCOPE, { days: 30 });
    expect(() => OcpMediaReportSchema.parse(media)).not.toThrow();
    expect(media.items[0]?.plays).toBe(40);
    expect(media.items[0]?.progress25).toBe(32);
    expect(media.items[0]?.progress100).toBe(10);
    expect(media.items[0]?.completionRatePct).toBe(25);
    expect(media.dataQuality.status).toBe("sufficient");
  });

  it("merges Blueprint pages/sections and marks unvisited Blueprint pages as no_activity", async () => {
    const { host, storage } = makeHost();
    const env = makeEnv("env_1", ["observability.traffic", "observability.engagement"]);
    await storage.insertEnvironment(env);

    const bp = await buildBlueprint({
      schemaVersion: "1.0",
      appId: "demo-site",
      appVersion: "1.0.0",
      generator: {
        name: "test-gen",
        version: "1.0.0",
        extractedAt: FIXED_NOW.toISOString(),
        mode: "config_only",
      },
      technical: {},
      pages: [
        {
          id: "home",
          path: "/",
          title: "Home",
          kind: "landing",
          headings: [],
          wordCount: 50,
          contentHash: FAKE_HASH_A,
          technicalMeta: {},
          sections: [{ id: "hero", label: "Hero", order: 0, interactions: [] }],
          interactions: [],
        },
        {
          id: "pricing",
          path: "/pricing",
          title: "Pricing",
          kind: "product",
          headings: [],
          wordCount: 80,
          contentHash: FAKE_HASH_B,
          technicalMeta: {},
          sections: [{ id: "plans", label: "Plans", order: 0, interactions: [] }],
          interactions: [],
        },
      ],
      funnels: [],
      offers: [],
      designConstraints: {},
      permittedChangeTargets: [],
      experiments: [],
    });
    await host.blueprints.store(env, bp);

    await storage.incrementDailyPageMetric(
      {
        id: "p_home",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        path: "/",
        deviceCategory: "desktop",
        sourceChannel: "organic",
      },
      {
        pageviews: 35,
        sessions: 30,
        entries: 30,
        exits: 15,
        scroll25: 20,
        scroll50: 15,
        scroll75: 10,
        scroll100: 5,
        maxScrollSum: 900,
        callClicks: 0,
        whatsappClicks: 0,
        bookingClicks: 0,
        formStarts: 0,
        enquiries: 0,
        bookings: 0,
        lcpSumMs: 1800 * 10,
        lcpCount: 10,
        inpSumMs: 100 * 10,
        inpCount: 10,
        clsSumMilli: 50 * 10,
        clsCount: 10,
        jsErrors: 0,
        failedRequests: 0,
      },
      FIXED_NOW,
    );

    const report = await host.analytics.pagesAndSections(SCOPE, { days: 30 });
    expect(report.blueprintHash).toBe(bp.contentHash);
    const home = report.pages.find((p) => p.path === "/");
    const pricing = report.pages.find((p) => p.path === "/pricing");
    expect(home?.status).toBe("sufficient");
    expect(pricing?.inBlueprint).toBe(true);
    expect(pricing?.pageviews).toBe(0);
    expect(pricing?.status).toBe("no_activity");

    const plansSection = report.sections.find((s) => s.path === "/pricing" && s.sectionId === "plans");
    expect(plansSection?.status).toBe("no_activity");
  });
});

describe("Deployments, experiments, commercial funnel, and intelligence bundle", () => {
  it("compares deployments with Blueprint diff, gates finance fields, counts unknown attributions, and validates bundle schema", async () => {
    let clockTime = dateOffset(15);
    const outcomes = createInMemoryOutcomesAdapter();
    const { host, storage } = createMemoryOcpHost({
      outcomes,
      clock: { now: () => clockTime },
    });
    const env = makeEnv("env_1", [
      "observability.traffic",
      "observability.engagement",
      "observability.events",
      "attribution.outcomes",
    ]);
    await storage.insertEnvironment(env);

    // Store two Blueprint versions so deployment diff is non-empty
    const bpV1 = await buildBlueprint({
      schemaVersion: "1.0",
      appId: "demo-site",
      appVersion: "1.0.0",
      generator: { name: "gen", version: "1.0", extractedAt: FIXED_NOW.toISOString(), mode: "config_only" },
      technical: {},
      pages: [
        {
          id: "home",
          path: "/",
          headings: [],
          wordCount: 10,
          contentHash: FAKE_HASH_A,
          technicalMeta: {},
          sections: [],
          interactions: [],
        },
      ],
      funnels: [],
      offers: [],
      designConstraints: {},
      permittedChangeTargets: [],
      experiments: [{ id: "exp_hero", name: "Hero test", variants: ["A", "B"] }],
    });
    const bpV2 = await buildBlueprint({
      schemaVersion: "1.0",
      appId: "demo-site",
      appVersion: "2.0.0",
      generator: { name: "gen", version: "1.0", extractedAt: FIXED_NOW.toISOString(), mode: "config_only" },
      technical: {},
      pages: [
        {
          id: "home",
          path: "/",
          headings: [],
          wordCount: 20,
          contentHash: FAKE_HASH_B,
          technicalMeta: {},
          sections: [],
          interactions: [],
        },
        {
          id: "about",
          path: "/about",
          headings: [],
          wordCount: 30,
          contentHash: FAKE_HASH_C,
          technicalMeta: {},
          sections: [],
          interactions: [],
        },
      ],
      funnels: [],
      offers: [],
      designConstraints: {},
      permittedChangeTargets: [],
      experiments: [{ id: "exp_hero", name: "Hero test", variants: ["A", "B"] }],
    });
    const storedV1 = await host.blueprints.store(env, bpV1);
    clockTime = dateOffset(5);
    const storedV2 = await host.blueprints.store(env, bpV2);
    clockTime = FIXED_NOW;
    expect(storedV1.ok && storedV2.ok).toBe(true);
    if (!storedV1.ok || !storedV2.ok) return;

    await storage.insertDeployment({
      id: "dep_1",
      ...SCOPE,
      environmentId: env.id,
      appVersion: "1.0.0",
      sdkVersion: "0.4.0",
      gitSha: "sha1",
      manifestHash: null,
      blueprintId: storedV1.record.id,
      blueprintHash: storedV1.record.contentHash,
      source: "ci",
      deployedAt: dateOffset(15),
    });
    await storage.insertDeployment({
      id: "dep_2",
      ...SCOPE,
      environmentId: env.id,
      appVersion: "2.0.0",
      sdkVersion: "0.4.0",
      gitSha: "sha2",
      manifestHash: null,
      blueprintId: storedV2.record.id,
      blueprintHash: storedV2.record.contentHash,
      source: "ci",
      deployedAt: dateOffset(5),
    });

    // Business context
    await host.context.upsert(
      SCOPE,
      {
        commercialObjectives: [{ title: "Increase qualified enquiries", priority: "primary" }],
        targetAudiences: [{ name: "B2B teams" }],
        offerings: [{ name: "Advisory" }],
        primaryConversions: ["contact_form"],
        secondaryConversions: [],
        successMetrics: [],
        geographicMarkets: ["UK"],
        competitorReferences: [],
        brandPrinciples: ["Clear and honest"],
        messagingPrinciples: [],
      },
      { environmentId: env.id, updatedBy: "usr_1" },
    );

    // Current & previous period daily metrics
    await storage.incrementDailyPageMetric(
      {
        id: "m_prev",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(35),
        path: "/",
        deviceCategory: "desktop",
        sourceChannel: "organic",
      },
      {
        pageviews: 100,
        sessions: 50,
        entries: 50,
        exits: 20,
        scroll25: 0,
        scroll50: 0,
        scroll75: 0,
        scroll100: 0,
        maxScrollSum: 1000,
        callClicks: 0,
        whatsappClicks: 0,
        bookingClicks: 0,
        formStarts: 0,
        enquiries: 0,
        bookings: 0,
        lcpSumMs: 2500 * 10,
        lcpCount: 10,
        inpSumMs: 0,
        inpCount: 0,
        clsSumMilli: 0,
        clsCount: 0,
        jsErrors: 4,
        failedRequests: 0,
      },
      FIXED_NOW,
    );
    await storage.incrementDailyPageMetric(
      {
        id: "m_curr",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(3),
        path: "/",
        deviceCategory: "desktop",
        sourceChannel: "organic",
      },
      {
        pageviews: 150,
        sessions: 60,
        entries: 60,
        exits: 30,
        scroll25: 0,
        scroll50: 0,
        scroll75: 0,
        scroll100: 0,
        maxScrollSum: 2100,
        callClicks: 0,
        whatsappClicks: 0,
        bookingClicks: 0,
        formStarts: 5,
        enquiries: 0,
        bookings: 0,
        lcpSumMs: 2000 * 10,
        lcpCount: 10,
        inpSumMs: 0,
        inpCount: 0,
        clsSumMilli: 0,
        clsCount: 0,
        jsErrors: 2,
        failedRequests: 1,
      },
      FIXED_NOW,
    );

    // Late raw event to check lateEventsCount in bundle
    await storage.insertRawEventIfAbsent({
      id: "raw_late_1",
      ...SCOPE,
      environmentId: env.id,
      eventId: "ev_late_1",
      sessionKey: "sk_exp_a",
      eventType: "pageview",
      eventAuthority: "browser_observed",
      path: "/",
      payloadJson: JSON.stringify({ secret: "must_not_appear_in_bundle" }),
      isLate: true,
      occurredAt: dateOffset(4),
      receivedAt: dateOffset(3),
    });

    // Sessions across deployments & experiments
    await storage.insertSession({
      id: "s_dep1",
      ...SCOPE,
      environmentId: env.id,
      sessionKey: "sk_dep1",
      entryPath: "/",
      exitPath: "/",
      pageCount: 2,
      pageSequenceJson: JSON.stringify(["/"]),
      referrerHost: "google.com",
      sourceChannel: "organic",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      deviceCategory: "desktop",
      browserFamily: "chrome",
      viewportBucket: "lg",
      maxScrollPct: 60,
      lastSectionId: null,
      intentCount: 1,
      activeTimeMs: 3000,
      appVersion: "1.0.0",
      deploymentId: "dep_1",
      experimentsJson: JSON.stringify({ exp_hero: "A" }),
      converted: false,
      startedAt: dateOffset(10),
      lastSeenAt: dateOffset(10),
    });
    await storage.insertSession({
      id: "s_dep2",
      ...SCOPE,
      environmentId: env.id,
      sessionKey: "sk_exp_a",
      entryPath: "/",
      exitPath: "/contact",
      pageCount: 3,
      pageSequenceJson: JSON.stringify(["/", "/contact"]),
      referrerHost: "google.com",
      sourceChannel: "organic",
      utmSource: "google",
      utmMedium: "cpc",
      utmCampaign: "spring",
      deviceCategory: "desktop",
      browserFamily: "chrome",
      viewportBucket: "lg",
      maxScrollPct: 80,
      lastSectionId: null,
      intentCount: 2,
      activeTimeMs: 5000,
      appVersion: "2.0.0",
      deploymentId: "dep_2",
      experimentsJson: JSON.stringify({ exp_hero: "B" }),
      converted: true,
      startedAt: dateOffset(2),
      lastSeenAt: dateOffset(2),
    });

    // Two current lead attributions: one known & won, one unknown attribution
    await storage.insertLeadAttribution({
      id: "a_won",
      ...SCOPE,
      environmentId: env.id,
      clientId: "c_1",
      opportunityId: "opp_1",
      repairRecordId: null,
      externalReference: "ext_1",
      sessionKey: "sk_exp_a",
      entryPath: "/",
      conversionPath: "/contact",
      referrerHost: "google.com",
      sourceChannel: "organic",
      utmSource: "google",
      utmMedium: "cpc",
      utmCampaign: "spring",
      experimentsJson: JSON.stringify({ exp_hero: "B" }),
      appVersion: "2.0.0",
      deploymentId: "dep_2",
      touchedContentSlugsJson: "[]",
      submittedAt: dateOffset(2),
      createdAt: dateOffset(2),
      updatedAt: dateOffset(2),
    });
    await storage.insertLeadAttribution({
      id: "a_unknown",
      ...SCOPE,
      environmentId: env.id,
      clientId: "c_2",
      opportunityId: null,
      repairRecordId: null,
      externalReference: "ext_2",
      sessionKey: null,
      entryPath: null,
      conversionPath: "/contact",
      referrerHost: "unknown",
      sourceChannel: "unknown",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      experimentsJson: null,
      appVersion: "2.0.0",
      deploymentId: "dep_2",
      touchedContentSlugsJson: "[]",
      submittedAt: dateOffset(1),
      createdAt: dateOffset(1),
      updatedAt: dateOffset(1),
    });

    outcomes.setOutcomeByOpportunity("opp_1", {
      status: "won",
      valueCents: 250000,
      responseMinutes: 30,
      qualified: true,
      opportunityId: "opp_1",
      pipelineName: "Sales",
      stageName: "Closed Won",
      confirmedBooking: true,
      wonCustomer: true,
    });
    outcomes.setOutcomeByExternalRef("ext_2", {
      status: "open",
      valueCents: null,
      responseMinutes: 90,
      qualified: false,
      confirmedBooking: false,
      wonCustomer: false,
    });

    // Previous period attribution for period-over-period delta
    await storage.insertLeadAttribution({
      id: "a_prev",
      ...SCOPE,
      environmentId: env.id,
      clientId: "c_prev",
      opportunityId: null,
      repairRecordId: null,
      externalReference: "ext_prev",
      sessionKey: null,
      entryPath: "/",
      conversionPath: "/contact",
      referrerHost: "direct",
      sourceChannel: "direct",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      experimentsJson: null,
      appVersion: "1.0.0",
      deploymentId: "dep_1",
      touchedContentSlugsJson: "[]",
      submittedAt: dateOffset(35),
      createdAt: dateOffset(35),
      updatedAt: dateOffset(35),
    });

    // Deployment comparisons
    const depsReport = await host.analytics.deployments(SCOPE, { days: 30 });
    expect(depsReport.deployments).toHaveLength(2);
    expect(depsReport.deployments[0]?.deploymentId).toBe("dep_2");
    expect(depsReport.deployments[0]?.diffFromPrevious?.addedPages).toEqual(["/about"]);
    expect(depsReport.deployments[0]?.diffFromPrevious?.changedPages).toEqual(["/"]);

    // Experiment comparisons: finance redacted vs visible
    const expHidden = await host.analytics.experiments(SCOPE, { days: 30 }, { canReadFinance: false });
    expect(expHidden.revenueVisible).toBe(false);
    const heroExpHidden = expHidden.experiments.find((e) => e.experimentKey === "exp_hero")!;
    const varBHidden = heroExpHidden.variants.find((v) => v.variant === "B")!;
    expect(varBHidden.attributedRevenueCents).toBeNull();
    expect(varBHidden.sampleStatus).toBe("low_sample");

    const expVisible = await host.analytics.experiments(SCOPE, { days: 30 }, { canReadFinance: true });
    expect(expVisible.revenueVisible).toBe(true);
    const varBVisible = expVisible.experiments
      .find((e) => e.experimentKey === "exp_hero")!
      .variants.find((v) => v.variant === "B")!;
    expect(varBVisible.attributedRevenueCents).toBe(250000);

    // Commercial funnel: finance redacted vs visible + unknown attribution count
    const commHidden = await host.analytics.commercial(SCOPE, { days: 30 }, { canReadFinance: false });
    expect(commHidden.enquiries).toBe(2);
    expect(commHidden.qualified).toBe(1);
    expect(commHidden.opportunities).toBe(1);
    expect(commHidden.confirmedBookings).toBe(1);
    expect(commHidden.wonCustomers).toBe(1);
    expect(commHidden.unknownAttributionCount).toBe(1);
    expect(commHidden.totalRevenueCents).toBeNull();
    expect(commHidden.medianResponseMinutes).toBe(60);
    expect(commHidden.recentAttributions.every((r) => r.valueCents === null)).toBe(true);

    const commVisible = await host.analytics.commercial(SCOPE, { days: 30 }, { canReadFinance: true });
    expect(commVisible.totalRevenueCents).toBe(250000);
    expect(commVisible.pipelineStages).toEqual([
      { pipelineName: "Sales", stageName: "Closed Won", count: 1 },
    ]);

    // Intelligence context bundle
    const bundleHidden = await host.intelligence.bundle(SCOPE, { days: 30, environmentId: env.id }, { canReadFinance: false });
    expect(() => OcpIntelligenceContextBundleSchema.parse(bundleHidden)).not.toThrow();
    expect(bundleHidden.revenueVisible).toBe(false);
    expect(bundleHidden.commercialOutcomes?.wonRevenueCents).toBeNull();
    expect(bundleHidden.dataQuality.lateEventsCount).toBe(1);
    expect(bundleHidden.deltas.pageviewsPct).toBe(50);
    expect(bundleHidden.deltas.confirmedLeadsPct).toBe(100);
    expect(bundleHidden.deltas.jsErrorsPct).toBe(-50);
    expect(bundleHidden.deltas.lcpMsDelta).toBe(-500);
    expect(bundleHidden.blueprintSummary?.pageCount).toBe(2);
    expect(bundleHidden.businessContext?.commercialObjectives[0]?.title).toBe(
      "Increase qualified enquiries",
    );
    expect(JSON.stringify(bundleHidden)).not.toContain("must_not_appear_in_bundle");
  });

  it("clamps avgMaxScrollPct/avgScrollPct to 0..100 and falls back to pageviews when exits is 0", async () => {
    const { host, storage } = makeHost();
    const env = makeEnv("env_scroll", ["observability.traffic", "observability.engagement"]);
    await storage.insertEnvironment(env);

    // Case 1: maxScrollSum / exits > 100 -> clamped to 100
    await storage.incrementDailyPageMetric(
      {
        id: "m_scroll_over",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        path: "/over",
        deviceCategory: "desktop",
        sourceChannel: "organic",
      },
      {
        pageviews: 4,
        sessions: 2,
        entries: 2,
        exits: 1,
        scroll25: 1,
        scroll50: 1,
        scroll75: 1,
        scroll100: 1,
        maxScrollSum: 250,
        callClicks: 0,
        whatsappClicks: 0,
        bookingClicks: 0,
        formStarts: 0,
        enquiries: 0,
        bookings: 0,
        lcpSumMs: 0,
        lcpCount: 0,
        inpSumMs: 0,
        inpCount: 0,
        clsSumMilli: 0,
        clsCount: 0,
        jsErrors: 0,
        failedRequests: 0,
      },
      FIXED_NOW,
    );

    // Case 2: exits === 0 and pageviews > 0 -> falls back to pageviews denominator
    await storage.incrementDailyPageMetric(
      {
        id: "m_scroll_fallback",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        path: "/fallback",
        deviceCategory: "desktop",
        sourceChannel: "organic",
      },
      {
        pageviews: 4,
        sessions: 2,
        entries: 2,
        exits: 0,
        scroll25: 2,
        scroll50: 1,
        scroll75: 0,
        scroll100: 0,
        maxScrollSum: 260,
        callClicks: 0,
        whatsappClicks: 0,
        bookingClicks: 0,
        formStarts: 0,
        enquiries: 0,
        bookings: 0,
        lcpSumMs: 0,
        lcpCount: 0,
        inpSumMs: 0,
        inpCount: 0,
        clsSumMilli: 0,
        clsCount: 0,
        jsErrors: 0,
        failedRequests: 0,
      },
      FIXED_NOW,
    );

    // Case 3: both exits === 0 and pageviews === 0 -> null
    await storage.incrementDailyPageMetric(
      {
        id: "m_scroll_zero",
        ...SCOPE,
        environmentId: env.id,
        day: dayOffset(1),
        path: "/empty",
        deviceCategory: "desktop",
        sourceChannel: "organic",
      },
      {
        pageviews: 0,
        sessions: 0,
        entries: 0,
        exits: 0,
        scroll25: 0,
        scroll50: 0,
        scroll75: 0,
        scroll100: 0,
        maxScrollSum: 100,
        callClicks: 0,
        whatsappClicks: 0,
        bookingClicks: 0,
        formStarts: 0,
        enquiries: 0,
        bookings: 0,
        lcpSumMs: 0,
        lcpCount: 0,
        inpSumMs: 0,
        inpCount: 0,
        clsSumMilli: 0,
        clsCount: 0,
        jsErrors: 0,
        failedRequests: 0,
      },
      FIXED_NOW,
    );

    // Heatmaps report
    const hmOver = await host.analytics.heatmaps(SCOPE, { days: 30, path: "/over" });
    expect(hmOver.scrollFunnel.avgMaxScrollPct).toBe(100);

    const hmFallback = await host.analytics.heatmaps(SCOPE, { days: 30, path: "/fallback" });
    expect(hmFallback.scrollFunnel.avgMaxScrollPct).toBe(65);

    const hmZero = await host.analytics.heatmaps(SCOPE, { days: 30, path: "/empty" });
    expect(hmZero.scrollFunnel.avgMaxScrollPct).toBeNull();

    // Overview report topPages
    const overview = await host.analytics.overview(SCOPE, { days: 30 });
    expect(overview.topPages.find((p) => p.path === "/over")?.avgScrollPct).toBe(100);
    expect(overview.topPages.find((p) => p.path === "/fallback")?.avgScrollPct).toBe(65);
    expect(overview.topPages.find((p) => p.path === "/empty")?.avgScrollPct).toBeNull();

    // Pages & sections report (analytics-v2)
    const pagesReport = await host.analytics.pagesAndSections(SCOPE, { days: 30 });
    expect(pagesReport.pages.find((p) => p.path === "/over")?.avgScrollPct).toBe(100);
    expect(pagesReport.pages.find((p) => p.path === "/fallback")?.avgScrollPct).toBe(65);
    expect(pagesReport.pages.find((p) => p.path === "/empty")?.avgScrollPct).toBeNull();
  });
});
