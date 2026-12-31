import { useEffect, useState } from "react";
import {
  saveOcpBusinessContext,
  type OcpBusinessContext,
  type OcpBusinessContextInput,
  type OcpEnvSummary,
} from "../../lib/api";
import { fmtDateTime } from "./formatters";

type FormDraft = {
  industry: string;
  geographicMarkets: string;
  primaryConversions: string;
  secondaryConversions: string;
  brandPrinciples: string;
  messagingPrinciples: string;
  notes: string;
  objectivesText: string;
  audiencesText: string;
  offeringsText: string;
  metricsText: string;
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
    objectivesText: (ctx?.commercialObjectives ?? [])
      .map((o) => [o.title, o.priority ?? "", o.targetMetric ?? ""].join(" | "))
      .join("\n"),
    audiencesText: (ctx?.targetAudiences ?? [])
      .map((a) => [a.name, a.description ?? ""].join(" | "))
      .join("\n"),
    offeringsText: (ctx?.offerings ?? [])
      .map((o) => [o.name, o.kind ?? "", o.summary ?? ""].join(" | "))
      .join("\n"),
    metricsText: (ctx?.successMetrics ?? [])
      .map((m) => [m.name, m.targetValue ?? "", m.unit ?? "", m.definition ?? ""].join(" | "))
      .join("\n"),
    competitorsText: (ctx?.competitorReferences ?? [])
      .map((c) => [c.name, c.url ?? "", c.notes ?? ""].join(" | "))
      .join("\n"),
  };
}

function buildPayload(draft: FormDraft): OcpBusinessContextInput {
  const commercialObjectives = splitLines(draft.objectivesText).map((line) => {
    const [title = "", priorityRaw = "", targetMetric = ""] = line.split("|").map((s) => s.trim());
    const priority: "primary" | "secondary" | "supporting" | undefined =
      priorityRaw === "primary" || priorityRaw === "secondary" || priorityRaw === "supporting"
        ? priorityRaw
        : undefined;
    return {
      title,
      ...(priority ? { priority } : {}),
      ...(targetMetric ? { targetMetric } : {}),
    };
  });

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

  const successMetrics = splitLines(draft.metricsText).map((line) => {
    const [name = "", targetValue = "", unit = "", definition = ""] = line
      .split("|")
      .map((s) => s.trim());
    return {
      name,
      ...(targetValue ? { targetValue } : {}),
      ...(unit ? { unit } : {}),
      ...(definition ? { definition } : {}),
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
    commercialObjectives: commercialObjectives.filter((o) => o.title.length > 0),
    targetAudiences: targetAudiences.filter((a) => a.name.length > 0),
    offerings: offerings.filter((o) => o.name.length > 0),
    successMetrics: successMetrics.filter((m) => m.name.length > 0),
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
    canManage ? null : "Read-only: organisation management permission (org:manage) is required to edit business context.",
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
        text: `Saved ${targetEnvId ? "environment override" : "business-wide default"} — active immediately with no website redeploy required.`,
      });
      onSaved(res.data.context, res.data.environmentId);
    } else if (res.status === 403) {
      setReadOnlyReason(
        "Read-only: your role does not have permission to update business context (org:manage required).",
      );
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
              Editable operator context used alongside the Site Blueprint and analytics bundle.
              Changes save directly to Tavelle — no website redeploy required.
            </p>
          </div>
          {initialContext?.updatedAt && (
            <span className="pill">Updated {fmtDateTime(initialContext.updatedAt)}</span>
          )}
        </div>

        <div className="ocp-pad" style={{ display: "grid", gap: 12 }}>
          {readOnlyReason && (
            <div className="ocp-honesty-callout" role="note">
              {readOnlyReason}
            </div>
          )}

          <div className="ocp-scope-row">
            <span className="ocp-micro-label" style={{ margin: 0 }}>
              Scope
            </span>
            <div className="ocp-mini-toggle" role="tablist" aria-label="Context scope">
              <button
                type="button"
                role="tab"
                aria-selected={scopeMode === "default"}
                className={scopeMode === "default" ? "is-active" : ""}
                onClick={() => setScopeMode("default")}
              >
                Business-wide default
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
                    ? "Save override for the currently selected environment"
                    : "Select a site environment in the filter bar above to override per-site context"
                }
              >
                {activeEnv ? `Override: ${activeEnv.name}` : "Selected environment"}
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
                placeholder="e.g. Professional services, SaaS, Ecommerce"
                onChange={(e) => setDraft((d) => ({ ...d, industry: e.target.value }))}
              />
            </label>
            <label className="ocp-field">
              <span>Geographic markets (one per line)</span>
              <textarea
                rows={2}
                value={draft.geographicMarkets}
                disabled={isReadOnly}
                placeholder={"Australia\nNew Zealand"}
                onChange={(e) => setDraft((d) => ({ ...d, geographicMarkets: e.target.value }))}
              />
            </label>
          </div>

          <div className="ocp-two-col">
            <label className="ocp-field">
              <span>Primary conversions (one per line)</span>
              <textarea
                rows={3}
                value={draft.primaryConversions}
                disabled={isReadOnly}
                placeholder={"Confirmed enquiry form\nBooked consultation"}
                onChange={(e) => setDraft((d) => ({ ...d, primaryConversions: e.target.value }))}
              />
            </label>
            <label className="ocp-field">
              <span>Secondary conversions (one per line)</span>
              <textarea
                rows={3}
                value={draft.secondaryConversions}
                disabled={isReadOnly}
                placeholder={"Newsletter signup\nBrochure download"}
                onChange={(e) => setDraft((d) => ({ ...d, secondaryConversions: e.target.value }))}
              />
            </label>
          </div>

          <label className="ocp-field">
            <span>Commercial objectives (one per line: Title | primary/secondary/supporting | target metric)</span>
            <textarea
              rows={3}
              value={draft.objectivesText}
              disabled={isReadOnly}
              placeholder={"Increase qualified enquiries | primary | confirmed_enquiries_per_month"}
              onChange={(e) => setDraft((d) => ({ ...d, objectivesText: e.target.value }))}
            />
          </label>

          <div className="ocp-two-col">
            <label className="ocp-field">
              <span>Target audiences (Name | description)</span>
              <textarea
                rows={3}
                value={draft.audiencesText}
                disabled={isReadOnly}
                placeholder={"SMB owners | Seeking fast, reliable delivery"}
                onChange={(e) => setDraft((d) => ({ ...d, audiencesText: e.target.value }))}
              />
            </label>
            <label className="ocp-field">
              <span>Offerings (Name | kind | summary)</span>
              <textarea
                rows={3}
                value={draft.offeringsText}
                disabled={isReadOnly}
                placeholder={"Core package | service | End-to-end delivery"}
                onChange={(e) => setDraft((d) => ({ ...d, offeringsText: e.target.value }))}
              />
            </label>
          </div>

          <div className="ocp-two-col">
            <label className="ocp-field">
              <span>Success metrics (Name | target | unit | definition)</span>
              <textarea
                rows={3}
                value={draft.metricsText}
                disabled={isReadOnly}
                placeholder={"Lead conversion rate | 4.5 | pct | Confirmed leads / sessions"}
                onChange={(e) => setDraft((d) => ({ ...d, metricsText: e.target.value }))}
              />
            </label>
            <label className="ocp-field">
              <span>Competitor references (Name | https://url | notes)</span>
              <textarea
                rows={3}
                value={draft.competitorsText}
                disabled={isReadOnly}
                placeholder={"Example Competitor | https://example.com | Strong comparison page"}
                onChange={(e) => setDraft((d) => ({ ...d, competitorsText: e.target.value }))}
              />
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
              <span>Messaging principles (one per line)</span>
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
            <span>Operator notes</span>
            <textarea
              rows={3}
              value={draft.notes}
              disabled={isReadOnly}
              placeholder="Seasonal context, active campaigns, positioning constraints…"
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
