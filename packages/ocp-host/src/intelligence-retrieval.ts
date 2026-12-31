import {
  OCP_PROTOCOL_VERSION,
  OcpIntelligenceContextBundleSchema,
  type OcpCwvAggregationKind,
  type OcpIntelligenceContextBundle,
  type OcpMetricDefinition,
  type OcpPeriodMetricsSummary,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  type OcpAuthPolicy,
  type OcpDailyPageMetricRecord,
  type OcpHostDeps,
  type OcpLeadAttributionRecord,
  type OcpSessionRecord,
  type OcpTenantScope,
} from "./adapters.js";
import type { ObservabilityFilters } from "./analytics.js";
import {
  collectDeclaredCapabilities,
  computeBlueprintCoverage,
  computeDataQuality,
  dayString,
  filterEnvironments,
  getCommercialFunnelReport,
  getDeploymentComparisons,
  getExperimentComparisons,
  getFormFrictionReport,
  getPageAndSectionReport,
  round1,
  round3,
  startDayIso,
} from "./analytics-v2.js";
import { getBusinessContext, getLatestEnvironmentBlueprint } from "./blueprints.js";
import { getConfigurableFunnels } from "./funnels.js";

export interface IntelligenceBundleOptions {
  days: 7 | 30 | 90;
  environmentId?: string;
}

const BUNDLE_METRIC_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "pageviewsPct",
    label: "Pageviews period-over-period delta",
    description: "Percentage change in pageviews vs the immediately preceding equal-length window.",
    numerator: "currentPageviews - previousPageviews",
    denominator: "previousPageviews",
    unit: "pct",
  },
  {
    key: "sessionsPct",
    label: "Sessions period-over-period delta",
    description: "Percentage change in sessions vs the immediately preceding equal-length window.",
    numerator: "currentSessions - previousSessions",
    denominator: "previousSessions",
    unit: "pct",
  },
  {
    key: "confirmedLeadsPct",
    label: "Confirmed leads period-over-period delta",
    description: "Percentage change in host-confirmed lead attributions vs the previous equal-length window.",
    numerator: "currentConfirmedLeads - previousConfirmedLeads",
    denominator: "previousConfirmedLeads",
    unit: "pct",
  },
  {
    key: "conversionRatePts",
    label: "Conversion rate delta (percentage points)",
    description: "Difference in confirmed conversion rate between current and previous periods.",
    numerator: "currentConversionRatePct - previousConversionRatePct",
    denominator: "1",
    unit: "pct",
  },
  {
    key: "jsErrorsPct",
    label: "JS errors period-over-period delta",
    description: "Percentage change in client JS errors vs the previous equal-length window.",
    numerator: "currentJsErrors - previousJsErrors",
    denominator: "previousJsErrors",
    unit: "pct",
  },
  {
    key: "lcpMsDelta",
    label: "LCP delta (ms)",
    description: "Difference in average LCP milliseconds between current and previous periods.",
    numerator: "currentLcpMs - previousLcpMs",
    denominator: "1",
    unit: "ms",
  },
];

function pctDelta(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return round1(((current - previous) / previous) * 100);
}

function summarizePeriod(
  fromDay: string,
  toDay: string,
  windowDays: number,
  pages: readonly OcpDailyPageMetricRecord[],
  sessions: readonly OcpSessionRecord[],
  attrs: readonly OcpLeadAttributionRecord[],
): OcpPeriodMetricsSummary & { jsErrors: number } {
  let pageviews = 0;
  let metricSessions = 0;
  let conversionIntents = 0;
  let exits = 0;
  let maxScrollSum = 0;
  let jsErrors = 0;
  let failedRequests = 0;
  let lcpSumMs = 0;
  let lcpCount = 0;
  let inpSumMs = 0;
  let inpCount = 0;
  let clsSumMilli = 0;
  let clsCount = 0;

  for (const p of pages) {
    pageviews += p.pageviews;
    metricSessions += p.sessions;
    conversionIntents += p.callClicks + p.whatsappClicks + p.bookingClicks + p.formStarts;
    exits += p.exits;
    maxScrollSum += p.maxScrollSum;
    jsErrors += p.jsErrors;
    failedRequests += p.failedRequests;
    lcpSumMs += p.lcpSumMs;
    lcpCount += p.lcpCount;
    inpSumMs += p.inpSumMs;
    inpCount += p.inpCount;
    clsSumMilli += p.clsSumMilli;
    clsCount += p.clsCount;
  }

  const sessionCount = sessions.length > 0 ? sessions.length : metricSessions;
  const avgActiveTimeMs =
    sessions.length > 0
      ? Math.round(sessions.reduce((sum, s) => sum + s.activeTimeMs, 0) / sessions.length)
      : null;
  const avgMaxScrollPct =
    exits > 0
      ? Math.min(100, Math.max(0, Math.round(maxScrollSum / exits)))
      : sessions.length > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(sessions.reduce((sum, s) => sum + s.maxScrollPct, 0) / sessions.length),
            ),
          )
        : null;

  const lcpAvgMs = lcpCount > 0 ? Math.round(lcpSumMs / lcpCount) : null;
  const inpAvgMs = inpCount > 0 ? Math.round(inpSumMs / inpCount) : null;
  const clsAvg = clsCount > 0 ? round3(clsSumMilli / clsCount / 1000) : null;
  const cwvAggregation: OcpCwvAggregationKind =
    lcpCount > 0 || inpCount > 0 || clsCount > 0 ? "weighted_daily_mean" : "unavailable";

  return {
    from: fromDay,
    to: toDay,
    windowDays,
    sessions: sessionCount,
    pageviews,
    conversionIntents,
    confirmedConversions: attrs.length,
    avgActiveTimeMs,
    avgMaxScrollPct,
    clientErrors: jsErrors + failedRequests,
    jsErrors,
    lcpP75Ms: null,
    inpP75Ms: null,
    clsP75: null,
    lcpAvgMs,
    inpAvgMs,
    clsAvg,
    cwvAggregation,
  };
}

/**
 * Assembles a compact, deterministic, Phase-05-ready intelligence context bundle.
 * Strictly aggregated — contains ZERO raw event payloads, ZERO visitor PII, and ZERO LLM calls.
 */
export async function getIntelligenceContextBundle(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  opts: IntelligenceBundleOptions,
  policy: Pick<OcpAuthPolicy, "canReadFinance"> = {},
): Promise<OcpIntelligenceContextBundle> {
  const canSeeFinance = Boolean(policy.canReadFinance);
  const now = (deps.clock ?? defaultOcpClock).now();
  const windowDays = opts.days;
  const filters: ObservabilityFilters = {
    days: windowDays,
    ...(opts.environmentId ? { environmentId: opts.environmentId } : {}),
  };

  const currFromDay = startDayIso(windowDays, now);
  const currToDay = dayString(now);
  const prevEndDate = new Date(now.getTime() - windowDays * 86_400_000);
  const prevFromDay = startDayIso(windowDays, prevEndDate);
  const prevToDay = dayString(prevEndDate);
  const currStartMs = now.getTime() - windowDays * 86_400_000;
  const prevStartDate = new Date(now.getTime() - windowDays * 2 * 86_400_000);

  const [
    envRows,
    allPageRows,
    allSessions,
    allAttrs,
    rawSummary,
    funnelsReport,
    pageSectionReport,
    formFrictionReport,
    deploymentsReport,
    experimentsReport,
    commercialReport,
    businessContext,
  ] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyPageMetrics(scope, prevFromDay),
    deps.storage.listSessions(scope, prevStartDate),
    deps.storage.listLeadAttributions(scope, prevStartDate),
    deps.storage.listRawEventsSummary(scope, new Date(currStartMs)),
    getConfigurableFunnels(deps, scope, filters),
    getPageAndSectionReport(deps, scope, filters),
    getFormFrictionReport(deps, scope, filters),
    getDeploymentComparisons(deps, scope, filters),
    getExperimentComparisons(deps, scope, filters, { canReadFinance: canSeeFinance }),
    getCommercialFunnelReport(deps, scope, filters, { canReadFinance: canSeeFinance }),
    getBusinessContext(deps, scope, opts.environmentId ?? null),
  ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const primaryEnv = targetEnvs[0] ?? null;
  const capabilities = collectDeclaredCapabilities(targetEnvs);
  const latestBp = primaryEnv ? await getLatestEnvironmentBlueprint(deps, primaryEnv.id) : null;

  const envMatches = (envId: string | null) =>
    !opts.environmentId || envId === opts.environmentId;

  const currPages = allPageRows.filter(
    (p) => envMatches(p.environmentId) && p.day >= currFromDay && p.day <= currToDay,
  );
  const prevPages = allPageRows.filter(
    (p) => envMatches(p.environmentId) && p.day >= prevFromDay && p.day <= prevToDay,
  );

  const currSessions = allSessions.filter(
    (s) => envMatches(s.environmentId) && s.startedAt.getTime() >= currStartMs,
  );
  const prevSessions = allSessions.filter(
    (s) =>
      envMatches(s.environmentId) &&
      s.startedAt.getTime() >= prevStartDate.getTime() &&
      s.startedAt.getTime() < currStartMs,
  );

  const currAttrs = allAttrs.filter(
    (a) => envMatches(a.environmentId) && a.submittedAt.getTime() >= currStartMs,
  );
  const prevAttrs = allAttrs.filter(
    (a) =>
      envMatches(a.environmentId) &&
      a.submittedAt.getTime() >= prevStartDate.getTime() &&
      a.submittedAt.getTime() < currStartMs,
  );

  const currSummary = summarizePeriod(currFromDay, currToDay, windowDays, currPages, currSessions, currAttrs);
  const prevSummary = summarizePeriod(prevFromDay, prevToDay, windowDays, prevPages, prevSessions, prevAttrs);

  const currConvRate =
    currSummary.sessions > 0
      ? round1((currSummary.confirmedConversions / currSummary.sessions) * 100)
      : null;
  const prevConvRate =
    prevSummary.sessions > 0
      ? round1((prevSummary.confirmedConversions / prevSummary.sessions) * 100)
      : null;

  const deltas: Record<string, number | null> = {
    pageviewsPct: pctDelta(currSummary.pageviews, prevSummary.pageviews),
    sessionsPct: pctDelta(currSummary.sessions, prevSummary.sessions),
    confirmedLeadsPct: pctDelta(currSummary.confirmedConversions, prevSummary.confirmedConversions),
    conversionRatePts:
      currConvRate !== null && prevConvRate !== null
        ? round1(currConvRate - prevConvRate)
        : null,
    jsErrorsPct: pctDelta(currSummary.jsErrors, prevSummary.jsErrors),
    lcpMsDelta:
      currSummary.lcpAvgMs !== null &&
      currSummary.lcpAvgMs !== undefined &&
      prevSummary.lcpAvgMs !== null &&
      prevSummary.lcpAvgMs !== undefined
        ? currSummary.lcpAvgMs - prevSummary.lcpAvgMs
        : null,
  };

  const { jsErrors: _currJs, ...period } = currSummary;
  const { jsErrors: _prevJs, ...previousPeriod } = prevSummary;

  const blueprintCoverage = computeBlueprintCoverage(latestBp?.summary ?? null);
  const lastEventTimestamps = targetEnvs
    .map((e) => (e.lastEventAt ? e.lastEventAt.getTime() : null))
    .filter((ts): ts is number => ts !== null && Number.isFinite(ts));
  const freshnessAgeMinutes =
    lastEventTimestamps.length > 0
      ? Math.max(0, round1((now.getTime() - Math.max(...lastEventTimestamps)) / 60_000))
      : null;

  const metricPrecisionNotes: string[] = [
    "Duplicate event drop counts are not persisted in daily rollups.",
  ];
  if (
    period.cwvAggregation === "weighted_daily_mean" ||
    previousPeriod.cwvAggregation === "weighted_daily_mean"
  ) {
    metricPrecisionNotes.push(
      "Core Web Vitals are weighted daily means derived from daily sum/count rollups, not measured p75 percentiles.",
    );
  }
  if (blueprintCoverage.coverageLevel === "missing") {
    metricPrecisionNotes.push("No Site Blueprint has been uploaded for this environment.");
  } else if (
    blueprintCoverage.coverageLevel === "minimal" ||
    blueprintCoverage.coverageLevel === "partial"
  ) {
    metricPrecisionNotes.push(
      `Blueprint coverage is ${blueprintCoverage.coverageLevel} (${blueprintCoverage.sectionCount} sections, ${blueprintCoverage.interactionCount} interactions, ${blueprintCoverage.funnelCount} funnels declared across ${blueprintCoverage.pageCount} pages).`,
    );
  }

  const dataQuality = computeDataQuality({
    sampleSize: period.sessions > 0 ? period.sessions : period.pageviews,
    windowDays,
    instrumentedCapabilities: capabilities,
    requiredCapabilities: [
      "observability.traffic",
      "observability.engagement",
      "observability.events",
    ],
    lateEventsCount: rawSummary.lateCount,
    duplicateEventsCount: null,
    cwvAggregationKind: period.cwvAggregation ?? "unavailable",
    blueprintCoverage,
    freshnessAgeMinutes,
    metricPrecisionNotes,
  });

  const bundle = {
    schemaVersion: OCP_PROTOCOL_VERSION,
    generatedAt: now.toISOString(),
    ...(opts.environmentId ? { environmentId: opts.environmentId } : primaryEnv ? { environmentId: primaryEnv.id } : {}),
    ...(targetEnvs.length === 1 && targetEnvs[0] ? { siteKey: targetEnvs[0].siteKey } : {}),
    period,
    previousPeriod,
    deltas,
    dataQuality,
    funnels: funnelsReport.funnels.slice(0, 5),
    topPages: pageSectionReport.pages.slice(0, 15).map((p) => ({
      path: p.path,
      pageviews: p.pageviews,
      sessions: p.sessions,
      avgActiveTimeMs: null,
      avgMaxScrollPct: p.avgScrollPct,
      conversionIntents: p.intentClicks,
      confirmedConversions: p.confirmedLeads,
      exitRatePct: p.exitRatePct,
    })),
    topSections: pageSectionReport.sections.slice(0, 20).map((s) => ({
      path: s.path,
      sectionId: s.sectionId,
      views: s.views,
      avgActiveViewMs: s.avgActiveViewMs,
      exitAfterCount: s.exitAfterCount,
      ctaClicks: s.ctaClicks,
    })),
    formFriction: formFrictionReport.items.slice(0, 10),
    deployments: deploymentsReport.deployments.slice(0, 5),
    experiments: experimentsReport.experiments.slice(0, 10),
    blueprintSummary: latestBp?.summary ?? null,
    businessContext: businessContext ?? null,
    commercialOutcomes: {
      windowDays: commercialReport.windowDays,
      stages: commercialReport.stages,
      attributedLeads: commercialReport.attributedLeads,
      wonCount: commercialReport.wonCount,
      wonRevenueCents: canSeeFinance ? commercialReport.wonRevenueCents : null,
      revenueVisible: canSeeFinance,
      metricDefinitions: commercialReport.metricDefinitions,
      dataQuality: commercialReport.dataQuality,
    },
    revenueVisible: canSeeFinance,
    metricDefinitions: BUNDLE_METRIC_DEFINITIONS,
  };

  return OcpIntelligenceContextBundleSchema.parse(bundle);
}
