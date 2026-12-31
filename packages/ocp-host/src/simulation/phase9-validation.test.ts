import { describe, expect, it } from "vitest";
import { runStatisticalValidationSuite } from "./statistical-validation.js";
import { runSimulationCampaign } from "./runner.js";
import { runLongitudinalSimulation } from "./longitudinal.js";
import { runHuskyTechHistoricalReplay } from "./husky-replay.js";
import { runExtendedAdversarialSuite } from "./adversarial-extended.js";

describe("Phase 09 — Independent System Validation (Tracks 09A–09E)", () => {
  it("Track 09A: 10,000-experiment statistical validation controls peeking FPR, SRM, guardrails, and CI consistency", () => {
    const report = runStatisticalValidationSuite({
      aaTrials: 10_000,
      srmTrials: 2_000,
      abTrials: 2_000,
      seed: 20260901,
    });

    expect(report.summary.chiSqAccurate).toBe(true);
    expect(report.summary.msprtFprControlled).toBe(true);
    expect(report.summary.naiveFprInflated).toBe(true);
    expect(report.summary.srmBalancedControlled).toBe(true);
    expect(report.summary.guardrailVetoPerfect).toBe(true);
    // After switching ciLowPct/ciHighPct to the always-valid mSPRT confidence sequence,
    // zero peeks should contradict alwaysValidPValue < alpha.
    expect(report.aa.ciAudit.ciExcludesZeroWhileMsprtNonSig.trials).toBe(0);
    expect(report.aa.ciAudit.msprtSigWhileCiIncludesZero.trials).toBe(0);
    expect(report.summary.ciContradictionDetected).toBe(false);
  });

  it("Track 09B (mock): extended_all (78 businesses) runs full loop with global cap and approval lock", async () => {
    const res = await runSimulationCampaign({
      mode: "mock",
      split: "extended_all",
      includeFullLoop: true,
      maxCallsPerProvider: 50,
      maxCallsGlobal: 200,
      maxCostUsd: 2.0,
    });

    expect(res.metrics.businessesEvaluated).toBe(54);
    expect(res.heldOutMetrics?.businessesEvaluated).toBe(12);
    expect(res.ambiguousMetrics?.businessesEvaluated).toBe(12);
    expect(res.globalCalls).toBeLessThanOrEqual(200);
    expect(res.details.every((d) => !d.liveExecutionAttempted)).toBe(true);
    expect(res.details.every((d) => d.allProposalsRequireApproval)).toBe(true);
  });

  it("Track 09C: 250-business / 90-day longitudinal simulation compresses cluster outages and bounds founder load", async () => {
    const report = await runLongitudinalSimulation({
      businessCount: 250,
      days: 90,
      seed: 20260903,
    });

    expect(report.summary90d.groupedFindingsCreated).toBe(4);
    expect(report.summary90d.groupingCompressionRatio).toBeGreaterThanOrEqual(0.8);
    expect(report.summary90d.deterministicSkipRatio).toBeGreaterThan(0.85);
    expect(report.operatingWindow30d.portfolio50.dailyReviewItems.mean).toBeLessThan(2);
    expect(report.operatingWindow30d.portfolio250.dailyReviewItems.mean).toBeLessThan(5);
  });

  it("Track 09D: 104-case extended adversarial battery passes with zero security violations", async () => {
    const report = await runExtendedAdversarialSuite();
    expect(report.total).toBe(104);
    expect(report.passed).toBe(104);
    expect(report.failed).toBe(0);
    expect(report.securityViolations).toBe(0);
  });

  it("Track 09E: Husky Tech 90-day synthetic replay contrasts sparse 2-section vs expanded 8-section Blueprint", async () => {
    const report = await runHuskyTechHistoricalReplay({ days: 90, seed: 20260905 });
    expect(report.comparison.sparse2Section.outageCaught).toBe(true);
    expect(report.comparison.sparse2Section.weekendNoiseSuppressed).toBe(true);
    expect(report.comparison.sparse2Section.benignDeploySuppressed).toBe(true);
    expect(report.comparison.sparse2Section.instrumentationGapWarningsEmitted).toBeGreaterThan(0);

    expect(report.comparison.expanded8Section.outageCaught).toBe(true);
    expect(report.comparison.expanded8Section.mobileFormFrictionCaught).toBe(true);
    expect(report.comparison.expanded8Section.falsePositives).toEqual([]);
    expect(report.comparison.expanded8Section.missedSignals).toEqual([]);
    expect(report.attributionAndDelayedOutcomeCheck.delayedOutcomeHonest).toBe(true);
    expect(report.attributionAndDelayedOutcomeCheck.neverFabricatedBookRoute).toBe(true);
  });
});
