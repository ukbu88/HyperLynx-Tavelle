import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  createDecision,
  executeDecision,
  getDecisionDetail,
  getDecisions,
  getProvidersConfig,
  performDecisionAction,
  rollbackDecisionExecution,
  type CommandCentreBusinessRow,
  type OcpDecisionRecord,
  type OcpDecisionStatus,
  type OcpExecutionReceipt,
  type OcpGovernedActionType,
} from "../../lib/api";
import { fmtDateTime } from "../ocp/formatters";
import {
  ACTION_TYPE_LABELS,
  ALL_DECISION_STATUSES,
  DECISION_STATUS_LABELS,
  EXECUTION_MODE_LABELS,
  shortHash,
} from "./commandLabels";

const ACTION_TYPES: readonly OcpGovernedActionType[] = [
  "content_change_proposal",
  "cta_update",
  "website_config_change",
  "feature_flag_adjustment",
  "experiment_variation",
  "repo_change_request",
  "custom_adapter",
];

function makeIdempotencyKey(decisionId: string, mode: "dry_run" | "simulated"): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `ui:${decisionId.slice(0, 24)}:${mode}:${Date.now()}:${rand}`;
}

function DecisionCard({
  decision,
  canManage,
  liveExecutionAllowed,
  businessName,
  executions,
  executionsLoaded,
  executionsLoading,
  onLoadExecutions,
  onDecisionUpdated,
  onNotify,
}: {
  decision: OcpDecisionRecord;
  canManage: boolean;
  liveExecutionAllowed: boolean;
  businessName: string;
  executions: OcpExecutionReceipt[];
  executionsLoaded: boolean;
  executionsLoading: boolean;
  onLoadExecutions: (decisionId: string) => Promise<void>;
  onDecisionUpdated: (decision: OcpDecisionRecord, receipts?: OcpExecutionReceipt[]) => void;
  onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [dismissOpen, setDismissOpen] = useState(false);
  const [dismissReason, setDismissReason] = useState("");
  const [rollbackTargetId, setRollbackTargetId] = useState<string | null>(null);
  const [rollbackReason, setRollbackReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [receiptsOpen, setReceiptsOpen] = useState(false);

  const isRevisionStale = Boolean(
    decision.approvedRevisionHash && decision.approvedRevisionHash !== decision.actionRevisionHash,
  );
  const canApprove =
    decision.status === "awaiting_review" ||
    decision.status === "deferred" ||
    decision.status === "draft";
  const canSubmitReview = decision.status === "draft";
  const canDismiss =
    decision.status === "draft" ||
    decision.status === "awaiting_review" ||
    decision.status === "deferred" ||
    decision.status === "approved";
  const canDefer =
    decision.status === "awaiting_review" || decision.status === "approved";
  const canExecute =
    (decision.status === "approved" || decision.status === "scheduled") && !isRevisionStale;

  async function runAction(
    action: "submit_review" | "approve" | "dismiss" | "defer",
    reason?: string,
  ) {
    if (!canManage) return;
    setLocalError(null);
    if (action === "dismiss" && (!reason || reason.trim().length < 3)) {
      setLocalError("Dismissing a decision requires a reason of at least 3 characters.");
      return;
    }
    setBusyAction(action);
    const res = await performDecisionAction(decision.id, {
      action,
      ...(reason ? { reason: reason.trim() } : {}),
    });
    setBusyAction(null);
    if (!res.ok) {
      setLocalError(res.error);
      onNotify(res.error, "error");
      return;
    }
    setDismissOpen(false);
    setDismissReason("");
    onDecisionUpdated(res.data.decision);
    onNotify(
      `Decision marked ${DECISION_STATUS_LABELS[res.data.decision.status].toLowerCase()}.`,
      "ok",
    );
  }

  async function runExecute(mode: "dry_run" | "simulated") {
    if (!canManage || !canExecute) return;
    setLocalError(null);
    setBusyAction(`exec_${mode}`);
    const res = await executeDecision(decision.id, {
      idempotencyKey: makeIdempotencyKey(decision.id, mode),
      mode,
    });
    setBusyAction(null);
    if (!res.ok) {
      setLocalError(res.error);
      onNotify(res.error, "error");
      return;
    }
    setReceiptsOpen(true);
    onDecisionUpdated(res.data.decision, [
      res.data.receipt,
      ...executions.filter((r) => r.id !== res.data.receipt.id),
    ]);
    onNotify(
      res.data.replayed
        ? `Replayed idempotent ${EXECUTION_MODE_LABELS[mode].toLowerCase()} receipt.`
        : `Executed ${EXECUTION_MODE_LABELS[mode].toLowerCase()} successfully.`,
      res.data.ok ? "ok" : "error",
    );
    void onLoadExecutions(decision.id);
  }

  async function runRollback(executionId: string) {
    if (!canManage) return;
    setLocalError(null);
    if (rollbackReason.trim().length < 3) {
      setLocalError("Rollback requires a reason of at least 3 characters.");
      return;
    }
    setBusyAction(`rb_${executionId}`);
    const res = await rollbackDecisionExecution(decision.id, {
      executionId,
      reason: rollbackReason.trim(),
    });
    setBusyAction(null);
    if (!res.ok) {
      setLocalError(res.error);
      onNotify(res.error, "error");
      return;
    }
    setRollbackTargetId(null);
    setRollbackReason("");
    onDecisionUpdated(
      res.data.decision,
      executions.map((r) => (r.id === res.data.receipt.id ? res.data.receipt : r)),
    );
    onNotify("Execution rolled back.", "ok");
    void onLoadExecutions(decision.id);
  }

  function toggleReceipts() {
    const next = !receiptsOpen;
    setReceiptsOpen(next);
    if (next && !executionsLoaded && !executionsLoading) {
      void onLoadExecutions(decision.id);
    }
  }

  const latestCompletedExecution = executions.find((e) => e.status === "completed");

  return (
    <article
      className={`frame cmd-dec-card ${isRevisionStale ? "cmd-dec-card--stale" : ""}`}
    >
      <div className="frame__head cmd-inv-head">
        <div className="cmd-inv-title-wrap">
          <div className="cmd-finding-btn__top">
            <span className={`pill cmd-dec-status cmd-dec-status--${decision.status}`}>
              {DECISION_STATUS_LABELS[decision.status]}
            </span>
            <span className="pill">{ACTION_TYPE_LABELS[decision.actionType]}</span>
            <span
              className={`pill cmd-mono cmd-rev-badge ${isRevisionStale ? "cmd-rev-badge--stale" : ""}`}
              title={`Action revision hash: ${decision.actionRevisionHash}${
                decision.approvedRevisionHash
                  ? ` | Approved hash: ${decision.approvedRevisionHash}`
                  : ""
              }`}
            >
              rev {shortHash(decision.actionRevisionHash)}
            </span>
            {isRevisionStale && (
              <span className="pill cmd-badge--stale">
                Revision mismatch — re-approval required
              </span>
            )}
            <span className="ocp-tag">{businessName}</span>
          </div>
          <h3 className="frame__title" style={{ marginTop: 6 }}>
            {decision.title}
          </h3>
        </div>

        <div className="cmd-inv-controls">
          <span className="cmd-muted">{fmtDateTime(decision.updatedAt)}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={toggleReceipts}>
            {receiptsOpen ? "Hide receipts" : "Receipts"}
          </button>
        </div>
      </div>

      <div className="cmd-inv-body">
        <p className="cmd-drawer__summary">{decision.summary}</p>

        {isRevisionStale && (
          <div className="ocp-honesty-callout cmd-flush-callout cmd-sweep-banner--err" role="alert">
            <strong>Stale approval detected:</strong> approved hash{" "}
            <code className="cmd-mono">{shortHash(decision.approvedRevisionHash)}</code> does not
            match current action revision hash{" "}
            <code className="cmd-mono">{shortHash(decision.actionRevisionHash)}</code>. Execution is
            blocked until a manager re-approves this revision.
          </div>
        )}

        <dl className="cmd-kv-grid">
          <div>
            <dt>Hypothesis</dt>
            <dd>{decision.hypothesis}</dd>
          </div>
          <div>
            <dt>Expected benefit</dt>
            <dd>{decision.expectedBenefit}</dd>
          </div>
          <div>
            <dt>Uncertainty</dt>
            <dd>{decision.uncertainty}</dd>
          </div>
          <div>
            <dt>Execution scope</dt>
            <dd className="cmd-mono">{decision.executionScope}</dd>
          </div>
        </dl>

        <div className="cmd-inv-grid">
          <div className="ocp-subcard">
            <div className="ocp-micro-label">Evidence citations ({decision.evidenceCitations.length})</div>
            {decision.evidenceCitations.length === 0 ? (
              <p className="field__hint">No explicit citations attached.</p>
            ) : (
              <ul className="ocp-bullet-list">
                {decision.evidenceCitations.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="ocp-subcard">
            <div className="ocp-micro-label">Guardrails &amp; success metrics</div>
            <div className="ocp-tag-wrap">
              {decision.successMetrics.map((m, idx) => (
                <span key={`s-${idx}`} className="ocp-tag cmd-tag--ok">
                  Success: {m}
                </span>
              ))}
              {decision.guardrailMetrics.map((m, idx) => (
                <span key={`g-${idx}`} className="ocp-tag cmd-tag--warn">
                  Guardrail: {m}
                </span>
              ))}
              {decision.successMetrics.length === 0 && decision.guardrailMetrics.length === 0 && (
                <span className="field__hint">No metrics specified.</span>
              )}
            </div>
            {decision.potentialDrawbacks.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <span className="field__hint">Potential drawbacks:</span>
                <ul className="ocp-bullet-list" style={{ marginTop: 4 }}>
                  {decision.potentialDrawbacks.map((d, idx) => (
                    <li key={idx}>{d}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        <div className="ocp-subcard">
          <div className="ocp-subcard__head">
            <div className="ocp-micro-label" style={{ marginBottom: 0 }}>
              Rollback strategy
            </div>
            <span className="pill">
              Auto-rollback: {decision.rollbackPolicy.autoRollbackEnabled ? "Enabled" : "Manual"}
            </span>
          </div>
          <p className="cmd-dq-row" style={{ marginTop: 6 }}>
            {decision.rollbackPolicy.strategy}
          </p>
        </div>

        {decision.approvedBy && decision.approvedAt && (
          <div className="cmd-muted">
            Approved by <strong>{decision.approvedBy}</strong> on {fmtDateTime(decision.approvedAt)}
            {decision.approvedRevisionHash ? (
              <>
                {" "}
                · hash <span className="cmd-mono">{shortHash(decision.approvedRevisionHash)}</span>
              </>
            ) : null}
          </div>
        )}

        {localError && (
          <p className="form__error" role="alert" style={{ margin: 0 }}>
            {localError}
          </p>
        )}

        {canManage && (
          <div className="cmd-action-row">
            {canSubmitReview && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={busyAction !== null}
                onClick={() => void runAction("submit_review")}
              >
                {busyAction === "submit_review" ? "Submitting…" : "Submit for review"}
              </button>
            )}
            {canApprove && (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busyAction !== null}
                onClick={() => void runAction("approve")}
              >
                {busyAction === "approve"
                  ? "Approving…"
                  : isRevisionStale
                    ? "Re-approve revision"
                    : "Approve"}
              </button>
            )}
            {canDefer && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={busyAction !== null}
                onClick={() => void runAction("defer")}
              >
                {busyAction === "defer" ? "Deferring…" : "Defer"}
              </button>
            )}
            {canDismiss && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={busyAction !== null}
                onClick={() => setDismissOpen((o) => !o)}
              >
                Dismiss
              </button>
            )}
            {canExecute && (
              <>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={busyAction !== null}
                  onClick={() => void runExecute("dry_run")}
                >
                  {busyAction === "exec_dry_run" ? "Running dry-run…" : "Execute Dry-Run"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busyAction !== null}
                  onClick={() => void runExecute("simulated")}
                >
                  {busyAction === "exec_simulated" ? "Simulating…" : "Execute Simulated"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={!liveExecutionAllowed}
                  title={
                    liveExecutionAllowed
                      ? "Live execution allowed by server flag."
                      : "Live execution is disabled on the server (OCP_LIVE_EXECUTION_ENABLED != 1)."
                  }
                >
                  {liveExecutionAllowed ? "Live Execute (API gated)" : "Live Execute Disabled"}
                </button>
              </>
            )}
            {latestCompletedExecution && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={busyAction !== null}
                onClick={() => {
                  setReceiptsOpen(true);
                  setRollbackTargetId(latestCompletedExecution.id);
                }}
              >
                Rollback
              </button>
            )}
          </div>
        )}

        {canManage && dismissOpen && (
          <div className="cmd-dismiss-box">
            <label className="ocp-field">
              <span>Dismiss reason (required, min 3 chars)</span>
              <input
                type="text"
                value={dismissReason}
                onChange={(e) => setDismissReason(e.target.value)}
                placeholder="Explain why this proposal is being dismissed…"
              />
            </label>
            <div className="cmd-action-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busyAction === "dismiss"}
                onClick={() => void runAction("dismiss", dismissReason)}
              >
                {busyAction === "dismiss" ? "Dismissing…" : "Confirm dismiss"}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setDismissOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {receiptsOpen && (
          <div className="cmd-inv-section">
            <div className="cmd-section-head">
              <span className="ocp-micro-label" style={{ marginBottom: 0 }}>
                Execution receipts
              </span>
              <span className="pill">
                {liveExecutionAllowed ? "live allowed by env" : "live execution disabled"}
              </span>
            </div>
            {executionsLoading ? (
              <p className="cmd-muted">Loading receipts…</p>
            ) : executions.length === 0 ? (
              <p className="field__hint">No execution receipts recorded for this decision yet.</p>
            ) : (
              <div className="cmd-receipt-list">
                {executions.map((rec) => (
                  <div key={rec.id} className="ocp-subcard">
                    <div className="ocp-subcard__head">
                      <div className="cmd-finding-btn__top">
                        <span className={`pill cmd-exec-mode cmd-exec-mode--${rec.executionMode}`}>
                          {EXECUTION_MODE_LABELS[rec.executionMode]}
                        </span>
                        <span className={`pill cmd-job cmd-job--${rec.status}`}>
                          {rec.status.replace(/_/g, " ")}
                        </span>
                        <span className="pill cmd-mono">
                          rev {shortHash(rec.actionRevisionHash)}
                        </span>
                        <span className="pill cmd-mono">{rec.adapterName}</span>
                      </div>
                      <span className="cmd-muted">{fmtDateTime(rec.executedAt)}</span>
                    </div>
                    <p className="cmd-dq-row" style={{ marginTop: 6 }}>
                      {rec.resultSummary}
                    </p>
                    {rec.errorMessage && (
                      <p className="form__error" style={{ marginTop: 4 }}>
                        {rec.errorMessage}
                      </p>
                    )}
                    {rec.preflightChecks.length > 0 && (
                      <div className="ocp-tag-wrap" style={{ marginTop: 6 }}>
                        {rec.preflightChecks.map((pf, idx) => (
                          <span
                            key={idx}
                            className={`ocp-tag ${pf.passed ? "cmd-tag--ok" : "cmd-tag--err"}`}
                            title={pf.detail}
                          >
                            {pf.passed ? "✓" : "✕"} {pf.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {rec.rolledBackAt && (
                      <p className="cmd-muted" style={{ marginTop: 6 }}>
                        Rolled back {fmtDateTime(rec.rolledBackAt)} — {rec.rollbackReason ?? "no reason recorded"}
                      </p>
                    )}
                    {canManage && rec.status === "completed" && (
                      <div style={{ marginTop: 8 }}>
                        {rollbackTargetId === rec.id ? (
                          <div className="cmd-dismiss-box">
                            <label className="ocp-field">
                              <span>Rollback reason (required, min 3 chars)</span>
                              <input
                                type="text"
                                value={rollbackReason}
                                onChange={(e) => setRollbackReason(e.target.value)}
                                placeholder="Guardrail breach, manual revert, etc."
                              />
                            </label>
                            <div className="cmd-action-row">
                              <button
                                type="button"
                                className="btn btn--primary btn--sm"
                                disabled={busyAction === `rb_${rec.id}`}
                                onClick={() => void runRollback(rec.id)}
                              >
                                {busyAction === `rb_${rec.id}` ? "Rolling back…" : "Confirm rollback"}
                              </button>
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm"
                                onClick={() => setRollbackTargetId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => {
                              setRollbackTargetId(rec.id);
                              setRollbackReason("");
                            }}
                          >
                            Rollback this execution
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export function DecisionsTab({
  canManage,
  businesses,
  businessNameMap,
  refreshKey,
  onNotify,
  onCountChange,
}: {
  canManage: boolean;
  businesses: CommandCentreBusinessRow[];
  businessNameMap: Map<string, string>;
  refreshKey: number;
  onNotify: (message: string, tone?: "ok" | "error") => void;
  onCountChange?: (pendingReviewCount: number) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<OcpDecisionStatus | "">("");
  const [decisions, setDecisions] = useState<OcpDecisionRecord[]>([]);
  const [liveExecutionAllowed, setLiveExecutionAllowed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [executionsMap, setExecutionsMap] = useState<Record<string, OcpExecutionReceipt[]>>({});
  const [loadedExecs, setLoadedExecs] = useState<Record<string, boolean>>({});
  const [loadingExecs, setLoadingExecs] = useState<Record<string, boolean>>({});

  // Create form state
  const [createOpen, setCreateOpen] = useState(false);
  const [businessId, setBusinessId] = useState(businesses[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [actionType, setActionType] = useState<OcpGovernedActionType>("content_change_proposal");
  const [hypothesis, setHypothesis] = useState("");
  const [expectedBenefit, setExpectedBenefit] = useState("");
  const [uncertainty, setUncertainty] = useState("");
  const [rollbackStrategy, setRollbackStrategy] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!businessId && businesses[0]?.id) {
      setBusinessId(businesses[0].id);
    }
  }, [businessId, businesses]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [decRes, provRes] = await Promise.all([
      getDecisions({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 150,
      }),
      getProvidersConfig(),
    ]);
    if (!decRes.ok) {
      setError(decRes.error);
    } else {
      setDecisions(decRes.data.decisions);
      if (!statusFilter) {
        onCountChange?.(decRes.data.decisions.filter((d) => d.status === "awaiting_review").length);
      }
    }
    if (provRes.ok) {
      setLiveExecutionAllowed(provRes.data.liveExecutionAllowed);
    }
    setLoading(false);
  }, [statusFilter, onCountChange]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const loadExecutions = useCallback(async (decisionId: string) => {
    setLoadingExecs((prev) => ({ ...prev, [decisionId]: true }));
    const res = await getDecisionDetail(decisionId);
    setLoadingExecs((prev) => ({ ...prev, [decisionId]: false }));
    if (res.ok) {
      setExecutionsMap((prev) => ({ ...prev, [decisionId]: res.data.executions }));
      setLoadedExecs((prev) => ({ ...prev, [decisionId]: true }));
      setDecisions((prev) =>
        prev.map((d) => (d.id === decisionId ? res.data.decision : d)),
      );
    }
  }, []);

  const handleDecisionUpdated = useCallback(
    (updated: OcpDecisionRecord, receipts?: OcpExecutionReceipt[]) => {
      setDecisions((prev) => {
        const next = prev.map((d) => (d.id === updated.id ? updated : d));
        if (!statusFilter) {
          onCountChange?.(next.filter((d) => d.status === "awaiting_review").length);
        }
        return next;
      });
      if (receipts) {
        setExecutionsMap((prev) => ({ ...prev, [updated.id]: receipts }));
        setLoadedExecs((prev) => ({ ...prev, [updated.id]: true }));
      }
    },
    [statusFilter, onCountChange],
  );

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !businessId) return;
    setCreating(true);
    const res = await createDecision({
      businessId,
      environmentId: null,
      investigationId: null,
      system2RunId: null,
      title: title.trim(),
      summary: summary.trim(),
      actionType,
      targetId: null,
      proposedPayload: {},
      executionScope: `business:${businessId}`,
      requiredPermissions: ["org:manage"],
      evidenceCitations: [],
      hypothesis: hypothesis.trim(),
      expectedBenefit: expectedBenefit.trim(),
      uncertainty: uncertainty.trim(),
      potentialDrawbacks: [],
      baselineMetrics: {},
      successMetrics: [],
      guardrailMetrics: [],
      rollbackPolicy: {
        strategy: rollbackStrategy.trim(),
        autoRollbackEnabled: false,
        maxErrorRateIncreasePct: null,
        maxConversionDropPct: null,
        maxLcpIncreaseMs: null,
        releaseBoundary: null,
      },
      scheduledFor: null,
    });
    setCreating(false);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setDecisions((prev) => [res.data.decision, ...prev]);
    setCreateOpen(false);
    setTitle("");
    setSummary("");
    setHypothesis("");
    setExpectedBenefit("");
    setUncertainty("");
    setRollbackStrategy("");
    onNotify("Decision draft created.", "ok");
  }

  const awaitingReview = useMemo(
    () => decisions.filter((d) => d.status === "awaiting_review"),
    [decisions],
  );
  const otherDecisions = useMemo(
    () => decisions.filter((d) => d.status !== "awaiting_review"),
    [decisions],
  );

  const shouldGroup = !statusFilter && awaitingReview.length > 0 && otherDecisions.length > 0;

  return (
    <div className="ocp-stack">
      <div className="frame ocp-filters" role="search" aria-label="Filter decisions">
        <select
          aria-label="Filter by decision status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as OcpDecisionStatus | "")}
        >
          <option value="">All 12 lifecycle states</option>
          {ALL_DECISION_STATUSES.map((st) => (
            <option key={st} value={st}>
              {DECISION_STATUS_LABELS[st]}
            </option>
          ))}
        </select>
        <span
          className={`pill ${
            liveExecutionAllowed ? "cmd-badge--live-on" : "cmd-badge--safe"
          }`}
        >
          {liveExecutionAllowed
            ? "Live execution allowed by env"
            : "Safe mode: live execution disabled"}
        </span>
        {canManage && businesses.length > 0 && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            style={{ marginLeft: "auto" }}
            onClick={() => setCreateOpen((o) => !o)}
          >
            {createOpen ? "Close form" : "New decision"}
          </button>
        )}
      </div>

      {canManage && createOpen && (
        <section className="frame" aria-label="Create decision proposal">
          <div className="frame__head">
            <h2 className="frame__title">Propose governed decision</h2>
          </div>
          <form className="cmd-form-pad ocp-stack" onSubmit={(e) => void handleCreate(e)}>
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Business</span>
                <select
                  value={businessId}
                  onChange={(e) => setBusinessId(e.target.value)}
                  required
                >
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ocp-field">
                <span>Action type</span>
                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as OcpGovernedActionType)}
                >
                  {ACTION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ACTION_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="ocp-field">
              <span>Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="e.g. Simplify hero CTA copy on pricing page"
              />
            </label>
            <label className="ocp-field">
              <span>Summary</span>
              <textarea
                rows={2}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                required
              />
            </label>
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Hypothesis</span>
                <input
                  type="text"
                  value={hypothesis}
                  onChange={(e) => setHypothesis(e.target.value)}
                  required
                />
              </label>
              <label className="ocp-field">
                <span>Expected benefit</span>
                <input
                  type="text"
                  value={expectedBenefit}
                  onChange={(e) => setExpectedBenefit(e.target.value)}
                  required
                />
              </label>
            </div>
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Uncertainty</span>
                <input
                  type="text"
                  value={uncertainty}
                  onChange={(e) => setUncertainty(e.target.value)}
                  required
                />
              </label>
              <label className="ocp-field">
                <span>Rollback strategy</span>
                <input
                  type="text"
                  value={rollbackStrategy}
                  onChange={(e) => setRollbackStrategy(e.target.value)}
                  required
                />
              </label>
            </div>
            <div className="ocp-form-actions">
              <button type="submit" className="btn btn--primary btn--sm" disabled={creating}>
                {creating ? "Creating…" : "Create draft decision"}
              </button>
            </div>
          </form>
        </section>
      )}

      {error && (
        <div className="frame">
          <div className="frame__state">
            <p className="form__error" role="alert">
              {error}
            </p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      )}

      {loading && !error && (
        <div className="frame">
          <div className="frame__state">
            <span className="skeleton" style={{ width: "55%" }} />
          </div>
        </div>
      )}

      {!loading && !error && decisions.length === 0 && (
        <div className="frame">
          <div className="frame__state">
            <p className="frame__state-title">No decisions in this view</p>
            <p>
              Propose a decision from a Gemini System 2 recommendation or create a draft manually.
            </p>
          </div>
        </div>
      )}

      {!loading && !error && decisions.length > 0 && (
        <>
          {shouldGroup ? (
            <>
              <section className="ocp-stack" aria-label="Awaiting review decisions">
                <div className="cmd-group-heading">
                  <span className="ocp-micro-label" style={{ marginBottom: 0 }}>
                    Awaiting review ({awaitingReview.length})
                  </span>
                </div>
                {awaitingReview.map((d) => (
                  <DecisionCard
                    key={d.id}
                    decision={d}
                    canManage={canManage}
                    liveExecutionAllowed={liveExecutionAllowed}
                    businessName={businessNameMap.get(d.businessId) ?? d.businessId}
                    executions={executionsMap[d.id] ?? []}
                    executionsLoaded={Boolean(loadedExecs[d.id])}
                    executionsLoading={Boolean(loadingExecs[d.id])}
                    onLoadExecutions={loadExecutions}
                    onDecisionUpdated={handleDecisionUpdated}
                    onNotify={onNotify}
                  />
                ))}
              </section>
              <section className="ocp-stack" aria-label="Other lifecycle decisions">
                <div className="cmd-group-heading">
                  <span className="ocp-micro-label" style={{ marginBottom: 0 }}>
                    Other lifecycle states ({otherDecisions.length})
                  </span>
                </div>
                {otherDecisions.map((d) => (
                  <DecisionCard
                    key={d.id}
                    decision={d}
                    canManage={canManage}
                    liveExecutionAllowed={liveExecutionAllowed}
                    businessName={businessNameMap.get(d.businessId) ?? d.businessId}
                    executions={executionsMap[d.id] ?? []}
                    executionsLoaded={Boolean(loadedExecs[d.id])}
                    executionsLoading={Boolean(loadingExecs[d.id])}
                    onLoadExecutions={loadExecutions}
                    onDecisionUpdated={handleDecisionUpdated}
                    onNotify={onNotify}
                  />
                ))}
              </section>
            </>
          ) : (
            <div className="cmd-inv-list">
              {decisions.map((d) => (
                <DecisionCard
                  key={d.id}
                  decision={d}
                  canManage={canManage}
                  liveExecutionAllowed={liveExecutionAllowed}
                  businessName={businessNameMap.get(d.businessId) ?? d.businessId}
                  executions={executionsMap[d.id] ?? []}
                  executionsLoaded={Boolean(loadedExecs[d.id])}
                  executionsLoading={Boolean(loadingExecs[d.id])}
                  onLoadExecutions={loadExecutions}
                  onDecisionUpdated={handleDecisionUpdated}
                  onNotify={onNotify}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
