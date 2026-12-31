import type {
  CommandCentreSnapshot,
  OcpSignalRecord,
} from "../../lib/api";
import { fmtShortDate } from "../ocp/formatters";
import {
  BUSINESS_STATUS_LABELS,
  CATEGORY_LABELS,
  DIRECTION_LABELS,
  LIFECYCLE_LABELS,
  SEVERITY_LABELS,
  isBlueprintCoverageGap,
  stripDeterministicPrefix,
} from "./commandLabels";

export function PortfolioOverviewTab({
  data,
  businessNameMap,
  pendingDecisionsCount,
  runningExperimentsCount,
  onOpenSignal,
  onOpenBusiness,
  onSwitchTab,
}: {
  data: CommandCentreSnapshot;
  businessNameMap: Map<string, string>;
  pendingDecisionsCount?: number;
  runningExperimentsCount?: number;
  onOpenSignal: (signal: OcpSignalRecord) => void;
  onOpenBusiness: (businessId: string) => void;
  onSwitchTab: (tab: "findings" | "investigations" | "decisions" | "experiments") => void;
}) {
  const { summary, businesses, urgentFindings, groupedIssues, emergingTrends } = data;
  const attentionCount = businesses.filter((b) => b.status === "attention").length;
  const visibleTrends = emergingTrends.filter((s) => !isBlueprintCoverageGap(s));
  const coverageGapCount = emergingTrends.length - visibleTrends.length;

  return (
    <div className="ocp-stack">
      {/* Portfolio health strip */}
      <dl className="kpis cmd-health-strip" aria-label="Portfolio health summary">
        <div className="kpi cmd-kpi--normal">
          <dt>Operating normally</dt>
          <dd className="num">{summary.operatingNormallyCount}</dd>
        </div>
        <div className="kpi cmd-kpi--attention">
          <dt>Attention</dt>
          <dd className="num">{attentionCount}</dd>
        </div>
        <div className="kpi cmd-kpi--investigation">
          <dt>Investigating</dt>
          <dd className="num">{summary.requiringInvestigationCount}</dd>
        </div>
        <div className="kpi cmd-kpi--urgent">
          <dt>Urgent</dt>
          <dd className="num">{summary.urgentCount}</dd>
        </div>
        <div className="kpi">
          <dt>Grouped issues</dt>
          <dd className="num">{summary.groupedIssueCount}</dd>
        </div>
        <div className="kpi">
          <dt>Queued investigations</dt>
          <dd className="num">{summary.queuedInvestigationsCount}</dd>
        </div>
      </dl>

      {(pendingDecisionsCount !== undefined || runningExperimentsCount !== undefined) && (
        <div className="cmd-lifecycle-strip" aria-label="Lifecycle summary">
          {pendingDecisionsCount !== undefined && (
            <button
              type="button"
              className="cmd-lifecycle-chip"
              onClick={() => onSwitchTab("decisions")}
            >
              <span>Pending decisions</span>
              <strong className="num">{pendingDecisionsCount}</strong>
            </button>
          )}
          {runningExperimentsCount !== undefined && (
            <button
              type="button"
              className="cmd-lifecycle-chip"
              onClick={() => onSwitchTab("experiments")}
            >
              <span>Running experiments</span>
              <strong className="num">{runningExperimentsCount}</strong>
            </button>
          )}
        </div>
      )}

      {/* Urgent findings + Grouped issues */}
      <div className="ocp-two-col">
        <section className="frame" aria-labelledby="cmd-urgent-heading">
          <div className="frame__head">
            <h2 id="cmd-urgent-heading" className="frame__title">
              Urgent findings
            </h2>
            <button
              type="button"
              className="link-btn"
              onClick={() => onSwitchTab("findings")}
            >
              All findings ({summary.openSignalsCount})
            </button>
          </div>
          {urgentFindings.length === 0 ? (
            <div className="frame__state">
              <p className="frame__state-title">Portfolio calm</p>
              <p>No urgent or critical signals currently require immediate attention.</p>
            </div>
          ) : (
            <ul className="cmd-finding-list">
              {urgentFindings.map((sig) => (
                <li key={sig.id}>
                  <button
                    type="button"
                    className="cmd-finding-btn"
                    onClick={() => onOpenSignal(sig)}
                  >
                    <div className="cmd-finding-btn__top">
                      <span className={`pill cmd-sev cmd-sev--${sig.severity}`}>
                        {SEVERITY_LABELS[sig.severity]}
                      </span>
                      <span className="pill cmd-status">{LIFECYCLE_LABELS[sig.status]}</span>
                      <span className="cmd-muted num">P{Math.round(sig.priorityScore)}</span>
                    </div>
                    <strong className="cmd-finding-btn__title">{sig.title}</strong>
                    <p className="cmd-finding-btn__desc">
                      {(() => {
                        const clean = stripDeterministicPrefix(sig.summary);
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
                    <div className="cmd-finding-btn__meta">
                      <span>
                        {sig.businessId
                          ? businessNameMap.get(sig.businessId) ?? sig.businessId
                          : "Portfolio"}
                      </span>
                      <span>·</span>
                      <span>{CATEGORY_LABELS[sig.category]}</span>
                      <span>·</span>
                      <span>{fmtShortDate(sig.lastSeenAt)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="frame" aria-labelledby="cmd-groups-heading">
          <div className="frame__head">
            <h2 id="cmd-groups-heading" className="frame__title">
              Grouped cross-business issues
            </h2>
            <span className="pill">{groupedIssues.length} active</span>
          </div>
          {groupedIssues.length === 0 ? (
            <div className="frame__state">
              <p className="frame__state-title">No correlated clusters</p>
              <p>Cross-business issues appear automatically when multiple sites share a signal.</p>
            </div>
          ) : (
            <div className="cmd-group-stack">
              {groupedIssues.map((group) => (
                <article key={group.id} className="ocp-subcard">
                  <div className="ocp-subcard__head">
                    <div className="cmd-finding-btn__top">
                      <span className={`pill cmd-sev cmd-sev--${group.severity}`}>
                        {SEVERITY_LABELS[group.severity]}
                      </span>
                      <span className="pill">{CATEGORY_LABELS[group.category]}</span>
                    </div>
                    <span className="cmd-muted num">
                      {group.memberCount} signals · P{Math.round(group.priorityScore)}
                    </span>
                  </div>
                  <h3 className="cmd-card-title">{group.title}</h3>
                  <p className="cmd-card-desc">{group.summary}</p>
                  <div className="ocp-tag-wrap" style={{ marginTop: 8 }}>
                    {group.affectedBusinessNames.map((name, idx) => (
                      <span key={group.affectedBusinessIds[idx] ?? name} className="ocp-tag">
                        {name}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Emerging positive & portfolio trends */}
      <section className="frame" aria-labelledby="cmd-trends-heading">
        <div className="frame__head">
          <h2 id="cmd-trends-heading" className="frame__title">
            Emerging positive &amp; portfolio trends
          </h2>
          <span className="pill">{visibleTrends.length}</span>
        </div>
        {coverageGapCount > 0 && (
          <div className="cmd-coverage-card" style={{ margin: "0 12px 12px" }} role="note">
            <div className="cmd-coverage-card__main">
              <strong>Blueprint coverage onboarding</strong>
              <span className="cmd-muted">
                {coverageGapCount} repeated coverage{" "}
                {coverageGapCount === 1 ? "notice is" : "notices are"} grouped under Findings &amp;
                Groups.
              </span>
            </div>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => onSwitchTab("findings")}>
              Review
            </button>
          </div>
        )}
        {visibleTrends.length === 0 ? (
          <p className="ocp-pad cmd-muted">
            No emerging positive or portfolio-level trends detected in the current window yet.
          </p>
        ) : (
          <div className="ocp-card-grid">
            {visibleTrends.map((sig) => (
              <button
                key={sig.id}
                type="button"
                className="ocp-subcard cmd-card-clickable"
                onClick={() => onOpenSignal(sig)}
              >
                <div className="ocp-subcard__head">
                  <span
                    className={`pill ${
                      sig.direction === "positive" ? "cmd-dir--positive" : ""
                    }`}
                  >
                    {DIRECTION_LABELS[sig.direction]}
                  </span>
                  <span className="cmd-muted">{CATEGORY_LABELS[sig.category]}</span>
                </div>
                <h3 className="cmd-card-title">{sig.title}</h3>
                <p className="cmd-card-desc">{sig.summary}</p>
                <div className="cmd-finding-btn__meta" style={{ marginTop: 8 }}>
                  <span>
                    {sig.businessId
                      ? businessNameMap.get(sig.businessId) ?? sig.businessId
                      : "Portfolio-wide"}
                  </span>
                  <span>·</span>
                  <span>{fmtShortDate(sig.lastSeenAt)}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Business directory */}
      <section className="frame" aria-labelledby="cmd-biz-dir-heading">
        <div className="frame__head">
          <h2 id="cmd-biz-dir-heading" className="frame__title">
            Business directory
          </h2>
          <span className="cmd-muted">Click a business to open its Website observability</span>
        </div>
        {businesses.length === 0 ? (
          <div className="frame__state">
            <p>No businesses available in this organisation scope.</p>
          </div>
        ) : (
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Status</th>
                <th className="num">Open signals</th>
                <th>Highest severity</th>
                <th>Top signal</th>
              </tr>
            </thead>
            <tbody>
              {businesses.map((biz) => (
                <tr key={biz.id} className="cmd-biz-row">
                  <td>
                    <button
                      type="button"
                      className="cmd-biz-link"
                      onClick={() => onOpenBusiness(biz.id)}
                    >
                      {biz.name}
                    </button>
                  </td>
                  <td data-label="Status">
                    <span className={`pill cmd-biz-status cmd-biz-status--${biz.status}`}>
                      {BUSINESS_STATUS_LABELS[biz.status]}
                    </span>
                  </td>
                  <td className="num" data-label="Open signals">
                    {biz.openSignalsCount}
                  </td>
                  <td data-label="Highest severity">
                    {biz.highestSeverity ? (
                      <span className={`pill cmd-sev cmd-sev--${biz.highestSeverity}`}>
                        {SEVERITY_LABELS[biz.highestSeverity]}
                      </span>
                    ) : (
                      <span className="cmd-muted">—</span>
                    )}
                  </td>
                  <td data-label="Top signal">
                    {biz.topSignalTitle ?? <span className="cmd-muted">Operating normally</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
