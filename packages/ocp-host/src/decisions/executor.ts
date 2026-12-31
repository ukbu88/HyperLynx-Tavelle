import {
  canonicalJsonStringify,
  type OcpDecisionRecord,
  type OcpExecutionMode,
  type OcpExecutionReceipt,
  type OcpPreflightCheck,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpDecisionExecutionStorageRecord,
  type OcpHostDeps,
} from "../adapters.js";
import {
  resolveActionAdapter,
  type OcpActionAdapterRegistry,
} from "./adapters.js";
import {
  DecisionGovernanceError,
  getDecision,
  hasRequiredPermissions,
  transitionDecisionStatus,
  type OcpDecisionActorKind,
} from "./lifecycle.js";

export interface ExecuteApprovedDecisionOptions {
  actorId: string;
  actorPermissions: readonly string[];
  idempotencyKey: string;
  mode?: "dry_run" | "simulated" | "live_disabled";
  adapterRegistry?: OcpActionAdapterRegistry;
  now?: Date;
}

export interface ExecuteApprovedDecisionResult {
  ok: boolean;
  replayed: boolean;
  decision: OcpDecisionRecord;
  receipt: OcpExecutionReceipt;
  blockedReason?: string;
}

export interface RollbackDecisionExecutionOptions {
  actorId: string;
  actorKind?: OcpDecisionActorKind;
  reason: string;
  adapterRegistry?: OcpActionAdapterRegistry;
  now?: Date;
}

export interface RollbackDecisionExecutionResult {
  receipt: OcpExecutionReceipt;
  decision: OcpDecisionRecord;
  resultSummary: string;
}

export interface EmergencyRollbackHealthMetrics {
  errorRateIncreasePct?: number;
  conversionDropPct?: number;
  lcpIncreaseMs?: number;
}

export interface EvaluateEmergencyRollbackOptions {
  actorId?: string;
  adapterRegistry?: OcpActionAdapterRegistry;
  now?: Date;
}

export type EvaluateEmergencyRollbackResult =
  | {
      triggered: false;
      reason: string;
    }
  | {
      triggered: true;
      breachedThresholds: string[];
      reason: string;
      receipt: OcpExecutionReceipt;
      decision: OcpDecisionRecord;
    };

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Hydrates a storage execution record into an `OcpExecutionReceipt`. */
export function hydrateExecutionReceipt(
  row: OcpDecisionExecutionStorageRecord,
): OcpExecutionReceipt {
  return {
    id: row.id,
    orgId: row.orgId,
    decisionId: row.decisionId,
    actionRevisionHash: row.actionRevisionHash,
    idempotencyKey: row.idempotencyKey,
    actionType: row.actionType,
    adapterName: row.adapterName,
    executionMode: row.executionMode,
    status: row.status,
    preflightChecks: safeParseJson<OcpPreflightCheck[]>(row.preflightChecksJson, []),
    resultSummary: row.resultSummary,
    rollbackSnapshot: row.rollbackSnapshotJson
      ? safeParseJson<Record<string, unknown> | null>(row.rollbackSnapshotJson, null)
      : null,
    errorMessage: row.errorMessage,
    executedBy: row.executedBy,
    executedAt: row.executedAt.toISOString(),
    rolledBackAt: row.rolledBackAt ? row.rolledBackAt.toISOString() : null,
    rollbackReason: row.rollbackReason,
  };
}

/**
 * Executes an approved or scheduled decision through its governed action adapter.
 *
 * Enforces idempotency first, then validates:
 * 1. status is `"approved"` or `"scheduled"`
 * 2. `approvedRevisionHash === actionRevisionHash`
 * 3. approval is not expired
 * 4. caller satisfies `requiredPermissions`
 * 5. live external mutation is blocked unless `deps.liveExecutionAllowed === true`
 */
export async function executeApprovedDecision(
  deps: Pick<OcpHostDeps, "storage" | "clock" | "ids" | "liveExecutionAllowed">,
  orgId: string,
  decisionId: string,
  opts: ExecuteApprovedDecisionOptions,
): Promise<ExecuteApprovedDecisionResult> {
  // 1. Idempotency check first to guarantee zero duplicate execution.
  const existingExecution = await deps.storage.getDecisionExecutionByIdempotencyKey(
    opts.idempotencyKey,
  );
  if (existingExecution) {
    if (existingExecution.orgId !== orgId) {
      throw new DecisionGovernanceError(
        "IDEMPOTENCY_KEY_CONFLICT",
        `Idempotency key "${opts.idempotencyKey}" belongs to a different organization.`,
      );
    }
    const existingDecision = await getDecision(deps, orgId, existingExecution.decisionId);
    if (!existingDecision) {
      throw new DecisionGovernanceError(
        "DECISION_NOT_FOUND",
        `Decision "${existingExecution.decisionId}" referenced by receipt "${existingExecution.id}" was not found.`,
      );
    }
    const receipt = hydrateExecutionReceipt(existingExecution);
    return {
      ok: receipt.status === "completed",
      replayed: true,
      decision: existingDecision,
      receipt,
    };
  }

  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const decision = await getDecision(deps, orgId, decisionId);
  if (!decision) {
    throw new DecisionGovernanceError(
      "DECISION_NOT_FOUND",
      `Decision "${decisionId}" was not found for org "${orgId}".`,
    );
  }

  // 2. Governance gates.
  if (decision.status !== "approved" && decision.status !== "scheduled") {
    throw new DecisionGovernanceError(
      "DECISION_NOT_APPROVED",
      `Decision "${decisionId}" cannot be executed from status "${decision.status}"; expected "approved" or "scheduled".`,
    );
  }

  if (
    decision.approvedRevisionHash === null ||
    decision.approvedRevisionHash !== decision.actionRevisionHash
  ) {
    throw new DecisionGovernanceError(
      "APPROVAL_REVISION_MISMATCH",
      `Decision "${decisionId}" approval revision hash does not match current actionRevisionHash.`,
    );
  }

  if (
    decision.approvalExpiresAt === null ||
    Date.parse(decision.approvalExpiresAt) <= now.getTime()
  ) {
    throw new DecisionGovernanceError(
      "APPROVAL_EXPIRED",
      `Decision "${decisionId}" approval has expired and must be re-approved before execution.`,
    );
  }

  if (!hasRequiredPermissions(opts.actorPermissions, decision.requiredPermissions)) {
    throw new DecisionGovernanceError(
      "INSUFFICIENT_PERMISSIONS",
      `Actor "${opts.actorId}" lacks required permissions to execute decision "${decisionId}".`,
    );
  }

  const requestedMode: OcpExecutionMode = opts.mode ?? "dry_run";
  if (
    requestedMode !== "dry_run" &&
    requestedMode !== "simulated" &&
    deps.liveExecutionAllowed !== true
  ) {
    throw new DecisionGovernanceError(
      "LIVE_EXECUTION_DISABLED",
      `Live execution mode "${requestedMode}" is disabled because liveExecutionAllowed is not enabled.`,
    );
  }

  const adapter = resolveActionAdapter(opts.adapterRegistry, decision.actionType);
  const receiptId = `exec_${(deps.ids ?? defaultOcpIdGenerator).newId()}`;

  // 3. Preflight checks.
  let preflightChecks: OcpPreflightCheck[];
  try {
    preflightChecks = await adapter.preflight(decision);
  } catch (err) {
    preflightChecks = [
      {
        name: "adapter_preflight",
        passed: false,
        detail: err instanceof Error ? err.message : String(err),
      },
    ];
  }

  const failedChecks = preflightChecks.filter((check) => !check.passed);
  if (failedChecks.length > 0) {
    const errorMessage = `Preflight failed: ${failedChecks
      .map((c) => `${c.name} (${c.detail})`)
      .join("; ")}`;
    const storageReceipt: OcpDecisionExecutionStorageRecord = {
      id: receiptId,
      orgId,
      decisionId: decision.id,
      actionRevisionHash: decision.actionRevisionHash,
      idempotencyKey: opts.idempotencyKey,
      actionType: decision.actionType,
      adapterName: adapter.name,
      executionMode: requestedMode,
      status: "failed",
      preflightChecksJson: JSON.stringify(preflightChecks),
      resultSummary: "",
      rollbackSnapshotJson: null,
      errorMessage,
      executedBy: opts.actorId,
      executedAt: now,
      rolledBackAt: null,
      rollbackReason: null,
    };
    await deps.storage.insertDecisionExecution(storageReceipt);
    const failedDecision = await transitionDecisionStatus(
      deps,
      orgId,
      decision.id,
      "failed",
      {
        actorId: opts.actorId,
        actorKind: "human",
        action: "execute_preflight_failed",
        note: errorMessage,
        now,
      },
    );
    return {
      ok: false,
      replayed: false,
      decision: failedDecision,
      receipt: hydrateExecutionReceipt(storageReceipt),
      blockedReason: errorMessage,
    };
  }

  // 4. Transition to executing, then invoke adapter.
  await transitionDecisionStatus(deps, orgId, decision.id, "executing", {
    actorId: opts.actorId,
    actorKind: "human",
    action: "execute_start",
    note: `Executing via adapter "${adapter.name}" in mode "${requestedMode}".`,
    now,
  });

  try {
    const outcome = await adapter.execute(decision, requestedMode);
    const storageReceipt: OcpDecisionExecutionStorageRecord = {
      id: receiptId,
      orgId,
      decisionId: decision.id,
      actionRevisionHash: decision.actionRevisionHash,
      idempotencyKey: opts.idempotencyKey,
      actionType: decision.actionType,
      adapterName: adapter.name,
      executionMode: requestedMode,
      status: "completed",
      preflightChecksJson: JSON.stringify(preflightChecks),
      resultSummary: outcome.resultSummary,
      rollbackSnapshotJson: canonicalJsonStringify(outcome.rollbackSnapshot),
      errorMessage: null,
      executedBy: opts.actorId,
      executedAt: now,
      rolledBackAt: null,
      rollbackReason: null,
    };
    await deps.storage.insertDecisionExecution(storageReceipt);
    const completedDecision = await transitionDecisionStatus(
      deps,
      orgId,
      decision.id,
      "completed",
      {
        actorId: opts.actorId,
        actorKind: "system",
        action: "execute_completed",
        note: outcome.resultSummary,
        now,
      },
    );
    return {
      ok: true,
      replayed: false,
      decision: completedDecision,
      receipt: hydrateExecutionReceipt(storageReceipt),
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const storageReceipt: OcpDecisionExecutionStorageRecord = {
      id: receiptId,
      orgId,
      decisionId: decision.id,
      actionRevisionHash: decision.actionRevisionHash,
      idempotencyKey: opts.idempotencyKey,
      actionType: decision.actionType,
      adapterName: adapter.name,
      executionMode: requestedMode,
      status: "failed",
      preflightChecksJson: JSON.stringify(preflightChecks),
      resultSummary: "",
      rollbackSnapshotJson: null,
      errorMessage,
      executedBy: opts.actorId,
      executedAt: now,
      rolledBackAt: null,
      rollbackReason: null,
    };
    await deps.storage.insertDecisionExecution(storageReceipt);
    const failedDecision = await transitionDecisionStatus(
      deps,
      orgId,
      decision.id,
      "failed",
      {
        actorId: opts.actorId,
        actorKind: "system",
        action: "execute_failed",
        note: errorMessage,
        now,
      },
    );
    return {
      ok: false,
      replayed: false,
      decision: failedDecision,
      receipt: hydrateExecutionReceipt(storageReceipt),
      blockedReason: errorMessage,
    };
  }
}

/** Manually or programmatically rolls back a completed execution receipt. */
export async function rollbackDecisionExecution(
  deps: Pick<OcpHostDeps, "storage" | "clock">,
  orgId: string,
  executionId: string,
  opts: RollbackDecisionExecutionOptions,
): Promise<RollbackDecisionExecutionResult> {
  const row = await deps.storage.getDecisionExecutionById(orgId, executionId);
  if (!row) {
    throw new DecisionGovernanceError(
      "EXECUTION_NOT_FOUND",
      `Execution receipt "${executionId}" was not found for org "${orgId}".`,
    );
  }
  const receipt = hydrateExecutionReceipt(row);
  if (receipt.status !== "completed") {
    throw new DecisionGovernanceError(
      "EXECUTION_NOT_ROLLBACKABLE",
      `Execution receipt "${executionId}" cannot be rolled back from status "${receipt.status}".`,
    );
  }
  if (receipt.rollbackSnapshot === null) {
    throw new DecisionGovernanceError(
      "ROLLBACK_SNAPSHOT_MISSING",
      `Execution receipt "${executionId}" has no rollbackSnapshot.`,
    );
  }

  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const adapter = resolveActionAdapter(opts.adapterRegistry, receipt.actionType);
  const outcome = await adapter.rollback(receipt, opts.reason);

  await deps.storage.updateDecisionExecution(executionId, {
    status: "rolled_back",
    rolledBackAt: now,
    rollbackReason: opts.reason,
  });

  const updatedRow = await deps.storage.getDecisionExecutionById(orgId, executionId);
  const updatedReceipt = updatedRow ? hydrateExecutionReceipt(updatedRow) : {
    ...receipt,
    status: "rolled_back" as const,
    rolledBackAt: now.toISOString(),
    rollbackReason: opts.reason,
  };

  const updatedDecision = await transitionDecisionStatus(
    deps,
    orgId,
    receipt.decisionId,
    "rolled_back",
    {
      actorId: opts.actorId,
      actorKind: opts.actorKind ?? "human",
      action: "rollback_execution",
      note: `${opts.reason} — ${outcome.resultSummary}`,
      now,
    },
  );

  return {
    receipt: updatedReceipt,
    decision: updatedDecision,
    resultSummary: outcome.resultSummary,
  };
}

/**
 * Evaluates whether a bounded emergency rollback is authorised and triggered.
 * Only triggers when ALL conditions hold:
 * 1. receipt status is `"completed"`
 * 2. `receipt.rollbackSnapshot !== null`
 * 3. `decision.rollbackPolicy.autoRollbackEnabled === true`
 * 4. an explicit pre-authorised threshold is breached
 */
export async function evaluateEmergencyRollback(
  deps: Pick<OcpHostDeps, "storage" | "clock">,
  orgId: string,
  executionId: string,
  healthMetrics: EmergencyRollbackHealthMetrics,
  opts?: EvaluateEmergencyRollbackOptions,
): Promise<EvaluateEmergencyRollbackResult> {
  const row = await deps.storage.getDecisionExecutionById(orgId, executionId);
  if (!row) {
    return {
      triggered: false,
      reason: `Execution receipt "${executionId}" was not found.`,
    };
  }
  const receipt = hydrateExecutionReceipt(row);
  if (receipt.status !== "completed") {
    return {
      triggered: false,
      reason: `Execution receipt "${executionId}" is in status "${receipt.status}", not "completed".`,
    };
  }
  if (receipt.rollbackSnapshot === null) {
    return {
      triggered: false,
      reason: `Execution receipt "${executionId}" has no rollbackSnapshot.`,
    };
  }

  const decision = await getDecision(deps, orgId, receipt.decisionId);
  if (!decision) {
    return {
      triggered: false,
      reason: `Decision "${receipt.decisionId}" was not found.`,
    };
  }

  const policy = decision.rollbackPolicy;
  if (policy.autoRollbackEnabled !== true) {
    return {
      triggered: false,
      reason: "Automatic emergency rollback is disabled in the decision rollbackPolicy.",
    };
  }

  const breachedThresholds: string[] = [];
  if (
    policy.maxErrorRateIncreasePct !== null &&
    healthMetrics.errorRateIncreasePct !== undefined &&
    healthMetrics.errorRateIncreasePct > policy.maxErrorRateIncreasePct
  ) {
    breachedThresholds.push(
      `errorRateIncreasePct (${healthMetrics.errorRateIncreasePct} > ${policy.maxErrorRateIncreasePct})`,
    );
  }
  if (
    policy.maxConversionDropPct !== null &&
    healthMetrics.conversionDropPct !== undefined &&
    healthMetrics.conversionDropPct > policy.maxConversionDropPct
  ) {
    breachedThresholds.push(
      `conversionDropPct (${healthMetrics.conversionDropPct} > ${policy.maxConversionDropPct})`,
    );
  }
  if (
    policy.maxLcpIncreaseMs !== null &&
    healthMetrics.lcpIncreaseMs !== undefined &&
    healthMetrics.lcpIncreaseMs > policy.maxLcpIncreaseMs
  ) {
    breachedThresholds.push(
      `lcpIncreaseMs (${healthMetrics.lcpIncreaseMs} > ${policy.maxLcpIncreaseMs})`,
    );
  }

  if (breachedThresholds.length === 0) {
    return {
      triggered: false,
      reason: "No pre-authorised emergency rollback threshold was breached.",
    };
  }

  const reason = `Emergency rollback triggered: ${breachedThresholds.join(", ")}`;
  const rolledBack = await rollbackDecisionExecution(deps, orgId, executionId, {
    actorId: opts?.actorId ?? "system:emergency_rollback",
    actorKind: "system",
    reason,
    adapterRegistry: opts?.adapterRegistry,
    now: opts?.now,
  });

  return {
    triggered: true,
    breachedThresholds,
    reason,
    receipt: rolledBack.receipt,
    decision: rolledBack.decision,
  };
}
