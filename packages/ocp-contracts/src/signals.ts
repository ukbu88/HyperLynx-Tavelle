import { z } from "zod";
import { OcpDataQualitySchema } from "./analytics.js";
import { OcpEventAuthoritySchema } from "./events.js";

/**
 * Phase 05 deterministic signal, evidence, clustering, lifecycle, and monitoring
 * configuration contracts. Pure JavaScript (zero `node:*` imports) and free of
 * circular imports with `system1.ts`.
 */

export const OcpEvidenceKindSchema = z.enum([
  "verified_observation",
  "statistical_relationship",
  "hypothesis",
  "model_interpretation",
]);
export type OcpEvidenceKind = z.infer<typeof OcpEvidenceKindSchema>;

export const OcpAggregationKindSchema = z.enum([
  "exact_count",
  "rate",
  "weighted_daily_mean",
  "measured_percentile",
  "median",
  "unavailable",
]);
export type OcpAggregationKind = z.infer<typeof OcpAggregationKindSchema>;

export const OcpEvidenceRecordSchema = z.object({
  id: z.string().trim().min(1).max(160),
  kind: OcpEvidenceKindSchema,
  metricKey: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(200),
  value: z.number().finite().nullable(),
  baselineValue: z.number().finite().nullable(),
  delta: z.number().finite().nullable(),
  deltaPct: z.number().finite().nullable(),
  unit: z.string().trim().min(1).max(40),
  numerator: z.number().finite().nullable(),
  denominator: z.number().finite().nullable(),
  sampleSize: z.number().int().min(0),
  baselineSampleSize: z.number().int().min(0).nullable(),
  aggregationKind: OcpAggregationKindSchema,
  authority: OcpEventAuthoritySchema,
  windowStart: z.string().trim().min(1).max(64),
  windowEnd: z.string().trim().min(1).max(64),
  notes: z.string().trim().max(500).optional(),
});
export type OcpEvidenceRecord = z.infer<typeof OcpEvidenceRecordSchema>;

export const OcpSignalScopeKindSchema = z.enum([
  "website",
  "business",
  "cluster",
  "portfolio",
]);
export type OcpSignalScopeKind = z.infer<typeof OcpSignalScopeKindSchema>;

export const OcpMonitoringCadenceSchema = z.enum([
  "realtime_reliability",
  "periodic_operational",
  "statistical_performance",
  "commercial_outcome",
  "portfolio_trend",
]);
export type OcpMonitoringCadence = z.infer<typeof OcpMonitoringCadenceSchema>;

export const OcpSignalCategorySchema = z.enum([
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
  "cross_business_pattern",
]);
export type OcpSignalCategory = z.infer<typeof OcpSignalCategorySchema>;

export const OcpSignalDirectionSchema = z.enum([
  "negative",
  "positive",
  "neutral",
  "data_quality",
]);
export type OcpSignalDirection = z.infer<typeof OcpSignalDirectionSchema>;

export const OcpSignalSeveritySchema = z.enum([
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);
export type OcpSignalSeverity = z.infer<typeof OcpSignalSeveritySchema>;

export const OcpSignalLifecycleStatusSchema = z.enum([
  "new",
  "ongoing",
  "acknowledged",
  "investigating",
  "snoozed",
  "suppressed",
  "dismissed",
  "resolved",
  "reopened",
]);
export type OcpSignalLifecycleStatus = z.infer<typeof OcpSignalLifecycleStatusSchema>;

export const OcpSignalActionKindSchema = z.enum([
  "acknowledge",
  "snooze",
  "dismiss",
  "resolve",
  "reopen",
  "suppress",
]);
export type OcpSignalActionKind = z.infer<typeof OcpSignalActionKindSchema>;

export const OcpSignalActionInputSchema = z
  .object({
    action: OcpSignalActionKindSchema,
    reason: z.string().trim().max(1000).optional(),
    snoozeUntil: z.string().trim().max(64).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === "dismiss" && (!val.reason || val.reason.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Dismissing a signal requires a reason of at least 3 characters.",
      });
    }
  });
export type OcpSignalActionInput = z.infer<typeof OcpSignalActionInputSchema>;

export const OcpSignalObservationWindowSchema = z.object({
  from: z.string().trim().min(1).max(64),
  to: z.string().trim().min(1).max(64),
  windowDays: z.number().int().min(1),
  baselineFrom: z.string().trim().max(64).nullable().optional(),
  baselineTo: z.string().trim().max(64).nullable().optional(),
  cadence: OcpMonitoringCadenceSchema,
});
export type OcpSignalObservationWindow = z.infer<typeof OcpSignalObservationWindowSchema>;

export const OcpSignalRecordSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  scopeKind: OcpSignalScopeKindSchema,
  scopeTargetId: z.string().trim().min(1).max(160),
  businessId: z.string().trim().max(120).nullable(),
  environmentId: z.string().trim().max(120).nullable(),
  clusterId: z.string().trim().max(120).nullable(),
  signalCode: z.string().trim().min(1).max(120),
  fingerprint: z.string().trim().min(1).max(200),
  evidenceHash: z.string().trim().min(1).max(128),
  category: OcpSignalCategorySchema,
  direction: OcpSignalDirectionSchema,
  severity: OcpSignalSeveritySchema,
  status: OcpSignalLifecycleStatusSchema,
  priorityScore: z.number().finite().min(0).max(100),
  commercialRelevance: z.number().finite().min(0).max(100),
  confidence: z.number().finite().min(0).max(1),
  urgency: z.number().finite().min(0).max(100),
  estimatedImpact: z.number().finite().min(0).max(100),
  humanEffortRequired: z.number().finite().min(0).max(100),
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().min(1).max(2000),
  observationWindow: OcpSignalObservationWindowSchema,
  evidence: z.array(OcpEvidenceRecordSchema),
  dataQuality: OcpDataQualitySchema,
  groupId: z.string().trim().max(160).nullable(),
  isNewIssue: z.boolean(),
  investigationEligible: z.boolean(),
  system1Summary: z.record(z.string(), z.unknown()).nullable().default(null),
  dismissalReason: z.string().trim().max(1000).nullable().optional(),
  suppressionReason: z.string().trim().max(1000).nullable().optional(),
  snoozedUntil: z.string().trim().max(64).nullable().optional(),
  occurrenceCount: z.number().int().min(1),
  materialChangeCount: z.number().int().min(0),
  firstSeenAt: z.string().trim().min(1).max(64),
  lastSeenAt: z.string().trim().min(1).max(64),
  resolvedAt: z.string().trim().max(64).nullable().optional(),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpSignalRecord = z.infer<typeof OcpSignalRecordSchema>;

export const OcpSignalGroupSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  groupKey: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().min(1).max(2000),
  category: OcpSignalCategorySchema,
  severity: OcpSignalSeveritySchema,
  priorityScore: z.number().finite().min(0).max(100),
  affectedBusinessIds: z.array(z.string()),
  affectedBusinessNames: z.array(z.string()),
  signalIds: z.array(z.string()),
  memberCount: z.number().int().min(1),
  status: OcpSignalLifecycleStatusSchema,
  firstSeenAt: z.string().trim().min(1).max(64),
  lastSeenAt: z.string().trim().min(1).max(64),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpSignalGroup = z.infer<typeof OcpSignalGroupSchema>;

export const OcpBusinessClusterCriteriaSchema = z.object({
  industries: z.array(z.string().trim().min(1).max(120)).optional(),
  geographicMarkets: z.array(z.string().trim().min(1).max(120)).optional(),
  businessModels: z.array(z.string().trim().min(1).max(120)).optional(),
  managedServices: z.array(z.string().trim().min(1).max(120)).optional(),
  tags: z.array(z.string().trim().min(1).max(120)).optional(),
  businessIds: z.array(z.string().trim().min(1).max(120)).optional(),
});
export type OcpBusinessClusterCriteria = z.infer<typeof OcpBusinessClusterCriteriaSchema>;

export const OcpBusinessClusterSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(160),
  slug: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  criteria: OcpBusinessClusterCriteriaSchema,
  minCohortSize: z.number().int().min(2).max(100).default(3),
  enabled: z.boolean().default(true),
  createdAt: z.string().trim().min(1).max(64),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpBusinessCluster = z.infer<typeof OcpBusinessClusterSchema>;

export const OcpBusinessClusterInputSchema = OcpBusinessClusterSchema.omit({
  id: true,
  orgId: true,
  createdAt: true,
  updatedAt: true,
});
export type OcpBusinessClusterInput = z.infer<typeof OcpBusinessClusterInputSchema>;

export const OcpMonitoringCadenceConfigSchema = z.object({
  cadence: OcpMonitoringCadenceSchema,
  enabled: z.boolean().default(true),
  intervalMinutes: z.number().int().min(5).max(10080),
  windowDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  minSampleSize: z.number().int().min(5).max(10000).default(30),
  effectSizePct: z.number().finite().min(1).max(500).default(20),
  maxFreshnessMinutes: z.number().int().min(15).max(10080).default(1440),
});
export type OcpMonitoringCadenceConfig = z.infer<typeof OcpMonitoringCadenceConfigSchema>;

export const OcpNotificationPolicySchema = z.object({
  urgentSeverityThreshold: OcpSignalSeveritySchema.default("high"),
  cooldownMinutes: z.number().int().min(0).max(10080).default(240),
  digestEnabled: z.boolean().default(true),
  suppressInsufficientEvidence: z.boolean().default(true),
  maxAlertsPerDay: z.number().int().min(1).max(100).default(10),
});
export type OcpNotificationPolicy = z.infer<typeof OcpNotificationPolicySchema>;

export const OcpInferenceBudgetConfigSchema = z.object({
  dailyModelCallLimit: z.number().int().min(0).max(10000).default(25),
  dailyTokenLimit: z.number().int().min(0).max(5000000).default(50000),
  dailyCostMicroUsdLimit: z.number().int().min(0).max(100000000).default(100000),
  maxConcurrency: z.number().int().min(1).max(20).default(4),
  cacheTtlMinutes: z.number().int().min(5).max(10080).default(360),
});
export type OcpInferenceBudgetConfig = z.infer<typeof OcpInferenceBudgetConfigSchema>;

export const OcpMonitoringConfigSchema = z.object({
  id: z.string().trim().min(1).max(160).optional(),
  orgId: z.string().trim().min(1).max(120).optional(),
  scopeKind: OcpSignalScopeKindSchema,
  scopeTargetId: z.string().trim().min(1).max(160),
  enabled: z.boolean().default(true),
  cadences: z.array(OcpMonitoringCadenceConfigSchema),
  notificationPolicy: OcpNotificationPolicySchema,
  budget: OcpInferenceBudgetConfigSchema,
  updatedAt: z.string().trim().max(64).optional(),
  updatedBy: z.string().trim().max(120).optional(),
});
export type OcpMonitoringConfig = z.infer<typeof OcpMonitoringConfigSchema>;

export const OcpMonitoringConfigInputSchema = OcpMonitoringConfigSchema.omit({
  id: true,
  orgId: true,
  updatedAt: true,
  updatedBy: true,
});
export type OcpMonitoringConfigInput = z.infer<typeof OcpMonitoringConfigInputSchema>;
