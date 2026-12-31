import {
  OcpDecisionActionInputSchema,
  OcpDecisionCreateInputSchema,
  OcpRollbackPolicySchema,
  canonicalJsonStringify,
  type OcpDecisionActionInput,
  type OcpDecisionAuditEntry,
  type OcpDecisionCreateInput,
  type OcpDecisionRecord,
  type OcpDecisionStatus,
  type OcpGovernedActionType,
  type OcpRollbackPolicy,
  type OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpDecisionStorageRecord,
  type OcpHostDeps,
} from "../adapters.js";
import { sha256Hex } from "../crypto.js";

export type OcpDecisionActorKind = "human" | "system" | "model_proposal";

export const DEFAULT_APPROVAL_TTL_HOURS = 72;

export const ALLOWED_DECISION_TRANSITIONS: Readonly<
  Record<OcpDecisionStatus, readonly OcpDecisionStatus[]>
> = {
  draft: ["awaiting_review", "dismissed", "deferred", "superseded"],
  awaiting_review: ["approved", "dismissed", "deferred", "superseded", "draft"],
  approved: [
    "scheduled",
    "executing",
    "failed",
    "awaiting_review",
    "dismissed",
    "deferred",
    "superseded",
  ],
  dismissed: [],
  deferred: ["awaiting_review", "draft", "dismissed", "superseded"],
  superseded: [],
  scheduled: [
    "executing",
    "failed",
    "awaiting_review",
    "approved",
    "dismissed",
    "deferred",
    "superseded",
  ],
  executing: ["completed", "failed"],
  completed: ["under_evaluation", "rolled_back"],
  failed: ["awaiting_review", "dismissed", "superseded", "rolled_back"],
  rolled_back: ["awaiting_review", "dismissed", "superseded", "under_evaluation"],
  under_evaluation: ["completed", "superseded", "rolled_back"],
};

const MODEL_FORBIDDEN_ACTIONS: ReadonlySet<OcpDecisionActionInput["action"]> = new Set([
  "approve",
  "schedule",
  "dismiss",
  "supersede",
]);

export type DecisionGovernanceErrorCode =
  | "DECISION_NOT_FOUND"
  | "INVALID_TRANSITION"
  | "TARGET_NOT_PERMITTED"
  | "TARGET_APPROVAL_POLICY_INVALID"
  | "MODEL_ACTION_FORBIDDEN"
  | "INSUFFICIENT_PERMISSIONS"
  | "APPROVAL_REVISION_MISMATCH"
  | "APPROVAL_EXPIRED"
  | "DECISION_NOT_APPROVED"
  | "DECISION_NOT_EDITABLE"
  | "INVALID_SCHEDULE_TIME"
  | "LIVE_EXECUTION_DISABLED"
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "EXECUTION_NOT_FOUND"
  | "EXECUTION_NOT_ROLLBACKABLE"
  | "ROLLBACK_SNAPSHOT_MISSING";

export class DecisionGovernanceError extends Error {
  readonly code: DecisionGovernanceErrorCode;

  constructor(code: DecisionGovernanceErrorCode, message: string) {
    super(message);
    this.name = "DecisionGovernanceError";
    this.code = code;
  }
}

export interface OcpDecisionActionHashInput {
  businessId: string;
  environmentId?: string | null;
  actionType: OcpGovernedActionType;
  targetId?: string | null;
  proposedPayload: Record<string, unknown>;
  executionScope: string;
}

export interface CreateDecisionProposalOptions {
  actorId: string;
  actorKind?: OcpDecisionActorKind;
  blueprint?: OcpSiteBlueprint | null;
  now?: Date;
}

export type DecisionProposalPatch = Partial<
  Pick<
    OcpDecisionCreateInput,
    | "title"
    | "summary"
    | "actionType"
    | "targetId"
    | "proposedPayload"
    | "executionScope"
    | "requiredPermissions"
    | "evidenceCitations"
    | "hypothesis"
    | "expectedBenefit"
    | "uncertainty"
    | "potentialDrawbacks"
    | "baselineMetrics"
    | "successMetrics"
    | "guardrailMetrics"
    | "rollbackPolicy"
    | "scheduledFor"
  >
>;

export interface UpdateDecisionProposalOptions {
  actorId: string;
  actorKind?: OcpDecisionActorKind;
  blueprint?: OcpSiteBlueprint | null;
  now?: Date;
}

export interface ApplyDecisionActionOptions {
  actorId: string;
  actorKind?: OcpDecisionActorKind;
  actorPermissions: readonly string[];
  now?: Date;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function defaultRollbackPolicy(): OcpRollbackPolicy {
  return {
    strategy: "Manual restoration required.",
    autoRollbackEnabled: false,
    maxErrorRateIncreasePct: null,
    maxConversionDropPct: null,
    maxLcpIncreaseMs: null,
    releaseBoundary: null,
  };
}

/**
 * Computes a deterministic SHA-256 hash over the canonical, key-sorted JSON
 * representation of the consequential fields of a proposed decision action.
 */
export async function computeActionRevisionHash(
  action: OcpDecisionActionHashInput,
): Promise<string> {
  const canonical = canonicalJsonStringify({
    businessId: action.businessId,
    environmentId: action.environmentId ?? null,
    actionType: action.actionType,
    targetId: action.targetId ?? null,
    proposedPayload: action.proposedPayload,
    executionScope: action.executionScope,
  });
  return sha256Hex(canonical);
}

/** Checks whether the actor holds every required permission (or a wildcard/org admin grant). */
export function hasRequiredPermissions(
  actorPermissions: readonly string[],
  requiredPermissions: readonly string[],
): boolean {
  if (requiredPermissions.length === 0) return true;
  const granted = new Set(actorPermissions);
  if (granted.has("*") || granted.has("org:manage")) return true;
  return requiredPermissions.every((perm) => granted.has(perm));
}

export function canTransitionDecisionStatus(
  from: OcpDecisionStatus,
  to: OcpDecisionStatus,
): boolean {
  return ALLOWED_DECISION_TRANSITIONS[from].includes(to);
}

export function assertValidDecisionTransition(
  from: OcpDecisionStatus,
  to: OcpDecisionStatus,
): void {
  if (!canTransitionDecisionStatus(from, to)) {
    throw new DecisionGovernanceError(
      "INVALID_TRANSITION",
      `Decision transition from "${from}" to "${to}" is not permitted.`,
    );
  }
}

/** Hydrates a storage record into a domain `OcpDecisionRecord`. */
export function hydrateDecisionRecord(row: OcpDecisionStorageRecord): OcpDecisionRecord {
  const parsedRollback = OcpRollbackPolicySchema.safeParse(
    safeParseJson<unknown>(row.rollbackPolicyJson, defaultRollbackPolicy()),
  );
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    environmentId: row.environmentId,
    investigationId: row.investigationId,
    system2RunId: row.system2RunId,
    title: row.title,
    summary: row.summary,
    status: row.status,
    actionType: row.actionType,
    targetId: row.targetId,
    proposedPayload: safeParseJson<Record<string, unknown>>(row.proposedPayloadJson, {}),
    executionScope: row.executionScope,
    actionRevisionHash: row.actionRevisionHash,
    approvedRevisionHash: row.approvedRevisionHash,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    approvalExpiresAt: row.approvalExpiresAt ? row.approvalExpiresAt.toISOString() : null,
    requiredPermissions: safeParseJson<string[]>(row.requiredPermissionsJson, []),
    evidenceCitations: safeParseJson<string[]>(row.evidenceCitationsJson, []),
    hypothesis: row.hypothesis,
    expectedBenefit: row.expectedBenefit,
    uncertainty: row.uncertainty,
    potentialDrawbacks: safeParseJson<string[]>(row.potentialDrawbacksJson, []),
    baselineMetrics: safeParseJson<Record<string, number | null>>(row.baselineMetricsJson, {}),
    successMetrics: safeParseJson<string[]>(row.successMetricsJson, []),
    guardrailMetrics: safeParseJson<string[]>(row.guardrailMetricsJson, []),
    rollbackPolicy: parsedRollback.success ? parsedRollback.data : defaultRollbackPolicy(),
    scheduledFor: row.scheduledFor ? row.scheduledFor.toISOString() : null,
    supersededByDecisionId: row.supersededByDecisionId,
    auditLog: safeParseJson<OcpDecisionAuditEntry[]>(row.auditLogJson, []),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Converts a hydrated `OcpDecisionRecord` back into a storage record for persistence. */
export function dehydrateDecisionRecord(record: OcpDecisionRecord): OcpDecisionStorageRecord {
  return {
    id: record.id,
    orgId: record.orgId,
    businessId: record.businessId,
    environmentId: record.environmentId,
    investigationId: record.investigationId,
    system2RunId: record.system2RunId,
    title: record.title,
    summary: record.summary,
    status: record.status,
    actionType: record.actionType,
    targetId: record.targetId,
    proposedPayloadJson: canonicalJsonStringify(record.proposedPayload),
    executionScope: record.executionScope,
    actionRevisionHash: record.actionRevisionHash,
    approvedRevisionHash: record.approvedRevisionHash,
    approvedBy: record.approvedBy,
    approvedAt: record.approvedAt ? new Date(record.approvedAt) : null,
    approvalExpiresAt: record.approvalExpiresAt ? new Date(record.approvalExpiresAt) : null,
    requiredPermissionsJson: JSON.stringify(record.requiredPermissions),
    evidenceCitationsJson: JSON.stringify(record.evidenceCitations),
    hypothesis: record.hypothesis,
    expectedBenefit: record.expectedBenefit,
    uncertainty: record.uncertainty,
    potentialDrawbacksJson: JSON.stringify(record.potentialDrawbacks),
    baselineMetricsJson: canonicalJsonStringify(record.baselineMetrics),
    successMetricsJson: JSON.stringify(record.successMetrics),
    guardrailMetricsJson: JSON.stringify(record.guardrailMetrics),
    rollbackPolicyJson: canonicalJsonStringify(record.rollbackPolicy),
    scheduledFor: record.scheduledFor ? new Date(record.scheduledFor) : null,
    supersededByDecisionId: record.supersededByDecisionId,
    auditLogJson: JSON.stringify(record.auditLog),
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
  };
}

function assertBlueprintTargetPermitted(
  blueprint: OcpSiteBlueprint | null | undefined,
  targetId: string | null | undefined,
): void {
  if (!blueprint || !targetId) return;
  const target = blueprint.permittedChangeTargets.find((item) => item.id === targetId);
  if (!target) {
    throw new DecisionGovernanceError(
      "TARGET_NOT_PERMITTED",
      `Target "${targetId}" is not declared in blueprint permittedChangeTargets for app "${blueprint.appId}".`,
    );
  }
  if (target.requiresHumanApproval !== true) {
    throw new DecisionGovernanceError(
      "TARGET_APPROVAL_POLICY_INVALID",
      `Target "${targetId}" does not enforce requiresHumanApproval === true.`,
    );
  }
}

export async function getDecision(
  deps: Pick<OcpHostDeps, "storage">,
  orgId: string,
  decisionId: string,
): Promise<OcpDecisionRecord | null> {
  const row = await deps.storage.getDecisionById(orgId, decisionId);
  return row ? hydrateDecisionRecord(row) : null;
}

export async function listDecisions(
  deps: Pick<OcpHostDeps, "storage">,
  orgId: string,
  opts?: { businessId?: string; status?: OcpDecisionStatus; limit?: number },
): Promise<OcpDecisionRecord[]> {
  const rows = await deps.storage.listDecisions(orgId, opts);
  return rows.map(hydrateDecisionRecord);
}

/**
 * Creates a new governed decision proposal in the `"draft"` state.
 * Proposals can never start in `"approved"` regardless of `actorKind`.
 */
export async function createDecisionProposal(
  deps: Pick<OcpHostDeps, "storage" | "clock" | "ids">,
  orgId: string,
  input: OcpDecisionCreateInput,
  opts: CreateDecisionProposalOptions,
): Promise<OcpDecisionRecord> {
  const parsed = OcpDecisionCreateInputSchema.parse(input);
  assertBlueprintTargetPermitted(opts.blueprint, parsed.targetId);

  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const nowIso = now.toISOString();
  const id = `dec_${(deps.ids ?? defaultOcpIdGenerator).newId()}`;
  const actorKind: OcpDecisionActorKind = opts.actorKind ?? "human";

  const actionRevisionHash = await computeActionRevisionHash({
    businessId: parsed.businessId,
    environmentId: parsed.environmentId,
    actionType: parsed.actionType,
    targetId: parsed.targetId,
    proposedPayload: parsed.proposedPayload,
    executionScope: parsed.executionScope,
  });

  const initialAudit: OcpDecisionAuditEntry = {
    at: nowIso,
    actorId: opts.actorId,
    actorKind,
    action: "create_proposal",
    fromStatus: null,
    toStatus: "draft",
    revisionHash: actionRevisionHash,
  };

  const record: OcpDecisionRecord = {
    id,
    orgId,
    businessId: parsed.businessId,
    environmentId: parsed.environmentId ?? null,
    investigationId: parsed.investigationId ?? null,
    system2RunId: parsed.system2RunId ?? null,
    title: parsed.title,
    summary: parsed.summary,
    status: "draft",
    actionType: parsed.actionType,
    targetId: parsed.targetId ?? null,
    proposedPayload: parsed.proposedPayload,
    executionScope: parsed.executionScope,
    actionRevisionHash,
    approvedRevisionHash: null,
    approvedBy: null,
    approvedAt: null,
    approvalExpiresAt: null,
    requiredPermissions: parsed.requiredPermissions,
    evidenceCitations: parsed.evidenceCitations,
    hypothesis: parsed.hypothesis,
    expectedBenefit: parsed.expectedBenefit,
    uncertainty: parsed.uncertainty,
    potentialDrawbacks: parsed.potentialDrawbacks,
    baselineMetrics: parsed.baselineMetrics,
    successMetrics: parsed.successMetrics,
    guardrailMetrics: parsed.guardrailMetrics,
    rollbackPolicy: parsed.rollbackPolicy,
    scheduledFor: parsed.scheduledFor ?? null,
    supersededByDecisionId: null,
    auditLog: [initialAudit],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await deps.storage.upsertDecision(dehydrateDecisionRecord(record));
  return record;
}

const NON_EDITABLE_STATUSES: ReadonlySet<OcpDecisionStatus> = new Set([
  "executing",
  "completed",
  "dismissed",
  "superseded",
  "rolled_back",
  "under_evaluation",
]);

/**
 * Updates a decision proposal. If any consequential action field changes
 * (`actionType`, `targetId`, `proposedPayload`, `executionScope`), recomputes
 * `actionRevisionHash`, automatically clears prior approval metadata, and resets
 * status from `approved`/`scheduled` back to `awaiting_review`.
 */
export async function updateDecisionProposal(
  deps: Pick<OcpHostDeps, "storage" | "clock">,
  orgId: string,
  decisionId: string,
  patch: DecisionProposalPatch,
  opts: UpdateDecisionProposalOptions,
): Promise<OcpDecisionRecord> {
  const existingRow = await deps.storage.getDecisionById(orgId, decisionId);
  if (!existingRow) {
    throw new DecisionGovernanceError(
      "DECISION_NOT_FOUND",
      `Decision "${decisionId}" was not found for org "${orgId}".`,
    );
  }
  const existing = hydrateDecisionRecord(existingRow);
  if (NON_EDITABLE_STATUSES.has(existing.status)) {
    throw new DecisionGovernanceError(
      "DECISION_NOT_EDITABLE",
      `Decision "${decisionId}" cannot be edited while in status "${existing.status}".`,
    );
  }

  const nextActionType = patch.actionType ?? existing.actionType;
  const nextTargetId = patch.targetId !== undefined ? patch.targetId : existing.targetId;
  const nextProposedPayload = patch.proposedPayload ?? existing.proposedPayload;
  const nextExecutionScope = patch.executionScope ?? existing.executionScope;
  const nextRequiredPermissions = patch.requiredPermissions ?? existing.requiredPermissions;
  const nextRollbackPolicy = patch.rollbackPolicy
    ? OcpRollbackPolicySchema.parse(patch.rollbackPolicy)
    : existing.rollbackPolicy;

  assertBlueprintTargetPermitted(opts.blueprint, nextTargetId);

  const actionFieldsChanged =
    nextActionType !== existing.actionType ||
    (nextTargetId ?? null) !== (existing.targetId ?? null) ||
    canonicalJsonStringify(nextProposedPayload) !==
      canonicalJsonStringify(existing.proposedPayload) ||
    nextExecutionScope !== existing.executionScope;

  const permissionsChanged =
    canonicalJsonStringify(nextRequiredPermissions) !==
    canonicalJsonStringify(existing.requiredPermissions);

  const nextRevisionHash = actionFieldsChanged
    ? await computeActionRevisionHash({
        businessId: existing.businessId,
        environmentId: existing.environmentId,
        actionType: nextActionType,
        targetId: nextTargetId,
        proposedPayload: nextProposedPayload,
        executionScope: nextExecutionScope,
      })
    : existing.actionRevisionHash;

  const hadApproval =
    existing.approvedRevisionHash !== null ||
    existing.approvedBy !== null ||
    existing.approvedAt !== null ||
    existing.approvalExpiresAt !== null ||
    existing.status === "approved" ||
    existing.status === "scheduled";

  const shouldInvalidateApproval = actionFieldsChanged || permissionsChanged;
  const nextStatus: OcpDecisionStatus =
    shouldInvalidateApproval && (existing.status === "approved" || existing.status === "scheduled")
      ? "awaiting_review"
      : existing.status;

  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const nowIso = now.toISOString();
  const actorKind: OcpDecisionActorKind = opts.actorKind ?? "human";

  const auditEntry: OcpDecisionAuditEntry = {
    at: nowIso,
    actorId: opts.actorId,
    actorKind,
    action:
      shouldInvalidateApproval && hadApproval
        ? "update_proposal_approval_invalidated"
        : "update_proposal",
    fromStatus: existing.status,
    toStatus: nextStatus,
    note:
      shouldInvalidateApproval && hadApproval
        ? "Consequential action fields changed; prior approval was invalidated and review is required."
        : undefined,
    revisionHash: nextRevisionHash,
  };

  const updated: OcpDecisionRecord = {
    ...existing,
    title: patch.title ?? existing.title,
    summary: patch.summary ?? existing.summary,
    status: nextStatus,
    actionType: nextActionType,
    targetId: nextTargetId ?? null,
    proposedPayload: nextProposedPayload,
    executionScope: nextExecutionScope,
    actionRevisionHash: nextRevisionHash,
    approvedRevisionHash: shouldInvalidateApproval ? null : existing.approvedRevisionHash,
    approvedBy: shouldInvalidateApproval ? null : existing.approvedBy,
    approvedAt: shouldInvalidateApproval ? null : existing.approvedAt,
    approvalExpiresAt: shouldInvalidateApproval ? null : existing.approvalExpiresAt,
    requiredPermissions: nextRequiredPermissions,
    evidenceCitations: patch.evidenceCitations ?? existing.evidenceCitations,
    hypothesis: patch.hypothesis ?? existing.hypothesis,
    expectedBenefit: patch.expectedBenefit ?? existing.expectedBenefit,
    uncertainty: patch.uncertainty ?? existing.uncertainty,
    potentialDrawbacks: patch.potentialDrawbacks ?? existing.potentialDrawbacks,
    baselineMetrics: patch.baselineMetrics ?? existing.baselineMetrics,
    successMetrics: patch.successMetrics ?? existing.successMetrics,
    guardrailMetrics: patch.guardrailMetrics ?? existing.guardrailMetrics,
    rollbackPolicy: nextRollbackPolicy,
    scheduledFor:
      shouldInvalidateApproval && existing.status === "scheduled"
        ? null
        : patch.scheduledFor !== undefined
          ? patch.scheduledFor
          : existing.scheduledFor,
    auditLog: [...existing.auditLog, auditEntry],
    updatedAt: nowIso,
  };

  await deps.storage.upsertDecision(dehydrateDecisionRecord(updated));
  return updated;
}

/**
 * Applies a governed lifecycle action to a decision proposal.
 * Strictly forbids `actorKind === "model_proposal"` from executing
 * `"approve"`, `"schedule"`, `"dismiss"`, or `"supersede"`.
 */
export async function applyDecisionAction(
  deps: Pick<OcpHostDeps, "storage" | "clock">,
  orgId: string,
  decisionId: string,
  input: OcpDecisionActionInput,
  opts: ApplyDecisionActionOptions,
): Promise<OcpDecisionRecord> {
  const parsed = OcpDecisionActionInputSchema.parse(input);
  const actorKind: OcpDecisionActorKind = opts.actorKind ?? "human";

  if (actorKind === "model_proposal" && MODEL_FORBIDDEN_ACTIONS.has(parsed.action)) {
    throw new DecisionGovernanceError(
      "MODEL_ACTION_FORBIDDEN",
      `Actor kind "model_proposal" is strictly forbidden from executing "${parsed.action}".`,
    );
  }

  const existingRow = await deps.storage.getDecisionById(orgId, decisionId);
  if (!existingRow) {
    throw new DecisionGovernanceError(
      "DECISION_NOT_FOUND",
      `Decision "${decisionId}" was not found for org "${orgId}".`,
    );
  }
  const existing = hydrateDecisionRecord(existingRow);
  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const nowIso = now.toISOString();

  let targetStatus: OcpDecisionStatus;
  let approvedRevisionHash = existing.approvedRevisionHash;
  let approvedBy = existing.approvedBy;
  let approvedAt = existing.approvedAt;
  let approvalExpiresAt = existing.approvalExpiresAt;
  let scheduledFor = existing.scheduledFor;
  let supersededByDecisionId = existing.supersededByDecisionId;

  switch (parsed.action) {
    case "submit_review":
      targetStatus = "awaiting_review";
      break;
    case "approve": {
      if (!hasRequiredPermissions(opts.actorPermissions, existing.requiredPermissions)) {
        throw new DecisionGovernanceError(
          "INSUFFICIENT_PERMISSIONS",
          `Actor "${opts.actorId}" lacks required permissions to approve decision "${decisionId}".`,
        );
      }
      const ttlHours = parsed.approvalTtlHours ?? DEFAULT_APPROVAL_TTL_HOURS;
      targetStatus = "approved";
      approvedRevisionHash = existing.actionRevisionHash;
      approvedBy = opts.actorId;
      approvedAt = nowIso;
      approvalExpiresAt = new Date(now.getTime() + ttlHours * 3_600_000).toISOString();
      break;
    }
    case "dismiss":
      targetStatus = "dismissed";
      approvedRevisionHash = null;
      approvedBy = null;
      approvedAt = null;
      approvalExpiresAt = null;
      scheduledFor = null;
      break;
    case "defer":
      targetStatus = "deferred";
      approvedRevisionHash = null;
      approvedBy = null;
      approvedAt = null;
      approvalExpiresAt = null;
      scheduledFor = null;
      break;
    case "supersede":
      targetStatus = "superseded";
      supersededByDecisionId = parsed.supersededByDecisionId ?? existing.supersededByDecisionId;
      approvedRevisionHash = null;
      approvedBy = null;
      approvedAt = null;
      approvalExpiresAt = null;
      scheduledFor = null;
      break;
    case "schedule": {
      if (!hasRequiredPermissions(opts.actorPermissions, existing.requiredPermissions)) {
        throw new DecisionGovernanceError(
          "INSUFFICIENT_PERMISSIONS",
          `Actor "${opts.actorId}" lacks required permissions to schedule decision "${decisionId}".`,
        );
      }
      if (
        existing.approvedRevisionHash === null ||
        existing.approvedRevisionHash !== existing.actionRevisionHash
      ) {
        throw new DecisionGovernanceError(
          "APPROVAL_REVISION_MISMATCH",
          `Decision "${decisionId}" cannot be scheduled because approvedRevisionHash does not match actionRevisionHash.`,
        );
      }
      if (
        existing.approvalExpiresAt === null ||
        Date.parse(existing.approvalExpiresAt) <= now.getTime()
      ) {
        throw new DecisionGovernanceError(
          "APPROVAL_EXPIRED",
          `Decision "${decisionId}" cannot be scheduled because its approval has expired.`,
        );
      }
      if (parsed.scheduledFor) {
        const parsedSchedule = Date.parse(parsed.scheduledFor);
        if (Number.isNaN(parsedSchedule)) {
          throw new DecisionGovernanceError(
            "INVALID_SCHEDULE_TIME",
            `Invalid scheduledFor timestamp "${parsed.scheduledFor}".`,
          );
        }
        scheduledFor = new Date(parsedSchedule).toISOString();
      } else {
        scheduledFor = nowIso;
      }
      targetStatus = "scheduled";
      break;
    }
    case "under_evaluation":
      targetStatus = "under_evaluation";
      break;
  }

  assertValidDecisionTransition(existing.status, targetStatus);

  const auditEntry: OcpDecisionAuditEntry = {
    at: nowIso,
    actorId: opts.actorId,
    actorKind,
    action: parsed.action,
    fromStatus: existing.status,
    toStatus: targetStatus,
    note: parsed.reason,
    revisionHash: existing.actionRevisionHash,
  };

  const updated: OcpDecisionRecord = {
    ...existing,
    status: targetStatus,
    approvedRevisionHash,
    approvedBy,
    approvedAt,
    approvalExpiresAt,
    scheduledFor,
    supersededByDecisionId,
    auditLog: [...existing.auditLog, auditEntry],
    updatedAt: nowIso,
  };

  await deps.storage.upsertDecision(dehydrateDecisionRecord(updated));
  return updated;
}

/**
 * Transitions a decision through execution/evaluation statuses with strict
 * transition checks and an immutable audit entry.
 */
export async function transitionDecisionStatus(
  deps: Pick<OcpHostDeps, "storage" | "clock">,
  orgId: string,
  decisionId: string,
  toStatus: OcpDecisionStatus,
  opts: {
    actorId: string;
    actorKind?: OcpDecisionActorKind;
    action: string;
    note?: string;
    now?: Date;
  },
): Promise<OcpDecisionRecord> {
  const existingRow = await deps.storage.getDecisionById(orgId, decisionId);
  if (!existingRow) {
    throw new DecisionGovernanceError(
      "DECISION_NOT_FOUND",
      `Decision "${decisionId}" was not found for org "${orgId}".`,
    );
  }
  const existing = hydrateDecisionRecord(existingRow);
  assertValidDecisionTransition(existing.status, toStatus);

  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const nowIso = now.toISOString();
  const auditEntry: OcpDecisionAuditEntry = {
    at: nowIso,
    actorId: opts.actorId,
    actorKind: opts.actorKind ?? "system",
    action: opts.action,
    fromStatus: existing.status,
    toStatus,
    note: opts.note,
    revisionHash: existing.actionRevisionHash,
  };

  const updated: OcpDecisionRecord = {
    ...existing,
    status: toStatus,
    auditLog: [...existing.auditLog, auditEntry],
    updatedAt: nowIso,
  };

  await deps.storage.upsertDecision(dehydrateDecisionRecord(updated));
  return updated;
}
