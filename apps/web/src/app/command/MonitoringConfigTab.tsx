import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  deleteMonitoringCluster,
  getMonitoringClusters,
  getMonitoringConfig,
  saveMonitoringCluster,
  saveMonitoringConfig,
  type CommandCentreBusinessRow,
  type OcpBusinessCluster,
  type OcpMonitoringCadenceConfig,
  type OcpMonitoringConfig,
  type OcpSignalSeverity,
} from "../../lib/api";
import { Switch } from "../ui";
import { CADENCE_LABELS, SEVERITY_LABELS } from "./commandLabels";

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

export function MonitoringConfigTab({
  orgId,
  canManage,
  businesses,
  onNotify,
  onConfigChanged,
}: {
  orgId: string;
  canManage: boolean;
  businesses: CommandCentreBusinessRow[];
  onNotify: (message: string, tone?: "ok" | "error") => void;
  onConfigChanged: () => void;
}) {
  const [config, setConfig] = useState<OcpMonitoringConfig | null>(null);
  const [clusters, setClusters] = useState<OcpBusinessCluster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configSaved, setConfigSaved] = useState(false);

  // Cluster create form
  const [clusterName, setClusterName] = useState("");
  const [clusterSlug, setClusterSlug] = useState("");
  const [clusterDesc, setClusterDesc] = useState("");
  const [clusterMinCohort, setClusterMinCohort] = useState(3);
  const [clusterIndustries, setClusterIndustries] = useState("");
  const [clusterMarkets, setClusterMarkets] = useState("");
  const [clusterModels, setClusterModels] = useState("");
  const [clusterServices, setClusterServices] = useState("");
  const [clusterTags, setClusterTags] = useState("");
  const [clusterBizIds, setClusterBizIds] = useState<string[]>([]);
  const [savingCluster, setSavingCluster] = useState(false);
  const [deletingClusterId, setDeletingClusterId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [cfgRes, clRes] = await Promise.all([
      getMonitoringConfig({ scopeKind: "portfolio", scopeTargetId: orgId }),
      getMonitoringClusters(),
    ]);
    if (!cfgRes.ok) {
      setError(cfgRes.error);
    } else {
      setConfig(cfgRes.data.config);
    }
    if (clRes.ok) {
      setClusters(clRes.data.clusters);
    }
    setLoading(false);
  }, [orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  function updateCadence(idx: number, patch: Partial<OcpMonitoringCadenceConfig>) {
    setConfig((prev) => {
      if (!prev) return prev;
      const nextCadences = prev.cadences.map((c, i) => (i === idx ? { ...c, ...patch } : c));
      return { ...prev, cadences: nextCadences };
    });
    setConfigSaved(false);
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    if (!config || !canManage) return;
    setSavingConfig(true);
    setConfigSaved(false);
    const res = await saveMonitoringConfig({
      scopeKind: config.scopeKind,
      scopeTargetId: config.scopeTargetId,
      enabled: config.enabled,
      cadences: config.cadences,
      notificationPolicy: config.notificationPolicy,
      budget: config.budget,
    });
    setSavingConfig(false);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setConfig(res.data.config);
    setConfigSaved(true);
    onNotify("Monitoring configuration saved.", "ok");
    onConfigChanged();
  }

  async function handleCreateCluster(e: FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    const name = clusterName.trim();
    const slug = slugify(clusterSlug || name);
    if (!name || !slug) {
      onNotify("Cluster name is required.", "error");
      return;
    }
    setSavingCluster(true);
    const res = await saveMonitoringCluster({
      name,
      slug,
      ...(clusterDesc.trim() ? { description: clusterDesc.trim() } : {}),
      minCohortSize: Math.max(2, Math.min(100, Number(clusterMinCohort) || 3)),
      enabled: true,
      criteria: {
        ...(splitCsv(clusterIndustries).length ? { industries: splitCsv(clusterIndustries) } : {}),
        ...(splitCsv(clusterMarkets).length ? { geographicMarkets: splitCsv(clusterMarkets) } : {}),
        ...(splitCsv(clusterModels).length ? { businessModels: splitCsv(clusterModels) } : {}),
        ...(splitCsv(clusterServices).length ? { managedServices: splitCsv(clusterServices) } : {}),
        ...(splitCsv(clusterTags).length ? { tags: splitCsv(clusterTags) } : {}),
        ...(clusterBizIds.length ? { businessIds: clusterBizIds } : {}),
      },
    });
    setSavingCluster(false);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setClusters((prev) => {
      const exists = prev.some((c) => c.id === res.data.cluster.id);
      return exists
        ? prev.map((c) => (c.id === res.data.cluster.id ? res.data.cluster : c))
        : [...prev, res.data.cluster];
    });
    setClusterName("");
    setClusterSlug("");
    setClusterDesc("");
    setClusterMinCohort(3);
    setClusterIndustries("");
    setClusterMarkets("");
    setClusterModels("");
    setClusterServices("");
    setClusterTags("");
    setClusterBizIds([]);
    onNotify(`Cluster “${res.data.cluster.name}” saved.`, "ok");
    onConfigChanged();
  }

  async function handleDeleteCluster(cluster: OcpBusinessCluster) {
    if (!canManage) return;
    setDeletingClusterId(cluster.id);
    const res = await deleteMonitoringCluster(cluster.id);
    setDeletingClusterId(null);
    if (!res.ok) {
      onNotify(res.error, "error");
      return;
    }
    setClusters((prev) => prev.filter((c) => c.id !== cluster.id));
    onNotify(`Cluster “${cluster.name}” deleted.`, "ok");
    onConfigChanged();
  }

  function toggleClusterBiz(bizId: string) {
    setClusterBizIds((prev) =>
      prev.includes(bizId) ? prev.filter((id) => id !== bizId) : [...prev, bizId],
    );
  }

  if (loading && !config) {
    return (
      <div className="frame">
        <div className="frame__state">
          <span className="skeleton" style={{ width: "55%" }} />
        </div>
      </div>
    );
  }

  if (error) {
    return (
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
    );
  }

  return (
    <div className="ocp-stack">
      {!canManage && (
        <div className="ocp-honesty-callout cmd-flush-callout">
          Read-only view. Organisation owners and admins can edit monitoring thresholds, budgets,
          and business clusters.
        </div>
      )}

      {/* Organisation monitoring config */}
      {config && (
        <form className="ocp-stack" onSubmit={(e) => void handleSaveConfig(e)}>
          <section className="frame" aria-labelledby="cmd-cadences-heading">
            <div className="frame__head">
              <div>
                <h2 id="cmd-cadences-heading" className="frame__title">
                  Monitoring cadences &amp; thresholds
                </h2>
                <p className="field__hint" style={{ margin: "2px 0 0" }}>
                  Deterministic detectors evaluate each business on these schedules before triage.
                </p>
              </div>
              <Switch
                checked={config.enabled}
                disabled={!canManage}
                label="Enable portfolio monitoring"
                onChange={(next) => {
                  setConfig({ ...config, enabled: next });
                  setConfigSaved(false);
                }}
              />
            </div>

            <div className="cmd-cadence-list">
              {config.cadences.map((cad, idx) => (
                <div key={cad.cadence} className="ocp-subcard">
                  <div className="ocp-subcard__head">
                    <strong>{CADENCE_LABELS[cad.cadence]}</strong>
                    <Switch
                      checked={cad.enabled}
                      disabled={!canManage}
                      label={`Enable ${CADENCE_LABELS[cad.cadence]}`}
                      onChange={(next) => updateCadence(idx, { enabled: next })}
                    />
                  </div>
                  <div className="cmd-cfg-grid">
                    <label className="ocp-field">
                      <span>Interval (mins)</span>
                      <input
                        type="number"
                        min={5}
                        max={10080}
                        disabled={!canManage}
                        value={cad.intervalMinutes}
                        onChange={(e) =>
                          updateCadence(idx, {
                            intervalMinutes: Math.max(5, Number(e.target.value) || 5),
                          })
                        }
                      />
                    </label>
                    <label className="ocp-field">
                      <span>Window (days)</span>
                      <select
                        disabled={!canManage}
                        value={cad.windowDays}
                        onChange={(e) =>
                          updateCadence(idx, {
                            windowDays: Number(e.target.value) as 7 | 30 | 90,
                          })
                        }
                      >
                        <option value={7}>7 days</option>
                        <option value={30}>30 days</option>
                        <option value={90}>90 days</option>
                      </select>
                    </label>
                    <label className="ocp-field">
                      <span>Min sample size</span>
                      <input
                        type="number"
                        min={5}
                        max={10000}
                        disabled={!canManage}
                        value={cad.minSampleSize}
                        onChange={(e) =>
                          updateCadence(idx, {
                            minSampleSize: Math.max(5, Number(e.target.value) || 5),
                          })
                        }
                      />
                    </label>
                    <label className="ocp-field">
                      <span>Effect size (%)</span>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        disabled={!canManage}
                        value={cad.effectSizePct}
                        onChange={(e) =>
                          updateCadence(idx, {
                            effectSizePct: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                      />
                    </label>
                    <label className="ocp-field">
                      <span>Max freshness (mins)</span>
                      <input
                        type="number"
                        min={15}
                        max={10080}
                        disabled={!canManage}
                        value={cad.maxFreshnessMinutes}
                        onChange={(e) =>
                          updateCadence(idx, {
                            maxFreshnessMinutes: Math.max(15, Number(e.target.value) || 15),
                          })
                        }
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <div className="ocp-two-col">
            <section className="frame" aria-labelledby="cmd-notif-heading">
              <div className="frame__head">
                <h2 id="cmd-notif-heading" className="frame__title">
                  Notification policy
                </h2>
              </div>
              <div className="cmd-form-pad">
                <div className="cmd-cfg-grid cmd-cfg-grid--2">
                  <label className="ocp-field">
                    <span>Urgent threshold</span>
                    <select
                      disabled={!canManage}
                      value={config.notificationPolicy.urgentSeverityThreshold}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          notificationPolicy: {
                            ...config.notificationPolicy,
                            urgentSeverityThreshold: e.target.value as OcpSignalSeverity,
                          },
                        });
                        setConfigSaved(false);
                      }}
                    >
                      {(Object.keys(SEVERITY_LABELS) as OcpSignalSeverity[]).map((sev) => (
                        <option key={sev} value={sev}>
                          {SEVERITY_LABELS[sev]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ocp-field">
                    <span>Cooldown (mins)</span>
                    <input
                      type="number"
                      min={0}
                      max={10080}
                      disabled={!canManage}
                      value={config.notificationPolicy.cooldownMinutes}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          notificationPolicy: {
                            ...config.notificationPolicy,
                            cooldownMinutes: Math.max(0, Number(e.target.value) || 0),
                          },
                        });
                        setConfigSaved(false);
                      }}
                    />
                  </label>
                  <label className="ocp-field">
                    <span>Max alerts / day</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      disabled={!canManage}
                      value={config.notificationPolicy.maxAlertsPerDay}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          notificationPolicy: {
                            ...config.notificationPolicy,
                            maxAlertsPerDay: Math.max(1, Number(e.target.value) || 1),
                          },
                        });
                        setConfigSaved(false);
                      }}
                    />
                  </label>
                </div>

                <label className="ocp-check-inline" style={{ marginTop: 10 }}>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={config.notificationPolicy.suppressInsufficientEvidence}
                    onChange={(e) => {
                      setConfig({
                        ...config,
                        notificationPolicy: {
                          ...config.notificationPolicy,
                          suppressInsufficientEvidence: e.target.checked,
                        },
                      });
                      setConfigSaved(false);
                    }}
                  />
                  <span>Suppress alerts with insufficient evidence</span>
                </label>

                <label className="ocp-check-inline" style={{ marginTop: 6 }}>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={config.notificationPolicy.digestEnabled}
                    onChange={(e) => {
                      setConfig({
                        ...config,
                        notificationPolicy: {
                          ...config.notificationPolicy,
                          digestEnabled: e.target.checked,
                        },
                      });
                      setConfigSaved(false);
                    }}
                  />
                  <span>Enable daily &amp; weekly attention digest</span>
                </label>
              </div>
            </section>

            <section className="frame" aria-labelledby="cmd-limits-heading">
              <div className="frame__head">
                <h2 id="cmd-limits-heading" className="frame__title">
                  Inference budget &amp; cache
                </h2>
              </div>
              <div className="cmd-form-pad">
                <div className="cmd-cfg-grid cmd-cfg-grid--2">
                  <label className="ocp-field">
                    <span>Daily model call limit</span>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      disabled={!canManage}
                      value={config.budget.dailyModelCallLimit}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          budget: {
                            ...config.budget,
                            dailyModelCallLimit: Math.max(0, Number(e.target.value) || 0),
                          },
                        });
                        setConfigSaved(false);
                      }}
                    />
                  </label>
                  <label className="ocp-field">
                    <span>Daily token limit</span>
                    <input
                      type="number"
                      min={0}
                      max={5000000}
                      disabled={!canManage}
                      value={config.budget.dailyTokenLimit}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          budget: {
                            ...config.budget,
                            dailyTokenLimit: Math.max(0, Number(e.target.value) || 0),
                          },
                        });
                        setConfigSaved(false);
                      }}
                    />
                  </label>
                  <label className="ocp-field">
                    <span>Daily cost limit (micro-USD)</span>
                    <input
                      type="number"
                      min={0}
                      max={100000000}
                      disabled={!canManage}
                      value={config.budget.dailyCostMicroUsdLimit}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          budget: {
                            ...config.budget,
                            dailyCostMicroUsdLimit: Math.max(0, Number(e.target.value) || 0),
                          },
                        });
                        setConfigSaved(false);
                      }}
                    />
                  </label>
                  <label className="ocp-field">
                    <span>Max concurrency</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      disabled={!canManage}
                      value={config.budget.maxConcurrency}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          budget: {
                            ...config.budget,
                            maxConcurrency: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                          },
                        });
                        setConfigSaved(false);
                      }}
                    />
                  </label>
                  <label className="ocp-field">
                    <span>Cache TTL (mins)</span>
                    <input
                      type="number"
                      min={5}
                      max={10080}
                      disabled={!canManage}
                      value={config.budget.cacheTtlMinutes}
                      onChange={(e) => {
                        setConfig({
                          ...config,
                          budget: {
                            ...config.budget,
                            cacheTtlMinutes: Math.max(5, Number(e.target.value) || 5),
                          },
                        });
                        setConfigSaved(false);
                      }}
                    />
                  </label>
                </div>
              </div>
            </section>
          </div>

          {canManage && (
            <div className="ocp-form-actions">
              <button type="submit" className="btn btn--primary" disabled={savingConfig}>
                {savingConfig ? "Saving…" : "Save monitoring config"}
              </button>
              {configSaved && <span className="ocp-save-ok">Configuration saved.</span>}
            </div>
          )}
        </form>
      )}

      {/* Business clusters manager */}
      <section className="frame" aria-labelledby="cmd-clusters-heading">
        <div className="frame__head">
          <h2 id="cmd-clusters-heading" className="frame__title">
            Business clusters
          </h2>
          <span className="pill">{clusters.length}</span>
        </div>

        {clusters.length === 0 ? (
          <p className="ocp-pad cmd-muted">
            No clusters configured yet. Clusters let you detect cohort patterns across similar
            businesses.
          </p>
        ) : (
          <div className="ocp-card-grid">
            {clusters.map((cl) => (
              <article key={cl.id} className="ocp-subcard">
                <div className="ocp-subcard__head">
                  <div>
                    <strong>{cl.name}</strong>
                    <div className="ocp-row-sub">
                      <span className="cmd-mono">{cl.slug}</span>
                      <span>·</span>
                      <span>min cohort {cl.minCohortSize}</span>
                    </div>
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={deletingClusterId === cl.id}
                      onClick={() => void handleDeleteCluster(cl)}
                    >
                      {deletingClusterId === cl.id ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </div>
                {cl.description && <p className="cmd-card-desc">{cl.description}</p>}
                <div className="ocp-tag-wrap" style={{ marginTop: 8 }}>
                  {(cl.criteria.industries ?? []).map((x) => (
                    <span key={`ind-${x}`} className="ocp-tag">
                      Industry: {x}
                    </span>
                  ))}
                  {(cl.criteria.geographicMarkets ?? []).map((x) => (
                    <span key={`geo-${x}`} className="ocp-tag">
                      Market: {x}
                    </span>
                  ))}
                  {(cl.criteria.businessModels ?? []).map((x) => (
                    <span key={`mod-${x}`} className="ocp-tag">
                      Model: {x}
                    </span>
                  ))}
                  {(cl.criteria.tags ?? []).map((x) => (
                    <span key={`tag-${x}`} className="ocp-tag">
                      Tag: {x}
                    </span>
                  ))}
                  {(cl.criteria.businessIds ?? []).length > 0 && (
                    <span className="ocp-tag">
                      {cl.criteria.businessIds!.length} pinned businesses
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}

        {canManage && (
          <form className="cmd-cluster-form" onSubmit={(e) => void handleCreateCluster(e)}>
            <div className="ocp-micro-label">Create business cluster</div>
            <div className="cmd-cfg-grid">
              <label className="ocp-field">
                <span>Cluster name</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. Regional repair shops"
                  value={clusterName}
                  onChange={(e) => {
                    setClusterName(e.target.value);
                    if (!clusterSlug) setClusterSlug(slugify(e.target.value));
                  }}
                />
              </label>
              <label className="ocp-field">
                <span>Slug</span>
                <input
                  type="text"
                  required
                  placeholder="regional-repair-shops"
                  value={clusterSlug}
                  onChange={(e) => setClusterSlug(e.target.value)}
                />
              </label>
              <label className="ocp-field">
                <span>Min cohort size</span>
                <input
                  type="number"
                  min={2}
                  max={100}
                  value={clusterMinCohort}
                  onChange={(e) => setClusterMinCohort(Number(e.target.value) || 3)}
                />
              </label>
              <label className="ocp-field">
                <span>Industries (comma-separated)</span>
                <input
                  type="text"
                  placeholder="repair, hospitality"
                  value={clusterIndustries}
                  onChange={(e) => setClusterIndustries(e.target.value)}
                />
              </label>
              <label className="ocp-field">
                <span>Markets (comma-separated)</span>
                <input
                  type="text"
                  placeholder="AU-QLD, AU-NSW"
                  value={clusterMarkets}
                  onChange={(e) => setClusterMarkets(e.target.value)}
                />
              </label>
              <label className="ocp-field">
                <span>Business models</span>
                <input
                  type="text"
                  placeholder="service, software"
                  value={clusterModels}
                  onChange={(e) => setClusterModels(e.target.value)}
                />
              </label>
              <label className="ocp-field">
                <span>Managed services</span>
                <input
                  type="text"
                  placeholder="seo, paid-search"
                  value={clusterServices}
                  onChange={(e) => setClusterServices(e.target.value)}
                />
              </label>
              <label className="ocp-field">
                <span>Tags</span>
                <input
                  type="text"
                  placeholder="priority, franchise"
                  value={clusterTags}
                  onChange={(e) => setClusterTags(e.target.value)}
                />
              </label>
            </div>

            <label className="ocp-field" style={{ marginTop: 10 }}>
              <span>Description (optional)</span>
              <input
                type="text"
                placeholder="Shared cohort criteria for cross-business pattern detection"
                value={clusterDesc}
                onChange={(e) => setClusterDesc(e.target.value)}
              />
            </label>

            {businesses.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="field__hint" style={{ marginBottom: 6 }}>
                  Pin specific businesses (optional):
                </div>
                <div className="cmd-biz-picker">
                  {businesses.map((biz) => (
                    <label key={biz.id} className="ocp-check-inline">
                      <input
                        type="checkbox"
                        checked={clusterBizIds.includes(biz.id)}
                        onChange={() => toggleClusterBiz(biz.id)}
                      />
                      <span>{biz.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="ocp-form-actions" style={{ marginTop: 12 }}>
              <button type="submit" className="btn btn--primary btn--sm" disabled={savingCluster}>
                {savingCluster ? "Saving cluster…" : "Save cluster"}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
