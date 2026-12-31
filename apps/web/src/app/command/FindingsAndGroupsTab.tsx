import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getSignalGroups,
  getSignals,
  type CommandCentreBusinessRow,
  type OcpSignalCategory,
  type OcpSignalGroup,
  type OcpSignalLifecycleStatus,
  type OcpSignalRecord,
  type OcpSignalSeverity,
} from "../../lib/api";
import { fmtShortDate } from "../ocp/formatters";
import {
  CATEGORY_LABELS,
  DIRECTION_LABELS,
  LIFECYCLE_LABELS,
  SEVERITY_LABELS,
  isBlueprintCoverageGap,
  stripDeterministicPrefix,
} from "./commandLabels";

export function FindingsAndGroupsTab({
  businesses,
  businessNameMap,
  refreshKey,
  onOpenSignal,
}: {
  businesses: CommandCentreBusinessRow[];
  businessNameMap: Map<string, string>;
  refreshKey: number;
  onOpenSignal: (signal: OcpSignalRecord) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<OcpSignalLifecycleStatus | "">("");
  const [severityFilter, setSeverityFilter] = useState<OcpSignalSeverity | "">("");
  const [categoryFilter, setCategoryFilter] = useState<OcpSignalCategory | "">("");
  const [businessFilter, setBusinessFilter] = useState("");

  const [signals, setSignals] = useState<OcpSignalRecord[]>([]);
  const [groups, setGroups] = useState<OcpSignalGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [coverageExpanded, setCoverageExpanded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [sigRes, grpRes] = await Promise.all([
      getSignals({
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(severityFilter ? { severity: severityFilter } : {}),
        ...(categoryFilter ? { category: categoryFilter } : {}),
        ...(businessFilter ? { businessId: businessFilter } : {}),
        limit: 200,
      }),
      getSignalGroups({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 100,
      }),
    ]);

    if (!sigRes.ok) {
      setError(sigRes.error);
    } else {
      setSignals(sigRes.data.signals);
    }
    if (grpRes.ok) {
      setGroups(grpRes.data.groups);
    }
    setLoading(false);
  }, [statusFilter, severityFilter, categoryFilter, businessFilter]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  function clearFilters() {
    setStatusFilter("");
    setSeverityFilter("");
    setCategoryFilter("");
    setBusinessFilter("");
  }

  const hasFilters = Boolean(statusFilter || severityFilter || categoryFilter || businessFilter);
  const groupCoverageGaps = categoryFilter !== "instrumentation_gap";

  const { coverageGapSignals, actionableSignals, affectedCoverageSites } = useMemo(() => {
    if (!groupCoverageGaps) {
      return {
        coverageGapSignals: [] as OcpSignalRecord[],
        actionableSignals: signals,
        affectedCoverageSites: [] as string[],
      };
    }
    const gaps: OcpSignalRecord[] = [];
    const rest: OcpSignalRecord[] = [];
    const siteSet = new Set<string>();
    for (const sig of signals) {
      if (isBlueprintCoverageGap(sig)) {
        gaps.push(sig);
        const name = sig.businessId
          ? businessNameMap.get(sig.businessId) ?? sig.businessId
          : "Portfolio";
        siteSet.add(name);
      } else {
        rest.push(sig);
      }
    }
    return {
      coverageGapSignals: gaps,
      actionableSignals: rest,
      affectedCoverageSites: Array.from(siteSet),
    };
  }, [signals, groupCoverageGaps, businessNameMap]);

  return (
    <div className="ocp-stack">
      {/* Grouped cross-business issues */}
      <section className="frame" aria-labelledby="cmd-all-groups-heading">
        <div className="frame__head">
          <h2 id="cmd-all-groups-heading" className="frame__title">
            Grouped cross-business issues
          </h2>
          <span className="pill">{groups.length}</span>
        </div>
        {groups.length === 0 ? (
          <p className="ocp-pad cmd-muted">
            No grouped cross-business issues match the current filter.
          </p>
        ) : (
          <div className="ocp-card-grid">
            {groups.map((grp) => (
              <article key={grp.id} className="ocp-subcard">
                <div className="ocp-subcard__head">
                  <div className="cmd-finding-btn__top">
                    <span className={`pill cmd-sev cmd-sev--${grp.severity}`}>
                      {SEVERITY_LABELS[grp.severity]}
                    </span>
                    <span className="pill">{LIFECYCLE_LABELS[grp.status]}</span>
                  </div>
                  <span className="cmd-muted num">
                    {grp.memberCount} signals · P{Math.round(grp.priorityScore)}
                  </span>
                </div>
                <h3 className="cmd-card-title">{grp.title}</h3>
                <p className="cmd-card-desc">{grp.summary}</p>
                <div className="ocp-tag-wrap" style={{ marginTop: 8 }}>
                  {grp.affectedBusinessNames.map((name, idx) => (
                    <span key={grp.affectedBusinessIds[idx] ?? name} className="ocp-tag">
                      {name}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Filter bar */}
      <div className="frame ocp-filters" role="search" aria-label="Filter signals">
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as OcpSignalLifecycleStatus | "")}
        >
          <option value="">All statuses</option>
          {(Object.keys(LIFECYCLE_LABELS) as OcpSignalLifecycleStatus[]).map((k) => (
            <option key={k} value={k}>
              {LIFECYCLE_LABELS[k]}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by severity"
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value as OcpSignalSeverity | "")}
        >
          <option value="">All severities</option>
          {(Object.keys(SEVERITY_LABELS) as OcpSignalSeverity[]).map((k) => (
            <option key={k} value={k}>
              {SEVERITY_LABELS[k]}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as OcpSignalCategory | "")}
        >
          <option value="">All categories</option>
          {(Object.keys(CATEGORY_LABELS) as OcpSignalCategory[]).map((k) => (
            <option key={k} value={k}>
              {CATEGORY_LABELS[k]}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by business"
          value={businessFilter}
          onChange={(e) => setBusinessFilter(e.target.value)}
        >
          <option value="">All businesses</option>
          {businesses.map((biz) => (
            <option key={biz.id} value={biz.id}>
              {biz.name}
            </option>
          ))}
        </select>

        {hasFilters && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </div>

      {/* Consolidated Blueprint coverage onboarding banner */}
      {!loading && !error && coverageGapSignals.length > 0 && (
        <section className="cmd-coverage-card cmd-coverage-card--stack" aria-label="Blueprint coverage onboarding">
          <div className="cmd-coverage-card__row">
            <div className="cmd-coverage-card__main">
              <div className="cmd-finding-btn__top">
                <span className="pill cmd-badge--rule-based">Onboarding</span>
                <span className="cmd-muted num">
                  {coverageGapSignals.length} coverage{" "}
                  {coverageGapSignals.length === 1 ? "notice" : "notices"} grouped
                </span>
              </div>
              <strong>
                Expand Site Blueprints for {affectedCoverageSites.length}{" "}
                {affectedCoverageSites.length === 1 ? "business" : "businesses"}
              </strong>
              <span className="cmd-muted">
                {affectedCoverageSites.join(", ")} — declaring full page sections and forms
                unlocks mobile form-friction and section drop-off detection.
              </span>
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              aria-expanded={coverageExpanded}
              onClick={() => setCoverageExpanded((v) => !v)}
            >
              {coverageExpanded ? "Hide notices" : "Review notices"}
            </button>
          </div>
          {coverageExpanded && (
            <ul className="cmd-coverage-list">
              {coverageGapSignals.map((sig) => {
                const clean = stripDeterministicPrefix(sig.title);
                return (
                  <li key={sig.id}>
                    <button
                      type="button"
                      className="cmd-biz-link cmd-row-title-btn"
                      onClick={() => onOpenSignal(sig)}
                    >
                      {clean.text}
                    </button>
                    <span className="cmd-muted num">
                      {sig.occurrenceCount}× · {fmtShortDate(sig.lastSeenAt)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Signals table */}
      <section className="frame" aria-labelledby="cmd-signals-heading">
        <div className="frame__head">
          <h2 id="cmd-signals-heading" className="frame__title">
            Findings
          </h2>
          <span className="pill">{actionableSignals.length}</span>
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
            <span className="skeleton" style={{ width: "60%" }} />
          </div>
        )}

        {!loading && !error && actionableSignals.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">
              {coverageGapSignals.length > 0 ? "No actionable findings" : "No findings match"}
            </p>
            <p>
              {coverageGapSignals.length > 0
                ? "Repeated Blueprint coverage warnings are grouped in the onboarding card above."
                : "Adjust your filters or run a monitoring sweep to evaluate current data."}
            </p>
          </div>
        )}

        {!loading && !error && actionableSignals.length > 0 && (
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Finding</th>
                <th>Business</th>
                <th>Severity</th>
                <th>Status</th>
                <th className="num">Priority</th>
                <th className="num">Seen</th>
                <th>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {actionableSignals.map((sig) => (
                <tr
                  key={sig.id}
                  className="cmd-clickable-row"
                  onClick={() => onOpenSignal(sig)}
                >
                  <td>
                    <button
                      type="button"
                      className="cmd-biz-link cmd-row-title-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSignal(sig);
                      }}
                    >
                      {sig.title}
                    </button>
                    <div className="ocp-row-sub">
                      <span>{CATEGORY_LABELS[sig.category]}</span>
                      <span>·</span>
                      <span>{DIRECTION_LABELS[sig.direction]}</span>
                      {sig.groupId && <span className="ocp-tag">Grouped</span>}
                      {sig.investigationEligible && (
                        <span className="ocp-tag">Investigation eligible</span>
                      )}
                    </div>
                  </td>
                  <td data-label="Business">
                    {sig.businessId
                      ? businessNameMap.get(sig.businessId) ?? sig.businessId
                      : "Portfolio"}
                  </td>
                  <td data-label="Severity">
                    <span className={`pill cmd-sev cmd-sev--${sig.severity}`}>
                      {SEVERITY_LABELS[sig.severity]}
                    </span>
                  </td>
                  <td data-label="Status">
                    <span className={`pill cmd-status cmd-status--${sig.status}`}>
                      {LIFECYCLE_LABELS[sig.status]}
                    </span>
                  </td>
                  <td className="num" data-label="Priority">
                    {Math.round(sig.priorityScore)}
                  </td>
                  <td className="num" data-label="Seen">
                    {sig.occurrenceCount}×
                  </td>
                  <td data-label="Last seen">{fmtShortDate(sig.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
