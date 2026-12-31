import {
  OcpExperimentStatsSchema,
  OcpOutcomeEvaluationSchema,
  type OcpCausalStrength,
  type OcpEvaluationMethodology,
  type OcpEvaluationVerdict,
  type OcpExperimentStats,
  type OcpOutcomeEvaluation,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpHostDeps,
  type OcpOutcomeEvaluationStorageRecord,
} from "../adapters.js";
import { analyzeExperiment } from "./manager.js";

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function hydrateOutcomeEvaluation(
  row: OcpOutcomeEvaluationStorageRecord,
): OcpOutcomeEvaluation {
  const rawStats = safeParseJson<unknown>(row.statsJson, null);
  const stats = rawStats ? OcpExperimentStatsSchema.parse(rawStats) : null;

  return OcpOutcomeEvaluationSchema.parse({
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    decisionId: row.decisionId,
    experimentId: row.experimentId,
    windowDays: row.windowDays as 7 | 14 | 30,
    methodology: row.methodology,
    causalStrength: row.causalStrength,
    verdict: row.verdict,
    summary: row.summary,
    beforeMetrics: safeParseJson<Record<string, number | null>>(
      row.beforeMetricsJson,
      {},
    ),
    afterMetrics: safeParseJson<Record<string, number | null>>(
      row.afterMetricsJson,
      {},
    ),
    deltas: safeParseJson<Record<string, number | null>>(row.deltasJson, {}),
    stats,
    confoundNotes: safeParseJson<string[]>(row.confoundNotesJson, []),
    delayedOutcomesPending: row.delayedOutcomesPending,
    unexpectedNegativeEffects: safeParseJson<string[]>(
      row.unexpectedNegativeEffectsJson,
      [],
    ),
    reproducibleInputs: safeParseJson<Record<string, unknown>>(
      row.reproducibleInputsJson,
      {},
    ),
    evaluatedAt: row.evaluatedAt.toISOString(),
  });
}

export interface GuardrailThreshold {
  maxDropPct?: number;
  maxIncreasePct?: number;
}

export interface EvaluateDecisionOutcomeOptions {
  decisionId: string;
  businessId: string;
  experimentId?: string | null;
  windowDays: 7 | 14 | 30;
  beforeMetrics: Record<string, number | null>;
  afterMetrics: Record<string, number | null>;
  primaryMetricKey?: string;
  guardrailThresholds?: Record<string, GuardrailThreshold>;
  trafficMixChanged?: boolean;
  seasonalityNote?: string;
  delayedOutcomesPending?: boolean;
  guardrailsBreached?: readonly string[];
  now?: Date;
}

function computeDeltas(
  beforeMetrics: Record<string, number | null>,
  afterMetrics: Record<string, number | null>,
): Record<string, number | null> {
  const keys = new Set([...Object.keys(beforeMetrics), ...Object.keys(afterMetrics)]);
  const deltas: Record<string, number | null> = {};
  for (const key of keys) {
    const b = beforeMetrics[key];
    const a = afterMetrics[key];
    if (
      typeof b === "number" &&
      Number.isFinite(b) &&
      typeof a === "number" &&
      Number.isFinite(a)
    ) {
      deltas[key] = Number((a - b).toFixed(6));
    } else {
      deltas[key] = null;
    }
  }
  return deltas;
}

function checkGuardrailThresholds(
  beforeMetrics: Record<string, number | null>,
  afterMetrics: Record<string, number | null>,
  thresholds?: Record<string, GuardrailThreshold>,
): { breachedKeys: string[]; notes: string[] } {
  const breachedKeys: string[] = [];
  const notes: string[] = [];
  if (!thresholds) return { breachedKeys, notes };

  for (const [metricKey, rule] of Object.entries(thresholds)) {
    const before = beforeMetrics[metricKey];
    const after = afterMetrics[metricKey];
    if (
      typeof before !== "number" ||
      !Number.isFinite(before) ||
      typeof after !== "number" ||
      !Number.isFinite(after) ||
      before === 0
    ) {
      continue;
    }
    const pctChange = ((after - before) / Math.abs(before)) * 100;
    if (
      rule.maxDropPct !== undefined &&
      pctChange < -Math.abs(rule.maxDropPct)
    ) {
      breachedKeys.push(metricKey);
      notes.push(
        `Guardrail metric "${metricKey}" dropped by ${Math.abs(pctChange).toFixed(2)}% (limit: ${Math.abs(rule.maxDropPct)}%).`,
      );
    }
    if (
      rule.maxIncreasePct !== undefined &&
      pctChange > Math.abs(rule.maxIncreasePct)
    ) {
      breachedKeys.push(metricKey);
      notes.push(
        `Guardrail metric "${metricKey}" increased by ${pctChange.toFixed(2)}% (limit: ${Math.abs(rule.maxIncreasePct)}%).`,
      );
    }
  }

  return { breachedKeys, notes };
}

/**
 * Evaluate the outcome of an executed decision over a 7, 14, or 30 day window.
 * Distinguishes causal randomized experiments from observational before/after
 * comparisons, enforces delayed-outcome honesty, records breached guardrails,
 * and stores a reproducible input snapshot.
 */
export async function evaluateDecisionOutcome(
  deps: OcpHostDeps,
  orgId: string,
  opts: EvaluateDecisionOutcomeOptions,
): Promise<OcpOutcomeEvaluation> {
  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const id = (deps.ids ?? defaultOcpIdGenerator).newId();
  const deltas = computeDeltas(opts.beforeMetrics, opts.afterMetrics);
  const delayedOutcomesPending = Boolean(opts.delayedOutcomesPending);

  const thresholdCheck = checkGuardrailThresholds(
    opts.beforeMetrics,
    opts.afterMetrics,
    opts.guardrailThresholds,
  );
  const explicitGuardrails = [...(opts.guardrailsBreached ?? [])].filter(
    (g) => g.trim().length > 0,
  );
  const combinedGuardrails = [
    ...new Set([...thresholdCheck.breachedKeys, ...explicitGuardrails]),
  ];

  const unexpectedNegativeEffects = [...thresholdCheck.notes];
  for (const key of explicitGuardrails) {
    if (!thresholdCheck.breachedKeys.includes(key)) {
      unexpectedNegativeEffects.push(`Guardrail metric "${key}" reported as breached.`);
    }
  }

  const confoundNotes: string[] = [];
  let methodology: OcpEvaluationMethodology = "observational_before_after";
  let causalStrength: OcpCausalStrength = "observational_correlational";
  let stats: OcpExperimentStats | null = null;
  let verdict: OcpEvaluationVerdict = "inconclusive";
  let experimentId: string | null = opts.experimentId ?? null;

  if (experimentId) {
    const expRow = await deps.storage.getExperimentById(orgId, experimentId);
    if (expRow) {
      methodology = "controlled_experiment";
      causalStrength = "causal_randomized";

      const cachedRaw = safeParseJson<unknown>(expRow.latestStatsJson, null);
      if (cachedRaw && combinedGuardrails.length === 0) {
        stats = OcpExperimentStatsSchema.parse(cachedRaw);
      } else {
        const analysis = await analyzeExperiment(deps, orgId, experimentId, {
          guardrailsBreached: combinedGuardrails,
          now,
        });
        stats = analysis.stats;
      }

      if (!stats.srmPassed) {
        verdict = "srm_invalid";
        confoundNotes.push(
          "Sample Ratio Mismatch (SRM) failed at alpha=0.001; randomization integrity is compromised and causal claims are invalid.",
        );
      } else if (combinedGuardrails.length > 0) {
        verdict = "unsuccessful";
      } else if (delayedOutcomesPending && stats.verdict === "successful") {
        verdict = "insufficient_evidence";
      } else {
        verdict = stats.verdict;
      }
    } else {
      experimentId = null;
    }
  }

  if (methodology === "observational_before_after") {
    confoundNotes.push(
      "Observational before/after comparison is correlational only and cannot isolate causal impact without randomization or a control group.",
    );
    if (opts.seasonalityNote) {
      confoundNotes.push(`Seasonality/day-of-week note: ${opts.seasonalityNote}`);
    } else {
      confoundNotes.push(
        "Uncontrolled seasonality and day-of-week effects may confound the observed before/after delta.",
      );
    }
    if (opts.trafficMixChanged) {
      confoundNotes.push(
        "Acquisition-mix / traffic-mix shifted between the before and after windows, confounding attribution.",
      );
    } else {
      confoundNotes.push(
        "Changes in acquisition channel mix or external demand cannot be ruled out in a before/after window.",
      );
    }

    if (combinedGuardrails.length > 0) {
      verdict = "unsuccessful";
    } else if (delayedOutcomesPending) {
      verdict = "insufficient_evidence";
    } else {
      // Never declare a causal "successful" verdict solely from observational before/after.
      verdict = "inconclusive";
    }
  }

  if (delayedOutcomesPending) {
    confoundNotes.push(
      "Delayed downstream outcomes (e.g. CRM conversions, revenue maturation) are still pending; verdict cannot be finalized as successful.",
    );
  }

  const primaryDelta =
    opts.primaryMetricKey !== undefined ? deltas[opts.primaryMetricKey] ?? null : null;

  const summaryParts: string[] = [
    `[${methodology} | ${causalStrength}] ${opts.windowDays}-day evaluation verdict: ${verdict}.`,
  ];
  if (opts.primaryMetricKey && primaryDelta !== null) {
    summaryParts.push(
      `Primary metric "${opts.primaryMetricKey}" delta: ${primaryDelta >= 0 ? "+" : ""}${primaryDelta}.`,
    );
  }
  if (stats?.relativeLiftPct !== null && stats?.relativeLiftPct !== undefined) {
    summaryParts.push(
      `Estimated relative lift: ${stats.relativeLiftPct >= 0 ? "+" : ""}${stats.relativeLiftPct.toFixed(2)}% (always-valid p=${stats.alwaysValidPValue?.toPrecision(4) ?? "n/a"}).`,
    );
  }
  if (delayedOutcomesPending) {
    summaryParts.push("Delayed outcomes are still pending.");
  }
  if (unexpectedNegativeEffects.length > 0) {
    summaryParts.push(
      `Unexpected negative effects detected (${unexpectedNegativeEffects.length}).`,
    );
  }

  const reproducibleInputs: Record<string, unknown> = {
    decisionId: opts.decisionId,
    businessId: opts.businessId,
    experimentId,
    windowDays: opts.windowDays,
    methodology,
    causalStrength,
    beforeMetrics: opts.beforeMetrics,
    afterMetrics: opts.afterMetrics,
    primaryMetricKey: opts.primaryMetricKey ?? null,
    guardrailThresholds: opts.guardrailThresholds ?? null,
    guardrailsBreached: combinedGuardrails,
    trafficMixChanged: Boolean(opts.trafficMixChanged),
    seasonalityNote: opts.seasonalityNote ?? null,
    delayedOutcomesPending,
    evaluatedAt: now.toISOString(),
  };

  const row: OcpOutcomeEvaluationStorageRecord = {
    id,
    orgId,
    businessId: opts.businessId,
    decisionId: opts.decisionId,
    experimentId,
    windowDays: opts.windowDays,
    methodology,
    causalStrength,
    verdict,
    summary: summaryParts.join(" "),
    beforeMetricsJson: JSON.stringify(opts.beforeMetrics),
    afterMetricsJson: JSON.stringify(opts.afterMetrics),
    deltasJson: JSON.stringify(deltas),
    statsJson: stats ? JSON.stringify(stats) : null,
    confoundNotesJson: JSON.stringify(confoundNotes),
    delayedOutcomesPending,
    unexpectedNegativeEffectsJson: JSON.stringify(unexpectedNegativeEffects),
    reproducibleInputsJson: JSON.stringify(reproducibleInputs),
    evaluatedAt: now,
  };

  await deps.storage.insertOutcomeEvaluation(row);
  return hydrateOutcomeEvaluation(row);
}
