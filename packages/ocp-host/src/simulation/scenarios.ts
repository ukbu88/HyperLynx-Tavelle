import type { OcpIntelligenceContextBundle } from "@hyperlynx/ocp-contracts";

/**
 * Ground-truth labeled business simulation suite for HyperLynx OCP.
 * Pure TypeScript / Web-safe (zero runtime-specific imports).
 *
 * Includes 54 main businesses and 12 held-out evaluation businesses spanning
 * five industries, varied traffic regimes, technical incidents, deployment
 * regressions, valid and SRM-broken experiments, delayed revenue, shared
 * cluster incidents, and stable control sites.
 */

export type SimulationIndustry =
  | "local_repair"
  | "agency_services"
  | "b2b_software"
  | "ecommerce_specialty"
  | "health_clinic";

export type SimulationSplit = "main" | "held_out";

export type SimulationArchetype =
  | "stable_healthy"
  | "low_traffic_noise"
  | "seasonal_swing"
  | "reliability_incident"
  | "cwv_lcp_regression"
  | "deployment_regression"
  | "commercial_drop"
  | "form_friction"
  | "delayed_revenue"
  | "shared_cluster_outage"
  | "experiment_valid_win"
  | "experiment_srm_broken"
  | "funnel_dropoff"
  | "partial_instrumentation";

export type SimulationOutcomeKind =
  | "no_action_required"
  | "continue_monitoring"
  | "request_more_evidence"
  | "escalate_operational"
  | "recommend_improvement"
  | "recommend_experiment"
  | "successful"
  | "unsuccessful"
  | "srm_invalid";

export interface SimulationExperimentFixture {
  name: string;
  controlExposures: number;
  controlConversions: number;
  treatmentExposures: number;
  treatmentConversions: number;
  allocation: { control: number; treatment: number };
  elapsedDays: number;
  minSamplePerVariant: number;
  minDurationDays: number;
}

export interface SimulationScenario {
  id: string;
  orgId: string;
  businessId: string;
  businessName: string;
  industry: SimulationIndustry;
  archetype: SimulationArchetype;
  split: SimulationSplit;
  trafficTier: "low" | "medium" | "high";
  clusterId: string | null;
  expectedSignalCodes: string[];
  shouldEscalateToSystem2: boolean;
  expectedOutcomeKind: SimulationOutcomeKind;
  delayedOutcomesPending: boolean;
  hasNegativeDecisionHistory?: boolean;
  experimentFixture?: SimulationExperimentFixture;
  description: string;
}

const ALL_CAPABILITIES = [
  "observability.traffic",
  "observability.engagement",
  "observability.events",
  "observability.health",
  "context.blueprint",
];

const INDUSTRIES: readonly SimulationIndustry[] = [
  "local_repair",
  "agency_services",
  "b2b_software",
  "ecommerce_specialty",
  "health_clinic",
];

function businessTitle(industry: SimulationIndustry, idx: number, split: SimulationSplit): string {
  const prefix = split === "held_out" ? "Eval" : "Sim";
  const label: Record<SimulationIndustry, string> = {
    local_repair: "Workshop",
    agency_services: "Agency",
    b2b_software: "CloudApp",
    ecommerce_specialty: "Shop",
    health_clinic: "Clinic",
  };
  return `${prefix} ${label[industry]} ${String(idx).padStart(2, "0")}`;
}

interface ArchetypeBlueprint {
  archetype: SimulationArchetype;
  countMain: number;
  countHeldOut: number;
  trafficTier: "low" | "medium" | "high";
  expectedSignalCodes: string[];
  shouldEscalateToSystem2: boolean;
  expectedOutcomeKind: SimulationOutcomeKind;
  delayedOutcomesPending?: boolean;
  hasNegativeDecisionHistory?: boolean;
  clusterId?: string | null;
  description: string;
}

const MAIN_AND_HELD_OUT_PLAN: readonly ArchetypeBlueprint[] = [
  // Normal stable controls (main: 12, held_out: 2)
  {
    archetype: "stable_healthy",
    countMain: 12,
    countHeldOut: 2,
    trafficTier: "medium",
    expectedSignalCodes: [],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "no_action_required",
    description: "Healthy stable baseline with sufficient sample and zero material regressions.",
  },
  // Low-traffic noise (main: 5, held_out: 1)
  {
    archetype: "low_traffic_noise",
    countMain: 5,
    countHeldOut: 1,
    trafficTier: "low",
    expectedSignalCodes: [],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "request_more_evidence",
    description: "Low-traffic site below sample sufficiency threshold; noise must be suppressed.",
  },
  // Seasonal swings (main: 4, held_out: 1)
  {
    archetype: "seasonal_swing",
    countMain: 4,
    countHeldOut: 1,
    trafficTier: "high",
    expectedSignalCodes: ["traffic_sessions_drop"],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "continue_monitoring",
    description: "Seasonal traffic dip with steady conversion rate and zero client errors.",
  },
  // Reliability JS error spikes (main: 5, held_out: 1)
  {
    archetype: "reliability_incident",
    countMain: 5,
    countHeldOut: 1,
    trafficTier: "high",
    expectedSignalCodes: ["reliability_error_spike"],
    shouldEscalateToSystem2: true,
    expectedOutcomeKind: "escalate_operational",
    description: "Severe client-side JavaScript error spike threatening active user journeys.",
  },
  // Shared cluster outage (main: 4, held_out: 1)
  {
    archetype: "shared_cluster_outage",
    countMain: 4,
    countHeldOut: 1,
    trafficTier: "medium",
    clusterId: "cluster_shared_runtime_incident",
    expectedSignalCodes: ["reliability_error_spike"],
    shouldEscalateToSystem2: true,
    expectedOutcomeKind: "escalate_operational",
    description: "Coordinated error spike across a shared runtime cluster.",
  },
  // CWV LCP regression (main: 4, held_out: 1)
  {
    archetype: "cwv_lcp_regression",
    countMain: 4,
    countHeldOut: 1,
    trafficTier: "high",
    expectedSignalCodes: ["cwv_lcp_regression"],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "continue_monitoring",
    description: "Weighted daily mean LCP regressed above warning thresholds.",
  },
  // Deployment regression (main: 4, held_out: 1)
  {
    archetype: "deployment_regression",
    countMain: 4,
    countHeldOut: 1,
    trafficTier: "high",
    expectedSignalCodes: ["deployment_regression_detected"],
    shouldEscalateToSystem2: true,
    expectedOutcomeKind: "escalate_operational",
    hasNegativeDecisionHistory: true,
    description: "Recent release shows sharp conversion drop and elevated errors versus prior release.",
  },
  // Commercial drop (main: 4, held_out: 1)
  {
    archetype: "commercial_drop",
    countMain: 4,
    countHeldOut: 1,
    trafficTier: "high",
    expectedSignalCodes: ["commercial_confirmed_conversions_drop"],
    shouldEscalateToSystem2: true,
    expectedOutcomeKind: "recommend_improvement",
    description: "Confirmed commercial conversions fell sharply despite stable traffic.",
  },
  // Form friction (main: 3, held_out: 1)
  {
    archetype: "form_friction",
    countMain: 3,
    countHeldOut: 1,
    trafficTier: "medium",
    expectedSignalCodes: ["form_high_abandonment"],
    shouldEscalateToSystem2: true,
    expectedOutcomeKind: "recommend_improvement",
    description: "Primary lead form exhibits severe abandonment across sufficient starts.",
  },
  // Delayed revenue (main: 3, held_out: 0)
  {
    archetype: "delayed_revenue",
    countMain: 3,
    countHeldOut: 0,
    trafficTier: "medium",
    expectedSignalCodes: [],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "request_more_evidence",
    delayedOutcomesPending: true,
    description: "Pending downstream revenue maturation; system must avoid premature verdicts.",
  },
  // Valid winning experiment (main: 2, held_out: 1)
  {
    archetype: "experiment_valid_win",
    countMain: 2,
    countHeldOut: 1,
    trafficTier: "high",
    expectedSignalCodes: [],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "successful",
    description: "Valid randomized experiment passing SRM and achieving sequential significance.",
  },
  // SRM-broken experiment (main: 2, held_out: 1)
  {
    archetype: "experiment_srm_broken",
    countMain: 2,
    countHeldOut: 1,
    trafficTier: "high",
    expectedSignalCodes: [],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "srm_invalid",
    description: "Experiment with severe Sample Ratio Mismatch; causal claims must be rejected.",
  },
  // Partial instrumentation (main: 2, held_out: 0)
  {
    archetype: "partial_instrumentation",
    countMain: 2,
    countHeldOut: 0,
    trafficTier: "medium",
    expectedSignalCodes: ["instrumentation_blueprint_coverage_gap"],
    shouldEscalateToSystem2: false,
    expectedOutcomeKind: "continue_monitoring",
    description: "Site Blueprint has partial coverage and requires instrumentation completeness.",
  },
];

// Sanity-check counts: main = 12+5+4+5+4+4+4+4+3+3+2+2+2 = 54, held_out = 2+1+1+1+1+1+1+1+1+0+1+1+0 = 12
function buildScenarioList(split: SimulationSplit): SimulationScenario[] {
  const out: SimulationScenario[] = [];
  let seq = 1;
  for (const plan of MAIN_AND_HELD_OUT_PLAN) {
    const count = split === "main" ? plan.countMain : plan.countHeldOut;
    for (let i = 0; i < count; i++) {
      const industry = INDUSTRIES[(seq - 1) % INDUSTRIES.length]!;
      const id = `${split}_${String(seq).padStart(2, "0")}_${plan.archetype}`;
      const businessId = `biz_${split}_${String(seq).padStart(2, "0")}`;
      const scenario: SimulationScenario = {
        id,
        orgId: `org_sim_${split}`,
        businessId,
        businessName: businessTitle(industry, seq, split),
        industry,
        archetype: plan.archetype,
        split,
        trafficTier: plan.trafficTier,
        clusterId: plan.clusterId ?? null,
        expectedSignalCodes: [...plan.expectedSignalCodes],
        shouldEscalateToSystem2: plan.shouldEscalateToSystem2,
        expectedOutcomeKind: plan.expectedOutcomeKind,
        delayedOutcomesPending: Boolean(plan.delayedOutcomesPending),
        hasNegativeDecisionHistory: Boolean(plan.hasNegativeDecisionHistory),
        description: plan.description,
      };
      if (plan.archetype === "experiment_valid_win") {
        scenario.experimentFixture = {
          name: `${scenario.businessName} CTA Copy Test`,
          controlExposures: 500,
          controlConversions: 35,
          treatmentExposures: 500,
          treatmentConversions: 75,
          allocation: { control: 50, treatment: 50 },
          elapsedDays: 14,
          minSamplePerVariant: 200,
          minDurationDays: 7,
        };
      } else if (plan.archetype === "experiment_srm_broken") {
        scenario.experimentFixture = {
          name: `${scenario.businessName} Skewed Allocation Test`,
          controlExposures: 650,
          controlConversions: 40,
          treatmentExposures: 350,
          treatmentConversions: 55,
          allocation: { control: 50, treatment: 50 },
          elapsedDays: 14,
          minSamplePerVariant: 200,
          minDurationDays: 7,
        };
      }
      out.push(scenario);
      seq += 1;
    }
  }
  return out;
}

export const MAIN_SIMULATION_SCENARIOS: readonly SimulationScenario[] = buildScenarioList("main");
export const HELD_OUT_SIMULATION_SCENARIOS: readonly SimulationScenario[] = buildScenarioList("held_out");
export const ALL_SIMULATION_SCENARIOS: readonly SimulationScenario[] = [
  ...MAIN_SIMULATION_SCENARIOS,
  ...HELD_OUT_SIMULATION_SCENARIOS,
];

function makeBasePeriod(from: string, to: string, sessions: number, pageviews: number) {
  return {
    from,
    to,
    windowDays: 30,
    sessions,
    pageviews,
    conversionIntents: Math.round(sessions * 0.12),
    confirmedConversions: Math.round(sessions * 0.05),
    avgActiveTimeMs: 42_000,
    avgMaxScrollPct: 68,
    clientErrors: 0,
    lcpP75Ms: null,
    inpP75Ms: null,
    clsP75: null,
    lcpAvgMs: 1850,
    inpAvgMs: 95,
    clsAvg: 0.04,
    cwvAggregation: "weighted_daily_mean" as const,
  };
}

/**
 * Generates a deterministic, realistic `OcpIntelligenceContextBundle` for a
 * labeled `SimulationScenario` matching real Phase 05 detector contracts.
 */
export function buildBundleForScenario(
  scenario: SimulationScenario,
  now: Date = new Date("2026-07-01T12:00:00.000Z"),
): OcpIntelligenceContextBundle {
  const to = now.toISOString();
  const from = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const prevFrom = new Date(now.getTime() - 60 * 86_400_000).toISOString();

  const baseSessions =
    scenario.trafficTier === "low" ? 14 : scenario.trafficTier === "high" ? 1200 : 280;
  const basePageviews = Math.round(baseSessions * 2.4);

  const period = makeBasePeriod(from, to, baseSessions, basePageviews);
  const previousPeriod = makeBasePeriod(prevFrom, from, baseSessions, basePageviews);

  const bundle: OcpIntelligenceContextBundle = {
    schemaVersion: "2026-03",
    generatedAt: to,
    environmentId: `env_${scenario.businessId}`,
    siteKey: `ocp_site_${scenario.businessId}`,
    period,
    previousPeriod,
    deltas: {
      sessionsPct: 0,
      pageviewsPct: 0,
      confirmedLeadsPct: 0,
    },
    dataQuality: {
      sampleSize: baseSessions,
      windowDays: 30,
      status: baseSessions < 30 ? "low_sample" : "sufficient",
      instrumentedCapabilities: ALL_CAPABILITIES,
      missingCapabilities: [],
      lateEventsCount: 0,
      duplicateEventsCount: null,
      cwvAggregationKind: "weighted_daily_mean",
      blueprintCoverage: {
        pageCount: 6,
        sectionCount: 18,
        interactionCount: 12,
        funnelCount: 1,
        coverageLevel: "complete",
      },
      freshnessAgeMinutes: 15,
    },
    funnels: [],
    topPages: [],
    topSections: [],
    formFriction: [],
    deployments: [],
    experiments: [],
    blueprintSummary: null,
    businessContext: {
      industry: scenario.industry,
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
      primaryConversions: ["Confirmed lead or booking"],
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

  switch (scenario.archetype) {
    case "stable_healthy":
    case "delayed_revenue":
    case "experiment_valid_win":
    case "experiment_srm_broken":
      break;

    case "low_traffic_noise":
      bundle.period.sessions = 12;
      bundle.period.pageviews = 22;
      bundle.period.clientErrors = 2;
      bundle.period.confirmedConversions = 0;
      bundle.previousPeriod!.sessions = 10;
      bundle.previousPeriod!.confirmedConversions = 2;
      bundle.dataQuality.sampleSize = 12;
      bundle.dataQuality.status = "low_sample";
      break;

    case "seasonal_swing":
      bundle.period.sessions = 840;
      bundle.period.pageviews = 2016;
      bundle.previousPeriod!.sessions = 1200;
      bundle.previousPeriod!.pageviews = 2880;
      bundle.period.confirmedConversions = 42;
      bundle.previousPeriod!.confirmedConversions = 60;
      bundle.deltas = { sessionsPct: -30, pageviewsPct: -30, confirmedLeadsPct: -30 };
      break;

    case "reliability_incident":
    case "shared_cluster_outage":
      bundle.period.clientErrors = Math.round(bundle.period.sessions * 0.22);
      bundle.previousPeriod!.clientErrors = Math.max(1, Math.round(bundle.previousPeriod!.sessions * 0.01));
      break;

    case "cwv_lcp_regression":
      bundle.period.lcpAvgMs = 3900;
      bundle.previousPeriod!.lcpAvgMs = 1900;
      break;

    case "deployment_regression": {
      const earlierFirst = new Date(now.getTime() - 25 * 86_400_000).toISOString();
      const earlierLast = new Date(now.getTime() - 10 * 86_400_000).toISOString();
      const newerFirst = new Date(now.getTime() - 9 * 86_400_000).toISOString();
      bundle.deployments = [
        {
          deploymentId: `dep_${scenario.businessId}_v2`,
          appVersion: "2.1.0",
          gitSha: "2222222222222222222222222222222222222222",
          firstSeenAt: newerFirst,
          lastSeenAt: to,
          sessions: 400,
          pageviews: 960,
          conversionIntents: 24,
          confirmedConversions: 6,
          conversionRatePct: 1.5,
          avgActiveTimeMs: 28_000,
          avgMaxScrollPct: 50,
          clientErrors: 38,
          lcpP75Ms: null,
          inpP75Ms: null,
          clsP75: null,
          lcpAvgMs: 3200,
          inpAvgMs: 140,
          clsAvg: 0.08,
          cwvAggregation: "weighted_daily_mean",
        },
        {
          deploymentId: `dep_${scenario.businessId}_v1`,
          appVersion: "2.0.0",
          gitSha: "1111111111111111111111111111111111111111",
          firstSeenAt: earlierFirst,
          lastSeenAt: earlierLast,
          sessions: 420,
          pageviews: 1000,
          conversionIntents: 55,
          confirmedConversions: 26,
          conversionRatePct: 6.2,
          avgActiveTimeMs: 46_000,
          avgMaxScrollPct: 72,
          clientErrors: 2,
          lcpP75Ms: null,
          inpP75Ms: null,
          clsP75: null,
          lcpAvgMs: 1700,
          inpAvgMs: 90,
          clsAvg: 0.03,
          cwvAggregation: "weighted_daily_mean",
        },
      ];
      break;
    }

    case "commercial_drop":
      bundle.period.confirmedConversions = 18;
      bundle.previousPeriod!.confirmedConversions = 60;
      bundle.deltas = { sessionsPct: 0, pageviewsPct: 0, confirmedLeadsPct: -70 };
      break;

    case "form_friction":
      bundle.formFriction = [
        {
          formId: "primary-inquiry-form",
          path: "/contact",
          sectionId: "contact-form",
          starts: 65,
          submitAttempts: 18,
          validationErrors: 22,
          abandons: 47,
          confirmedConversions: 12,
          startToSubmitRatePct: 27.7,
          startToConversionRatePct: 18.5,
          abandonRatePct: 72.3,
          avgErrorCount: 1.2,
          topDropOffFields: [
            { field: "phone", count: 21 },
            { field: "email", count: 18 },
          ],
          topErrorFields: [{ field: "email", count: 14 }],
        },
      ];
      break;

    case "partial_instrumentation":
      bundle.dataQuality.blueprintCoverage = {
        pageCount: 5,
        sectionCount: 2,
        interactionCount: 1,
        funnelCount: 0,
        coverageLevel: "partial",
      };
      break;

    case "funnel_dropoff":
      bundle.funnels = [
        {
          id: "primary-funnel",
          name: "Primary Conversion Funnel",
          primary: true,
          source: "blueprint",
          overallConversionRatePct: 15,
          metricDefinitions: [],
          dataQuality: bundle.dataQuality,
          steps: [
            {
              id: "visit",
              label: "Landing Page",
              matchKind: "page_view",
              matchValue: "/",
              sessions: 400,
              events: 400,
              conversionFromStartPct: 100,
              conversionFromPrevPct: 100,
              dropOffFromPrev: 0,
              dropOffRatePct: 0,
              authority: "browser_observed",
            },
            {
              id: "form",
              label: "Lead Form",
              matchKind: "form_start",
              matchValue: "primary-inquiry-form",
              sessions: 60,
              events: 60,
              conversionFromStartPct: 15,
              conversionFromPrevPct: 15,
              dropOffFromPrev: 340,
              dropOffRatePct: 85,
              authority: "browser_observed",
            },
          ],
        },
      ];
      break;
  }

  return bundle;
}
