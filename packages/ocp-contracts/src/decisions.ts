import { z } from "zod";

/**
 * Phase 07 human-governed decision lifecycle, revision-bound approval, rollback
 * policies, preflight checks, and idempotent execution receipt contracts.
 * Pure JavaScript (zero `node:*` imports).
 */

export const OcpDecisionStatusSchema = z.enum([
  "draft",
  "awaiting_review",
  "approved",
  "dismissed",
  "deferred",
  "superseded",
  "scheduled",
  "executing",
  "completed",
  "failed",
  "rolled_back",
  "under_evaluation",
]);
export type OcpDecisionStatus = z.infer<typeof OcpDecisionStatusSchema>;

export const OcpGovernedActionTypeSchema = z.enum([
  "content_change_proposal",
  "cta_update",
  "website_config_change",
  "feature_flag_adjustment",
  "experiment_variation",
  "repo_change_request",
  "custom_adapter",
]);
export type OcpGovernedActionType = z.infer<typeof OcpGovernedActionTypeSchema>;

export const OcpRollbackPolicySchema = z.object({
  strategy: z.string().trim().min(1).max(2000),
  autoRollbackEnabled: z.boolean().default(false),
  maxErrorRateIncreasePct: z.number().finite().nullable().default(null),
  maxConversionDropPct: z.number().finite().nullable().default(null),
  maxLcpIncreaseMs: z.number().finite().nullable().default(null),
  releaseBoundary: z.string().trim().max(240).nullable().default(null),
});
export type OcpRollbackPolicy = z.infer<typeof OcpRollbackPolicySchema>;

export const OcpDecisionAuditEntrySchema = z.object({
  at: z.string().trim().min(1).max(64),
  actorId: z.string().trim().min(1).max(120),
  actorKind: z.enum(["human", "system", "model_proposal"]),
  action: z.string().trim().min(1).max(120),
  fromStatus: OcpDecisionStatusSchema.nullable(),
  toStatus: OcpDecisionStatusSchema,
  note: z.string().trim().max(2000).optional(),
  revisionHash: z.string().trim().max(128).optional(),
});
export type OcpDecisionAuditEntry = z.infer<typeof OcpDecisionAuditEntrySchema>;

export const OcpDecisionRecordSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  businessId: z.string().trim().min(1).max(120),
  environmentId: z.string().trim().max(120).nullable(),
  investigationId: z.string().trim().max(160).nullable(),
  system2RunId: z.string().trim().max(160).nullable(),
  title: z.string().trim().min(1).max(240),
  summary: z.string().trim().min(1).max(4000),
  status: OcpDecisionStatusSchema,
  actionType: OcpGovernedActionTypeSchema,
  targetId: z.string().trim().max(160).nullable(),
  proposedPayload: z.record(z.string(), z.unknown()),
  executionScope: z.string().trim().min(1).max(240),
  actionRevisionHash: z.string().trim().min(1).max(128),
  approvedRevisionHash: z.string().trim().max(128).nullable(),
  approvedBy: z.string().trim().max(120).nullable(),
  approvedAt: z.string().trim().max(64).nullable(),
  approvalExpiresAt: z.string().trim().max(64).nullable(),
  requiredPermissions: z.array(z.string().trim().min(1).max(120)),
  evidenceCitations: z.array(z.string().trim().min(1).max(500)),
  hypothesis: z.string().trim().min(1).max(2000),
  expectedBenefit: z.string().trim().min(1).max(2000),
  uncertainty: z.string().trim().min(1).max(2000),
  potentialDrawbacks: z.array(z.string().trim().min(1).max(1000)),
  baselineMetrics: z.record(z.string(), z.number().finite().nullable()),
  successMetrics: z.array(z.string().trim().min(1).max(200)),
  guardrailMetrics: z.array(z.string().trim().min(1).max(200)),
  rollbackPolicy: OcpRollbackPolicySchema,
  scheduledFor: z.string().trim().max(64).nullable(),
  supersededByDecisionId: z.string().trim().max(160).nullable(),
  auditLog: z.array(OcpDecisionAuditEntrySchema),
  createdAt: z.string().trim().min(1).max(64),
  updatedAt: z.string().trim().min(1).max(64),
});
export type OcpDecisionRecord = z.infer<typeof OcpDecisionRecordSchema>;

export const OcpDecisionCreateInputSchema = OcpDecisionRecordSchema.omit({
  id: true,
  orgId: true,
  status: true,
  actionRevisionHash: true,
  approvedRevisionHash: true,
  approvedBy: true,
  approvedAt: true,
  approvalExpiresAt: true,
  supersededByDecisionId: true,
  auditLog: true,
  createdAt: true,
  updatedAt: true,
});
export type OcpDecisionCreateInput = z.infer<typeof OcpDecisionCreateInputSchema>;

export const OcpDecisionActionInputSchema = z
  .object({
    action: z.enum([
      "submit_review",
      "approve",
      "dismiss",
      "defer",
      "supersede",
      "schedule",
      "under_evaluation",
    ]),
    reason: z.string().trim().max(2000).optional(),
    scheduledFor: z.string().trim().max(64).optional(),
    approvalTtlHours: z.number().int().min(1).max(720).optional(),
    supersededByDecisionId: z.string().trim().max(160).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === "dismiss" && (!val.reason || val.reason.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "Dismissing a decision requires a reason of at least 3 characters.",
      });
    }
  });
export type OcpDecisionActionInput = z.infer<typeof OcpDecisionActionInputSchema>;

export const OcpExecutionModeSchema = z.enum(["dry_run", "simulated", "live_disabled"]);
export type OcpExecutionMode = z.infer<typeof OcpExecutionModeSchema>;

export const OcpPreflightCheckSchema = z.object({
  name: z.string().trim().min(1).max(160),
  passed: z.boolean(),
  detail: z.string().trim().max(1000),
});
export type OcpPreflightCheck = z.infer<typeof OcpPreflightCheckSchema>;

export const OcpExecutionReceiptSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  decisionId: z.string().trim().min(1).max(160),
  actionRevisionHash: z.string().trim().min(1).max(128),
  idempotencyKey: z.string().trim().min(1).max(240),
  actionType: OcpGovernedActionTypeSchema,
  adapterName: z.string().trim().min(1).max(120),
  executionMode: OcpExecutionModeSchema,
  status: z.enum(["completed", "failed", "rolled_back"]),
  preflightChecks: z.array(OcpPreflightCheckSchema),
  resultSummary: z.string().trim().max(2000),
  rollbackSnapshot: z.record(z.string(), z.unknown()).nullable(),
  errorMessage: z.string().trim().max(2000).nullable(),
  executedBy: z.string().trim().min(1).max(120),
  executedAt: z.string().trim().min(1).max(64),
  rolledBackAt: z.string().trim().max(64).nullable(),
  rollbackReason: z.string().trim().max(2000).nullable(),
});
export type OcpExecutionReceipt = z.infer<typeof OcpExecutionReceiptSchema>;
