import { z } from "zod";
import { OcpDataQualitySchema } from "./analytics.js";
import { OcpBlueprintSummarySchema } from "./blueprint.js";
import { OcpBusinessContextSchema } from "./context.js";
import {
  OcpEvidenceRecordSchema,
  OcpMonitoringCadenceSchema,
  OcpSignalCategorySchema,
  OcpSignalDirectionSchema,
  OcpSignalLifecycleStatusSchema,
  OcpSignalObservationWindowSchema,
  OcpSignalScopeKindSchema,
  OcpSignalSeveritySchema,
} from "./signals.js";

/**
 * Phase 05 provider-independent System 1 (e.g. Jev) triage, investigation queue,
 * monitoring jobs, inference usage, attention digest, and Phase 06 contract stubs.
 * Pure JavaScript (zero `node:*` imports) and imports one-way from `signals.ts`.
 */

export const OcpSystem1InputSchema = z.object({
  signalCode: z.string().trim().min(1).max(120),
  category: OcpSignalCategorySchema,
  direction: OcpSignalDirectionSchema,
  severity: OcpSignalSeveritySchema,
  scopeKind: OcpSignalScopeKindSchema,
  businessName: z.string().trim().max(160).optional(),
  clusterName: z.string().trim().max(160).optional(),
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().min(1).max(2000),
  evidence: z.array(OcpEvidenceRecordSchema),
  dataQuality: OcpDataQualitySchema,
  businessContext: OcpBusinessContextSchema.nullable(),
  blueprintSummary: OcpBlueprintSummarySchema.nullable(),
  relatedSignalTitles: z.array(z.string().trim().max(240)),
  observationWindow: OcpSignalObservationWindowSchema,
});
export type OcpSystem1Input = z.infer<typeof OcpSystem1InputSchema>;

export const OcpSystem1ClassificationSchema = z.enum([
  "urgent_incident",
  "commercial_risk",
  "growth_opportunity",
  "instrumentation_issue",
  "benign_variance",
  "insufficient_evidence",
]);
export type OcpSystem1Classification = z.infer<typeof OcpSystem1ClassificationSchema>;

export const OcpSystem1AssessmentSchema = z.object({
  epistemicKind: z.literal("model_interpretation").default("model_interpretation"),
  provider: z.string().trim().min(1).max(80),
  model: z.string().trim().min(1).max(120),
  classification: OcpSystem1ClassificationSchema,
  commercialRelevanceScore: z.number().finite().min(0).max(100),
  commercialRelevanceRationale: z.string().trim().min(1).max(1000),
  missingInformation: z.array(z.string().trim().max(300)),
  recommendedPriorityAdjustment: z.number().finite().min(-25).max(25),
  relatedSignalIds: z.array(z.string().trim().min(1).max(160)),
  escalateToSystem2: z.boolean(),
  escalationReason: z.string().trim().max(600).nullable().optional(),
  suggestedQuestions: z.array(z.string().trim().max(400)),
  externalResearchUseful: z.boolean(),
  externalResearchReason: z.string().trim().max(600).nullable().optional(),
  briefSummary: z.string().trim().min(1).max(1000),
  tokensUsed: z.number().int().min(0).nullable().optional(),
  estimatedCostMicroUsd: z.number().int().min(0).nullable().optional(),
  cached: z.boolean().optional(),
  assessedAt: z.string().trim().min(1).max(64),
});
export type OcpSystem1Assessment = z.infer<typeof OcpSystem1AssessmentSchema>;

export const OcpInvestigationStatusSchema = z.enum([
  "queued",
  "ready_for_system2",
  "in_review",
  "completed",
  "dismissed",
]);
export type OcpInvestigationStatus = z.infer<typeof OcpInvestigationStatusSchema>;

export const OcpInvestigationBlueprintContentSchema = z.object({
  routes: z.array(z.string()),
  offers: z.array(z.string()),
  permittedChangeTargetIds: z.array(z.string()),
  blueprintHash: z.string().nullable().optional(),
  coverageLevel: z.string().nullable().optional(),
});
export type OcpInvestigationBlueprintContent = z.infer<
  typeof OcpInvestigationBlueprintContentSchema
>;

export const OcpInvestigationRecordSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  triggeringSignalId: z.string().trim().max(160).nullable(),
  groupId: z.string().trim().max(160).nullable(),
  status: OcpInvestigationStatusSchema,
  priorityScore: z.number().finite().min(0).max(100),
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().min(1).max(2000),
  affectedBusinessIds: z.array(z.string()),
  affectedWebsiteIds: z.array(z.string()),
  supportingMetrics: z.array(OcpEvidenceRecordSchema),
  observationPeriod: OcpSignalObservationWindowSchema,
  relevantBlueprintContent: OcpInvestigationBlueprintContentSchema,
  relevantBusinessObjectives: z.array(z.string()),
  dataLimitations: z.array(z.string()),
  relatedFindingIds: z.array(z.string()),
  suggestedQuestions: z.array(z.string()),
  externalResearchUseful: z.boolean(),
  externalResearchTopics: z.array(z.string()),
  recommendedSystem2Provider: z.string().trim().min(1).max(80).default("gemini"),
  system1Classification: OcpSystem1ClassificationSchema.nullable().optional(),
  createdAt: z.string().trim().min(1).max(64),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpInvestigationRecord = z.infer<typeof OcpInvestigationRecordSchema>;

export const OcpMonitoringJobStatusSchema = z.enum([
  "pending",
  "running",
  "completed",
  "failed",
  "retrying",
  "skipped_duplicate",
]);
export type OcpMonitoringJobStatus = z.infer<typeof OcpMonitoringJobStatusSchema>;

export const OcpMonitoringJobCheckpointSchema = z.object({
  completedBusinessIds: z.array(z.string()),
});
export type OcpMonitoringJobCheckpoint = z.infer<typeof OcpMonitoringJobCheckpointSchema>;

export const OcpMonitoringJobSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  dedupeKey: z.string().trim().min(1).max(240),
  scopeKind: OcpSignalScopeKindSchema,
  scopeTargetId: z.string().trim().min(1).max(160),
  cadence: OcpMonitoringCadenceSchema,
  status: OcpMonitoringJobStatusSchema,
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  nextRetryAt: z.string().trim().max(64).nullable().optional(),
  checkpoint: OcpMonitoringJobCheckpointSchema,
  checksRun: z.number().int().min(0),
  signalsDetected: z.number().int().min(0),
  modelCalls: z.number().int().min(0),
  cacheHits: z.number().int().min(0),
  deterministicSkips: z.number().int().min(0),
  errorMessage: z.string().trim().max(2000).nullable().optional(),
  startedAt: z.string().trim().max(64).nullable().optional(),
  finishedAt: z.string().trim().max(64).nullable().optional(),
  createdAt: z.string().trim().min(1).max(64),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpMonitoringJob = z.infer<typeof OcpMonitoringJobSchema>;

export const OcpInferenceUsageSummarySchema = z.object({
  orgId: z.string().trim().min(1).max(120),
  day: z.string().trim().min(1).max(32),
  businessId: z.string().trim().max(120).nullable(),
  modelCalls: z.number().int().min(0),
  cacheHits: z.number().int().min(0),
  deterministicSkips: z.number().int().min(0),
  fallbackCalls: z.number().int().min(0),
  budgetBlockedCalls: z.number().int().min(0),
  tokensUsed: z.number().int().min(0),
  estimatedCostMicroUsd: z.number().int().min(0),
  dailyModelCallLimit: z.number().int().min(0).optional(),
  dailyTokenLimit: z.number().int().min(0).optional(),
  dailyCostMicroUsdLimit: z.number().int().min(0).optional(),
});
export type OcpInferenceUsageSummary = z.infer<typeof OcpInferenceUsageSummarySchema>;

export const OcpAttentionDigestFindingSchema = z.object({
  id: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(240),
  severity: OcpSignalSeveritySchema,
  priorityScore: z.number().finite().min(0).max(100),
  businessId: z.string().trim().max(120).nullable(),
  status: OcpSignalLifecycleStatusSchema,
});
export type OcpAttentionDigestFinding = z.infer<typeof OcpAttentionDigestFindingSchema>;

export const OcpAttentionDigestGroupSchema = z.object({
  id: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(240),
  memberCount: z.number().int().min(1),
  severity: OcpSignalSeveritySchema,
  priorityScore: z.number().finite().min(0).max(100),
});
export type OcpAttentionDigestGroup = z.infer<typeof OcpAttentionDigestGroupSchema>;

export const OcpAttentionDigestSchema = z.object({
  kind: z.enum(["daily", "weekly"]),
  orgId: z.string().trim().min(1).max(120),
  generatedAt: z.string().trim().min(1).max(64),
  periodFrom: z.string().trim().min(1).max(64),
  periodTo: z.string().trim().min(1).max(64),
  totalBusinesses: z.number().int().min(0),
  operatingNormallyCount: z.number().int().min(0),
  requiringInvestigationCount: z.number().int().min(0),
  urgentCount: z.number().int().min(0),
  groupedIssueCount: z.number().int().min(0),
  newSignalsCount: z.number().int().min(0),
  ongoingSignalsCount: z.number().int().min(0),
  resolvedSignalsCount: z.number().int().min(0),
  topFindings: z.array(OcpAttentionDigestFindingSchema),
  topGroups: z.array(OcpAttentionDigestGroupSchema),
  weeklyDigestBatch: z.array(OcpAttentionDigestFindingSchema).optional(),
  dataQualityNotes: z.array(z.string()),
  summaryText: z.string().trim().min(1).max(4000),
});
export type OcpAttentionDigest = z.infer<typeof OcpAttentionDigestSchema>;

// Phase 06 contract stubs (interfaces only — NO execution in Phase 05).

export const OcpResearchEvidenceItemSchema = z.object({
  sourceUrl: z.string().trim().min(1).max(2000),
  title: z.string().trim().min(1).max(300),
  snippet: z.string().trim().min(1).max(2000),
  fetchedAt: z.string().trim().min(1).max(64),
});
export type OcpResearchEvidenceItem = z.infer<typeof OcpResearchEvidenceItemSchema>;

export const OcpSystem2RequestSchema = z.object({
  investigationId: z.string().trim().min(1).max(160),
  provider: z.string().trim().min(1).max(80).default("gemini"),
  investigation: OcpInvestigationRecordSchema,
  businessContext: OcpBusinessContextSchema.nullable(),
  blueprintSummary: OcpBlueprintSummarySchema.nullable(),
  researchEvidence: z.array(OcpResearchEvidenceItemSchema).optional(),
});
export type OcpSystem2Request = z.infer<typeof OcpSystem2RequestSchema>;

export const OcpExternalResearchQuerySchema = z.object({
  provider: z.string().trim().min(1).max(80).default("tavily"),
  query: z.string().trim().min(1).max(500),
  topic: z.string().trim().max(120).optional(),
  maxResults: z.number().int().min(1).max(10).default(5),
  maxAgeHours: z.number().int().min(1).max(720).default(168),
});
export type OcpExternalResearchQuery = z.infer<typeof OcpExternalResearchQuerySchema>;

// Phase 06 System 2 reasoning outcome & recommendation contracts.

export const OcpSystem2OutcomeKindSchema = z.enum([
  "recommend_improvement",
  "recommend_experiment",
  "request_more_evidence",
  "continue_monitoring",
  "escalate_operational",
  "no_action_required",
]);
export type OcpSystem2OutcomeKind = z.infer<typeof OcpSystem2OutcomeKindSchema>;

export const OcpSystem2RecommendationSchema = z.object({
  id: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(240),
  description: z.string().trim().min(1).max(4000),
  hypothesis: z.string().trim().min(1).max(2000),
  actionType: z.enum([
    "content_change_proposal",
    "cta_update",
    "website_config_change",
    "feature_flag_adjustment",
    "experiment_variation",
    "repo_change_request",
    "custom_adapter",
  ]),
  proposedChangeTargetId: z.string().trim().max(160).nullable(),
  proposedPayload: z.record(z.string(), z.unknown()),
  expectedBenefit: z.string().trim().min(1).max(2000),
  uncertainty: z.string().trim().min(1).max(2000),
  potentialDrawbacks: z.array(z.string().trim().min(1).max(1000)),
  successMetrics: z.array(z.string().trim().min(1).max(200)),
  guardrailMetrics: z.array(z.string().trim().min(1).max(200)),
  rollbackStrategy: z.string().trim().min(1).max(2000),
  evidenceCitations: z.array(z.string().trim().min(1).max(500)),
  requiresHumanApproval: z.literal(true).default(true),
});
export type OcpSystem2Recommendation = z.infer<typeof OcpSystem2RecommendationSchema>;

export const OcpSystem2ResultSchema = z.object({
  id: z.string().trim().min(1).max(160),
  investigationId: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  epistemicKind: z.literal("model_interpretation").default("model_interpretation"),
  provider: z.string().trim().min(1).max(80),
  model: z.string().trim().min(1).max(120),
  outcomeKind: OcpSystem2OutcomeKindSchema,
  summary: z.string().trim().min(1).max(4000),
  evidenceCitations: z.array(z.string().trim().min(1).max(500)),
  hypotheses: z.array(z.string().trim().min(1).max(2000)),
  uncertaintyNotes: z.array(z.string().trim().min(1).max(1000)),
  dataLimitations: z.array(z.string().trim().min(1).max(1000)),
  recommendations: z.array(OcpSystem2RecommendationSchema),
  researchUsed: z.boolean(),
  researchRecordIds: z.array(z.string().trim().min(1).max(160)),
  tokensIn: z.number().int().min(0),
  tokensOut: z.number().int().min(0),
  estimatedCostMicroUsd: z.number().int().min(0),
  latencyMs: z.number().int().min(0),
  cached: z.boolean(),
  createdAt: z.string().trim().min(1).max(64),
});
export type OcpSystem2Result = z.infer<typeof OcpSystem2ResultSchema>;
