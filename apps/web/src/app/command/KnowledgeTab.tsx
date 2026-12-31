import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createKnowledge,
  getKnowledge,
  supersedeKnowledge,
  type CommandCentreBusinessRow,
  type OcpBusinessKnowledgeRecord,
  type OcpKnowledgeEpistemicStatus,
  type OcpKnowledgeScope,
} from "../../lib/api";
import { fmtDateTime } from "../ocp/formatters";
import { KNOWLEDGE_SCOPE_LABELS, KNOWLEDGE_STATUS_LABELS } from "./commandLabels";

const ACTIVE_STATUSES: readonly OcpKnowledgeEpistemicStatus[] = [
  "verified_learning",
  "tentative_learning",
  "failed_assumption",
];

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function KnowledgeTab({
  canManage,
  businesses,
  businessNameMap,
  refreshKey,
  onNotify,
}: {
  canManage: boolean;
  businesses: CommandCentreBusinessRow[];
  businessNameMap: Map<string, string>;
  refreshKey: number;
  onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [selectedBusinessId, setSelectedBusinessId] = useState(businesses[0]?.id ?? "");
  const [includeSuperseded, setIncludeSuperseded] = useState(false);
  const [includePortfolio, setIncludePortfolio] = useState(true);
  const [entries, setEntries] = useState<OcpBusinessKnowledgeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Record / Supersede form
  const [formOpen, setFormOpen] = useState(false);
  const [supersedeTarget, setSupersedeTarget] = useState<OcpBusinessKnowledgeRecord | null>(null);
  const [scope, setScope] = useState<OcpKnowledgeScope>("business");
  const [epistemicStatus, setEpistemicStatus] =
    useState<OcpKnowledgeEpistemicStatus>("tentative_learning");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [hypothesis, setHypothesis] = useState("");
  const [evidenceQuality, setEvidenceQuality] = useState("moderate");
  const [limitationsText, setLimitationsText] = useState("");
  const [industry, setIndustry] = useState("");
  const [workflow, setWorkflow] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!selectedBusinessId && businesses[0]?.id) {
      setSelectedBusinessId(businesses[0].id);
    }
  }, [selectedBusinessId, businesses]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getKnowledge({
      ...(selectedBusinessId ? { businessId: selectedBusinessId } : {}),
      includePortfolio,
      includeSuperseded,
      limit: 150,
    });
    if (!res.ok) {
      setError(res.error);
    } else {
      setEntries(res.data.knowledge);
    }
    setLoading(false);
  }, [selectedBusinessId, includePortfolio, includeSuperseded]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  function openNewForm() {
    setSupersedeTarget(null);
    setScope("business");
    setEpistemicStatus("tentative_learning");
    setTitle("");
    setSummary("");
    setHypothesis("");
    setEvidenceQuality("moderate");
    setLimitationsText("");
    setIndustry("");
    setWorkflow("");
    setFormOpen(true);
  }

  function openSupersedeForm(entry: OcpBusinessKnowledgeRecord) {
    setSupersedeTarget(entry);
    setScope(entry.scope);
    setEpistemicStatus("verified_learning");
    setTitle(entry.title);
    setSummary(entry.summary);
    setHypothesis(entry.hypothesis ?? "");
    setEvidenceQuality(entry.evidenceQuality);
    setLimitationsText(entry.limitations.join("\n"));
    setIndustry(entry.applicableIndustry ?? "");
    setWorkflow(entry.applicableWorkflow ?? "");
    setFormOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    const payload = {
      businessId: scope === "business" ? selectedBusinessId || null : null,
      scope,
      epistemicStatus,
      title: title.trim(),
      summary: summary.trim(),
      hypothesis: hypothesis.trim() || null,
      evidenceQuality: evidenceQuality.trim() || "moderate",
      limitations: splitLines(limitationsText),
      applicableIndustry: industry.trim() || null,
      applicableWorkflow: workflow.trim() || null,
    };

    if (supersedeTarget) {
      const res = await supersedeKnowledge(supersedeTarget.id, payload);
      setSaving(false);
      if (!res.ok) {
        onNotify(res.error, "error");
        return;
      }
      onNotify("Learning superseded with updated record.", "ok");
    } else {
      const res = await createKnowledge(payload);
      setSaving(false);
      if (!res.ok) {
        onNotify(res.error, "error");
        return;
      }
      onNotify("Business learning recorded.", "ok");
    }

    setFormOpen(false);
    setSupersedeTarget(null);
    void load();
  }

  return (
    <div className="ocp-stack">
      <div className="frame ocp-filters" role="search" aria-label="Filter knowledge library">
        {businesses.length > 0 && (
          <select
            aria-label="Filter by business"
            value={selectedBusinessId}
            onChange={(e) => setSelectedBusinessId(e.target.value)}
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <label className="ocp-check-inline">
          <input
            type="checkbox"
            checked={includePortfolio}
            onChange={(e) => setIncludePortfolio(e.target.checked)}
          />
          <span>Include portfolio (anonymized)</span>
        </label>
        <label className="ocp-check-inline">
          <input
            type="checkbox"
            checked={includeSuperseded}
            onChange={(e) => setIncludeSuperseded(e.target.checked)}
          />
          <span>Include superseded</span>
        </label>
        {canManage && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            style={{ marginLeft: "auto" }}
            onClick={() => (formOpen && !supersedeTarget ? setFormOpen(false) : openNewForm())}
          >
            {formOpen && !supersedeTarget ? "Close form" : "Record learning"}
          </button>
        )}
      </div>

      {canManage && formOpen && (
        <section className="frame" aria-label={supersedeTarget ? "Supersede learning" : "Record learning"}>
          <div className="frame__head">
            <h2 className="frame__title">
              {supersedeTarget
                ? `Supersede: ${supersedeTarget.title}`
                : "Record persistent business learning"}
            </h2>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setFormOpen(false);
                setSupersedeTarget(null);
              }}
            >
              Cancel
            </button>
          </div>
          <form className="cmd-form-pad ocp-stack" onSubmit={(e) => void handleSubmit(e)}>
            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Epistemic status</span>
                <select
                  value={epistemicStatus}
                  onChange={(e) =>
                    setEpistemicStatus(e.target.value as OcpKnowledgeEpistemicStatus)
                  }
                >
                  {ACTIVE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {KNOWLEDGE_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ocp-field">
                <span>Scope</span>
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as OcpKnowledgeScope)}
                >
                  <option value="business">Business-specific</option>
                  <option value="portfolio_anonymized">Portfolio (anonymized)</option>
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
                placeholder="e.g. Shorter mobile booking form lifts completion"
              />
            </label>

            <label className="ocp-field">
              <span>Summary</span>
              <textarea
                rows={3}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                required
              />
            </label>

            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Hypothesis (optional)</span>
                <input
                  type="text"
                  value={hypothesis}
                  onChange={(e) => setHypothesis(e.target.value)}
                />
              </label>
              <label className="ocp-field">
                <span>Evidence quality</span>
                <input
                  type="text"
                  value={evidenceQuality}
                  onChange={(e) => setEvidenceQuality(e.target.value)}
                  placeholder="strong / moderate / weak / observational"
                />
              </label>
            </div>

            <div className="cmd-cfg-grid cmd-cfg-grid--2">
              <label className="ocp-field">
                <span>Applicable industry (optional)</span>
                <input
                  type="text"
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                />
              </label>
              <label className="ocp-field">
                <span>Applicable workflow (optional)</span>
                <input
                  type="text"
                  value={workflow}
                  onChange={(e) => setWorkflow(e.target.value)}
                />
              </label>
            </div>

            <label className="ocp-field">
              <span>Limitations (one per line)</span>
              <textarea
                rows={2}
                value={limitationsText}
                onChange={(e) => setLimitationsText(e.target.value)}
                placeholder="e.g. Measured during peak holiday traffic&#10;Small mobile sample size"
              />
            </label>

            <div className="ocp-form-actions">
              <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
                {saving
                  ? "Saving…"
                  : supersedeTarget
                    ? "Save replacement & mark superseded"
                    : "Save learning"}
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

      {!loading && !error && entries.length === 0 && (
        <div className="frame">
          <div className="frame__state">
            <p className="frame__state-title">No knowledge entries yet</p>
            <p>
              Record verified learnings, tentative observations, or failed assumptions to build
              institutional memory across System 2 reasoning cycles.
            </p>
          </div>
        </div>
      )}

      {!loading && !error && entries.length > 0 && (
        <div className="ocp-card-grid" style={{ padding: 0 }}>
          {entries.map((entry) => {
            const isSuperseded = entry.epistemicStatus === "superseded";
            return (
              <article
                key={entry.id}
                className={`frame cmd-know-card ${isSuperseded ? "cmd-know-card--superseded" : ""}`}
              >
                <div className="frame__head cmd-inv-head">
                  <div className="cmd-finding-btn__top">
                    <span className={`pill cmd-know cmd-know--${entry.epistemicStatus}`}>
                      {KNOWLEDGE_STATUS_LABELS[entry.epistemicStatus]}
                    </span>
                    <span className={`pill cmd-scope--${entry.scope}`}>
                      {KNOWLEDGE_SCOPE_LABELS[entry.scope]}
                    </span>
                    {entry.businessId && (
                      <span className="ocp-tag">
                        {businessNameMap.get(entry.businessId) ?? entry.businessId}
                      </span>
                    )}
                  </div>
                  {canManage && !isSuperseded && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => openSupersedeForm(entry)}
                    >
                      Supersede
                    </button>
                  )}
                </div>

                <div className="cmd-inv-body">
                  <h3 className="cmd-card-title" style={{ marginTop: 0 }}>
                    {entry.title}
                  </h3>
                  <p className="cmd-card-desc">{entry.summary}</p>

                  <div className="cmd-finding-btn__meta">
                    <span>Evidence: {entry.evidenceQuality}</span>
                    {entry.applicableIndustry && (
                      <>
                        <span>·</span>
                        <span>{entry.applicableIndustry}</span>
                      </>
                    )}
                    {entry.applicableWorkflow && (
                      <>
                        <span>·</span>
                        <span>{entry.applicableWorkflow}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>{fmtDateTime(entry.updatedAt)}</span>
                  </div>

                  {entry.hypothesis && (
                    <p className="cmd-dq-row">
                      Hypothesis: <strong>{entry.hypothesis}</strong>
                    </p>
                  )}

                  {entry.limitations.length > 0 && (
                    <div className="ocp-subcard cmd-limitations-card">
                      <div className="ocp-micro-label">Limitations</div>
                      <ul className="ocp-bullet-list">
                        {entry.limitations.map((lim, idx) => (
                          <li key={idx}>{lim}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {entry.supersededByKnowledgeId && (
                    <p className="cmd-muted">
                      Superseded by <code className="cmd-mono">{entry.supersededByKnowledgeId}</code>
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
