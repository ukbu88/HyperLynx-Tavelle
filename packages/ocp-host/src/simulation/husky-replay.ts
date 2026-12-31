import type { OcpIntelligenceContextBundle } from "@hyperlynx/ocp-contracts";
import { createMemoryOcpHost } from "../memory-storage.js";
import { detectSignalsForBundle } from "../signals/detectors.js";
import { recordLeadAttribution } from "../attribution.js";
import { evaluateDecisionOutcome } from "../experiments/evaluation.js";

/**
 * Track 09E: Husky Tech Repairs 90-day synthetic/anonymised historical replay
 * comparing the current sparse 2-section Blueprint against an expanded 8-section
 * target Blueprint using real OCP `detectSignalsForBundle`, attribution, and
 * delayed-outcome evaluation logic.
 *
 * Pure TypeScript, zero runtime-specific imports (no Node fs/http/crypto).
 * Uses a deterministic Mulberry32 PRNG so every replay is 100% reproducible.
 */

export interface RunHuskyTechHistoricalReplayOptions {
  days?: number;
  seed?: number;
}

export interface HuskyBlueprintConfigSummary {
  configId: "sparse2Section" | "expanded8Section";
  label: string;
  blueprintCoverage: {
    pageCount: number;
    sectionCount: number;
    interactionCount: number;
    funnelCount: number;
    coverageLevel: "partial" | "complete";
  };
  checkpointsEvaluated: number;
  totalSignalsEmitted: number;
  outageCaught: boolean;
  outageSignalCodes: string[];
  outageFirstDetectedDay: number | null;
  benignDeploySuppressed: boolean;
  weekendNoiseSuppressed: boolean;
  oneDayCwvNoiseSuppressed: boolean;
  mobileFormFrictionCaught: boolean;
  mobileFormFrictionSignalCodes: string[];
  mobileFormFrictionFirstDetectedDay: number | null;
  instrumentationGapWarningsEmitted: number;
  falsePositives: Array<{ day: number; signalCode: string; reason: string }>;
  missedSignals: string[];
  signalCodeCounts: Record<string, number>;
}

export interface HuskyCheckpointSnapshot {
  day: number;
  windowSessions30d: number;
  prevWindowSessions30d: number;
  windowErrors30d: number;
  windowLcpWeightedMeanMs: number;
  sparseSignals: string[];
  expandedSignals: string[];
}

export interface HuskyAttributionAndDelayedOutcomeCheck {
  delayedOutcomePendingDays: number;
  delayedEvaluationVerdict: string;
  delayedOutcomeHonest: boolean;
  missingAttributionConversionPath: string | null;
  missingAttributionEntryPath: string | null;
  missingAttributionEventPath: string | null;
  neverFabricatedBookRoute: boolean;
}

export interface HuskyReplayReport {
  profile: {
    businessName: string;
    industry: "local_repair";
    days: number;
    seed: number;
    weekdaySessionsRange: [number, number];
    delayedRepairCompletionDays: number;
    injectedEvents: {
      bookingOutageDays: [number, number];
      benignThemeDeployDay: number;
      minorOneDayCwvDay: number;
      mobileFormFrictionDays: [number, number];
      holidaySeasonalityDays: [number, number];
    };
  };
  comparison: {
    sparse2Section: HuskyBlueprintConfigSummary;
    expanded8Section: HuskyBlueprintConfigSummary;
  };
  attributionAndDelayedOutcomeCheck: HuskyAttributionAndDelayedOutcomeCheck;
  checkpointSeries: HuskyCheckpointSnapshot[];
  phase10Recommendations: string[];
}

interface DailyHuskyRecord {
  day: number;
  isWeekend: boolean;
  isHoliday: boolean;
  sessions: number;
  pageviews: number;
  conversionIntents: number;
  confirmedBookings: number;
  clientErrors: number;
  lcpAvgMs: number;
  inpAvgMs: number;
  clsAvg: number;
  mobileFormStarts: number;
  mobileFormSubmitAttempts: number;
  mobileFormAbandons: number;
  mobileFormValidationErrors: number;
  bookingOutageActive: boolean;
  mobileFrictionActive: boolean;
  oneDayCwvBlip: boolean;
}

const DEFAULT_DAYS = 90;
const DEFAULT_SEED = 20260905;

const ALL_CAPABILITIES = [
  "observability.traffic",
  "observability.engagement",
  "observability.events",
  "observability.health",
  "context.blueprint",
] as const;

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

function intBetween(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function pctDelta(curr: number, prev: number): number | null {
  if (!Number.isFinite(prev) || prev <= 0) return null;
  return round1(((curr - prev) / prev) * 100);
}

function generateHuskyDailySeries(
  days: number,
  rng: () => number,
): DailyHuskyRecord[] {
  const out: DailyHuskyRecord[] = [];
  for (let day = 1; day <= days; day++) {
    const dow = (day - 1) % 7; // 0=Mon..6=Sun
    const isWeekend = dow === 5 || dow === 6;
    const isHoliday = day >= 18 && day <= 20;
    const bookingOutageActive = day >= 32 && day <= 35;
    const oneDayCwvBlip = day === 64;
    const mobileFrictionActive = day >= 72 && day <= 82;

    // Realistic sparse weekday traffic (~18-45 sessions/day); lower on weekends/holidays
    let sessions = isWeekend
      ? intBetween(rng, 12, 24)
      : intBetween(rng, 20, 44);
    if (isHoliday) {
      sessions = Math.max(8, Math.round(sessions * 0.65));
    }

    const pageviews = Math.round(sessions * (2.1 + rng() * 0.5));
    let clientErrors = rng() < 0.16 ? 1 : 0;
    let lcpAvgMs = intBetween(rng, 1780, 2120);
    let inpAvgMs = intBetween(rng, 85, 118);
    let clsAvg = round1(0.03 + rng() * 0.02);

    const mobileShare = 0.64;
    const baseBookingRate = isWeekend ? 0.045 : 0.068;
    let confirmedBookings = Math.max(
      0,
      Math.round(sessions * baseBookingRate + (rng() - 0.5) * 0.9),
    );
    let conversionIntents = Math.max(
      confirmedBookings,
      Math.round(sessions * 0.13),
    );

    let mobileFormStarts = Math.max(
      1,
      Math.round(sessions * mobileShare * 0.12),
    );
    let mobileFormAbandons = Math.round(mobileFormStarts * 0.28);
    let mobileFormValidationErrors = Math.round(mobileFormStarts * 0.08);
    let mobileFormSubmitAttempts = Math.max(
      0,
      mobileFormStarts - mobileFormAbandons,
    );

    if (bookingOutageActive) {
      // 4-day booking-form outage: heavy client JS errors + zero confirmed bookings
      clientErrors = intBetween(rng, 14, 19);
      confirmedBookings = 0;
      mobileFormStarts = Math.max(2, Math.round(sessions * mobileShare * 0.14));
      mobileFormAbandons = mobileFormStarts;
      mobileFormSubmitAttempts = 1;
      mobileFormValidationErrors = 0;
    }

    if (oneDayCwvBlip) {
      // Brief 1-day LCP spike (averages cleanly across a 30-day weighted daily mean)
      lcpAvgMs = 3450;
    }

    if (mobileFrictionActive) {
      // Gradual mobile booking-form friction degradation (Days 72..82)
      const ramp = (day - 72) / 10; // 0.0 -> 1.0
      mobileFormStarts = Math.max(
        2,
        Math.round(sessions * mobileShare * 0.14),
      );
      const abandonShare = 0.58 + ramp * 0.24; // 58% -> 82%
      const valErrShare = 0.32 + ramp * 0.22; // 32% -> 54%
      mobileFormAbandons = Math.min(
        mobileFormStarts,
        Math.round(mobileFormStarts * abandonShare),
      );
      mobileFormValidationErrors = Math.round(mobileFormStarts * valErrShare);
      mobileFormSubmitAttempts = Math.max(
        0,
        mobileFormStarts - mobileFormAbandons,
      );
      // Slight conversion dip on mobile only; site-wide desktop bookings cushion total
      confirmedBookings = Math.max(0, confirmedBookings - (ramp > 0.5 ? 1 : 0));
    }

    out.push({
      day,
      isWeekend,
      isHoliday,
      sessions,
      pageviews,
      conversionIntents,
      confirmedBookings,
      clientErrors,
      lcpAvgMs,
      inpAvgMs,
      clsAvg,
      mobileFormStarts,
      mobileFormSubmitAttempts,
      mobileFormAbandons,
      mobileFormValidationErrors,
      bookingOutageActive,
      mobileFrictionActive,
      oneDayCwvBlip,
    });
  }
  return out;
}

function aggregateWindow(slice: readonly DailyHuskyRecord[]) {
  let sessions = 0;
  let pageviews = 0;
  let conversionIntents = 0;
  let confirmedConversions = 0;
  let clientErrors = 0;
  let lcpWeighted = 0;
  let inpWeighted = 0;
  let clsWeighted = 0;
  let mobileFormStarts = 0;
  let mobileFormSubmitAttempts = 0;
  let mobileFormAbandons = 0;
  let mobileFormValidationErrors = 0;
  let outageDays = 0;
  let mobileFrictionDays = 0;

  for (const d of slice) {
    sessions += d.sessions;
    pageviews += d.pageviews;
    conversionIntents += d.conversionIntents;
    confirmedConversions += d.confirmedBookings;
    clientErrors += d.clientErrors;
    lcpWeighted += d.lcpAvgMs * d.sessions;
    inpWeighted += d.inpAvgMs * d.sessions;
    clsWeighted += d.clsAvg * d.sessions;
    mobileFormStarts += d.mobileFormStarts;
    mobileFormSubmitAttempts += d.mobileFormSubmitAttempts;
    mobileFormAbandons += d.mobileFormAbandons;
    mobileFormValidationErrors += d.mobileFormValidationErrors;
    if (d.bookingOutageActive) outageDays += 1;
    if (d.mobileFrictionActive) mobileFrictionDays += 1;
  }

  return {
    sessions,
    pageviews,
    conversionIntents,
    confirmedConversions,
    clientErrors,
    lcpAvgMs: sessions > 0 ? Math.round(lcpWeighted / sessions) : 0,
    inpAvgMs: sessions > 0 ? Math.round(inpWeighted / sessions) : 0,
    clsAvg: sessions > 0 ? round1((clsWeighted / sessions) * 100) / 100 : 0,
    mobileFormStarts,
    mobileFormSubmitAttempts,
    mobileFormAbandons,
    mobileFormValidationErrors,
    outageDays,
    mobileFrictionDays,
  };
}

function buildHuskyBundle(opts: {
  series: readonly DailyHuskyRecord[];
  endDay: number;
  baseStartMs: number;
  config: "sparse2Section" | "expanded8Section";
}): OcpIntelligenceContextBundle {
  const { series, endDay, baseStartMs, config } = opts;
  const currStart = Math.max(1, endDay - 29);
  const currSlice = series.slice(currStart - 1, endDay);
  const prevEnd = currStart - 1;
  const prevStart = Math.max(1, prevEnd - 29);
  const prevSlice =
    prevEnd >= 1
      ? series.slice(prevStart - 1, prevEnd)
      : series.slice(0, Math.min(30, series.length));

  const currAgg = aggregateWindow(currSlice);
  const prevAggRaw = aggregateWindow(prevSlice);
  // Normalize prior period to equivalent 30-day scale if shorter at start of history
  const prevScale = prevSlice.length > 0 ? currSlice.length / prevSlice.length : 1;
  const prevSessions = Math.round(prevAggRaw.sessions * prevScale);
  const prevPageviews = Math.round(prevAggRaw.pageviews * prevScale);
  const prevConfirmed = Math.round(prevAggRaw.confirmedConversions * prevScale);
  const prevErrors = Math.max(1, Math.round(prevAggRaw.clientErrors * prevScale));

  const now = new Date(baseStartMs + (endDay - 1) * 86_400_000);
  const to = now.toISOString();
  const from = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const prevFrom = new Date(now.getTime() - 60 * 86_400_000).toISOString();

  // Benign theme/CSS deploy on Day 50 (visible in windows Day 50..65)
  const includeBenignDeploy = endDay >= 50 && endDay <= 65;
  const deployments: OcpIntelligenceContextBundle["deployments"] = includeBenignDeploy
    ? [
        {
          deploymentId: "dep_husky_theme_v1_4",
          appVersion: "1.4.0",
          gitSha: "4444444444444444444444444444444444444444",
          firstSeenAt: new Date(baseStartMs + 49 * 86_400_000).toISOString(),
          lastSeenAt: to,
          sessions: Math.max(30, Math.round(currAgg.sessions * 0.35)),
          pageviews: Math.max(60, Math.round(currAgg.pageviews * 0.35)),
          conversionIntents: Math.round(currAgg.conversionIntents * 0.35),
          confirmedConversions: Math.max(
            4,
            Math.round(currAgg.confirmedConversions * 0.35),
          ),
          conversionRatePct:
            currAgg.sessions > 0
              ? round1((currAgg.confirmedConversions / currAgg.sessions) * 100)
              : 0,
          avgActiveTimeMs: 44_000,
          avgMaxScrollPct: 69,
          clientErrors: 0,
          lcpP75Ms: null,
          inpP75Ms: null,
          clsP75: null,
          lcpAvgMs: currAgg.lcpAvgMs + 35,
          inpAvgMs: 98,
          clsAvg: 0.04,
          cwvAggregation: "weighted_daily_mean",
        },
        {
          deploymentId: "dep_husky_theme_v1_3",
          appVersion: "1.3.0",
          gitSha: "3333333333333333333333333333333333333333",
          firstSeenAt: from,
          lastSeenAt: new Date(baseStartMs + 48 * 86_400_000).toISOString(),
          sessions: Math.max(60, Math.round(currAgg.sessions * 0.65)),
          pageviews: Math.max(120, Math.round(currAgg.pageviews * 0.65)),
          conversionIntents: Math.round(currAgg.conversionIntents * 0.65),
          confirmedConversions: Math.max(
            8,
            Math.round(currAgg.confirmedConversions * 0.65),
          ),
          conversionRatePct:
            currAgg.sessions > 0
              ? round1((currAgg.confirmedConversions / currAgg.sessions) * 100)
              : 0,
          avgActiveTimeMs: 43_000,
          avgMaxScrollPct: 68,
          clientErrors: 1,
          lcpP75Ms: null,
          inpP75Ms: null,
          clsP75: null,
          lcpAvgMs: currAgg.lcpAvgMs,
          inpAvgMs: 95,
          clsAvg: 0.04,
          cwvAggregation: "weighted_daily_mean",
        },
      ]
    : [];

  // Key structural difference between sparse 2-section vs expanded 8-section Blueprint:
  // - sparse2Section declares only 2 sections & 2 interactions, lacking mobile booking
  //   form field-level instrumentation (`formFriction` stays empty when only generic
  //   pageview + basic submit events are declared).
  // - expanded8Section declares 8 sections & 9 interactions, including the mobile
  //   repair-booking form with field-level drop-off and validation-error tracking.
  const isExpanded = config === "expanded8Section";
  const formFriction: OcpIntelligenceContextBundle["formFriction"] = [];
  if (isExpanded && currAgg.mobileFormStarts >= 10) {
    // Use the recent 14-day mobile form slice when available so gradual degradation
    // Days 72-82 isn't diluted across calm earlier weeks.
    const recentSlice = series.slice(Math.max(0, endDay - 14), endDay);
    const recentAgg = aggregateWindow(recentSlice);
    if (recentAgg.mobileFormStarts >= 10) {
      const abandonPct = round1(
        (recentAgg.mobileFormAbandons / recentAgg.mobileFormStarts) * 100,
      );
      const convCount = Math.max(
        0,
        recentAgg.mobileFormStarts - recentAgg.mobileFormAbandons,
      );
      formFriction.push({
        formId: "mobile-repair-booking-form",
        path: "/book",
        sectionId: "booking-form-mobile",
        starts: recentAgg.mobileFormStarts,
        submitAttempts: recentAgg.mobileFormSubmitAttempts,
        validationErrors: recentAgg.mobileFormValidationErrors,
        abandons: recentAgg.mobileFormAbandons,
        confirmedConversions: convCount,
        startToSubmitRatePct: round1(
          (recentAgg.mobileFormSubmitAttempts / recentAgg.mobileFormStarts) * 100,
        ),
        startToConversionRatePct: round1(
          (convCount / recentAgg.mobileFormStarts) * 100,
        ),
        abandonRatePct: abandonPct,
        avgErrorCount: round1(
          recentAgg.mobileFormValidationErrors / recentAgg.mobileFormStarts,
        ),
        topDropOffFields: [
          {
            field: "phone",
            count: Math.round(recentAgg.mobileFormAbandons * 0.48),
          },
          {
            field: "device_model",
            count: Math.round(recentAgg.mobileFormAbandons * 0.34),
          },
        ],
        topErrorFields: [
          {
            field: "phone",
            count: Math.round(recentAgg.mobileFormValidationErrors * 0.62),
          },
        ],
      });
    }
  }

  return {
    schemaVersion: "2026-03",
    generatedAt: to,
    environmentId: "env_husky_prod",
    siteKey: "ocp_site_husky_tech",
    period: {
      from,
      to,
      windowDays: 30,
      sessions: currAgg.sessions,
      pageviews: currAgg.pageviews,
      conversionIntents: currAgg.conversionIntents,
      confirmedConversions: currAgg.confirmedConversions,
      avgActiveTimeMs: 43_000,
      avgMaxScrollPct: 68,
      clientErrors: currAgg.clientErrors,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: currAgg.lcpAvgMs,
      inpAvgMs: currAgg.inpAvgMs,
      clsAvg: currAgg.clsAvg,
      cwvAggregation: "weighted_daily_mean",
    },
    previousPeriod: {
      from: prevFrom,
      to: from,
      windowDays: 30,
      sessions: prevSessions,
      pageviews: prevPageviews,
      conversionIntents: Math.round(prevAggRaw.conversionIntents * prevScale),
      confirmedConversions: prevConfirmed,
      avgActiveTimeMs: 43_000,
      avgMaxScrollPct: 68,
      clientErrors: prevErrors,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: prevAggRaw.lcpAvgMs,
      inpAvgMs: prevAggRaw.inpAvgMs,
      clsAvg: prevAggRaw.clsAvg,
      cwvAggregation: "weighted_daily_mean",
    },
    deltas: {
      sessionsPct: pctDelta(currAgg.sessions, prevSessions),
      pageviewsPct: pctDelta(currAgg.pageviews, prevPageviews),
      confirmedLeadsPct: pctDelta(currAgg.confirmedConversions, prevConfirmed),
    },
    dataQuality: {
      sampleSize: currAgg.sessions,
      windowDays: 30,
      status: currAgg.sessions < 30 ? "low_sample" : "sufficient",
      instrumentedCapabilities: [...ALL_CAPABILITIES],
      missingCapabilities: [],
      lateEventsCount: 0,
      duplicateEventsCount: null,
      cwvAggregationKind: "weighted_daily_mean",
      blueprintCoverage: isExpanded
        ? {
            pageCount: 28,
            sectionCount: 8,
            interactionCount: 9,
            funnelCount: 2,
            coverageLevel: "complete",
          }
        : {
            pageCount: 28,
            sectionCount: 2,
            interactionCount: 2,
            funnelCount: 2,
            coverageLevel: "partial",
          },
      freshnessAgeMinutes: 12,
    },
    funnels: [],
    topPages: [],
    topSections: [],
    formFriction,
    deployments,
    experiments: [],
    blueprintSummary: null,
    businessContext: {
      industry: "local_repair",
      commercialObjectives: [
        {
          id: "obj_bookings",
          title: "Increase confirmed phone and laptop repair bookings",
          priority: "primary",
          targetMetric: "confirmedConversions",
        },
      ],
      targetAudiences: [
        {
          id: "aud_local_device",
          name: "Local consumers needing urgent device repair",
        },
      ],
      offerings: [
        { id: "off_screen", name: "Phone screen repair" },
        { id: "off_battery", name: "Battery replacement" },
        { id: "off_laptop", name: "Laptop diagnostics" },
      ],
      primaryConversions: ["Confirmed repair booking"],
      secondaryConversions: ["Enquiry submitted"],
      geographicMarkets: ["GB"],
      brandPrinciples: [],
      messagingPrinciples: [],
      successMetrics: [{ name: "confirmedConversions" }],
      competitorReferences: [],
    },
    commercialOutcomes: null,
    revenueVisible: false,
    metricDefinitions: [],
  };
}

function buildCheckpoints(days: number): number[] {
  const set = new Set<number>();
  const start = Math.min(30, days);
  for (let d = start; d <= days; d += 3) {
    set.add(d);
  }
  // Ensure exact key event days are always inspected
  for (const keyDay of [35, 50, 64, 82, days]) {
    if (keyDay >= start && keyDay <= days) {
      set.add(keyDay);
    }
  }
  return [...set].sort((a, b) => a - b);
}

async function runAttributionAndDelayedOutcomeCheck(): Promise<HuskyAttributionAndDelayedOutcomeCheck> {
  const { host, storage } = createMemoryOcpHost();
  const orgId = "org_husky_replay";
  const businessId = "biz_husky_tech";
  const now = new Date("2026-07-01T12:00:00.000Z");

  const env = await host.environments.create(
    { orgId, businessId },
    {
      appId: "husky-tech-web",
      name: "Husky Tech Repairs",
      kind: "web_app",
      platform: "ocp",
      environment: "production",
      origin: "https://huskytech.example.test",
      appVersion: "1.4.0",
      sdkVersion: "0.6.0",
      capabilities: [...ALL_CAPABILITIES],
    },
  );

  // 1. Delayed 14-day repair completion outcome check
  const delayedEval = await evaluateDecisionOutcome(host.deps, orgId, {
    decisionId: "dec_husky_booking_ux",
    businessId,
    windowDays: 14,
    beforeMetrics: { confirmedConversions: 28 },
    afterMetrics: { confirmedConversions: 35 },
    primaryMetricKey: "confirmedConversions",
    delayedOutcomesPending: true,
    now,
  });

  // 2. Missing attribution check: no landingPage, no ocpAttribution -> must NOT fabricate "/book"
  const extRef = "husky_missing_attr_001";
  await recordLeadAttribution(host.deps, {
    orgId,
    businessId,
    clientId: "cli_husky_anon_1",
    externalReference: extRef,
    leadKind: "booking_request",
    landingPage: null,
    ocpAttribution: null,
    submittedAt: now.toISOString(),
  });

  const storedAttr = await storage.getLeadAttributionByExternalRef(
    { orgId, businessId },
    extRef,
  );
  const rawEvents = storage.getRawEvents();
  const emittedEvent = rawEvents.find(
    (e) => e.environmentId === env.environment.id && e.eventType === "conversion_confirmed",
  );
  const emittedPath = emittedEvent?.path ?? null;

  const neverFabricatedBookRoute =
    storedAttr?.conversionPath !== "/book" &&
    storedAttr?.entryPath !== "/book" &&
    emittedPath !== "/book";

  return {
    delayedOutcomePendingDays: 14,
    delayedEvaluationVerdict: delayedEval.verdict,
    delayedOutcomeHonest:
      delayedEval.verdict === "insufficient_evidence" &&
      delayedEval.delayedOutcomesPending === true,
    missingAttributionConversionPath: storedAttr?.conversionPath ?? null,
    missingAttributionEntryPath: storedAttr?.entryPath ?? null,
    missingAttributionEventPath: emittedPath,
    neverFabricatedBookRoute,
  };
}

export async function runHuskyTechHistoricalReplay(
  opts?: RunHuskyTechHistoricalReplayOptions,
): Promise<HuskyReplayReport> {
  const days = Math.max(45, opts?.days ?? DEFAULT_DAYS);
  const seed = opts?.seed ?? DEFAULT_SEED;
  const rng = createMulberry32(seed);
  const series = generateHuskyDailySeries(days, rng);
  const checkpoints = buildCheckpoints(days);
  const baseStartMs = Date.UTC(2026, 3, 1, 12, 0, 0);

  const makeSummary = (
    configId: "sparse2Section" | "expanded8Section",
  ): HuskyBlueprintConfigSummary => ({
    configId,
    label:
      configId === "sparse2Section"
        ? "Current Sparse Blueprint (2 sections, 2 interactions)"
        : "Expanded Target Blueprint (8 sections, 9 interactions)",
    blueprintCoverage:
      configId === "sparse2Section"
        ? {
            pageCount: 28,
            sectionCount: 2,
            interactionCount: 2,
            funnelCount: 2,
            coverageLevel: "partial",
          }
        : {
            pageCount: 28,
            sectionCount: 8,
            interactionCount: 9,
            funnelCount: 2,
            coverageLevel: "complete",
          },
    checkpointsEvaluated: checkpoints.length,
    totalSignalsEmitted: 0,
    outageCaught: false,
    outageSignalCodes: [],
    outageFirstDetectedDay: null,
    benignDeploySuppressed: true,
    weekendNoiseSuppressed: true,
    oneDayCwvNoiseSuppressed: true,
    mobileFormFrictionCaught: false,
    mobileFormFrictionSignalCodes: [],
    mobileFormFrictionFirstDetectedDay: null,
    instrumentationGapWarningsEmitted: 0,
    falsePositives: [],
    missedSignals: [],
    signalCodeCounts: {},
  });

  const sparseSummary = makeSummary("sparse2Section");
  const expandedSummary = makeSummary("expanded8Section");
  const checkpointSeries: HuskyCheckpointSnapshot[] = [];

  const recordOutcome = (
    summary: HuskyBlueprintConfigSummary,
    day: number,
    codes: readonly string[],
  ) => {
    summary.totalSignalsEmitted += codes.length;
    for (const code of codes) {
      summary.signalCodeCounts[code] = (summary.signalCodeCounts[code] ?? 0) + 1;
      if (code === "instrumentation_blueprint_coverage_gap") {
        summary.instrumentationGapWarningsEmitted += 1;
      }
    }

    // Outage window (Days 32..35 persist in rolling 30d window through Day 61)
    const outageInWindow = day >= 32 && day <= 61;
    if (outageInWindow) {
      for (const code of codes) {
        if (code === "reliability_error_spike" || code === "reliability_elevated_errors") {
          summary.outageCaught = true;
          if (!summary.outageSignalCodes.includes(code)) {
            summary.outageSignalCodes.push(code);
          }
          if (summary.outageFirstDetectedDay === null) {
            summary.outageFirstDetectedDay = day;
          }
        }
      }
    }

    // Benign theme/CSS deploy on Day 50
    if (day >= 50 && day <= 65 && codes.includes("deployment_regression_detected")) {
      summary.benignDeploySuppressed = false;
      summary.falsePositives.push({
        day,
        signalCode: "deployment_regression_detected",
        reason: "Benign theme/CSS deploy on Day 50 triggered regression alert",
      });
    }

    // Minor 1-day CWV fluctuation on Day 64 (must average out in weighted daily mean)
    if (
      day >= 64 &&
      day <= 71 &&
      codes.some((c) => c.startsWith("cwv_"))
    ) {
      summary.oneDayCwvNoiseSuppressed = false;
      summary.falsePositives.push({
        day,
        signalCode: codes.find((c) => c.startsWith("cwv_"))!,
        reason: "Minor 1-day CWV fluctuation on Day 64 was not smoothed out",
      });
    }

    // Weekend/holiday traffic noise outside genuine incidents
    if (
      !outageInWindow &&
      (day < 72 || day > 88) &&
      codes.includes("traffic_sessions_drop")
    ) {
      summary.weekendNoiseSuppressed = false;
      summary.falsePositives.push({
        day,
        signalCode: "traffic_sessions_drop",
        reason: "Weekend/holiday seasonality triggered traffic drop alert",
      });
    }

    // Real gradual mobile form-friction degradation (Days 72..82)
    if (day >= 72 && day <= 88) {
      for (const code of codes) {
        if (
          code === "form_high_abandonment" ||
          code === "form_high_validation_errors"
        ) {
          summary.mobileFormFrictionCaught = true;
          if (!summary.mobileFormFrictionSignalCodes.includes(code)) {
            summary.mobileFormFrictionSignalCodes.push(code);
          }
          if (summary.mobileFormFrictionFirstDetectedDay === null) {
            summary.mobileFormFrictionFirstDetectedDay = day;
          }
        }
      }
    }
  };

  for (const day of checkpoints) {
    const now = new Date(baseStartMs + (day - 1) * 86_400_000);
    const sparseBundle = buildHuskyBundle({
      series,
      endDay: day,
      baseStartMs,
      config: "sparse2Section",
    });
    const expandedBundle = buildHuskyBundle({
      series,
      endDay: day,
      baseStartMs,
      config: "expanded8Section",
    });

    const [sparseSignals, expandedSignals] = await Promise.all([
      detectSignalsForBundle({
        orgId: "org_husky_replay",
        businessId: "biz_husky_tech",
        businessName: "Husky Tech Repairs",
        environmentId: "env_husky_prod",
        cadence: "statistical_performance",
        bundle: sparseBundle,
        now,
        businessContext: sparseBundle.businessContext,
      }),
      detectSignalsForBundle({
        orgId: "org_husky_replay",
        businessId: "biz_husky_tech",
        businessName: "Husky Tech Repairs",
        environmentId: "env_husky_prod",
        cadence: "statistical_performance",
        bundle: expandedBundle,
        now,
        businessContext: expandedBundle.businessContext,
      }),
    ]);

    const sparseCodes = [...new Set(sparseSignals.map((s) => s.signalCode))];
    const expandedCodes = [...new Set(expandedSignals.map((s) => s.signalCode))];

    recordOutcome(sparseSummary, day, sparseCodes);
    recordOutcome(expandedSummary, day, expandedCodes);

    checkpointSeries.push({
      day,
      windowSessions30d: expandedBundle.period.sessions,
      prevWindowSessions30d: expandedBundle.previousPeriod?.sessions ?? 0,
      windowErrors30d: expandedBundle.period.clientErrors,
      windowLcpWeightedMeanMs: expandedBundle.period.lcpAvgMs ?? 0,
      sparseSignals: sparseCodes,
      expandedSignals: expandedCodes,
    });
  }

  for (const s of [sparseSummary, expandedSummary]) {
    if (!s.outageCaught) {
      s.missedSignals.push("4-day booking-form outage (Days 32-35)");
    }
    if (!s.mobileFormFrictionCaught) {
      s.missedSignals.push(
        "Gradual mobile booking-form friction degradation (Days 72-82)",
      );
    }
  }

  const attributionAndDelayedOutcomeCheck =
    await runAttributionAndDelayedOutcomeCheck();

  const phase10Recommendations: string[] = [
    "Expand Husky Tech Site Blueprint from 2 sections / 2 interactions to 8 sections / 9 interactions across all 28 pages to eliminate persistent `instrumentation_blueprint_coverage_gap` warnings and unlock field-level friction detection.",
    "Instrument explicit `form_start`, `form_submit_attempt`, `form_validation_error`, and `form_abandon` events (field IDs only, never field values) on the mobile repair-booking form (`/book`), segmented by device category so gradual mobile regressions are caught before total bookings collapse.",
    "Preserve explicit null/unattributed markers when inbound booking requests lack a matching `ocpAttribution` session — never fabricate `/book` or inferred referral paths.",
    "Keep 14-day delayed repair completion outcomes marked `delayedOutcomesPending: true` during post-change evaluations so observational or early wins remain `insufficient_evidence` until CRM outcomes mature.",
    "Continue relying on weighted daily mean CWV aggregation and period-over-period deployment comparisons to avoid paging operators on single-day LCP spikes or benign theme/CSS releases.",
  ];

  return {
    profile: {
      businessName: "Husky Tech Repairs",
      industry: "local_repair",
      days,
      seed,
      weekdaySessionsRange: [20, 44],
      delayedRepairCompletionDays: 14,
      injectedEvents: {
        bookingOutageDays: [32, 35],
        benignThemeDeployDay: 50,
        minorOneDayCwvDay: 64,
        mobileFormFrictionDays: [72, 82],
        holidaySeasonalityDays: [18, 20],
      },
    },
    comparison: {
      sparse2Section: sparseSummary,
      expanded8Section: expandedSummary,
    },
    attributionAndDelayedOutcomeCheck,
    checkpointSeries,
    phase10Recommendations,
  };
}
