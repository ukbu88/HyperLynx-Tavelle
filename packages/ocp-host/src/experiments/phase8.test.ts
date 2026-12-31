import { describe, expect, it } from "vitest";
import type { OcpHostDeps } from "../adapters.js";
import { createAesGcmSecretManager } from "../crypto.js";
import { createInMemoryOcpStorage } from "../memory-storage.js";
import {
  chiSquaredSurvivalPValue,
  computeMsprtTwoProportion,
  computeSrmCheck,
  evaluateExperimentStatistics,
} from "./stats.js";
import {
  analyzeExperiment,
  assignExperimentVariant,
  completeExperiment,
  createExperiment,
  recordExperimentExposure,
  startExperiment,
} from "./manager.js";
import { evaluateDecisionOutcome } from "./evaluation.js";
import {
  queryRelevantKnowledge,
  recordBusinessKnowledge,
  stripConfidentialIdentifiers,
  supersedeBusinessKnowledge,
} from "./knowledge.js";

function createTestDeps(now = new Date("2026-06-01T12:00:00.000Z")): OcpHostDeps {
  let seq = 0;
  return {
    storage: createInMemoryOcpStorage(),
    secrets: createAesGcmSecretManager("phase8-test-secret-key-material-32bytes"),
    clock: { now: () => now },
    ids: {
      newId: () => `id-${++seq}`,
      newToken: (bytes = 16) => `tok-${++seq}-${bytes}`,
    },
  };
}

describe("Phase 08 stats: chi-squared survival, SRM, mSPRT & verdict hierarchy", () => {
  it("computes accurate chi-squared survival p-values for df=1 and df>1", () => {
    expect(chiSquaredSurvivalPValue(0, 1)).toBe(1);
    expect(chiSquaredSurvivalPValue(3.841459, 1)).toBeCloseTo(0.05, 4);
    expect(chiSquaredSurvivalPValue(10.827566, 1)).toBeCloseTo(0.001, 4);
    expect(chiSquaredSurvivalPValue(5.991465, 2)).toBeCloseTo(0.05, 4);
    expect(chiSquaredSurvivalPValue(13.815511, 2)).toBeCloseTo(0.001, 4);
    expect(chiSquaredSurvivalPValue(40, 1)).toBeLessThan(1e-8);
    expect(() => chiSquaredSurvivalPValue(1, 0)).toThrow(RangeError);
  });

  it("passes balanced 500/500 SRM check and fails skewed 600/400 SRM check", () => {
    const balanced = computeSrmCheck(
      { control: 500, treatment: 500 },
      { control: 50, treatment: 50 },
    );
    expect(balanced.passed).toBe(true);
    expect(balanced.chiSquared).toBeCloseTo(0, 6);
    expect(balanced.pValue).toBeCloseTo(1, 6);

    const skewed = computeSrmCheck(
      { control: 600, treatment: 400 },
      { control: 50, treatment: 50 },
    );
    expect(skewed.passed).toBe(false);
    expect(skewed.chiSquared).toBeCloseTo(40, 6);
    expect(skewed.pValue).not.toBeNull();
    expect(skewed.pValue!).toBeLessThan(0.001);

    const stats = evaluateExperimentStatistics({
      controlExposures: 600,
      controlConversions: 60,
      treatmentExposures: 400,
      treatmentConversions: 80,
      elapsedDays: 14,
      minSamplePerVariant: 100,
      minDurationDays: 7,
    });
    expect(stats.srmPassed).toBe(false);
    expect(stats.verdict).toBe("srm_invalid");
  });

  it("passes SRM vacuously when total observed exposures < 10 and fails on unexpected variant", () => {
    const tiny = computeSrmCheck(
      { control: 6, treatment: 1 },
      { control: 50, treatment: 50 },
    );
    expect(tiny.passed).toBe(true);
    expect(tiny.chiSquared).toBeNull();
    expect(tiny.pValue).toBeNull();

    const unexpected = computeSrmCheck(
      { control: 50, treatment: 50, rogue: 5 },
      { control: 50, treatment: 50 },
    );
    expect(unexpected.passed).toBe(false);
    expect(unexpected.pValue).toBe(0);
  });

  it("prevents early peeking false winners with mSPRT and sample/duration gates", () => {
    // Apparent 10% vs 5% lift on small sample must return insufficient_evidence.
    const smallSample = evaluateExperimentStatistics({
      controlExposures: 40,
      controlConversions: 2,
      treatmentExposures: 40,
      treatmentConversions: 4,
      elapsedDays: 2,
      minSamplePerVariant: 200,
      minDurationDays: 7,
    });
    expect(smallSample.sampleSufficient).toBe(false);
    expect(smallSample.durationSufficient).toBe(false);
    expect(smallSample.verdict).toBe("insufficient_evidence");
    expect(smallSample.alwaysValidPValue).not.toBeNull();
    expect(smallSample.alwaysValidPValue!).toBeGreaterThan(0.5);

    // Even if sample gate were artificially lowered, mSPRT resists peeking noise.
    const rawMsprt = computeMsprtTwoProportion(40, 2, 40, 4);
    expect(rawMsprt.alwaysValidPValue!).toBeGreaterThan(0.5);

    // Large clear lift: 5000 vs 5000, 10% vs 13% -> successful with positive CI.
    const largeClear = evaluateExperimentStatistics({
      controlExposures: 5000,
      controlConversions: 500,
      treatmentExposures: 5000,
      treatmentConversions: 650,
      elapsedDays: 14,
      minSamplePerVariant: 1000,
      minDurationDays: 7,
    });
    expect(largeClear.srmPassed).toBe(true);
    expect(largeClear.sampleSufficient).toBe(true);
    expect(largeClear.durationSufficient).toBe(true);
    expect(largeClear.alwaysValidPValue!).toBeLessThan(0.05);
    expect(largeClear.relativeLiftPct).toBeCloseTo(30, 4);
    expect(largeClear.ciLowPct!).toBeGreaterThan(0);
    expect(largeClear.ciHighPct!).toBeGreaterThan(largeClear.ciLowPct!);
    expect(largeClear.verdict).toBe("successful");
  });

  it("handles zero/100% conversion continuity guards and significant negative lifts", () => {
    const zeroRate = computeMsprtTwoProportion(100, 0, 100, 0);
    expect(Number.isFinite(zeroRate.lambda!)).toBe(true);
    expect(zeroRate.alwaysValidPValue).toBe(1);
    expect(zeroRate.relativeLiftPct).toBeNull();

    const negative = evaluateExperimentStatistics({
      controlExposures: 5000,
      controlConversions: 650,
      treatmentExposures: 5000,
      treatmentConversions: 500,
      elapsedDays: 14,
      minSamplePerVariant: 1000,
      minDurationDays: 7,
    });
    expect(negative.alwaysValidPValue!).toBeLessThan(0.05);
    expect(negative.relativeLiftPct!).toBeLessThan(0);
    expect(negative.verdict).toBe("unsuccessful");
  });

  it("vetoes positive lift when guardrails are breached", () => {
    const vetoed = evaluateExperimentStatistics({
      controlExposures: 5000,
      controlConversions: 500,
      treatmentExposures: 5000,
      treatmentConversions: 650,
      elapsedDays: 14,
      minSamplePerVariant: 1000,
      minDurationDays: 7,
      guardrailsBreached: ["page_error_rate"],
    });
    expect(vetoed.relativeLiftPct).toBeCloseTo(30, 4);
    expect(vetoed.alwaysValidPValue!).toBeLessThan(0.05);
    expect(vetoed.guardrailsBreached).toEqual(["page_error_rate"]);
    expect(vetoed.verdict).toBe("unsuccessful");
  });
});

describe("Phase 08 manager: lifecycle, deterministic bucketing & SRM auto-invalidation", () => {
  it("assigns variants deterministically with approximate allocation balance", async () => {
    const deps = createTestDeps();
    const exp = await createExperiment(deps, "org-1", {
      businessId: "biz-alpha",
      environmentId: "env-1",
      decisionId: "dec-1",
      name: "Primary CTA copy",
      hypothesis: "Clearer CTA copy improves enquiry conversion rate.",
      controlVariant: "control",
      treatmentVariants: ["variant_b"],
      allocation: { control: 50, variant_b: 50 },
      primaryMetric: "enquiry_rate",
      guardrailMetrics: ["bounce_rate", "js_error_rate"],
      minSamplePerVariant: 100,
      minDurationDays: 7,
      evaluationWindowDays: 14,
      alpha: 0.05,
      baselineMetrics: { enquiry_rate: 0.08 },
    });

    const first = await assignExperimentVariant(exp, "session-xyz-123");
    const second = await assignExperimentVariant(exp, "session-xyz-123");
    expect(first).toBe(second);

    const counts: Record<string, number> = { control: 0, variant_b: 0 };
    for (let i = 0; i < 1000; i++) {
      const assigned = await assignExperimentVariant(exp, `sess-${i}`);
      counts[assigned] = (counts[assigned] ?? 0) + 1;
    }
    expect(counts.control!).toBeGreaterThan(430);
    expect(counts.control!).toBeLessThan(570);
    expect(counts.variant_b!).toBeGreaterThan(430);
    expect(counts.variant_b!).toBeLessThan(570);
  });

  it("runs lifecycle end-to-end and auto-marks invalid_srm on skewed exposures", async () => {
    const start = new Date("2026-06-01T00:00:00.000Z");
    const end = new Date("2026-06-15T00:00:00.000Z");
    const deps = createTestDeps(start);

    const draft = await createExperiment(deps, "org-1", {
      businessId: "biz-alpha",
      environmentId: null,
      decisionId: "dec-2",
      name: "Form simplification",
      hypothesis: "Fewer optional fields increase completed leads.",
      controlVariant: "control",
      treatmentVariants: ["short_form"],
      allocation: { control: 50, short_form: 50 },
      primaryMetric: "lead_conversion_rate",
      guardrailMetrics: ["lead_quality_score"],
      minSamplePerVariant: 50,
      minDurationDays: 7,
      evaluationWindowDays: 14,
      alpha: 0.05,
      baselineMetrics: { lead_conversion_rate: 0.05 },
    });
    expect(draft.status).toBe("draft");

    const running = await startExperiment(deps, "org-1", draft.id, start);
    expect(running.status).toBe("running");
    expect(running.startedAt).toBe(start.toISOString());

    // Skewed exposure recording: 150 control vs 50 short_form.
    for (let i = 0; i < 150; i++) {
      await recordExperimentExposure(deps, "org-1", draft.id, `ctrl-${i}`, {
        variant: "control",
        converted: i < 10,
        now: start,
      });
    }
    for (let i = 0; i < 50; i++) {
      await recordExperimentExposure(deps, "org-1", draft.id, `trt-${i}`, {
        variant: "short_form",
        converted: i < 12,
        now: start,
      });
    }

    const analysis = await analyzeExperiment(deps, "org-1", draft.id, { now: end });
    expect(analysis.stats.srmPassed).toBe(false);
    expect(analysis.stats.verdict).toBe("srm_invalid");
    expect(analysis.experiment.status).toBe("invalid_srm");

    const completed = await completeExperiment(deps, "org-1", draft.id, { now: end });
    expect(completed.experiment.status).toBe("invalid_srm");
    expect(completed.experiment.endedAt).toBe(end.toISOString());
  });
});

describe("Phase 08 evaluation: causal vs observational & delayed-outcome honesty", () => {
  it("evaluates randomized experiments as causal_randomized and respects delayed outcomes", async () => {
    const start = new Date("2026-06-01T00:00:00.000Z");
    const end = new Date("2026-06-15T00:00:00.000Z");
    const deps = createTestDeps(start);

    const exp = await createExperiment(deps, "org-1", {
      businessId: "biz-alpha",
      environmentId: null,
      decisionId: "dec-causal",
      name: "Booking flow banner",
      hypothesis: "Adding turnaround estimate increases bookings.",
      controlVariant: "control",
      treatmentVariants: ["banner"],
      allocation: { control: 50, banner: 50 },
      primaryMetric: "booking_rate",
      guardrailMetrics: ["cancellation_rate"],
      minSamplePerVariant: 200,
      minDurationDays: 7,
      evaluationWindowDays: 14,
      alpha: 0.05,
      baselineMetrics: { booking_rate: 0.1 },
    });
    await startExperiment(deps, "org-1", exp.id, start);

    // Balanced 1000 vs 1000 with clear lift (10% vs 15%).
    for (let i = 0; i < 1000; i++) {
      await recordExperimentExposure(deps, "org-1", exp.id, `c-${i}`, {
        variant: "control",
        converted: i < 100,
        now: start,
      });
      await recordExperimentExposure(deps, "org-1", exp.id, `t-${i}`, {
        variant: "banner",
        converted: i < 150,
        now: start,
      });
    }
    await analyzeExperiment(deps, "org-1", exp.id, { now: end });

    // With delayedOutcomesPending = true, must NOT prematurely declare "successful".
    const pendingEval = await evaluateDecisionOutcome(deps, "org-1", {
      decisionId: "dec-causal",
      businessId: "biz-alpha",
      experimentId: exp.id,
      windowDays: 14,
      beforeMetrics: { booking_rate: 0.1 },
      afterMetrics: { booking_rate: 0.15 },
      primaryMetricKey: "booking_rate",
      delayedOutcomesPending: true,
      now: end,
    });
    expect(pendingEval.methodology).toBe("controlled_experiment");
    expect(pendingEval.causalStrength).toBe("causal_randomized");
    expect(pendingEval.delayedOutcomesPending).toBe(true);
    expect(pendingEval.verdict).toBe("insufficient_evidence");

    // Once delayed outcomes settle, causal evaluation reports "successful".
    const finalEval = await evaluateDecisionOutcome(deps, "org-1", {
      decisionId: "dec-causal",
      businessId: "biz-alpha",
      experimentId: exp.id,
      windowDays: 14,
      beforeMetrics: { booking_rate: 0.1 },
      afterMetrics: { booking_rate: 0.15 },
      primaryMetricKey: "booking_rate",
      delayedOutcomesPending: false,
      now: end,
    });
    expect(finalEval.methodology).toBe("controlled_experiment");
    expect(finalEval.causalStrength).toBe("causal_randomized");
    expect(finalEval.verdict).toBe("successful");
    expect(finalEval.reproducibleInputs).toMatchObject({
      decisionId: "dec-causal",
      experimentId: exp.id,
      windowDays: 14,
    });
  });

  it("evaluates observational before/after with explicit confound notes and guardrail detection", async () => {
    const deps = createTestDeps();
    const evalRecord = await evaluateDecisionOutcome(deps, "org-1", {
      decisionId: "dec-obs",
      businessId: "biz-alpha",
      windowDays: 30,
      beforeMetrics: { conversions: 100, refund_rate: 2.0 },
      afterMetrics: { conversions: 130, refund_rate: 2.1 },
      primaryMetricKey: "conversions",
      trafficMixChanged: true,
      seasonalityNote: "Holiday weekend campaign overlap.",
      delayedOutcomesPending: false,
    });
    expect(evalRecord.methodology).toBe("observational_before_after");
    expect(evalRecord.causalStrength).toBe("observational_correlational");
    expect(evalRecord.verdict).toBe("inconclusive");
    expect(evalRecord.deltas.conversions).toBe(30);
    expect(evalRecord.confoundNotes.some((n) => /seasonality/i.test(n))).toBe(true);
    expect(evalRecord.confoundNotes.some((n) => /holiday weekend/i.test(n))).toBe(true);
    expect(evalRecord.confoundNotes.some((n) => /traffic-mix|acquisition-mix/i.test(n))).toBe(true);

    const breached = await evaluateDecisionOutcome(deps, "org-1", {
      decisionId: "dec-obs-bad",
      businessId: "biz-alpha",
      windowDays: 7,
      beforeMetrics: { conversions: 100, bounce_rate: 40 },
      afterMetrics: { conversions: 120, bounce_rate: 60 },
      primaryMetricKey: "conversions",
      guardrailThresholds: { bounce_rate: { maxIncreasePct: 15 } },
    });
    expect(breached.verdict).toBe("unsuccessful");
    expect(breached.unexpectedNegativeEffects.length).toBeGreaterThan(0);
    expect(breached.unexpectedNegativeEffects[0]).toContain("bounce_rate");
  });
});

describe("Phase 08 knowledge: PII stripping, superseding & strict cross-business isolation", () => {
  it("strips emails, phone numbers, URL query strings, and forbidden business terms", () => {
    const raw =
      "Acme Dental client john.doe@example.com (+44 20 7946 0958) submitted via https://example.org/book?token=secret123&ref=abc";
    const sanitized = stripConfidentialIdentifiers(raw, ["Acme Dental"]);
    expect(sanitized).not.toContain("john.doe@example.com");
    expect(sanitized).not.toContain("7946 0958");
    expect(sanitized).not.toContain("token=secret123");
    expect(sanitized).not.toContain("Acme Dental");
    expect(sanitized).toContain("[redacted-email]");
    expect(sanitized).toContain("[redacted-phone]");
    expect(sanitized).toContain("?[redacted]");
    expect(sanitized).toContain("[redacted]");
  });

  it("enforces strict cross-business confidentiality isolation and supports superseding", async () => {
    const deps = createTestDeps();

    // Private business A learning.
    const bizALearning = await recordBusinessKnowledge(deps, "org-1", {
      businessId: "biz-alpha",
      scope: "business",
      epistemicStatus: "tentative_learning",
      title: "Acme Dental weekday morning slot uplift",
      summary: "Contact jane@acmedental.example saw higher conversion.",
      hypothesis: "Morning urgency slots drive higher booking completion.",
      evidenceQuality: "moderate_experiment",
      applicableIndustry: "healthcare",
      applicableWorkflow: "booking",
    });

    // Supersede business A learning.
    const { superseded, replacement } = await supersedeBusinessKnowledge(
      deps,
      "org-1",
      bizALearning.id,
      {
        businessId: "biz-alpha",
        scope: "business",
        epistemicStatus: "verified_learning",
        title: "Acme Dental morning slot verified uplift",
        summary: "Verified 14-day controlled test confirmed morning slot lift.",
        hypothesis: "Morning urgency slots drive higher booking completion.",
        evidenceQuality: "strong_randomized_experiment",
        applicableIndustry: "healthcare",
        applicableWorkflow: "booking",
      },
    );
    expect(superseded.epistemicStatus).toBe("superseded");
    expect(superseded.supersededByKnowledgeId).toBe(replacement.id);

    // Anonymized portfolio learning with PII/brand stripped.
    const portfolio = await recordBusinessKnowledge(deps, "org-1", {
      businessId: "biz-alpha",
      scope: "portfolio_anonymized",
      epistemicStatus: "verified_learning",
      title: "Acme Dental simplified booking header lifts completions",
      summary:
        "Reach out to owner@acmedental.example or 020 7946 0958; observed on https://acmedental.example/book?utm_id=private99.",
      hypothesis: "Shorter booking headers reduce drop-off for Acme Dental visitors.",
      evidenceQuality: "strong_randomized_experiment",
      limitations: ["Tested with Acme Dental weekday traffic only."],
      applicableIndustry: "healthcare",
      applicableWorkflow: "booking",
      forbiddenTerms: ["Acme Dental"],
    });
    expect(portfolio.businessId).toBeNull();
    expect(portfolio.title).not.toContain("Acme Dental");
    expect(portfolio.summary).not.toContain("owner@acmedental.example");
    expect(portfolio.summary).not.toContain("7946 0958");
    expect(portfolio.summary).not.toContain("utm_id=private99");
    expect(portfolio.hypothesis).not.toContain("Acme Dental");
    expect(portfolio.limitations[0]).not.toContain("Acme Dental");

    // Business B with includePortfolioAnonymized=true sees ONLY portfolio, NEVER Business A private records.
    const forBizB = await queryRelevantKnowledge(deps, "org-1", {
      businessId: "biz-beta",
      industry: "healthcare",
      workflow: "booking",
      includePortfolioAnonymized: true,
      includeSuperseded: true,
    });
    expect(forBizB.map((k) => k.id)).toEqual([portfolio.id]);
    expect(forBizB.every((k) => k.scope === "portfolio_anonymized")).toBe(true);

    // Business B with includePortfolioAnonymized=false sees nothing.
    const forBizBPrivateOnly = await queryRelevantKnowledge(deps, "org-1", {
      businessId: "biz-beta",
      includePortfolioAnonymized: false,
    });
    expect(forBizBPrivateOnly).toEqual([]);

    // Business A without includeSuperseded sees replacement + portfolio (not old superseded record).
    const forBizA = await queryRelevantKnowledge(deps, "org-1", {
      businessId: "biz-alpha",
      industry: "healthcare",
      workflow: "booking",
      includePortfolioAnonymized: true,
    });
    expect(forBizA.map((k) => k.id)).toEqual([replacement.id, portfolio.id]);
  });
});
