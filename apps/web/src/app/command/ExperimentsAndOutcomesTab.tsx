import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  analyzeExperiment,
  createEvaluation,
  createExperiment,
  getDecisions,
  getEvaluations,
  getExperiments,
  type CommandCentreBusinessRow,
  type OcpDecisionRecord,
  type OcpExperimentRecord,
  type OcpExperimentStatus,
  type OcpOutcomeEvaluation,
} from "../../lib/api";
import { fmtDateTime } from "../ocp/formatters";
import {
  CAUSAL_STRENGTH_LABELS,
  EVALUATION_VERDICT_LABELS,
  EXPERIMENT_STATUS_LABELS,
  METHODOLOGY_LABELS,
  fmtPValue,
  fmtSignedPct,
} from "./commandLabels";

const ALL_EXP_STATUSES: readonly OcpExperimentStatus[] = [
  "draft",
  "running",
  "paused",
  "completed",
  "invalid_srm",
  "cancelled",
];

function parseMetricsJson(raw: string): Record<string, number | null> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v === null) out[k] = null;
      else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
      else return null;
    }
    return out;
  } catch {
    return null;
  }
}

export function ExperimentsAndOutcomesTab({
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
  onCountChange?: (runningExperimentsCount: number) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<OcpExperimentStatus | "">("");
  const [experiments, setExperiments] = useState<OcpExperimentRecord[]>([]);
  const [evaluations, setEvaluations] = useState<OcpOutcomeEvaluation[]>([]);
  const [decisions, setDecisions] = useState<OcpDecisionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);

  // Create experiment form
  const [expFormOpen, setExpFormOpen] = useState(false);
  const [expBusinessId, setExpBusinessId] = useState(businesses[0]?.id ?? "");
  const [expName, setExpName] = useState("");
  const [expHypothesis, setExpHypothesis] = useState("");
  const [expPrimaryMetric, setExpPrimaryMetric] = useState("conversion_rate");
  const [expGuardrails, setExpGuardrails] = useState("error_rate, lcp_ms");
  const [expCreating, setExpCreating] = useState(false);

  // Record evaluation form
  const [evalFormOpen, setEvalFormOpen] = useState(false);
  const [evalDecisionId, setEvalDecisionId] = useState("");
  const [evalWindowDays, setEvalWindowDays] = useState<7 | 14 | 30>(14);
  const [evalExperimentId, setEvalExperimentId] = useState("");
  const [evalBeforeJson, setEvalBeforeJson] = useState('{"conversion_rate": 3.2}');
  const [evalAfterJson, setEvalAfterJson] = useState('{"conversion_rate": 3.7}');
  const [evalSeasonalityNote, setEvalSeasonalityNote] = useState("");
  const [evalTrafficMixChanged, setEvalTrafficMixChanged] = useState(false);
  const [evalDelayedPending, setEvalDelayedPending] = useState(false);
  const [evalCreating, setEvalCreating] = useState(false);

  useEffect(() => {
    if (!expBusinessId && businesses[0]?.id) {
      setExpBusinessId(businesses[0].id);
    }
  }, [expBusinessId, businesses]);

  useEffect(() => {
    if (!evalDecisionId && decisions[0]?.id) {
      setEvalDecisionId(decisions[0].id);
    }
  }, [evalDecisionId, decisions]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [expRes, evalRes, decRes] = await Promise.all([
      getExperiments({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 100,
      }),
      getEvaluations({ limit: 100 }),
      getDecisions({ limit: 100 }),
    ]);
    if (!expRes.ok) {
      setError(expRes.error);
    } else {
      setExperiments(expRes.data.experiments);
      if (!statusFilter) {
        onCountChange?.(expRes.data.experiments.filter((e) => e.status === "running").length);
      }
    }
    if (evalRes.ok) {
      setEvaluations(evalRes.data.evaluations);
    }
    if (decRes.ok) {
      setDecisions(decRes.data.decisions);
    }
    setLoading(false);
  }, [statusFilter, onCountChange]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function handleAnalyze(exp: OcpExperimentRecord) {
    if (!canManage) return;
    setAnalyzingId(exp.id);
    const res = await analyzeExperiment(exp.id);
    setAnalyzingId(null);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setExperiments((prev) => {
      const next = prev.map((e) => (e.id === exp.id ? res.data.experiment : e));
      if (!statusFilter) {
        onCountChange?.(next.filter((e) => e.status === "running").length);
      }
      return next;
    });
    onNotify(
      `Experiment analyzed: ${EVALUATION_VERDICT_LABELS[res.data.stats.verdict]} (SRM ${
        res.data.stats.srmPassed ? "passed" : "INVALID"
      }).`,
      res.data.stats.srmPassed ? "ok" : "error",
    );
  }

  async function handleCreateExperiment(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !expBusinessId) return;
    setExpCreating(true);
    const guardrails = expGuardrails
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await createExperiment({
      businessId: expBusinessId,
      environmentId: null,
      decisionId: null,
      name: expName.trim(),
      hypothesis: expHypothesis.trim(),
      controlVariant: "control",
      treatmentVariants: ["treatment"],
      allocation: { control: 50, treatment: 50 },
      primaryMetric: expPrimaryMetric.trim(),
      guardrailMetrics: guardrails,
      minSamplePerVariant: 100,
      minDurationDays: 7,
      evaluationWindowDays: 14,
      alpha: 0.05,
      baselineMetrics: {},
    });
    setExpCreating(false);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setExperiments((prev) => [res.data.experiment, ...prev]);
    setExpFormOpen(false);
    setExpName("");
    setExpHypothesis("");
    onNotify("Experiment created.", "ok");
  }

  async function handleCreateEvaluation(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !evalDecisionId) return;
    const dec = decisions.find((d) => d.id === evalDecisionId);
    if (!dec) {
      onNotify("Select a valid decision first.", "error");
      return;
    }
    const beforeMetrics = parseMetricsJson(evalBeforeJson);
    const afterMetrics = parseMetricsJson(evalAfterJson);
    if (!beforeMetrics || !afterMetrics) {
      onNotify("Before/After metrics must be valid JSON objects with numeric or null values.", "error");
      return;
    }
    setEvalCreating(true);
    const res = await createEvaluation({
      decisionId: dec.id,
      businessId: dec.businessId,
      experimentId: evalExperimentId || null,
      windowDays: evalWindowDays,
      beforeMetrics,
      afterMetrics,
      trafficMixChanged: evalTrafficMixChanged,
      seasonalityNote: evalSeasonalityNote.trim() || undefined,
      delayedOutcomesPending: evalDelayedPending,
    });
    setEvalCreating(false);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setEvaluations((prev) => [res.data.evaluation, ...prev]);
    setEvalFormOpen(false);
    setEvalSeasonalityNote("");
    onNotify("Outcome evaluation recorded.", "ok");
  }

  return (
    <div className="ocp-stack">
      {/* Experiments Section */}
      <section className="frame" aria-labelledby="cmd-exp-heading">
        <div className="frame__head cmd-inv-head">
          <div className="cmd-finding-btn__top">
            <h2 id="cmd-exp-heading" className="frame__title">
              Experiments &amp; sequential stats
            </h2>
            <span className="pill">{experiments.length}</span>
          </div>
          <div className="cmd-inv-controls">
            <select
              aria-label="Filter experiments by status"
              className="cmd-status-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as OcpExperimentStatus | "")}
            >
              <option value="">All statuses</option>
              {ALL_EXP_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {EXPERIMENT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
            {canManage && businesses.length > 0 && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setExpFormOpen((o) => !o)}
              >
                {expFormOpen ? "Close form" : "New experiment"}
              </button>
            )}
          </div>
        </div>

        {canManage && expFormOpen && (
          <form
            className="cmd-form-pad ocp-stack"
            style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}
            onSubmit={(e) => void handleCreateExperiment(e)}
          >
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Business</span>
                <select
                  value={expBusinessId}
                  onChange={(e) => setExpBusinessId(e.target.value)}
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
                <span>Primary metric</span>
                <input
                  type="text"
                  value={expPrimaryMetric}
                  onChange={(e) => setExpPrimaryMetric(e.target.value)}
                  required
                />
              </label>
            </div>
            <label className="ocp-field">
              <span>Experiment name</span>
              <input
                type="text"
                value={expName}
                onChange={(e) => setExpName(e.target.value)}
                required
                placeholder="e.g. Booking CTA contrast test"
              />
            </label>
            <label className="ocp-field">
              <span>Hypothesis</span>
              <input
                type="text"
                value={expHypothesis}
                onChange={(e) => setExpHypothesis(e.target.value)}
                required
              />
            </label>
            <label className="ocp-field">
              <span>Guardrail metrics (comma-separated)</span>
              <input
                type="text"
                value={expGuardrails}
                onChange={(e) => setExpGuardrails(e.target.value)}
              />
            </label>
            <div className="ocp-form-actions">
              <button type="submit" className="btn btn--primary btn--sm" disabled={expCreating}>
                {expCreating ? "Creating…" : "Create experiment"}
              </button>
            </div>
          </form>
        )}

        {error && (
          <div className="frame__state">
            <p className="form__error" role="alert">
              {error}
            </p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}

        {loading && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "55%" }} />
          </div>
        )}

        {!loading && !error && experiments.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No experiments configured</p>
            <p>
              Launch a controlled experiment to track SRM checks, mSPRT always-valid p-values, and
              guardrail safety metrics.
            </p>
          </div>
        )}

        {!loading && !error && experiments.length > 0 && (
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Experiment</th>
                <th>Status</th>
                <th>SRM</th>
                <th className="num">mSPRT p-value</th>
                <th className="num">Lift (95% CI)</th>
                <th>Guardrails &amp; Verdict</th>
                {canManage && <th className="num">Action</th>}
              </tr>
            </thead>
            <tbody>
              {experiments.map((exp) => {
                const stats = exp.latestStats;
                const bizName = businessNameMap.get(exp.businessId) ?? exp.businessId;
                return (
                  <tr key={exp.id}>
                    <td>
                      <div className="cmd-ev-label">{exp.name}</div>
                      <div className="ocp-row-sub">
                        <span className="ocp-tag">{bizName}</span>
                        <span>Metric: {exp.primaryMetric}</span>
                        {stats && (
                          <span className="num">
                            C: {stats.controlConversions}/{stats.controlExposures} · T:{" "}
                            {stats.treatmentConversions}/{stats.treatmentExposures}
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="Status">
                      <span className={`pill cmd-exp-status cmd-exp-status--${exp.status}`}>
                        {EXPERIMENT_STATUS_LABELS[exp.status]}
                      </span>
                    </td>
                    <td data-label="SRM">
                      {stats ? (
                        <span
                          className={`pill ${
                            stats.srmPassed ? "cmd-srm--pass" : "cmd-srm--invalid"
                          }`}
                          title={
                            stats.srmPValue !== null
                              ? `SRM p = ${fmtPValue(stats.srmPValue)}`
                              : undefined
                          }
                        >
                          {stats.srmPassed ? "Passed" : "SRM Invalid"}
                        </span>
                      ) : (
                        <span className="cmd-muted">Not analyzed</span>
                      )}
                    </td>
                    <td className="num" data-label="mSPRT p-value">
                      {stats ? fmtPValue(stats.alwaysValidPValue) : "—"}
                    </td>
                    <td className="num" data-label="Lift (95% CI)">
                      {stats && stats.relativeLiftPct !== null ? (
                        <div>
                          <strong>{fmtSignedPct(stats.relativeLiftPct)}</strong>
                          {stats.ciLowPct !== null && stats.ciHighPct !== null && (
                            <div className="cmd-muted num">
                              [{fmtSignedPct(stats.ciLowPct)}, {fmtSignedPct(stats.ciHighPct)}]
                            </div>
                          )}
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="Guardrails & Verdict" className="ocp-td-stack">
                      <div className="cmd-finding-btn__top">
                        {stats ? (
                          <span
                            className={`pill cmd-verdict cmd-verdict--${stats.verdict}`}
                          >
                            {EVALUATION_VERDICT_LABELS[stats.verdict]}
                          </span>
                        ) : (
                          <span className="cmd-muted">Pending</span>
                        )}
                        {stats &&
                          stats.guardrailsBreached.map((g, idx) => (
                            <span key={idx} className="pill cmd-badge--injection">
                              Breach: {g}
                            </span>
                          ))}
                      </div>
                    </td>
                    {canManage && (
                      <td className="num" data-label="Action">
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={analyzingId === exp.id}
                          onClick={() => void handleAnalyze(exp)}
                        >
                          {analyzingId === exp.id ? "Analyzing…" : "Analyze"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* Outcome Evaluations Section */}
      <section className="frame" aria-labelledby="cmd-eval-heading">
        <div className="frame__head cmd-inv-head">
          <div className="cmd-finding-btn__top">
            <h2 id="cmd-eval-heading" className="frame__title">
              Outcome evaluations
            </h2>
            <span className="pill">{evaluations.length}</span>
          </div>
          {canManage && decisions.length > 0 && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setEvalFormOpen((o) => !o)}
            >
              {evalFormOpen ? "Close form" : "Record evaluation"}
            </button>
          )}
        </div>

        {canManage && evalFormOpen && (
          <form
            className="cmd-form-pad ocp-stack"
            style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}
            onSubmit={(e) => void handleCreateEvaluation(e)}
          >
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Decision</span>
                <select
                  value={evalDecisionId}
                  onChange={(e) => setEvalDecisionId(e.target.value)}
                  required
                >
                  {decisions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ocp-field">
                <span>Linked experiment (optional — enables Causal strength)</span>
                <select
                  value={evalExperimentId}
                  onChange={(e) => setEvalExperimentId(e.target.value)}
                >
                  <option value="">None (Observational Before/After)</option>
                  {experiments.map((exp) => (
                    <option key={exp.id} value={exp.id}>
                      {exp.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Before metrics (JSON)</span>
                <input
                  type="text"
                  value={evalBeforeJson}
                  onChange={(e) => setEvalBeforeJson(e.target.value)}
                  required
                />
              </label>
              <label className="ocp-field">
                <span>After metrics (JSON)</span>
                <input
                  type="text"
                  value={evalAfterJson}
                  onChange={(e) => setEvalAfterJson(e.target.value)}
                  required
                />
              </label>
            </div>
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Window days</span>
                <select
                  value={evalWindowDays}
                  onChange={(e) => setEvalWindowDays(Number(e.target.value) as 7 | 14 | 30)}
                >
                  <option value={7}>7 days</option>
                  <option value={14}>14 days</option>
                  <option value={30}>30 days</option>
                </select>
              </label>
              <label className="ocp-field">
                <span>Seasonality / confound note (optional)</span>
                <input
                  type="text"
                  value={evalSeasonalityNote}
                  onChange={(e) => setEvalSeasonalityNote(e.target.value)}
                />
              </label>
            </div>
            <div className="cmd-action-row">
              <label className="ocp-check-inline">
                <input
                  type="checkbox"
                  checked={evalTrafficMixChanged}
                  onChange={(e) => setEvalTrafficMixChanged(e.target.checked)}
                />
                <span>Traffic mix changed during window</span>
              </label>
              <label className="ocp-check-inline">
                <input
                  type="checkbox"
                  checked={evalDelayedPending}
                  onChange={(e) => setEvalDelayedPending(e.target.checked)}
                />
                <span>Delayed outcomes still pending</span>
              </label>
            </div>
            <div className="ocp-form-actions">
              <button type="submit" className="btn btn--primary btn--sm" disabled={evalCreating}>
                {evalCreating ? "Saving…" : "Record evaluation"}
              </button>
            </div>
          </form>
        )}

        {!loading && evaluations.length === 0 ? (
          <div className="frame__state">
            <p className="frame__state-title">No outcome evaluations yet</p>
            <p>
              Evaluations transparently label whether outcomes are Causal (Randomized) or
              Observational (Before/After).
            </p>
          </div>
        ) : (
          <div className="ocp-card-grid">
            {evaluations.map((ev) => {
              const isCausal = ev.causalStrength === "causal_randomized";
              const bizName = businessNameMap.get(ev.businessId) ?? ev.businessId;
              const deltaEntries = Object.entries(ev.deltas);
              return (
                <article key={ev.id} className="ocp-subcard cmd-eval-card">
                  <div className="ocp-subcard__head">
                    <div className="cmd-finding-btn__top">
                      <span
                        className={`pill ${
                          isCausal ? "cmd-causal--randomized" : "cmd-causal--observational"
                        }`}
                      >
                        {CAUSAL_STRENGTH_LABELS[ev.causalStrength]}
                      </span>
                      <span className={`pill cmd-verdict cmd-verdict--${ev.verdict}`}>
                        {EVALUATION_VERDICT_LABELS[ev.verdict]}
                      </span>
                      <span className="pill">{ev.windowDays}d</span>
                    </div>
                  </div>

                  <div className="cmd-finding-btn__meta" style={{ marginTop: 6 }}>
                    <span>{bizName}</span>
                    <span>·</span>
                    <span>{METHODOLOGY_LABELS[ev.methodology]}</span>
                    <span>·</span>
                    <span>{fmtDateTime(ev.evaluatedAt)}</span>
                  </div>

                  <p className="cmd-card-desc" style={{ marginTop: 8 }}>
                    {ev.summary}
                  </p>

                  {deltaEntries.length > 0 && (
                    <div className="ocp-tag-wrap" style={{ marginTop: 8 }}>
                      {deltaEntries.map(([key, delta]) => (
                        <span key={key} className="ocp-tag cmd-mono">
                          {key}: {delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(2)}`}
                        </span>
                      ))}
                    </div>
                  )}

                  {ev.delayedOutcomesPending && (
                    <div className="ocp-honesty-callout cmd-flush-callout" style={{ marginTop: 10 }}>
                      <strong>Delayed outcomes pending:</strong> conversion or revenue signals may
                      still mature after this {ev.windowDays}-day snapshot.
                    </div>
                  )}

                  {ev.confoundNotes.length > 0 && (
                    <div className="ocp-subcard cmd-limitations-card" style={{ marginTop: 10 }}>
                      <div className="ocp-micro-label">Confound notes</div>
                      <ul className="ocp-bullet-list">
                        {ev.confoundNotes.map((note, idx) => (
                          <li key={idx}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {ev.unexpectedNegativeEffects.length > 0 && (
                    <div className="ocp-subcard cmd-sweep-banner--err" style={{ marginTop: 10 }}>
                      <div className="ocp-micro-label">Unexpected negative effects</div>
                      <ul className="ocp-bullet-list">
                        {ev.unexpectedNegativeEffects.map((neg, idx) => (
                          <li key={idx}>{neg}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
