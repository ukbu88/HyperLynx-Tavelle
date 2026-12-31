import {
  canonicalJsonStringify,
  type OcpBusinessContext,
  type OcpDataQuality,
  type OcpEvidenceRecord,
  type OcpIntelligenceContextBundle,
  type OcpInteractionsReport,
  type OcpMonitoringCadence,
  type OcpSignalCategory,
  type OcpSignalDirection,
  type OcpSignalObservationWindow,
  type OcpSignalScopeKind,
  type OcpSignalSeverity,
} from "@hyperlynx/ocp-contracts";
import { sha256Hex } from "../crypto.js";

/**
 * Pure, deterministic Phase 05 signal detection engine.
 * Zero database access, zero LLM calls, pure Web Crypto / standard JS runtime,
 * and strictly industry-independent (no site- or vertical-specific wording).
 */

export interface DetectorThresholds {
  minSampleSize: number;
  effectSizePct: number;
  maxFreshnessMinutes: number;
  errorRatePer100SessionsHigh: number;
  errorRatePer100SessionsCritical: number;
  errorSpikePct: number;
  lcpWarningMs: number;
  lcpCriticalMs: number;
  lcpRegressionMs: number;
  inpWarningMs: number;
  inpCriticalMs: number;
  inpRegressionMs: number;
  clsWarning: number;
  clsCritical: number;
  clsRegression: number;
  funnelDropOffPct: number;
  lowOverallConversionPct: number;
  minFormStarts: number;
  formAbandonRatePct: number;
  formValidationErrorRatePct: number;
  minCtaImpressions: number;
  lowCtaCtrPct: number;
  minOpportunityPageviews: number;
  opportunityMinScrollPct: number;
  leadQualifiedLowPct: number;
  leadResponseSlowMinutes: number;
  minDeploymentSamples: number;
  experimentMinLiftPts: number;
}

export const DEFAULT_DETECTOR_THRESHOLDS: DetectorThresholds = {
  minSampleSize: 30,
  effectSizePct: 20,
  maxFreshnessMinutes: 1440,
  errorRatePer100SessionsHigh: 5,
  errorRatePer100SessionsCritical: 15,
  errorSpikePct: 50,
  lcpWarningMs: 2500,
  lcpCriticalMs: 4000,
  lcpRegressionMs: 400,
  inpWarningMs: 200,
  inpCriticalMs: 500,
  inpRegressionMs: 50,
  clsWarning: 0.1,
  clsCritical: 0.25,
  clsRegression: 0.05,
  funnelDropOffPct: 60,
  lowOverallConversionPct: 2,
  minFormStarts: 10,
  formAbandonRatePct: 50,
  formValidationErrorRatePct: 25,
  minCtaImpressions: 50,
  lowCtaCtrPct: 1,
  minOpportunityPageviews: 30,
  opportunityMinScrollPct: 50,
  leadQualifiedLowPct: 25,
  leadResponseSlowMinutes: 240,
  minDeploymentSamples: 20,
  experimentMinLiftPts: 2,
};

export interface DetectedSignalCandidate {
  orgId: string;
  scopeKind: OcpSignalScopeKind;
  scopeTargetId: string;
  businessId: string | null;
  environmentId: string | null;
  clusterId: string | null;
  signalCode: string;
  fingerprint: string;
  evidenceHash: string;
  category: OcpSignalCategory;
  direction: OcpSignalDirection;
  severity: OcpSignalSeverity;
  commercialRelevance: number;
  confidence: number;
  urgency: number;
  estimatedImpact: number;
  humanEffortRequired: number;
  title: string;
  summary: string;
  observationWindow: OcpSignalObservationWindow;
  evidence: OcpEvidenceRecord[];
  dataQuality: OcpDataQuality;
  investigationEligible: boolean;
  recommendedExternalResearch?: boolean;
  suggestedQuestions?: string[];
}

export interface DetectSignalsForBundleInput {
  orgId: string;
  businessId: string;
  businessName: string;
  environmentId?: string | null;
  cadence: OcpMonitoringCadence;
  bundle: OcpIntelligenceContextBundle;
  now: Date;
  thresholds?: Partial<DetectorThresholds>;
  lastEventAt?: Date | null;
  businessContext?: OcpBusinessContext | null;
  interactions?: OcpInteractionsReport | null;
  /** Optional timestamp of the last emitted blueprint coverage gap finding for cooldown gating. */
  lastBlueprintGapEmittedAt?: Date | null;
  /** Cooldown window in days for `instrumentation_blueprint_coverage_gap` (default: 14). */
  blueprintGapCooldownDays?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function pct(num: number, den: number): number | null {
  if (!Number.isFinite(den) || den <= 0) return null;
  return round1((num / den) * 100);
}

function pctDelta(curr: number, prev: number): number | null {
  if (!Number.isFinite(prev) || prev <= 0) return null;
  return round1(((curr - prev) / prev) * 100);
}

function clip(value: string, maxLen: number): string {
  return value.length <= maxLen ? value : value.slice(0, Math.max(0, maxLen - 1)) + "…";
}

function sampleConfidence(sampleSize: number, minSampleSize: number): number {
  if (sampleSize <= 0) return 0.2;
  const ratio = sampleSize / Math.max(1, minSampleSize);
  return round3(clamp(0.45 + Math.min(ratio, 4) * 0.12, 0.35, 0.95));
}

export async function buildSignalFingerprint(
  scopeTargetId: string,
  signalCode: string,
  targetKey: string,
): Promise<string> {
  const raw = `${scopeTargetId}|${signalCode}|${targetKey}`;
  if (raw.length <= 200) return raw;
  const digest = (await sha256Hex(targetKey)).slice(0, 32);
  return `${scopeTargetId}|${signalCode}|${digest}`.slice(0, 200);
}

export async function computeEvidenceHash(
  direction: OcpSignalDirection,
  severity: OcpSignalSeverity,
  evidence: readonly OcpEvidenceRecord[],
): Promise<string> {
  const canonicalPayload = {
    direction,
    severity,
    evidence: evidence.map((e) => ({
      metricKey: e.metricKey,
      value: e.value,
      baselineValue: e.baselineValue,
      delta: e.delta,
      deltaPct: e.deltaPct,
      unit: e.unit,
      numerator: e.numerator,
      denominator: e.denominator,
      sampleSize: e.sampleSize,
      baselineSampleSize: e.baselineSampleSize,
      aggregationKind: e.aggregationKind,
      authority: e.authority,
    })),
  };
  return sha256Hex(canonicalJsonStringify(canonicalPayload));
}

function resolveFreshnessAgeMinutes(input: DetectSignalsForBundleInput): number | null {
  if (input.lastEventAt) {
    return Math.max(0, round1((input.now.getTime() - input.lastEventAt.getTime()) / 60_000));
  }
  const dqFresh = input.bundle.dataQuality.freshnessAgeMinutes;
  return typeof dqFresh === "number" && Number.isFinite(dqFresh) ? Math.max(0, dqFresh) : null;
}

function hasPrimaryObjectiveMention(
  ctx: OcpBusinessContext | null | undefined,
  keywords: readonly string[],
): boolean {
  if (!ctx) return false;
  const text = [
    ...ctx.commercialObjectives.map((o) => `${o.title} ${o.targetMetric ?? ""}`),
    ...ctx.primaryConversions,
  ]
    .join(" ")
    .toLowerCase();
  return keywords.some((kw) => text.includes(kw));
}

const CADENCE_DETECTORS: Record<OcpMonitoringCadence, ReadonlySet<OcpSignalCategory>> = {
  realtime_reliability: new Set<OcpSignalCategory>(["reliability", "instrumentation_gap"]),
  periodic_operational: new Set<OcpSignalCategory>([
    "reliability",
    "form_friction",
    "interaction_anomaly",
    "instrumentation_gap",
  ]),
  statistical_performance: new Set<OcpSignalCategory>([
    "reliability",
    "technical_performance",
    "funnel_deterioration",
    "form_friction",
    "interaction_anomaly",
    "traffic_acquisition",
    "content_opportunity",
    "lead_quality",
    "commercial_outcome",
    "deployment_regression",
    "experiment_performance",
    "instrumentation_gap",
  ]),
  commercial_outcome: new Set<OcpSignalCategory>(["lead_quality", "commercial_outcome"]),
  portfolio_trend: new Set<OcpSignalCategory>(),
};

interface CandidateDraft {
  signalCode: string;
  targetKey: string;
  category: OcpSignalCategory;
  direction: OcpSignalDirection;
  severity: OcpSignalSeverity;
  commercialRelevance: number;
  confidence: number;
  urgency: number;
  estimatedImpact: number;
  humanEffortRequired: number;
  title: string;
  summary: string;
  evidence: OcpEvidenceRecord[];
  dataQuality?: OcpDataQuality;
  investigationEligible: boolean;
  recommendedExternalResearch?: boolean;
  suggestedQuestions?: string[];
}

export async function detectSignalsForBundle(
  input: DetectSignalsForBundleInput,
): Promise<DetectedSignalCandidate[]> {
  const active = CADENCE_DETECTORS[input.cadence];
  if (!active || active.size === 0) return [];

  const t: DetectorThresholds = { ...DEFAULT_DETECTOR_THRESHOLDS, ...(input.thresholds ?? {}) };
  const bundle = input.bundle;
  const period = bundle.period;
  const prev = bundle.previousPeriod;
  const dq = bundle.dataQuality;
  const ctx = input.businessContext ?? bundle.businessContext ?? null;
  const scopeKind: OcpSignalScopeKind = "business";
  const scopeTargetId = input.businessId;
  const envId = input.environmentId ?? bundle.environmentId ?? null;
  const bizLabel = input.businessName.trim() || input.businessId;
  const missingCaps = new Set(dq.missingCapabilities);

  const window: OcpSignalObservationWindow = {
    from: period.from,
    to: period.to,
    windowDays: period.windowDays,
    baselineFrom: prev?.from ?? null,
    baselineTo: prev?.to ?? null,
    cadence: input.cadence,
  };

  const drafts: CandidateDraft[] = [];
  const freshnessAgeMinutes = resolveFreshnessAgeMinutes(input);
  const eventsMissing = missingCaps.has("observability.events");
  const trafficMissing = missingCaps.has("observability.traffic");
  const engagementMissing = missingCaps.has("observability.engagement");
  const hasObjectiveBoost = hasPrimaryObjectiveMention(ctx, ["conversion", "lead", "enquir", "revenue", "sale", "booking"]);

  const makeEv = (
    suffix: string,
    partial: Omit<OcpEvidenceRecord, "id" | "windowStart" | "windowEnd">,
  ): OcpEvidenceRecord => ({
    id: clip(`ev_${input.businessId}_${suffix}`, 160),
    windowStart: period.from,
    windowEnd: period.to,
    ...partial,
  });

  /* ——— 1. reliability ——— */
  if (active.has("reliability")) {
    const minRelSessions = Math.min(10, t.minSampleSize);
    if (!trafficMissing && period.sessions >= minRelSessions && period.clientErrors >= 3) {
      const currRate = round1((period.clientErrors / period.sessions) * 100);
      const prevRate =
        prev && prev.sessions >= minRelSessions
          ? round1((prev.clientErrors / prev.sessions) * 100)
          : null;
      const rateDelta = prevRate !== null ? round1(currRate - prevRate) : null;
      const rateDeltaPct =
        prevRate !== null && prevRate > 0 ? pctDelta(currRate, prevRate) : null;

      const isSpike = rateDeltaPct !== null && rateDeltaPct >= t.errorSpikePct;
      const isHighAbs = currRate >= t.errorRatePer100SessionsHigh;

      if (isSpike || isHighAbs) {
        const severity: OcpSignalSeverity =
          currRate >= t.errorRatePer100SessionsCritical ? "critical" : "high";
        drafts.push({
          signalCode: isSpike ? "reliability_error_spike" : "reliability_elevated_errors",
          targetKey: envId ?? "all",
          category: "reliability",
          direction: "negative",
          severity,
          commercialRelevance: clamp(severity === "critical" ? 90 : 75, 0, 100),
          confidence: sampleConfidence(period.sessions, t.minSampleSize),
          urgency: severity === "critical" ? 95 : 80,
          estimatedImpact: severity === "critical" ? 85 : 68,
          humanEffortRequired: 45,
          title: isSpike
            ? `${bizLabel}: Client error rate spiked ${rateDeltaPct}%`
            : `${bizLabel}: Elevated client error rate (${currRate}/100 sessions)`,
          summary: `${period.clientErrors} client errors were observed across ${period.sessions} sessions (${currRate} per 100 sessions)${prevRate !== null ? `, compared to ${prevRate} per 100 sessions in the prior period` : ""}.`,
          evidence: [
            makeEv("err_rate", {
              kind: prevRate !== null ? "statistical_relationship" : "verified_observation",
              metricKey: "client_error_rate_per_100_sessions",
              label: "Client error rate per 100 sessions",
              value: currRate,
              baselineValue: prevRate,
              delta: rateDelta,
              deltaPct: rateDeltaPct,
              unit: "ratio",
              numerator: period.clientErrors,
              denominator: period.sessions,
              sampleSize: period.sessions,
              baselineSampleSize: prev?.sessions ?? null,
              aggregationKind: "rate",
              authority: "browser_observed",
            }),
          ],
          investigationEligible: true,
          suggestedQuestions: [
            "Which routes or recent deployments account for the majority of client errors?",
            "Are the errors correlated with form failures or drop-offs in key user flows?",
          ],
        });
      }
    }

    if (freshnessAgeMinutes !== null && freshnessAgeMinutes > t.maxFreshnessMinutes) {
      const severity: OcpSignalSeverity =
        freshnessAgeMinutes > t.maxFreshnessMinutes * 3 ? "critical" : "high";
      drafts.push({
        signalCode: "reliability_telemetry_stale",
        targetKey: envId ?? "all",
        category: "reliability",
        direction: "negative",
        severity,
        commercialRelevance: 70,
        confidence: 0.9,
        urgency: severity === "critical" ? 90 : 72,
        estimatedImpact: 70,
        humanEffortRequired: 35,
        title: `${bizLabel}: Telemetry stream stale (${Math.round(freshnessAgeMinutes / 60)}h since last event)`,
        summary: `No incoming telemetry events have been recorded for ${Math.round(freshnessAgeMinutes)} minutes, exceeding the freshness threshold of ${t.maxFreshnessMinutes} minutes.`,
        evidence: [
          makeEv("freshness_age", {
            kind: "verified_observation",
            metricKey: "telemetry_freshness_age_minutes",
            label: "Minutes since last observed event",
            value: freshnessAgeMinutes,
            baselineValue: t.maxFreshnessMinutes,
            delta: round1(freshnessAgeMinutes - t.maxFreshnessMinutes),
            deltaPct: pctDelta(freshnessAgeMinutes, t.maxFreshnessMinutes),
            unit: "mins",
            numerator: null,
            denominator: null,
            sampleSize: 1,
            baselineSampleSize: null,
            aggregationKind: "exact_count",
            authority: "server_observed",
          }),
        ],
        investigationEligible: true,
        suggestedQuestions: [
          "Has the ingestion script, tag configuration, or origin availability changed recently?",
          "Is the environment experiencing zero genuine traffic or a broken telemetry pipeline?",
        ],
      });
    }
  }

  /* ——— 2. technical_performance (explicitly weighted_daily_mean, NEVER measured_percentile) ——— */
  if (active.has("technical_performance") && !trafficMissing) {
    const cwvKind = period.cwvAggregation ?? "unavailable";
    const minCwvSamples = Math.min(10, t.minSampleSize);
    if (cwvKind !== "unavailable" && dq.sampleSize >= minCwvSamples) {
      const isWeightedMean = cwvKind === "weighted_daily_mean";
      const note = isWeightedMean
        ? "Weighted daily mean derived from daily rollups, not a measured p75 percentile."
        : "Measured percentile from raw performance samples.";

      const cwvChecks: Array<{
        code: string;
        metricKey: string;
        label: string;
        curr: number | null | undefined;
        baseline: number | null | undefined;
        warn: number;
        crit: number;
        reg: number;
        unit: string;
      }> = [
        {
          code: "cwv_lcp_regression",
          metricKey: isWeightedMean ? "lcp_weighted_daily_mean_ms" : "lcp_p75_ms",
          label: isWeightedMean ? "LCP (weighted daily mean)" : "LCP (p75)",
          curr: isWeightedMean ? period.lcpAvgMs : period.lcpP75Ms,
          baseline: isWeightedMean ? prev?.lcpAvgMs : prev?.lcpP75Ms,
          warn: t.lcpWarningMs,
          crit: t.lcpCriticalMs,
          reg: t.lcpRegressionMs,
          unit: "ms",
        },
        {
          code: "cwv_inp_regression",
          metricKey: isWeightedMean ? "inp_weighted_daily_mean_ms" : "inp_p75_ms",
          label: isWeightedMean ? "INP (weighted daily mean)" : "INP (p75)",
          curr: isWeightedMean ? period.inpAvgMs : period.inpP75Ms,
          baseline: isWeightedMean ? prev?.inpAvgMs : prev?.inpP75Ms,
          warn: t.inpWarningMs,
          crit: t.inpCriticalMs,
          reg: t.inpRegressionMs,
          unit: "ms",
        },
        {
          code: "cwv_cls_regression",
          metricKey: isWeightedMean ? "cls_weighted_daily_mean" : "cls_p75",
          label: isWeightedMean ? "CLS (weighted daily mean)" : "CLS (p75)",
          curr: isWeightedMean ? period.clsAvg : period.clsP75,
          baseline: isWeightedMean ? prev?.clsAvg : prev?.clsP75,
          warn: t.clsWarning,
          crit: t.clsCritical,
          reg: t.clsRegression,
          unit: "score",
        },
      ];

      for (const check of cwvChecks) {
        if (check.curr === null || check.curr === undefined) continue;
        const delta =
          check.baseline !== null && check.baseline !== undefined
            ? round3(check.curr - check.baseline)
            : null;
        const deltaPct =
          check.baseline !== null && check.baseline !== undefined && check.baseline > 0
            ? pctDelta(check.curr, check.baseline)
            : null;
        const regressed = delta !== null && delta >= check.reg;
        const exceedsWarn = check.curr >= check.warn;
        if (!regressed && !exceedsWarn) continue;

        const severity: OcpSignalSeverity =
          check.curr >= check.crit ? "high" : regressed ? "medium" : "low";
        drafts.push({
          signalCode: check.code,
          targetKey: envId ?? "all",
          category: "technical_performance",
          direction: "negative",
          severity,
          commercialRelevance: clamp(severity === "high" ? 68 : 52, 0, 100),
          confidence: round3(
            clamp(
              sampleConfidence(dq.sampleSize, t.minSampleSize) - (isWeightedMean ? 0.1 : 0),
              0.3,
              0.9,
            ),
          ),
          urgency: severity === "high" ? 65 : 45,
          estimatedImpact: severity === "high" ? 65 : 48,
          humanEffortRequired: 55,
          title: `${bizLabel}: ${check.label} at ${check.curr}${check.unit === "ms" ? "ms" : ""}`,
          summary: `${check.label} reached ${check.curr}${check.unit === "ms" ? " ms" : ""}${delta !== null ? ` (${delta >= 0 ? "+" : ""}${delta} vs prior period)` : ""}. ${note}`,
          evidence: [
            makeEv(check.code, {
              kind: delta !== null ? "statistical_relationship" : "verified_observation",
              metricKey: check.metricKey,
              label: check.label,
              value: check.curr,
              baselineValue: check.baseline ?? null,
              delta,
              deltaPct,
              unit: check.unit,
              numerator: null,
              denominator: null,
              sampleSize: dq.sampleSize,
              baselineSampleSize: prev?.sessions ?? null,
              aggregationKind: isWeightedMean ? "weighted_daily_mean" : "measured_percentile",
              authority: "browser_observed",
              notes: note,
            }),
          ],
          investigationEligible: severity !== "low",
          recommendedExternalResearch: severity === "high",
          suggestedQuestions: [
            "Which high-traffic pages or recent releases contributed most to the latency/stability shift?",
            "Does this degradation correlate with lower scroll depth or conversion rate?",
          ],
        });
      }
    }
  }

  /* ——— 3. funnel_deterioration ——— */
  if (active.has("funnel_deterioration") && !eventsMissing) {
    for (const funnel of bundle.funnels) {
      if (
        funnel.dataQuality.status === "not_instrumented" ||
        funnel.dataQuality.status === "no_activity" ||
        funnel.steps.length === 0
      ) {
        continue;
      }
      const firstStep = funnel.steps[0]!;
      if (firstStep.sessions < t.minSampleSize) continue;

      let worstStepIdx = -1;
      let worstDrop = -1;
      for (let i = 1; i < funnel.steps.length; i++) {
        const prevStep = funnel.steps[i - 1]!;
        const step = funnel.steps[i]!;
        if (prevStep.sessions < t.minSampleSize) continue;
        if (step.dropOffRatePct !== null && step.dropOffRatePct >= t.funnelDropOffPct && step.dropOffRatePct > worstDrop) {
          worstDrop = step.dropOffRatePct;
          worstStepIdx = i;
        }
      }

      if (worstStepIdx > 0) {
        const prevStep = funnel.steps[worstStepIdx - 1]!;
        const step = funnel.steps[worstStepIdx]!;
        const severity: OcpSignalSeverity = worstDrop >= 80 ? "high" : "medium";
        drafts.push({
          signalCode: "funnel_step_dropoff",
          targetKey: `${funnel.id}:${step.id}`,
          category: "funnel_deterioration",
          direction: "negative",
          severity,
          commercialRelevance: clamp((funnel.primary ? 85 : 62) + (hasObjectiveBoost ? 8 : 0), 0, 100),
          confidence: sampleConfidence(prevStep.sessions, t.minSampleSize),
          urgency: funnel.primary ? 78 : 55,
          estimatedImpact: funnel.primary ? 80 : 58,
          humanEffortRequired: 50,
          title: clip(`${bizLabel}: ${worstDrop}% drop-off at "${step.label}" in ${funnel.name}`, 240),
          summary: `In funnel "${funnel.name}", ${step.dropOffFromPrev} of ${prevStep.sessions} sessions (${worstDrop}%) exited between "${prevStep.label}" and "${step.label}".`,
          evidence: [
            makeEv(`funnel_${funnel.id}_${step.id}`, {
              kind: "verified_observation",
              metricKey: "funnel_step_dropoff_pct",
              label: `Drop-off rate to ${step.label}`,
              value: worstDrop,
              baselineValue: t.funnelDropOffPct,
              delta: round1(worstDrop - t.funnelDropOffPct),
              deltaPct: pctDelta(worstDrop, t.funnelDropOffPct),
              unit: "pct",
              numerator: step.dropOffFromPrev,
              denominator: prevStep.sessions,
              sampleSize: prevStep.sessions,
              baselineSampleSize: null,
              aggregationKind: "rate",
              authority: step.authority ?? "browser_observed",
            }),
          ],
          dataQuality: funnel.dataQuality,
          investigationEligible: true,
          suggestedQuestions: [
            `What UX, copy, or performance barriers exist between "${prevStep.label}" and "${step.label}"?`,
            "Is the drop-off concentrated on mobile devices or specific entry channels?",
          ],
        });
      } else if (funnel.overallConversionRatePct <= t.lowOverallConversionPct) {
        const lastStep = funnel.steps[funnel.steps.length - 1]!;
        drafts.push({
          signalCode: "funnel_low_conversion",
          targetKey: funnel.id,
          category: "funnel_deterioration",
          direction: "negative",
          severity: funnel.primary ? "high" : "medium",
          commercialRelevance: clamp((funnel.primary ? 84 : 60) + (hasObjectiveBoost ? 8 : 0), 0, 100),
          confidence: sampleConfidence(firstStep.sessions, t.minSampleSize),
          urgency: funnel.primary ? 72 : 50,
          estimatedImpact: funnel.primary ? 76 : 52,
          humanEffortRequired: 55,
          title: clip(`${bizLabel}: Low conversion rate (${funnel.overallConversionRatePct}%) in ${funnel.name}`, 240),
          summary: `Only ${lastStep.sessions} of ${firstStep.sessions} sessions (${funnel.overallConversionRatePct}%) completed "${funnel.name}" during the ${period.windowDays}-day window.`,
          evidence: [
            makeEv(`funnel_conv_${funnel.id}`, {
              kind: "verified_observation",
              metricKey: "funnel_overall_conversion_rate_pct",
              label: `Overall conversion rate (${funnel.name})`,
              value: funnel.overallConversionRatePct,
              baselineValue: t.lowOverallConversionPct,
              delta: round1(funnel.overallConversionRatePct - t.lowOverallConversionPct),
              deltaPct: null,
              unit: "pct",
              numerator: lastStep.sessions,
              denominator: firstStep.sessions,
              sampleSize: firstStep.sessions,
              baselineSampleSize: null,
              aggregationKind: "rate",
              authority: lastStep.authority ?? "browser_observed",
            }),
          ],
          dataQuality: funnel.dataQuality,
          investigationEligible: true,
          suggestedQuestions: [
            "Which acquisition channels or landing pages drive non-converting funnel entries?",
          ],
        });
      }
    }
  }

  /* ——— 4. form_friction (field IDs only — never field values) ——— */
  if (active.has("form_friction") && !eventsMissing) {
    for (const form of bundle.formFriction) {
      if (form.starts < t.minFormStarts) continue;
      const abandonPct = form.abandonRatePct ?? pct(form.abandons, form.starts);
      const valErrPct = pct(form.validationErrors, form.starts);
      const highAbandon = abandonPct !== null && abandonPct >= t.formAbandonRatePct;
      const highValErr = valErrPct !== null && valErrPct >= t.formValidationErrorRatePct;
      if (!highAbandon && !highValErr) continue;

      const dropFields = form.topDropOffFields.slice(0, 3).map((f) => f.field);
      const errFields = form.topErrorFields.slice(0, 3).map((f) => f.field);
      const primaryMetricValue = highAbandon ? abandonPct! : valErrPct!;
      const severity: OcpSignalSeverity =
        (abandonPct ?? 0) >= 75 || (valErrPct ?? 0) >= 50 ? "high" : "medium";

      const evidence: OcpEvidenceRecord[] = [];
      if (highAbandon && abandonPct !== null) {
        evidence.push(
          makeEv(`form_abandon_${form.formId}`, {
            kind: "verified_observation",
            metricKey: "form_abandon_rate_pct",
            label: `Form abandon rate (${form.formId})`,
            value: abandonPct,
            baselineValue: t.formAbandonRatePct,
            delta: round1(abandonPct - t.formAbandonRatePct),
            deltaPct: pctDelta(abandonPct, t.formAbandonRatePct),
            unit: "pct",
            numerator: form.abandons,
            denominator: form.starts,
            sampleSize: form.starts,
            baselineSampleSize: null,
            aggregationKind: "rate",
            authority: "browser_observed",
            ...(dropFields.length > 0 ? { notes: `Top drop-off field IDs: ${dropFields.join(", ")}.` } : {}),
          }),
        );
      }
      if (highValErr && valErrPct !== null) {
        evidence.push(
          makeEv(`form_valerr_${form.formId}`, {
            kind: "verified_observation",
            metricKey: "form_validation_error_rate_pct",
            label: `Form validation error rate (${form.formId})`,
            value: valErrPct,
            baselineValue: t.formValidationErrorRatePct,
            delta: round1(valErrPct - t.formValidationErrorRatePct),
            deltaPct: pctDelta(valErrPct, t.formValidationErrorRatePct),
            unit: "pct",
            numerator: form.validationErrors,
            denominator: form.starts,
            sampleSize: form.starts,
            baselineSampleSize: null,
            aggregationKind: "rate",
            authority: "browser_observed",
            ...(errFields.length > 0 ? { notes: `Top validation-error field IDs: ${errFields.join(", ")}.` } : {}),
          }),
        );
      }

      const fieldNote = [
        dropFields.length > 0 ? `drop-off fields: ${dropFields.join(", ")}` : "",
        errFields.length > 0 ? `validation-error fields: ${errFields.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("; ");

      drafts.push({
        signalCode: highAbandon ? "form_high_abandonment" : "form_high_validation_errors",
        targetKey: `${form.formId}:${form.path ?? "any"}`,
        category: "form_friction",
        direction: "negative",
        severity,
        commercialRelevance: clamp(78 + (hasObjectiveBoost ? 8 : 0), 0, 100),
        confidence: sampleConfidence(form.starts, Math.max(t.minFormStarts, 20)),
        urgency: severity === "high" ? 75 : 58,
        estimatedImpact: severity === "high" ? 74 : 56,
        humanEffortRequired: 35,
        title: clip(
          `${bizLabel}: Form "${form.formId}" ${highAbandon ? `${primaryMetricValue}% abandon rate` : `${primaryMetricValue}% validation error rate`}`,
          240,
        ),
        summary: `Across ${form.starts} starts on form "${form.formId}"${form.path ? ` (${form.path})` : ""}, ${form.abandons} were abandoned and ${form.validationErrors} validation errors occurred${fieldNote ? ` (${fieldNote})` : ""}.`,
        evidence,
        investigationEligible: true,
        suggestedQuestions: [
          "Are the flagged field IDs overly strict, ambiguous, or difficult to complete on mobile?",
        ],
      });
    }
  }

  /* ——— 5. interaction_anomaly ——— */
  if (active.has("interaction_anomaly") && !eventsMissing) {
    if (input.interactions?.ctas && input.interactions.ctas.length > 0) {
      const weakCtas = input.interactions.ctas
        .filter((c) => c.impressions >= t.minCtaImpressions && (c.ctrPct ?? 0) <= t.lowCtaCtrPct)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 3);

      for (const cta of weakCtas) {
        const ctr = cta.ctrPct ?? 0;
        drafts.push({
          signalCode: "interaction_low_cta_ctr",
          targetKey: `${cta.targetId}:${cta.path ?? "any"}`,
          category: "interaction_anomaly",
          direction: "negative",
          severity: cta.clicks === 0 ? "medium" : "low",
          commercialRelevance: 58,
          confidence: sampleConfidence(cta.impressions, t.minCtaImpressions),
          urgency: 42,
          estimatedImpact: 50,
          humanEffortRequired: 30,
          title: clip(`${bizLabel}: Low CTA CTR (${ctr}%) on "${cta.label ?? cta.targetId}"`, 240),
          summary: `CTA "${cta.label ?? cta.targetId}" received ${cta.impressions} impressions and ${cta.clicks} clicks (${ctr}% CTR)${cta.path ? ` on ${cta.path}` : ""}.`,
          evidence: [
            makeEv(`cta_${cta.targetId}`, {
              kind: "verified_observation",
              metricKey: "cta_ctr_pct",
              label: `CTR for ${cta.targetId}`,
              value: ctr,
              baselineValue: t.lowCtaCtrPct,
              delta: round1(ctr - t.lowCtaCtrPct),
              deltaPct: null,
              unit: "pct",
              numerator: cta.clicks,
              denominator: cta.impressions,
              sampleSize: cta.impressions,
              baselineSampleSize: null,
              aggregationKind: "rate",
              authority: "browser_observed",
            }),
          ],
          investigationEligible: true,
          suggestedQuestions: [
            "Is the CTA label, placement, or visual contrast aligned with visitor intent on this page?",
          ],
        });
      }
    } else if (!engagementMissing) {
      const weakSections = bundle.topSections
        .filter((s) => {
          if (s.views < t.minCtaImpressions) return false;
          const ctr = (s.ctaClicks / s.views) * 100;
          return ctr <= t.lowCtaCtrPct;
        })
        .sort((a, b) => b.views - a.views)
        .slice(0, 3);

      for (const sec of weakSections) {
        const ctr = round1((sec.ctaClicks / sec.views) * 100);
        drafts.push({
          signalCode: "interaction_low_section_cta_ctr",
          targetKey: `${sec.path}:${sec.sectionId}`,
          category: "interaction_anomaly",
          direction: "negative",
          severity: sec.ctaClicks === 0 ? "medium" : "low",
          commercialRelevance: 52,
          confidence: sampleConfidence(sec.views, t.minCtaImpressions),
          urgency: 38,
          estimatedImpact: 46,
          humanEffortRequired: 30,
          title: clip(`${bizLabel}: Low click-through (${ctr}%) in section "${sec.sectionId}" on ${sec.path}`, 240),
          summary: `Section "${sec.sectionId}" on ${sec.path} had ${sec.views} views and ${sec.ctaClicks} CTA clicks (${ctr}%).`,
          evidence: [
            makeEv(`sec_cta_${sec.sectionId}`, {
              kind: "verified_observation",
              metricKey: "section_cta_ctr_pct",
              label: `Section CTA CTR (${sec.sectionId})`,
              value: ctr,
              baselineValue: t.lowCtaCtrPct,
              delta: round1(ctr - t.lowCtaCtrPct),
              deltaPct: null,
              unit: "pct",
              numerator: sec.ctaClicks,
              denominator: sec.views,
              sampleSize: sec.views,
              baselineSampleSize: null,
              aggregationKind: "rate",
              authority: "browser_observed",
            }),
          ],
          investigationEligible: false,
        });
      }
    }
  }

  /* ——— 6. traffic_acquisition (negative AND positive, strictly sample-gated) ——— */
  if (active.has("traffic_acquisition") && !trafficMissing && prev) {
    const bothTooLow =
      period.sessions < t.minSampleSize && prev.sessions < t.minSampleSize;
    if (!bothTooLow) {
      const sessionsPct = bundle.deltas.sessionsPct ?? pctDelta(period.sessions, prev.sessions);
      const pageviewsPct = bundle.deltas.pageviewsPct ?? pctDelta(period.pageviews, prev.pageviews);
      let emittedTraffic = false;

      if (sessionsPct !== null) {
        if (sessionsPct <= -t.effectSizePct && prev.sessions >= t.minSampleSize) {
          const severity: OcpSignalSeverity = sessionsPct <= -40 ? "high" : "medium";
          drafts.push({
            signalCode: "traffic_sessions_drop",
            targetKey: envId ?? "all",
            category: "traffic_acquisition",
            direction: "negative",
            severity,
            commercialRelevance: clamp(72 + (hasObjectiveBoost ? 8 : 0), 0, 100),
            confidence: sampleConfidence(Math.min(period.sessions, prev.sessions), t.minSampleSize),
            urgency: severity === "high" ? 72 : 52,
            estimatedImpact: severity === "high" ? 75 : 55,
            humanEffortRequired: 45,
            title: `${bizLabel}: Sessions declined ${Math.abs(sessionsPct)}% period-over-period`,
            summary: `Sessions moved from ${prev.sessions} to ${period.sessions} (${sessionsPct}%) across the ${period.windowDays}-day comparison window.`,
            evidence: [
              makeEv("sessions_drop", {
                kind: "statistical_relationship",
                metricKey: "sessions",
                label: "Total sessions",
                value: period.sessions,
                baselineValue: prev.sessions,
                delta: period.sessions - prev.sessions,
                deltaPct: sessionsPct,
                unit: "count",
                numerator: null,
                denominator: null,
                sampleSize: period.sessions,
                baselineSampleSize: prev.sessions,
                aggregationKind: "exact_count",
                authority: "browser_observed",
              }),
            ],
            investigationEligible: true,
            recommendedExternalResearch: severity === "high",
            suggestedQuestions: [
              "Was the decline concentrated in specific acquisition channels, campaigns, or landing pages?",
              "Could seasonality, indexing changes, or a tracking outage explain the drop?",
            ],
          });
          emittedTraffic = true;
        } else if (sessionsPct >= t.effectSizePct && period.sessions >= t.minSampleSize) {
          drafts.push({
            signalCode: "traffic_sessions_surge",
            targetKey: envId ?? "all",
            category: "traffic_acquisition",
            direction: "positive",
            severity: sessionsPct >= 50 ? "medium" : "info",
            commercialRelevance: 64,
            confidence: sampleConfidence(period.sessions, t.minSampleSize),
            urgency: 35,
            estimatedImpact: 62,
            humanEffortRequired: 25,
            title: `${bizLabel}: Sessions increased ${sessionsPct}% period-over-period`,
            summary: `Sessions grew from ${prev.sessions} to ${period.sessions} (+${sessionsPct}%) across the ${period.windowDays}-day comparison window.`,
            evidence: [
              makeEv("sessions_surge", {
                kind: "statistical_relationship",
                metricKey: "sessions",
                label: "Total sessions",
                value: period.sessions,
                baselineValue: prev.sessions,
                delta: period.sessions - prev.sessions,
                deltaPct: sessionsPct,
                unit: "count",
                numerator: null,
                denominator: null,
                sampleSize: period.sessions,
                baselineSampleSize: prev.sessions,
                aggregationKind: "exact_count",
                authority: "browser_observed",
              }),
            ],
            investigationEligible: sessionsPct >= 50,
            suggestedQuestions: [
              "Which pages or channels drove the surge, and did conversion rates hold steady?",
            ],
          });
          emittedTraffic = true;
        }
      }

      if (!emittedTraffic && pageviewsPct !== null) {
        if (pageviewsPct <= -t.effectSizePct && prev.pageviews >= t.minSampleSize) {
          drafts.push({
            signalCode: "traffic_pageviews_drop",
            targetKey: envId ?? "all",
            category: "traffic_acquisition",
            direction: "negative",
            severity: pageviewsPct <= -40 ? "high" : "medium",
            commercialRelevance: 62,
            confidence: sampleConfidence(Math.min(period.pageviews, prev.pageviews), t.minSampleSize),
            urgency: 55,
            estimatedImpact: 56,
            humanEffortRequired: 40,
            title: `${bizLabel}: Pageviews declined ${Math.abs(pageviewsPct)}% period-over-period`,
            summary: `Pageviews decreased from ${prev.pageviews} to ${period.pageviews} (${pageviewsPct}%).`,
            evidence: [
              makeEv("pageviews_drop", {
                kind: "statistical_relationship",
                metricKey: "pageviews",
                label: "Total pageviews",
                value: period.pageviews,
                baselineValue: prev.pageviews,
                delta: period.pageviews - prev.pageviews,
                deltaPct: pageviewsPct,
                unit: "count",
                numerator: null,
                denominator: null,
                sampleSize: period.pageviews,
                baselineSampleSize: prev.pageviews,
                aggregationKind: "exact_count",
                authority: "browser_observed",
              }),
            ],
            investigationEligible: true,
          });
        } else if (pageviewsPct >= t.effectSizePct && period.pageviews >= t.minSampleSize) {
          drafts.push({
            signalCode: "traffic_pageviews_surge",
            targetKey: envId ?? "all",
            category: "traffic_acquisition",
            direction: "positive",
            severity: "info",
            commercialRelevance: 55,
            confidence: sampleConfidence(period.pageviews, t.minSampleSize),
            urgency: 25,
            estimatedImpact: 50,
            humanEffortRequired: 20,
            title: `${bizLabel}: Pageviews increased ${pageviewsPct}% period-over-period`,
            summary: `Pageviews grew from ${prev.pageviews} to ${period.pageviews} (+${pageviewsPct}%).`,
            evidence: [
              makeEv("pageviews_surge", {
                kind: "statistical_relationship",
                metricKey: "pageviews",
                label: "Total pageviews",
                value: period.pageviews,
                baselineValue: prev.pageviews,
                delta: period.pageviews - prev.pageviews,
                deltaPct: pageviewsPct,
                unit: "count",
                numerator: null,
                denominator: null,
                sampleSize: period.pageviews,
                baselineSampleSize: prev.pageviews,
                aggregationKind: "exact_count",
                authority: "browser_observed",
              }),
            ],
            investigationEligible: false,
          });
        }
      }
    }
  }

  /* ——— 7. content_opportunity (positive) ——— */
  if (active.has("content_opportunity") && !trafficMissing && !engagementMissing) {
    const candidates = bundle.topPages
      .filter(
        (p) =>
          p.pageviews >= t.minOpportunityPageviews &&
          (p.avgMaxScrollPct ?? 0) >= t.opportunityMinScrollPct &&
          p.conversionIntents === 0 &&
          p.confirmedConversions === 0,
      )
      .sort((a, b) => b.pageviews - a.pageviews)
      .slice(0, 3);

    for (const page of candidates) {
      drafts.push({
        signalCode: "content_engaged_no_conversion",
        targetKey: page.path,
        category: "content_opportunity",
        direction: "positive",
        severity: "info",
        commercialRelevance: 60,
        confidence: sampleConfidence(page.pageviews, t.minOpportunityPageviews),
        urgency: 30,
        estimatedImpact: 62,
        humanEffortRequired: 35,
        title: clip(`${bizLabel}: Engaged page ${page.path} has zero conversion intents`, 240),
        summary: `Page ${page.path} recorded ${page.pageviews} pageviews with ${page.avgMaxScrollPct ?? 0}% average max scroll, yet zero conversion intents or confirmed conversions.`,
        evidence: [
          makeEv(`content_opp_${page.path}`, {
            kind: "verified_observation",
            metricKey: "page_avg_max_scroll_pct",
            label: `Average max scroll on ${page.path}`,
            value: page.avgMaxScrollPct ?? null,
            baselineValue: t.opportunityMinScrollPct,
            delta:
              page.avgMaxScrollPct !== null && page.avgMaxScrollPct !== undefined
                ? round1(page.avgMaxScrollPct - t.opportunityMinScrollPct)
                : null,
            deltaPct: null,
            unit: "pct",
            numerator: null,
            denominator: null,
            sampleSize: page.pageviews,
            baselineSampleSize: null,
            aggregationKind: "rate",
            authority: "browser_observed",
            notes: "Zero conversion intents and zero confirmed conversions recorded on this page.",
          }),
        ],
        investigationEligible: true,
        suggestedQuestions: [
          `Would adding a relevant next-step CTA or offer on ${page.path} capture existing reader intent?`,
        ],
      });
    }
  }

  /* ——— 8. lead_quality (host_confirmed commercial outcomes) ——— */
  const comm = bundle.commercialOutcomes;
  if (
    active.has("lead_quality") &&
    comm &&
    comm.dataQuality.status !== "not_instrumented" &&
    comm.attributedLeads >= Math.min(5, t.minSampleSize)
  ) {
    const qualifiedStage = comm.stages.find((s) => s.stage === "qualified");
    if (
      qualifiedStage &&
      qualifiedStage.conversionFromStartPct !== null &&
      qualifiedStage.conversionFromStartPct <= t.leadQualifiedLowPct
    ) {
      drafts.push({
        signalCode: "lead_quality_low_qualification_rate",
        targetKey: envId ?? "all",
        category: "lead_quality",
        direction: "negative",
        severity: qualifiedStage.conversionFromStartPct <= 10 ? "high" : "medium",
        commercialRelevance: clamp(82 + (hasObjectiveBoost ? 8 : 0), 0, 100),
        confidence: sampleConfidence(comm.attributedLeads, Math.max(15, t.minSampleSize / 2)),
        urgency: 68,
        estimatedImpact: 72,
        humanEffortRequired: 45,
        title: `${bizLabel}: Qualified lead rate is ${qualifiedStage.conversionFromStartPct}%`,
        summary: `Only ${qualifiedStage.count} of ${comm.attributedLeads} host-confirmed enquiries (${qualifiedStage.conversionFromStartPct}%) progressed to qualified status.`,
        evidence: [
          makeEv("lead_qualified_rate", {
            kind: "verified_observation",
            metricKey: "qualified_lead_rate_pct",
            label: "Qualified lead rate",
            value: qualifiedStage.conversionFromStartPct,
            baselineValue: t.leadQualifiedLowPct,
            delta: round1(qualifiedStage.conversionFromStartPct - t.leadQualifiedLowPct),
            deltaPct: null,
            unit: "pct",
            numerator: qualifiedStage.count,
            denominator: comm.attributedLeads,
            sampleSize: comm.attributedLeads,
            baselineSampleSize: null,
            aggregationKind: "rate",
            authority: "host_confirmed",
          }),
        ],
        dataQuality: comm.dataQuality,
        investigationEligible: true,
      });
    }

    const enquiryStage = comm.stages.find((s) => s.stage === "enquiries");
    const medianRespMins =
      enquiryStage?.medianHoursToStage !== null && enquiryStage?.medianHoursToStage !== undefined
        ? round1(enquiryStage.medianHoursToStage * 60)
        : null;
    if (medianRespMins !== null && medianRespMins > t.leadResponseSlowMinutes) {
      drafts.push({
        signalCode: "lead_quality_slow_response",
        targetKey: envId ?? "all",
        category: "lead_quality",
        direction: "negative",
        severity: medianRespMins > t.leadResponseSlowMinutes * 3 ? "high" : "medium",
        commercialRelevance: 76,
        confidence: sampleConfidence(comm.attributedLeads, 15),
        urgency: 65,
        estimatedImpact: 64,
        humanEffortRequired: 40,
        title: `${bizLabel}: Median lead response time is ${Math.round(medianRespMins)} minutes`,
        summary: `Host-confirmed enquiries waited a median of ${Math.round(medianRespMins)} minutes for initial response, above the ${t.leadResponseSlowMinutes}-minute threshold.`,
        evidence: [
          makeEv("lead_response_mins", {
            kind: "verified_observation",
            metricKey: "median_lead_response_minutes",
            label: "Median lead response time",
            value: medianRespMins,
            baselineValue: t.leadResponseSlowMinutes,
            delta: round1(medianRespMins - t.leadResponseSlowMinutes),
            deltaPct: pctDelta(medianRespMins, t.leadResponseSlowMinutes),
            unit: "mins",
            numerator: null,
            denominator: null,
            sampleSize: comm.attributedLeads,
            baselineSampleSize: null,
            aggregationKind: "median",
            authority: "host_confirmed",
          }),
        ],
        dataQuality: comm.dataQuality,
        investigationEligible: true,
      });
    }
  }

  /* ——— 9. commercial_outcome (never expose revenue when !bundle.revenueVisible) ——— */
  if (active.has("commercial_outcome") && prev) {
    const leadsPct =
      bundle.deltas.confirmedLeadsPct ??
      pctDelta(period.confirmedConversions, prev.confirmedConversions);
    const revSuffix =
      bundle.revenueVisible && comm?.wonRevenueCents !== null && comm?.wonRevenueCents !== undefined
        ? ` Attributed won revenue is visible to authorised roles.`
        : "";

    if (leadsPct !== null) {
      if (leadsPct <= -t.effectSizePct && prev.confirmedConversions >= 5) {
        const severity: OcpSignalSeverity = leadsPct <= -40 ? "high" : "medium";
        drafts.push({
          signalCode: "commercial_confirmed_conversions_drop",
          targetKey: envId ?? "all",
          category: "commercial_outcome",
          direction: "negative",
          severity,
          commercialRelevance: clamp(92, 0, 100),
          confidence: sampleConfidence(prev.confirmedConversions, 15),
          urgency: severity === "high" ? 85 : 68,
          estimatedImpact: severity === "high" ? 88 : 70,
          humanEffortRequired: 45,
          title: `${bizLabel}: Confirmed conversions dropped ${Math.abs(leadsPct)}%`,
          summary: `Host-confirmed conversions fell from ${prev.confirmedConversions} to ${period.confirmedConversions} (${leadsPct}%) vs the prior ${period.windowDays}-day period.${revSuffix}`,
          evidence: [
            makeEv("confirmed_conv_drop", {
              kind: "statistical_relationship",
              metricKey: "confirmed_conversions",
              label: "Host-confirmed conversions",
              value: period.confirmedConversions,
              baselineValue: prev.confirmedConversions,
              delta: period.confirmedConversions - prev.confirmedConversions,
              deltaPct: leadsPct,
              unit: "count",
              numerator: null,
              denominator: null,
              sampleSize: period.confirmedConversions,
              baselineSampleSize: prev.confirmedConversions,
              aggregationKind: "exact_count",
              authority: "host_confirmed",
            }),
          ],
          investigationEligible: true,
          suggestedQuestions: [
            "Did the decline stem from reduced traffic, weaker conversion rates, or a broken intake flow?",
          ],
        });
      } else if (leadsPct >= t.effectSizePct && period.confirmedConversions >= 5) {
        drafts.push({
          signalCode: "commercial_confirmed_conversions_growth",
          targetKey: envId ?? "all",
          category: "commercial_outcome",
          direction: "positive",
          severity: "info",
          commercialRelevance: 80,
          confidence: sampleConfidence(period.confirmedConversions, 15),
          urgency: 30,
          estimatedImpact: 72,
          humanEffortRequired: 20,
          title: `${bizLabel}: Confirmed conversions grew ${leadsPct}%`,
          summary: `Host-confirmed conversions rose from ${prev.confirmedConversions} to ${period.confirmedConversions} (+${leadsPct}%) vs the prior ${period.windowDays}-day period.${revSuffix}`,
          evidence: [
            makeEv("confirmed_conv_growth", {
              kind: "statistical_relationship",
              metricKey: "confirmed_conversions",
              label: "Host-confirmed conversions",
              value: period.confirmedConversions,
              baselineValue: prev.confirmedConversions,
              delta: period.confirmedConversions - prev.confirmedConversions,
              deltaPct: leadsPct,
              unit: "count",
              numerator: null,
              denominator: null,
              sampleSize: period.confirmedConversions,
              baselineSampleSize: prev.confirmedConversions,
              aggregationKind: "exact_count",
              authority: "host_confirmed",
            }),
          ],
          investigationEligible: false,
        });
      }
    }
  }

  /* ——— 10. deployment_regression ——— */
  if (active.has("deployment_regression") && bundle.deployments.length >= 2) {
    const latest = bundle.deployments[0]!;
    const prior = bundle.deployments[1]!;
    if (latest.sessions >= t.minDeploymentSamples && prior.sessions >= t.minDeploymentSamples) {
      const latestErrRate = round1((latest.clientErrors / latest.sessions) * 100);
      const priorErrRate = round1((prior.clientErrors / prior.sessions) * 100);
      const errDeltaPct = priorErrRate > 0 ? pctDelta(latestErrRate, priorErrRate) : null;
      const errRegressed =
        latest.clientErrors >= 3 && errDeltaPct !== null && errDeltaPct >= t.errorSpikePct;

      const convDropPts =
        latest.conversionRatePct !== null && prior.conversionRatePct !== null
          ? round1(latest.conversionRatePct - prior.conversionRatePct)
          : null;
      const convRegressed =
        convDropPts !== null && convDropPts <= -2 && prior.confirmedConversions >= 3;

      const isMeanCwv = latest.cwvAggregation === "weighted_daily_mean";
      const latestLcp = isMeanCwv ? latest.lcpAvgMs : latest.lcpP75Ms;
      const priorLcp = isMeanCwv ? prior.lcpAvgMs : prior.lcpP75Ms;
      const lcpDelta =
        latestLcp !== null &&
        latestLcp !== undefined &&
        priorLcp !== null &&
        priorLcp !== undefined
          ? Math.round(latestLcp - priorLcp)
          : null;
      const lcpRegressed = lcpDelta !== null && lcpDelta >= t.lcpRegressionMs;

      if (errRegressed || convRegressed || lcpRegressed) {
        const evidence: OcpEvidenceRecord[] = [];
        const reasons: string[] = [];
        if (errRegressed) {
          reasons.push(`error rate +${errDeltaPct}%`);
          evidence.push(
            makeEv(`dep_err_${latest.deploymentId}`, {
              kind: "statistical_relationship",
              metricKey: "deployment_error_rate_per_100_sessions",
              label: "Deployment client error rate",
              value: latestErrRate,
              baselineValue: priorErrRate,
              delta: round1(latestErrRate - priorErrRate),
              deltaPct: errDeltaPct,
              unit: "ratio",
              numerator: latest.clientErrors,
              denominator: latest.sessions,
              sampleSize: latest.sessions,
              baselineSampleSize: prior.sessions,
              aggregationKind: "rate",
              authority: "browser_observed",
            }),
          );
        }
        if (convRegressed && convDropPts !== null) {
          reasons.push(`conversion rate ${convDropPts} pts`);
          evidence.push(
            makeEv(`dep_conv_${latest.deploymentId}`, {
              kind: "statistical_relationship",
              metricKey: "deployment_conversion_rate_pct",
              label: "Deployment conversion rate",
              value: latest.conversionRatePct,
              baselineValue: prior.conversionRatePct,
              delta: convDropPts,
              deltaPct: pctDelta(latest.conversionRatePct ?? 0, prior.conversionRatePct ?? 0),
              unit: "pct",
              numerator: latest.confirmedConversions,
              denominator: latest.sessions,
              sampleSize: latest.sessions,
              baselineSampleSize: prior.sessions,
              aggregationKind: "rate",
              authority: "host_confirmed",
            }),
          );
        }
        if (lcpRegressed && lcpDelta !== null) {
          reasons.push(`LCP +${lcpDelta}ms`);
          evidence.push(
            makeEv(`dep_lcp_${latest.deploymentId}`, {
              kind: "statistical_relationship",
              metricKey: isMeanCwv ? "deployment_lcp_weighted_mean_ms" : "deployment_lcp_p75_ms",
              label: isMeanCwv
                ? "Deployment LCP (weighted daily mean)"
                : "Deployment LCP (p75)",
              value: latestLcp ?? null,
              baselineValue: priorLcp ?? null,
              delta: lcpDelta,
              deltaPct: pctDelta(latestLcp ?? 0, priorLcp ?? 0),
              unit: "ms",
              numerator: null,
              denominator: null,
              sampleSize: latest.sessions,
              baselineSampleSize: prior.sessions,
              aggregationKind: isMeanCwv ? "weighted_daily_mean" : "measured_percentile",
              authority: "browser_observed",
              ...(isMeanCwv
                ? {
                    notes:
                      "Weighted daily mean derived from daily rollups, not a measured p75 percentile.",
                  }
                : {}),
            }),
          );
        }

        const severity: OcpSignalSeverity = errRegressed || convRegressed ? "high" : "medium";
        drafts.push({
          signalCode: "deployment_regression_detected",
          targetKey: latest.deploymentId,
          category: "deployment_regression",
          direction: "negative",
          severity,
          commercialRelevance: severity === "high" ? 84 : 62,
          confidence: sampleConfidence(Math.min(latest.sessions, prior.sessions), t.minDeploymentSamples),
          urgency: severity === "high" ? 82 : 55,
          estimatedImpact: severity === "high" ? 80 : 58,
          humanEffortRequired: 45,
          title: clip(`${bizLabel}: Deployment ${latest.appVersion ?? latest.deploymentId} regressed (${reasons.join(", ")})`, 240),
          summary: `Comparing deployment ${latest.appVersion ?? latest.deploymentId} (${latest.sessions} sessions) against prior deployment ${prior.appVersion ?? prior.deploymentId} (${prior.sessions} sessions): ${reasons.join(", ")}.`,
          evidence,
          investigationEligible: true,
          suggestedQuestions: [
            "Which code or content changes shipped between the two deployments?",
            "Should the release be reviewed for rollback or targeted hotfix?",
          ],
        });
      }
    }
  }

  /* ——— 11. experiment_performance ——— */
  if (active.has("experiment_performance")) {
    for (const exp of bundle.experiments) {
      if (!exp.sampleSufficient || exp.variants.length < 2) continue;
      const eligible = exp.variants.filter(
        (v) => v.sessions >= t.minSampleSize && v.conversionRatePct !== null,
      );
      if (eligible.length < 2) continue;

      eligible.sort((a, b) => (b.conversionRatePct ?? 0) - (a.conversionRatePct ?? 0));
      const best = eligible[0]!;
      const worst = eligible[eligible.length - 1]!;
      const liftPts = round1((best.conversionRatePct ?? 0) - (worst.conversionRatePct ?? 0));
      if (liftPts < t.experimentMinLiftPts) continue;

      drafts.push({
        signalCode: "experiment_variant_lift",
        targetKey: exp.experimentId,
        category: "experiment_performance",
        direction: "positive",
        severity: "info",
        commercialRelevance: 70,
        confidence: sampleConfidence(Math.min(best.sessions, worst.sessions), t.minSampleSize),
        urgency: 40,
        estimatedImpact: 68,
        humanEffortRequired: 25,
        title: clip(`${bizLabel}: Experiment "${exp.name ?? exp.experimentId}" shows +${liftPts} pts lift on "${best.variant}"`, 240),
        summary: `Variant "${best.variant}" (${best.conversionRatePct}% across ${best.sessions} sessions) outperformed "${worst.variant}" (${worst.conversionRatePct}% across ${worst.sessions} sessions) by ${liftPts} percentage points.`,
        evidence: [
          makeEv(`exp_${exp.experimentId}`, {
            kind: "statistical_relationship",
            metricKey: "experiment_conversion_rate_pct",
            label: `Variant "${best.variant}" vs "${worst.variant}" conversion rate`,
            value: best.conversionRatePct,
            baselineValue: worst.conversionRatePct,
            delta: liftPts,
            deltaPct: pctDelta(best.conversionRatePct ?? 0, worst.conversionRatePct ?? 0),
            unit: "pct",
            numerator: best.confirmedConversions,
            denominator: best.sessions,
            sampleSize: best.sessions,
            baselineSampleSize: worst.sessions,
            aggregationKind: "rate",
            authority: "host_confirmed",
          }),
        ],
        investigationEligible: false,
      });
    }
  }

  /* ——— 12. instrumentation_gap (always direction: "data_quality") ——— */
  if (active.has("instrumentation_gap")) {
    if (dq.missingCapabilities.length > 0) {
      drafts.push({
        signalCode: "instrumentation_missing_capabilities",
        targetKey: envId ?? "all",
        category: "instrumentation_gap",
        direction: "data_quality",
        severity: dq.sampleSize === 0 ? "medium" : "low",
        commercialRelevance: 40,
        confidence: 0.95,
        urgency: 38,
        estimatedImpact: 45,
        humanEffortRequired: 40,
        title: clip(`${bizLabel}: Missing capabilities (${dq.missingCapabilities.join(", ")})`, 240),
        summary: `Environment is missing declared telemetry capabilities: ${dq.missingCapabilities.join(", ")}. Dependent metric detectors were suppressed where evidence is unavailable.`,
        evidence: [
          makeEv("missing_caps", {
            kind: "verified_observation",
            metricKey: "missing_capabilities_count",
            label: "Missing required capabilities",
            value: dq.missingCapabilities.length,
            baselineValue: 0,
            delta: dq.missingCapabilities.length,
            deltaPct: null,
            unit: "count",
            numerator: null,
            denominator: null,
            sampleSize: dq.missingCapabilities.length,
            baselineSampleSize: null,
            aggregationKind: "exact_count",
            authority: "server_observed",
            notes: `Missing: ${dq.missingCapabilities.join(", ")}.`,
          }),
        ],
        investigationEligible: false,
      });
    }

    const cov = dq.blueprintCoverage;
    const blueprintGapCooldownMs =
      Math.max(1, input.blueprintGapCooldownDays ?? 14) * 24 * 60 * 60 * 1000;
    const blueprintGapInCooldown =
      Boolean(input.lastBlueprintGapEmittedAt) &&
      input.now.getTime() - input.lastBlueprintGapEmittedAt!.getTime() < blueprintGapCooldownMs;
    if (
      input.cadence !== "realtime_reliability" &&
      cov &&
      cov.coverageLevel !== "complete" &&
      !blueprintGapInCooldown
    ) {
      const detail =
        cov.coverageLevel === "missing"
          ? "No Site Blueprint has been uploaded for this environment."
          : `${cov.sectionCount} section${cov.sectionCount === 1 ? "" : "s"} declared across ${cov.pageCount} page${cov.pageCount === 1 ? "" : "s"} (${cov.interactionCount} interaction${cov.interactionCount === 1 ? "" : "s"}, ${cov.funnelCount} funnel${cov.funnelCount === 1 ? "" : "s"}).`;
      drafts.push({
        signalCode: "instrumentation_blueprint_coverage_gap",
        targetKey: envId ?? "all",
        category: "instrumentation_gap",
        direction: "data_quality",
        severity: cov.coverageLevel === "missing" ? "medium" : "low",
        commercialRelevance: 35,
        confidence: 0.95,
        urgency: 25,
        estimatedImpact: 38,
        humanEffortRequired: 40,
        title: clip(`${bizLabel}: Blueprint coverage is ${cov.coverageLevel}`, 240),
        summary: `Site Blueprint coverage is ${cov.coverageLevel}: ${detail}`,
        evidence: [
          makeEv("bp_coverage", {
            kind: "verified_observation",
            metricKey: "blueprint_declared_sections",
            label: "Declared Blueprint sections",
            value: cov.sectionCount,
            baselineValue: null,
            delta: null,
            deltaPct: null,
            unit: "count",
            numerator: cov.sectionCount,
            denominator: cov.pageCount > 0 ? cov.pageCount : null,
            sampleSize: cov.pageCount,
            baselineSampleSize: null,
            aggregationKind: "exact_count",
            authority: "server_observed",
            notes: detail,
          }),
        ],
        investigationEligible: false,
      });
    }
  }

  /* ——— Materialise deterministic fingerprints & evidence hashes ——— */
  const results: DetectedSignalCandidate[] = [];
  for (const draft of drafts) {
    const fingerprint = await buildSignalFingerprint(scopeTargetId, draft.signalCode, draft.targetKey);
    const evidenceHash = await computeEvidenceHash(draft.direction, draft.severity, draft.evidence);
    results.push({
      orgId: input.orgId,
      scopeKind,
      scopeTargetId,
      businessId: input.businessId,
      environmentId: envId,
      clusterId: null,
      signalCode: draft.signalCode,
      fingerprint,
      evidenceHash,
      category: draft.category,
      direction: draft.direction,
      severity: draft.severity,
      commercialRelevance: clamp(Math.round(draft.commercialRelevance), 0, 100),
      confidence: clamp(round3(draft.confidence), 0, 1),
      urgency: clamp(Math.round(draft.urgency), 0, 100),
      estimatedImpact: clamp(Math.round(draft.estimatedImpact), 0, 100),
      humanEffortRequired: clamp(Math.round(draft.humanEffortRequired), 0, 100),
      title: draft.title,
      summary: draft.summary,
      observationWindow: window,
      evidence: draft.evidence,
      dataQuality: draft.dataQuality ?? dq,
      investigationEligible: draft.investigationEligible,
      ...(draft.recommendedExternalResearch !== undefined
        ? { recommendedExternalResearch: draft.recommendedExternalResearch }
        : {}),
      ...(draft.suggestedQuestions !== undefined
        ? { suggestedQuestions: draft.suggestedQuestions }
        : {}),
    });
  }

  return results;
}
