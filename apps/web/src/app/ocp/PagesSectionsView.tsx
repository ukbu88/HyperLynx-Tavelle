import { useState } from "react";
import type { OcpPagesAndSectionsData } from "../../lib/api";
import {
  DataQualityBadge,
  DataQualityStatusPill,
  MetricDefinitionsDisclosure,
} from "./DataQualityBadge";
import { fmtAttributionPath, fmtMs, fmtPct, isUnattributedPath, shortHash } from "./formatters";

export function PagesSectionsView({ data }: { data: OcpPagesAndSectionsData }) {
  const [sectionTab, setSectionTab] = useState<"pages" | "sections">("pages");
  const [onlyUnvisited, setOnlyUnvisited] = useState(false);

  const pages = onlyUnvisited
    ? data.pages.filter((p) => p.status === "no_activity" || p.status === "not_instrumented")
    : data.pages;

  const sections = onlyUnvisited
    ? data.sections.filter((s) => s.status === "no_activity" || s.status === "not_instrumented")
    : data.sections;

  const unvisitedBpCount = data.pages.filter(
    (p) => p.inBlueprint && p.status === "no_activity",
  ).length;
  const notInstrumentedCount = data.pages.filter((p) => p.status === "not_instrumented").length;

  return (
    <div className="ocp-stack">
      <DataQualityBadge quality={data.dataQuality} />

      <div className="frame">
        <div className="frame__head">
          <div>
            <div className="ocp-head-row">
              <h2 className="frame__title">Blueprint-aware pages &amp; sections</h2>
              {data.blueprintHash ? (
                <span className="pill" title={`Blueprint SHA-256: ${data.blueprintHash}`}>
                  Blueprint {shortHash(data.blueprintHash)}
                </span>
              ) : (
                <span className="pill ocp-source--fallback">No Blueprint uploaded</span>
              )}
            </div>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              {data.pages.length} page{data.pages.length === 1 ? "" : "s"} ·{" "}
              {data.sections.length} section{data.sections.length === 1 ? "" : "s"}
              {unvisitedBpCount > 0 ? ` · ${unvisitedBpCount} unvisited Blueprint page${unvisitedBpCount === 1 ? "" : "s"}` : ""}
              {notInstrumentedCount > 0 ? ` · ${notInstrumentedCount} not instrumented` : ""}
            </p>
          </div>
          <div className="ocp-head-actions">
            <label className="ocp-check-inline">
              <input
                type="checkbox"
                checked={onlyUnvisited}
                onChange={(e) => setOnlyUnvisited(e.target.checked)}
              />
              <span>Gaps only</span>
            </label>
            <div className="ocp-mini-toggle" role="tablist" aria-label="View pages or sections">
              <button
                type="button"
                role="tab"
                aria-selected={sectionTab === "pages"}
                className={sectionTab === "pages" ? "is-active" : ""}
                onClick={() => setSectionTab("pages")}
              >
                Pages ({pages.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sectionTab === "sections"}
                className={sectionTab === "sections" ? "is-active" : ""}
                onClick={() => setSectionTab("sections")}
              >
                Sections ({sections.length})
              </button>
            </div>
          </div>
        </div>

        {sectionTab === "pages" ? (
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Page</th>
                  <th>Status</th>
                  <th className="num">Views</th>
                  <th className="num">Sessions</th>
                  <th className="num">Avg scroll</th>
                  <th className="num">Exit rate</th>
                  <th className="num">CTAs</th>
                  <th className="num">Leads</th>
                  <th className="num">LCP / Err</th>
                </tr>
              </thead>
              <tbody>
                {pages.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="field__hint">
                      {onlyUnvisited
                        ? "All listed pages have recorded activity in this window."
                        : "No pages recorded or declared in a Site Blueprint yet."}
                    </td>
                  </tr>
                ) : (
                  pages.map((p) => (
                    <tr key={p.path}>
                      <td>
                        <div className={isUnattributedPath(p.path) ? "ocp-path-unattributed" : "mono"}>
                          <strong>{fmtAttributionPath(p.path)}</strong>
                        </div>
                        <div className="ocp-row-sub">
                          {p.title && <span>{p.title}</span>}
                          {p.inBlueprint && <span className="ocp-tag">Blueprint</span>}
                          {p.kind && <span className="ocp-tag">{p.kind}</span>}
                          {p.sectionCount > 0 && (
                            <span className="field__hint">{p.sectionCount} sec</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Status">
                        <DataQualityStatusPill
                          status={p.status}
                          labelOverride={
                            p.status === "no_activity" && p.inBlueprint
                              ? "Unvisited (Blueprint)"
                              : undefined
                          }
                        />
                      </td>
                      <td className="num" data-label="Views">
                        {p.pageviews.toLocaleString()}
                      </td>
                      <td className="num" data-label="Sessions">
                        {p.sessions.toLocaleString()}
                      </td>
                      <td className="num" data-label="Avg scroll">
                        {fmtPct(p.avgScrollPct)}
                      </td>
                      <td className="num" data-label="Exit rate">
                        {fmtPct(p.exitRatePct)}
                      </td>
                      <td className="num" data-label="CTAs">
                        {p.ctaClicks}/{p.ctaImpressions}
                      </td>
                      <td className="num" data-label="Leads">
                        {p.confirmedLeads}
                      </td>
                      <td className="num" data-label="LCP / Err">
                        {fmtMs(p.avgLcpMs)}
                        {p.jsErrors + p.failedRequests > 0 && (
                          <span className="ocp-err-count">
                            {" "}
                            · {p.jsErrors + p.failedRequests} err
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Section</th>
                  <th>Page</th>
                  <th>Status</th>
                  <th className="num">Impressions</th>
                  <th className="num">Avg active view</th>
                  <th className="num">Exits after</th>
                  <th className="num">CTAs (click / imp)</th>
                </tr>
              </thead>
              <tbody>
                {sections.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="field__hint">
                      {onlyUnvisited
                        ? "All declared sections have impressions in this window."
                        : "No section engagement events or Blueprint sections available yet."}
                    </td>
                  </tr>
                ) : (
                  sections.map((s) => (
                    <tr key={`${s.path}#${s.sectionId}`}>
                      <td>
                        <div className="mono">
                          <strong>{s.sectionId}</strong>
                        </div>
                        <div className="ocp-row-sub">
                          {(s.heading || s.label) && (
                            <span className="field__hint">{s.heading || s.label}</span>
                          )}
                          {s.inBlueprint && <span className="ocp-tag">Blueprint</span>}
                        </div>
                      </td>
                      <td
                        className={isUnattributedPath(s.path) ? "ocp-path-unattributed" : "mono"}
                        data-label="Page"
                      >
                        {fmtAttributionPath(s.path)}
                      </td>
                      <td data-label="Status">
                        <DataQualityStatusPill
                          status={s.status}
                          labelOverride={
                            s.status === "no_activity" && s.inBlueprint
                              ? "Unseen (Blueprint)"
                              : undefined
                          }
                        />
                      </td>
                      <td className="num" data-label="Impressions">
                        {s.impressions.toLocaleString()}
                      </td>
                      <td className="num" data-label="Avg active view">
                        {fmtMs(s.avgActiveViewMs)}
                      </td>
                      <td className="num" data-label="Exits after">
                        {s.exitsAfter.toLocaleString()}
                      </td>
                      <td className="num" data-label="CTAs">
                        {s.ctaClicks} / {s.ctaImpressions}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <MetricDefinitionsDisclosure definitions={data.metricDefinitions} />
      </div>
    </div>
  );
}
