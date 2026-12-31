import { describe, expect, it } from "vitest";
import {
  OcpSignalActionInputSchema,
  type OcpIntelligenceContextBundle,
  type OcpSystem1Input,
} from "@hyperlynx/ocp-contracts";
import { createOcpHost } from "../host.js";
import { createAesGcmSecretManager } from "../crypto.js";
import { createInMemoryOcpStorage, createInMemoryOutcomesAdapter, createMemoryOcpHost } from "../memory-storage.js";
import {
  applySignalAction,
  generateAttentionDigest,
  reconcileDetectedSignals,
} from "./attention.js";
import { detectSignalsForBundle } from "./detectors.js";
import { prepareInvestigationRecord } from "./investigation.js";
import { evaluatePortfolioAndClusters, groupSharedBusinessSignals } from "./portfolio.js";
import {
  buildFiftyBusinessSyntheticPortfolio,
  buildFourBusinessReferencePortfolio,
} from "./reference-fixtures.js";
import { runMonitoringSweep } from "./scheduler.js";
import {
  assessSignalWithSystem1,
  createMockSystem1Provider,
  runDeterministicSystem1Fallback,
} from "./system1.js";

const NOW = new Date("2026-06-15T12:00:00.000Z");

function cloneBundle(base: OcpIntelligenceContextBundle): OcpIntelligenceContextBundle {
  return JSON.parse(JSON.stringify(base)) as OcpIntelligenceContextBundle;
}

function makeHealthyBundle(overrides?: Partial<OcpIntelligenceContextBundle>): OcpIntelligenceContextBundle {
  const from = new Date(NOW.getTime() - 30 * 86_400_000).toISOString();
  const prevFrom = new Date(NOW.getTime() - 60 * 86_400_000).toISOString();
  const base: OcpIntelligenceContextBundle = {
    schemaVersion: "2026-03",
    generatedAt: NOW.toISOString(),
    environmentId: "env_test",
    siteKey: "ocp_site_test",
    period: {
      from,
      to: NOW.toISOString(),
      windowDays: 30,
      sessions: 200,
      pageviews: 480,
      conversionIntents: 24,
      confirmedConversions: 12,
      avgActiveTimeMs: 42_000,
      avgMaxScrollPct: 65,
      clientErrors: 1,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: 1450,
      inpAvgMs: 90,
      clsAvg: 0.03,
      cwvAggregation: "weighted_daily_mean",
    },
    previousPeriod: {
      from: prevFrom,
      to: from,
      windowDays: 30,
      sessions: 196,
      pageviews: 470,
      conversionIntents: 24,
      confirmedConversions: 12,
      avgActiveTimeMs: 41_000,
      avgMaxScrollPct: 64,
      clientErrors: 1,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: 1420,
      inpAvgMs: 88,
      clsAvg: 0.03,
      cwvAggregation: "weighted_daily_mean",
    },
    deltas: {
      sessionsPct: 2,
      pageviewsPct: 2.1,
      confirmedLeadsPct: 0,
    },
    dataQuality: {
      sampleSize: 200,
      windowDays: 30,
      status: "sufficient",
      instrumentedCapabilities: [
        "observability.traffic",
        "observability.engagement",
        "observability.events",
        "observability.health",
        "context.blueprint",
      ],
      missingCapabilities: [],
      lateEventsCount: 0,
      duplicateEventsCount: null,
      cwvAggregationKind: "weighted_daily_mean",
      blueprintCoverage: {
        pageCount: 6,
        sectionCount: 16,
        interactionCount: 14,
        funnelCount: 2,
        coverageLevel: "complete",
      },
      freshnessAgeMinutes: 20,
      metricPrecisionNotes: [
        "Core Web Vitals are weighted daily means derived from daily rollups, not measured percentiles.",
      ],
    },
    funnels: [],
    topPages: [],
    topSections: [],
    formFriction: [],
    deployments: [],
    experiments: [],
    blueprintSummary: {
      contentHash: "b".repeat(64),
      appId: "biz_test",
      appVersion: "1.0.0",
      extractedAt: NOW.toISOString(),
      pageCount: 6,
      sectionCount: 16,
      interactionCount: 14,
      funnelCount: 2,
      offerCount: 1,
      permittedTargetCount: 1,
      experimentCount: 0,
      routes: [{ path: "/", title: "Home", kind: "landing", sectionCount: 3, interactionCount: 2 }],
      funnels: [{ id: "main", name: "Main Funnel", stepCount: 3, primary: true }],
      offers: [{ id: "main", name: "Main Offer", kind: "service" }],
      permittedChangeTargets: [
        { id: "hero-h1", kind: "headline", routePath: "/", sectionId: "hero" },
      ],
    },
    businessContext: {
      industry: "B2B Software",
      commercialObjectives: [{ id: "o1", title: "Grow qualified enquiries", priority: "primary" }],
      targetAudiences: [],
      offerings: [],
      primaryConversions: ["Confirmed enquiry"],
      secondaryConversions: [],
      geographicMarkets: ["GB"],
      brandPrinciples: [],
      messagingPrinciples: [],
      successMetrics: [],
      competitorReferences: [],
    },
    commercialOutcomes: null,
    revenueVisible: false,
    metricDefinitions: [],
  };
  return { ...base, ...(overrides ?? {}) };
}

describe("OCP Phase 05: Detectors, System 1, Attention, Investigation, Portfolio & 50-Business Benchmark", () => {
  it("1. suppresses low-traffic noise (sessions < 30 does not fire traffic/funnel alarms)", async () => {
    const bundle = makeHealthyBundle({
      period: {
        ...makeHealthyBundle().period,
        sessions: 12,
        pageviews: 25,
        confirmedConversions: 0,
        clientErrors: 0,
      },
      previousPeriod: {
        ...makeHealthyBundle().previousPeriod!,
        sessions: 5,
        pageviews: 10,
        confirmedConversions: 0,
        clientErrors: 0,
      },
      deltas: {
        sessionsPct: 140,
        pageviewsPct: 150,
        confirmedLeadsPct: null,
      },
      dataQuality: {
        ...makeHealthyBundle().dataQuality,
        sampleSize: 12,
        status: "low_sample",
      },
      funnels: [
        {
          id: "main",
          name: "Main Funnel",
          primary: true,
          source: "blueprint",
          steps: [
            { id: "s1", label: "Visit", matchKind: "page_view", matchValue: "/", sessions: 12, events: 12, conversionFromStartPct: 100, conversionFromPrevPct: null, dropOffFromPrev: 0, dropOffRatePct: null },
            { id: "s2", label: "Submit", matchKind: "conversion_confirmed", matchValue: "conversion_confirmed", sessions: 1, events: 1, conversionFromStartPct: 8.3, conversionFromPrevPct: 8.3, dropOffFromPrev: 11, dropOffRatePct: 91.7 },
          ],
          overallConversionRatePct: 8.3,
          metricDefinitions: [],
          dataQuality: { ...makeHealthyBundle().dataQuality, sampleSize: 12, status: "low_sample" },
        },
      ],
    });

    const detected = await detectSignalsForBundle({
      orgId: "org_1",
      businessId: "biz_tiny",
      businessName: "Tiny Site",
      cadence: "statistical_performance",
      bundle,
      now: NOW,
    });

    expect(detected.filter((s) => s.category === "traffic_acquisition")).toHaveLength(0);
    expect(detected.filter((s) => s.category === "funnel_deterioration")).toHaveLength(0);
    expect(detected.filter((s) => s.category === "reliability")).toHaveLength(0);
  });

  it("2. detects meaningful positive traffic surge and negative funnel drop with exact evidence", async () => {
    const surgeBundle = makeHealthyBundle({
      period: { ...makeHealthyBundle().period, sessions: 360, pageviews: 900 },
      previousPeriod: { ...makeHealthyBundle().previousPeriod!, sessions: 200, pageviews: 480 },
      deltas: { sessionsPct: 80, pageviewsPct: 87.5, confirmedLeadsPct: 0 },
    });
    const surgeSignals = await detectSignalsForBundle({
      orgId: "org_1",
      businessId: "biz_surge",
      businessName: "Surge Co",
      cadence: "statistical_performance",
      bundle: surgeBundle,
      now: NOW,
    });
    const surge = surgeSignals.find((s) => s.signalCode === "traffic_sessions_surge");
    expect(surge).toBeDefined();
    expect(surge?.direction).toBe("positive");
    expect(surge?.evidence[0]?.value).toBe(360);
    expect(surge?.evidence[0]?.baselineValue).toBe(200);
    expect(surge?.evidence[0]?.deltaPct).toBe(80);

    const dropBundle = makeHealthyBundle({
      funnels: [
        {
          id: "checkout",
          name: "Checkout Funnel",
          primary: true,
          source: "blueprint",
          steps: [
            { id: "land", label: "Landing", matchKind: "page_view", matchValue: "/", sessions: 200, events: 200, conversionFromStartPct: 100, conversionFromPrevPct: null, dropOffFromPrev: 0, dropOffRatePct: null },
            { id: "pay", label: "Payment", matchKind: "form_start", matchValue: "pay-form", sessions: 30, events: 30, conversionFromStartPct: 15, conversionFromPrevPct: 15, dropOffFromPrev: 170, dropOffRatePct: 85 },
          ],
          overallConversionRatePct: 15,
          metricDefinitions: [],
          dataQuality: makeHealthyBundle().dataQuality,
        },
      ],
    });
    const dropSignals = await detectSignalsForBundle({
      orgId: "org_1",
      businessId: "biz_drop",
      businessName: "Drop Co",
      cadence: "statistical_performance",
      bundle: dropBundle,
      now: NOW,
    });
    const drop = dropSignals.find((s) => s.signalCode === "funnel_step_dropoff");
    expect(drop).toBeDefined();
    expect(drop?.direction).toBe("negative");
    expect(drop?.severity).toBe("high");
    expect(drop?.evidence[0]?.numerator).toBe(170);
    expect(drop?.evidence[0]?.denominator).toBe(200);
    expect(drop?.evidence[0]?.value).toBe(85);
  });

  it("3. fires instrumentation_gap with coverageLevel=partial for <=2-section Blueprint on multi-page site", async () => {
    const bundle = makeHealthyBundle({
      dataQuality: {
        ...makeHealthyBundle().dataQuality,
        blueprintCoverage: {
          pageCount: 5,
          sectionCount: 2,
          interactionCount: 2,
          funnelCount: 0,
          coverageLevel: "partial",
        },
      },
    });
    const detected = await detectSignalsForBundle({
      orgId: "org_1",
      businessId: "biz_partial",
      businessName: "Partial Blueprint Co",
      cadence: "statistical_performance",
      bundle,
      now: NOW,
    });
    const gap = detected.find((s) => s.signalCode === "instrumentation_blueprint_coverage_gap");
    expect(gap).toBeDefined();
    expect(gap?.category).toBe("instrumentation_gap");
    expect(gap?.direction).toBe("data_quality");
    expect(gap?.dataQuality.blueprintCoverage?.coverageLevel).toBe("partial");
    expect(gap?.evidence[0]?.value).toBe(2);
    expect(gap?.evidence[0]?.denominator).toBe(5);
  });

  it("4. honors not_instrumented, duplicateEventsCount: null, and weighted_daily_mean CWV labeling", async () => {
    const bundle = makeHealthyBundle({
      period: {
        ...makeHealthyBundle().period,
        lcpAvgMs: 3600,
        cwvAggregation: "weighted_daily_mean",
      },
      previousPeriod: {
        ...makeHealthyBundle().previousPeriod!,
        lcpAvgMs: 2200,
        cwvAggregation: "weighted_daily_mean",
      },
      dataQuality: {
        ...makeHealthyBundle().dataQuality,
        status: "not_instrumented",
        missingCapabilities: ["observability.events"],
        duplicateEventsCount: null,
        cwvAggregationKind: "weighted_daily_mean",
      },
      formFriction: [
        {
          formId: "should-skip",
          path: "/form",
          starts: 50,
          submitAttempts: 5,
          validationErrors: 20,
          abandons: 45,
          confirmedConversions: 0,
          startToSubmitRatePct: 10,
          startToConversionRatePct: 0,
          abandonRatePct: 90,
          avgErrorCount: 1.1,
          topDropOffFields: [],
          topErrorFields: [],
        },
      ],
    });
    const detected = await detectSignalsForBundle({
      orgId: "org_1",
      businessId: "biz_cwv",
      businessName: "CWV Co",
      cadence: "statistical_performance",
      bundle,
      now: NOW,
    });

    // Missing events capability suppresses form_friction alarms.
    expect(detected.filter((s) => s.category === "form_friction")).toHaveLength(0);
    // Missing capability gap fires.
    expect(detected.some((s) => s.signalCode === "instrumentation_missing_capabilities")).toBe(true);
    // LCP regression must be explicitly labeled weighted_daily_mean, NEVER measured_percentile.
    const lcp = detected.find((s) => s.signalCode === "cwv_lcp_regression");
    expect(lcp).toBeDefined();
    expect(lcp?.evidence[0]?.aggregationKind).toBe("weighted_daily_mean");
    expect(lcp?.evidence[0]?.aggregationKind).not.toBe("measured_percentile");
    expect(lcp?.dataQuality.duplicateEventsCount).toBeNull();
  });

  it("5. enforces tenant and allowedBusinessIds isolation with zero customer PII in portfolio findings", async () => {
    const refA = buildFourBusinessReferencePortfolio("org_a", NOW);
    const refB = buildFourBusinessReferencePortfolio("org_b", NOW);
    // Give Org B a dramatic error spike to verify it is strictly excluded from Org A evaluation.
    const orgBSpike = refB.snapshots[0]!;
    orgBSpike.bundle = cloneBundle(orgBSpike.bundle);
    orgBSpike.bundle.period.clientErrors = 120;
    orgBSpike.bundle.previousPeriod!.clientErrors = 1;

    const evaluated = await evaluatePortfolioAndClusters({
      orgId: "org_a",
      allowedBusinessIds: ["hyperlynx", "dispatch-sites"],
      clusters: refA.clusters,
      snapshots: [...refA.snapshots, ...refB.snapshots],
      now: NOW,
      minCohortSize: 2,
    });

    // Only the 2 permitted Org A businesses are evaluated.
    const portfolioSummary = evaluated.cohortSummaries.find((c) => c.scopeKind === "portfolio");
    expect(portfolioSummary?.businessCount).toBe(2);
    // Zero Org B or disallowed Org A IDs appear in groups or signals.
    const serialized = JSON.stringify(evaluated);
    expect(serialized).not.toContain("org_b");
    expect(serialized).not.toContain("cheapgeek-synthetic");
    expect(serialized).not.toContain("husky-tech");
    // Zero email / PII patterns in portfolio findings.
    expect(serialized).not.toMatch(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  });

  it("6. deduplicates duplicate signals (new -> ongoing, isNewIssue: false) and caches System 1 calls by evidenceHash", async () => {
    let modelCallCount = 0;
    const mockProvider = createMockSystem1Provider({
      name: "mock_jev",
      model: "jev-lite-v1",
      handler: (input: OcpSystem1Input) => {
        modelCallCount += 1;
        return {
          ...runDeterministicSystem1Fallback(input, { now: NOW }),
          provider: "mock_jev",
          model: "jev-lite-v1",
          classification: "urgent_incident",
          commercialRelevanceScore: 92,
          escalateToSystem2: true,
        };
      },
    });
    const { host } = createMemoryOcpHost({ system1: mockProvider });
    const bundle = makeHealthyBundle({
      period: { ...makeHealthyBundle().period, clientErrors: 24 },
      previousPeriod: { ...makeHealthyBundle().previousPeriod!, clientErrors: 2 },
    });
    const candidates = await detectSignalsForBundle({
      orgId: "org_dup",
      businessId: "biz_dup",
      businessName: "Dup Co",
      cadence: "realtime_reliability",
      bundle,
      now: NOW,
    });
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const cand = candidates[0]!;

    const s1Input: OcpSystem1Input = {
      signalCode: cand.signalCode,
      category: cand.category,
      direction: cand.direction,
      severity: cand.severity,
      scopeKind: cand.scopeKind,
      businessName: "Dup Co",
      title: cand.title,
      summary: cand.summary,
      evidence: cand.evidence,
      dataQuality: cand.dataQuality,
      businessContext: bundle.businessContext,
      blueprintSummary: bundle.blueprintSummary,
      relatedSignalTitles: [],
      observationWindow: cand.observationWindow,
    };

    // First pass: new signal + model call #1
    const out1 = await assessSignalWithSystem1(host.deps, { orgId: "org_dup", businessId: "biz_dup" }, s1Input, {
      evidenceHash: cand.evidenceHash,
      now: NOW,
    });
    expect(out1.source).toBe("model");
    expect(modelCallCount).toBe(1);
    const rec1 = await reconcileDetectedSignals(host.deps, "org_dup", [cand], {
      now: NOW,
      system1AssessmentsByFingerprint: new Map([[cand.fingerprint, out1.assessment]]),
    });
    expect(rec1.newCount).toBe(1);
    expect(rec1.records[0]?.status).toBe("new");
    expect(rec1.records[0]?.isNewIssue).toBe(true);

    // Second pass with identical evidenceHash: cache hit, 0 extra model calls, ongoing + isNewIssue: false
    const out2 = await assessSignalWithSystem1(host.deps, { orgId: "org_dup", businessId: "biz_dup" }, s1Input, {
      evidenceHash: cand.evidenceHash,
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(out2.source).toBe("cache");
    expect(out2.assessment.cached).toBe(true);
    expect(modelCallCount).toBe(1);

    const rec2 = await reconcileDetectedSignals(host.deps, "org_dup", [cand], {
      now: new Date(NOW.getTime() + 60_000),
      system1AssessmentsByFingerprint: new Map([[cand.fingerprint, out2.assessment]]),
    });
    expect(rec2.ongoingCount).toBe(1);
    expect(rec2.records[0]?.status).toBe("ongoing");
    expect(rec2.records[0]?.isNewIssue).toBe(false);
    expect(rec2.records[0]?.occurrenceCount).toBe(2);
  });

  it("7. groups 6 businesses sharing a JS error spike into ONE cross-business OcpSignalGroup", async () => {
    const fixture = buildFiftyBusinessSyntheticPortfolio("org_grp", NOW);
    const spikeSnaps = fixture.snapshots.filter((s) => s.businessId.startsWith("syn_err_spike_"));
    expect(spikeSnaps).toHaveLength(6);

    const { host } = createMemoryOcpHost();
    const labelMap = new Map<string, string>();
    const allCandidates = [];
    for (const snap of spikeSnaps) {
      labelMap.set(snap.businessId, snap.businessName);
      const found = await detectSignalsForBundle({
        orgId: "org_grp",
        businessId: snap.businessId,
        businessName: snap.businessName,
        cadence: "realtime_reliability",
        bundle: snap.bundle,
        now: NOW,
        lastEventAt: snap.lastEventAt ?? null,
      });
      allCandidates.push(...found);
    }

    const reconciled = await reconcileDetectedSignals(host.deps, "org_grp", allCandidates, { now: NOW });
    const groups = await groupSharedBusinessSignals("org_grp", reconciled.records, labelMap, NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.affectedBusinessIds).toHaveLength(6);
    expect(groups[0]?.memberCount).toBe(6);
    expect(groups[0]?.category).toBe("reliability");
  });

  it("8. falls back gracefully on System 1 provider error and invalid JSON schema response", async () => {
    const throwingProvider = createMockSystem1Provider({
      name: "broken_jev",
      model: "jev-broken",
      handler: () => {
        throw new Error("Simulated HTTP 502 from Jev");
      },
    });
    const invalidSchemaProvider = createMockSystem1Provider({
      name: "bad_json_jev",
      model: "jev-bad-json",
      handler: () => ({ classification: "not_a_real_enum", score: "oops" }),
    });

    const bundle = makeHealthyBundle({
      period: { ...makeHealthyBundle().period, clientErrors: 22 },
      previousPeriod: { ...makeHealthyBundle().previousPeriod!, clientErrors: 1 },
    });
    const [cand] = await detectSignalsForBundle({
      orgId: "org_fb",
      businessId: "biz_fb",
      businessName: "Fallback Co",
      cadence: "realtime_reliability",
      bundle,
      now: NOW,
    });
    const s1Input: OcpSystem1Input = {
      signalCode: cand!.signalCode,
      category: cand!.category,
      direction: cand!.direction,
      severity: cand!.severity,
      scopeKind: cand!.scopeKind,
      title: cand!.title,
      summary: cand!.summary,
      evidence: cand!.evidence,
      dataQuality: cand!.dataQuality,
      businessContext: bundle.businessContext,
      blueprintSummary: bundle.blueprintSummary,
      relatedSignalTitles: [],
      observationWindow: cand!.observationWindow,
    };

    const hostErr = createMemoryOcpHost({ system1: throwingProvider });
    const outErr = await assessSignalWithSystem1(hostErr.host.deps, { orgId: "org_fb", businessId: "biz_fb" }, s1Input, {
      evidenceHash: cand!.evidenceHash,
      now: NOW,
    });
    expect(outErr.source).toBe("fallback");
    expect(outErr.assessment.epistemicKind).toBe("model_interpretation");
    expect(outErr.assessment.provider).toBe("deterministic_fallback");
    expect(outErr.error).toContain("502");

    const hostBad = createMemoryOcpHost({ system1: invalidSchemaProvider });
    const outBad = await assessSignalWithSystem1(hostBad.host.deps, { orgId: "org_fb", businessId: "biz_fb" }, s1Input, {
      evidenceHash: cand!.evidenceHash,
      now: NOW,
    });
    expect(outBad.source).toBe("fallback");
    expect(outBad.assessment.epistemicKind).toBe("model_interpretation");
    expect(outBad.assessment.provider).toBe("deterministic_fallback");
  });

  it("9. enforces dailyModelCallLimit budget exhaustion cleanly without failing", async () => {
    let calls = 0;
    const provider = createMockSystem1Provider({
      name: "mock_jev",
      model: "jev-v1",
      handler: (input: OcpSystem1Input) => {
        calls += 1;
        return {
          ...runDeterministicSystem1Fallback(input, { now: NOW }),
          provider: "mock_jev",
          model: "jev-v1",
        };
      },
    });
    const { host } = createMemoryOcpHost({ system1: provider });
    const bundle = makeHealthyBundle({
      period: { ...makeHealthyBundle().period, clientErrors: 22 },
      previousPeriod: { ...makeHealthyBundle().previousPeriod!, clientErrors: 1 },
    });
    const [cand] = await detectSignalsForBundle({
      orgId: "org_budget",
      businessId: "biz_b",
      businessName: "Budget Co",
      cadence: "realtime_reliability",
      bundle,
      now: NOW,
    });
    const s1Input: OcpSystem1Input = {
      signalCode: cand!.signalCode,
      category: cand!.category,
      direction: cand!.direction,
      severity: cand!.severity,
      scopeKind: cand!.scopeKind,
      title: cand!.title,
      summary: cand!.summary,
      evidence: cand!.evidence,
      dataQuality: cand!.dataQuality,
      businessContext: bundle.businessContext,
      blueprintSummary: bundle.blueprintSummary,
      relatedSignalTitles: [],
      observationWindow: cand!.observationWindow,
    };

    const first = await assessSignalWithSystem1(host.deps, { orgId: "org_budget", businessId: "biz_b" }, s1Input, {
      evidenceHash: "hash_budget_1",
      budget: { dailyModelCallLimit: 1 },
      now: NOW,
    });
    expect(first.source).toBe("model");
    expect(calls).toBe(1);

    const second = await assessSignalWithSystem1(host.deps, { orgId: "org_budget", businessId: "biz_b" }, s1Input, {
      evidenceHash: "hash_budget_2",
      budget: { dailyModelCallLimit: 1 },
      now: NOW,
    });
    expect(second.source).toBe("budget_blocked");
    expect(second.assessment.provider).toBe("deterministic_fallback");
    expect(calls).toBe(1);

    const usage = await host.monitoring.listUsage("org_budget");
    expect(usage[0]?.modelCalls).toBe(1);
    expect(usage[0]?.budgetBlockedCalls).toBe(1);
  });

  it("10. handles stale findings, snoozing, dismiss-with-required-reason, and automatic reopening on material evidence change", async () => {
    const { host } = createMemoryOcpHost();
    const staleBundle = makeHealthyBundle();
    const [staleSignal] = await detectSignalsForBundle({
      orgId: "org_life",
      businessId: "biz_life",
      businessName: "Lifecycle Co",
      cadence: "realtime_reliability",
      bundle: staleBundle,
      now: NOW,
      lastEventAt: new Date(NOW.getTime() - 48 * 60 * 60_000),
    });
    expect(staleSignal?.signalCode).toBe("reliability_telemetry_stale");

    // Empty dismiss reason rejected by contract schema
    expect(OcpSignalActionInputSchema.safeParse({ action: "dismiss", reason: "" }).success).toBe(false);
    expect(OcpSignalActionInputSchema.safeParse({ action: "dismiss" }).success).toBe(false);

    const rec = await reconcileDetectedSignals(host.deps, "org_life", [staleSignal!], { now: NOW });
    const sigId = rec.records[0]!.id;

    // Snooze keeps snoozed while before snoozeUntil, then reverts to ongoing once expired
    const snoozeUntil = new Date(NOW.getTime() + 60 * 60_000).toISOString();
    const snoozed = await applySignalAction(host.deps, "org_life", sigId, { action: "snooze", snoozeUntil }, NOW);
    expect(snoozed?.status).toBe("snoozed");

    const stillSnoozed = await reconcileDetectedSignals(host.deps, "org_life", [staleSignal!], {
      now: new Date(NOW.getTime() + 30 * 60_000),
    });
    expect(stillSnoozed.records[0]?.status).toBe("snoozed");

    const afterSnooze = await reconcileDetectedSignals(host.deps, "org_life", [staleSignal!], {
      now: new Date(NOW.getTime() + 2 * 60 * 60_000),
    });
    expect(afterSnooze.records[0]?.status).toBe("ongoing");

    // Dismiss with required reason
    const dismissed = await applySignalAction(
      host.deps,
      "org_life",
      sigId,
      { action: "dismiss", reason: "Planned maintenance window confirmed by ops." },
      NOW,
    );
    expect(dismissed?.status).toBe("dismissed");
    expect(dismissed?.dismissalReason).toContain("maintenance window");

    // Material change in evidence automatically reopens and increments materialChangeCount
    const [worseStale] = await detectSignalsForBundle({
      orgId: "org_life",
      businessId: "biz_life",
      businessName: "Lifecycle Co",
      cadence: "realtime_reliability",
      bundle: staleBundle,
      now: new Date(NOW.getTime() + 3 * 24 * 60 * 60_000),
      lastEventAt: new Date(NOW.getTime() - 48 * 60 * 60_000),
    });
    expect(worseStale?.evidenceHash).not.toBe(staleSignal?.evidenceHash);

    const reopened = await reconcileDetectedSignals(host.deps, "org_life", [worseStale!], {
      now: new Date(NOW.getTime() + 3 * 24 * 60 * 60_000),
    });
    expect(reopened.reopenedCount).toBe(1);
    expect(reopened.records[0]?.status).toBe("reopened");
    expect(reopened.records[0]?.materialChangeCount).toBe(1);
  });

  it("11. deduplicates concurrent background sweeps sharing the same dedupeKey", async () => {
    const { host } = createMemoryOcpHost();
    const ref = buildFourBusinessReferencePortfolio("org_dedupe", NOW);

    const [first, second] = await Promise.all([
      runMonitoringSweep(host.deps, {
        orgId: "org_dedupe",
        scopeKind: "portfolio",
        businessIds: ref.snapshots.map((s) => s.businessId),
        cadence: "statistical_performance",
        preloadedSnapshots: ref.snapshots,
        dedupeKeyOverride: "ocp:org_dedupe:sweep:fixed-key",
        now: NOW,
      }),
      runMonitoringSweep(host.deps, {
        orgId: "org_dedupe",
        scopeKind: "portfolio",
        businessIds: ref.snapshots.map((s) => s.businessId),
        cadence: "statistical_performance",
        preloadedSnapshots: ref.snapshots,
        dedupeKeyOverride: "ocp:org_dedupe:sweep:fixed-key",
        now: NOW,
      }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual(["completed", "skipped_duplicate"]);
  });

  it("12. records retry/backoff state on partial failure and resumes from checkpoint skipping completedBusinessIds", async () => {
    const baseStorage = createInMemoryOcpStorage();
    let failOnce = true;
    let allowReclaimRetrying = false;
    const listEnvCalls: string[] = [];

    const storage = {
      ...baseStorage,
      async claimOrCreateMonitoringJob(record: Parameters<typeof baseStorage.claimOrCreateMonitoringJob>[0]) {
        if (allowReclaimRetrying) {
          const existing = (await baseStorage.listMonitoringJobs(record.orgId)).find(
            (j) => j.dedupeKey === record.dedupeKey,
          );
          if (existing && existing.status === "retrying") {
            const resumed = { ...existing, status: "running" as const };
            await baseStorage.updateMonitoringJob(existing.id, { status: "running" });
            return { claimed: true, job: resumed };
          }
        }
        return baseStorage.claimOrCreateMonitoringJob(record);
      },
      async listEnvironments(opts: Parameters<typeof baseStorage.listEnvironments>[0]) {
        if (opts.scope === "business" && opts.businessId) {
          // Record once per business lookup (getIntelligenceContextBundle calls listEnvironments).
          if (listEnvCalls[listEnvCalls.length - 1] !== opts.businessId) {
            listEnvCalls.push(opts.businessId);
          }
          if (opts.businessId === "biz_2" && failOnce) {
            failOnce = false;
            throw new Error("Simulated transient storage failure on biz_2");
          }
        }
        return baseStorage.listEnvironments(opts);
      },
    };

    const host = createOcpHost({
      storage,
      outcomes: createInMemoryOutcomesAdapter(),
      secrets: createAesGcmSecretManager("checkpoint-test-secret-material-32"),
    });

    // Omit preloadedSnapshots so runMonitoringSweep calls storage.listEnvironments per business.
    const attempt1 = await runMonitoringSweep(host.deps, {
      orgId: "org_retry",
      scopeKind: "business",
      scopeTargetId: "batch_retry",
      businessIds: ["biz_1", "biz_2", "biz_3"],
      cadence: "statistical_performance",
      maxConcurrency: 1,
      maxAttempts: 3,
      dedupeKeyOverride: "ocp:org_retry:checkpoint:1",
      now: NOW,
    });

    expect(attempt1.status).toBe("retrying");
    expect(attempt1.job.attempts).toBe(1);
    expect(attempt1.job.nextRetryAt).toBeTruthy();
    expect(attempt1.job.checkpoint.completedBusinessIds).toEqual(["biz_1"]);
    expect(attempt1.error).toContain("biz_2");

    // Reset tracking and resume retrying job from checkpoint.
    listEnvCalls.length = 0;
    allowReclaimRetrying = true;
    const attempt2 = await runMonitoringSweep(host.deps, {
      orgId: "org_retry",
      scopeKind: "business",
      scopeTargetId: "batch_retry",
      businessIds: ["biz_1", "biz_2", "biz_3"],
      cadence: "statistical_performance",
      maxConcurrency: 1,
      maxAttempts: 3,
      dedupeKeyOverride: "ocp:org_retry:checkpoint:1",
      now: NOW,
    });

    expect(attempt2.status).toBe("completed");
    expect(attempt2.businessesChecked).toBe(2);
    expect(listEnvCalls).toEqual(["biz_2", "biz_3"]); // biz_1 skipped cleanly via checkpoint
    expect(attempt2.job.checkpoint.completedBusinessIds).toEqual(["biz_1", "biz_2", "biz_3"]);
  });

  it("13. runs 4-business reference portfolio + 50-business synthetic benchmark (first run + cached repeat run)", async () => {
    const provider = createMockSystem1Provider({
      name: "mock_jev",
      model: "jev-bench-v1",
      tokensUsed: 180,
      estimatedCostMicroUsd: 90,
    });

    // --- Part A: 4-business reference portfolio ---
    const refHost = createMemoryOcpHost({ system1: provider });
    const ref = buildFourBusinessReferencePortfolio("org_ref4", NOW);
    for (const c of ref.clusters) {
      await refHost.host.monitoring.upsertCluster("org_ref4", {
        name: c.name,
        slug: c.slug,
        description: c.description,
        criteria: c.criteria,
        minCohortSize: c.minCohortSize,
        enabled: c.enabled,
      }, { id: c.id, now: NOW });
    }
    const refSweep = await runMonitoringSweep(refHost.host.deps, {
      orgId: "org_ref4",
      scopeKind: "portfolio",
      businessIds: ref.snapshots.map((s) => s.businessId),
      businessProfiles: Object.fromEntries(
        ref.snapshots.map((s) => [s.businessId, {
          name: s.businessName,
          ...(s.industry ? { industry: s.industry } : {}),
          ...(s.tags ? { tags: [...s.tags] } : {}),
        }]),
      ),
      cadence: "statistical_performance",
      preloadedSnapshots: ref.snapshots,
      budget: { dailyModelCallLimit: 50 },
      now: NOW,
    });
    expect(refSweep.status).toBe("completed");
    const refSignals = await refHost.host.signals.list("org_ref4", { limit: 100 });
    expect(refSignals.some((s) => s.businessId === "dispatch-sites" && s.category === "instrumentation_gap")).toBe(true);
    expect(refSignals.some((s) => s.businessId === "husky-tech" && s.category === "instrumentation_gap")).toBe(true);
    expect(refSignals.some((s) => s.businessId === "hyperlynx" && s.category === "content_opportunity")).toBe(true);
    expect(refSignals.some((s) => s.businessId === "cheapgeek-synthetic" && s.category === "form_friction")).toBe(true);
    const refDigest = await generateAttentionDigest(refHost.host.deps, "org_ref4", {
      kind: "daily",
      totalBusinesses: 4,
      now: NOW,
    });
    expect(refDigest.totalBusinesses).toBe(4);
    expect(refSignals[0] && (await prepareInvestigationRecord(refHost.host.deps, "org_ref4", refSignals[0], { now: NOW })).recommendedSystem2Provider).toBe("gemini");

    // --- Part B: 50-business synthetic benchmark ---
    const benchHost = createMemoryOcpHost({ system1: provider });
    const bench = buildFiftyBusinessSyntheticPortfolio("org_bench50", NOW);
    expect(bench.snapshots).toHaveLength(50);

    for (const c of bench.clusters) {
      await benchHost.host.monitoring.upsertCluster("org_bench50", {
        name: c.name,
        slug: c.slug,
        description: c.description,
        criteria: c.criteria,
        minCohortSize: c.minCohortSize,
        enabled: c.enabled,
      }, { id: c.id, now: NOW });
    }

    const sweep1 = await runMonitoringSweep(benchHost.host.deps, {
      orgId: "org_bench50",
      scopeKind: "portfolio",
      businessIds: bench.snapshots.map((s) => s.businessId),
      businessProfiles: Object.fromEntries(
        bench.snapshots.map((s) => [s.businessId, {
          name: s.businessName,
          ...(s.industry ? { industry: s.industry } : {}),
          ...(s.tags ? { tags: [...s.tags] } : {}),
        }]),
      ),
      cadence: "statistical_performance",
      preloadedSnapshots: bench.snapshots,
      budget: { dailyModelCallLimit: 100, dailyTokenLimit: 200_000, dailyCostMicroUsdLimit: 500_000 },
      now: NOW,
    });

    expect(sweep1.status).toBe("completed");
    expect(sweep1.businessesChecked).toBe(50);

    const groups = await benchHost.host.signals.groups("org_bench50");
    const sharedErrGroup = groups.find((g) => g.category === "reliability");
    expect(sharedErrGroup).toBeDefined();
    expect(sharedErrGroup?.affectedBusinessIds).toHaveLength(6);

    const allBenchSignals = await benchHost.host.signals.list("org_bench50", { limit: 200 });
    const reviewWorthyFindings = allBenchSignals.filter(
      (s) => s.status !== "suppressed" && s.category !== "instrumentation_gap",
    ).length;

    const firstRunSummary = {
      run: "first_run",
      totalBusinesses: 50,
      checksRun: sweep1.checksRun,
      rawSignalsDetected: sweep1.signalsDetected,
      signalsNew: sweep1.signalsNew,
      signalsSuppressed: sweep1.signalsSuppressed,
      groupsCreated: sweep1.groupsCreatedOrUpdated,
      investigationsPrepared: sweep1.investigationsPrepared,
      modelCalls: sweep1.modelCalls,
      cacheHits: sweep1.cacheHits,
      deterministicSkips: sweep1.deterministicSkips,
      fallbackCalls: sweep1.fallbackCalls,
      budgetBlockedCalls: sweep1.budgetBlockedCalls,
      tokensUsed: sweep1.tokensUsed,
      estimatedCostMicroUsd: sweep1.estimatedCostMicroUsd,
      reviewWorthyFindings,
    };
    console.info("PHASE5_50_BUSINESS_BENCHMARK_FIRST_RUN:", JSON.stringify(firstRunSummary));

    // Strong compression assertions
    expect(reviewWorthyFindings).toBeLessThan(sweep1.checksRun / 10);
    expect(sweep1.modelCalls).toBeLessThan(sweep1.checksRun / 10);

    // Repeat sweep immediately: verify cacheHits and ZERO new model calls
    const sweep2 = await runMonitoringSweep(benchHost.host.deps, {
      orgId: "org_bench50",
      scopeKind: "portfolio",
      businessIds: bench.snapshots.map((s) => s.businessId),
      businessProfiles: Object.fromEntries(
        bench.snapshots.map((s) => [s.businessId, {
          name: s.businessName,
          ...(s.industry ? { industry: s.industry } : {}),
          ...(s.tags ? { tags: [...s.tags] } : {}),
        }]),
      ),
      cadence: "statistical_performance",
      preloadedSnapshots: bench.snapshots,
      force: true,
      budget: { dailyModelCallLimit: 100, dailyTokenLimit: 200_000, dailyCostMicroUsdLimit: 500_000 },
      now: new Date(NOW.getTime() + 60_000),
    });

    const repeatRunSummary = {
      run: "repeat_cached_run",
      totalBusinesses: 50,
      checksRun: sweep2.checksRun,
      rawSignalsDetected: sweep2.signalsDetected,
      signalsNew: sweep2.signalsNew,
      signalsOngoing: sweep2.signalsOngoing,
      signalsSuppressed: sweep2.signalsSuppressed,
      groupsCreated: sweep2.groupsCreatedOrUpdated,
      investigationsPrepared: sweep2.investigationsPrepared,
      modelCalls: sweep2.modelCalls,
      cacheHits: sweep2.cacheHits,
      deterministicSkips: sweep2.deterministicSkips,
      fallbackCalls: sweep2.fallbackCalls,
      budgetBlockedCalls: sweep2.budgetBlockedCalls,
      tokensUsed: sweep2.tokensUsed,
      estimatedCostMicroUsd: sweep2.estimatedCostMicroUsd,
    };
    console.info("PHASE5_50_BUSINESS_BENCHMARK_REPEAT_RUN:", JSON.stringify(repeatRunSummary));

    expect(sweep2.status).toBe("completed");
    expect(sweep2.modelCalls).toBe(0);
    expect(sweep2.cacheHits).toBeGreaterThan(0);
    expect(sweep2.signalsNew).toBe(0);
  });
});
