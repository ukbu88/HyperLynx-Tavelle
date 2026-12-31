import type { OcpExperimentStats, OcpEvaluationVerdict } from "@hyperlynx/ocp-contracts";

/**
 * Pure, zero-dependency statistical utilities for managed experimentation:
 * - Pearson chi-squared survival function & Kohavi SRM check (alpha = 0.001)
 * - Johari et al. Mixture Sequential Probability Ratio Test (mSPRT)
 * - Strict verdict decision hierarchy that prevents peeking & guardrail bypass
 */

const EPSILON = 1e-14;
const MAX_GAMMA_ITERATIONS = 500;
const DEFAULT_SRM_ALPHA = 0.001;
const DEFAULT_ALPHA = 0.05;
const DEFAULT_TAU = 0.05;
const MIN_SRM_TOTAL_OBSERVATIONS = 10;

// Lanczos coefficients for g = 7, n = 9 (double-precision accuracy).
const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function logGamma(z: number): number {
  if (z < 0.5) {
    return (
      Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z)
    );
  }
  const shifted = z - 1;
  let x = LANCZOS_COEFFS[0]!;
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i]! / (shifted + i);
  }
  const t = shifted + 7.5;
  return (
    0.5 * Math.log(2 * Math.PI) +
    (shifted + 0.5) * Math.log(t) -
    t +
    Math.log(x)
  );
}

/** Regularized lower incomplete gamma P(a, x) via power series (accurate for x < a + 1). */
function gammaPSeries(a: number, x: number): number {
  if (x <= 0) return 0;
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 1; n <= MAX_GAMMA_ITERATIONS; n++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) <= Math.abs(sum) * EPSILON) {
      break;
    }
  }
  const val = sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  return Math.max(0, Math.min(1, val));
}

/** Regularized upper incomplete gamma Q(a, x) via modified Lentz continued fraction (accurate for x >= a + 1). */
function gammaQContinuedFraction(a: number, x: number): number {
  const TINY = 1e-300;
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / (Math.abs(b) < TINY ? TINY : b);
  let h = d;
  for (let i = 1; i <= MAX_GAMMA_ITERATIONS; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= EPSILON) {
      break;
    }
  }
  const val = Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  return Math.max(0, Math.min(1, val));
}

function regularizedGammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  if (!Number.isFinite(x)) return 0;
  if (x < a + 1) {
    return Math.max(0, Math.min(1, 1 - gammaPSeries(a, x)));
  }
  return gammaQContinuedFraction(a, x);
}

/** High-precision complementary error function erfc(x) using Q(1/2, x^2). */
function erfc(x: number): number {
  if (x === 0) return 1;
  if (x < 0) return 2 - erfc(-x);
  return regularizedGammaQ(0.5, x * x);
}

/**
 * Survival function P(X >= chiSq) for a chi-squared distribution with `df` degrees of freedom.
 * Uses exact closed-form `erfc(sqrt(chiSq / 2))` for `df = 1` and the regularized
 * upper incomplete gamma function for general `df > 0`.
 */
export function chiSquaredSurvivalPValue(chiSq: number, df: number): number {
  if (!Number.isFinite(df) || df <= 0) {
    throw new RangeError(`Degrees of freedom must be positive and finite; received ${df}`);
  }
  if (Number.isNaN(chiSq)) {
    throw new RangeError("chiSq must not be NaN");
  }
  if (chiSq <= 0) return 1;
  if (!Number.isFinite(chiSq)) return 0;
  if (df === 1) {
    return erfc(Math.sqrt(chiSq / 2));
  }
  return regularizedGammaQ(df / 2, chiSq / 2);
}

/**
 * Recommends a baseline-scaled mSPRT mixing scale `tau` clamped to [0.005, 0.05].
 * Returns the default 0.05 when `baselineRate` is non-finite or <= 0.
 */
export function recommendedMsprtTau(baselineRate: number): number {
  if (!Number.isFinite(baselineRate) || baselineRate <= 0) {
    return DEFAULT_TAU;
  }
  return Math.max(0.005, Math.min(DEFAULT_TAU, baselineRate * 0.25));
}

export interface SrmCheckResult {
  chiSquared: number | null;
  pValue: number | null;
  passed: boolean;
}

/**
 * Sample Ratio Mismatch (SRM) Pearson chi-squared goodness-of-fit test.
 * Uses Kohavi-recommended alpha = 0.001. When total observed exposures < 10,
 * passes vacuously to prevent false alarms during ramp-up.
 */
export function computeSrmCheck(
  observedCounts: Record<string, number>,
  expectedWeights: Record<string, number>,
  alpha = DEFAULT_SRM_ALPHA,
): SrmCheckResult {
  const positiveWeightKeys = Object.keys(expectedWeights).filter((k) => {
    const w = expectedWeights[k];
    return typeof w === "number" && Number.isFinite(w) && w > 0;
  });

  if (positiveWeightKeys.length === 0) {
    return { chiSquared: null, pValue: null, passed: true };
  }

  let totalObserved = 0;
  for (const key of Object.keys(observedCounts)) {
    const count = observedCounts[key];
    if (typeof count === "number" && Number.isFinite(count) && count > 0) {
      totalObserved += count;
    }
  }

  if (totalObserved < MIN_SRM_TOTAL_OBSERVATIONS) {
    return { chiSquared: null, pValue: null, passed: true };
  }

  // Unexpected variant received traffic despite zero/missing expected weight.
  const weightKeySet = new Set(positiveWeightKeys);
  for (const key of Object.keys(observedCounts)) {
    const count = observedCounts[key] ?? 0;
    if (count > 0 && !weightKeySet.has(key)) {
      return { chiSquared: null, pValue: 0, passed: false };
    }
  }

  if (positiveWeightKeys.length === 1) {
    return { chiSquared: 0, pValue: 1, passed: true };
  }

  let totalWeight = 0;
  for (const key of positiveWeightKeys) {
    totalWeight += expectedWeights[key]!;
  }

  let chiSq = 0;
  for (const key of positiveWeightKeys) {
    const observed = Math.max(0, observedCounts[key] ?? 0);
    const expected = totalObserved * (expectedWeights[key]! / totalWeight);
    const diff = observed - expected;
    chiSq += (diff * diff) / expected;
  }

  const df = positiveWeightKeys.length - 1;
  const pValue = chiSquaredSurvivalPValue(chiSq, df);
  return {
    chiSquared: chiSq,
    pValue,
    passed: pValue >= alpha,
  };
}

export interface MsprtResult {
  lambda: number | null;
  alwaysValidPValue: number | null;
  controlRatePct: number | null;
  treatmentRatePct: number | null;
  relativeLiftPct: number | null;
  ciLowPct: number | null;
  ciHighPct: number | null;
}

/**
 * Johari et al. Mixture Sequential Probability Ratio Test (mSPRT) for two
 * independent Bernoulli proportions with normal mixing variance tau^2.
 * Produces an always-valid p-value robust to continuous peeking.
 */
export function computeMsprtTwoProportion(
  controlExp: number,
  controlConv: number,
  treatExp: number,
  treatConv: number,
  tau = DEFAULT_TAU,
  alpha = DEFAULT_ALPHA,
): MsprtResult {
  const cExp = Math.max(0, Math.floor(controlExp));
  const tExp = Math.max(0, Math.floor(treatExp));
  const cConv = Math.max(0, Math.min(cExp, Math.floor(controlConv)));
  const tConv = Math.max(0, Math.min(tExp, Math.floor(treatConv)));

  const controlRatePct = cExp > 0 ? (cConv / cExp) * 100 : null;
  const treatmentRatePct = tExp > 0 ? (tConv / tExp) * 100 : null;

  if (cExp === 0 || tExp === 0) {
    return {
      lambda: null,
      alwaysValidPValue: null,
      controlRatePct,
      treatmentRatePct,
      relativeLiftPct: null,
      ciLowPct: null,
      ciHighPct: null,
    };
  }

  const pC = cConv / cExp;
  const pT = tConv / tExp;
  const theta = pT - pC;
  const relativeLiftPct = pC > 0 ? ((pT - pC) / pC) * 100 : null;

  // Continuity guard strictly for variance when either sample proportion hits 0 or 1.
  const pcVar = pC === 0 || pC === 1 ? (cConv + 0.5) / (cExp + 1) : pC;
  const ptVar = pT === 0 || pT === 1 ? (tConv + 0.5) / (tExp + 1) : pT;
  const variance = Math.max(
    1e-12,
    (pcVar * (1 - pcVar)) / cExp + (ptVar * (1 - ptVar)) / tExp,
  );

  const safeTau = Number.isFinite(tau) && tau > 0 ? tau : DEFAULT_TAU;
  const tauSq = safeTau * safeTau;

  // Compute in log space to prevent floating-point overflow on large samples.
  const logLambda =
    0.5 * Math.log(variance / (variance + tauSq)) +
    (tauSq * theta * theta) / (2 * variance * (variance + tauSq));

  const alwaysValidPValue =
    logLambda <= 0 ? 1 : Math.min(1, Math.exp(-logLambda));

  // Keep lambda strictly finite for JSON/Zod serialization while preserving magnitude.
  const lambda = Math.exp(Math.min(logLambda, 500));

  let ciLowPct: number | null = null;
  let ciHighPct: number | null = null;
  if (pC > 0) {
    // Johari et al. always-valid (1 - alpha) confidence sequence inverted from mSPRT:
    // excludes 0 if and only if alwaysValidPValue < alpha (zero peeking contradiction).
    const safeAlpha = Number.isFinite(alpha) && alpha > 0 && alpha < 1 ? alpha : DEFAULT_ALPHA;
    const csInner = (1 / safeAlpha) * Math.sqrt((variance + tauSq) / variance);
    const halfWidth =
      csInner > 1
        ? Math.sqrt(((2 * variance * (variance + tauSq)) / tauSq) * Math.log(csInner))
        : 0;
    ciLowPct = ((theta - halfWidth) / pC) * 100;
    ciHighPct = ((theta + halfWidth) / pC) * 100;
  }

  return {
    lambda,
    alwaysValidPValue,
    controlRatePct,
    treatmentRatePct,
    relativeLiftPct,
    ciLowPct,
    ciHighPct,
  };
}

export interface EvaluateExperimentStatisticsInput {
  controlExposures: number;
  controlConversions: number;
  treatmentExposures: number;
  treatmentConversions: number;
  expectedWeights?: Record<string, number>;
  /** Optional full variant exposure counts for multi-variant SRM checks. */
  observedCounts?: Record<string, number>;
  elapsedDays: number;
  minSamplePerVariant: number;
  minDurationDays: number;
  alpha?: number;
  srmAlpha?: number;
  guardrailsBreached?: readonly string[];
  tau?: number;
  /** When true and `tau` is omitted, scales `tau` from control conversion rate via `recommendedMsprtTau`. */
  autoScaleTau?: boolean;
}

/**
 * Evaluate full experiment statistics following the strict decision hierarchy:
 * 1. SRM check failure -> "srm_invalid"
 * 2. Insufficient sample OR duration -> "insufficient_evidence"
 * 3. Any guardrail breached -> "unsuccessful"
 * 4. Always-valid significance (p < alpha) -> "successful" (positive lift) /
 *    "unsuccessful" (negative lift) / "inconclusive" (not significant)
 */
export function evaluateExperimentStatistics(
  input: EvaluateExperimentStatisticsInput,
): OcpExperimentStats {
  const alpha = input.alpha ?? DEFAULT_ALPHA;
  const srmAlpha = input.srmAlpha ?? DEFAULT_SRM_ALPHA;
  const controlRateForTau =
    input.controlExposures > 0 ? input.controlConversions / input.controlExposures : 0;
  const tau =
    input.tau ??
    (input.autoScaleTau ? recommendedMsprtTau(controlRateForTau) : DEFAULT_TAU);
  const guardrailsBreached = [...(input.guardrailsBreached ?? [])].filter(
    (g) => g.trim().length > 0,
  );

  const observedCounts = input.observedCounts ?? {
    control: input.controlExposures,
    treatment: input.treatmentExposures,
  };
  const expectedWeights = input.expectedWeights ?? {
    control: 50,
    treatment: 50,
  };

  const srm = computeSrmCheck(observedCounts, expectedWeights, srmAlpha);
  const msprt = computeMsprtTwoProportion(
    input.controlExposures,
    input.controlConversions,
    input.treatmentExposures,
    input.treatmentConversions,
    tau,
    alpha,
  );

  const controlExposures = Math.max(0, Math.floor(input.controlExposures));
  const treatmentExposures = Math.max(0, Math.floor(input.treatmentExposures));
  const controlConversions = Math.max(
    0,
    Math.min(controlExposures, Math.floor(input.controlConversions)),
  );
  const treatmentConversions = Math.max(
    0,
    Math.min(treatmentExposures, Math.floor(input.treatmentConversions)),
  );

  const sampleSufficient =
    controlExposures >= input.minSamplePerVariant &&
    treatmentExposures >= input.minSamplePerVariant;
  const durationSufficient = input.elapsedDays >= input.minDurationDays;

  let verdict: OcpEvaluationVerdict;
  if (!srm.passed) {
    verdict = "srm_invalid";
  } else if (!sampleSufficient || !durationSufficient) {
    verdict = "insufficient_evidence";
  } else if (guardrailsBreached.length > 0) {
    verdict = "unsuccessful";
  } else if (
    msprt.alwaysValidPValue !== null &&
    msprt.alwaysValidPValue < alpha
  ) {
    const liftPositive =
      msprt.relativeLiftPct !== null
        ? msprt.relativeLiftPct > 0
        : (msprt.treatmentRatePct ?? 0) > (msprt.controlRatePct ?? 0);
    const liftNegative =
      msprt.relativeLiftPct !== null
        ? msprt.relativeLiftPct < 0
        : (msprt.treatmentRatePct ?? 0) < (msprt.controlRatePct ?? 0);
    if (liftPositive) {
      verdict = "successful";
    } else if (liftNegative) {
      verdict = "unsuccessful";
    } else {
      verdict = "inconclusive";
    }
  } else {
    verdict = "inconclusive";
  }

  return {
    srmChiSquared: srm.chiSquared,
    srmPValue: srm.pValue,
    srmPassed: srm.passed,
    msprtLambda: msprt.lambda,
    alwaysValidPValue: msprt.alwaysValidPValue,
    controlRatePct: msprt.controlRatePct,
    treatmentRatePct: msprt.treatmentRatePct,
    relativeLiftPct: msprt.relativeLiftPct,
    ciLowPct: msprt.ciLowPct,
    ciHighPct: msprt.ciHighPct,
    controlExposures,
    controlConversions,
    treatmentExposures,
    treatmentConversions,
    sampleSufficient,
    durationSufficient,
    guardrailsBreached,
    verdict,
  };
}
