import { z } from "zod";
import { OcpBlueprintSummarySchema, OcpFunnelStepMatchKindSchema } from "./blueprint.js";
import { OcpBusinessContextSchema } from "./context.js";
import { OcpEventAuthoritySchema } from "./events.js";

export const OcpMetricUnitSchema = z.enum([
  "count",
  "pct",
  "ms",
  "mins",
  "ratio",
  "cents",
  "score",
]);
export type OcpMetricUnit = z.infer<typeof OcpMetricUnitSchema>;

export const OcpMetricDefinitionSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(500),
  numerator: z.string().trim().min(1).max(240),
  denominator: z.string().trim().min(1).max(240),
  unit: OcpMetricUnitSchema,
});
export type OcpMetricDefinition = z.infer<typeof OcpMetricDefinitionSchema>;

export const OcpDataQualityStatusSchema = z.enum([
  "sufficient",
  "low_sample",
  "not_instrumented",
  "no_activity",
]);
export type OcpDataQualityStatus = z.infer<typeof OcpDataQualityStatusSchema>;

export const OcpCwvAggregationKindSchema = z.enum([
  "weighted_daily_mean",
  "measured_percentile",
  "unavailable",
]);
export type OcpCwvAggregationKind = z.infer<typeof OcpCwvAggregationKindSchema>;

export const OcpBlueprintCoverageSchema = z.object({
  pageCount: z.number().int().min(0),
  sectionCount: z.number().int().min(0),
  interactionCount: z.number().int().min(0),
  funnelCount: z.number().int().min(0),
  coverageLevel: z.enum(["complete", "partial", "minimal", "missing"]),
});
export type OcpBlueprintCoverage = z.infer<typeof OcpBlueprintCoverageSchema>;

export const OcpDataQualitySchema = z.object({
  sampleSize: z.number().int().min(0),
  windowDays: z.number().int().min(1),
  status: OcpDataQualityStatusSchema,
  instrumentedCapabilities: z.array(z.string()).default([]),
  missingCapabilities: z.array(z.string()).default([]),
  lateEventsCount: z.number().int().min(0).default(0),
  duplicateEventsCount: z.number().int().min(0).nullable().default(null),
  cwvAggregationKind: OcpCwvAggregationKindSchema.optional(),
  blueprintCoverage: OcpBlueprintCoverageSchema.optional(),
  freshnessAgeMinutes: z.number().finite().min(0).nullable().optional(),
  metricPrecisionNotes: z.array(z.string()).optional(),
  note: z.string().trim().max(500).optional(),
});
export type OcpDataQuality = z.infer<typeof OcpDataQualitySchema>;

export const OcpFunnelStepResultSchema = z.object({
  id: z.string(),
  label: z.string(),
  matchKind: OcpFunnelStepMatchKindSchema,
  matchValue: z.string(),
  authority: OcpEventAuthoritySchema.optional(),
  sessions: z.number().int().min(0),
  events: z.number().int().min(0),
  conversionFromStartPct: z.number().finite().min(0).max(100),
  conversionFromPrevPct: z.number().finite().min(0).max(100).nullable(),
  dropOffFromPrev: z.number().int().min(0),
  dropOffRatePct: z.number().finite().min(0).max(100).nullable(),
});
export type OcpFunnelStepResult = z.infer<typeof OcpFunnelStepResultSchema>;

export const OcpFunnelSourceSchema = z.enum(["blueprint", "configured", "fallback"]);
export type OcpFunnelSource = z.infer<typeof OcpFunnelSourceSchema>;

export const OcpFunnelReportSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  primary: z.boolean().optional(),
  source: OcpFunnelSourceSchema,
  steps: z.array(OcpFunnelStepResultSchema),
  overallConversionRatePct: z.number().finite().min(0).max(100),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
  dataQuality: OcpDataQualitySchema,
});
export type OcpFunnelReport = z.infer<typeof OcpFunnelReportSchema>;

export const OcpFieldCountItemSchema = z.object({
  field: z.string(),
  count: z.number().int().min(0),
});
export type OcpFieldCountItem = z.infer<typeof OcpFieldCountItemSchema>;

export const OcpFormFrictionItemSchema = z.object({
  formId: z.string(),
  path: z.string().optional(),
  sectionId: z.string().nullable().optional(),
  starts: z.number().int().min(0),
  submitAttempts: z.number().int().min(0),
  validationErrors: z.number().int().min(0),
  abandons: z.number().int().min(0),
  confirmedConversions: z.number().int().min(0),
  startToSubmitRatePct: z.number().finite().min(0).max(100).nullable(),
  startToConversionRatePct: z.number().finite().min(0).max(100).nullable(),
  abandonRatePct: z.number().finite().min(0).max(100).nullable(),
  avgErrorCount: z.number().finite().min(0).nullable(),
  topDropOffFields: z.array(OcpFieldCountItemSchema).default([]),
  topErrorFields: z.array(OcpFieldCountItemSchema).default([]),
});
export type OcpFormFrictionItem = z.infer<typeof OcpFormFrictionItemSchema>;

export const OcpFormFrictionReportSchema = z.object({
  windowDays: z.number().int().min(1),
  items: z.array(OcpFormFrictionItemSchema),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
  dataQuality: OcpDataQualitySchema,
});
export type OcpFormFrictionReport = z.infer<typeof OcpFormFrictionReportSchema>;

export const OcpCtaPerformanceItemSchema = z.object({
  targetId: z.string(),
  label: z.string().nullable().optional(),
  sectionId: z.string().nullable().optional(),
  path: z.string().optional(),
  intent: z.string().nullable().optional(),
  impressions: z.number().int().min(0),
  clicks: z.number().int().min(0),
  sessionsClicked: z.number().int().min(0),
  ctrPct: z.number().finite().min(0).nullable(),
});
export type OcpCtaPerformanceItem = z.infer<typeof OcpCtaPerformanceItemSchema>;

export const OcpNavigationFlowItemSchema = z.object({
  fromPath: z.string(),
  destinationPath: z.string(),
  navRegion: z.string().nullable().optional(),
  targetId: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  clicks: z.number().int().min(0),
  sessions: z.number().int().min(0),
});
export type OcpNavigationFlowItem = z.infer<typeof OcpNavigationFlowItemSchema>;

export const OcpInteractionsReportSchema = z.object({
  windowDays: z.number().int().min(1),
  ctas: z.array(OcpCtaPerformanceItemSchema),
  navigationFlows: z.array(OcpNavigationFlowItemSchema),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
  dataQuality: OcpDataQualitySchema,
});
export type OcpInteractionsReport = z.infer<typeof OcpInteractionsReportSchema>;

export const OcpMediaItemReportSchema = z.object({
  mediaId: z.string(),
  path: z.string().optional(),
  sectionId: z.string().nullable().optional(),
  plays: z.number().int().min(0),
  reached25: z.number().int().min(0),
  reached50: z.number().int().min(0),
  reached75: z.number().int().min(0),
  completions: z.number().int().min(0),
  completionRatePct: z.number().finite().min(0).max(100).nullable(),
});
export type OcpMediaItemReport = z.infer<typeof OcpMediaItemReportSchema>;

export const OcpMediaReportSchema = z.object({
  windowDays: z.number().int().min(1),
  items: z.array(OcpMediaItemReportSchema),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
  dataQuality: OcpDataQualitySchema,
});
export type OcpMediaReport = z.infer<typeof OcpMediaReportSchema>;

export const OcpDeploymentComparisonItemSchema = z.object({
  deploymentId: z.string(),
  appVersion: z.string().nullable().optional(),
  gitSha: z.string().nullable().optional(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  sessions: z.number().int().min(0),
  pageviews: z.number().int().min(0),
  conversionIntents: z.number().int().min(0),
  confirmedConversions: z.number().int().min(0),
  conversionRatePct: z.number().finite().min(0).max(100).nullable(),
  avgActiveTimeMs: z.number().finite().min(0).nullable(),
  avgMaxScrollPct: z.number().finite().min(0).max(100).nullable(),
  clientErrors: z.number().int().min(0),
  lcpP75Ms: z.number().finite().min(0).nullable(),
  inpP75Ms: z.number().finite().min(0).nullable(),
  clsP75: z.number().finite().min(0).nullable(),
  lcpAvgMs: z.number().finite().min(0).nullable().optional(),
  inpAvgMs: z.number().finite().min(0).nullable().optional(),
  clsAvg: z.number().finite().min(0).nullable().optional(),
  cwvAggregation: OcpCwvAggregationKindSchema.optional(),
  blueprintHash: z.string().nullable().optional(),
});
export type OcpDeploymentComparisonItem = z.infer<typeof OcpDeploymentComparisonItemSchema>;

export const OcpDeploymentComparisonSchema = z.object({
  windowDays: z.number().int().min(1),
  deployments: z.array(OcpDeploymentComparisonItemSchema),
  delta: z.record(z.string(), z.number().finite().nullable()).optional(),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
  dataQuality: OcpDataQualitySchema,
});
export type OcpDeploymentComparison = z.infer<typeof OcpDeploymentComparisonSchema>;

export const OcpExperimentVariantMetricsSchema = z.object({
  variant: z.string(),
  sessions: z.number().int().min(0),
  pageviews: z.number().int().min(0),
  conversionIntents: z.number().int().min(0),
  confirmedConversions: z.number().int().min(0),
  conversionRatePct: z.number().finite().min(0).max(100).nullable(),
  avgActiveTimeMs: z.number().finite().min(0).nullable(),
  avgMaxScrollPct: z.number().finite().min(0).max(100).nullable(),
});
export type OcpExperimentVariantMetrics = z.infer<typeof OcpExperimentVariantMetricsSchema>;

export const OcpExperimentComparisonItemSchema = z.object({
  experimentId: z.string(),
  name: z.string().nullable().optional(),
  status: z.enum(["draft", "active", "paused", "completed", "observed_only"]).optional(),
  primaryMetric: z.string().nullable().optional(),
  variants: z.array(OcpExperimentVariantMetricsSchema),
  sampleSufficient: z.boolean(),
});
export type OcpExperimentComparisonItem = z.infer<typeof OcpExperimentComparisonItemSchema>;

export const OcpExperimentComparisonSchema = z.object({
  windowDays: z.number().int().min(1),
  experiments: z.array(OcpExperimentComparisonItemSchema),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
  dataQuality: OcpDataQualitySchema,
});
export type OcpExperimentComparison = z.infer<typeof OcpExperimentComparisonSchema>;

export const OcpCommercialStageSummarySchema = z.object({
  stage: z.string(),
  label: z.string(),
  count: z.number().int().min(0),
  conversionFromStartPct: z.number().finite().min(0).max(100).nullable(),
  conversionFromPrevPct: z.number().finite().min(0).max(100).nullable(),
  medianHoursToStage: z.number().finite().min(0).nullable(),
});
export type OcpCommercialStageSummary = z.infer<typeof OcpCommercialStageSummarySchema>;

export const OcpCommercialFunnelReportSchema = z.object({
  windowDays: z.number().int().min(1),
  stages: z.array(OcpCommercialStageSummarySchema),
  attributedLeads: z.number().int().min(0),
  wonCount: z.number().int().min(0),
  wonRevenueCents: z.number().int().min(0).nullable(),
  revenueVisible: z.boolean(),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
  dataQuality: OcpDataQualitySchema,
});
export type OcpCommercialFunnelReport = z.infer<typeof OcpCommercialFunnelReportSchema>;

export const OcpPeriodMetricsSummarySchema = z.object({
  from: z.string(),
  to: z.string(),
  windowDays: z.number().int().min(1),
  sessions: z.number().int().min(0),
  pageviews: z.number().int().min(0),
  conversionIntents: z.number().int().min(0),
  confirmedConversions: z.number().int().min(0),
  avgActiveTimeMs: z.number().finite().min(0).nullable(),
  avgMaxScrollPct: z.number().finite().min(0).max(100).nullable(),
  clientErrors: z.number().int().min(0),
  lcpP75Ms: z.number().finite().min(0).nullable(),
  inpP75Ms: z.number().finite().min(0).nullable(),
  clsP75: z.number().finite().min(0).nullable(),
  lcpAvgMs: z.number().finite().min(0).nullable().optional(),
  inpAvgMs: z.number().finite().min(0).nullable().optional(),
  clsAvg: z.number().finite().min(0).nullable().optional(),
  cwvAggregation: OcpCwvAggregationKindSchema.optional(),
});
export type OcpPeriodMetricsSummary = z.infer<typeof OcpPeriodMetricsSummarySchema>;

export const OcpTopPageSummarySchema = z.object({
  path: z.string(),
  pageviews: z.number().int().min(0),
  sessions: z.number().int().min(0),
  avgActiveTimeMs: z.number().finite().min(0).nullable().optional(),
  avgMaxScrollPct: z.number().finite().min(0).max(100).nullable().optional(),
  conversionIntents: z.number().int().min(0).default(0),
  confirmedConversions: z.number().int().min(0).default(0),
  exitRatePct: z.number().finite().min(0).max(100).nullable().optional(),
});
export type OcpTopPageSummary = z.infer<typeof OcpTopPageSummarySchema>;

export const OcpTopSectionSummarySchema = z.object({
  path: z.string(),
  sectionId: z.string(),
  views: z.number().int().min(0),
  avgActiveViewMs: z.number().finite().min(0).nullable().optional(),
  exitAfterCount: z.number().int().min(0).default(0),
  ctaClicks: z.number().int().min(0).default(0),
});
export type OcpTopSectionSummary = z.infer<typeof OcpTopSectionSummarySchema>;

/**
 * Compact, deterministic Phase 05 intelligence-ready context bundle.
 * Strictly aggregated — contains ZERO raw event arrays or visitor PII.
 */
export const OcpIntelligenceContextBundleSchema = z.object({
  schemaVersion: z.string().trim().min(1).max(20),
  generatedAt: z.string(),
  environmentId: z.string().optional(),
  siteKey: z.string().optional(),
  period: OcpPeriodMetricsSummarySchema,
  previousPeriod: OcpPeriodMetricsSummarySchema.nullable().default(null),
  deltas: z.record(z.string(), z.number().finite().nullable()).default({}),
  dataQuality: OcpDataQualitySchema,
  funnels: z.array(OcpFunnelReportSchema).default([]),
  topPages: z.array(OcpTopPageSummarySchema).default([]),
  topSections: z.array(OcpTopSectionSummarySchema).default([]),
  formFriction: z.array(OcpFormFrictionItemSchema).default([]),
  deployments: z.array(OcpDeploymentComparisonItemSchema).default([]),
  experiments: z.array(OcpExperimentComparisonItemSchema).default([]),
  blueprintSummary: OcpBlueprintSummarySchema.nullable().default(null),
  businessContext: OcpBusinessContextSchema.nullable().default(null),
  commercialOutcomes: OcpCommercialFunnelReportSchema.nullable().default(null),
  revenueVisible: z.boolean().default(false),
  metricDefinitions: z.array(OcpMetricDefinitionSchema).default([]),
});
export type OcpIntelligenceContextBundle = z.infer<typeof OcpIntelligenceContextBundleSchema>;
