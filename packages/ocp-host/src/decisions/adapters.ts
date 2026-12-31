import type {
  OcpDecisionRecord,
  OcpExecutionMode,
  OcpExecutionReceipt,
  OcpGovernedActionType,
  OcpPreflightCheck,
} from "@hyperlynx/ocp-contracts";

export interface OcpActionExecuteResult {
  resultSummary: string;
  rollbackSnapshot: Record<string, unknown>;
}

export interface OcpActionRollbackResult {
  resultSummary: string;
}

export interface OcpGovernedActionAdapter {
  readonly actionType: OcpGovernedActionType;
  readonly name: string;
  preflight(decision: OcpDecisionRecord): Promise<OcpPreflightCheck[]>;
  execute(
    decision: OcpDecisionRecord,
    mode: OcpExecutionMode,
  ): Promise<OcpActionExecuteResult>;
  rollback(
    receipt: OcpExecutionReceipt,
    reason: string,
  ): Promise<OcpActionRollbackResult>;
}

export type OcpActionAdapterRegistry = Map<
  OcpGovernedActionType,
  OcpGovernedActionAdapter
>;

function runCommonPreflightChecks(decision: OcpDecisionRecord): OcpPreflightCheck[] {
  const payloadKeys = Object.keys(decision.proposedPayload);
  return [
    {
      name: "execution_scope_present",
      passed: decision.executionScope.trim().length > 0,
      detail:
        decision.executionScope.trim().length > 0
          ? `Execution scope "${decision.executionScope}" is defined.`
          : "Execution scope must not be empty.",
    },
    {
      name: "payload_non_empty",
      passed: payloadKeys.length > 0,
      detail:
        payloadKeys.length > 0
          ? `Proposed payload includes ${payloadKeys.length} field(s).`
          : "Proposed payload must contain at least one field.",
    },
    {
      name: "rollback_strategy_present",
      passed: decision.rollbackPolicy.strategy.trim().length > 0,
      detail:
        decision.rollbackPolicy.strategy.trim().length > 0
          ? "Rollback policy strategy is documented."
          : "Rollback policy strategy must be documented before execution.",
    },
  ];
}

function buildRollbackSnapshot(
  adapterName: string,
  decision: OcpDecisionRecord,
  mode: OcpExecutionMode,
): Record<string, unknown> {
  const previousValue =
    "previousValue" in decision.proposedPayload
      ? decision.proposedPayload.previousValue
      : "previous" in decision.proposedPayload
        ? decision.proposedPayload.previous
        : null;

  return {
    snapshotVersion: 1,
    adapterName,
    actionType: decision.actionType,
    decisionId: decision.id,
    actionRevisionHash: decision.actionRevisionHash,
    businessId: decision.businessId,
    environmentId: decision.environmentId,
    targetId: decision.targetId,
    executionScope: decision.executionScope,
    executionMode: mode,
    previousState: previousValue,
    appliedPayload: decision.proposedPayload,
    simulatedOnly: true,
  };
}

function createBuiltInAdapter(
  actionType: OcpGovernedActionType,
  description: string,
  extraPreflight?: (decision: OcpDecisionRecord) => OcpPreflightCheck[],
): OcpGovernedActionAdapter {
  const name = `builtin:${actionType}`;
  return {
    actionType,
    name,
    async preflight(decision) {
      const checks = runCommonPreflightChecks(decision);
      if (extraPreflight) {
        checks.push(...extraPreflight(decision));
      }
      return checks;
    },
    async execute(decision, mode) {
      if (mode !== "dry_run" && mode !== "simulated") {
        throw new Error(
          `Built-in adapter "${name}" refuses live external mutation (requested mode: "${mode}").`,
        );
      }
      const targetLabel = decision.targetId ?? "(unspecified target)";
      return {
        resultSummary: `[${mode}] ${description} for "${targetLabel}" in scope "${decision.executionScope}". No live external mutation performed.`,
        rollbackSnapshot: buildRollbackSnapshot(name, decision, mode),
      };
    },
    async rollback(receipt, reason) {
      if (!receipt.rollbackSnapshot) {
        throw new Error(
          `Cannot roll back execution "${receipt.id}" without a rollbackSnapshot.`,
        );
      }
      return {
        resultSummary: `[rollback] Restored ${description} snapshot for decision "${receipt.decisionId}" (receipt "${receipt.id}"). Reason: ${reason}`,
      };
    },
  };
}

/**
 * Creates the default registry containing safe deterministic built-in adapters
 * for all 6 governed action types plus the `custom_adapter` fallback.
 * Built-in adapters only execute in `"dry_run"` or `"simulated"` mode and
 * refuse live external mutations.
 */
export function createDefaultActionAdapterRegistry(): OcpActionAdapterRegistry {
  const registry: OcpActionAdapterRegistry = new Map();
  const builtIns: OcpGovernedActionAdapter[] = [
    createBuiltInAdapter("content_change_proposal", "Content change proposal"),
    createBuiltInAdapter("cta_update", "CTA update", (decision) => {
      const href = decision.proposedPayload.href;
      if (href !== undefined && typeof href === "string" && /^\s*javascript:/i.test(href)) {
        return [
          {
            name: "cta_href_safe",
            passed: false,
            detail: "CTA href must not use the javascript: URI scheme.",
          },
        ];
      }
      return [
        {
          name: "cta_href_safe",
          passed: true,
          detail: "CTA destination passes safety checks.",
        },
      ];
    }),
    createBuiltInAdapter("website_config_change", "Website configuration change"),
    createBuiltInAdapter(
      "feature_flag_adjustment",
      "Feature flag adjustment",
      (decision) => {
        const rolloutPct = decision.proposedPayload.rolloutPct;
        if (rolloutPct !== undefined) {
          const valid =
            typeof rolloutPct === "number" &&
            Number.isFinite(rolloutPct) &&
            rolloutPct >= 0 &&
            rolloutPct <= 100;
          return [
            {
              name: "rollout_pct_range",
              passed: valid,
              detail: valid
                ? `Rollout percentage ${rolloutPct}% is within [0, 100].`
                : "rolloutPct must be a finite number between 0 and 100.",
            },
          ];
        }
        return [];
      },
    ),
    createBuiltInAdapter("experiment_variation", "Experiment variation adjustment"),
    createBuiltInAdapter("repo_change_request", "Repository change request"),
    createBuiltInAdapter("custom_adapter", "Custom governed action"),
  ];

  for (const adapter of builtIns) {
    registry.set(adapter.actionType, adapter);
  }
  return registry;
}

/** Registers or overrides a governed action adapter inside a registry. */
export function registerCustomActionAdapter(
  registry: OcpActionAdapterRegistry,
  adapter: OcpGovernedActionAdapter,
): OcpActionAdapterRegistry {
  registry.set(adapter.actionType, adapter);
  return registry;
}

/** Resolves an adapter for `actionType`, falling back to `custom_adapter`. */
export function resolveActionAdapter(
  registry: OcpActionAdapterRegistry | undefined,
  actionType: OcpGovernedActionType,
): OcpGovernedActionAdapter {
  const active = registry ?? createDefaultActionAdapterRegistry();
  const exact = active.get(actionType);
  if (exact) return exact;
  const fallback = active.get("custom_adapter");
  if (fallback) return fallback;
  return createBuiltInAdapter("custom_adapter", "Custom governed action");
}
