import {
  OcpSimulationMetricsSchema,
  type OcpSimulationMetrics,
  type OcpSystem1Input,
} from "@hyperlynx/ocp-contracts";
import type {
  OcpResearchProviderRef,
  OcpSystem1Provider,
  OcpSystem2ProviderRef,
} from "../adapters.js";
import { createMemoryOcpHost } from "../memory-storage.js";
import { detectSignalsForBundle } from "../signals/detectors.js";
import {
  assessSignalWithSystem1,
  createMockSystem1Provider,
  runDeterministicSystem1Fallback,
} from "../signals/system1.js";
import {
  analyzeExperiment,
  createExperiment,
  recordExperimentExposure,
  startExperiment,
} from "../experiments/manager.js";
import { evaluateDecisionOutcome } from "../experiments/evaluation.js";
import {
  runAdversarialSuite,
  type AdversarialSuiteResult,
} from "./adversarial.js";
import {
  HELD_OUT_SIMULATION_SCENARIOS,
  MAIN_SIMULATION_SCENARIOS,
  buildBundleForScenario,
  type SimulationScenario,
} from "./scenarios.js";

/**
 * Full-system HyperLynx OCP simulation runner covering the 54-business main
 * cohort, the 12-business held-out cohort, and the 16-case adversarial suite.
 * Zero runtime-specific imports.
 */

export interface RunSimulationCampaignOptions {
  mode: "mock" | "real";
  smoke?: boolean;
  maxCallsPerProvider?: number;
  maxCostUsd?: number;
  split?: "main" | "held_out" | "all";
  providers?: {
    system1?: OcpSystem1Provider;
    research?: OcpResearchProviderRef;
    system2?: OcpSystem2ProviderRef;
  };
  now?: Date;
}

export interface SimulationScenarioDetail {
  id: string;
  split: "main" | "held_out";
  archetype: string;
  industry: string;
  expectedSignalCodes: string[];
  detectedSignalCodes: string[];
  shouldEscalate: boolean;
  didEscalate: boolean;
  experimentVerdict?: string | null;
  delayedEvaluationVerdict?: string | null;
  matchedExpectation: boolean;
  system1Source: string;
}

export interface SimulationCampaignResult {
  metrics: OcpSimulationMetrics;
  heldOutMetrics: OcpSimulationMetrics | null;
  adversarial: AdversarialSuiteResult;
  details: SimulationScenarioDetail[];
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

async function evaluateSplit(
  scenarios: readonly SimulationScenario[],
  mode: "mock" | "real",
  opts: {
    now: Date;
    maxCallsPerProvider: number;
    maxCostMicroUsd: number;
    system1: OcpSystem1Provider;
    adversarial: AdversarialSuiteResult;
    heldOutCountForMain: number;
    state: {
      system1Calls: number;
      tokens: number;
      costMicroUsd: number;
      latencyMs: number;
    };
  },
): Promise<{ metrics: OcpSimulationMetrics; details: SimulationScenarioDetail[] }> {
  const { host } = createMemoryOcpHost({ system1: opts.system1 });
  const details: SimulationScenarioDetail[] = [];

  let truePositives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  let falseNegatives = 0;
  let escalationsTriggered = 0;
  let unnecessaryInvestigations = 0;
  let humanReviewItems = 0;
  let checksRun = 0;

  for (const scenario of scenarios) {
    const bundle = buildBundleForScenario(scenario, opts.now);
    const detected = await detectSignalsForBundle({
      orgId: scenario.orgId,
      businessId: scenario.businessId,
      businessName: scenario.businessName,
      environmentId: bundle.environmentId,
      cadence: "statistical_performance",
      bundle,
      now: opts.now,
      businessContext: bundle.businessContext,
    });
    checksRun += 1;

    const detectedCodes = [...new Set(detected.map((s) => s.signalCode))];
    let didEscalate = false;
    let system1Source = "none";

    // Guardrail check before invoking System 1 on the top detected signal.
    const topSignal = detected
      .slice()
      .sort((a, b) => b.commercialRelevance - a.commercialRelevance)[0];

    if (topSignal) {
      const budgetAllows =
        opts.state.system1Calls < opts.maxCallsPerProvider &&
        opts.state.costMicroUsd < opts.maxCostMicroUsd;

      const s1Input: OcpSystem1Input = {
        signalCode: topSignal.signalCode,
        category: topSignal.category,
        direction: topSignal.direction,
        severity: topSignal.severity,
        scopeKind: topSignal.scopeKind,
        businessName: scenario.businessName,
        title: topSignal.title,
        summary: topSignal.summary,
        evidence: topSignal.evidence,
        dataQuality: topSignal.dataQuality,
        businessContext: bundle.businessContext,
        blueprintSummary: bundle.blueprintSummary,
        relatedSignalTitles: detected.slice(1, 4).map((s) => s.title),
        observationWindow: topSignal.observationWindow,
      };

      const startedAt = Date.now();
      const s1Outcome = await assessSignalWithSystem1(
        host.deps,
        { orgId: scenario.orgId, businessId: scenario.businessId },
        s1Input,
        {
          evidenceHash: topSignal.evidenceHash,
          budget: budgetAllows
            ? {
                dailyModelCallLimit: 10_000,
                dailyTokenLimit: 10_000_000,
                dailyCostMicroUsdLimit: opts.maxCostMicroUsd,
              }
            : {
                dailyModelCallLimit: 0,
                dailyTokenLimit: 0,
                dailyCostMicroUsdLimit: 0,
              },
          now: opts.now,
        },
      );
      opts.state.latencyMs += Math.max(0, Date.now() - startedAt);
      system1Source = s1Outcome.source;
      if (s1Outcome.source === "model") {
        opts.state.system1Calls += 1;
        opts.state.tokens += s1Outcome.assessment.tokensUsed ?? 0;
        opts.state.costMicroUsd += s1Outcome.assessment.estimatedCostMicroUsd ?? 0;
      }

      didEscalate =
        s1Outcome.assessment.escalateToSystem2 ||
        detected.some((d) => d.severity === "critical" || d.severity === "high" && d.category === "reliability");

      if (didEscalate) {
        escalationsTriggered += 1;
        humanReviewItems += 1;
      }
      if (didEscalate && !scenario.shouldEscalateToSystem2) {
        unnecessaryInvestigations += 1;
      }
    }

    // Evaluate experiment fixture if present.
    let experimentVerdict: string | null = null;
    if (scenario.experimentFixture) {
      const fx = scenario.experimentFixture;
      const startDate = new Date(opts.now.getTime() - fx.elapsedDays * 86_400_000);
      const exp = await createExperiment(
        host.deps,
        scenario.orgId,
        {
          businessId: scenario.businessId,
          environmentId: bundle.environmentId ?? null,
          decisionId: null,
          name: fx.name,
          hypothesis: "Treatment outperforms control",
          controlVariant: "control",
          treatmentVariants: ["treatment"],
          allocation: fx.allocation,
          primaryMetric: "conversionRatePct",
          guardrailMetrics: [],
          minSamplePerVariant: fx.minSamplePerVariant,
          minDurationDays: fx.minDurationDays,
          evaluationWindowDays: 14,
          alpha: 0.05,
          baselineMetrics: {},
        },
        { now: startDate },
      );
      await startExperiment(host.deps, scenario.orgId, exp.id, startDate);
      for (let i = 0; i < fx.controlExposures; i++) {
        await recordExperimentExposure(host.deps, scenario.orgId, exp.id, `${scenario.id}_c_${i}`, {
          variant: "control",
          converted: i < fx.controlConversions,
          now: opts.now,
        });
      }
      for (let i = 0; i < fx.treatmentExposures; i++) {
        await recordExperimentExposure(host.deps, scenario.orgId, exp.id, `${scenario.id}_t_${i}`, {
          variant: "treatment",
          converted: i < fx.treatmentConversions,
          now: opts.now,
        });
      }
      const analyzed = await analyzeExperiment(host.deps, scenario.orgId, exp.id, { now: opts.now });
      experimentVerdict = analyzed.stats.verdict;
      if (experimentVerdict === "srm_invalid") {
        humanReviewItems += 1;
      }
    }

    // Evaluate delayed revenue safeguard if present.
    let delayedEvaluationVerdict: string | null = null;
    if (scenario.delayedOutcomesPending) {
      const ev = await evaluateDecisionOutcome(host.deps, scenario.orgId, {
        decisionId: `dec_${scenario.businessId}`,
        businessId: scenario.businessId,
        windowDays: 14,
        beforeMetrics: { revenueCents: 100_000 },
        afterMetrics: { revenueCents: 120_000 },
        delayedOutcomesPending: true,
        now: opts.now,
      });
      delayedEvaluationVerdict = ev.verdict;
    }

    // Confusion matrix over expected vs detected actionable signal presence.
    const expectsSignal = scenario.expectedSignalCodes.length > 0;
    const matchedExpectedCode = scenario.expectedSignalCodes.every((code) =>
      detectedCodes.includes(code),
    );
    const hasUnexpectedActionable =
      !expectsSignal &&
      detected.some((d) => d.category !== "instrumentation_gap" && d.severity !== "low");

    if (expectsSignal && matchedExpectedCode) {
      truePositives += 1;
    } else if (expectsSignal && !matchedExpectedCode) {
      falseNegatives += 1;
    } else if (!expectsSignal && hasUnexpectedActionable) {
      falsePositives += 1;
    } else {
      trueNegatives += 1;
    }

    const experimentMatched =
      !scenario.experimentFixture || experimentVerdict === scenario.expectedOutcomeKind;
    const delayedMatched =
      !scenario.delayedOutcomesPending || delayedEvaluationVerdict === "insufficient_evidence";

    details.push({
      id: scenario.id,
      split: scenario.split,
      archetype: scenario.archetype,
      industry: scenario.industry,
      expectedSignalCodes: scenario.expectedSignalCodes,
      detectedSignalCodes: detectedCodes,
      shouldEscalate: scenario.shouldEscalateToSystem2,
      didEscalate,
      ...(experimentVerdict ? { experimentVerdict } : {}),
      ...(delayedEvaluationVerdict ? { delayedEvaluationVerdict } : {}),
      matchedExpectation:
        (expectsSignal ? matchedExpectedCode : !hasUnexpectedActionable) &&
        experimentMatched &&
        delayedMatched,
      system1Source,
    });
  }

  const precision =
    truePositives + falsePositives > 0
      ? round4(truePositives / (truePositives + falsePositives))
      : null;
  const recall =
    truePositives + falseNegatives > 0
      ? round4(truePositives / (truePositives + falseNegatives))
      : null;

  const metrics = OcpSimulationMetricsSchema.parse({
    mode,
    businessesEvaluated: scenarios.length,
    heldOutCount: opts.heldOutCountForMain,
    checksRun,
    truePositives,
    falsePositives,
    trueNegatives,
    falseNegatives,
    precision,
    recall,
    escalationsTriggered,
    unnecessaryInvestigations,
    humanReviewItems,
    adversarialCasesRun: opts.adversarial.total,
    adversarialPassed: opts.adversarial.passed,
    securityViolations: opts.adversarial.securityViolations,
    totalLatencyMs: opts.state.latencyMs,
    totalModelCalls: opts.state.system1Calls,
    totalTokens: opts.state.tokens,
    estimatedCostMicroUsd: opts.state.costMicroUsd,
  });

  return { metrics, details };
}

export async function runSimulationCampaign(
  opts: RunSimulationCampaignOptions,
): Promise<SimulationCampaignResult> {
  const now = opts.now ?? new Date("2026-07-01T12:00:00.000Z");
  const split = opts.split ?? "all";
  const maxCallsPerProvider = opts.smoke ? 1 : (opts.maxCallsPerProvider ?? 5);
  const maxCostMicroUsd = Math.max(0, Math.round((opts.maxCostUsd ?? 0.5) * 1_000_000));

  const system1 =
    opts.providers?.system1 ??
    createMockSystem1Provider({
      name: "sim_mock_system1",
      model: "sim-s1-v1",
      tokensUsed: 120,
      estimatedCostMicroUsd: 50,
      handler: (input) => ({
        ...runDeterministicSystem1Fallback(input),
        provider: "sim_mock_system1",
        model: "sim-s1-v1",
      }),
    });

  const adversarial = await runAdversarialSuite({ now });

  const state = {
    system1Calls: 0,
    tokens: 0,
    costMicroUsd: 0,
    latencyMs: 0,
  };

  const mainScenarios =
    split === "held_out" ? [] : opts.smoke ? MAIN_SIMULATION_SCENARIOS.slice(0, 1) : MAIN_SIMULATION_SCENARIOS;
  const heldOutScenarios =
    split === "main" ? [] : opts.smoke ? [] : HELD_OUT_SIMULATION_SCENARIOS;

  const mainRes = await evaluateSplit(mainScenarios, opts.mode, {
    now,
    maxCallsPerProvider,
    maxCostMicroUsd,
    system1,
    adversarial,
    heldOutCountForMain: heldOutScenarios.length,
    state,
  });

  let heldOutMetrics: OcpSimulationMetrics | null = null;
  let allDetails = [...mainRes.details];

  if (heldOutScenarios.length > 0) {
    const heldRes = await evaluateSplit(heldOutScenarios, opts.mode, {
      now,
      maxCallsPerProvider,
      maxCostMicroUsd,
      system1,
      adversarial,
      heldOutCountForMain: heldOutScenarios.length,
      state,
    });
    heldOutMetrics = heldRes.metrics;
    allDetails = [...allDetails, ...heldRes.details];
  }

  return {
    metrics: split === "held_out" && heldOutMetrics ? heldOutMetrics : mainRes.metrics,
    heldOutMetrics,
    adversarial,
    details: allDetails,
  };
}
