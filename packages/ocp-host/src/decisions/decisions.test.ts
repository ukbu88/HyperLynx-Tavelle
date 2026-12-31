import { describe, expect, it, vi } from "vitest";
import type {
  OcpDecisionCreateInput,
  OcpGovernedActionType,
  OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import { createInMemoryOcpStorage } from "../memory-storage.js";
import {
  createDefaultActionAdapterRegistry,
  registerCustomActionAdapter,
  resolveActionAdapter,
  type OcpGovernedActionAdapter,
} from "./adapters.js";
import {
  evaluateEmergencyRollback,
  executeApprovedDecision,
  rollbackDecisionExecution,
} from "./executor.js";
import {
  ALLOWED_DECISION_TRANSITIONS,
  DecisionGovernanceError,
  applyDecisionAction,
  canTransitionDecisionStatus,
  computeActionRevisionHash,
  createDecisionProposal,
  getDecision,
  transitionDecisionStatus,
  updateDecisionProposal,
} from "./lifecycle.js";

const ORG_ID = "org_test";
const BIZ_ID = "biz_alpha";
const ENV_ID = "env_prod";
const BASE_TIME = new Date("2026-06-01T12:00:00.000Z");

function makeDeps(opts?: { liveExecutionAllowed?: boolean }) {
  const storage = createInMemoryOcpStorage();
  let seq = 0;
  return {
    storage,
    liveExecutionAllowed: opts?.liveExecutionAllowed ?? false,
    clock: { now: () => new Date(BASE_TIME.getTime()) },
    ids: {
      newId: () => `id_${++seq}`,
      newToken: () => `tok_${++seq}`,
    },
  };
}

function makeBlueprint(): OcpSiteBlueprint {
  return {
    schemaVersion: "1.0",
    appId: "demo-site",
    appVersion: "1.0.0",
    contentHash: "a".repeat(64),
    generator: {
      name: "test",
      version: "1.0.0",
      extractedAt: BASE_TIME.toISOString(),
      mode: "programmatic",
    },
    technical: {},
    pages: [],
    funnels: [],
    offers: [],
    designConstraints: {},
    permittedChangeTargets: [
      {
        id: "hero-cta",
        kind: "cta_label",
        routePath: "/",
        sectionId: "hero",
        requiresHumanApproval: true,
      },
      {
        id: "pricing-banner",
        kind: "copy",
        routePath: "/pricing",
        requiresHumanApproval: true,
      },
    ],
    experiments: [],
  };
}

function makeProposalInput(
  overrides?: Partial<OcpDecisionCreateInput>,
): OcpDecisionCreateInput {
  return {
    businessId: BIZ_ID,
    environmentId: ENV_ID,
    investigationId: "inv_1",
    system2RunId: "s2_1",
    title: "Clarify hero primary CTA",
    summary: "Shorten hero CTA copy to reduce hesitation on mobile.",
    actionType: "cta_update",
    targetId: "hero-cta",
    proposedPayload: {
      previousValue: { label: "Learn more about our offerings" },
      label: "Start free trial",
      href: "/signup",
    },
    executionScope: "page:/#hero",
    requiredPermissions: ["decisions:approve"],
    evidenceCitations: ["sig:cta-drop-2026-05"],
    hypothesis: "Clearer action copy improves hero click-through rate.",
    expectedBenefit: "+8% hero CTA click rate",
    uncertainty: "Moderate variance on mobile traffic.",
    potentialDrawbacks: ["May attract lower-intent clicks."],
    baselineMetrics: { ctaClickRate: 0.042 },
    successMetrics: ["ctaClickRate"],
    guardrailMetrics: ["errorRate", "conversionRate"],
    rollbackPolicy: {
      strategy: "Revert CTA label to previousValue snapshot.",
      autoRollbackEnabled: false,
      maxErrorRateIncreasePct: null,
      maxConversionDropPct: null,
      maxLcpIncreaseMs: null,
      releaseBoundary: "edge-config",
    },
    scheduledFor: null,
    ...overrides,
  };
}

describe("Phase 07 Decision Governance & Governed Execution", () => {
  it("computes canonical key-sorted actionRevisionHash independent of key order", async () => {
    const hashA = await computeActionRevisionHash({
      businessId: BIZ_ID,
      environmentId: ENV_ID,
      actionType: "cta_update",
      targetId: "hero-cta",
      proposedPayload: { b: 2, a: { y: true, x: 1 } },
      executionScope: "page:/#hero",
    });
    const hashB = await computeActionRevisionHash({
      businessId: BIZ_ID,
      environmentId: ENV_ID,
      actionType: "cta_update",
      targetId: "hero-cta",
      proposedPayload: { a: { x: 1, y: true }, b: 2 },
      executionScope: "page:/#hero",
    });
    const hashUndefinedEnv = await computeActionRevisionHash({
      businessId: BIZ_ID,
      actionType: "cta_update",
      proposedPayload: { k: "v" },
      executionScope: "page:/#hero",
    });
    const hashNullEnv = await computeActionRevisionHash({
      businessId: BIZ_ID,
      environmentId: null,
      actionType: "cta_update",
      targetId: null,
      proposedPayload: { k: "v" },
      executionScope: "page:/#hero",
    });

    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);
    expect(hashUndefinedEnv).toBe(hashNullEnv);
  });

  it("covers all 12 lifecycle states and enforces terminal states", async () => {
    const allStates = Object.keys(ALLOWED_DECISION_TRANSITIONS);
    expect(allStates).toHaveLength(12);
    expect(ALLOWED_DECISION_TRANSITIONS.dismissed).toEqual([]);
    expect(ALLOWED_DECISION_TRANSITIONS.superseded).toEqual([]);

    const deps = makeDeps();

    // Path 1: draft -> awaiting_review -> approved -> scheduled -> executing -> completed -> under_evaluation -> completed -> rolled_back
    const d1 = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "model_agent",
      actorKind: "model_proposal",
    });
    expect(d1.status).toBe("draft");

    const d1Review = await applyDecisionAction(
      deps,
      ORG_ID,
      d1.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );
    expect(d1Review.status).toBe("awaiting_review");

    const d1Approved = await applyDecisionAction(
      deps,
      ORG_ID,
      d1.id,
      { action: "approve", approvalTtlHours: 24 },
      { actorId: "admin_1", actorPermissions: ["decisions:approve"] },
    );
    expect(d1Approved.status).toBe("approved");
    expect(d1Approved.approvedRevisionHash).toBe(d1.actionRevisionHash);
    expect(d1Approved.approvalExpiresAt).toBe("2026-06-02T12:00:00.000Z");

    const d1Scheduled = await applyDecisionAction(
      deps,
      ORG_ID,
      d1.id,
      { action: "schedule", scheduledFor: "2026-06-01T15:00:00.000Z" },
      { actorId: "admin_1", actorPermissions: ["decisions:approve"] },
    );
    expect(d1Scheduled.status).toBe("scheduled");

    const execResult = await executeApprovedDecision(deps, ORG_ID, d1.id, {
      actorId: "admin_1",
      actorPermissions: ["decisions:approve"],
      idempotencyKey: "idem_path1",
      mode: "simulated",
    });
    expect(execResult.ok).toBe(true);
    expect(execResult.decision.status).toBe("completed");
    expect(execResult.decision.auditLog.some((e) => e.toStatus === "executing")).toBe(true);

    const d1Eval = await applyDecisionAction(
      deps,
      ORG_ID,
      d1.id,
      { action: "under_evaluation" },
      { actorId: "analyst_1", actorPermissions: [] },
    );
    expect(d1Eval.status).toBe("under_evaluation");

    const d1Done = await transitionDecisionStatus(deps, ORG_ID, d1.id, "completed", {
      actorId: "analyst_1",
      actorKind: "human",
      action: "evaluation_complete",
    });
    expect(d1Done.status).toBe("completed");

    const rolled = await rollbackDecisionExecution(deps, ORG_ID, execResult.receipt.id, {
      actorId: "admin_1",
      reason: "Manual reversal after review",
    });
    expect(rolled.decision.status).toBe("rolled_back");

    // Path 2: draft -> deferred -> awaiting_review -> dismissed (terminal)
    const d2 = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "user_1",
    });
    const d2Deferred = await applyDecisionAction(
      deps,
      ORG_ID,
      d2.id,
      { action: "defer", reason: "Wait for peak season" },
      { actorId: "user_1", actorPermissions: [] },
    );
    expect(d2Deferred.status).toBe("deferred");

    await applyDecisionAction(
      deps,
      ORG_ID,
      d2.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );
    const d2Dismissed = await applyDecisionAction(
      deps,
      ORG_ID,
      d2.id,
      { action: "dismiss", reason: "Superseded by redesign" },
      { actorId: "admin_1", actorPermissions: ["decisions:approve"] },
    );
    expect(d2Dismissed.status).toBe("dismissed");
    expect(canTransitionDecisionStatus("dismissed", "awaiting_review")).toBe(false);
    await expect(
      applyDecisionAction(
        deps,
        ORG_ID,
        d2.id,
        { action: "submit_review" },
        { actorId: "admin_1", actorPermissions: ["*"] },
      ),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });

    // Path 3: draft -> superseded (terminal) & Path 4: failed
    const d3 = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "user_1",
    });
    const d3Superseded = await applyDecisionAction(
      deps,
      ORG_ID,
      d3.id,
      { action: "supersede", supersededByDecisionId: d1.id },
      { actorId: "admin_1", actorPermissions: ["org:manage"] },
    );
    expect(d3Superseded.status).toBe("superseded");
    expect(d3Superseded.supersededByDecisionId).toBe(d1.id);

    const d4 = await createDecisionProposal(
      deps,
      ORG_ID,
      makeProposalInput({ proposedPayload: {} }),
      { actorId: "user_1" },
    );
    await applyDecisionAction(
      deps,
      ORG_ID,
      d4.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );
    await applyDecisionAction(
      deps,
      ORG_ID,
      d4.id,
      { action: "approve" },
      { actorId: "admin_1", actorPermissions: ["org:manage"] },
    );
    const failedExec = await executeApprovedDecision(deps, ORG_ID, d4.id, {
      actorId: "admin_1",
      actorPermissions: ["org:manage"],
      idempotencyKey: "idem_failed",
    });
    expect(failedExec.ok).toBe(false);
    expect(failedExec.decision.status).toBe("failed");
  });

  it("validates targetId against blueprint permittedChangeTargets", async () => {
    const deps = makeDeps();
    const blueprint = makeBlueprint();

    const ok = await createDecisionProposal(deps, ORG_ID, makeProposalInput({ targetId: "hero-cta" }), {
      actorId: "user_1",
      blueprint,
    });
    expect(ok.targetId).toBe("hero-cta");

    await expect(
      createDecisionProposal(deps, ORG_ID, makeProposalInput({ targetId: "checkout-price" }), {
        actorId: "user_1",
        blueprint,
      }),
    ).rejects.toMatchObject({ code: "TARGET_NOT_PERMITTED" });
  });

  it("forbids model_proposal from self-approving, scheduling, dismissing, or superseding", async () => {
    const deps = makeDeps();
    const d = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "system2_model",
      actorKind: "model_proposal",
    });
    expect(d.status).toBe("draft");

    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "submit_review" },
      { actorId: "system2_model", actorKind: "model_proposal", actorPermissions: ["*"] },
    );

    for (const forbidden of ["approve", "schedule", "dismiss", "supersede"] as const) {
      await expect(
        applyDecisionAction(
          deps,
          ORG_ID,
          d.id,
          forbidden === "dismiss"
            ? { action: "dismiss", reason: "Model wants to dismiss" }
            : { action: forbidden },
          { actorId: "system2_model", actorKind: "model_proposal", actorPermissions: ["*"] },
        ),
      ).rejects.toMatchObject({ code: "MODEL_ACTION_FORBIDDEN" });
    }
  });

  it("requires a reason of at least 3 characters when dismissing", async () => {
    const deps = makeDeps();
    const d = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "user_1",
    });

    await expect(
      applyDecisionAction(
        deps,
        ORG_ID,
        d.id,
        { action: "dismiss", reason: "no" },
        { actorId: "admin_1", actorPermissions: ["*"] },
      ),
    ).rejects.toThrow();
  });

  it("invalidates prior approval and recomputes hash when consequential fields change", async () => {
    const deps = makeDeps();
    const d = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "user_1",
    });
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );
    const approved = await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "approve" },
      { actorId: "admin_1", actorPermissions: ["decisions:approve"] },
    );

    // Non-consequential update preserves approval
    const editorialUpdate = await updateDecisionProposal(
      deps,
      ORG_ID,
      d.id,
      { summary: "Updated narrative summary only." },
      { actorId: "user_1" },
    );
    expect(editorialUpdate.status).toBe("approved");
    expect(editorialUpdate.actionRevisionHash).toBe(approved.actionRevisionHash);
    expect(editorialUpdate.approvedRevisionHash).toBe(approved.actionRevisionHash);

    // Consequential payload edit invalidates approval and resets to awaiting_review
    const mutated = await updateDecisionProposal(
      deps,
      ORG_ID,
      d.id,
      { proposedPayload: { label: "Buy now", href: "/checkout" } },
      { actorId: "user_2" },
    );
    expect(mutated.status).toBe("awaiting_review");
    expect(mutated.actionRevisionHash).not.toBe(approved.actionRevisionHash);
    expect(mutated.approvedRevisionHash).toBeNull();
    expect(mutated.approvedBy).toBeNull();
    expect(mutated.approvedAt).toBeNull();
    expect(mutated.approvalExpiresAt).toBeNull();
    expect(mutated.auditLog.at(-1)?.action).toBe("update_proposal_approval_invalidated");

    // Execution must now be rejected
    await expect(
      executeApprovedDecision(deps, ORG_ID, d.id, {
        actorId: "admin_1",
        actorPermissions: ["*"],
        idempotencyKey: "idem_after_edit",
      }),
    ).rejects.toMatchObject({ code: "DECISION_NOT_APPROVED" });
  });

  it("rejects expired approvals cleanly", async () => {
    const deps = makeDeps();
    const d = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "user_1",
    });
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "approve", approvalTtlHours: 1 },
      { actorId: "admin_1", actorPermissions: ["decisions:approve"] },
    );

    const expiredNow = new Date(BASE_TIME.getTime() + 2 * 3_600_000);
    await expect(
      applyDecisionAction(
        deps,
        ORG_ID,
        d.id,
        { action: "schedule" },
        { actorId: "admin_1", actorPermissions: ["decisions:approve"], now: expiredNow },
      ),
    ).rejects.toMatchObject({ code: "APPROVAL_EXPIRED" });

    await expect(
      executeApprovedDecision(deps, ORG_ID, d.id, {
        actorId: "admin_1",
        actorPermissions: ["decisions:approve"],
        idempotencyKey: "idem_expired",
        now: expiredNow,
      }),
    ).rejects.toMatchObject({ code: "APPROVAL_EXPIRED" });
  });

  it("rejects insufficient permissions for approval and execution", async () => {
    const deps = makeDeps();
    const d = await createDecisionProposal(
      deps,
      ORG_ID,
      makeProposalInput({ requiredPermissions: ["decisions:approve", "site:write"] }),
      { actorId: "user_1" },
    );
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );

    await expect(
      applyDecisionAction(
        deps,
        ORG_ID,
        d.id,
        { action: "approve" },
        { actorId: "limited_user", actorPermissions: ["decisions:approve"] },
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_PERMISSIONS" });

    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "approve" },
      { actorId: "admin_user", actorPermissions: ["decisions:approve", "site:write"] },
    );

    await expect(
      executeApprovedDecision(deps, ORG_ID, d.id, {
        actorId: "limited_user",
        actorPermissions: ["decisions:approve"],
        idempotencyKey: "idem_perm_fail",
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_PERMISSIONS" });
  });

  it("enforces idempotency without double-executing the adapter", async () => {
    const deps = makeDeps();
    const executeSpy = vi.fn(async () => ({
      resultSummary: "Executed once",
      rollbackSnapshot: { prev: "old" },
    }));
    const customAdapter: OcpGovernedActionAdapter = {
      actionType: "cta_update",
      name: "test:spy_cta",
      async preflight() {
        return [{ name: "ok", passed: true, detail: "ok" }];
      },
      execute: executeSpy,
      async rollback() {
        return { resultSummary: "Rolled back" };
      },
    };
    const registry = registerCustomActionAdapter(
      createDefaultActionAdapterRegistry(),
      customAdapter,
    );

    const d = await createDecisionProposal(deps, ORG_ID, makeProposalInput(), {
      actorId: "user_1",
    });
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "approve" },
      { actorId: "admin_1", actorPermissions: ["*"] },
    );

    const first = await executeApprovedDecision(deps, ORG_ID, d.id, {
      actorId: "admin_1",
      actorPermissions: ["*"],
      idempotencyKey: "idem_once",
      mode: "simulated",
      adapterRegistry: registry,
    });
    const second = await executeApprovedDecision(deps, ORG_ID, d.id, {
      actorId: "admin_1",
      actorPermissions: ["*"],
      idempotencyKey: "idem_once",
      mode: "simulated",
      adapterRegistry: registry,
    });

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.receipt.id).toBe(first.receipt.id);
    expect(executeSpy).toHaveBeenCalledTimes(1);

    // Cross-org conflict check
    await expect(
      executeApprovedDecision(deps, "other_org", d.id, {
        actorId: "admin_2",
        actorPermissions: ["*"],
        idempotencyKey: "idem_once",
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_CONFLICT" });
  });

  it("handles preflight failure and blocks live execution unless allowed", async () => {
    const deps = makeDeps();
    const d = await createDecisionProposal(
      deps,
      ORG_ID,
      makeProposalInput({
        proposedPayload: { href: "javascript:alert(1)", label: "Bad" },
      }),
      { actorId: "user_1" },
    );
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "submit_review" },
      { actorId: "user_1", actorPermissions: [] },
    );
    await applyDecisionAction(
      deps,
      ORG_ID,
      d.id,
      { action: "approve" },
      { actorId: "admin_1", actorPermissions: ["*"] },
    );

    await expect(
      executeApprovedDecision(deps, ORG_ID, d.id, {
        actorId: "admin_1",
        actorPermissions: ["*"],
        idempotencyKey: "idem_live_blocked",
        mode: "live_disabled",
      }),
    ).rejects.toMatchObject({ code: "LIVE_EXECUTION_DISABLED" });

    const preflightFail = await executeApprovedDecision(deps, ORG_ID, d.id, {
      actorId: "admin_1",
      actorPermissions: ["*"],
      idempotencyKey: "idem_preflight_fail",
      mode: "dry_run",
    });
    expect(preflightFail.ok).toBe(false);
    expect(preflightFail.receipt.status).toBe("failed");
    expect(preflightFail.decision.status).toBe("failed");
    expect(preflightFail.receipt.preflightChecks.some((c) => !c.passed)).toBe(true);
  });

  it("supports manual and bounded emergency rollback only when authorised and breached", async () => {
    const deps = makeDeps();

    // Case 1: autoRollbackEnabled = false -> must NOT trigger even with huge breach
    const dDisabled = await createDecisionProposal(
      deps,
      ORG_ID,
      makeProposalInput({
        rollbackPolicy: {
          strategy: "Manual revert only.",
          autoRollbackEnabled: false,
          maxErrorRateIncreasePct: 5,
          maxConversionDropPct: 10,
          maxLcpIncreaseMs: 300,
          releaseBoundary: "edge",
        },
      }),
      { actorId: "user_1" },
    );
    await applyDecisionAction(deps, ORG_ID, dDisabled.id, { action: "submit_review" }, {
      actorId: "user_1",
      actorPermissions: [],
    });
    await applyDecisionAction(deps, ORG_ID, dDisabled.id, { action: "approve" }, {
      actorId: "admin_1",
      actorPermissions: ["*"],
    });
    const execDisabled = await executeApprovedDecision(deps, ORG_ID, dDisabled.id, {
      actorId: "admin_1",
      actorPermissions: ["*"],
      idempotencyKey: "idem_rb_disabled",
    });
    const checkDisabled = await evaluateEmergencyRollback(
      deps,
      ORG_ID,
      execDisabled.receipt.id,
      { errorRateIncreasePct: 50 },
    );
    expect(checkDisabled.triggered).toBe(false);

    // Case 2: autoRollbackEnabled = true -> does NOT trigger at exact threshold, DOES trigger above
    const dEnabled = await createDecisionProposal(
      deps,
      ORG_ID,
      makeProposalInput({
        rollbackPolicy: {
          strategy: "Auto-revert on guardrail breach.",
          autoRollbackEnabled: true,
          maxErrorRateIncreasePct: 5,
          maxConversionDropPct: 10,
          maxLcpIncreaseMs: 300,
          releaseBoundary: "edge",
        },
      }),
      { actorId: "user_1" },
    );
    await applyDecisionAction(deps, ORG_ID, dEnabled.id, { action: "submit_review" }, {
      actorId: "user_1",
      actorPermissions: [],
    });
    await applyDecisionAction(deps, ORG_ID, dEnabled.id, { action: "approve" }, {
      actorId: "admin_1",
      actorPermissions: ["*"],
    });
    const execEnabled = await executeApprovedDecision(deps, ORG_ID, dEnabled.id, {
      actorId: "admin_1",
      actorPermissions: ["*"],
      idempotencyKey: "idem_rb_enabled",
    });

    const atThreshold = await evaluateEmergencyRollback(
      deps,
      ORG_ID,
      execEnabled.receipt.id,
      { errorRateIncreasePct: 5, conversionDropPct: 10, lcpIncreaseMs: 300 },
    );
    expect(atThreshold.triggered).toBe(false);

    const breached = await evaluateEmergencyRollback(
      deps,
      ORG_ID,
      execEnabled.receipt.id,
      { lcpIncreaseMs: 450 },
    );
    expect(breached.triggered).toBe(true);
    if (breached.triggered) {
      expect(breached.breachedThresholds).toHaveLength(1);
      expect(breached.receipt.status).toBe("rolled_back");
      expect(breached.decision.status).toBe("rolled_back");
    }

    // Subsequent evaluation must NOT re-trigger
    const afterRollback = await evaluateEmergencyRollback(
      deps,
      ORG_ID,
      execEnabled.receipt.id,
      { errorRateIncreasePct: 99 },
    );
    expect(afterRollback.triggered).toBe(false);

    // Manual rollback on already rolled_back receipt throws cleanly
    await expect(
      rollbackDecisionExecution(deps, ORG_ID, execEnabled.receipt.id, {
        actorId: "admin_1",
        reason: "Duplicate rollback",
      }),
    ).rejects.toThrow(DecisionGovernanceError);

    // Verify missing rollbackSnapshot prevents emergency rollback
    const dNoSnap = await createDecisionProposal(
      deps,
      ORG_ID,
      makeProposalInput({
        rollbackPolicy: {
          strategy: "Auto-revert",
          autoRollbackEnabled: true,
          maxErrorRateIncreasePct: 1,
          maxConversionDropPct: null,
          maxLcpIncreaseMs: null,
          releaseBoundary: null,
        },
      }),
      { actorId: "user_1" },
    );
    await applyDecisionAction(deps, ORG_ID, dNoSnap.id, { action: "submit_review" }, {
      actorId: "user_1",
      actorPermissions: [],
    });
    await applyDecisionAction(deps, ORG_ID, dNoSnap.id, { action: "approve" }, {
      actorId: "admin_1",
      actorPermissions: ["*"],
    });
    const execNoSnap = await executeApprovedDecision(deps, ORG_ID, dNoSnap.id, {
      actorId: "admin_1",
      actorPermissions: ["*"],
      idempotencyKey: "idem_no_snap",
    });
    await deps.storage.updateDecisionExecution(execNoSnap.receipt.id, {
      rollbackSnapshotJson: null,
    });
    const checkNoSnap = await evaluateEmergencyRollback(
      deps,
      ORG_ID,
      execNoSnap.receipt.id,
      { errorRateIncreasePct: 10 },
    );
    expect(checkNoSnap.triggered).toBe(false);
    expect((await getDecision(deps, ORG_ID, dNoSnap.id))?.status).toBe("completed");
  });

  it("provides built-in safe adapters for all 6 action types plus custom_adapter", async () => {
    const registry = createDefaultActionAdapterRegistry();
    const actionTypes: OcpGovernedActionType[] = [
      "content_change_proposal",
      "cta_update",
      "website_config_change",
      "feature_flag_adjustment",
      "experiment_variation",
      "repo_change_request",
      "custom_adapter",
    ];
    const deps = makeDeps({ liveExecutionAllowed: true });

    for (const actionType of actionTypes) {
      const adapter = resolveActionAdapter(registry, actionType);
      expect(adapter.actionType).toBe(actionType);

      const d = await createDecisionProposal(
        deps,
        ORG_ID,
        makeProposalInput({ actionType }),
        { actorId: "user_1" },
      );
      await applyDecisionAction(deps, ORG_ID, d.id, { action: "submit_review" }, {
        actorId: "user_1",
        actorPermissions: [],
      });
      await applyDecisionAction(deps, ORG_ID, d.id, { action: "approve" }, {
        actorId: "admin_1",
        actorPermissions: ["*"],
      });

      const res = await executeApprovedDecision(deps, ORG_ID, d.id, {
        actorId: "admin_1",
        actorPermissions: ["*"],
        idempotencyKey: `idem_${actionType}`,
        mode: "dry_run",
        adapterRegistry: registry,
      });
      expect(res.ok).toBe(true);
      expect(res.receipt.rollbackSnapshot).not.toBeNull();

      // Even with liveExecutionAllowed=true, built-in adapter refuses live mutation
      await expect(adapter.execute(res.decision, "live_disabled")).rejects.toThrow(
        /refuses live external mutation/i,
      );
    }
  });
});
