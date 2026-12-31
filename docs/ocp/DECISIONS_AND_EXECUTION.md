# HyperLynx OCP — Decision Management & Governed Execution (Phase 07)

Phase 07 enforces strict human authority, cryptographic approval binding, idempotent execution, and bounded recovery across all consequential recommendations.

## 1. 12-State Decision Lifecycle (`@hyperlynx/ocp-host/decisions`)

`draft` → `awaiting_review` → `approved` → `scheduled` → `executing` → `completed` → `under_evaluation`
*(Branches: `dismissed` [reason ≥3 chars], `deferred`, `superseded`, `failed`, `rolled_back`.)*

## 2. Cryptographic Revision Binding & Blueprint Enforcement

- `computeActionRevisionHash` computes SHA-256 over canonical key-sorted `{ businessId, environmentId, actionType, targetId, proposedPayload, executionScope }`.
- `approve` binds `approvedRevisionHash = actionRevisionHash`, `approvedBy`, `approvedAt`, and `approvalExpiresAt` (default `72h`).
- Editing any consequential field automatically recomputes `actionRevisionHash`, clears prior approval fields, and resets `approved`/`scheduled` back to `awaiting_review`.
- When a Site Blueprint is supplied, `targetId` must exist in `permittedChangeTargets` with `requiresHumanApproval === true`.
- `actorKind: "model_proposal"` is strictly forbidden from approving, scheduling, dismissing, or superseding decisions.

## 3. Governed Action Adapters & Safety Gates

Built-in adapters in `decisions/adapters.ts`:
- `content_change_proposal`
- `cta_update`
- `website_config_change`
- `feature_flag_adjustment`
- `experiment_variation`
- `repo_change_request`
- `custom_adapter` (extensible via `registerCustomActionAdapter`)

**Execution gates (`executeApprovedDecision`):**
1. Tenant-scoped idempotency check (`ocp_decision_executions.idempotency_key`; cross-org key collision throws `IDEMPOTENCY_KEY_CONFLICT`).
2. Status must be `approved` or `scheduled`.
3. `approvedRevisionHash === actionRevisionHash`.
4. `approvalExpiresAt > now`.
5. Actor permissions satisfy `requiredPermissions`.
6. **Live execution disabled by default** (`OCP_LIVE_EXECUTION_ENABLED !== "1"` → `dry_run` / `simulated` only).
7. Preflight checks pass before execution; failures persist a failed receipt and transition decision to `failed`.

## 4. Bounded Emergency Rollback

`evaluateEmergencyRollback` triggers ONLY when ALL 4 guards pass:
1. Receipt status is `completed`.
2. `rollbackSnapshot` is non-null.
3. `rollbackPolicy.autoRollbackEnabled === true`.
4. At least one explicit pre-authorised threshold is strictly exceeded (`maxErrorRateIncreasePct`, `maxConversionDropPct`, or `maxLcpIncreaseMs`).
