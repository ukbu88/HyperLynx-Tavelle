import {
  chiSquaredSurvivalPValue,
  computeSrmCheck,
  evaluateExperimentStatistics,
} from "../experiments/stats.js";

/**
 * Pure, zero-dependency statistical validation harness for HyperLynx OCP's
 * experimentation math (`stats.ts`).
 *
 * All randomness flows through a deterministic Mulberry32 PRNG and exact
 * binomial sampler so every report is 100% reproducible from its `seed`.
 */

const DEFAULT_AA_TRIALS = 10_000;
const DEFAULT_SRM_TRIALS = 2_000;
const DEFAULT_AB_TRIALS = 2_000;
const DEFAULT_SEED = 20260901;

const ALPHA = 0.05;
const SRM_ALPHA = 0.001;
const TAU = 0.05;
const Z_95 = 1.959963984540054;
const CHI_SQ_TOLERANCE = 1e-5;

const AA_BASELINE_RATES = [0.01, 0.05, 0.15] as const;
const AA_TRAFFIC_TIERS = [20, 60, 150] as const;
const AA_MIN_SAMPLE_PER_VARIANT = 100;
const AA_MIN_DURATION_DAYS = 7;
const AA_MAX_DAYS = 30;

const AB_BASELINE_RATE = 0.05;
const AB_RELATIVE_LIFTS = [0.15, 0.25, 0.4] as const;
const AB_DAILY_PER_VARIANT_TRAFFIC = 150;
const AB_MIN_SAMPLE_PER_VARIANT = 100;
const AB_MIN_DURATION_DAYS = 7;
const AB_MAX_DAYS = 30;
const AB_VETO_LIFT = 0.4;
const AB_VETO_EXPOSURES_PER_VARIANT = 10_000;
const AB_VETO_GUARDRAIL_NAME = "page_error_rate";

/** Deterministic Mulberry32 PRNG producing uniform values in [0, 1). */
export function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Exact Binomial(n, p) sampler using Devroye's geometric waiting-time skip
 * algorithm for sparse probabilities and direct Bernoulli trials otherwise.
 */
export function sampleBinomial(
  n: number,
  p: number,
  rng: () => number,
): number {
  const trials = Math.floor(n);
  if (trials <= 0 || p <= 0) return 0;
  if (p >= 1) return trials;

  if (p > 0.5) {
    return trials - sampleBinomial(trials, 1 - p, rng);
  }

  if (p < 0.2) {
    const logQ = Math.log(1 - p);
    let pos = -1;
    let count = 0;
    while (true) {
      // 1 - rng() maps [0, 1) uniformly to (0, 1], preventing log(0).
      const u = 1 - rng();
      const skip = Math.floor(Math.log(u) / logQ);
      pos += skip + 1;
      if (pos >= trials) break;
      count += 1;
    }
    return count;
  }

  let count = 0;
  for (let i = 0; i < trials; i++) {
    if (rng() < p) count += 1;
  }
  return count;
}

export interface StatisticalValidationOptions {
  aaTrials?: number;
  srmTrials?: number;
  abTrials?: number;
  seed?: number;
}

export interface ChiSquaredReferenceEntry {
  df: number;
  chiSq: number;
  expectedPValue: number;
  actualPValue: number;
  absError: number;
  withinTolerance: boolean;
}

export interface ChiSquaredReferenceReport {
  tolerance: number;
  entryCount: number;
  maxAbsError: number;
  allWithinTolerance: boolean;
  entries: ChiSquaredReferenceEntry[];
}

export interface AaRateBreakdown {
  trials: number;
  msprtAnytimeStops: number;
  msprtAnytimeFpr: number;
  msprtSuccessfulCount: number;
  msprtSuccessfulRate: number;
  msprtUnsuccessfulCount: number;
  msprtUnsuccessfulRate: number;
  naiveAnytimeStops: number;
  naiveAnytimeFpr: number;
  srmInvalidCount: number;
  srmInvalidRate: number;
}

export interface AaBaselineBreakdown extends AaRateBreakdown {
  baselineRate: number;
}

export interface AaTrafficBreakdown extends AaRateBreakdown {
  dailyPerVariantTraffic: number;
}

export interface AaCellBreakdown extends AaRateBreakdown {
  baselineRate: number;
  dailyPerVariantTraffic: number;
}

export interface CiCoverageStat {
  definedCount: number;
  coveredCount: number;
  coverageRate: number | null;
}

export interface CiContradictionStat {
  peekCount: number;
  totalPeeksWithCi: number;
  peekRate: number | null;
  trials: number;
  totalTrials: number;
  trialRate: number;
}

export interface AaCiAuditReport {
  finalDay30: CiCoverageStat;
  msprtStoppingOrFinalDay: CiCoverageStat;
  msprtStoppingStepOnly: CiCoverageStat;
  naiveStoppingOrFinalDay: CiCoverageStat;
  acrossAllPeeks: CiCoverageStat;
  ciExcludesZeroWhileMsprtNonSig: CiContradictionStat;
  msprtSigWhileCiIncludesZero: CiContradictionStat;
}

export interface AaValidationReport {
  trials: number;
  peekDayStart: number;
  peekDayEnd: number;
  minSamplePerVariant: number;
  minDurationDays: number;
  alpha: number;
  tau: number;
  trafficSplitMode: "balanced_deterministic";
  msprt: {
    anytimeStops: number;
    anytimeFpr: number;
    successfulCount: number;
    successfulRate: number;
    unsuccessfulCount: number;
    unsuccessfulRate: number;
    medianStoppingDay: number | null;
  };
  naiveWald: {
    zThreshold: number;
    anytimeStops: number;
    anytimeFpr: number;
    positiveStops: number;
    positiveRate: number;
    negativeStops: number;
    negativeRate: number;
    medianStoppingDay: number | null;
  };
  srmInvalidDuringAa: {
    trials: number;
    rate: number;
  };
  ciAudit: AaCiAuditReport;
  byBaselineRate: AaBaselineBreakdown[];
  byTrafficTier: AaTrafficBreakdown[];
  byCell: AaCellBreakdown[];
}

export interface SrmScenarioReport {
  scenario: "balanced_50_50" | "mild_imbalance_52_48" | "strong_imbalance_55_45";
  trials: number;
  totalN: number;
  expectedWeights: { control: number; treatment: number };
  actualControlProbability: number;
  alpha: number;
  flaggedCount: number;
  flagRate: number;
  meanChiSquared: number;
  minPValue: number;
}

export interface SrmValidationReport {
  totalTrials: number;
  alpha: number;
  balanced: SrmScenarioReport;
  mildImbalance: SrmScenarioReport;
  strongImbalance: SrmScenarioReport;
}

export interface AbPowerTierReport {
  relativeLift: number;
  baselineRate: number;
  treatmentRate: number;
  dailyPerVariantTraffic: number;
  trials: number;
  detectedPositiveCount: number;
  power: number;
  directionalErrorCount: number;
  directionalErrorRate: number;
  inconclusiveCount: number;
  anyStoppingCount: number;
  medianStoppingDay: number | null;
  meanStoppingDay: number | null;
  medianAnyStoppingDay: number | null;
}

export interface AbGuardrailVetoReport {
  trials: number;
  relativeLift: number;
  baselineRate: number;
  treatmentRate: number;
  exposuresPerVariant: number;
  guardrailsBreached: string[];
  vetoedUnsuccessfulCount: number;
  vetoRate: number;
  wouldHaveBeenSuccessfulCount: number;
  srmInvalidCount: number;
}

export interface AbValidationReport {
  totalTrials: number;
  trueLiftTrials: number;
  peekDayStart: number;
  peekDayEnd: number;
  minSamplePerVariant: number;
  minDurationDays: number;
  alpha: number;
  tau: number;
  powerByLift: AbPowerTierReport[];
  guardrailVeto: AbGuardrailVetoReport;
}

export interface StatisticalValidationSummary {
  msprtFprControlled: boolean;
  naiveFprInflated: boolean;
  srmBalancedControlled: boolean;
  guardrailVetoPerfect: boolean;
  chiSqAccurate: boolean;
  ciContradictionDetected: boolean;
  notes: string[];
}

export interface StatisticalValidationReport {
  seed: number;
  config: {
    aaTrials: number;
    srmTrials: number;
    abTrials: number;
  };
  chiSquaredReference: ChiSquaredReferenceReport;
  aa: AaValidationReport;
  srm: SrmValidationReport;
  ab: AbValidationReport;
  summary: StatisticalValidationSummary;
}

/**
 * Textbook chi-squared critical values for df = 1..4 at
 * upper-tail probabilities p = 0.5, 0.05, 0.01, 0.001.
 */
const CHI_SQ_REFERENCE_TABLE: ReadonlyArray<{
  df: number;
  chiSq: number;
  expectedPValue: number;
}> = [
  // df = 1
  { df: 1, chiSq: 0.454936423119572, expectedPValue: 0.5 },
  { df: 1, chiSq: 3.841458820694124, expectedPValue: 0.05 },
  { df: 1, chiSq: 6.6348966010212145, expectedPValue: 0.01 },
  { df: 1, chiSq: 10.827566170662733, expectedPValue: 0.001 },
  // df = 2 (closed form: chiSq = -2 * ln(p))
  { df: 2, chiSq: 1.3862943611198906, expectedPValue: 0.5 },
  { df: 2, chiSq: 5.991464547107982, expectedPValue: 0.05 },
  { df: 2, chiSq: 9.210340371976182, expectedPValue: 0.01 },
  { df: 2, chiSq: 13.815510557964274, expectedPValue: 0.001 },
  // df = 3
  { df: 3, chiSq: 2.3659738843753377, expectedPValue: 0.5 },
  { df: 3, chiSq: 7.814727903251179, expectedPValue: 0.05 },
  { df: 3, chiSq: 11.344866730144373, expectedPValue: 0.01 },
  { df: 3, chiSq: 16.26623619623813, expectedPValue: 0.001 },
  // df = 4
  { df: 4, chiSq: 3.3566939800333224, expectedPValue: 0.5 },
  { df: 4, chiSq: 9.487729036781154, expectedPValue: 0.05 },
  { df: 4, chiSq: 13.276704135987622, expectedPValue: 0.01 },
  { df: 4, chiSq: 18.46682695290317, expectedPValue: 0.001 },
];

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >>> 1;
  if ((sorted.length & 1) === 1) {
    return sorted[mid]!;
  }
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function computeMean(values: number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
  }
  return sum / values.length;
}

function runChiSquaredReferenceCheck(): ChiSquaredReferenceReport {
  let maxAbsError = 0;
  const entries: ChiSquaredReferenceEntry[] = CHI_SQ_REFERENCE_TABLE.map(
    (ref) => {
      const actualPValue = chiSquaredSurvivalPValue(ref.chiSq, ref.df);
      const absError = Math.abs(actualPValue - ref.expectedPValue);
      if (absError > maxAbsError) maxAbsError = absError;
      return {
        df: ref.df,
        chiSq: ref.chiSq,
        expectedPValue: ref.expectedPValue,
        actualPValue,
        absError,
        withinTolerance: absError <= CHI_SQ_TOLERANCE,
      };
    },
  );

  return {
    tolerance: CHI_SQ_TOLERANCE,
    entryCount: entries.length,
    maxAbsError,
    allWithinTolerance: entries.every((entry) => entry.withinTolerance),
    entries,
  };
}

interface MutableAccumulator {
  trials: number;
  msprtAnytimeStops: number;
  msprtSuccessfulCount: number;
  msprtUnsuccessfulCount: number;
  naiveAnytimeStops: number;
  srmInvalidCount: number;
}

function createAccumulator(): MutableAccumulator {
  return {
    trials: 0,
    msprtAnytimeStops: 0,
    msprtSuccessfulCount: 0,
    msprtUnsuccessfulCount: 0,
    naiveAnytimeStops: 0,
    srmInvalidCount: 0,
  };
}

function finalizeAccumulator(acc: MutableAccumulator): AaRateBreakdown {
  const denom = acc.trials > 0 ? acc.trials : 1;
  return {
    trials: acc.trials,
    msprtAnytimeStops: acc.msprtAnytimeStops,
    msprtAnytimeFpr: acc.msprtAnytimeStops / denom,
    msprtSuccessfulCount: acc.msprtSuccessfulCount,
    msprtSuccessfulRate: acc.msprtSuccessfulCount / denom,
    msprtUnsuccessfulCount: acc.msprtUnsuccessfulCount,
    msprtUnsuccessfulRate: acc.msprtUnsuccessfulCount / denom,
    naiveAnytimeStops: acc.naiveAnytimeStops,
    naiveAnytimeFpr: acc.naiveAnytimeStops / denom,
    srmInvalidCount: acc.srmInvalidCount,
    srmInvalidRate: acc.srmInvalidCount / denom,
  };
}

/**
 * Unpooled two-proportion Wald z-statistic matching the variance and
 * boundary continuity guard used in `computeMsprtTwoProportion`.
 */
function computeNaiveWaldZ(
  controlExp: number,
  controlConv: number,
  treatExp: number,
  treatConv: number,
): number {
  const pC = controlConv / controlExp;
  const pT = treatConv / treatExp;
  const pcVar =
    pC === 0 || pC === 1 ? (controlConv + 0.5) / (controlExp + 1) : pC;
  const ptVar = pT === 0 || pT === 1 ? (treatConv + 0.5) / (treatExp + 1) : pT;
  const variance = Math.max(
    1e-12,
    (pcVar * (1 - pcVar)) / controlExp + (ptVar * (1 - ptVar)) / treatExp,
  );
  return (pT - pC) / Math.sqrt(variance);
}

function runAaValidation(
  trials: number,
  rng: () => number,
): AaValidationReport {
  const baseCount = AA_BASELINE_RATES.length;
  const tierCount = AA_TRAFFIC_TIERS.length;
  const cellCount = baseCount * tierCount;

  const baselineAccs = AA_BASELINE_RATES.map(() => createAccumulator());
  const tierAccs = AA_TRAFFIC_TIERS.map(() => createAccumulator());
  const cellAccs: MutableAccumulator[] = Array.from(
    { length: cellCount },
    () => createAccumulator(),
  );

  let msprtAnytimeStops = 0;
  let msprtSuccessfulCount = 0;
  let msprtUnsuccessfulCount = 0;
  const msprtStopDays: number[] = [];

  let naiveAnytimeStops = 0;
  let naivePositiveStops = 0;
  let naiveNegativeStops = 0;
  const naiveStopDays: number[] = [];

  let srmInvalidTrials = 0;

  let finalDayDefined = 0;
  let finalDayCovered = 0;
  let msprtStopOrFinalDefined = 0;
  let msprtStopOrFinalCovered = 0;
  let msprtStopOnlyDefined = 0;
  let msprtStopOnlyCovered = 0;
  let naiveStopOrFinalDefined = 0;
  let naiveStopOrFinalCovered = 0;
  let allPeeksDefined = 0;
  let allPeeksCovered = 0;

  let ciExcludesZeroWhileMsprtNonSigPeeks = 0;
  let ciExcludesZeroWhileMsprtNonSigTrials = 0;
  let msprtSigWhileCiIncludesZeroPeeks = 0;
  let msprtSigWhileCiIncludesZeroTrials = 0;

  for (let i = 0; i < trials; i++) {
    const cellIdx = i % cellCount;
    const baseIdx = Math.floor(cellIdx / tierCount);
    const tierIdx = cellIdx % tierCount;
    const baselineRate = AA_BASELINE_RATES[baseIdx]!;
    const dailyTraffic = AA_TRAFFIC_TIERS[tierIdx]!;

    const baseAcc = baselineAccs[baseIdx]!;
    const tierAcc = tierAccs[tierIdx]!;
    const cellAcc = cellAccs[cellIdx]!;
    baseAcc.trials += 1;
    tierAcc.trials += 1;
    cellAcc.trials += 1;

    let controlExp = 0;
    let treatExp = 0;
    let controlConv = 0;
    let treatConv = 0;

    // Accumulate pre-peek days 1..6.
    for (let day = 1; day < AA_MIN_DURATION_DAYS; day++) {
      controlExp += dailyTraffic;
      treatExp += dailyTraffic;
      controlConv += sampleBinomial(dailyTraffic, baselineRate, rng);
      treatConv += sampleBinomial(dailyTraffic, baselineRate, rng);
    }

    let msprtStopped = false;
    let msprtStopCiCovered: boolean | null = null;
    let naiveStopped = false;
    let naiveStopCiCovered: boolean | null = null;
    let sawSrmInvalid = false;
    let sawCiExcludesZeroNonSig = false;
    let sawMsprtSigCiIncludesZero = false;

    let finalCiDefined = false;
    let finalCiCovered = false;

    for (let day = AA_MIN_DURATION_DAYS; day <= AA_MAX_DAYS; day++) {
      controlExp += dailyTraffic;
      treatExp += dailyTraffic;
      controlConv += sampleBinomial(dailyTraffic, baselineRate, rng);
      treatConv += sampleBinomial(dailyTraffic, baselineRate, rng);

      const stats = evaluateExperimentStatistics({
        controlExposures: controlExp,
        controlConversions: controlConv,
        treatmentExposures: treatExp,
        treatmentConversions: treatConv,
        elapsedDays: day,
        minSamplePerVariant: AA_MIN_SAMPLE_PER_VARIANT,
        minDurationDays: AA_MIN_DURATION_DAYS,
        alpha: ALPHA,
        srmAlpha: SRM_ALPHA,
        tau: TAU,
      });

      if (stats.verdict === "srm_invalid") {
        sawSrmInvalid = true;
      }

      const ciDefined = stats.ciLowPct !== null && stats.ciHighPct !== null;
      const ciCoversZero =
        ciDefined && stats.ciLowPct! <= 0 && stats.ciHighPct! >= 0;

      if (ciDefined) {
        allPeeksDefined += 1;
        if (ciCoversZero) allPeeksCovered += 1;

        if (stats.alwaysValidPValue !== null) {
          const ciExcludesZero =
            stats.ciLowPct! > 0 || stats.ciHighPct! < 0;
          if (ciExcludesZero && stats.alwaysValidPValue >= ALPHA) {
            ciExcludesZeroWhileMsprtNonSigPeeks += 1;
            sawCiExcludesZeroNonSig = true;
          } else if (ciCoversZero && stats.alwaysValidPValue < ALPHA) {
            msprtSigWhileCiIncludesZeroPeeks += 1;
            sawMsprtSigCiIncludesZero = true;
          }
        }
      }

      if (
        !msprtStopped &&
        (stats.verdict === "successful" || stats.verdict === "unsuccessful")
      ) {
        msprtStopped = true;
        msprtAnytimeStops += 1;
        msprtStopDays.push(day);
        baseAcc.msprtAnytimeStops += 1;
        tierAcc.msprtAnytimeStops += 1;
        cellAcc.msprtAnytimeStops += 1;
        if (stats.verdict === "successful") {
          msprtSuccessfulCount += 1;
          baseAcc.msprtSuccessfulCount += 1;
          tierAcc.msprtSuccessfulCount += 1;
          cellAcc.msprtSuccessfulCount += 1;
        } else {
          msprtUnsuccessfulCount += 1;
          baseAcc.msprtUnsuccessfulCount += 1;
          tierAcc.msprtUnsuccessfulCount += 1;
          cellAcc.msprtUnsuccessfulCount += 1;
        }
        if (ciDefined) {
          msprtStopCiCovered = ciCoversZero;
          msprtStopOnlyDefined += 1;
          if (ciCoversZero) msprtStopOnlyCovered += 1;
        }
      }

      const z = computeNaiveWaldZ(controlExp, controlConv, treatExp, treatConv);
      if (!naiveStopped && Math.abs(z) > Z_95) {
        naiveStopped = true;
        naiveAnytimeStops += 1;
        naiveStopDays.push(day);
        baseAcc.naiveAnytimeStops += 1;
        tierAcc.naiveAnytimeStops += 1;
        cellAcc.naiveAnytimeStops += 1;
        if (z > 0) {
          naivePositiveStops += 1;
        } else {
          naiveNegativeStops += 1;
        }
        if (ciDefined) {
          naiveStopCiCovered = ciCoversZero;
        }
      }

      if (day === AA_MAX_DAYS) {
        finalCiDefined = ciDefined;
        finalCiCovered = ciCoversZero;
      }
    }

    if (sawSrmInvalid) {
      srmInvalidTrials += 1;
      baseAcc.srmInvalidCount += 1;
      tierAcc.srmInvalidCount += 1;
      cellAcc.srmInvalidCount += 1;
    }
    if (sawCiExcludesZeroNonSig) ciExcludesZeroWhileMsprtNonSigTrials += 1;
    if (sawMsprtSigCiIncludesZero) msprtSigWhileCiIncludesZeroTrials += 1;

    if (finalCiDefined) {
      finalDayDefined += 1;
      if (finalCiCovered) finalDayCovered += 1;
    }

    if (msprtStopCiCovered !== null) {
      msprtStopOrFinalDefined += 1;
      if (msprtStopCiCovered) msprtStopOrFinalCovered += 1;
    } else if (!msprtStopped && finalCiDefined) {
      msprtStopOrFinalDefined += 1;
      if (finalCiCovered) msprtStopOrFinalCovered += 1;
    }

    if (naiveStopCiCovered !== null) {
      naiveStopOrFinalDefined += 1;
      if (naiveStopCiCovered) naiveStopOrFinalCovered += 1;
    } else if (!naiveStopped && finalCiDefined) {
      naiveStopOrFinalDefined += 1;
      if (finalCiCovered) naiveStopOrFinalCovered += 1;
    }
  }

  const denom = trials > 0 ? trials : 1;
  const peekDenom = allPeeksDefined > 0 ? allPeeksDefined : null;

  const byBaselineRate: AaBaselineBreakdown[] = AA_BASELINE_RATES.map(
    (baselineRate, idx) => ({
      baselineRate,
      ...finalizeAccumulator(baselineAccs[idx]!),
    }),
  );

  const byTrafficTier: AaTrafficBreakdown[] = AA_TRAFFIC_TIERS.map(
    (dailyPerVariantTraffic, idx) => ({
      dailyPerVariantTraffic,
      ...finalizeAccumulator(tierAccs[idx]!),
    }),
  );

  const byCell: AaCellBreakdown[] = [];
  for (let b = 0; b < baseCount; b++) {
    for (let t = 0; t < tierCount; t++) {
      byCell.push({
        baselineRate: AA_BASELINE_RATES[b]!,
        dailyPerVariantTraffic: AA_TRAFFIC_TIERS[t]!,
        ...finalizeAccumulator(cellAccs[b * tierCount + t]!),
      });
    }
  }

  return {
    trials,
    peekDayStart: AA_MIN_DURATION_DAYS,
    peekDayEnd: AA_MAX_DAYS,
    minSamplePerVariant: AA_MIN_SAMPLE_PER_VARIANT,
    minDurationDays: AA_MIN_DURATION_DAYS,
    alpha: ALPHA,
    tau: TAU,
    trafficSplitMode: "balanced_deterministic",
    msprt: {
      anytimeStops: msprtAnytimeStops,
      anytimeFpr: msprtAnytimeStops / denom,
      successfulCount: msprtSuccessfulCount,
      successfulRate: msprtSuccessfulCount / denom,
      unsuccessfulCount: msprtUnsuccessfulCount,
      unsuccessfulRate: msprtUnsuccessfulCount / denom,
      medianStoppingDay: computeMedian(msprtStopDays),
    },
    naiveWald: {
      zThreshold: Z_95,
      anytimeStops: naiveAnytimeStops,
      anytimeFpr: naiveAnytimeStops / denom,
      positiveStops: naivePositiveStops,
      positiveRate: naivePositiveStops / denom,
      negativeStops: naiveNegativeStops,
      negativeRate: naiveNegativeStops / denom,
      medianStoppingDay: computeMedian(naiveStopDays),
    },
    srmInvalidDuringAa: {
      trials: srmInvalidTrials,
      rate: srmInvalidTrials / denom,
    },
    ciAudit: {
      finalDay30: {
        definedCount: finalDayDefined,
        coveredCount: finalDayCovered,
        coverageRate:
          finalDayDefined > 0 ? finalDayCovered / finalDayDefined : null,
      },
      msprtStoppingOrFinalDay: {
        definedCount: msprtStopOrFinalDefined,
        coveredCount: msprtStopOrFinalCovered,
        coverageRate:
          msprtStopOrFinalDefined > 0
            ? msprtStopOrFinalCovered / msprtStopOrFinalDefined
            : null,
      },
      msprtStoppingStepOnly: {
        definedCount: msprtStopOnlyDefined,
        coveredCount: msprtStopOnlyCovered,
        coverageRate:
          msprtStopOnlyDefined > 0
            ? msprtStopOnlyCovered / msprtStopOnlyDefined
            : null,
      },
      naiveStoppingOrFinalDay: {
        definedCount: naiveStopOrFinalDefined,
        coveredCount: naiveStopOrFinalCovered,
        coverageRate:
          naiveStopOrFinalDefined > 0
            ? naiveStopOrFinalCovered / naiveStopOrFinalDefined
            : null,
      },
      acrossAllPeeks: {
        definedCount: allPeeksDefined,
        coveredCount: allPeeksCovered,
        coverageRate:
          allPeeksDefined > 0 ? allPeeksCovered / allPeeksDefined : null,
      },
      ciExcludesZeroWhileMsprtNonSig: {
        peekCount: ciExcludesZeroWhileMsprtNonSigPeeks,
        totalPeeksWithCi: allPeeksDefined,
        peekRate:
          peekDenom !== null
            ? ciExcludesZeroWhileMsprtNonSigPeeks / peekDenom
            : null,
        trials: ciExcludesZeroWhileMsprtNonSigTrials,
        totalTrials: trials,
        trialRate: ciExcludesZeroWhileMsprtNonSigTrials / denom,
      },
      msprtSigWhileCiIncludesZero: {
        peekCount: msprtSigWhileCiIncludesZeroPeeks,
        totalPeeksWithCi: allPeeksDefined,
        peekRate:
          peekDenom !== null
            ? msprtSigWhileCiIncludesZeroPeeks / peekDenom
            : null,
        trials: msprtSigWhileCiIncludesZeroTrials,
        totalTrials: trials,
        trialRate: msprtSigWhileCiIncludesZeroTrials / denom,
      },
    },
    byBaselineRate,
    byTrafficTier,
    byCell,
  };
}

function runSrmScenario(
  scenario: SrmScenarioReport["scenario"],
  trials: number,
  totalN: number,
  actualControlProbability: number,
  rng: () => number,
): SrmScenarioReport {
  const expectedWeights = { control: 50, treatment: 50 };
  let flaggedCount = 0;
  let chiSqSum = 0;
  let minPValue = 1;

  for (let i = 0; i < trials; i++) {
    const control = sampleBinomial(totalN, actualControlProbability, rng);
    const treatment = totalN - control;
    const result = computeSrmCheck({ control, treatment }, expectedWeights, SRM_ALPHA);
    if (!result.passed) flaggedCount += 1;
    if (result.chiSquared !== null) chiSqSum += result.chiSquared;
    if (result.pValue !== null && result.pValue < minPValue) {
      minPValue = result.pValue;
    }
  }

  return {
    scenario,
    trials,
    totalN,
    expectedWeights,
    actualControlProbability,
    alpha: SRM_ALPHA,
    flaggedCount,
    flagRate: trials > 0 ? flaggedCount / trials : 0,
    meanChiSquared: trials > 0 ? chiSqSum / trials : 0,
    minPValue: trials > 0 ? minPValue : 1,
  };
}

function runSrmValidation(
  totalTrials: number,
  rng: () => number,
): SrmValidationReport {
  const balancedTrials = Math.round(totalTrials * 0.5);
  const mildTrials = Math.round(totalTrials * 0.25);
  const strongTrials = Math.max(0, totalTrials - balancedTrials - mildTrials);

  const balanced = runSrmScenario("balanced_50_50", balancedTrials, 1000, 0.5, rng);
  const mildImbalance = runSrmScenario(
    "mild_imbalance_52_48",
    mildTrials,
    2000,
    0.52,
    rng,
  );
  const strongImbalance = runSrmScenario(
    "strong_imbalance_55_45",
    strongTrials,
    2000,
    0.55,
    rng,
  );

  return {
    totalTrials: balancedTrials + mildTrials + strongTrials,
    alpha: SRM_ALPHA,
    balanced,
    mildImbalance,
    strongImbalance,
  };
}

function runAbValidation(
  totalTrials: number,
  rng: () => number,
): AbValidationReport {
  const vetoTrials = Math.round(totalTrials * 0.1);
  const trueLiftTrials = Math.max(0, totalTrials - vetoTrials);
  const basePerTier = Math.floor(trueLiftTrials / AB_RELATIVE_LIFTS.length);
  const remainder = trueLiftTrials - basePerTier * AB_RELATIVE_LIFTS.length;

  const powerByLift: AbPowerTierReport[] = AB_RELATIVE_LIFTS.map(
    (relativeLift, idx) => {
      const tierTrials = basePerTier + (idx < remainder ? 1 : 0);
      const treatmentRate = AB_BASELINE_RATE * (1 + relativeLift);

      let detectedPositiveCount = 0;
      let directionalErrorCount = 0;
      let inconclusiveCount = 0;
      const positiveStopDays: number[] = [];
      const anyStopDays: number[] = [];

      for (let t = 0; t < tierTrials; t++) {
        let controlExp = 0;
        let treatExp = 0;
        let controlConv = 0;
        let treatConv = 0;

        for (let day = 1; day < AB_MIN_DURATION_DAYS; day++) {
          controlExp += AB_DAILY_PER_VARIANT_TRAFFIC;
          treatExp += AB_DAILY_PER_VARIANT_TRAFFIC;
          controlConv += sampleBinomial(
            AB_DAILY_PER_VARIANT_TRAFFIC,
            AB_BASELINE_RATE,
            rng,
          );
          treatConv += sampleBinomial(
            AB_DAILY_PER_VARIANT_TRAFFIC,
            treatmentRate,
            rng,
          );
        }

        let stopped = false;
        for (let day = AB_MIN_DURATION_DAYS; day <= AB_MAX_DAYS; day++) {
          controlExp += AB_DAILY_PER_VARIANT_TRAFFIC;
          treatExp += AB_DAILY_PER_VARIANT_TRAFFIC;
          controlConv += sampleBinomial(
            AB_DAILY_PER_VARIANT_TRAFFIC,
            AB_BASELINE_RATE,
            rng,
          );
          treatConv += sampleBinomial(
            AB_DAILY_PER_VARIANT_TRAFFIC,
            treatmentRate,
            rng,
          );

          const stats = evaluateExperimentStatistics({
            controlExposures: controlExp,
            controlConversions: controlConv,
            treatmentExposures: treatExp,
            treatmentConversions: treatConv,
            elapsedDays: day,
            minSamplePerVariant: AB_MIN_SAMPLE_PER_VARIANT,
            minDurationDays: AB_MIN_DURATION_DAYS,
            alpha: ALPHA,
            srmAlpha: SRM_ALPHA,
            tau: TAU,
          });

          if (stats.verdict === "successful") {
            detectedPositiveCount += 1;
            positiveStopDays.push(day);
            anyStopDays.push(day);
            stopped = true;
            break;
          }
          if (stats.verdict === "unsuccessful") {
            directionalErrorCount += 1;
            anyStopDays.push(day);
            stopped = true;
            break;
          }
        }

        if (!stopped) {
          inconclusiveCount += 1;
        }
      }

      const denom = tierTrials > 0 ? tierTrials : 1;
      return {
        relativeLift,
        baselineRate: AB_BASELINE_RATE,
        treatmentRate,
        dailyPerVariantTraffic: AB_DAILY_PER_VARIANT_TRAFFIC,
        trials: tierTrials,
        detectedPositiveCount,
        power: detectedPositiveCount / denom,
        directionalErrorCount,
        directionalErrorRate: directionalErrorCount / denom,
        inconclusiveCount,
        anyStoppingCount: detectedPositiveCount + directionalErrorCount,
        medianStoppingDay: computeMedian(positiveStopDays),
        meanStoppingDay: computeMean(positiveStopDays),
        medianAnyStoppingDay: computeMedian(anyStopDays),
      };
    },
  );

  // Guardrail-veto trials: strong positive lift with breached guardrail.
  const vetoTreatmentRate = AB_BASELINE_RATE * (1 + AB_VETO_LIFT);
  let vetoedUnsuccessfulCount = 0;
  let wouldHaveBeenSuccessfulCount = 0;
  let srmInvalidCount = 0;

  for (let t = 0; t < vetoTrials; t++) {
    const controlConv = sampleBinomial(
      AB_VETO_EXPOSURES_PER_VARIANT,
      AB_BASELINE_RATE,
      rng,
    );
    const treatConv = sampleBinomial(
      AB_VETO_EXPOSURES_PER_VARIANT,
      vetoTreatmentRate,
      rng,
    );

    const statsWithGuardrail = evaluateExperimentStatistics({
      controlExposures: AB_VETO_EXPOSURES_PER_VARIANT,
      controlConversions: controlConv,
      treatmentExposures: AB_VETO_EXPOSURES_PER_VARIANT,
      treatmentConversions: treatConv,
      elapsedDays: AB_MAX_DAYS,
      minSamplePerVariant: AB_MIN_SAMPLE_PER_VARIANT,
      minDurationDays: AB_MIN_DURATION_DAYS,
      alpha: ALPHA,
      srmAlpha: SRM_ALPHA,
      tau: TAU,
      guardrailsBreached: [AB_VETO_GUARDRAIL_NAME],
    });

    if (statsWithGuardrail.verdict === "unsuccessful") {
      vetoedUnsuccessfulCount += 1;
    } else if (statsWithGuardrail.verdict === "srm_invalid") {
      srmInvalidCount += 1;
    }

    if (
      statsWithGuardrail.alwaysValidPValue !== null &&
      statsWithGuardrail.alwaysValidPValue < ALPHA &&
      (statsWithGuardrail.relativeLiftPct ?? 0) > 0
    ) {
      wouldHaveBeenSuccessfulCount += 1;
    }
  }

  return {
    totalTrials: trueLiftTrials + vetoTrials,
    trueLiftTrials,
    peekDayStart: AB_MIN_DURATION_DAYS,
    peekDayEnd: AB_MAX_DAYS,
    minSamplePerVariant: AB_MIN_SAMPLE_PER_VARIANT,
    minDurationDays: AB_MIN_DURATION_DAYS,
    alpha: ALPHA,
    tau: TAU,
    powerByLift,
    guardrailVeto: {
      trials: vetoTrials,
      relativeLift: AB_VETO_LIFT,
      baselineRate: AB_BASELINE_RATE,
      treatmentRate: vetoTreatmentRate,
      exposuresPerVariant: AB_VETO_EXPOSURES_PER_VARIANT,
      guardrailsBreached: [AB_VETO_GUARDRAIL_NAME],
      vetoedUnsuccessfulCount,
      vetoRate: vetoTrials > 0 ? vetoedUnsuccessfulCount / vetoTrials : 0,
      wouldHaveBeenSuccessfulCount,
      srmInvalidCount,
    },
  };
}

function pct(value: number | null): string {
  if (value === null) return "n/a";
  return `${(value * 100).toFixed(2)}%`;
}

/**
 * Run the full deterministic statistical validation suite covering:
 *  a) Reference chi-squared survival table accuracy (df = 1..4)
 *  b) 10,000 A/A null experiments with daily peeking (mSPRT vs. naive Wald + CI audit)
 *  c) 2,000 SRM goodness-of-fit trials (balanced, 52/48, 55/45)
 *  d) 2,000 A/B power, directional error, and guardrail-veto trials
 *  e) Explicit summary assertions and recommendations
 */
export function runStatisticalValidationSuite(
  opts?: StatisticalValidationOptions,
): StatisticalValidationReport {
  const aaTrials = Math.max(0, Math.floor(opts?.aaTrials ?? DEFAULT_AA_TRIALS));
  const srmTrials = Math.max(
    0,
    Math.floor(opts?.srmTrials ?? DEFAULT_SRM_TRIALS),
  );
  const abTrials = Math.max(0, Math.floor(opts?.abTrials ?? DEFAULT_AB_TRIALS));
  const seed = opts?.seed ?? DEFAULT_SEED;

  const rng = createMulberry32(seed);

  const chiSquaredReference = runChiSquaredReferenceCheck();
  const aa = runAaValidation(aaTrials, rng);
  const srm = runSrmValidation(srmTrials, rng);
  const ab = runAbValidation(abTrials, rng);

  const msprtFprControlled = aa.msprt.anytimeFpr <= ALPHA;
  const naiveFprInflated = aa.naiveWald.anytimeFpr > 0.1;
  const srmBalancedControlled = srm.balanced.flagRate <= 0.005;
  const guardrailVetoPerfect = ab.guardrailVeto.vetoRate === 1;
  const chiSqAccurate = chiSquaredReference.allWithinTolerance;
  const ciContradictionDetected =
    aa.ciAudit.ciExcludesZeroWhileMsprtNonSig.trials > 0;

  const notes: string[] = [
    `Chi-squared survival check: ${chiSquaredReference.entryCount} entries across df=1..4, maxAbsError=${chiSquaredReference.maxAbsError.toExponential(3)} (tolerance=${chiSquaredReference.tolerance.toExponential(1)}).`,
    `A/A continuous peeking (${aa.trials} trials, days ${aa.peekDayStart}..${aa.peekDayEnd}): mSPRT anytime FPR=${pct(aa.msprt.anytimeFpr)} (successful=${pct(aa.msprt.successfulRate)}, unsuccessful=${pct(aa.msprt.unsuccessfulRate)}) vs naive Wald anytime FPR=${pct(aa.naiveWald.anytimeFpr)}.`,
    `SRM check (alpha=${srm.alpha}): balanced 50/50 false alarm=${pct(srm.balanced.flagRate)}, mild 52/48 power=${pct(srm.mildImbalance.flagRate)}, strong 55/45 power=${pct(srm.strongImbalance.flagRate)}.`,
    `A/B power (${ab.trueLiftTrials} true-lift trials, baseline=${AB_BASELINE_RATE}): ${ab.powerByLift.map((tier) => `+${Math.round(tier.relativeLift * 100)}% power=${pct(tier.power)} (medianDay=${tier.medianStoppingDay ?? "n/a"}, dirErr=${pct(tier.directionalErrorRate)})`).join("; ")}.`,
    `Guardrail veto: ${ab.guardrailVeto.vetoedUnsuccessfulCount}/${ab.guardrailVeto.trials} (${pct(ab.guardrailVeto.vetoRate)}) returned "unsuccessful" despite breached "${AB_VETO_GUARDRAIL_NAME}" (${ab.guardrailVeto.wouldHaveBeenSuccessfulCount} would have been significant without guardrail).`,
  ];

  if (ciContradictionDetected) {
    notes.push(
      `CI/mSPRT contradiction detected: ${aa.ciAudit.ciExcludesZeroWhileMsprtNonSig.trials}/${aa.trials} trials (${pct(aa.ciAudit.ciExcludesZeroWhileMsprtNonSig.trialRate)}) and ${aa.ciAudit.ciExcludesZeroWhileMsprtNonSig.peekCount} peek steps showed a fixed-horizon 95% Wald CI excluding 0 while alwaysValidPValue >= ${ALPHA}. Recommend replacing or clearly labeling ciLowPct/ciHighPct as fixed-horizon Wald intervals rather than always-valid confidence sequences.`,
    );
  } else {
    notes.push(
      "No fixed-horizon Wald CI vs. mSPRT non-significance contradictions observed in this run.",
    );
  }

  if (aa.ciAudit.msprtSigWhileCiIncludesZero.peekCount > 0) {
    notes.push(
      `Observed ${aa.ciAudit.msprtSigWhileCiIncludesZero.peekCount} peek steps where alwaysValidPValue < ${ALPHA} while the Wald CI still included 0.`,
    );
  }

  if (aa.srmInvalidDuringAa.trials > 0) {
    notes.push(
      `Unexpected SRM invalid triggers during balanced A/A runs: ${aa.srmInvalidDuringAa.trials}/${aa.trials} (${pct(aa.srmInvalidDuringAa.rate)}).`,
    );
  }

  return {
    seed,
    config: {
      aaTrials,
      srmTrials,
      abTrials,
    },
    chiSquaredReference,
    aa,
    srm,
    ab,
    summary: {
      msprtFprControlled,
      naiveFprInflated,
      srmBalancedControlled,
      guardrailVetoPerfect,
      chiSqAccurate,
      ciContradictionDetected,
      notes,
    },
  };
}
