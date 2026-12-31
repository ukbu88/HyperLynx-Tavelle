import { useCallback, useEffect, useState } from "react";
import {
  getMonitoringDigest,
  getMonitoringJobs,
  getMonitoringUsage,
  type CommandCentreBusinessRow,
  type MonitoringUsageResponse,
  type OcpAttentionDigest,
  type OcpMonitoringJob,
} from "../../lib/api";
import { fmtDateTime, fmtShortDate } from "../ocp/formatters";
import { SegmentedControl } from "../ui";
import {
  CADENCE_LABELS,
  JOB_STATUS_LABELS,
  SEVERITY_LABELS,
  fmtUsdFromMicro,
} from "./commandLabels";
import { MonitoringConfigTab } from "./MonitoringConfigTab";
import { ProvidersConfigSection } from "./ProvidersConfigSection";

function BudgetMeter({
  label,
  used,
  limit,
  format,
}: {
  label: string;
  used: number;
  limit: number;
  format: (n: number) => string;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const tone =
    limit <= 0 ? "" : pct >= 95 ? "cmd-meter__fill--danger" : pct >= 75 ? "cmd-meter__fill--warn" : "";
  return (
    <div className="cmd-meter">
      <div className="cmd-meter__meta">
        <span>{label}</span>
        <span className="num">
          <strong>{format(used)}</strong> / {limit > 0 ? format(limit) : "unlimited"}
        </span>
      </div>
      <div className="ocp-funnel__track" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={Math.max(limit, used, 1)}>
        <div className={`ocp-funnel__fill ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function JobsAndBudgetsTab({
  initialDigest,
  refreshKey,
  orgId,
  canManage,
  businesses,
  onNotify,
  onConfigChanged,
}: {
  initialDigest: OcpAttentionDigest | null;
  refreshKey: number;
  orgId: string;
  canManage: boolean;
  businesses: CommandCentreBusinessRow[];
  onNotify: (message: string, tone?: "ok" | "error") => void;
  onConfigChanged: () => void;
}) {
  const [digestKind, setDigestKind] = useState<"daily" | "weekly">("daily");
  const [digest, setDigest] = useState<OcpAttentionDigest | null>(initialDigest);
  const [digestLoading, setDigestLoading] = useState(false);

  const [usage, setUsage] = useState<MonitoringUsageResponse | null>(null);
  const [jobs, setJobs] = useState<OcpMonitoringJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showMonitoringConfig, setShowMonitoringConfig] = useState(false);

  const loadJobsAndUsage = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [usageRes, jobsRes] = await Promise.all([
      getMonitoringUsage(1),
      getMonitoringJobs(50),
    ]);
    if (!usageRes.ok) {
      setError(usageRes.error);
    } else {
      setUsage(usageRes.data);
    }
    if (jobsRes.ok) {
      setJobs(jobsRes.data.jobs);
    }
    setLoading(false);
  }, []);

  const loadDigest = useCallback(async (kind: "daily" | "weekly") => {
    setDigestLoading(true);
    const res = await getMonitoringDigest(kind);
    if (res.ok) {
      setDigest(res.data.digest);
    }
    setDigestLoading(false);
  }, []);

  useEffect(() => {
    void loadJobsAndUsage();
  }, [loadJobsAndUsage, refreshKey]);

  useEffect(() => {
    void loadDigest(digestKind);
  }, [digestKind, loadDigest, refreshKey]);

  const budget = usage?.budget;
  const totals = usage?.totals;

  return (
    <div className="ocp-stack">
      {/* AI & Research Providers (non-secret policy) */}
      <ProvidersConfigSection
        canManage={canManage}
        refreshKey={refreshKey}
        onNotify={onNotify}
      />

      {/* Daily / Weekly Attention Digest */}
      <section className="frame" aria-labelledby="cmd-digest-heading">
        <div className="frame__head">
          <h2 id="cmd-digest-heading" className="frame__title">
            Attention digest
          </h2>
          <SegmentedControl
            label="Digest period"
            value={digestKind}
            options={[
              { value: "daily", label: "Daily" },
              { value: "weekly", label: "Weekly" },
            ]}
            onChange={(v) => setDigestKind(v)}
          />
        </div>
        {digestLoading && !digest ? (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "60%" }} />
          </div>
        ) : digest ? (
          <div className={digestLoading ? "cmd-digest-body ocp-panel--busy" : "cmd-digest-body"}>
            <div className="cmd-drawer__meta" style={{ marginBottom: 8 }}>
              <span className="pill">
                {fmtShortDate(digest.periodFrom)} – {fmtShortDate(digest.periodTo)}
              </span>
              <span className="cmd-muted">
                {digest.newSignalsCount} new · {digest.ongoingSignalsCount} ongoing ·{" "}
                {digest.resolvedSignalsCount} resolved
              </span>
              <span className="cmd-muted">
                {digest.urgentCount} urgent · {digest.groupedIssueCount} grouped
              </span>
            </div>
            <p className="cmd-digest-text">{digest.summaryText}</p>
            {digest.topFindings.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div className="ocp-micro-label">Top findings in digest</div>
                <ul className="cmd-digest-list">
                  {digest.topFindings.map((f) => (
                    <li key={f.id}>
                      <span className={`pill cmd-sev cmd-sev--${f.severity}`}>
                        {SEVERITY_LABELS[f.severity]}
                      </span>
                      <span>{f.title}</span>
                      <span className="cmd-muted num">P{Math.round(f.priorityScore)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {digest.dataQualityNotes.length > 0 && (
              <div className="ocp-honesty-callout cmd-flush-callout" style={{ marginTop: 12 }}>
                <div className="ocp-micro-label">Data quality notes</div>
                <ul className="ocp-bullet-list">
                  {digest.dataQualityNotes.map((n, idx) => (
                    <li key={idx}>{n}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="frame__state">
            <p>Digest preview unavailable.</p>
          </div>
        )}
      </section>

      {/* Daily Inference Budget & Usage */}
      <section className="frame" aria-labelledby="cmd-budget-heading">
        <div className="frame__head">
          <h2 id="cmd-budget-heading" className="frame__title">
            Daily inference budget &amp; efficiency
          </h2>
          {usage && <span className="cmd-muted">Since {usage.sinceDay}</span>}
        </div>
        {error && (
          <div className="frame__state">
            <p className="form__error" role="alert">
              {error}
            </p>
          </div>
        )}
        {loading && !usage && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "55%" }} />
          </div>
        )}
        {budget && totals && (
          <div className="cmd-budget-body">
            <div className="cmd-meter-grid">
              <BudgetMeter
                label="Model calls"
                used={totals.modelCalls}
                limit={budget.dailyModelCallLimit}
                format={(n) => n.toLocaleString()}
              />
              <BudgetMeter
                label="Tokens used"
                used={totals.tokensUsed}
                limit={budget.dailyTokenLimit}
                format={(n) => n.toLocaleString()}
              />
              <BudgetMeter
                label="Estimated cost"
                used={totals.estimatedCostMicroUsd}
                limit={budget.dailyCostMicroUsdLimit}
                format={fmtUsdFromMicro}
              />
            </div>

            <dl className="kpis cmd-efficiency-strip">
              <div className="kpi">
                <dt>Cache hits</dt>
                <dd className="num">{totals.cacheHits.toLocaleString()}</dd>
              </div>
              <div className="kpi">
                <dt>Deterministic skips</dt>
                <dd className="num">{totals.deterministicSkips.toLocaleString()}</dd>
              </div>
              <div className="kpi">
                <dt>Fallback calls</dt>
                <dd className="num">{totals.fallbackCalls.toLocaleString()}</dd>
              </div>
              <div className="kpi">
                <dt>Budget-blocked calls</dt>
                <dd className="num">{totals.budgetBlockedCalls.toLocaleString()}</dd>
              </div>
            </dl>
          </div>
        )}
      </section>

      {/* Recent Background Monitoring Jobs */}
      <section className="frame" aria-labelledby="cmd-jobs-heading">
        <div className="frame__head">
          <h2 id="cmd-jobs-heading" className="frame__title">
            Recent monitoring jobs
          </h2>
          <span className="pill">{jobs.length}</span>
        </div>
        {!loading && jobs.length === 0 ? (
          <div className="frame__state">
            <p className="frame__state-title">No monitoring jobs recorded yet</p>
            <p>Trigger a sweep or wait for the scheduled cron run to populate job telemetry.</p>
          </div>
        ) : (
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Cadence</th>
                <th>Status</th>
                <th className="num">Attempts</th>
                <th className="num">Checkpoints</th>
                <th className="num">Checks</th>
                <th className="num">Signals</th>
                <th className="num">Model calls</th>
                <th>Finished</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id}>
                  <td>
                    <div>{CADENCE_LABELS[job.cadence]}</div>
                    <div className="ocp-row-sub">
                      <span>{job.scopeKind}</span>
                      {job.errorMessage && (
                        <span className="ocp-err-count">{job.errorMessage}</span>
                      )}
                    </div>
                  </td>
                  <td data-label="Status">
                    <span className={`pill cmd-job cmd-job--${job.status}`}>
                      {JOB_STATUS_LABELS[job.status]}
                    </span>
                  </td>
                  <td className="num" data-label="Attempts">
                    {job.attempts}/{job.maxAttempts}
                  </td>
                  <td className="num" data-label="Checkpoints">
                    {job.checkpoint.completedBusinessIds.length}
                  </td>
                  <td className="num" data-label="Checks">
                    {job.checksRun}
                  </td>
                  <td className="num" data-label="Signals">
                    {job.signalsDetected}
                  </td>
                  <td className="num" data-label="Model calls">
                    {job.modelCalls}
                    {job.cacheHits > 0 ? (
                      <span className="cmd-muted"> ({job.cacheHits} cached)</span>
                    ) : null}
                  </td>
                  <td data-label="Finished">
                    {job.finishedAt ? fmtDateTime(job.finishedAt) : fmtDateTime(job.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Monitoring Cadences & Clusters Configuration (collapsible) */}
      <section className="frame" aria-labelledby="cmd-mon-cfg-heading">
        <div className="frame__head">
          <div>
            <h2 id="cmd-mon-cfg-heading" className="frame__title">
              Monitoring cadences &amp; business clusters
            </h2>
            <p className="cmd-muted" style={{ margin: "2px 0 0" }}>
              Configure sweep schedules, inference budget caps, and cluster groupings.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setShowMonitoringConfig((v) => !v)}
          >
            {showMonitoringConfig ? "Hide configuration" : "Configure monitoring"}
          </button>
        </div>
        {showMonitoringConfig && (
          <div style={{ padding: "0 16px 16px" }}>
            <MonitoringConfigTab
              orgId={orgId}
              canManage={canManage}
              businesses={businesses}
              onNotify={onNotify}
              onConfigChanged={onConfigChanged}
            />
          </div>
        )}
      </section>
    </div>
  );
}
