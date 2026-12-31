import { useCallback, useEffect, useState } from "react";
import {
  disableAnalyticsKey,
  disableOcpIngestKey,
  getAnalyticsKey,
  listOcpEnvironments,
  purgeOcpEnvironmentData,
  rotateAnalyticsKey,
  rotateOcpHandshakeSecret,
  rotateOcpIngestKey,
  type OcpEnvSummary,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { RegisterOcpEnvironmentForm } from "./PlatformControlPlane";

/**
 * Per-business write-only website observability settings:
 * - HyperLynx OCP environments (write-only `ocp_pub_*` ingest keys)
 * - Legacy single-event collector URL (backwards compatible)
 */
export function WebsiteAnalyticsSection({
  businessId,
  businessName,
  canManage,
}: {
  businessId: string;
  businessName: string;
  canManage: boolean;
}) {
  const { notify } = useWorkspace();
  const [analyticsKey, setAnalyticsKey] = useState<string | null | undefined>(undefined);
  const [ocpEnvs, setOcpEnvs] = useState<OcpEnvSummary[]>([]);
  const [freshKeys, setFreshKeys] = useState<Record<string, string>>({});
  const [freshSecrets, setFreshSecrets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canManage) return;
    const [legacyRes, envRes] = await Promise.all([
      getAnalyticsKey(businessId),
      listOcpEnvironments(),
    ]);
    if (legacyRes.ok) setAnalyticsKey(legacyRes.data.key);
    if (envRes.ok) setOcpEnvs(envRes.data.environments);
  }, [businessId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!canManage) return null;

  const collectorUrl = analyticsKey
    ? `${window.location.origin}/api/collect/${analyticsKey}`
    : null;

  async function onRotateLegacy() {
    setBusy("legacy");
    const res = await rotateAnalyticsKey(businessId);
    setBusy(null);
    if (!res.ok) return notify(`Couldn’t update analytics key. ${res.error}`, "error");
    setAnalyticsKey(res.data.key);
    notify(analyticsKey ? "Legacy key rotated" : "Legacy analytics enabled");
  }

  async function onDisableLegacy() {
    setBusy("legacy");
    const res = await disableAnalyticsKey(businessId);
    setBusy(null);
    if (!res.ok) return notify(`Couldn’t disable analytics. ${res.error}`, "error");
    setAnalyticsKey(null);
    notify("Legacy analytics disabled");
  }

  async function onRotateOcp(envId: string) {
    setBusy(envId);
    const res = await rotateOcpIngestKey(envId);
    setBusy(null);
    if (!res.ok) return notify(`Couldn’t rotate ingest key. ${res.error}`, "error");
    setOcpEnvs((prev) => prev.map((e) => (e.id === envId ? res.data.environment : e)));
    setFreshKeys((prev) => ({ ...prev, [envId]: res.data.ingestKey }));
    notify("OCP write-only ingest key rotated — copy it now");
  }

  async function onDisableOcp(envId: string) {
    setBusy(envId);
    const res = await disableOcpIngestKey(envId);
    setBusy(null);
    if (!res.ok) return notify(`Couldn’t disable ingest key. ${res.error}`, "error");
    setOcpEnvs((prev) => prev.map((e) => (e.id === envId ? res.data.environment : e)));
    setFreshKeys((prev) => {
      const next = { ...prev };
      delete next[envId];
      return next;
    });
    notify("OCP ingest key disabled");
  }

  async function onRotateHandshake(envId: string) {
    setBusy(`hs:${envId}`);
    const res = await rotateOcpHandshakeSecret(envId);
    setBusy(null);
    if (!res.ok) return notify(`Couldn’t rotate handshake secret. ${res.error}`, "error");
    setOcpEnvs((prev) => prev.map((e) => (e.id === envId ? res.data.environment : e)));
    setFreshSecrets((prev) => ({ ...prev, [envId]: res.data.handshakeSecret }));
    notify("Handshake secret generated — copy it now");
  }

  async function onClearData(env: OcpEnvSummary) {
    const ok = window.confirm(
      `Clear all analytics data (sessions, raw events, rollups, heatmaps, AI hits, and custom events) for "${env.name} (${env.environment})"? This cannot be undone.`,
    );
    if (!ok) return;
    setBusy(`purge:${env.id}`);
    const res = await purgeOcpEnvironmentData(env.id, "all");
    setBusy(null);
    if (!res.ok) return notify(`Couldn’t clear data. ${res.error}`, "error");
    setOcpEnvs((prev) => prev.map((e) => (e.id === env.id ? res.data.environment : e)));
    notify("Environment analytics data cleared");
  }

  return (
    <section id="website-analytics" className="frame" aria-labelledby="website-analytics-settings-heading">
      <div className="frame__head">
        <h2 id="website-analytics-settings-heading" className="frame__title">
          Website observability &amp; OCP
        </h2>
      </div>
      <div className="portal-home__block stack">
        <p className="field__hint">
          Connect {businessName}’s websites using write-only <code>ocp_pub_*</code> browser keys —
          zero read or admin access, cookieless, and separate from your private lead webhook token.
        </p>

        {ocpEnvs.length > 0 && (
          <div className="stack">
            {ocpEnvs.map((env) => {
              const fresh = freshKeys[env.id];
              const freshSecret = freshSecrets[env.id];
              const ingestUrl = fresh
                ? `${window.location.origin}/api/ocp/v1/events/${fresh}`
                : null;
              const isEnabled = Boolean(fresh || env.ingestEnabled);
              return (
                <div key={env.id} className="ocp-cap-item stack">
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <div>
                      <strong>{env.name}</strong>{" "}
                      <span className="pill">{env.environment}</span>{" "}
                      <span className="pill">{env.healthStatus}</span>{" "}
                      <span className="pill">{env.strictOrigin ? "Origin locked" : "Open origin"}</span>{" "}
                      <span className="pill">
                        {env.lastHandshakeAt ? "Handshake verified" : "No handshake yet"}
                      </span>
                    </div>
                    <span className="field__hint" style={{ margin: 0 }}>
                      Site key: <code>{env.siteKey}</code>
                    </span>
                  </div>
                  {ingestUrl ? (
                    <div className="form__actions">
                      <input
                        type="text"
                        readOnly
                        value={ingestUrl}
                        aria-label={`${env.name} OCP ingest URL`}
                      />
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => {
                          void navigator.clipboard?.writeText(ingestUrl);
                          notify("Ingest URL copied");
                        }}
                      >
                        Copy ingest URL
                      </button>
                    </div>
                  ) : env.ingestEnabled ? (
                    <p className="field__hint" style={{ margin: 0 }}>
                      Active write-only key: <code>{env.ingestKeyPrefix ?? "ocp_pub_…"}</code> — rotate to reveal a new URL.
                    </p>
                  ) : null}
                  {freshSecret ? (
                    <div className="form__actions">
                      <input
                        type="text"
                        readOnly
                        value={freshSecret}
                        aria-label={`${env.name} OCP handshake secret`}
                      />
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => {
                          void navigator.clipboard?.writeText(freshSecret);
                          notify("Handshake secret copied");
                        }}
                      >
                        Copy handshake secret
                      </button>
                    </div>
                  ) : env.handshakeConfigured ? (
                    <p className="field__hint" style={{ margin: 0 }}>
                      Handshake secret: <code>{env.handshakeSecretPrefix ?? "ocp_hs_…"}</code> (server-side only).
                    </p>
                  ) : null}
                  <div className="form__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={busy === env.id}
                      onClick={() => void onRotateOcp(env.id)}
                    >
                      {busy === env.id ? "Working…" : isEnabled ? "Rotate key" : "Generate ingest key"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={busy === `hs:${env.id}`}
                      onClick={() => void onRotateHandshake(env.id)}
                    >
                      {busy === `hs:${env.id}`
                        ? "Working…"
                        : env.handshakeConfigured
                          ? "Rotate handshake secret"
                          : "Generate handshake secret"}
                    </button>
                    {isEnabled && (
                      <button
                        type="button"
                        className="btn btn--danger-ghost btn--sm"
                        disabled={busy === env.id}
                        onClick={() => void onDisableOcp(env.id)}
                      >
                        Disable ingest
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      disabled={busy === `purge:${env.id}`}
                      onClick={() => void onClearData(env)}
                    >
                      {busy === `purge:${env.id}` ? "Clearing…" : "Clear data"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div>
          <h3 className="analytics-col__title" style={{ marginBottom: 8 }}>
            Register website environment
          </h3>
          <RegisterOcpEnvironmentForm onCreated={() => void load()} />
        </div>

        <details style={{ marginTop: 8 }}>
          <summary className="field__hint" style={{ cursor: "pointer" }}>
            Legacy single-event collector URL (backwards compatibility)
          </summary>
          <div className="stack" style={{ marginTop: 10 }}>
            {collectorUrl ? (
              <>
                <div className="form__actions">
                  <input type="text" readOnly value={collectorUrl} aria-label="Website analytics collector URL" />
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(collectorUrl);
                      notify("Analytics URL copied");
                    }}
                  >
                    Copy URL
                  </button>
                </div>
                <div className="form__actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={busy === "legacy"}
                    onClick={() => void onRotateLegacy()}
                  >
                    {busy === "legacy" ? "Working…" : "Rotate key"}
                  </button>
                  <button
                    type="button"
                    className="btn btn--danger-ghost btn--sm"
                    disabled={busy === "legacy"}
                    onClick={() => void onDisableLegacy()}
                  >
                    Disable
                  </button>
                </div>
              </>
            ) : (
              <div className="form__actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busy === "legacy"}
                  onClick={() => void onRotateLegacy()}
                >
                  {busy === "legacy" ? "Enabling…" : "Generate legacy URL"}
                </button>
              </div>
            )}
          </div>
        </details>
      </div>
    </section>
  );
}
