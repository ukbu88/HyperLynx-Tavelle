import type {
  OcpIntelligenceContextBundle,
  OcpSignalRecord,
} from "@hyperlynx/ocp-contracts";
import { createMemoryOcpHost } from "../memory-storage.js";
import { detectSignalsForBundle } from "../signals/detectors.js";
import {
  applySignalAction,
  reconcileDetectedSignals,
} from "../signals/attention.js";
import { groupSharedBusinessSignals } from "../signals/portfolio.js";
import { computeSrmCheck } from "../experiments/stats.js";

/**
 * Track 09C: 250-business / 90-day longitudinal simulation and 30-day founder
 * workload evaluation for HyperLynx OCP.
 *
 * Pure TypeScript, zero runtime-specific imports (no Node fs/http/crypto).
 * Uses a deterministic Mulberry32 PRNG so every run is 100% reproducible.
 */

export type LongitudinalIndustry =
  | "local_repair"
  | "agency_services"
  | "b2b_software"
  | "ecommerce_specialty"
  | "health_clinic";

export type LongitudinalTrafficTier = "low" | "medium" | "high";
export type LongitudinalBlueprintTier = "sparse" | "partial" | "complete";

export interface LongitudinalUnitCostsMicroUsd {
  jevPerCall?: number;
  tavilyPerCall?: number;
  geminiPerCall?: number;
}

export interface RunLongitudinalSimulationOptions {
  businessCount?: number;
  days?: number;
  seed?: number;
  unitCostsMicroUsd?: LongitudinalUnitCostsMicroUsd;
}

export interface CostBreakdownUsd {
  jev: number;
  tavily: number;
  gemini: number;
  total: number;
}

export interface ModelCallCounts {
  jev: number;
  tavily: number;
  gemini: number;
}

export interface DailyReviewStats {
  mean: number;
  median: number;
  p95: number;
  max: number;
  total: number;
  zeroDays: number;
}

export interface WeeklyDigestStats {
  mean: number;
  max: number;
  countsByWeek: number[];
}

export interface OperatingWindowReport {
  windowStartDay: number;
  windowEndDay: number;
  businessCount: number;
  dailyReviewItems: DailyReviewStats;
  weeklyDigestItems: WeeklyDigestStats;
  humanMinutesPerDayEstimate: number;
  falseAlarmChurnRate: number;
  reopenRate: number;
  investigationsCount: number;
  dismissedCount: number;
  reopenedCount: number;
  resolvedCount: number;
  modelCalls: ModelCallCounts;
  projectedMonthlyCostUsd: CostBreakdownUsd;
}

export interface ClusterOutageReport {
  id: string;
  clusterId: string;
  clusterName: string;
  startDay: number;
  endDay: number;
  rawAffectedBusinesses: number;
  rawSignalsDetected: number;
  groupedFindingCount: number;
  compressionFactor: number;
  detected: boolean;
}

export interface DailyAggregatePoint {
  day: number;
  rawSignals: number;
  groupedItems: number;
  newReviewItems: number;
  ongoingSuppressed: number;
  modelCalls: number;
}

export interface LongitudinalSimulationReport {
  config: {
    businessCount: number;
    days: number;
    seed: number;
    unitCostsMicroUsd: {
      jevPerCall: number;
      tavilyPerCall: number;
      geminiPerCall: number;
    };
  };
  summary90d: {
    totalBusinessDays: number;
    checksRun: number;
    rawSignalsDetected: number;
    uniqueIssuesCreated: number;
    groupedFindingsCreated: number;
    ongoingSuppressed: number;
    snoozedCount: number;
    reopenedCount: number;
    dismissedCount: number;
    resolvedCount: number;
    srmEventsDetected: number;
    groupingCompressionRatio: number;
    deterministicSkipRatio: number;
    cacheHitRatio: number;
    modelCalls: ModelCallCounts;
    projectedMonthlyCostUsd: CostBreakdownUsd;
  };
  operatingWindow30d: {
    portfolio50: OperatingWindowReport;
    portfolio250: OperatingWindowReport;
  };
  clusterOutagesDetected: ClusterOutageReport[];
  dailySeries: DailyAggregatePoint[];
  executionMs: number;
}

const DEFAULT_BUSINESS_COUNT = 250;
const DEFAULT_DAYS = 90;
const DEFAULT_SEED = 20260903;
const DEFAULT_UNIT_COSTS = {
  jevPerCall: 302,
  tavilyPerCall: 8000,
  geminiPerCall: 920,
} as const;

const INDUSTRIES: readonly LongitudinalIndustry[] = [
  "local_repair",
  "agency_services",
  "b2b_software",
  "ecommerce_specialty",
  "health_clinic",
];

const TRAFFIC_TIERS: readonly LongitudinalTrafficTier[] = ["low", "medium", "high"];
const BLUEPRINT_TIERS: readonly LongitudinalBlueprintTier[] = [
  "sparse",
  "partial",
  "complete",
];

const SHARED_CLUSTERS: readonly { id: string; name: string }[] = [
  { id: "cluster_cdn_alpha", name: "CDN Edge Cluster Alpha" },
  { id: "cluster_cdn_beta", name: "CDN Edge Cluster Beta" },
  { id: "cluster_forms_cloud", name: "Shared Form Provider" },
  { id: "cluster_cms_edge", name: "CMS Runtime Cluster" },
  { id: "cluster_booking_hub", name: "Booking Gateway Cluster" },
  { id: "cluster_analytics_tag", name: "Tag Loader Cluster" },
  { id: "cluster_checkout_gw", name: "Checkout Widget Cluster" },
  { id: "cluster_host_eu", name: "EU Origin Hosting Cluster" },
];

const ALL_CAPABILITIES = [
  "observability.traffic",
  "observability.engagement",
  "observability.events",
  "observability.health",
  "context.blueprint",
];

/** Deterministic Mulberry32 PRNG returning floats in [0, 1). */
function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function intBetween(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function computePercentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx]!;
}

function summarizeDailySeries(values: readonly number[]): DailyReviewStats {
  if (values.length === 0) {
    return { mean: 0, median: 0, p95: 0, max: 0, total: 0, zeroDays: 0 };
  }
  const total = values.reduce((acc, v) => acc + v, 0);
  const sorted = [...values].sort((a, b) => a - b);
  const zeroDays = values.filter((v) => v === 0).length;
  return {
    mean: round2(total / values.length),
    median: round2(computePercentile(sorted, 50)),
    p95: round2(computePercentile(sorted, 95)),
    max: sorted[sorted.length - 1]!,
    total,
    zeroDays,
  };
}

function summarizeWeekly(dailyValues: readonly number[]): WeeklyDigestStats {
  const countsByWeek: number[] = [];
  for (let i = 0; i < dailyValues.length; i += 7) {
    const slice = dailyValues.slice(i, i + 7);
    countsByWeek.push(slice.reduce((acc, v) => acc + v, 0));
  }
  if (countsByWeek.length === 0) {
    return { mean: 0, max: 0, countsByWeek: [] };
  }
  const sum = countsByWeek.reduce((acc, v) => acc + v, 0);
  return {
    mean: round2(sum / countsByWeek.length),
    max: Math.max(...countsByWeek),
    countsByWeek,
  };
}

function computeCostBreakdown(
  calls: ModelCallCounts,
  unitCosts: { jevPerCall: number; tavilyPerCall: number; geminiPerCall: number },
  scaleFactor: number,
): CostBreakdownUsd {
  const jev = round6(((calls.jev * unitCosts.jevPerCall) / 1_000_000) * scaleFactor);
  const tavily = round6(
    ((calls.tavily * unitCosts.tavilyPerCall) / 1_000_000) * scaleFactor,
  );
  const gemini = round6(
    ((calls.gemini * unitCosts.geminiPerCall) / 1_000_000) * scaleFactor,
  );
  return {
    jev,
    tavily,
    gemini,
    total: round6(jev + tavily + gemini),
  };
}

interface SyntheticBusiness {
  index: number;
  businessId: string;
  businessName: string;
  industry: LongitudinalIndustry;
  trafficTier: LongitudinalTrafficTier;
  clusterId: string;
  clusterName: string;
  blueprintTier: LongitudinalBlueprintTier;
  baselineSessions30d: number;
  baselineConvRate: number;
  baselineLcpMs: number;
  inPortfolio50: boolean;
  /** Scheduled benign deploys (day numbers). */
  benignDeployDays: number[];
  /** Scheduled genuine post-deploy regressions. */
  deployRegressions: Array<{ startDay: number; endDay: number }>;
  /** Sporadic individual incidents (2-7 days duration). */
  incidents: Array<{
    kind: "reliability" | "cwv" | "form_friction" | "seasonal_false_alarm";
    startDay: number;
    endDay: number;
    worsensOnDay: number | null;
  }>;
  /** Optional experiment with SRM event. */
  experimentSrm: {
    startDay: number;
    endDay: number;
    controlExposures: number;
    treatmentExposures: number;
    expectedControl: number;
    expectedTreatment: number;
  } | null;
}

interface ScheduledClusterOutage {
  id: string;
  clusterId: string;
  clusterName: string;
  startDay: number;
  endDay: number;
  affectedBusinessIds: string[];
  affectedSet: Set<string>;
}

interface PortfolioTrackState {
  dailyReviewItems: number[];
  dailyInvestigations: number[];
  dismissed: number;
  reopened: number;
  resolved: number;
  uniqueIssues: number;
  modelCalls: ModelCallCounts;
}

function generateBusinesses(
  businessCount: number,
  days: number,
  rng: () => number,
): SyntheticBusiness[] {
  const out: SyntheticBusiness[] = [];

  for (let i = 0; i < businessCount; i++) {
    // Stratified assignment ensures portfolio50 covers all 5 industries,
    // all 3 traffic tiers, all 8 shared clusters, and all Blueprint tiers.
    const industry = INDUSTRIES[i % INDUSTRIES.length]!;
    const trafficTier = TRAFFIC_TIERS[(i + Math.floor(i / 5)) % TRAFFIC_TIERS.length]!;
    const cluster = SHARED_CLUSTERS[i % SHARED_CLUSTERS.length]!;
    const blueprintTier = BLUEPRINT_TIERS[i % BLUEPRINT_TIERS.length]!;

    const baselineSessions30d =
      trafficTier === "low"
        ? intBetween(rng, 16, 26)
        : trafficTier === "medium"
          ? intBetween(rng, 220, 520)
          : intBetween(rng, 950, 2400);

    const baselineConvRate =
      trafficTier === "low" ? 0.04 : 0.03 + rng() * 0.04;
    const baselineLcpMs = intBetween(rng, 1550, 2100);

    const benignDeployDays: number[] = [];
    const deployCount = intBetween(rng, 1, 3);
    for (let d = 0; d < deployCount; d++) {
      benignDeployDays.push(intBetween(rng, 5, Math.max(6, days - 3)));
    }

    const deployRegressions: Array<{ startDay: number; endDay: number }> = [];
    if (trafficTier !== "low" && rng() < 0.1) {
      const startDay = intBetween(rng, 10, Math.max(11, days - 8));
      deployRegressions.push({
        startDay,
        endDay: Math.min(days, startDay + intBetween(rng, 2, 5)),
      });
    }

    const incidents: SyntheticBusiness["incidents"] = [];
    // Individual reliability/CWV/form-friction/seasonal incidents (2-7 days each)
    const incidentRoll = rng();
    if (incidentRoll < 0.24) {
      const startDay = intBetween(rng, 6, Math.max(7, days - 10));
      const dur = intBetween(rng, 2, 7);
      const kindPool: Array<SyntheticBusiness["incidents"][number]["kind"]> = [
        "reliability",
        "cwv",
        "form_friction",
        "seasonal_false_alarm",
      ];
      const kind = kindPool[intBetween(rng, 0, kindPool.length - 1)]!;
      const worsensOnDay =
        dur >= 4 && rng() < 0.35 ? startDay + Math.floor(dur / 2) + 1 : null;
      incidents.push({
        kind,
        startDay,
        endDay: Math.min(days, startDay + dur - 1),
        worsensOnDay,
      });
    }
    // Second incident occasionally in the later 30-day window so operatingWindow30d is realistic
    if (days >= 60 && rng() < 0.12) {
      const startDay = intBetween(rng, Math.max(1, days - 28), Math.max(2, days - 6));
      const dur = intBetween(rng, 2, 6);
      const kind: SyntheticBusiness["incidents"][number]["kind"] =
        rng() < 0.35
          ? "reliability"
          : rng() < 0.65
            ? "form_friction"
            : rng() < 0.85
              ? "cwv"
              : "seasonal_false_alarm";
      const worsensOnDay =
        dur >= 4 && rng() < 0.3 ? startDay + Math.floor(dur / 2) + 1 : null;
      incidents.push({
        kind,
        startDay,
        endDay: Math.min(days, startDay + dur - 1),
        worsensOnDay,
      });
    }

    let experimentSrm: SyntheticBusiness["experimentSrm"] = null;
    if (trafficTier === "high" && rng() < 0.05) {
      const startDay = intBetween(rng, 15, Math.max(16, days - 10));
      const skewed = rng() < 0.6;
      experimentSrm = {
        startDay,
        endDay: Math.min(days, startDay + 5),
        controlExposures: skewed ? 640 : 512,
        treatmentExposures: skewed ? 360 : 488,
        expectedControl: 50,
        expectedTreatment: 50,
      };
    }

    out.push({
      index: i,
      businessId: `biz_long_${String(i + 1).padStart(3, "0")}`,
      businessName: `Biz ${String(i + 1).padStart(3, "0")} (${industry})`,
      industry,
      trafficTier,
      clusterId: cluster.id,
      clusterName: cluster.name,
      blueprintTier,
      baselineSessions30d,
      baselineConvRate,
      baselineLcpMs,
      inPortfolio50: i < Math.min(50, businessCount),
      benignDeployDays,
      deployRegressions,
      incidents,
      experimentSrm,
    });
  }

  return out;
}

function scheduleClusterOutages(
  businesses: readonly SyntheticBusiness[],
  days: number,
  rng: () => number,
): ScheduledClusterOutage[] {
  const byCluster = new Map<string, SyntheticBusiness[]>();
  for (const b of businesses) {
    const list = byCluster.get(b.clusterId) ?? [];
    list.push(b);
    byCluster.set(b.clusterId, list);
  }

  // Place 4 outages across Days 1-90 with at least one inside Days 61-90
  const anchorWindows: Array<[number, number]> = [
    [Math.min(14, Math.max(1, days - 5)), Math.min(18, days)],
    [Math.min(34, Math.max(1, days - 5)), Math.min(37, days)],
    [Math.min(52, Math.max(1, days - 5)), Math.min(55, days)],
    [Math.min(73, Math.max(1, days - 3)), Math.min(76, days)],
  ];

  const chosenClusterIndices = [0, 2, 4, 6];
  const outages: ScheduledClusterOutage[] = [];

  for (let idx = 0; idx < 4; idx++) {
    const cluster = SHARED_CLUSTERS[chosenClusterIndices[idx]!]!;
    const members = (byCluster.get(cluster.id) ?? []).filter(
      (b) => b.trafficTier !== "low",
    );
    const pool = members.length > 0 ? members : (byCluster.get(cluster.id) ?? []);
    const targetSize = Math.min(pool.length, intBetween(rng, 6, 15));

    // Shuffle copy deterministically with seeded PRNG
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = shuffled[i]!;
      shuffled[i] = shuffled[j]!;
      shuffled[j] = tmp;
    }
    const affected = shuffled.slice(0, targetSize);
    const [startDay, endDay] = anchorWindows[idx]!;
    outages.push({
      id: `outage_${idx + 1}_${cluster.id}`,
      clusterId: cluster.id,
      clusterName: cluster.name,
      startDay: Math.min(startDay, days),
      endDay: Math.min(endDay, days),
      affectedBusinessIds: affected.map((b) => b.businessId).sort(),
      affectedSet: new Set(affected.map((b) => b.businessId)),
    });
  }

  return outages;
}

function buildDailyBundle(opts: {
  biz: SyntheticBusiness;
  day: number;
  now: Date;
  weekendFactor: number;
  monthlyDriftFactor: number;
  inClusterOutage: boolean;
  activeIncident: SyntheticBusiness["incidents"][number] | null;
  activeDeployRegression: boolean;
  hasBenignDeploy: boolean;
}): OcpIntelligenceContextBundle {
  const { biz, day, now, weekendFactor, monthlyDriftFactor } = opts;
  const to = now.toISOString();
  const from = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const prevFrom = new Date(now.getTime() - 60 * 86_400_000).toISOString();

  const adjustedSessions = Math.max(
    1,
    Math.round(biz.baselineSessions30d * weekendFactor * monthlyDriftFactor),
  );
  const prevSessions = Math.max(1, biz.baselineSessions30d);

  let sessions = adjustedSessions;
  let clientErrors = Math.max(0, Math.round(prevSessions * 0.004));
  let prevClientErrors = Math.max(1, Math.round(prevSessions * 0.004));
  let confirmedConversions = Math.round(sessions * biz.baselineConvRate);
  let prevConfirmedConversions = Math.round(prevSessions * biz.baselineConvRate);
  let lcpAvgMs = biz.baselineLcpMs;
  let prevLcpAvgMs = biz.baselineLcpMs;
  let sessionsPct = Math.round(((sessions - prevSessions) / prevSessions) * 1000) / 10;
  let confirmedLeadsPct =
    prevConfirmedConversions > 0
      ? Math.round(
          ((confirmedConversions - prevConfirmedConversions) /
            prevConfirmedConversions) *
            1000,
        ) / 10
      : 0;

  const formFriction: OcpIntelligenceContextBundle["formFriction"] = [];
  const deployments: OcpIntelligenceContextBundle["deployments"] = [];

  if (opts.inClusterOutage) {
    clientErrors = Math.max(6, Math.round(sessions * 0.19));
  }

  if (opts.activeIncident) {
    const worsened =
      opts.activeIncident.worsensOnDay !== null &&
      day >= opts.activeIncident.worsensOnDay;
    switch (opts.activeIncident.kind) {
      case "reliability":
        clientErrors = Math.max(
          clientErrors,
          Math.round(sessions * (worsened ? 0.28 : 0.14)),
        );
        break;
      case "cwv":
        lcpAvgMs = worsened ? biz.baselineLcpMs + 2400 : biz.baselineLcpMs + 1100;
        break;
      case "form_friction":
        if (biz.trafficTier !== "low") {
          const starts = biz.trafficTier === "high" ? 70 : 28;
          const abandons = Math.round(starts * (worsened ? 0.84 : 0.68));
          const valErrs = Math.round(starts * (worsened ? 0.56 : 0.32));
          formFriction.push({
            formId: "primary-contact-form",
            path: "/contact",
            sectionId: "contact-form",
            starts,
            submitAttempts: starts - abandons,
            validationErrors: valErrs,
            abandons,
            confirmedConversions: Math.max(0, starts - abandons - 2),
            startToSubmitRatePct: Math.round(((starts - abandons) / starts) * 1000) / 10,
            startToConversionRatePct:
              Math.round((Math.max(0, starts - abandons - 2) / starts) * 1000) / 10,
            abandonRatePct: Math.round((abandons / starts) * 1000) / 10,
            avgErrorCount: worsened ? 1.8 : 0.9,
            topDropOffFields: [{ field: "phone", count: Math.round(abandons * 0.45) }],
            topErrorFields: [{ field: "email", count: Math.round(valErrs * 0.5) }],
          });
        }
        break;
      case "seasonal_false_alarm":
        sessions = Math.max(10, Math.round(prevSessions * 0.72));
        sessionsPct = Math.round(((sessions - prevSessions) / prevSessions) * 1000) / 10;
        confirmedConversions = Math.round(sessions * biz.baselineConvRate);
        confirmedLeadsPct =
          prevConfirmedConversions > 0
            ? Math.round(
                ((confirmedConversions - prevConfirmedConversions) /
                  prevConfirmedConversions) *
                  1000,
              ) / 10
            : 0;
        break;
    }
  }

  if (opts.activeDeployRegression) {
    deployments.push(
      {
        deploymentId: `dep_${biz.businessId}_d${day}`,
        appVersion: `2.1.${day}`,
        gitSha: "2222222222222222222222222222222222222222",
        firstSeenAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
        lastSeenAt: to,
        sessions: Math.max(35, Math.round(sessions * 0.25)),
        pageviews: Math.max(70, Math.round(sessions * 0.6)),
        conversionIntents: 6,
        confirmedConversions: 1,
        conversionRatePct: 1.2,
        avgActiveTimeMs: 28_000,
        avgMaxScrollPct: 48,
        clientErrors: Math.max(5, Math.round(sessions * 0.04)),
        lcpP75Ms: null,
        inpP75Ms: null,
        clsP75: null,
        lcpAvgMs: biz.baselineLcpMs + 950,
        inpAvgMs: 135,
        clsAvg: 0.07,
        cwvAggregation: "weighted_daily_mean",
      },
      {
        deploymentId: `dep_${biz.businessId}_prev`,
        appVersion: "2.0.0",
        gitSha: "1111111111111111111111111111111111111111",
        firstSeenAt: from,
        lastSeenAt: new Date(now.getTime() - 3 * 86_400_000).toISOString(),
        sessions: Math.max(120, Math.round(sessions * 0.75)),
        pageviews: Math.max(240, Math.round(sessions * 1.8)),
        conversionIntents: 28,
        confirmedConversions: Math.max(5, Math.round(sessions * 0.045)),
        conversionRatePct: 5.5,
        avgActiveTimeMs: 44_000,
        avgMaxScrollPct: 70,
        clientErrors: 1,
        lcpP75Ms: null,
        inpP75Ms: null,
        clsP75: null,
        lcpAvgMs: biz.baselineLcpMs,
        inpAvgMs: 92,
        clsAvg: 0.03,
        cwvAggregation: "weighted_daily_mean",
      },
    );
  } else if (opts.hasBenignDeploy && biz.trafficTier !== "low") {
    deployments.push(
      {
        deploymentId: `dep_${biz.businessId}_benign_${day}`,
        appVersion: `1.5.${day}`,
        gitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        firstSeenAt: new Date(now.getTime() - 1 * 86_400_000).toISOString(),
        lastSeenAt: to,
        sessions: Math.max(40, Math.round(sessions * 0.2)),
        pageviews: Math.max(80, Math.round(sessions * 0.48)),
        conversionIntents: 10,
        confirmedConversions: Math.max(2, Math.round(sessions * 0.2 * biz.baselineConvRate)),
        conversionRatePct: Math.round(biz.baselineConvRate * 1000) / 10,
        avgActiveTimeMs: 41_500,
        avgMaxScrollPct: 67,
        clientErrors: 0,
        lcpP75Ms: null,
        inpP75Ms: null,
        clsP75: null,
        lcpAvgMs: biz.baselineLcpMs + 40,
        inpAvgMs: 95,
        clsAvg: 0.04,
        cwvAggregation: "weighted_daily_mean",
      },
      {
        deploymentId: `dep_${biz.businessId}_base`,
        appVersion: "1.4.0",
        gitSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        firstSeenAt: from,
        lastSeenAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
        sessions: Math.max(120, Math.round(sessions * 0.8)),
        pageviews: Math.max(240, Math.round(sessions * 1.9)),
        conversionIntents: 35,
        confirmedConversions: Math.max(5, Math.round(sessions * 0.8 * biz.baselineConvRate)),
        conversionRatePct: Math.round(biz.baselineConvRate * 1000) / 10,
        avgActiveTimeMs: 42_000,
        avgMaxScrollPct: 68,
        clientErrors: 0,
        lcpP75Ms: null,
        inpP75Ms: null,
        clsP75: null,
        lcpAvgMs: biz.baselineLcpMs,
        inpAvgMs: 92,
        clsAvg: 0.04,
        cwvAggregation: "weighted_daily_mean",
      },
    );
  }

  const bpCoverage =
    biz.blueprintTier === "sparse"
      ? {
          pageCount: 10,
          sectionCount: 2,
          interactionCount: 2,
          funnelCount: 1,
          coverageLevel: "partial" as const,
        }
      : biz.blueprintTier === "partial"
        ? {
            pageCount: 12,
            sectionCount: 5,
            interactionCount: 5,
            funnelCount: 1,
            coverageLevel: "partial" as const,
          }
        : {
            pageCount: 12,
            sectionCount: 12,
            interactionCount: 10,
            funnelCount: 2,
            coverageLevel: "complete" as const,
          };

  return {
    schemaVersion: "2026-03",
    generatedAt: to,
    environmentId: `env_${biz.businessId}`,
    siteKey: `ocp_site_${biz.businessId}`,
    period: {
      from,
      to,
      windowDays: 30,
      sessions,
      pageviews: Math.round(sessions * 2.4),
      conversionIntents: Math.round(sessions * 0.12),
      confirmedConversions,
      avgActiveTimeMs: 42_000,
      avgMaxScrollPct: 68,
      clientErrors,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs,
      inpAvgMs: 95,
      clsAvg: 0.04,
      cwvAggregation: "weighted_daily_mean",
    },
    previousPeriod: {
      from: prevFrom,
      to: from,
      windowDays: 30,
      sessions: prevSessions,
      pageviews: Math.round(prevSessions * 2.4),
      conversionIntents: Math.round(prevSessions * 0.12),
      confirmedConversions: prevConfirmedConversions,
      avgActiveTimeMs: 42_000,
      avgMaxScrollPct: 68,
      clientErrors: prevClientErrors,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: prevLcpAvgMs,
      inpAvgMs: 95,
      clsAvg: 0.04,
      cwvAggregation: "weighted_daily_mean",
    },
    deltas: {
      sessionsPct,
      pageviewsPct: sessionsPct,
      confirmedLeadsPct,
    },
    dataQuality: {
      sampleSize: sessions,
      windowDays: 30,
      status: sessions < 30 ? "low_sample" : "sufficient",
      instrumentedCapabilities: ALL_CAPABILITIES,
      missingCapabilities: [],
      lateEventsCount: 0,
      duplicateEventsCount: null,
      cwvAggregationKind: "weighted_daily_mean",
      blueprintCoverage: bpCoverage,
      freshnessAgeMinutes: 15,
    },
    funnels: [],
    topPages: [],
    topSections: [],
    formFriction,
    deployments,
    experiments: [],
    blueprintSummary: null,
    businessContext: {
      industry: biz.industry,
      commercialObjectives: [
        {
          id: "obj_primary",
          title: "Increase qualified commercial conversions",
          priority: "primary",
          targetMetric: "confirmedConversions",
        },
      ],
      targetAudiences: [],
      offerings: [],
      primaryConversions: ["Confirmed enquiry or booking"],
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
}

export async function runLongitudinalSimulation(
  opts?: RunLongitudinalSimulationOptions,
): Promise<LongitudinalSimulationReport> {
  const startedAt = Date.now();
  const businessCount = Math.max(10, opts?.businessCount ?? DEFAULT_BUSINESS_COUNT);
  const days = Math.max(30, opts?.days ?? DEFAULT_DAYS);
  const seed = opts?.seed ?? DEFAULT_SEED;
  const unitCosts = {
    jevPerCall: opts?.unitCostsMicroUsd?.jevPerCall ?? DEFAULT_UNIT_COSTS.jevPerCall,
    tavilyPerCall:
      opts?.unitCostsMicroUsd?.tavilyPerCall ?? DEFAULT_UNIT_COSTS.tavilyPerCall,
    geminiPerCall:
      opts?.unitCostsMicroUsd?.geminiPerCall ?? DEFAULT_UNIT_COSTS.geminiPerCall,
  };

  const rng = createMulberry32(seed);
  const orgId = "org_longitudinal_sim";
  const businesses = generateBusinesses(businessCount, days, rng);
  const businessById = new Map(businesses.map((b) => [b.businessId, b]));
  const businessLabels = new Map(businesses.map((b) => [b.businessId, b.businessName]));
  const clusterOutages = scheduleClusterOutages(businesses, days, rng);

  const { host } = createMemoryOcpHost();
  const baseStartMs = Date.UTC(2026, 3, 1, 12, 0, 0); // 2026-04-01T12:00:00Z
  const windowStartDay = Math.max(1, days - 29);

  // Track model caches (evidenceHash -> cached), cooldowns, and active signal fingerprints per business
  const s1Cache = new Set<string>();
  const researchCache = new Set<string>();
  const s2Cache = new Set<string>();
  const cooldownUntilByFp = new Map<string, number>();
  const activeSignalsByBiz = new Map<string, Map<string, OcpSignalRecord>>();
  const srmAlertedSet = new Set<string>();
  const seenGroupKeys = new Set<string>();
  const outageStats = new Map<
    string,
    { rawSignals: Set<string>; groupedKeys: Set<string> }
  >();
  for (const o of clusterOutages) {
    outageStats.set(o.id, { rawSignals: new Set(), groupedKeys: new Set() });
  }

  let totalBusinessDays = 0;
  let checksRun = 0;
  let rawSignalsDetected = 0;
  let uniqueIssuesCreated = 0;
  let groupedFindingsCreated = 0;
  let ongoingSuppressed = 0;
  let snoozedCount = 0;
  let reopenedCount = 0;
  let dismissedCount = 0;
  let resolvedCount = 0;
  let srmEventsDetected = 0;
  let cacheHits = 0;
  let totalRawGroupedMemberSignals = 0;
  const totalModelCalls: ModelCallCounts = { jev: 0, tavily: 0, gemini: 0 };

  const makeTrack = (): PortfolioTrackState => ({
    dailyReviewItems: [],
    dailyInvestigations: [],
    dismissed: 0,
    reopened: 0,
    resolved: 0,
    uniqueIssues: 0,
    modelCalls: { jev: 0, tavily: 0, gemini: 0 },
  });

  const window50 = makeTrack();
  const window250 = makeTrack();
  const dailySeries: DailyAggregatePoint[] = [];

  for (let day = 1; day <= days; day++) {
    const now = new Date(baseStartMs + (day - 1) * 86_400_000);
    const inOperatingWindow = day >= windowStartDay;
    const isWeekend = day % 7 === 6 || day % 7 === 0;
    const weekendFactor = isWeekend ? 0.88 : 1.04;
    const monthlyDriftFactor = 1 + Math.sin((day / 30) * Math.PI) * 0.05;

    const activeOutages = clusterOutages.filter(
      (o) => day >= o.startDay && day <= o.endDay,
    );

    let dayRawSignals = 0;
    let dayNewReviewItems250 = 0;
    let dayNewReviewItems50 = 0;
    let dayOngoingSuppressed = 0;
    let dayInvestigations250 = 0;
    let dayInvestigations50 = 0;
    let dayModelCalls = 0;
    const dayModelCallsBreakdown: ModelCallCounts = { jev: 0, tavily: 0, gemini: 0 };
    const dayActionableRecordsForGrouping: OcpSignalRecord[] = [];
    const dayOutageByBiz = new Map<string, ScheduledClusterOutage>();
    for (const o of activeOutages) {
      for (const bid of o.affectedBusinessIds) {
        dayOutageByBiz.set(bid, o);
      }
    }

    for (const biz of businesses) {
      totalBusinessDays += 1;
      const outage = dayOutageByBiz.get(biz.businessId) ?? null;
      const activeIncident =
        biz.incidents.find((inc) => day >= inc.startDay && day <= inc.endDay) ?? null;
      const activeDeployRegression = biz.deployRegressions.some(
        (dr) => day >= dr.startDay && day <= dr.endDay,
      );
      const hasBenignDeploy = biz.benignDeployDays.includes(day);
      const prevActiveMap = activeSignalsByBiz.get(biz.businessId);
      const hasOpenSignals = Boolean(prevActiveMap && prevActiveMap.size > 0);
      const hasActiveSrmWindow = Boolean(
        biz.experimentSrm &&
          day >= biz.experimentSrm.startDay &&
          day <= biz.experimentSrm.endDay,
      );

      // Deterministic skip: unchanged stable businesses require 0 detector & 0 model calls.
      const needsDetectorRun =
        Boolean(outage) ||
        Boolean(activeIncident) ||
        activeDeployRegression ||
        hasBenignDeploy ||
        hasOpenSignals;

      if (!needsDetectorRun && !hasActiveSrmWindow) {
        continue;
      }

      if (hasActiveSrmWindow && biz.experimentSrm && !srmAlertedSet.has(biz.businessId)) {
        const srm = computeSrmCheck(
          {
            control: biz.experimentSrm.controlExposures,
            treatment: biz.experimentSrm.treatmentExposures,
          },
          {
            control: biz.experimentSrm.expectedControl,
            treatment: biz.experimentSrm.expectedTreatment,
          },
        );
        if (!srm.passed) {
          srmAlertedSet.add(biz.businessId);
          srmEventsDetected += 1;
          dayNewReviewItems250 += 1;
          if (biz.inPortfolio50) dayNewReviewItems50 += 1;
        }
      }

      if (!needsDetectorRun) {
        continue;
      }

      checksRun += 1;
      const bundle = buildDailyBundle({
        biz,
        day,
        now,
        weekendFactor,
        monthlyDriftFactor,
        inClusterOutage: Boolean(outage),
        activeIncident,
        activeDeployRegression,
        hasBenignDeploy,
      });

      const detected = await detectSignalsForBundle({
        orgId,
        businessId: biz.businessId,
        businessName: biz.businessName,
        environmentId: bundle.environmentId,
        cadence: "statistical_performance",
        bundle,
        now,
        businessContext: bundle.businessContext,
      });

      // Filter out purely static blueprint coverage gap alerts from daily operational churn
      // (they are tracked once at onboarding/weekly instrumentation audit, not daily incidents).
      const operationalCandidates = detected.filter(
        (d) => d.category !== "instrumentation_gap",
      );

      dayRawSignals += operationalCandidates.length;
      rawSignalsDetected += operationalCandidates.length;

      const currentFpSet = new Set(operationalCandidates.map((c) => c.fingerprint));

      // Resolve any previously open signals that have cleared today
      if (prevActiveMap && prevActiveMap.size > 0) {
        for (const [fp, rec] of [...prevActiveMap.entries()]) {
          if (!currentFpSet.has(fp)) {
            if (rec.status === "dismissed") {
              prevActiveMap.delete(fp);
              continue;
            }
            await applySignalAction(host.deps, orgId, rec.id, { action: "resolve" }, now);
            prevActiveMap.delete(fp);
            resolvedCount += 1;
            if (inOperatingWindow) {
              window250.resolved += 1;
              if (biz.inPortfolio50) window50.resolved += 1;
            }
          }
        }
      }

      if (operationalCandidates.length === 0) {
        continue;
      }

      // Attach clusterId when part of a shared cluster outage
      const annotatedCandidates = operationalCandidates.map((c) =>
        outage && c.category === "reliability"
          ? { ...c, clusterId: outage.clusterId }
          : c,
      );

      // Capture pre-reconcile status so we only count true transitions into "reopened"
      // (a reopened signal stays status="reopened" across subsequent ongoing days).
      const prevStatusByFp = new Map<string, string>();
      if (prevActiveMap) {
        for (const [fp, prevRec] of prevActiveMap.entries()) {
          prevStatusByFp.set(fp, prevRec.status);
        }
      }

      const reconciled = await reconcileDetectedSignals(
        host.deps,
        orgId,
        annotatedCandidates,
        {
          now,
          notificationPolicy: { suppressInsufficientEvidence: true },
        },
      );

      let bizMap = prevActiveMap;
      if (!bizMap) {
        bizMap = new Map();
        activeSignalsByBiz.set(biz.businessId, bizMap);
      }

      for (const rec of reconciled.records) {
        if (rec.status === "suppressed") {
          ongoingSuppressed += 1;
          dayOngoingSuppressed += 1;
          continue;
        }

        const isNew = rec.isNewIssue;
        const prevStatus = prevStatusByFp.get(rec.fingerprint);
        const isReopened =
          rec.status === "reopened" && prevStatus !== "reopened";
        const cdUntil = cooldownUntilByFp.get(rec.fingerprint) ?? 0;
        const inCooldown = !isReopened && cdUntil > day;

        if (rec.category === "reliability" && outage) {
          const os = outageStats.get(outage.id)!;
          os.rawSignals.add(`${biz.businessId}::${rec.signalCode}`);
          dayActionableRecordsForGrouping.push(rec);
        }

        if (isNew) {
          uniqueIssuesCreated += 1;
          if (inOperatingWindow) {
            window250.uniqueIssues += 1;
            if (biz.inPortfolio50) window50.uniqueIssues += 1;
          }
        }

        // Handle ongoing / snoozed / cooldown suppression
        if (!isNew && !isReopened) {
          ongoingSuppressed += 1;
          dayOngoingSuppressed += 1;
          bizMap.set(rec.fingerprint, rec);
          continue;
        }

        if (inCooldown) {
          ongoingSuppressed += 1;
          dayOngoingSuppressed += 1;
          // Keep previously active record status tracked so a cooldown-suppressed
          // reopened signal doesn't re-trigger isReopened tomorrow.
          bizMap.set(rec.fingerprint, rec);
          continue;
        }

        // New or reopened signal: evaluate System 1 with cache check.
        // Cluster outage signals share cache key by cluster + signalCode so we pay once per cluster wave!
        const s1CacheKey = outage
          ? `cluster::${outage.id}::${rec.signalCode}`
          : `${rec.signalCode}::${rec.evidenceHash.slice(0, 16)}`;

        if (s1Cache.has(s1CacheKey)) {
          cacheHits += 1;
        } else {
          s1Cache.add(s1CacheKey);
          totalModelCalls.jev += 1;
          dayModelCalls += 1;
          dayModelCallsBreakdown.jev += 1;
          if (inOperatingWindow) {
            window250.modelCalls.jev += 1;
            if (biz.inPortfolio50) window50.modelCalls.jev += 1;
          }
        }

        // Cluster-outage members are counted at the group level below (not once per site).
        const isClusterMember = Boolean(outage && rec.category === "reliability");

        if (!isClusterMember) {
          dayNewReviewItems250 += 1;
          if (biz.inPortfolio50) dayNewReviewItems50 += 1;

          const needsInvestigation =
            rec.severity === "critical" ||
            (rec.severity === "high" && rec.investigationEligible);

          if (needsInvestigation) {
            dayInvestigations250 += 1;
            if (biz.inPortfolio50) dayInvestigations50 += 1;

            const rKey = `${rec.signalCode}::${biz.industry}`;
            if (researchCache.has(rKey)) {
              cacheHits += 1;
            } else {
              researchCache.add(rKey);
              totalModelCalls.tavily += 1;
              dayModelCalls += 1;
              dayModelCallsBreakdown.tavily += 1;
              if (inOperatingWindow) {
                window250.modelCalls.tavily += 1;
                if (biz.inPortfolio50) window50.modelCalls.tavily += 1;
              }
            }

            const s2Key = `${rec.signalCode}::${rec.evidenceHash.slice(0, 16)}`;
            if (s2Cache.has(s2Key)) {
              cacheHits += 1;
            } else {
              s2Cache.add(s2Key);
              totalModelCalls.gemini += 1;
              dayModelCalls += 1;
              dayModelCallsBreakdown.gemini += 1;
              if (inOperatingWindow) {
                window250.modelCalls.gemini += 1;
                if (biz.inPortfolio50) window50.modelCalls.gemini += 1;
              }
            }
          }
        }

        // Realistic founder lifecycle actions on non-cluster signals
        if (activeIncident?.kind === "seasonal_false_alarm") {
          await applySignalAction(
            host.deps,
            orgId,
            rec.id,
            { action: "dismiss", reason: "Seasonal fluctuation confirmed benign" },
            now,
          );
          dismissedCount += 1;
          cooldownUntilByFp.set(rec.fingerprint, day + 14);
          if (inOperatingWindow) {
            window250.dismissed += 1;
            if (biz.inPortfolio50) window50.dismissed += 1;
          }
          // Record as dismissed in bizMap so remaining days of this same dismissed
          // seasonal swing stay suppressed unless a genuine material jump occurs.
          bizMap.set(rec.fingerprint, { ...rec, status: "dismissed" });
        } else if (activeIncident?.kind === "cwv" && rec.severity === "medium" && isNew) {
          await applySignalAction(
            host.deps,
            orgId,
            rec.id,
            {
              action: "snooze",
              snoozeUntil: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
            },
            now,
          );
          snoozedCount += 1;
          cooldownUntilByFp.set(rec.fingerprint, day + 7);
          bizMap.set(rec.fingerprint, rec);
        } else if (isReopened) {
          reopenedCount += 1;
          if (inOperatingWindow) {
            window250.reopened += 1;
            if (biz.inPortfolio50) window50.reopened += 1;
          }
          bizMap.set(rec.fingerprint, rec);
        } else {
          bizMap.set(rec.fingerprint, rec);
        }
      }
    }

    // Group simultaneous cross-business signals into single reviewable findings
    let dayGroupedItems = 0;
    if (dayActionableRecordsForGrouping.length >= 2) {
      // Group per clusterId using OCP's real groupSharedBusinessSignals
      const byCluster = new Map<string, OcpSignalRecord[]>();
      for (const rec of dayActionableRecordsForGrouping) {
        const key = rec.clusterId ?? "unclustered";
        const list = byCluster.get(key) ?? [];
        list.push(rec);
        byCluster.set(key, list);
      }

      for (const [clusterId, members] of byCluster.entries()) {
        const groups = await groupSharedBusinessSignals(
          orgId,
          members,
          businessLabels,
          now,
        );
        for (const grp of groups) {
          const scopedKey = `${clusterId}::${grp.groupKey}`;
          const outageMatch = activeOutages.find((o) => o.clusterId === clusterId);
          if (outageMatch) {
            outageStats.get(outageMatch.id)!.groupedKeys.add(scopedKey);
          }

          if (!seenGroupKeys.has(scopedKey)) {
            seenGroupKeys.add(scopedKey);
            groupedFindingsCreated += 1;
            totalRawGroupedMemberSignals += grp.affectedBusinessIds.length;
            dayGroupedItems += 1;
            dayNewReviewItems250 += 1;
            dayInvestigations250 += 1;

            const hasPortfolio50Member = grp.affectedBusinessIds.some(
              (bid) => businessById.get(bid)?.inPortfolio50,
            );
            if (hasPortfolio50Member) {
              dayNewReviewItems50 += 1;
              dayInvestigations50 += 1;
            }

            // One grouped research + System 2 investigation instead of N individual ones
            const rKey = `cluster::${grp.category}::${clusterId}`;
            if (researchCache.has(rKey)) {
              cacheHits += 1;
            } else {
              researchCache.add(rKey);
              totalModelCalls.tavily += 1;
              dayModelCalls += 1;
              dayModelCallsBreakdown.tavily += 1;
              if (inOperatingWindow) {
                window250.modelCalls.tavily += 1;
                if (hasPortfolio50Member) window50.modelCalls.tavily += 1;
              }
            }

            const s2Key = `cluster::${scopedKey}`;
            if (s2Cache.has(s2Key)) {
              cacheHits += 1;
            } else {
              s2Cache.add(s2Key);
              totalModelCalls.gemini += 1;
              dayModelCalls += 1;
              dayModelCallsBreakdown.gemini += 1;
              if (inOperatingWindow) {
                window250.modelCalls.gemini += 1;
                if (hasPortfolio50Member) window50.modelCalls.gemini += 1;
              }
            }
          } else {
            // Ongoing outage day: group already surfaced, suppress repeat alerts
            ongoingSuppressed += grp.affectedBusinessIds.length;
            dayOngoingSuppressed += grp.affectedBusinessIds.length;
          }
        }
      }
    }

    if (inOperatingWindow) {
      window250.dailyReviewItems.push(dayNewReviewItems250);
      window250.dailyInvestigations.push(dayInvestigations250);
      window50.dailyReviewItems.push(dayNewReviewItems50);
      window50.dailyInvestigations.push(dayInvestigations50);
    }

    dailySeries.push({
      day,
      rawSignals: dayRawSignals,
      groupedItems: dayGroupedItems,
      newReviewItems: dayNewReviewItems250,
      ongoingSuppressed: dayOngoingSuppressed,
      modelCalls: dayModelCalls,
    });
  }

  const windowDaysActual = window250.dailyReviewItems.length;
  const finalizeWindow = (
    track: PortfolioTrackState,
    count: number,
  ): OperatingWindowReport => {
    const dailyStats = summarizeDailySeries(track.dailyReviewItems);
    const weeklyStats = summarizeWeekly(track.dailyReviewItems);
    const totalInvestigations = track.dailyInvestigations.reduce((a, b) => a + b, 0);
    const meanInvestigationsPerDay =
      windowDaysActual > 0 ? totalInvestigations / windowDaysActual : 0;
    const humanMinutesPerDayEstimate = round2(
      dailyStats.mean * 3 + meanInvestigationsPerDay * 8,
    );
    const falseAlarmChurnRate =
      dailyStats.total > 0 ? round4(track.dismissed / dailyStats.total) : 0;
    const denomReopen = Math.max(1, track.uniqueIssues + track.reopened);
    const reopenRate = round4(track.reopened / denomReopen);
    const scaleTo30 = windowDaysActual > 0 ? 30 / windowDaysActual : 1;

    return {
      windowStartDay,
      windowEndDay: days,
      businessCount: count,
      dailyReviewItems: dailyStats,
      weeklyDigestItems: weeklyStats,
      humanMinutesPerDayEstimate,
      falseAlarmChurnRate,
      reopenRate,
      investigationsCount: totalInvestigations,
      dismissedCount: track.dismissed,
      reopenedCount: track.reopened,
      resolvedCount: track.resolved,
      modelCalls: track.modelCalls,
      projectedMonthlyCostUsd: computeCostBreakdown(
        track.modelCalls,
        unitCosts,
        scaleTo30,
      ),
    };
  };

  const clusterOutagesDetected: ClusterOutageReport[] = clusterOutages.map((o) => {
    const st = outageStats.get(o.id)!;
    const rawCount = st.rawSignals.size;
    const grpCount = st.groupedKeys.size;
    return {
      id: o.id,
      clusterId: o.clusterId,
      clusterName: o.clusterName,
      startDay: o.startDay,
      endDay: o.endDay,
      rawAffectedBusinesses: o.affectedBusinessIds.length,
      rawSignalsDetected: rawCount,
      groupedFindingCount: grpCount,
      compressionFactor: grpCount > 0 ? round2(rawCount / grpCount) : 0,
      detected: grpCount > 0,
    };
  });

  const totalCalls =
    totalModelCalls.jev + totalModelCalls.tavily + totalModelCalls.gemini;
  const groupingCompressionRatio =
    totalRawGroupedMemberSignals > 0
      ? round4(
          Math.max(
            0,
            (totalRawGroupedMemberSignals - groupedFindingsCreated) /
              totalRawGroupedMemberSignals,
          ),
        )
      : 0;
  const deterministicSkipRatio =
    totalBusinessDays > 0
      ? round4((totalBusinessDays - checksRun) / totalBusinessDays)
      : 0;
  const cacheHitRatio =
    cacheHits + totalCalls > 0
      ? round4(cacheHits / (cacheHits + totalCalls))
      : 0;

  return {
    config: {
      businessCount,
      days,
      seed,
      unitCostsMicroUsd: unitCosts,
    },
    summary90d: {
      totalBusinessDays,
      checksRun,
      rawSignalsDetected,
      uniqueIssuesCreated,
      groupedFindingsCreated,
      ongoingSuppressed,
      snoozedCount,
      reopenedCount,
      dismissedCount,
      resolvedCount,
      srmEventsDetected,
      groupingCompressionRatio,
      deterministicSkipRatio,
      cacheHitRatio,
      modelCalls: totalModelCalls,
      projectedMonthlyCostUsd: computeCostBreakdown(
        totalModelCalls,
        unitCosts,
        30 / days,
      ),
    },
    operatingWindow30d: {
      portfolio50: finalizeWindow(window50, Math.min(50, businessCount)),
      portfolio250: finalizeWindow(window250, businessCount),
    },
    clusterOutagesDetected,
    dailySeries,
    executionMs: Date.now() - startedAt,
  };
}
