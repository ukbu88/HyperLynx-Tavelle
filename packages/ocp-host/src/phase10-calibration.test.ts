import { describe, expect, it } from "vitest";
import type { OcpIntelligenceContextBundle, OcpSystem1Input } from "@hyperlynx/ocp-contracts";
import { createMemoryOcpHost } from "./memory-storage.js";
import { detectSignalsForBundle } from "./signals/detectors.js";
import {
  applyEscalationCalibration,
  runDeterministicSystem1Fallback,
} from "./signals/system1.js";
import {
  BLUEPRINT_GAP_COOLDOWN_DAYS,
  applySignalAction,
  generateAttentionDigest,
  reconcileDetectedSignals,
} from "./signals/attention.js";
import {
  chiSquaredSurvivalPValue,
  evaluateExperimentStatistics,
  recommendedMsprtTau,
} from "./experiments/stats.js";
import {
  analyzeExperiment,
  createExperiment,
  recordExperimentExposure,
  startExperiment,
} from "./experiments/manager.js";
import { validatePublicEventBatch } from "./ingest.js";

const NOW = new Date("2026-12-31T12:00:00.000Z");

function makeSystem1Input(overrides: Partial<OcpSystem1Input>): OcpSystem1Input {
  return {
    signalCode: "traffic_sessions_drop",
    category: "traffic_acquisition",
    direction: "negative",
    severity: "medium",
    scopeKind: "business",
    businessName: "Test Co",
    title: "Test Co: Sessions declined 28% period-over-period",
    summary: "Sessions moved from 1000 to 720 (-28%) across the 30-day comparison window.",
    evidence: [
      {
        id: "ev_1",
        kind: "statistical_relationship",
        metricKey: "sessions",
        label: "Total sessions",
        value: 720,
        baselineValue: 1000,
        delta: -280,
        deltaPct: -28,
        unit: "count",
        numerator: null,
        denominator: null,
        sampleSize: 720,
        baselineSampleSize: 1000,
        aggregationKind: "exact_count",
        authority: "browser_observed",
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-31T00:00:00.000Z",
      },
    ],
    dataQuality: {
      sampleSize: 720,
      windowDays: 30,
      status: "sufficient",
      instrumentedCapabilities: ["observability.traffic"],
      missingCapabilities: [],
      lateEventsCount: 0,
      duplicateEventsCount: null,
      cwvAggregationKind: "weighted_daily_mean",
    },
    businessContext: null,
    blueprintSummary: null,
    relatedSignalTitles: [],
    observationWindow: {
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-31T00:00:00.000Z",
      windowDays: 30,
      cadence: "statistical_performance",
    },
    ...overrides,
  };
}

function makePartialBlueprintBundle(): OcpIntelligenceContextBundle {
  const from = new Date(NOW.getTime() - 30 * 86_400_000).toISOString();
  const prevFrom = new Date(NOW.getTime() - 60 * 86_400_000).toISOString();
  return {
    schemaVersion: "2026-03",
    generatedAt: NOW.toISOString(),
    environmentId: "env_bp_1",
    siteKey: "ocp_site_bp_1",
    period: {
      from,
      to: NOW.toISOString(),
      windowDays: 30,
      sessions: 200,
      pageviews: 450,
      conversionIntents: 20,
      confirmedConversions: 10,
      avgActiveTimeMs: 40_000,
      avgMaxScrollPct: 60,
      clientErrors: 0,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: 1800,
      inpAvgMs: 90,
      clsAvg: 0.04,
      cwvAggregation: "weighted_daily_mean",
    },
    previousPeriod: {
      from: prevFrom,
      to: from,
      windowDays: 30,
      sessions: 200,
      pageviews: 450,
      conversionIntents: 20,
      confirmedConversions: 10,
      avgActiveTimeMs: 40_000,
      avgMaxScrollPct: 60,
      clientErrors: 0,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: 1800,
      inpAvgMs: 90,
      clsAvg: 0.04,
      cwvAggregation: "weighted_daily_mean",
    },
    deltas: { sessionsPct: 0, pageviewsPct: 0, confirmedLeadsPct: 0 },
    dataQuality: {
      sampleSize: 200,
      windowDays: 30,
      status: "sufficient",
      instrumentedCapabilities: ["observability.traffic", "observability.events"],
      missingCapabilities: [],
      lateEventsCount: 0,
      duplicateEventsCount: null,
      cwvAggregationKind: "weighted_daily_mean",
      blueprintCoverage: {
        pageCount: 28,
        sectionCount: 2,
        interactionCount: 2,
        funnelCount: 2,
        coverageLevel: "partial",
      },
      freshnessAgeMinutes: 10,
    },
    funnels: [],
    topPages: [],
    topSections: [],
    formFriction: [],
    deployments: [],
    experiments: [],
    blueprintSummary: null,
    businessContext: null,
    commercialOutcomes: null,
    revenueVisible: false,
    metricDefinitions: [],
  };
}

describe("Phase 10 — Calibration, Deduplication, Statistical Polish & Security", () => {
  it("downgrades uncorroborated routine traffic dips and weighted_daily_mean CWV LCP noise", () => {
    const trafficInput = makeSystem1Input({});
    const aggressiveJev = {
      ...runDeterministicSystem1Fallback(trafficInput, { now: NOW }),
      provider: "jev",
      model: "jev-latest",
      classification: "commercial_risk" as const,
      commercialRelevanceScore: 76,
      recommendedPriorityAdjustment: 10,
      escalateToSystem2: true,
      escalationReason: "Flagged by model",
    };

    const calibratedTraffic = applyEscalationCalibration(aggressiveJev, trafficInput);
    expect(calibratedTraffic.classification).toBe("benign_variance");
    expect(calibratedTraffic.escalateToSystem2).toBe(false);
    expect(calibratedTraffic.escalationReason).toBeNull();
    expect(calibratedTraffic.recommendedPriorityAdjustment).toBeLessThanOrEqual(0);

    // Corroborated traffic drop with conversion drop stays escalated
    const corroborated = applyEscalationCalibration(
      aggressiveJev,
      makeSystem1Input({
        relatedSignalTitles: ["Test Co: Confirmed conversions dropped 35%"],
      }),
    );
    expect(corroborated.escalateToSystem2).toBe(true);

    // Moderate weighted_daily_mean CWV LCP regression without deploy regression stays monitoring
    const cwvInput = makeSystem1Input({
      signalCode: "cwv_lcp_regression",
      category: "technical_performance",
      severity: "medium",
      title: "Test Co: LCP (weighted daily mean) at 3900ms",
      evidence: [
        {
          id: "ev_cwv",
          kind: "statistical_relationship",
          metricKey: "lcp_weighted_daily_mean_ms",
          label: "LCP (weighted daily mean)",
          value: 3900,
          baselineValue: 1900,
          delta: 2000,
          deltaPct: 105.3,
          unit: "ms",
          numerator: null,
          denominator: null,
          sampleSize: 400,
          baselineSampleSize: 400,
          aggregationKind: "weighted_daily_mean",
          authority: "browser_observed",
          windowStart: "2026-12-01T00:00:00.000Z",
          windowEnd: "2026-12-31T00:00:00.000Z",
        },
      ],
    });
    const calibratedCwv = applyEscalationCalibration(aggressiveJev, cwvInput);
    expect(calibratedCwv.classification).toBe("benign_variance");
    expect(calibratedCwv.escalateToSystem2).toBe(false);

    // Measured percentile CWV regression is NOT suppressed
    const p75CwvInput = makeSystem1Input({
      ...cwvInput,
      evidence: [{ ...cwvInput.evidence[0]!, aggregationKind: "measured_percentile" }],
      dataQuality: { ...cwvInput.dataQuality, cwvAggregationKind: "measured_percentile" },
    });
    expect(applyEscalationCalibration(aggressiveJev, p75CwvInput).escalateToSystem2).toBe(true);
  });

  it("preserves 100% escalation recall on critical signal classes", () => {
    const cases: Array<Partial<OcpSystem1Input>> = [
      { signalCode: "reliability_error_spike", category: "reliability", severity: "high" },
      { signalCode: "deployment_regression_detected", category: "deployment_regression", severity: "medium" },
      { signalCode: "form_high_abandonment", category: "form_friction", severity: "high" },
      { signalCode: "commercial_confirmed_conversions_drop", category: "commercial_outcome", direction: "negative", severity: "high" },
      { signalCode: "funnel_step_dropoff", category: "funnel_deterioration", direction: "negative", severity: "high" },
    ];
    for (const c of cases) {
      const input = makeSystem1Input(c);
      const suppressedAttempt = {
        ...runDeterministicSystem1Fallback(input, { now: NOW }),
        classification: "benign_variance" as const,
        escalateToSystem2: false,
        escalationReason: null,
      };
      const out = applyEscalationCalibration(suppressedAttempt, input);
      expect(out.escalateToSystem2).toBe(true);
    }
  });

  it("deduplicates instrumentation_blueprint_coverage_gap to one finding per env with 14-day cooldown", async () => {
    expect(BLUEPRINT_GAP_COOLDOWN_DAYS).toBe(14);
    const bundle = makePartialBlueprintBundle();

    // Detector-level cooldown gating
    const suppressedByCooldown = await detectSignalsForBundle({
      orgId: "org_p10",
      businessId: "biz_p10",
      businessName: "BP Co",
      environmentId: "env_bp_1",
      cadence: "statistical_performance",
      bundle,
      now: NOW,
      lastBlueprintGapEmittedAt: new Date(NOW.getTime() - 5 * 86_400_000),
    });
    expect(
      suppressedByCooldown.some((s) => s.signalCode === "instrumentation_blueprint_coverage_gap"),
    ).toBe(false);

    // Reconciliation-level deduplication + 14-day cooldown after dismissal
    const { host } = createMemoryOcpHost();
    const detected = await detectSignalsForBundle({
      orgId: "org_p10",
      businessId: "biz_p10",
      businessName: "BP Co",
      environmentId: "env_bp_1",
      cadence: "statistical_performance",
      bundle,
      now: NOW,
    });
    const gap = detected.find((s) => s.signalCode === "instrumentation_blueprint_coverage_gap")!;
    expect(gap).toBeDefined();

    // Duplicate candidates in same batch collapse to one finding
    const rec1 = await reconcileDetectedSignals(host.deps, "org_p10", [gap, gap], { now: NOW });
    expect(rec1.records).toHaveLength(1);
    expect(rec1.newCount).toBe(1);

    const dismissed = await applySignalAction(
      host.deps,
      "org_p10",
      rec1.records[0]!.id,
      { action: "dismiss", reason: "Scheduled for next sprint" },
      NOW,
    );
    expect(dismissed?.status).toBe("dismissed");

    // Material change 5 days later stays dismissed due to 14-day cooldown
    const mutatedGap = { ...gap, evidenceHash: `${gap.evidenceHash}_v2` };
    const rec2 = await reconcileDetectedSignals(host.deps, "org_p10", [mutatedGap], {
      now: new Date(NOW.getTime() + 5 * 86_400_000),
    });
    expect(rec2.reopenedCount).toBe(0);
    expect(rec2.records[0]?.status).toBe("dismissed");

    // After 15 days, material change reopens
    const rec3 = await reconcileDetectedSignals(host.deps, "org_p10", [mutatedGap], {
      now: new Date(NOW.getTime() + 15 * 86_400_000),
    });
    expect(rec3.reopenedCount).toBe(1);
    expect(rec3.records[0]?.status).toBe("reopened");
  });

  it("groups non-urgent request_more_evidence and gap items into weeklyDigestBatch", async () => {
    const { host } = createMemoryOcpHost();
    const bundle = makePartialBlueprintBundle();
    const detected = await detectSignalsForBundle({
      orgId: "org_digest",
      businessId: "biz_digest",
      businessName: "Digest Co",
      environmentId: "env_bp_1",
      cadence: "statistical_performance",
      bundle,
      now: NOW,
    });
    await reconcileDetectedSignals(host.deps, "org_digest", detected, { now: NOW });

    const digest = await generateAttentionDigest(host.deps, "org_digest", {
      kind: "weekly",
      totalBusinesses: 1,
      now: NOW,
    });
    expect(Array.isArray(digest.weeklyDigestBatch)).toBe(true);
    expect(digest.weeklyDigestBatch!.length).toBeGreaterThanOrEqual(1);
  });

  it("exports recommendedMsprtTau, supports autoScaleTau, and throws RangeError on NaN chiSq", () => {
    expect(recommendedMsprtTau(0)).toBe(0.05);
    expect(recommendedMsprtTau(-0.1)).toBe(0.05);
    expect(recommendedMsprtTau(Number.NaN)).toBe(0.05);
    expect(recommendedMsprtTau(0.01)).toBe(0.005);
    expect(recommendedMsprtTau(0.08)).toBe(0.02);
    expect(recommendedMsprtTau(0.5)).toBe(0.05);

    expect(() => chiSquaredSurvivalPValue(Number.NaN, 1)).toThrow(RangeError);

    const autoStats = evaluateExperimentStatistics({
      controlExposures: 500,
      controlConversions: 20,
      treatmentExposures: 500,
      treatmentConversions: 35,
      elapsedDays: 14,
      minSamplePerVariant: 100,
      minDurationDays: 7,
      autoScaleTau: true,
    });
    const defaultStats = evaluateExperimentStatistics({
      controlExposures: 500,
      controlConversions: 20,
      treatmentExposures: 500,
      treatmentConversions: 35,
      elapsedDays: 14,
      minSamplePerVariant: 100,
      minDurationDays: 7,
    });
    expect(autoStats.alwaysValidPValue).not.toBe(defaultStats.alwaysValidPValue);
  });

  it("enforces running-minimum monotonic alwaysValidPValue in analyzeExperiment", async () => {
    const { host } = createMemoryOcpHost();
    const exp = await createExperiment(host.deps, "org_mono", {
      businessId: "biz_mono",
      environmentId: "env_mono",
      decisionId: "dec_mono",
      name: "Monotonic mSPRT Test",
      hypothesis: "Treatment beats control.",
      controlVariant: "control",
      treatmentVariants: ["variant_b"],
      allocation: { control: 50, variant_b: 50 },
      primaryMetric: "conversion_rate",
      guardrailMetrics: [],
      minSamplePerVariant: 10,
      minDurationDays: 1,
      evaluationWindowDays: 14,
      alpha: 0.05,
      baselineMetrics: {},
    });
    await startExperiment(host.deps, "org_mono", exp.id, new Date(NOW.getTime() - 10 * 86_400_000));

    // Phase 1: strong early signal
    for (let i = 0; i < 40; i++) {
      await recordExperimentExposure(host.deps, "org_mono", exp.id, `c1_${i}`, {
        variant: "control",
        converted: i < 2,
        now: NOW,
      });
      await recordExperimentExposure(host.deps, "org_mono", exp.id, `t1_${i}`, {
        variant: "variant_b",
        converted: i < 22,
        now: NOW,
      });
    }
    const peek1 = await analyzeExperiment(host.deps, "org_mono", exp.id, { now: NOW });
    expect(peek1.stats.alwaysValidPValue).not.toBeNull();

    // Phase 2: dilutive observations that would raise raw p-value
    for (let i = 0; i < 40; i++) {
      await recordExperimentExposure(host.deps, "org_mono", exp.id, `c2_${i}`, {
        variant: "control",
        converted: i < 20,
        now: NOW,
      });
      await recordExperimentExposure(host.deps, "org_mono", exp.id, `t2_${i}`, {
        variant: "variant_b",
        converted: false,
        now: NOW,
      });
    }
    const peek2 = await analyzeExperiment(host.deps, "org_mono", exp.id, { now: NOW });
    expect(peek2.stats.alwaysValidPValue!).toBeLessThanOrEqual(peek1.stats.alwaysValidPValue!);
  });

  it("rejects payment_received, order_completed, and invoice_paid on public ingest", () => {
    for (const name of ["payment_received", "order_completed", "invoice_paid"]) {
      const res = validatePublicEventBatch({
        schemaVersion: "2026-03",
        sessionId: "sess_forge_test_1",
        events: [{ eventId: `evt_${name}`, type: "custom_event", path: "/", name }],
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.body.error).toBe("unauthorised_event_type");
      }
    }
  });
});
