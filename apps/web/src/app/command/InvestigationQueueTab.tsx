import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  createDecision,
  getInvestigations,
  getResearchRecords,
  getSignal,
  getSystem2Runs,
  runInvestigationResearch,
  runInvestigationSystem2,
  updateInvestigationStatus,
  type OcpInvestigationRecord,
  type OcpInvestigationStatus,
  type OcpResearchRecord,
  type OcpResearchTopic,
  type OcpSignalRecord,
  type OcpSystem2Recommendation,
  type OcpSystem2Result,
} from "../../lib/api";
import { fmtDateTime, fmtShortDate } from "../ocp/formatters";
import {
  ACTION_TYPE_LABELS,
  AGGREGATION_LABELS,
  INVESTIGATION_STATUS_LABELS,
  SYSTEM1_CLASS_LABELS,
  SYSTEM2_OUTCOME_LABELS,
  extractDomain,
  fmtDelta,
  fmtMetricValue,
  fmtUsdFromMicro,
  stripDeterministicPrefix,
} from "./commandLabels";

const ALL_STATUSES: readonly OcpInvestigationStatus[] = [
  "queued",
  "ready_for_system2",
  "in_review",
  "completed",
  "dismissed",
];

function safeExternalUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function ResearchForm({
  investigationId,
  defaultQuery,
  busy,
  onSubmit,
}: {
  investigationId: string;
  defaultQuery: string;
  busy: boolean;
  onSubmit: (investigationId: string, query: string, topic: OcpResearchTopic) => Promise<void>;
}) {
  const [query, setQuery] = useState(defaultQuery);
  const [topic, setTopic] = useState<OcpResearchTopic>("general");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < 2 || busy) return;
    void onSubmit(investigationId, trimmed, topic);
  }

  return (
    <form className="cmd-inline-form" onSubmit={handleSubmit}>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search query for external research (Tavily)…"
        aria-label="External research query"
        minLength={2}
        maxLength={320}
        required
      />
      <select
        value={topic}
        onChange={(e) => setTopic(e.target.value as OcpResearchTopic)}
        aria-label="Research topic"
      >
        <option value="general">General</option>
        <option value="news">News</option>
        <option value="finance">Finance</option>
      </select>
      <button type="submit" className="btn btn--ghost btn--sm" disabled={busy || query.trim().length < 2}>
        {busy ? "Searching…" : "Run research"}
      </button>
    </form>
  );
}

export function InvestigationQueueTab({
  canManage,
  businessNameMap,
  refreshKey,
  onOpenSignal,
  onNotify,
  onDecisionCreated,
}: {
  canManage: boolean;
  businessNameMap: Map<string, string>;
  refreshKey: number;
  onOpenSignal: (signal: OcpSignalRecord) => void;
  onNotify: (message: string, tone?: "ok" | "error") => void;
  onDecisionCreated?: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState<OcpInvestigationStatus | "">("");
  const [investigations, setInvestigations] = useState<OcpInvestigationRecord[]>([]);
  const [researchRecords, setResearchRecords] = useState<OcpResearchRecord[]>([]);
  const [system2Runs, setSystem2Runs] = useState<OcpSystem2Result[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [researchBusyId, setResearchBusyId] = useState<string | null>(null);
  const [reasonBusyId, setReasonBusyId] = useState<string | null>(null);
  const [proposingRecId, setProposingRecId] = useState<string | null>(null);
  const [researchFormOpenId, setResearchFormOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [invRes, resRes, s2Res] = await Promise.all([
      getInvestigations({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 100,
      }),
      getResearchRecords({ limit: 150 }),
      getSystem2Runs({ limit: 150 }),
    ]);
    if (!invRes.ok) {
      setError(invRes.error);
    } else {
      setInvestigations(invRes.data.investigations);
    }
    if (resRes.ok) {
      setResearchRecords(resRes.data.records);
    }
    if (s2Res.ok) {
      setSystem2Runs(s2Res.data.runs);
    }
    setLoading(false);
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const researchByInv = useMemo(() => {
    const map = new Map<string, OcpResearchRecord[]>();
    for (const rec of researchRecords) {
      if (!rec.investigationId) continue;
      const list = map.get(rec.investigationId) ?? [];
      list.push(rec);
      map.set(rec.investigationId, list);
    }
    return map;
  }, [researchRecords]);

  const s2ByInv = useMemo(() => {
    const map = new Map<string, OcpSystem2Result[]>();
    for (const run of system2Runs) {
      const list = map.get(run.investigationId) ?? [];
      list.push(run);
      map.set(run.investigationId, list);
    }
    return map;
  }, [system2Runs]);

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

  async function handleRunResearch(
    investigationId: string,
    query: string,
    topic: OcpResearchTopic,
  ) {
    if (!canManage) return;
    setResearchBusyId(investigationId);
    const res = await runInvestigationResearch(investigationId, { query, topic });
    setResearchBusyId(null);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    if (res.data.skipped) {
      onNotify(`Research skipped: ${res.data.reason ?? "policy gate"}`, "ok");
      return;
    }
    if (!res.data.ok) {
      onNotify(res.data.error ?? `Research failed: ${res.data.reason ?? "unknown"}`, "error");
      return;
    }
    if (res.data.record) {
      setResearchRecords((prev) => [res.data.record!, ...prev]);
    }
    setResearchFormOpenId(null);
    onNotify(
      res.data.record?.cacheHit
        ? "External research loaded from cache (untrusted sources)."
        : `External research attached (${res.data.record?.sources.length ?? 0} untrusted sources).`,
      "ok",
    );
  }

  async function handleRunSystem2(inv: OcpInvestigationRecord, force = false) {
    if (!canManage) return;
    setReasonBusyId(inv.id);
    const res = await runInvestigationSystem2(inv.id, { force });
    setReasonBusyId(null);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setSystem2Runs((prev) => {
      const exists = prev.some((r) => r.id === res.data.result.id);
      if (exists) return prev;
      return [res.data.result, ...prev];
    });
    const sourceLabel = res.data.source.replace(/_/g, " ");
    if (res.data.error) {
      onNotify(`System 2 (${sourceLabel}): ${res.data.error}`, "error");
    } else {
      onNotify(
        `System 2 run finished (${sourceLabel}): ${SYSTEM2_OUTCOME_LABELS[res.data.result.outcomeKind]}.`,
        "ok",
      );
    }
    void load();
  }

  async function handleProposeDecision(
    inv: OcpInvestigationRecord,
    run: OcpSystem2Result,
    rec: OcpSystem2Recommendation,
  ) {
    if (!canManage) return;
    const businessId = inv.affectedBusinessIds[0];
    if (!businessId) {
      onNotify("Investigation has no affected business ID to bind a decision.", "error");
      return;
    }
    setProposingRecId(rec.id);
    const res = await createDecision({
      businessId,
      environmentId: null,
      investigationId: inv.id,
      system2RunId: run.id,
      title: rec.title,
      summary: rec.description,
      actionType: rec.actionType,
      targetId: rec.proposedChangeTargetId,
      proposedPayload: rec.proposedPayload,
      executionScope: `business:${businessId}`,
      requiredPermissions: ["org:manage"],
      evidenceCitations: rec.evidenceCitations,
      hypothesis: rec.hypothesis,
      expectedBenefit: rec.expectedBenefit,
      uncertainty: rec.uncertainty,
      potentialDrawbacks: rec.potentialDrawbacks,
      baselineMetrics: {},
      successMetrics: rec.successMetrics,
      guardrailMetrics: rec.guardrailMetrics,
      rollbackPolicy: {
        strategy: rec.rollbackStrategy,
        autoRollbackEnabled: false,
        maxErrorRateIncreasePct: null,
        maxConversionDropPct: null,
        maxLcpIncreaseMs: null,
        releaseBoundary: null,
      },
      scheduledFor: null,
    });
    setProposingRecId(null);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    onNotify(`Proposed decision "${res.data.decision.title}" created in Decisions queue.`, "ok");
    onDecisionCreated?.();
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
          Structured briefs with quarantined Tavily research and Gemini System 2 reasoning. All
          recommendations require human approval before execution.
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
              external research and System 2 reasoning.
            </p>
          </div>
        </div>
      )}

      {!loading && !error && investigations.length > 0 && (
        <div className="cmd-inv-list">
          {investigations.map((inv) => {
            const attachedResearch = researchByInv.get(inv.id) ?? [];
            const attachedRuns = s2ByInv.get(inv.id) ?? [];
            const sys2Label =
              inv.recommendedSystem2Provider.toLowerCase() === "gemini"
                ? "Gemini"
                : inv.recommendedSystem2Provider;
            const defaultQuery =
              inv.externalResearchTopics[0] ??
              inv.suggestedQuestions[0] ??
              inv.title;
            const isResearchOpen = researchFormOpenId === inv.id;

            return (
              <article key={inv.id} className="frame cmd-inv-card">
                <div className="frame__head cmd-inv-head">
                  <div className="cmd-inv-title-wrap">
                    <div className="cmd-finding-btn__top">
                      <span className={`pill cmd-inv-status cmd-inv-status--${inv.status}`}>
                        {INVESTIGATION_STATUS_LABELS[inv.status]}
                      </span>
                      <span className="pill cmd-badge--sys2">
                        System 2: {sys2Label}
                      </span>
                      {inv.externalResearchUseful && (
                        <span className="pill cmd-badge--research">
                          External research recommended
                        </span>
                      )}
                      {attachedResearch.length > 0 && (
                        <span className="pill cmd-badge--untrusted">
                          {attachedResearch.length} research{" "}
                          {attachedResearch.length === 1 ? "batch" : "batches"}
                        </span>
                      )}
                      {attachedRuns.length > 0 && (
                        <span className="pill cmd-epi cmd-epi--model_interpretation is-active">
                          {attachedRuns.length} System 2{" "}
                          {attachedRuns.length === 1 ? "run" : "runs"}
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
                    {canManage && (
                      <>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() =>
                            setResearchFormOpenId((cur) => (cur === inv.id ? null : inv.id))
                          }
                        >
                          {isResearchOpen ? "Hide research form" : "Run research"}
                        </button>
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          disabled={reasonBusyId === inv.id}
                          onClick={() => void handleRunSystem2(inv, attachedRuns.length > 0)}
                        >
                          {reasonBusyId === inv.id
                            ? "Reasoning…"
                            : attachedRuns.length > 0
                              ? "Re-run System 2 (Gemini)"
                              : "Run System 2 (Gemini)"}
                        </button>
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
                      </>
                    )}
                  </div>
                </div>

                <div className="cmd-inv-body">
                  {canManage && isResearchOpen && (
                    <div className="cmd-research-bar">
                      <div className="ocp-micro-label">
                        External research query (Tavily — outputs are quarantined as untrusted_external)
                      </div>
                      <ResearchForm
                        investigationId={inv.id}
                        defaultQuery={defaultQuery.slice(0, 200)}
                        busy={researchBusyId === inv.id}
                        onSubmit={handleRunResearch}
                      />
                    </div>
                  )}

                  <p className="cmd-drawer__summary">
                    {(() => {
                      const clean = stripDeterministicPrefix(inv.summary);
                      return (
                        <>
                          {clean.isRuleBased && (
                            <span className="pill cmd-badge--rule-based" style={{ marginRight: 6 }}>
                              Rule-based review
                            </span>
                          )}
                          {clean.text}
                        </>
                      );
                    })()}
                  </p>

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

                  {/* Attached External Research (Tavily — Quarantined) */}
                  {attachedResearch.length > 0 && (
                    <div className="cmd-inv-section">
                      <div className="cmd-section-head">
                        <span className="ocp-micro-label" style={{ marginBottom: 0 }}>
                          Attached Tavily research sources
                        </span>
                        <span className="pill cmd-badge--untrusted">
                          taint: untrusted_external
                        </span>
                      </div>
                      <div className="cmd-research-list">
                        {attachedResearch.map((rec) => (
                          <div key={rec.id} className="ocp-subcard cmd-untrusted-card">
                            <div className="ocp-subcard__head">
                              <div className="cmd-finding-btn__top">
                                <span className="pill cmd-badge--untrusted">
                                  untrusted_external
                                </span>
                                <span className="pill">{rec.provider}</span>
                                <span className="pill">{rec.topic}</span>
                                {rec.cacheHit && <span className="pill">cache hit</span>}
                              </div>
                              <span className="cmd-muted num">
                                {fmtDateTime(rec.createdAt)} · {rec.latencyMs} ms ·{" "}
                                {fmtUsdFromMicro(rec.estimatedCostMicroUsd)}
                              </span>
                            </div>
                            <p className="cmd-dq-row" style={{ marginTop: 6 }}>
                              Query: <strong>{rec.sanitizedQuery}</strong>
                            </p>
                            {rec.sources.length === 0 ? (
                              <p className="field__hint" style={{ marginTop: 4 }}>
                                No external sources returned.
                              </p>
                            ) : (
                              <div className="cmd-source-list">
                                {rec.sources.map((src) => {
                                  const safeHref = safeExternalUrl(src.url);
                                  const domain = src.domain || extractDomain(src.url);
                                  return (
                                    <div key={src.id} className="cmd-source-item">
                                      <div className="cmd-source-item__top">
                                        {safeHref ? (
                                          <a
                                            href={safeHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="cmd-source-link"
                                          >
                                            {src.title}
                                          </a>
                                        ) : (
                                          <strong>{src.title}</strong>
                                        )}
                                        <span className="pill cmd-mono">{domain}</span>
                                        <span className="pill num">
                                          Quality {Math.round(src.sourceQualityScore * 100)}%
                                        </span>
                                      </div>
                                      {src.snippet && (
                                        <p className="cmd-source-snippet">{src.snippet}</p>
                                      )}
                                      {src.injectionFlags.length > 0 && (
                                        <div className="ocp-tag-wrap" style={{ marginTop: 4 }}>
                                          {src.injectionFlags.map((flag, i) => (
                                            <span key={i} className="pill cmd-badge--injection">
                                              Injection flag: {flag}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Attached Gemini System 2 Runs */}
                  {attachedRuns.length > 0 && (
                    <div className="cmd-inv-section">
                      <div className="cmd-section-head">
                        <span className="ocp-micro-label" style={{ marginBottom: 0 }}>
                          Gemini System 2 reasoning
                        </span>
                        <span className="pill cmd-epi cmd-epi--model_interpretation is-active">
                          epistemicKind: model_interpretation
                        </span>
                      </div>
                      <div className="cmd-s2-list">
                        {attachedRuns.map((run) => {
                          const runSummaryClean = stripDeterministicPrefix(run.summary);
                          const isRuleBasedRun =
                            run.provider === "deterministic_fallback" || runSummaryClean.isRuleBased;
                          return (
                          <div key={run.id} className="ocp-subcard cmd-s2-run-card">
                            <div className="ocp-subcard__head">
                              <div className="cmd-finding-btn__top">
                                <span className="pill cmd-epi cmd-epi--model_interpretation is-active">
                                  model_interpretation
                                </span>
                                <span className="pill cmd-badge--sys2">
                                  {SYSTEM2_OUTCOME_LABELS[run.outcomeKind]}
                                </span>
                                {isRuleBasedRun ? (
                                  <span className="pill cmd-badge--rule-based">
                                    Rule-based review
                                  </span>
                                ) : (
                                  <span className="pill cmd-mono">
                                    {run.provider} / {run.model}
                                  </span>
                                )}
                                {run.cached && <span className="pill">cached</span>}
                                {run.researchUsed && (
                                  <span className="pill cmd-badge--untrusted">
                                    used external research
                                  </span>
                                )}
                              </div>
                              <span className="cmd-muted num">
                                {fmtDateTime(run.createdAt)} ·{" "}
                                {(run.tokensIn + run.tokensOut).toLocaleString()} tok ·{" "}
                                {fmtUsdFromMicro(run.estimatedCostMicroUsd)}
                              </span>
                            </div>

                            <p className="cmd-drawer__summary" style={{ marginTop: 8 }}>
                              {runSummaryClean.text}
                            </p>

                            <div className="cmd-inv-grid" style={{ marginTop: 10 }}>
                              {run.hypotheses.length > 0 && (
                                <div>
                                  <div className="ocp-micro-label">Hypotheses</div>
                                  <ul className="ocp-bullet-list">
                                    {run.hypotheses.map((h, idx) => (
                                      <li key={idx}>{h}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {run.uncertaintyNotes.length > 0 && (
                                <div>
                                  <div className="ocp-micro-label">Uncertainty notes</div>
                                  <ul className="ocp-bullet-list">
                                    {run.uncertaintyNotes.map((u, idx) => (
                                      <li key={idx}>{u}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>

                            {run.recommendations.length > 0 && (
                              <div style={{ marginTop: 12 }}>
                                <div className="ocp-micro-label">
                                  Recommendations (all require human approval)
                                </div>
                                <div className="cmd-rec-list">
                                  {run.recommendations.map((rec) => (
                                    <div key={rec.id} className="cmd-rec-card">
                                      <div className="ocp-subcard__head">
                                        <div className="cmd-finding-btn__top">
                                          <span className="pill cmd-badge--approval">
                                            Requires human approval
                                          </span>
                                          <span className="pill">
                                            {ACTION_TYPE_LABELS[rec.actionType]}
                                          </span>
                                        </div>
                                        {canManage && inv.affectedBusinessIds[0] && (
                                          <button
                                            type="button"
                                            className="btn btn--ghost btn--sm"
                                            disabled={proposingRecId === rec.id}
                                            onClick={() =>
                                              void handleProposeDecision(inv, run, rec)
                                            }
                                          >
                                            {proposingRecId === rec.id
                                              ? "Creating…"
                                              : "Propose decision"}
                                          </button>
                                        )}
                                      </div>
                                      <strong className="cmd-rec-title">{rec.title}</strong>
                                      <p className="cmd-card-desc">{rec.description}</p>
                                      <dl className="cmd-kv-grid" style={{ marginTop: 8 }}>
                                        <div>
                                          <dt>Hypothesis</dt>
                                          <dd>{rec.hypothesis}</dd>
                                        </div>
                                        <div>
                                          <dt>Expected benefit</dt>
                                          <dd>{rec.expectedBenefit}</dd>
                                        </div>
                                        <div>
                                          <dt>Uncertainty</dt>
                                          <dd>{rec.uncertainty}</dd>
                                        </div>
                                        <div>
                                          <dt>Rollback strategy</dt>
                                          <dd>{rec.rollbackStrategy}</dd>
                                        </div>
                                      </dl>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                          );
                        })}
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
