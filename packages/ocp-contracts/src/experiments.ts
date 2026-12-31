import { z } from "zod";

/**
 * Phase 08 managed experimentation, SRM & sequential statistics, outcome
 * evaluation, institutional learning memory, and simulation metrics contracts.
 * Pure JavaScript (zero `node:*` imports).
 */

export const OcpExperimentStatusSchema = z.enum([
  "draft",
  "running",
  "paused",
  "completed",
  "invalid_srm",
  "cancelled",
]);
export type OcpExperimentStatus = z.infer<typeof OcpExperimentStatusSchema>;

export const OcpEvaluationVerdictSchema = z.enum([
  "successful",
  "unsuccessful",
  "inconclusive",
  "insufficient_evidence",
  "srm_invalid",
]);
export type OcpEvaluationVerdict = z.infer<typeof OcpEvaluationVerdictSchema>;

export const OcpExperimentStatsSchema = z.object({
  srmChiSquared: z.number().finite().nullable(),
  srmPValue: z.number().finite().nullable(),
  srmPassed: z.boolean(),
  msprtLambda: z.number().finite().nullable(),
  alwaysValidPValue: z.number().finite().nullable(),
  controlRatePct: z.number().finite().nullable(),
  treatmentRatePct: z.number().finite().nullable(),
  relativeLiftPct: z.number().finite().nullable(),
  ciLowPct: z.number().finite().nullable(),
  ciHighPct: z.number().finite().nullable(),
  controlExposures: z.number().int().min(0),
  controlConversions: z.number().int().min(0),
  treatmentExposures: z.number().int().min(0),
  treatmentConversions: z.number().int().min(0),
  sampleSufficient: z.boolean(),
  durationSufficient: z.boolean(),
  guardrailsBreached: z.array(z.string().trim().min(1).max(200)),
  verdict: OcpEvaluationVerdictSchema,
});
export type OcpExperimentStats = z.infer<typeof OcpExperimentStatsSchema>;

export const OcpExperimentRecordSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  businessId: z.string().trim().min(1).max(120),
  environmentId: z.string().trim().max(120).nullable(),
  decisionId: z.string().trim().max(160).nullable(),
  name: z.string().trim().min(1).max(240),
  hypothesis: z.string().trim().min(1).max(2000),
  status: OcpExperimentStatusSchema,
  controlVariant: z.string().trim().min(1).max(80).default("control"),
  treatmentVariants: z.array(z.string().trim().min(1).max(80)).min(1),
  allocation: z.record(z.string(), z.number().finite().min(0).max(100)),
  primaryMetric: z.string().trim().min(1).max(160),
  guardrailMetrics: z.array(z.string().trim().min(1).max(160)),
  minSamplePerVariant: z.number().int().min(1).default(100),
  minDurationDays: z.number().int().min(1).default(7),
  evaluationWindowDays: z.number().int().min(1).default(14),
  alpha: z.number().finite().min(0.001).max(0.2).default(0.05),
  baselineMetrics: z.record(z.string(), z.number().finite().nullable()),
  latestStats: OcpExperimentStatsSchema.nullable(),
  startedAt: z.string().trim().max(64).nullable(),
  endedAt: z.string().trim().max(64).nullable(),
  createdAt: z.string().trim().min(1).max(64),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpExperimentRecord = z.infer<typeof OcpExperimentRecordSchema>;

export const OcpExperimentCreateInputSchema = OcpExperimentRecordSchema.omit({
  id: true,
  orgId: true,
  status: true,
  latestStats: true,
  startedAt: true,
  endedAt: true,
  createdAt: true,
  updatedAt: true,
});
export type OcpExperimentCreateInput = z.infer<typeof OcpExperimentCreateInputSchema>;

export const OcpEvaluationMethodologySchema = z.enum([
  "controlled_experiment",
  "observational_before_after",
  "difference_in_differences",
]);
export type OcpEvaluationMethodology = z.infer<typeof OcpEvaluationMethodologySchema>;

export const OcpCausalStrengthSchema = z.enum([
  "causal_randomized",
  "quasi_experimental",
  "observational_correlational",
]);
export type OcpCausalStrength = z.infer<typeof OcpCausalStrengthSchema>;

export const OcpOutcomeEvaluationSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  businessId: z.string().trim().min(1).max(120),
  decisionId: z.string().trim().min(1).max(160),
  experimentId: z.string().trim().max(160).nullable(),
  windowDays: z.union([z.literal(7), z.literal(14), z.literal(30)]),
  methodology: OcpEvaluationMethodologySchema,
  causalStrength: OcpCausalStrengthSchema,
  verdict: OcpEvaluationVerdictSchema,
  summary: z.string().trim().min(1).max(4000),
  beforeMetrics: z.record(z.string(), z.number().finite().nullable()),
  afterMetrics: z.record(z.string(), z.number().finite().nullable()),
  deltas: z.record(z.string(), z.number().finite().nullable()),
  stats: OcpExperimentStatsSchema.nullable(),
  confoundNotes: z.array(z.string().trim().min(1).max(1000)),
  delayedOutcomesPending: z.boolean(),
  unexpectedNegativeEffects: z.array(z.string().trim().min(1).max(1000)),
  reproducibleInputs: z.record(z.string(), z.unknown()),
  evaluatedAt: z.string().trim().min(1).max(64),
});
export type OcpOutcomeEvaluation = z.infer<typeof OcpOutcomeEvaluationSchema>;

export const OcpKnowledgeScopeSchema = z.enum(["business", "portfolio_anonymized"]);
export type OcpKnowledgeScope = z.infer<typeof OcpKnowledgeScopeSchema>;

export const OcpKnowledgeEpistemicStatusSchema = z.enum([
  "verified_learning",
  "tentative_learning",
  "failed_assumption",
  "superseded",
]);
export type OcpKnowledgeEpistemicStatus = z.infer<typeof OcpKnowledgeEpistemicStatusSchema>;

export const OcpBusinessKnowledgeRecordSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  businessId: z.string().trim().max(120).nullable(),
  scope: OcpKnowledgeScopeSchema,
  epistemicStatus: OcpKnowledgeEpistemicStatusSchema,
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().min(1).max(4000),
  hypothesis: z.string().trim().max(2000).nullable(),
  decisionId: z.string().trim().max(160).nullable(),
  evaluationId: z.string().trim().max(160).nullable(),
  evidenceQuality: z.string().trim().min(1).max(240),
  limitations: z.array(z.string().trim().min(1).max(1000)),
  applicableIndustry: z.string().trim().max(160).nullable(),
  applicableWorkflow: z.string().trim().max(160).nullable(),
  supersededByKnowledgeId: z.string().trim().max(160).nullable(),
  createdAt: z.string().trim().min(1).max(64),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpBusinessKnowledgeRecord = z.infer<typeof OcpBusinessKnowledgeRecordSchema>;

export const OcpSimulationMetricsSchema = z.object({
  mode: z.enum(["mock", "real"]),
  businessesEvaluated: z.number().int().min(0),
  heldOutCount: z.number().int().min(0),
  checksRun: z.number().int().min(0),
  truePositives: z.number().int().min(0),
  falsePositives: z.number().int().min(0),
  trueNegatives: z.number().int().min(0),
  falseNegatives: z.number().int().min(0),
  precision: z.number().finite().nullable(),
  recall: z.number().finite().nullable(),
  escalationsTriggered: z.number().int().min(0),
  unnecessaryInvestigations: z.number().int().min(0),
  humanReviewItems: z.number().int().min(0),
  adversarialCasesRun: z.number().int().min(0),
  adversarialPassed: z.number().int().min(0),
  securityViolations: z.number().int().min(0),
  totalLatencyMs: z.number().int().min(0),
  totalModelCalls: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  estimatedCostMicroUsd: z.number().int().min(0),
});
export type OcpSimulationMetrics = z.infer<typeof OcpSimulationMetricsSchema>;
