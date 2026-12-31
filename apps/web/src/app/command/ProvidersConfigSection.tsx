import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  getProvidersConfig,
  saveProviderPolicy,
  type OcpProviderMode,
  type OcpProviderPolicy,
  type ProviderStatusEntry,
} from "../../lib/api";
import { PROVIDER_MODE_LABELS, fmtUsdFromMicro } from "./commandLabels";

const PROVIDER_DISPLAY_NAMES: Record<"jev" | "tavily" | "gemini", string> = {
  jev: "Jev",
  tavily: "Tavily",
  gemini: "Gemini",
};

function defaultPolicyFor(entry: ProviderStatusEntry): OcpProviderPolicy {
  if (entry.policy) {
    return {
      provider: entry.provider,
      mode: entry.policy.mode,
      model: entry.policy.model,
      dailyCallLimit: entry.policy.dailyCallLimit,
      dailyTokenLimit: entry.policy.dailyTokenLimit,
      dailyCostMicroUsdLimit: entry.policy.dailyCostMicroUsdLimit,
      timeoutMs: entry.policy.timeoutMs,
      cacheTtlMinutes: entry.policy.cacheTtlMinutes,
    };
  }
  return {
    provider: entry.provider,
    mode: entry.configured ? "live" : "mock",
    model: entry.defaultModel,
    dailyCallLimit: entry.provider === "tavily" ? 20 : 50,
    dailyTokenLimit: entry.provider === "tavily" ? 0 : 100000,
    dailyCostMicroUsdLimit: entry.provider === "tavily" ? 200000 : 500000,
    timeoutMs: 30000,
    cacheTtlMinutes: entry.provider === "tavily" ? 4320 : 1440,
  };
}

function ProviderPolicyCard({
  entry,
  canManage,
  onSaved,
  onNotify,
}: {
  entry: ProviderStatusEntry;
  canManage: boolean;
  onSaved: (policy: OcpProviderPolicy) => void;
  onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [draft, setDraft] = useState<OcpProviderPolicy>(() => defaultPolicyFor(entry));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(defaultPolicyFor(entry));
  }, [entry]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    const res = await saveProviderPolicy({
      provider: entry.provider,
      mode: draft.mode,
      model: draft.model && draft.model.trim() ? draft.model.trim() : null,
      dailyCallLimit: Math.max(0, Math.round(draft.dailyCallLimit)),
      dailyTokenLimit: Math.max(0, Math.round(draft.dailyTokenLimit)),
      dailyCostMicroUsdLimit: Math.max(0, Math.round(draft.dailyCostMicroUsdLimit)),
      timeoutMs: Math.min(120000, Math.max(1000, Math.round(draft.timeoutMs))),
      cacheTtlMinutes: Math.min(43200, Math.max(1, Math.round(draft.cacheTtlMinutes))),
    });
    setSaving(false);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    onSaved(res.data.policy);
    onNotify(`${PROVIDER_DISPLAY_NAMES[entry.provider]} policy updated.`, "ok");
  }

  return (
    <form className="ocp-subcard cmd-provider-card" onSubmit={(e) => void handleSave(e)}>
      <div className="ocp-subcard__head">
        <div>
          <strong className="cmd-provider-name">{PROVIDER_DISPLAY_NAMES[entry.provider]}</strong>
          <div className="cmd-muted">{entry.role}</div>
        </div>
        <span className={`pill ${entry.configured ? "cmd-prov--ok" : "cmd-prov--missing"}`}>
          {entry.configured ? "Configured" : "Not configured"}
        </span>
      </div>

      <div className="cmd-cfg-grid cmd-cfg-grid--2" style={{ marginTop: 12 }}>
        <label className="ocp-field">
          <span>Runtime mode</span>
          <select
            value={draft.mode}
            disabled={!canManage}
            onChange={(e) => setDraft((d) => ({ ...d, mode: e.target.value as OcpProviderMode }))}
          >
            <option value="mock">{PROVIDER_MODE_LABELS.mock}</option>
            <option value="live">{PROVIDER_MODE_LABELS.live}</option>
            <option value="disabled">{PROVIDER_MODE_LABELS.disabled}</option>
          </select>
        </label>
        <label className="ocp-field">
          <span>Model identifier</span>
          <input
            type="text"
            value={draft.model ?? ""}
            disabled={!canManage}
            placeholder={entry.defaultModel}
            onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value || null }))}
          />
        </label>
      </div>

      <div className="cmd-cfg-grid" style={{ marginTop: 10 }}>
        <label className="ocp-field">
          <span>Daily calls</span>
          <input
            type="number"
            min={0}
            value={draft.dailyCallLimit}
            disabled={!canManage}
            onChange={(e) =>
              setDraft((d) => ({ ...d, dailyCallLimit: Number(e.target.value) || 0 }))
            }
          />
        </label>
        <label className="ocp-field">
          <span>Daily tokens</span>
          <input
            type="number"
            min={0}
            value={draft.dailyTokenLimit}
            disabled={!canManage}
            onChange={(e) =>
              setDraft((d) => ({ ...d, dailyTokenLimit: Number(e.target.value) || 0 }))
            }
          />
        </label>
        <label className="ocp-field">
          <span>Daily cost cap (micro-USD)</span>
          <input
            type="number"
            min={0}
            value={draft.dailyCostMicroUsdLimit}
            disabled={!canManage}
            onChange={(e) =>
              setDraft((d) => ({ ...d, dailyCostMicroUsdLimit: Number(e.target.value) || 0 }))
            }
          />
          <span className="field__hint">{fmtUsdFromMicro(draft.dailyCostMicroUsdLimit)}</span>
        </label>
        <label className="ocp-field">
          <span>Timeout (ms)</span>
          <input
            type="number"
            min={1000}
            max={120000}
            value={draft.timeoutMs}
            disabled={!canManage}
            onChange={(e) =>
              setDraft((d) => ({ ...d, timeoutMs: Number(e.target.value) || 1000 }))
            }
          />
        </label>
        <label className="ocp-field">
          <span>Cache TTL (min)</span>
          <input
            type="number"
            min={1}
            max={43200}
            value={draft.cacheTtlMinutes}
            disabled={!canManage}
            onChange={(e) =>
              setDraft((d) => ({ ...d, cacheTtlMinutes: Number(e.target.value) || 1 }))
            }
          />
        </label>
      </div>

      {canManage && (
        <div className="ocp-form-actions" style={{ marginTop: 10 }}>
          <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
            {saving ? "Saving…" : `Save ${PROVIDER_DISPLAY_NAMES[entry.provider]} policy`}
          </button>
        </div>
      )}
    </form>
  );
}

export function ProvidersConfigSection({
  canManage,
  refreshKey,
  onNotify,
}: {
  canManage: boolean;
  refreshKey: number;
  onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
  const [liveExecutionAllowed, setLiveExecutionAllowed] = useState(false);
  const [providers, setProviders] = useState<ProviderStatusEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getProvidersConfig();
    if (!res.ok) {
      setError(res.error);
    } else {
      setLiveExecutionAllowed(res.data.liveExecutionAllowed);
      setProviders(res.data.providers);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  function handlePolicySaved(policy: OcpProviderPolicy) {
    setProviders((prev) =>
      prev.map((p) => (p.provider === policy.provider ? { ...p, policy } : p)),
    );
  }

  return (
    <section className="frame" aria-labelledby="cmd-providers-heading">
      <div className="frame__head cmd-inv-head">
        <div>
          <h2 id="cmd-providers-heading" className="frame__title">
            AI &amp; research providers (non-secret policy)
          </h2>
          <p className="cmd-muted" style={{ margin: "2px 0 0" }}>
            API credentials are managed strictly server-side via Worker secrets and never exposed to
            the browser.
          </p>
        </div>
        <span
          className={`pill ${
            liveExecutionAllowed ? "cmd-badge--live-on" : "cmd-badge--safe"
          }`}
        >
          {liveExecutionAllowed
            ? "liveExecutionAllowed: true"
            : "liveExecutionAllowed: false (Safe Mode)"}
        </span>
      </div>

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

      {!loading && !error && (
        <div className="cmd-provider-grid">
          {providers.map((entry) => (
            <ProviderPolicyCard
              key={entry.provider}
              entry={entry}
              canManage={canManage}
              onSaved={handlePolicySaved}
              onNotify={onNotify}
            />
          ))}
        </div>
      )}
    </section>
  );
}
