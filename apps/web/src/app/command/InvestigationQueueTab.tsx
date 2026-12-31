import { useCallback, useEffect, useState } from "react";
import {
  getInvestigations,
  getSignal,
  updateInvestigationStatus,
  type OcpInvestigationRecord,
  type OcpInvestigationStatus,
  type OcpSignalRecord,
} from "../../lib/api";
import { fmtShortDate } from "../ocp/formatters";
import {
  AGGREGATION_LABELS,
  INVESTIGATION_STATUS_LABELS,
  SYSTEM1_CLASS_LABELS,
  fmtDelta,
  fmtMetricValue,
} from "./commandLabels";

const ALL_STATUSES: readonly OcpInvestigationStatus[] = [
  "queued",
  "ready_for_system2",
  "in_review",
  "completed",
  "dismissed",
];

export function InvestigationQueueTab({
  canManage,
  businessNameMap,
  refreshKey,
  onOpenSignal,
  onNotify,
}: {
  canManage: boolean;
  businessNameMap: Map<string, string>;
  refreshKey: number;
  onOpenSignal: (signal: OcpSignalRecord) => void;
  onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [statusFilter, setStatusFilter] = useState<OcpInvestigationStatus | "">("");
  const [investigations, setInvestigations] = useState<OcpInvestigationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getInvestigations({
      ...(statusFilter ? { status: statusFilter } : {}),
      limit: 100,
    });
    if (!res.ok) {
      setError(res.error);
    } else {
      setInvestigations(res.data.investigations);
    }
    setLoading(false);
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function handleStatusChange(inv: OcpInvestigationRecord, next: OcpInvestigationStatus) {
    if (!canManage || next === inv.status) return;
    setSavingId(inv.id);
    const res = await updateInvestigationStatus(inv.id, next);
    setSavingId(null);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setInvestigations((prev) =>
      prev.map((row) => (row.id === inv.id ? res.data.investigation : row)),
    );
    onNotify(`Investigation marked ${INVESTIGATION_STATUS_LABELS[next].toLowerCase()}.`, "ok");
  }

  async function handleViewTriggeringSignal(signalId: string) {
    const res = await getSignal(signalId);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    onOpenSignal(res.data.signal);
  }

  return (
    <div className="ocp-stack">
      <div className="frame ocp-filters" role="search" aria-label="Filter investigations">
        <select
          aria-label="Filter by investigation status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as OcpInvestigationStatus | "")}
        >
          <option value="">All statuses</option>
          {ALL_STATUSES.map((st) => (
            <option key={st} value={st}>
              {INVESTIGATION_STATUS_LABELS[st]}
            </option>
          ))}
        </select>
        <span className="cmd-muted">
          Phase 06-ready structured briefs. External research and System 2 execution are deferred
          to Phase 06.
        </span>
      </div>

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

      {!loading && !error && investigations.length === 0 && (
        <div className="frame">
          <div className="frame__state">
            <p className="frame__state-title">Investigation queue is clear</p>
            <p>
              High-priority or escalated signals automatically prepare structured briefs here for
              deeper review.
            </p>
          </div>
        </div>
      )}

      {!loading && !error && investigations.length > 0 && (
        <div className="cmd-inv-list">
          {investigations.map((inv) => {
            const sys2Label =
              inv.recommendedSystem2Provider.toLowerCase() === "gemini"
                ? "Gemini"
                : inv.recommendedSystem2Provider;
            return (
              <article key={inv.id} className="frame cmd-inv-card">
                <div className="frame__head cmd-inv-head">
                  <div className="cmd-inv-title-wrap">
                    <div className="cmd-finding-btn__top">
                      <span className={`pill cmd-inv-status cmd-inv-status--${inv.status}`}>
                        {INVESTIGATION_STATUS_LABELS[inv.status]}
                      </span>
                      <span className="pill cmd-badge--sys2">
                        Recommended System 2: {sys2Label}
                      </span>
                      {inv.externalResearchUseful && (
                        <span
                          className="pill cmd-badge--research"
                          title="External research flagged as useful — not executed yet (Phase 06)."
                        >
                          External research useful (not executed yet — Phase 06)
                        </span>
                      )}
                      {inv.system1Classification && (
                        <span className="pill cmd-epi cmd-epi--model_interpretation is-active">
                          {SYSTEM1_CLASS_LABELS[inv.system1Classification] ??
                            inv.system1Classification}
                        </span>
                      )}
                    </div>
                    <h2 className="frame__title" style={{ marginTop: 6 }}>
                      {inv.title}
                    </h2>
                  </div>

                  <div className="cmd-inv-controls">
                    <span className="cmd-muted num">Priority {Math.round(inv.priorityScore)}</span>
                    {canManage ? (
                      <select
                        aria-label={`Status for ${inv.title}`}
                        className="cmd-status-select"
                        disabled={savingId === inv.id}
                        value={inv.status}
                        onChange={(e) =>
                          void handleStatusChange(inv, e.target.value as OcpInvestigationStatus)
                        }
                      >
                        {ALL_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {INVESTIGATION_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                </div>

                <div className="cmd-inv-body">
                  <p className="cmd-drawer__summary">{inv.summary}</p>

                  <dl className="cmd-kv-grid">
                    <div>
                      <dt>Observation period</dt>
                      <dd>
                        {fmtShortDate(inv.observationPeriod.from)} –{" "}
                        {fmtShortDate(inv.observationPeriod.to)} ({inv.observationPeriod.windowDays}
                        d)
                      </dd>
                    </div>
                    <div>
                      <dt>Triggering signal</dt>
                      <dd>
                        {inv.triggeringSignalId ? (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() =>
                              void handleViewTriggeringSignal(inv.triggeringSignalId!)
                            }
                          >
                            View signal evidence
                          </button>
                        ) : (
                          <span className="cmd-muted">Grouped / portfolio trigger</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Affected businesses ({inv.affectedBusinessIds.length})</dt>
                      <dd className="ocp-tag-wrap">
                        {inv.affectedBusinessIds.length === 0 ? (
                          <span className="cmd-muted">—</span>
                        ) : (
                          inv.affectedBusinessIds.map((bid) => (
                            <span key={bid} className="ocp-tag">
                              {businessNameMap.get(bid) ?? bid}
                            </span>
                          ))
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Affected websites ({inv.affectedWebsiteIds.length})</dt>
                      <dd className="ocp-tag-wrap">
                        {inv.affectedWebsiteIds.length === 0 ? (
                          <span className="cmd-muted">—</span>
                        ) : (
                          inv.affectedWebsiteIds.map((wid) => (
                            <span key={wid} className="ocp-tag cmd-mono">
                              {wid}
                            </span>
                          ))
                        )}
                      </dd>
                    </div>
                  </dl>

                  {/* Supporting metrics */}
                  {inv.supportingMetrics.length > 0 && (
                    <div className="cmd-inv-section">
                      <div className="ocp-micro-label">Supporting metrics</div>
                      <div className="cmd-table-scroll">
                        <table className="ocp-table cmd-ev-table">
                          <thead>
                            <tr>
                              <th>Metric</th>
                              <th className="num">Value</th>
                              <th className="num">Baseline</th>
                              <th className="num">Delta</th>
                              <th className="num">n</th>
                              <th>Aggregation</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inv.supportingMetrics.map((m) => (
                              <tr key={m.id}>
                                <td>{m.label}</td>
                                <td className="num" data-label="Value">
                                  {fmtMetricValue(m.value, m.unit)}
                                </td>
                                <td className="num" data-label="Baseline">
                                  {fmtMetricValue(m.baselineValue, m.unit)}
                                </td>
                                <td className="num" data-label="Delta">
                                  {fmtDelta(m.delta, m.deltaPct, m.unit)}
                                </td>
                                <td className="num" data-label="n">
                                  {m.sampleSize.toLocaleString()}
                                </td>
                                <td data-label="Aggregation">
                                  <span className={`pill cmd-agg cmd-agg--${m.aggregationKind}`}>
                                    {AGGREGATION_LABELS[m.aggregationKind]}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Blueprint routes, change targets, objectives */}
                  <div className="cmd-inv-grid">
                    <div className="ocp-subcard">
                      <div className="ocp-micro-label">Relevant Blueprint content</div>
                      <div className="cmd-dq-row">
                        <span>Coverage:</span>{" "}
                        <strong>{inv.relevantBlueprintContent.coverageLevel ?? "unknown"}</strong>
                      </div>
                      {inv.relevantBlueprintContent.routes.length > 0 && (
                        <div style={{ marginTop: 6 }}>
                          <span className="field__hint">Routes:</span>
                          <div className="ocp-tag-wrap" style={{ marginTop: 4 }}>
                            {inv.relevantBlueprintContent.routes.map((r) => (
                              <span key={r} className="ocp-tag cmd-mono">
                                {r}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {inv.relevantBlueprintContent.permittedChangeTargetIds.length > 0 && (
                        <div style={{ marginTop: 8 }}>
                          <span className="field__hint">Permitted change targets:</span>
                          <div className="ocp-tag-wrap" style={{ marginTop: 4 }}>
                            {inv.relevantBlueprintContent.permittedChangeTargetIds.map((t) => (
                              <span key={t} className="ocp-tag cmd-mono">
                                {t}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {inv.relevantBlueprintContent.routes.length === 0 &&
                        inv.relevantBlueprintContent.permittedChangeTargetIds.length === 0 && (
                          <p className="field__hint" style={{ marginTop: 4 }}>
                            No specific Blueprint routes or change targets attached.
                          </p>
                        )}
                    </div>

                    <div className="ocp-subcard">
                      <div className="ocp-micro-label">Business objectives</div>
                      {inv.relevantBusinessObjectives.length === 0 ? (
                        <p className="field__hint">No business objectives recorded yet.</p>
                      ) : (
                        <ul className="ocp-bullet-list">
                          {inv.relevantBusinessObjectives.map((obj, idx) => (
                            <li key={idx}>{obj}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Limitations & suggested questions */}
                  <div className="cmd-inv-grid">
                    <div className="ocp-subcard cmd-limitations-card">
                      <div className="ocp-micro-label">Explicit data limitations</div>
                      {inv.dataLimitations.length === 0 ? (
                        <p className="field__hint">No known limitations flagged.</p>
                      ) : (
                        <ul className="ocp-bullet-list">
                          {inv.dataLimitations.map((lim, idx) => (
                            <li key={idx}>{lim}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="ocp-subcard">
                      <div className="ocp-micro-label">Suggested questions</div>
                      {inv.suggestedQuestions.length === 0 ? (
                        <p className="field__hint">No questions generated yet.</p>
                      ) : (
                        <ul className="ocp-bullet-list">
                          {inv.suggestedQuestions.map((q, idx) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
