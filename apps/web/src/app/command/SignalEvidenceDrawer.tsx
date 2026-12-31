import { useEffect, useMemo, useState } from "react";
import {
  performSignalAction,
  type OcpEvidenceKind,
  type OcpSignalActionKind,
  type OcpSignalRecord,
} from "../../lib/api";
import { fmtDateTime, fmtShortDate } from "../ocp/formatters";
import { DataQualityStatusPill } from "../ocp/DataQualityBadge";
import { SlideOver } from "../ui";
import {
  AGGREGATION_LABELS,
  CATEGORY_LABELS,
  DIRECTION_LABELS,
  EPISTEMIC_LABELS,
  LIFECYCLE_LABELS,
  SEVERITY_LABELS,
  SYSTEM1_CLASS_LABELS,
  fmtDelta,
  fmtMetricValue,
  parseSystem1Summary,
  stripDeterministicPrefix,
} from "./commandLabels";

const ALL_EPISTEMIC_KINDS: readonly OcpEvidenceKind[] = [
  "verified_observation",
  "statistical_relationship",
  "hypothesis",
  "model_interpretation",
];

export function SignalEvidenceDrawer({
  signal,
  open,
  canManage,
  businessNameMap,
  onClose,
  onSignalUpdated,
  onNotify,
}: {
  signal: OcpSignalRecord | null;
  open: boolean;
  canManage: boolean;
  businessNameMap: Map<string, string>;
  onClose: () => void;
  onSignalUpdated: (updated: OcpSignalRecord) => void;
  onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [busyAction, setBusyAction] = useState<OcpSignalActionKind | null>(null);
  const [dismissOpen, setDismissOpen] = useState(false);
  const [dismissReason, setDismissReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setDismissOpen(false);
    setDismissReason("");
    setActionError(null);
    setBusyAction(null);
  }, [signal?.id, open]);

  const system1 = useMemo(
    () => (signal ? parseSystem1Summary(signal.system1Summary) : null),
    [signal],
  );

  const signalSummaryClean = useMemo(
    () => stripDeterministicPrefix(signal?.summary),
    [signal?.summary],
  );

  const s1SummaryClean = useMemo(
    () => stripDeterministicPrefix(system1?.briefSummary),
    [system1?.briefSummary],
  );

  const presentKinds = useMemo(() => {
    const set = new Set<OcpEvidenceKind>();
    if (signal) {
      for (const ev of signal.evidence) set.add(ev.kind);
    }
    if (system1) set.add("model_interpretation");
    return set;
  }, [signal, system1]);

  async function runAction(action: OcpSignalActionKind) {
    if (!signal || !canManage) return;
    setActionError(null);
    if (action === "dismiss" && dismissReason.trim().length < 3) {
      setActionError("Please enter a reason (at least 3 characters) to dismiss this signal.");
      return;
    }

    const payload =
      action === "snooze"
        ? {
            action,
            snoozeUntil: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
            reason: "Snoozed for 24 hours from Command Centre",
          }
        : action === "dismiss"
          ? { action, reason: dismissReason.trim() }
          : { action };

    setBusyAction(action);
    const res = await performSignalAction(signal.id, payload);
    setBusyAction(null);
    if (!res.ok) {
      setActionError(res.error);
      onNotify(res.error, "error");
      return;
    }
    setDismissOpen(false);
    setDismissReason("");
    onSignalUpdated(res.data.signal);
    onNotify(`Signal ${LIFECYCLE_LABELS[res.data.signal.status].toLowerCase()}.`, "ok");
  }

  const businessLabel = signal?.businessId
    ? businessNameMap.get(signal.businessId) ?? signal.businessId
    : signal?.scopeKind === "portfolio"
      ? "Portfolio-wide"
      : signal?.scopeTargetId ?? "—";

  return (
    <SlideOver
      open={open && signal !== null}
      title={signal ? signal.title : "Signal evidence"}
      onClose={onClose}
    >
      {signal && (
        <div className="cmd-drawer">
          {/* Header status & identity */}
          <div className="cmd-drawer__meta">
            <span className={`pill cmd-sev cmd-sev--${signal.severity}`}>
              {SEVERITY_LABELS[signal.severity]}
            </span>
            <span className={`pill cmd-status cmd-status--${signal.status}`}>
              {LIFECYCLE_LABELS[signal.status]}
            </span>
            <span className="pill">{CATEGORY_LABELS[signal.category]}</span>
            <span className="pill">{DIRECTION_LABELS[signal.direction]}</span>
            <span className="cmd-muted">Priority {Math.round(signal.priorityScore)}/100</span>
            <span className="cmd-muted">
              Confidence {Math.round(signal.confidence * 100)}%
            </span>
          </div>

          <p className="cmd-drawer__summary">
            {signalSummaryClean.isRuleBased && (
              <span className="pill cmd-badge--rule-based" style={{ marginRight: 6 }}>
                Rule-based review
              </span>
            )}
            {signalSummaryClean.text}
          </p>

          <dl className="cmd-kv-grid">
            <div>
              <dt>Business / Scope</dt>
              <dd>{businessLabel}</dd>
            </div>
            <div>
              <dt>Observation window</dt>
              <dd>
                {fmtShortDate(signal.observationWindow.from)} –{" "}
                {fmtShortDate(signal.observationWindow.to)} ({signal.observationWindow.windowDays}d)
              </dd>
            </div>
            <div>
              <dt>Occurrences</dt>
              <dd className="num">
                {signal.occurrenceCount} seen · {signal.materialChangeCount} material changes
              </dd>
            </div>
            <div>
              <dt>Last seen</dt>
              <dd>{fmtDateTime(signal.lastSeenAt)}</dd>
            </div>
          </dl>

          {signal.dismissalReason && (
            <div className="ocp-honesty-callout cmd-flush-callout">
              <strong>Dismissal reason:</strong> {signal.dismissalReason}
            </div>
          )}

          {signal.snoozedUntil && signal.status === "snoozed" && (
            <div className="cmd-note-box">
              Snoozed until <strong>{fmtDateTime(signal.snoozedUntil)}</strong>
            </div>
          )}

          {/* Epistemic distinction pills */}
          <section className="cmd-drawer__section" aria-label="Epistemic distinctions">
            <div className="ocp-micro-label">Epistemic distinctions present</div>
            <div className="cmd-epistemic-row">
              {ALL_EPISTEMIC_KINDS.map((kind) => {
                const active = presentKinds.has(kind);
                return (
                  <span
                    key={kind}
                    className={`pill cmd-epi cmd-epi--${kind}${active ? " is-active" : " is-inactive"}`}
                  >
                    {EPISTEMIC_LABELS[kind]}
                  </span>
                );
              })}
            </div>
            <p className="field__hint" style={{ margin: "6px 0 0" }}>
              Observations are deterministic facts; statistical relationships and hypotheses are
              directional signals; model interpretations come from System 1 triage (Jev or fallback).
            </p>
          </section>

          {/* Exact metrics table */}
          <section className="cmd-drawer__section" aria-label="Supporting metrics">
            <div className="ocp-micro-label">
              Exact evidence metrics ({signal.evidence.length})
            </div>
            {signal.evidence.length === 0 ? (
              <p className="cmd-muted">No structured evidence rows attached to this signal.</p>
            ) : (
              <div className="cmd-table-scroll">
                <table className="ocp-table cmd-ev-table">
                  <thead>
                    <tr>
                      <th>Metric</th>
                      <th className="num">Value</th>
                      <th className="num">Baseline</th>
                      <th className="num">Delta</th>
                      <th className="num">Num / Den</th>
                      <th className="num">n</th>
                      <th>Aggregation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {signal.evidence.map((ev) => (
                      <tr key={ev.id}>
                        <td>
                          <div className="cmd-ev-label">{ev.label}</div>
                          <div className="ocp-row-sub">
                            <span className={`pill cmd-epi cmd-epi--${ev.kind} is-active`}>
                              {EPISTEMIC_LABELS[ev.kind]}
                            </span>
                            <span className="pill">{ev.authority}</span>
                          </div>
                          {ev.notes && <div className="field__hint">{ev.notes}</div>}
                        </td>
                        <td className="num" data-label="Value">
                          {fmtMetricValue(ev.value, ev.unit)}
                        </td>
                        <td className="num" data-label="Baseline">
                          {fmtMetricValue(ev.baselineValue, ev.unit)}
                        </td>
                        <td className="num" data-label="Delta">
                          {fmtDelta(ev.delta, ev.deltaPct, ev.unit)}
                        </td>
                        <td className="num" data-label="Num / Den">
                          {ev.numerator !== null || ev.denominator !== null
                            ? `${ev.numerator ?? "—"} / ${ev.denominator ?? "—"}`
                            : "—"}
                        </td>
                        <td className="num" data-label="n">
                          {ev.sampleSize.toLocaleString()}
                        </td>
                        <td data-label="Aggregation">
                          <span
                            className={`pill cmd-agg cmd-agg--${ev.aggregationKind}`}
                            title={
                              ev.aggregationKind === "weighted_daily_mean"
                                ? "Weighted daily mean — NOT a true cross-session percentile."
                                : ev.aggregationKind === "exact_count"
                                  ? "Exact recorded count within window."
                                  : ev.aggregationKind === "rate"
                                    ? "Ratio derived from numerator / denominator."
                                    : ev.aggregationKind
                            }
                          >
                            {AGGREGATION_LABELS[ev.aggregationKind]}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Data quality & Blueprint coverage */}
          <section className="cmd-drawer__section" aria-label="Data quality and coverage">
            <div className="ocp-micro-label">Data quality &amp; Blueprint coverage limitations</div>
            <div className="cmd-dq-card">
              <div className="cmd-drawer__meta">
                <DataQualityStatusPill status={signal.dataQuality.status} />
                <span className="ocp-dq-meta">
                  n={signal.dataQuality.sampleSize.toLocaleString()} ·{" "}
                  {signal.dataQuality.windowDays}d window
                </span>
                {signal.dataQuality.lateEventsCount > 0 && (
                  <span className="ocp-dq-late">
                    {signal.dataQuality.lateEventsCount} late events
                  </span>
                )}
              </div>

              <div className="cmd-dq-row">
                <span>Duplicate event count:</span>{" "}
                {signal.dataQuality.duplicateEventsCount === null ? (
                  <span className="cmd-honest-null">
                    Unavailable (duplicate drop counts are not currently recorded at ingest)
                  </span>
                ) : (
                  <strong className="num">
                    {signal.dataQuality.duplicateEventsCount.toLocaleString()} dropped
                  </strong>
                )}
              </div>

              {signal.dataQuality.cwvAggregationKind && (
                <div className="cmd-dq-row">
                  <span>CWV aggregation:</span>{" "}
                  <span className={`pill cmd-agg cmd-agg--${signal.dataQuality.cwvAggregationKind}`}>
                    {AGGREGATION_LABELS[signal.dataQuality.cwvAggregationKind]}
                  </span>
                </div>
              )}

              {signal.dataQuality.blueprintCoverage && (
                <div className="cmd-dq-row">
                  <span>Blueprint coverage:</span>{" "}
                  <strong>{signal.dataQuality.blueprintCoverage.coverageLevel}</strong> (
                  {signal.dataQuality.blueprintCoverage.pageCount} pages,{" "}
                  {signal.dataQuality.blueprintCoverage.sectionCount} sections,{" "}
                  {signal.dataQuality.blueprintCoverage.interactionCount} interactions,{" "}
                  {signal.dataQuality.blueprintCoverage.funnelCount} funnels)
                </div>
              )}

              {signal.dataQuality.missingCapabilities.length > 0 && (
                <div className="cmd-dq-row ocp-dq-missing">
                  Missing capabilities: {signal.dataQuality.missingCapabilities.join(", ")}
                </div>
              )}

              {signal.dataQuality.metricPrecisionNotes &&
                signal.dataQuality.metricPrecisionNotes.length > 0 && (
                  <ul className="ocp-bullet-list">
                    {signal.dataQuality.metricPrecisionNotes.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>
                )}

              {signal.dataQuality.note && <p className="field__hint">{signal.dataQuality.note}</p>}
            </div>
          </section>

          {/* System 1 triage card */}
          <section className="cmd-drawer__section" aria-label="System 1 triage">
            <div className="ocp-micro-label">System 1 triage (Model Interpretation)</div>
            {!system1 ? (
              <div className="cmd-note-box">
                No System 1 assessment recorded for this signal (deterministic skip, cached rule,
                or budget-deferred).
              </div>
            ) : (
              <div className="cmd-s1-card">
                <div className="cmd-drawer__meta">
                  <span className="pill cmd-epi cmd-epi--model_interpretation is-active">
                    {system1.classification
                      ? SYSTEM1_CLASS_LABELS[system1.classification] ?? system1.classification
                      : "Assessed"}
                  </span>
                  {system1.provider && (
                    <span className="pill">
                      {system1.provider === "deterministic_fallback"
                        ? "Rule-based review"
                        : `${system1.provider}${system1.model ? ` · ${system1.model}` : ""}`}
                    </span>
                  )}
                  {s1SummaryClean.isRuleBased && system1.provider !== "deterministic_fallback" && (
                    <span className="pill cmd-badge--rule-based">Rule-based review</span>
                  )}
                  {system1.cached && <span className="pill">Cached</span>}
                  {system1.escalateToSystem2 && (
                    <span className="pill cmd-sev cmd-sev--high">Escalate to System 2</span>
                  )}
                </div>

                {s1SummaryClean.text && <p className="cmd-s1-summary">{s1SummaryClean.text}</p>}

                <dl className="cmd-kv-grid">
                  {system1.commercialRelevanceScore !== undefined && (
                    <div>
                      <dt>Commercial relevance</dt>
                      <dd className="num">{Math.round(system1.commercialRelevanceScore)}/100</dd>
                    </div>
                  )}
                  {system1.recommendedPriorityAdjustment !== undefined && (
                    <div>
                      <dt>Priority adjustment</dt>
                      <dd className="num">
                        {system1.recommendedPriorityAdjustment > 0 ? "+" : ""}
                        {system1.recommendedPriorityAdjustment}
                      </dd>
                    </div>
                  )}
                </dl>

                {system1.commercialRelevanceRationale && (
                  <p className="field__hint">{system1.commercialRelevanceRationale}</p>
                )}

                {system1.escalationReason && (
                  <div className="cmd-dq-row">
                    <strong>Escalation reason:</strong> {system1.escalationReason}
                  </div>
                )}

                {system1.missingInformation && system1.missingInformation.length > 0 && (
                  <div>
                    <div className="ocp-micro-label" style={{ marginTop: 8 }}>
                      Missing information
                    </div>
                    <ul className="ocp-bullet-list">
                      {system1.missingInformation.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {system1.suggestedQuestions && system1.suggestedQuestions.length > 0 && (
                  <div>
                    <div className="ocp-micro-label" style={{ marginTop: 8 }}>
                      Suggested investigation questions
                    </div>
                    <ul className="ocp-bullet-list">
                      {system1.suggestedQuestions.map((q, idx) => (
                        <li key={idx}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {system1.externalResearchUseful && (
                  <div className="cmd-dq-row">
                    <span className="pill cmd-badge--research">
                      External research useful
                    </span>{" "}
                    {system1.externalResearchReason && (
                      <span className="field__hint">{system1.externalResearchReason}</span>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Inline lifecycle actions */}
          {canManage ? (
            <section className="cmd-drawer__section" aria-label="Lifecycle actions">
              <div className="ocp-micro-label">Lifecycle actions</div>
              {actionError && (
                <p className="form__error" role="alert" style={{ marginBottom: 8 }}>
                  {actionError}
                </p>
              )}
              <div className="cmd-action-row">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busyAction !== null || signal.status === "acknowledged"}
                  onClick={() => void runAction("acknowledge")}
                >
                  {busyAction === "acknowledge" ? "Saving…" : "Acknowledge"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busyAction !== null || signal.status === "snoozed"}
                  onClick={() => void runAction("snooze")}
                >
                  {busyAction === "snooze" ? "Saving…" : "Snooze 24h"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busyAction !== null || signal.status === "resolved"}
                  onClick={() => void runAction("resolve")}
                >
                  {busyAction === "resolve" ? "Saving…" : "Resolve"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busyAction !== null || signal.status === "reopened"}
                  onClick={() => void runAction("reopen")}
                >
                  {busyAction === "reopen" ? "Saving…" : "Reopen"}
                </button>
                <button
                  type="button"
                  className="btn btn--danger btn--sm"
                  disabled={busyAction !== null}
                  onClick={() => setDismissOpen((v) => !v)}
                >
                  Dismiss
                </button>
              </div>

              {dismissOpen && (
                <div className="cmd-dismiss-box">
                  <label className="ocp-field">
                    <span>Dismissal reason (required, min 3 characters)</span>
                    <textarea
                      rows={2}
                      value={dismissReason}
                      placeholder="Explain why this signal should be dismissed…"
                      onChange={(e) => setDismissReason(e.target.value)}
                    />
                  </label>
                  <div className="ocp-form-actions">
                    <button
                      type="button"
                      className="btn btn--danger btn--sm"
                      disabled={busyAction !== null || dismissReason.trim().length < 3}
                      onClick={() => void runAction("dismiss")}
                    >
                      {busyAction === "dismiss" ? "Dismissing…" : "Confirm dismiss"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        setDismissOpen(false);
                        setActionError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <p className="field__hint">
              Read-only access. Ask an organisation owner or admin to change signal lifecycle state.
            </p>
          )}
        </div>
      )}
    </SlideOver>
  );
}
