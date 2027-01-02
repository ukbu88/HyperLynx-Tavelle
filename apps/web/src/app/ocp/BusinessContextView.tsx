import { useEffect, useState } from "react";
import {
  saveOcpBusinessContext,
  type OcpBusinessContext,
  type OcpBusinessContextInput,
  type OcpEnvSummary,
} from "../../lib/api";
import { fmtDateTime } from "./formatters";

type ObjectiveRow = {
  title: string;
  priority: "" | "primary" | "secondary" | "supporting";
  targetMetric: string;
};

type MetricRow = {
  name: string;
  targetValue: string;
  unit: string;
  definition: string;
};

type FormDraft = {
  industry: string;
  geographicMarkets: string;
  primaryConversions: string;
  secondaryConversions: string;
  brandPrinciples: string;
  messagingPrinciples: string;
  notes: string;
  objectives: ObjectiveRow[];
  metrics: MetricRow[];
  audiencesText: string;
  offeringsText: string;
  competitorsText: string;
};

function toLines(items: string[] | undefined): string {
  return (items ?? []).join("\n");
}

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function draftFromContext(ctx: OcpBusinessContext | null): FormDraft {
  return {
    industry: ctx?.industry ?? "",
    geographicMarkets: toLines(ctx?.geographicMarkets),
    primaryConversions: toLines(ctx?.primaryConversions),
    secondaryConversions: toLines(ctx?.secondaryConversions),
    brandPrinciples: toLines(ctx?.brandPrinciples),
    messagingPrinciples: toLines(ctx?.messagingPrinciples),
    notes: ctx?.notes ?? "",
    objectives: (ctx?.commercialObjectives ?? []).map((o) => ({
      title: o.title,
      priority:
        o.priority === "primary" || o.priority === "secondary" || o.priority === "supporting"
          ? o.priority
          : "",
      targetMetric: o.targetMetric ?? "",
    })),
    metrics: (ctx?.successMetrics ?? []).map((m) => ({
      name: m.name,
      targetValue: m.targetValue ?? "",
      unit: m.unit ?? "",
      definition: m.definition ?? "",
    })),
    audiencesText: (ctx?.targetAudiences ?? [])
      .map((a) => [a.name, a.description ?? ""].filter(Boolean).join(" | "))
      .join("\n"),
    offeringsText: (ctx?.offerings ?? [])
      .map((o) => [o.name, o.kind ?? "", o.summary ?? ""].filter(Boolean).join(" | "))
      .join("\n"),
    competitorsText: (ctx?.competitorReferences ?? [])
      .map((c) => [c.name, c.url ?? "", c.notes ?? ""].filter(Boolean).join(" | "))
      .join("\n"),
  };
}

function buildPayload(draft: FormDraft): OcpBusinessContextInput {
  const commercialObjectives = draft.objectives
    .map((o) => ({
      title: o.title.trim(),
      ...(o.priority ? { priority: o.priority } : {}),
      ...(o.targetMetric.trim() ? { targetMetric: o.targetMetric.trim() } : {}),
    }))
    .filter((o) => o.title.length > 0);

  const successMetrics = draft.metrics
    .map((m) => ({
      name: m.name.trim(),
      ...(m.targetValue.trim() ? { targetValue: m.targetValue.trim() } : {}),
      ...(m.unit.trim() ? { unit: m.unit.trim() } : {}),
      ...(m.definition.trim() ? { definition: m.definition.trim() } : {}),
    }))
    .filter((m) => m.name.length > 0);

  const targetAudiences = splitLines(draft.audiencesText).map((line) => {
    const [name = "", description = ""] = line.split("|").map((s) => s.trim());
    return {
      name,
      ...(description ? { description } : {}),
    };
  });

  const offerings = splitLines(draft.offeringsText).map((line) => {
    const [name = "", kind = "", summary = ""] = line.split("|").map((s) => s.trim());
    return {
      name,
      ...(kind ? { kind } : {}),
      ...(summary ? { summary } : {}),
    };
  });

  const competitorReferences = splitLines(draft.competitorsText).map((line) => {
    const [name = "", url = "", notes = ""] = line.split("|").map((s) => s.trim());
    return {
      name,
      ...(url ? { url } : {}),
      ...(notes ? { notes } : {}),
    };
  });

  return {
    ...(draft.industry.trim() ? { industry: draft.industry.trim() } : {}),
    geographicMarkets: splitLines(draft.geographicMarkets),
    primaryConversions: splitLines(draft.primaryConversions),
    secondaryConversions: splitLines(draft.secondaryConversions),
    brandPrinciples: splitLines(draft.brandPrinciples),
    messagingPrinciples: splitLines(draft.messagingPrinciples),
    ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
    commercialObjectives,
    targetAudiences: targetAudiences.filter((a) => a.name.length > 0),
    offerings: offerings.filter((o) => o.name.length > 0),
    successMetrics,
    competitorReferences: competitorReferences.filter((c) => c.name.length > 0),
  };
}

export function BusinessContextView({
  environmentId,
  environments,
  initialContext,
  canManage,
  onSaved,
}: {
  environmentId: string;
  environments: OcpEnvSummary[];
  initialContext: OcpBusinessContext | null;
  canManage: boolean;
  onSaved: (saved: OcpBusinessContext, scopeEnvId: string | null) => void;
}) {
  const [scopeMode, setScopeMode] = useState<"default" | "env">(
    environmentId ? "env" : "default",
  );
  const [draft, setDraft] = useState<FormDraft>(() => draftFromContext(initialContext));
  const [saving, setSaving] = useState(false);
  const [readOnlyReason, setReadOnlyReason] = useState<string | null>(
    canManage ? null : "Read-only: organisation management permission is required to edit.",
  );
  const [feedback, setFeedback] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    setDraft(draftFromContext(initialContext));
  }, [initialContext, environmentId]);

  useEffect(() => {
    if (!environmentId && scopeMode === "env") {
      setScopeMode("default");
    }
  }, [environmentId, scopeMode]);

  const activeEnv = environments.find((e) => e.id === environmentId) ?? null;
  const isReadOnly = readOnlyReason !== null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnly) return;
    setSaving(true);
    setFeedback(null);
    const targetEnvId = scopeMode === "env" && environmentId ? environmentId : null;
    const payload = buildPayload(draft);
    const res = await saveOcpBusinessContext({
      environmentId: targetEnvId,
      context: payload,
    });
    setSaving(false);

    if (res.ok) {
      setFeedback({
        tone: "ok",
        text: `Saved ${targetEnvId ? "site override" : "business-wide default"} — active immediately with no redeploy.`,
      });
      onSaved(res.data.context, res.data.environmentId);
    } else if (res.status === 403) {
      setReadOnlyReason("Read-only: your role cannot edit business context.");
      setFeedback({ tone: "error", text: "Permission denied (403). Switched to read-only view." });
    } else {
      setFeedback({ tone: "error", text: res.error });
    }
  }

  return (
    <form className="ocp-stack" onSubmit={handleSubmit}>
      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Business context</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Goals, targets, and positioning used alongside your website data. Saves immediately —
              no redeploy needed.
            </p>
          </div>
          {initialContext?.updatedAt && (
            <span className="pill">Updated {fmtDateTime(initialContext.updatedAt)}</span>
          )}
        </div>

        <div className="ocp-pad" style={{ display: "grid", gap: 14 }}>
          {readOnlyReason && (
            <p className="ocp-note" role="note">
              {readOnlyReason}
            </p>
          )}

          <div className="ocp-scope-row">
            <span className="ocp-micro-label" style={{ margin: 0 }}>
              Applies to
            </span>
            <div className="ocp-mini-toggle" role="tablist" aria-label="Context scope">
              <button
                type="button"
                role="tab"
                aria-selected={scopeMode === "default"}
                className={scopeMode === "default" ? "is-active" : ""}
                onClick={() => setScopeMode("default")}
              >
                All sites
              </button>
              <button
                type="button"
                role="tab"
                disabled={!environmentId}
                aria-selected={scopeMode === "env"}
                className={scopeMode === "env" ? "is-active" : ""}
                onClick={() => environmentId && setScopeMode("env")}
                title={
                  environmentId
                    ? "Save override for the currently selected site"
                    : "Select a site in Filters above to set a site-specific override"
                }
              >
                {activeEnv ? `Only: ${activeEnv.name}` : "Selected site"}
              </button>
            </div>
          </div>

          <div className="ocp-two-col">
            <label className="ocp-field">
              <span>Industry</span>
              <input
                type="text"
                value={draft.industry}
                disabled={isReadOnly}
                placeholder="e.g. Device repairs, Web agency, SaaS"
                onChange={(e) => setDraft((d) => ({ ...d, industry: e.target.value }))}
              />
            </label>
            <label className="ocp-field">
              <span>Service areas (one per line)</span>
              <textarea
                rows={2}
                value={draft.geographicMarkets}
                disabled={isReadOnly}
                placeholder={"Brisbane\nQueensland\nAustralia"}
                onChange={(e) => setDraft((d) => ({ ...d, geographicMarkets: e.target.value }))}
              />
            </label>
          </div>

          <div className="ocp-two-col">
            <label className="ocp-field">
              <span>Primary conversion actions (one per line)</span>
              <textarea
                rows={3}
                value={draft.primaryConversions}
                disabled={isReadOnly}
                placeholder={"Confirmed booking\nEnquiry form submission"}
                onChange={(e) => setDraft((d) => ({ ...d, primaryConversions: e.target.value }))}
              />
            </label>
            <label className="ocp-field">
              <span>Secondary actions (one per line)</span>
              <textarea
                rows={3}
                value={draft.secondaryConversions}
                disabled={isReadOnly}
                placeholder={"Phone call tap\nCase study read"}
                onChange={(e) => setDraft((d) => ({ ...d, secondaryConversions: e.target.value }))}
              />
            </label>
          </div>

          <div className="ocp-field">
            <div className="ocp-head-row" style={{ justifyContent: "space-between" }}>
              <span>Business goals</span>
              {!isReadOnly && (
                <button
                  type="button"
                  className="ocp-link-btn"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      objectives: [
                        ...d.objectives,
                        { title: "", priority: "primary", targetMetric: "" },
                      ],
                    }))
                  }
                >
                  + Add goal
                </button>
              )}
            </div>
            {draft.objectives.length === 0 ? (
              <p className="field__hint" style={{ margin: "2px 0 0" }}>
                No business goals added yet.
              </p>
            ) : (
              <div className="ocp-list-editor">
                {draft.objectives.map((obj, idx) => (
                  <div key={idx} className="ocp-list-editor__row ocp-list-editor__row--goal">
                    <input
                      type="text"
                      aria-label={`Goal ${idx + 1} title`}
                      placeholder="Goal title"
                      value={obj.title}
                      disabled={isReadOnly}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          objectives: d.objectives.map((r, i) =>
                            i === idx ? { ...r, title: e.target.value } : r,
                          ),
                        }))
                      }
                    />
                    <select
                      aria-label={`Goal ${idx + 1} priority`}
                      value={obj.priority}
                      disabled={isReadOnly}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          objectives: d.objectives.map((r, i) =>
                            i === idx
                              ? { ...r, priority: e.target.value as ObjectiveRow["priority"] }
                              : r,
                          ),
                        }))
                      }
                    >
                      <option value="">Priority…</option>
                      <option value="primary">Primary</option>
                      <option value="secondary">Secondary</option>
                      <option value="supporting">Supporting</option>
                    </select>
                    <input
                      type="text"
                      aria-label={`Goal ${idx + 1} target metric`}
                      placeholder="Target metric"
                      value={obj.targetMetric}
                      disabled={isReadOnly}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          objectives: d.objectives.map((r, i) =>
                            i === idx ? { ...r, targetMetric: e.target.value } : r,
                          ),
                        }))
                      }
                    />
                    {!isReadOnly && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        aria-label={`Remove goal ${idx + 1}`}
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            objectives: d.objectives.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ocp-field">
            <div className="ocp-head-row" style={{ justifyContent: "space-between" }}>
              <span>Target KPIs</span>
              {!isReadOnly && (
                <button
                  type="button"
                  className="ocp-link-btn"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      metrics: [
                        ...d.metrics,
                        { name: "", targetValue: "", unit: "%", definition: "" },
                      ],
                    }))
                  }
                >
                  + Add KPI
                </button>
              )}
            </div>
            {draft.metrics.length === 0 ? (
              <p className="field__hint" style={{ margin: "2px 0 0" }}>
                No target KPIs added yet.
              </p>
            ) : (
              <div className="ocp-list-editor">
                {draft.metrics.map((m, idx) => (
                  <div key={idx} className="ocp-list-editor__row ocp-list-editor__row--kpi">
                    <input
                      type="text"
                      aria-label={`KPI ${idx + 1} name`}
                      placeholder="KPI name"
                      value={m.name}
                      disabled={isReadOnly}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          metrics: d.metrics.map((r, i) =>
                            i === idx ? { ...r, name: e.target.value } : r,
                          ),
                        }))
                      }
                    />
                    <input
                      type="text"
                      aria-label={`KPI ${idx + 1} target`}
                      placeholder="Target"
                      value={m.targetValue}
                      disabled={isReadOnly}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          metrics: d.metrics.map((r, i) =>
                            i === idx ? { ...r, targetValue: e.target.value } : r,
                          ),
                        }))
                      }
                    />
                    <input
                      type="text"
                      aria-label={`KPI ${idx + 1} unit`}
                      placeholder="Unit"
                      value={m.unit}
                      disabled={isReadOnly}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          metrics: d.metrics.map((r, i) =>
                            i === idx ? { ...r, unit: e.target.value } : r,
                          ),
                        }))
                      }
                    />
                    <input
                      type="text"
                      aria-label={`KPI ${idx + 1} definition`}
                      placeholder="How it’s measured"
                      value={m.definition}
                      disabled={isReadOnly}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          metrics: d.metrics.map((r, i) =>
                            i === idx ? { ...r, definition: e.target.value } : r,
                          ),
                        }))
                      }
                    />
                    {!isReadOnly && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        aria-label={`Remove KPI ${idx + 1}`}
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            metrics: d.metrics.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ocp-two-col">
            <label className="ocp-field">
              <span>Target audiences</span>
              <textarea
                rows={3}
                value={draft.audiencesText}
                disabled={isReadOnly}
                placeholder={"Local homeowners | Looking for fast repairs"}
                onChange={(e) => setDraft((d) => ({ ...d, audiencesText: e.target.value }))}
              />
              <span className="field__hint" style={{ margin: 0 }}>
                One per line (optional description after |)
              </span>
            </label>
            <label className="ocp-field">
              <span>Key services &amp; offers</span>
              <textarea
                rows={3}
                value={draft.offeringsText}
                disabled={isReadOnly}
                placeholder={"Console repair | service | HDMI & board-level repairs"}
                onChange={(e) => setDraft((d) => ({ ...d, offeringsText: e.target.value }))}
              />
              <span className="field__hint" style={{ margin: 0 }}>
                One per line (name | type | summary)
              </span>
            </label>
          </div>

          <div className="ocp-two-col">
            <label className="ocp-field">
              <span>Brand principles (one per line)</span>
              <textarea
                rows={3}
                value={draft.brandPrinciples}
                disabled={isReadOnly}
                placeholder={"Calm, transparent communication\nEvidence before hype"}
                onChange={(e) => setDraft((d) => ({ ...d, brandPrinciples: e.target.value }))}
              />
            </label>
            <label className="ocp-field">
              <span>Messaging guidelines (one per line)</span>
              <textarea
                rows={3}
                value={draft.messagingPrinciples}
                disabled={isReadOnly}
                placeholder={"Lead with clear outcomes\nAvoid unverified claims"}
                onChange={(e) => setDraft((d) => ({ ...d, messagingPrinciples: e.target.value }))}
              />
            </label>
          </div>

          <label className="ocp-field">
            <span>Competitors (one per line)</span>
            <textarea
              rows={2}
              value={draft.competitorsText}
              disabled={isReadOnly}
              placeholder={"Competitor name | https://example.com | Notes"}
              onChange={(e) => setDraft((d) => ({ ...d, competitorsText: e.target.value }))}
            />
          </label>

          <label className="ocp-field">
            <span>Notes &amp; seasonal context</span>
            <textarea
              rows={3}
              value={draft.notes}
              disabled={isReadOnly}
              placeholder="Active campaigns, seasonal demand, positioning constraints…"
              onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
            />
          </label>

          <div className="ocp-form-actions">
            {!isReadOnly && (
              <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
                {saving ? "Saving…" : "Save business context"}
              </button>
            )}
            {feedback && (
              <span
                className={feedback.tone === "error" ? "form__error" : "ocp-save-ok"}
                role={feedback.tone === "error" ? "alert" : "status"}
              >
                {feedback.text}
              </span>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
