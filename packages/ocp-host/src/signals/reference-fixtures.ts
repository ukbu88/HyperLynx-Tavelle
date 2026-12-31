import type {
  OcpBlueprintCoverage,
  OcpBusinessCluster,
  OcpBusinessContext,
  OcpCommercialFunnelReport,
  OcpDataQuality,
  OcpFunnelReport,
  OcpIntelligenceContextBundle,
  OcpTopPageSummary,
  OcpTopSectionSummary,
} from "@hyperlynx/ocp-contracts";
import type { PortfolioBusinessSnapshot } from "./portfolio.js";

/**
 * Pure, deterministic synthetic reference portfolios for HyperLynx OCP Phase 05.
 * Contains ZERO real customer data, ZERO real external connections, and ZERO
 * platform-specific dependencies.
 */

export interface ReferencePortfolioFixture {
  orgId: string;
  generatedAt: string;
  clusters: OcpBusinessCluster[];
  snapshots: PortfolioBusinessSnapshot[];
}

function isoDaysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

function pctDelta(curr: number, prev: number): number | null {
  if (prev <= 0) return null;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}

function completeBlueprintCoverage(pageCount = 6, sectionCount = 18): OcpBlueprintCoverage {
  return {
    pageCount,
    sectionCount,
    interactionCount: Math.max(sectionCount, 12),
    funnelCount: 2,
    coverageLevel: "complete",
  };
}

function partialTwoSectionCoverage(pageCount = 5): OcpBlueprintCoverage {
  return {
    pageCount,
    sectionCount: 2,
    interactionCount: 2,
    funnelCount: 0,
    coverageLevel: "partial",
  };
}

function makeDataQuality(opts: {
  sampleSize: number;
  windowDays: number;
  status?: OcpDataQuality["status"];
  missingCapabilities?: string[];
  blueprintCoverage?: OcpBlueprintCoverage;
  freshnessAgeMinutes?: number;
}): OcpDataQuality {
  const instrumented = [
    "observability.traffic",
    "observability.engagement",
    "observability.events",
    "observability.health",
    "context.blueprint",
  ].filter((cap) => !(opts.missingCapabilities ?? []).includes(cap));

  return {
    sampleSize: opts.sampleSize,
    windowDays: opts.windowDays,
    status: opts.status ?? (opts.sampleSize >= 30 ? "sufficient" : opts.sampleSize > 0 ? "low_sample" : "no_activity"),
    instrumentedCapabilities: instrumented,
    missingCapabilities: opts.missingCapabilities ?? [],
    lateEventsCount: 0,
    duplicateEventsCount: null,
    cwvAggregationKind: "weighted_daily_mean",
    ...(opts.blueprintCoverage ? { blueprintCoverage: opts.blueprintCoverage } : {}),
    freshnessAgeMinutes: opts.freshnessAgeMinutes ?? 25,
    metricPrecisionNotes: [
      "Core Web Vitals are aggregated as weighted daily means from daily rollups, not measured p75 percentiles.",
      "Duplicate event drop counts are not persisted in daily rollups.",
    ],
  };
}

function makeHealthyFunnel(
  id: string,
  name: string,
  sessions: number,
  windowDays: number,
  convRatePct = 24,
): OcpFunnelReport {
  const step3 = Math.max(1, Math.round(sessions * (convRatePct / 100)));
  // Keep every step-to-step drop-off below the 60% detector threshold for healthy baselines.
  const step2 = Math.max(step3 + 1, Math.min(sessions - 1, Math.round(Math.sqrt(sessions * step3))));
  const actualConvPct = Math.round((step3 / Math.max(1, sessions)) * 1000) / 10;
  return {
    id,
    name,
    primary: true,
    source: "blueprint",
    steps: [
      {
        id: "landing",
        label: "Landing",
        matchKind: "page_view",
        matchValue: "/",
        sessions,
        events: sessions,
        conversionFromStartPct: 100,
        conversionFromPrevPct: null,
        dropOffFromPrev: 0,
        dropOffRatePct: null,
      },
      {
        id: "engage",
        label: "Service View",
        matchKind: "page_view",
        matchValue: "/services",
        sessions: step2,
        events: step2,
        conversionFromStartPct: Math.round((step2 / Math.max(1, sessions)) * 1000) / 10,
        conversionFromPrevPct: Math.round((step2 / Math.max(1, sessions)) * 1000) / 10,
        dropOffFromPrev: Math.max(0, sessions - step2),
        dropOffRatePct: Math.round(((sessions - step2) / Math.max(1, sessions)) * 1000) / 10,
      },
      {
        id: "confirmed",
        label: "Confirmed Conversion",
        matchKind: "conversion_confirmed",
        matchValue: "conversion_confirmed",
        authority: "host_confirmed",
        sessions: step3,
        events: step3,
        conversionFromStartPct: actualConvPct,
        conversionFromPrevPct: Math.round((step3 / Math.max(1, step2)) * 1000) / 10,
        dropOffFromPrev: Math.max(0, step2 - step3),
        dropOffRatePct: Math.round(((step2 - step3) / Math.max(1, step2)) * 1000) / 10,
      },
    ],
    overallConversionRatePct: actualConvPct,
    metricDefinitions: [],
    dataQuality: makeDataQuality({ sampleSize: sessions, windowDays }),
  };
}

function makeCommercialOutcomes(
  attributedLeads: number,
  qualifiedCount: number,
  wonCount: number,
  medianHoursToStage: number,
  windowDays: number,
): OcpCommercialFunnelReport {
  const qualPct = attributedLeads > 0 ? Math.round((qualifiedCount / attributedLeads) * 1000) / 10 : null;
  const wonPct = attributedLeads > 0 ? Math.round((wonCount / attributedLeads) * 1000) / 10 : null;
  return {
    windowDays,
    stages: [
      {
        stage: "enquiries",
        label: "Enquiries",
        count: attributedLeads,
        conversionFromStartPct: attributedLeads > 0 ? 100 : null,
        conversionFromPrevPct: null,
        medianHoursToStage,
      },
      {
        stage: "qualified",
        label: "Qualified",
        count: qualifiedCount,
        conversionFromStartPct: qualPct,
        conversionFromPrevPct: qualPct,
        medianHoursToStage: medianHoursToStage * 2,
      },
      {
        stage: "won",
        label: "Won",
        count: wonCount,
        conversionFromStartPct: wonPct,
        conversionFromPrevPct: qualifiedCount > 0 ? Math.round((wonCount / qualifiedCount) * 1000) / 10 : null,
        medianHoursToStage: medianHoursToStage * 6,
      },
    ],
    attributedLeads,
    wonCount,
    wonRevenueCents: null,
    revenueVisible: false,
    metricDefinitions: [],
    dataQuality: makeDataQuality({ sampleSize: attributedLeads, windowDays }),
  };
}

function makeContext(opts: {
  industry: string;
  objectiveTitle: string;
  primaryConversion: string;
  markets: string[];
}): OcpBusinessContext {
  return {
    industry: opts.industry,
    commercialObjectives: [
      {
        id: "obj-primary",
        title: opts.objectiveTitle,
        priority: "primary",
        targetMetric: "confirmedConversions",
      },
    ],
    targetAudiences: [],
    offerings: [],
    primaryConversions: [opts.primaryConversion],
    secondaryConversions: [],
    geographicMarkets: opts.markets,
    brandPrinciples: ["Evidence-led claims only"],
    messagingPrinciples: [],
    successMetrics: [],
    competitorReferences: [],
  };
}

function makeBaseBundle(opts: {
  now: Date;
  businessId: string;
  windowDays?: 7 | 30 | 90;
  sessions: number;
  prevSessions: number;
  pageviews?: number;
  prevPageviews?: number;
  conversions: number;
  prevConversions: number;
  clientErrors: number;
  prevClientErrors: number;
  lcpAvgMs?: number;
  prevLcpAvgMs?: number;
  inpAvgMs?: number;
  prevInpAvgMs?: number;
  clsAvg?: number;
  prevClsAvg?: number;
  blueprintCoverage?: OcpBlueprintCoverage;
  missingCapabilities?: string[];
  funnels?: OcpFunnelReport[];
  formFriction?: OcpIntelligenceContextBundle["formFriction"];
  topPages?: OcpTopPageSummary[];
  topSections?: OcpTopSectionSummary[];
  businessContext?: OcpBusinessContext | null;
  commercialOutcomes?: OcpCommercialFunnelReport | null;
  blueprintSummary?: OcpIntelligenceContextBundle["blueprintSummary"];
  freshnessAgeMinutes?: number;
}): OcpIntelligenceContextBundle {
  const windowDays = opts.windowDays ?? 30;
  const pageviews = opts.pageviews ?? Math.round(opts.sessions * 2.4);
  const prevPageviews = opts.prevPageviews ?? Math.round(opts.prevSessions * 2.4);
  const bpCoverage = opts.blueprintCoverage ?? completeBlueprintCoverage();
  const dataQuality = makeDataQuality({
    sampleSize: opts.sessions,
    windowDays,
    missingCapabilities: opts.missingCapabilities,
    blueprintCoverage: bpCoverage,
    freshnessAgeMinutes: opts.freshnessAgeMinutes,
  });

  return {
    schemaVersion: "2026-03",
    generatedAt: opts.now.toISOString(),
    environmentId: `env_${opts.businessId}`,
    siteKey: `ocp_site_${opts.businessId}`,
    period: {
      from: isoDaysAgo(opts.now, windowDays),
      to: opts.now.toISOString(),
      windowDays,
      sessions: opts.sessions,
      pageviews,
      conversionIntents: Math.max(opts.conversions * 2, 0),
      confirmedConversions: opts.conversions,
      avgActiveTimeMs: 42_000,
      avgMaxScrollPct: 68,
      clientErrors: opts.clientErrors,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: opts.lcpAvgMs ?? 1450,
      inpAvgMs: opts.inpAvgMs ?? 95,
      clsAvg: opts.clsAvg ?? 0.03,
      cwvAggregation: "weighted_daily_mean",
    },
    previousPeriod: {
      from: isoDaysAgo(opts.now, windowDays * 2),
      to: isoDaysAgo(opts.now, windowDays),
      windowDays,
      sessions: opts.prevSessions,
      pageviews: prevPageviews,
      conversionIntents: Math.max(opts.prevConversions * 2, 0),
      confirmedConversions: opts.prevConversions,
      avgActiveTimeMs: 41_000,
      avgMaxScrollPct: 67,
      clientErrors: opts.prevClientErrors,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: opts.prevLcpAvgMs ?? 1420,
      inpAvgMs: opts.prevInpAvgMs ?? 92,
      clsAvg: opts.prevClsAvg ?? 0.03,
      cwvAggregation: "weighted_daily_mean",
    },
    deltas: {
      sessionsPct: pctDelta(opts.sessions, opts.prevSessions),
      pageviewsPct: pctDelta(pageviews, prevPageviews),
      confirmedLeadsPct: pctDelta(opts.conversions, opts.prevConversions),
    },
    dataQuality,
    funnels: opts.funnels ?? [makeHealthyFunnel("primary", "Primary Conversion Funnel", opts.sessions, windowDays)],
    topPages: opts.topPages ?? [
      {
        path: "/",
        pageviews: Math.round(pageviews * 0.6),
        sessions: Math.round(opts.sessions * 0.8),
        avgActiveTimeMs: 38_000,
        avgMaxScrollPct: 64,
        conversionIntents: Math.max(1, opts.conversions),
        confirmedConversions: opts.conversions,
        exitRatePct: 28,
      },
    ],
    topSections: opts.topSections ?? [
      {
        path: "/",
        sectionId: "hero",
        views: Math.max(opts.sessions, 0),
        avgActiveViewMs: 5200,
        exitAfterCount: Math.round(opts.sessions * 0.1),
        ctaClicks: Math.max(1, Math.round(opts.sessions * 0.08)),
      },
    ],
    formFriction: opts.formFriction ?? [
      {
        formId: "contact-form",
        path: "/contact",
        sectionId: "contact-section",
        starts: 24,
        submitAttempts: 20,
        validationErrors: 2,
        abandons: 4,
        confirmedConversions: opts.conversions,
        startToSubmitRatePct: 83.3,
        startToConversionRatePct: 50,
        abandonRatePct: 16.7,
        avgErrorCount: 0.1,
        topDropOffFields: [],
        topErrorFields: [],
      },
    ],
    deployments: [],
    experiments: [],
    blueprintSummary: opts.blueprintSummary ?? {
      contentHash: "a".repeat(64),
      appId: opts.businessId,
      appVersion: "1.0.0",
      extractedAt: opts.now.toISOString(),
      pageCount: bpCoverage.pageCount,
      sectionCount: bpCoverage.sectionCount,
      interactionCount: bpCoverage.interactionCount,
      funnelCount: bpCoverage.funnelCount,
      offerCount: 1,
      permittedTargetCount: 1,
      experimentCount: 0,
      routes: [
        { path: "/", title: "Home", kind: "landing", sectionCount: 1, interactionCount: 1 },
        { path: "/services", title: "Services", kind: "content", sectionCount: 1, interactionCount: 1 },
      ],
      funnels: [
        { id: "primary", name: "Primary Conversion Funnel", stepCount: 3, primary: true },
      ],
      offers: [{ id: "main-offer", name: "Core Service", kind: "service" }],
      permittedChangeTargets: [
        { id: "hero-headline", kind: "headline", routePath: "/", sectionId: "hero" },
      ],
    },
    businessContext: opts.businessContext ?? null,
    commercialOutcomes:
      opts.commercialOutcomes ??
      makeCommercialOutcomes(Math.max(opts.conversions, 8), Math.max(Math.round(opts.conversions * 0.6), 5), Math.max(Math.round(opts.conversions * 0.3), 2), 1.5, windowDays),
    revenueVisible: false,
    metricDefinitions: [],
  };
}

/**
 * 4-business synthetic reference portfolio:
 * 1. HyperLynx — B2B enterprise, complete Blueprint, steady traffic + strong content opportunity.
 * 2. Dispatch Sites — professional services agency, explicit opt-in, partial 2-section Blueprint (`instrumentation_gap`).
 * 3. Husky Tech Repairs — local consumer repair, partial 2-section Blueprint + healthy booking volume.
 * 4. CheapGeek (Synthetic Prospective) — established repair business with multi-channel integrations,
 *    complete Blueprint, form friction & high conversion baseline (`tags: ["synthetic_prospective"]`,
 *    ZERO real connections!).
 */
export function buildFourBusinessReferencePortfolio(
  orgId: string,
  now: Date = new Date("2026-06-15T12:00:00.000Z"),
): ReferencePortfolioFixture {
  const nowIso = now.toISOString();

  const clusters: OcpBusinessCluster[] = [
    {
      id: `cls_${orgId}_repair`,
      orgId,
      name: "Local Repair Cluster",
      slug: "local-repair",
      description: "Consumer device repair websites within the reference portfolio.",
      criteria: { industries: ["Local Repair"] },
      minCohortSize: 2,
      enabled: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: `cls_${orgId}_optin_agency`,
      orgId,
      name: "Opt-In Agency Services",
      slug: "opt-in-agency-services",
      description: "Professional services sites opted into portfolio monitoring.",
      criteria: { tags: ["explicit_opt_in"] },
      minCohortSize: 2,
      enabled: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const snapshots: PortfolioBusinessSnapshot[] = [
    {
      orgId,
      businessId: "hyperlynx",
      businessName: "HyperLynx",
      industry: "B2B Enterprise Software",
      geographicMarkets: ["GB", "US"],
      businessModel: "b2b_enterprise",
      managedServices: ["platform", "ocp"],
      tags: ["internal_flagship"],
      lastEventAt: new Date(now.getTime() - 12 * 60_000),
      bundle: makeBaseBundle({
        now,
        businessId: "hyperlynx",
        sessions: 280,
        prevSessions: 268,
        conversions: 18,
        prevConversions: 17,
        clientErrors: 1,
        prevClientErrors: 1,
        blueprintCoverage: completeBlueprintCoverage(8, 24),
        topPages: [
          {
            path: "/",
            pageviews: 360,
            sessions: 220,
            avgActiveTimeMs: 44_000,
            avgMaxScrollPct: 68,
            conversionIntents: 20,
            confirmedConversions: 18,
            exitRatePct: 24,
          },
          {
            path: "/architecture",
            pageviews: 120,
            sessions: 96,
            avgActiveTimeMs: 92_000,
            avgMaxScrollPct: 78,
            conversionIntents: 0,
            confirmedConversions: 0,
            exitRatePct: 35,
          },
        ],
        businessContext: makeContext({
          industry: "B2B Enterprise Software",
          objectiveTitle: "Grow enterprise pilot enquiries",
          primaryConversion: "Confirmed pilot request",
          markets: ["GB", "US"],
        }),
      }),
    },
    {
      orgId,
      businessId: "dispatch-sites",
      businessName: "Dispatch Sites",
      industry: "Professional Services Agency",
      geographicMarkets: ["GB"],
      businessModel: "agency_services",
      managedServices: ["web_hosting", "ocp"],
      tags: ["explicit_opt_in"],
      lastEventAt: new Date(now.getTime() - 20 * 60_000),
      bundle: makeBaseBundle({
        now,
        businessId: "dispatch-sites",
        sessions: 140,
        prevSessions: 132,
        conversions: 9,
        prevConversions: 8,
        clientErrors: 0,
        prevClientErrors: 0,
        blueprintCoverage: partialTwoSectionCoverage(5),
        businessContext: makeContext({
          industry: "Professional Services Agency",
          objectiveTitle: "Capture qualified website project briefs",
          primaryConversion: "Confirmed agency enquiry",
          markets: ["GB"],
        }),
      }),
    },
    {
      orgId,
      businessId: "husky-tech",
      businessName: "Husky Tech Repairs",
      industry: "Local Repair",
      geographicMarkets: ["GB"],
      businessModel: "local_consumer_repair",
      managedServices: ["booking", "ocp"],
      tags: ["first_party_pilot"],
      lastEventAt: new Date(now.getTime() - 10 * 60_000),
      bundle: makeBaseBundle({
        now,
        businessId: "husky-tech",
        sessions: 280,
        prevSessions: 265,
        conversions: 28,
        prevConversions: 26,
        clientErrors: 1,
        prevClientErrors: 1,
        blueprintCoverage: partialTwoSectionCoverage(6),
        funnels: [makeHealthyFunnel("booking", "Repair Booking Funnel", 280, 30, 22)],
        businessContext: makeContext({
          industry: "Local Repair",
          objectiveTitle: "Maintain high confirmed repair booking volume",
          primaryConversion: "Confirmed repair booking",
          markets: ["GB"],
        }),
      }),
    },
    {
      orgId,
      businessId: "cheapgeek-synthetic",
      businessName: "CheapGeek (Synthetic Prospective)",
      industry: "Local Repair",
      geographicMarkets: ["GB"],
      businessModel: "multi_channel_repair",
      managedServices: ["booking", "multi_channel", "ocp"],
      tags: ["synthetic_prospective"],
      lastEventAt: new Date(now.getTime() - 15 * 60_000),
      bundle: makeBaseBundle({
        now,
        businessId: "cheapgeek-synthetic",
        sessions: 420,
        prevSessions: 398,
        conversions: 34,
        prevConversions: 32,
        clientErrors: 2,
        prevClientErrors: 2,
        blueprintCoverage: completeBlueprintCoverage(10, 28),
        funnels: [makeHealthyFunnel("repair-quote", "Multi-Channel Quote Funnel", 420, 30, 20)],
        formFriction: [
          {
            formId: "quote-intake-form",
            path: "/quote",
            sectionId: "quote-form",
            starts: 50,
            submitAttempts: 19,
            validationErrors: 14,
            abandons: 31,
            confirmedConversions: 15,
            startToSubmitRatePct: 38,
            startToConversionRatePct: 30,
            abandonRatePct: 62,
            avgErrorCount: 0.9,
            topDropOffFields: [
              { field: "deviceModel", count: 18 },
              { field: "faultCategory", count: 9 },
            ],
            topErrorFields: [{ field: "postcode", count: 8 }],
          },
        ],
        businessContext: makeContext({
          industry: "Local Repair",
          objectiveTitle: "Reduce quote-form abandonment while sustaining conversion baseline",
          primaryConversion: "Confirmed multi-channel repair quote",
          markets: ["GB"],
        }),
      }),
    },
  ];

  return { orgId, generatedAt: nowIso, clusters, snapshots };
}

/**
 * Deterministic 50-business synthetic benchmark portfolio across 3 industry clusters:
 * - `local_repair`
 * - `agency_services`
 * - `b2b_software`
 *
 * Distribution (exact):
 * - 38 stable businesses (healthy metrics, zero material delta)
 * - 6 businesses sharing a common technical error spike (grouped into ONE `OcpSignalGroup`)
 * - 3 low-traffic / incomplete-instrumentation businesses (sessions < 15, noise suppressed)
 * - 3 distinct business-specific commercial/funnel/form-friction issues:
 *   1. Funnel deterioration
 *   2. Form abandon spike
 *   3. Positive traffic surge
 */
export function buildFiftyBusinessSyntheticPortfolio(
  orgId: string,
  now: Date = new Date("2026-06-15T12:00:00.000Z"),
): ReferencePortfolioFixture {
  const nowIso = now.toISOString();
  const industryPool = ["local_repair", "agency_services", "b2b_software"] as const;
  const industryLabels: Record<(typeof industryPool)[number], string> = {
    local_repair: "Local Repair",
    agency_services: "Agency Services",
    b2b_software: "B2B Software",
  };

  const clusters: OcpBusinessCluster[] = industryPool.map((slug) => ({
    id: `cls_${orgId}_${slug}`,
    orgId,
    name: `${industryLabels[slug]} Cluster`,
    slug,
    description: `Synthetic benchmark cluster for ${industryLabels[slug]}.`,
    criteria: { industries: [slug] },
    minCohortSize: 3,
    enabled: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const snapshots: PortfolioBusinessSnapshot[] = [];

  // 1. 38 stable businesses (healthy metrics, low errors, zero material delta)
  for (let i = 1; i <= 38; i += 1) {
    const industry = industryPool[(i - 1) % industryPool.length]!;
    const businessId = `syn_stable_${String(i).padStart(2, "0")}`;
    const sessions = 180 + (i % 7) * 20;
    const prevSessions = sessions - (i % 5); // <3% variance
    const conversions = Math.round(sessions * 0.06);
    const prevConversions = conversions;

    snapshots.push({
      orgId,
      businessId,
      businessName: `Stable Business ${String(i).padStart(2, "0")}`,
      industry,
      geographicMarkets: ["GB"],
      businessModel: industry,
      tags: ["synthetic_benchmark", "stable"],
      lastEventAt: new Date(now.getTime() - (15 + (i % 20)) * 60_000),
      bundle: makeBaseBundle({
        now,
        businessId,
        sessions,
        prevSessions,
        conversions,
        prevConversions,
        clientErrors: 1,
        prevClientErrors: 1,
        blueprintCoverage: completeBlueprintCoverage(6, 16),
        businessContext: makeContext({
          industry,
          objectiveTitle: "Maintain steady qualified enquiries",
          primaryConversion: "Confirmed enquiry",
          markets: ["GB"],
        }),
      }),
    });
  }

  // 2. 6 businesses sharing a common technical error spike
  for (let i = 1; i <= 6; i += 1) {
    const industry = industryPool[(i - 1) % industryPool.length]!;
    const businessId = `syn_err_spike_${String(i).padStart(2, "0")}`;
    const sessions = 190 + i * 10;
    const prevSessions = sessions - 4;
    const conversions = Math.round(sessions * 0.06);

    snapshots.push({
      orgId,
      businessId,
      businessName: `Error Spike Business ${String(i).padStart(2, "0")}`,
      industry,
      geographicMarkets: ["GB"],
      businessModel: industry,
      tags: ["synthetic_benchmark", "shared_error_spike"],
      lastEventAt: new Date(now.getTime() - 8 * 60_000),
      bundle: makeBaseBundle({
        now,
        businessId,
        sessions,
        prevSessions,
        conversions,
        prevConversions: conversions,
        clientErrors: 28 + i * 2, // ~16-18 errors per 100 sessions (critical spike)
        prevClientErrors: 2,
        blueprintCoverage: completeBlueprintCoverage(6, 16),
        businessContext: makeContext({
          industry,
          objectiveTitle: "Maintain reliable digital customer journeys",
          primaryConversion: "Confirmed enquiry",
          markets: ["GB"],
        }),
      }),
    });
  }

  // 3. 3 low-traffic / incomplete-instrumentation businesses (sessions < 15)
  const lowTrafficConfigs = [
    { sessions: 5, prevSessions: 2, missingCaps: ["observability.events"], pages: 4 },
    { sessions: 8, prevSessions: 3, missingCaps: [] as string[], pages: 5 },
    { sessions: 12, prevSessions: 5, missingCaps: ["observability.engagement"], pages: 6 },
  ];
  lowTrafficConfigs.forEach((cfg, idx) => {
    const num = idx + 1;
    const industry = industryPool[idx % industryPool.length]!;
    const businessId = `syn_low_traffic_${String(num).padStart(2, "0")}`;
    snapshots.push({
      orgId,
      businessId,
      businessName: `Low Traffic Business ${String(num).padStart(2, "0")}`,
      industry,
      geographicMarkets: ["GB"],
      businessModel: industry,
      tags: ["synthetic_benchmark", "low_traffic"],
      lastEventAt: new Date(now.getTime() - 45 * 60_000),
      bundle: makeBaseBundle({
        now,
        businessId,
        sessions: cfg.sessions,
        prevSessions: cfg.prevSessions,
        conversions: 0,
        prevConversions: 0,
        clientErrors: 0,
        prevClientErrors: 0,
        missingCapabilities: cfg.missingCaps,
        blueprintCoverage: partialTwoSectionCoverage(cfg.pages),
        funnels: [],
        formFriction: [],
        topPages: [],
        topSections: [],
        commercialOutcomes: null,
      }),
    });
  });

  // 4. 3 distinct business-specific commercial/funnel/form-friction issues
  // 4a. Funnel deterioration
  snapshots.push({
    orgId,
    businessId: "syn_issue_funnel_01",
    businessName: "Funnel Drop Business 01",
    industry: "b2b_software",
    geographicMarkets: ["GB"],
    businessModel: "b2b_software",
    tags: ["synthetic_benchmark", "funnel_issue"],
    lastEventAt: new Date(now.getTime() - 12 * 60_000),
    bundle: makeBaseBundle({
      now,
      businessId: "syn_issue_funnel_01",
      sessions: 240,
      prevSessions: 235,
      conversions: 12,
      prevConversions: 12,
      clientErrors: 1,
      prevClientErrors: 1,
      funnels: [
        {
          id: "signup-funnel",
          name: "Signup Funnel",
          primary: true,
          source: "blueprint",
          steps: [
            {
              id: "visit",
              label: "Landing",
              matchKind: "page_view",
              matchValue: "/",
              sessions: 240,
              events: 240,
              conversionFromStartPct: 100,
              conversionFromPrevPct: null,
              dropOffFromPrev: 0,
              dropOffRatePct: null,
            },
            {
              id: "checkout",
              label: "Checkout Start",
              matchKind: "form_start",
              matchValue: "checkout-form",
              sessions: 40,
              events: 40,
              conversionFromStartPct: 16.7,
              conversionFromPrevPct: 16.7,
              dropOffFromPrev: 200,
              dropOffRatePct: 83.3,
            },
            {
              id: "done",
              label: "Confirmed Signup",
              matchKind: "conversion_confirmed",
              matchValue: "conversion_confirmed",
              authority: "host_confirmed",
              sessions: 12,
              events: 12,
              conversionFromStartPct: 5,
              conversionFromPrevPct: 30,
              dropOffFromPrev: 28,
              dropOffRatePct: 70,
            },
          ],
          overallConversionRatePct: 5,
          metricDefinitions: [],
          dataQuality: makeDataQuality({ sampleSize: 240, windowDays: 30 }),
        },
      ],
      businessContext: makeContext({
        industry: "b2b_software",
        objectiveTitle: "Improve signup funnel completion",
        primaryConversion: "Confirmed signup",
        markets: ["GB"],
      }),
    }),
  });

  // 4b. Form abandon spike
  snapshots.push({
    orgId,
    businessId: "syn_issue_form_01",
    businessName: "Form Friction Business 01",
    industry: "local_repair",
    geographicMarkets: ["GB"],
    businessModel: "local_repair",
    tags: ["synthetic_benchmark", "form_issue"],
    lastEventAt: new Date(now.getTime() - 10 * 60_000),
    bundle: makeBaseBundle({
      now,
      businessId: "syn_issue_form_01",
      sessions: 180,
      prevSessions: 175,
      conversions: 10,
      prevConversions: 10,
      clientErrors: 1,
      prevClientErrors: 1,
      formFriction: [
        {
          formId: "booking-form",
          path: "/book",
          sectionId: "booking-section",
          starts: 40,
          submitAttempts: 8,
          validationErrors: 14,
          abandons: 32,
          confirmedConversions: 6,
          startToSubmitRatePct: 20,
          startToConversionRatePct: 15,
          abandonRatePct: 80,
          avgErrorCount: 1.2,
          topDropOffFields: [{ field: "serialNumber", count: 19 }],
          topErrorFields: [{ field: "phone", count: 9 }],
        },
      ],
      businessContext: makeContext({
        industry: "local_repair",
        objectiveTitle: "Increase booking form completion",
        primaryConversion: "Confirmed booking",
        markets: ["GB"],
      }),
    }),
  });

  // 4c. Positive traffic surge
  snapshots.push({
    orgId,
    businessId: "syn_issue_surge_01",
    businessName: "Traffic Surge Business 01",
    industry: "agency_services",
    geographicMarkets: ["GB"],
    businessModel: "agency_services",
    tags: ["synthetic_benchmark", "traffic_surge"],
    lastEventAt: new Date(now.getTime() - 9 * 60_000),
    bundle: makeBaseBundle({
      now,
      businessId: "syn_issue_surge_01",
      sessions: 380,
      prevSessions: 190, // +100% surge
      conversions: 22,
      prevConversions: 20, // +10% (under 20% delta)
      clientErrors: 1,
      prevClientErrors: 1,
      businessContext: makeContext({
        industry: "agency_services",
        objectiveTitle: "Convert incoming organic traffic",
        primaryConversion: "Confirmed enquiry",
        markets: ["GB"],
      }),
    }),
  });

  return { orgId, generatedAt: nowIso, clusters, snapshots };
}
