import { useState } from "react";
import type { OcpPagesAndSectionsData } from "../../lib/api";
import { MetricDefinitionsDisclosure } from "./DataQualityBadge";
import {
  fmtAttributionPath,
  fmtMs,
  fmtPct,
  isUnattributedPath,
  resolvePageTitle,
  resolveSectionLabel,
} from "./formatters";

function cleanPageTitle(
  path: string,
  rowTitle: string | null | undefined,
  titleMap?: ReadonlyMap<string, string>,
): string {
  const fromBlueprint = rowTitle?.trim();
  if (fromBlueprint && !fromBlueprint.includes("${") && fromBlueprint.length <= 52) {
    return fromBlueprint;
  }
  return resolvePageTitle(path, titleMap);
}

export function PagesSectionsView({
  data,
  titleMap,
}: {
  data: OcpPagesAndSectionsData;
  titleMap?: ReadonlyMap<string, string>;
}) {
  const [sectionTab, setSectionTab] = useState<"pages" | "sections">("pages");
  const [onlyUnvisited, setOnlyUnvisited] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const unvisitedCount = data.pages.filter(
    (p) => p.status === "no_activity" || p.status === "not_instrumented",
  ).length;

  const pages = onlyUnvisited
    ? data.pages.filter((p) => p.status === "no_activity" || p.status === "not_instrumented")
    : data.pages;

  const sections = onlyUnvisited
    ? data.sections.filter((s) => s.status === "no_activity" || s.status === "not_instrumented")
    : data.sections;

  const maxPageViews = Math.max(1, ...pages.map((p) => p.pageviews));
  const maxSectionViews = Math.max(1, ...sections.map((s) => s.views || s.impressions));

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Pages &amp; sections</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              {data.pages.length} page{data.pages.length === 1 ? "" : "s"} · {data.sections.length}{" "}
              section{data.sections.length === 1 ? "" : "s"}
              {unvisitedCount > 0 ? ` · ${unvisitedCount} with no visits` : ""}
            </p>
          </div>
          <div className="ocp-head-actions">
            {sectionTab === "pages" && unvisitedCount > 0 && (
              <label className="ocp-check-inline">
                <input
                  type="checkbox"
                  checked={onlyUnvisited}
                  onChange={(e) => setOnlyUnvisited(e.target.checked)}
                />
                <span>Unvisited only</span>
              </label>
            )}
            <div className="ocp-mini-toggle" role="tablist" aria-label="View pages or sections">
              <button
                type="button"
                role="tab"
                aria-selected={sectionTab === "pages"}
                className={sectionTab === "pages" ? "is-active" : ""}
                onClick={() => {
                  setSectionTab("pages");
                  setExpandedKey(null);
                }}
              >
                Pages ({pages.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sectionTab === "sections"}
                className={sectionTab === "sections" ? "is-active" : ""}
                onClick={() => {
                  setSectionTab("sections");
                  setExpandedKey(null);
                }}
              >
                Sections ({sections.length})
              </button>
            </div>
          </div>
        </div>

        {sectionTab === "pages" ? (
          pages.length === 0 ? (
            <p className="field__hint ocp-pad">
              {onlyUnvisited
                ? "Every page has recorded activity in this period."
                : "No pages recorded yet."}
            </p>
          ) : (
            <ul className="ocp-bar-list">
              {pages.map((p) => {
                const key = `p:${p.path}`;
                const expanded = expandedKey === key;
                const fill =
                  p.pageviews > 0 ? Math.max(4, Math.round((p.pageviews / maxPageViews) * 100)) : 0;
                const clicks = p.ctaClicks + p.intentClicks;
                const errs = p.jsErrors + p.failedRequests;
                const title = cleanPageTitle(p.path, p.title, titleMap);

                return (
                  <li key={p.path}>
                    <button
                      type="button"
                      className="ocp-bar-row ocp-bar-row--button"
                      aria-expanded={expanded}
                      onClick={() => setExpandedKey(expanded ? null : key)}
                    >
                      {fill > 0 && (
                        <div className="ocp-bar-row__track" aria-hidden="true">
                          <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                        </div>
                      )}
                      <div className="ocp-bar-row__top">
                        <span
                          className={
                            isUnattributedPath(p.path)
                              ? "ocp-bar-row__title ocp-path-unattributed"
                              : "ocp-bar-row__title"
                          }
                        >
                          {title}
                        </span>
                        <span className="ocp-bar-row__val num">
                          {p.pageviews > 0 ? (
                            `${p.pageviews.toLocaleString()} ${p.pageviews === 1 ? "view" : "views"}`
                          ) : (
                            <span className="field__hint" style={{ fontWeight: 500 }}>
                              No visits
                            </span>
                          )}
                          <span className="ocp-row-chev" aria-hidden="true">
                            {expanded ? "▾" : "▸"}
                          </span>
                        </span>
                      </div>
                      <div className="ocp-bar-row__sub">
                        {!isUnattributedPath(p.path) && <span>{fmtAttributionPath(p.path)}</span>}
                        {p.sessions > 0 && <span>{p.sessions} visits</span>}
                        {p.avgScrollPct !== null && <span>{p.avgScrollPct}% scroll</span>}
                        {clicks > 0 && <span>{clicks} clicks</span>}
                        {p.confirmedLeads > 0 && <span>{p.confirmedLeads} leads</span>}
                        {p.avgLcpMs !== null && <span>{fmtMs(p.avgLcpMs)} load</span>}
                        {errs > 0 && <span className="ocp-err-count">{errs} errors</span>}
                        {p.status === "no_activity" && p.inBlueprint && (
                          <span className="pill ocp-pill--warn">No visits yet</span>
                        )}
                      </div>

                      {expanded && (
                        <div className="ocp-bar-row__expand">
                          <div className="ocp-bar-row__kv">
                            <span>Visits</span>
                            <strong className="num">{p.sessions.toLocaleString()}</strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>Entries / exits</span>
                            <strong className="num">
                              {p.entries} / {p.exits}
                            </strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>Exit rate</span>
                            <strong className="num">{fmtPct(p.exitRatePct)}</strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>Avg scroll</span>
                            <strong className="num">{fmtPct(p.avgScrollPct)}</strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>CTA clicks / views</span>
                            <strong className="num">
                              {p.ctaClicks} / {p.ctaImpressions}
                            </strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>Confirmed leads</span>
                            <strong className="num">{p.confirmedLeads}</strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>Load / tap speed</span>
                            <strong className="num">
                              {fmtMs(p.avgLcpMs)} / {fmtMs(p.avgInpMs)}
                            </strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>Errors</span>
                            <strong className={errs > 0 ? "ocp-err-count num" : "num"}>
                              {errs}
                            </strong>
                          </div>
                          <div className="ocp-bar-row__kv">
                            <span>Tracking source</span>
                            <strong>{p.inBlueprint ? "In Site Blueprint" : "Observed only"}</strong>
                          </div>
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : sections.length === 0 ? (
          <p className="field__hint ocp-pad">
            {onlyUnvisited
              ? "All sections have recorded views in this period."
              : "No section engagement recorded yet."}
          </p>
        ) : (
          <ul className="ocp-bar-list">
            {sections.map((s) => {
              const key = `s:${s.path}#${s.sectionId}`;
              const expanded = expandedKey === key;
              const viewCount = s.views || s.impressions;
              const fill =
                viewCount > 0 ? Math.max(4, Math.round((viewCount / maxSectionViews) * 100)) : 0;
              const label = s.heading || s.label || resolveSectionLabel(s.sectionId);

              return (
                <li key={`${s.path}#${s.sectionId}`}>
                  <button
                    type="button"
                    className="ocp-bar-row ocp-bar-row--button"
                    aria-expanded={expanded}
                    onClick={() => setExpandedKey(expanded ? null : key)}
                  >
                    {fill > 0 && (
                      <div className="ocp-bar-row__track" aria-hidden="true">
                        <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                      </div>
                    )}
                    <div className="ocp-bar-row__top">
                      <span className="ocp-bar-row__title">{label}</span>
                      <span className="ocp-bar-row__val num">
                        {viewCount.toLocaleString()} {viewCount === 1 ? "view" : "views"}
                        <span className="ocp-row-chev" aria-hidden="true">
                          {expanded ? "▾" : "▸"}
                        </span>
                      </span>
                    </div>
                    <div className="ocp-bar-row__sub">
                      <span>{resolvePageTitle(s.path, titleMap)}</span>
                      {s.avgActiveViewMs !== null && <span>{fmtMs(s.avgActiveViewMs)} avg read</span>}
                      {s.ctaClicks > 0 && <span>{s.ctaClicks} clicks</span>}
                      {s.exitsAfter > 0 && <span>{s.exitsAfter} exits</span>}
                      {s.status === "no_activity" && s.inBlueprint && (
                        <span className="pill ocp-pill--warn">Unseen yet</span>
                      )}
                    </div>

                    {expanded && (
                      <div className="ocp-bar-row__expand">
                        <div className="ocp-bar-row__kv">
                          <span>Page path</span>
                          <strong>{fmtAttributionPath(s.path)}</strong>
                        </div>
                        <div className="ocp-bar-row__kv">
                          <span>Section ID</span>
                          <strong>{s.sectionId}</strong>
                        </div>
                        <div className="ocp-bar-row__kv">
                          <span>Impressions</span>
                          <strong className="num">{s.impressions.toLocaleString()}</strong>
                        </div>
                        <div className="ocp-bar-row__kv">
                          <span>Active read time</span>
                          <strong className="num">{fmtMs(s.avgActiveViewMs)}</strong>
                        </div>
                        <div className="ocp-bar-row__kv">
                          <span>CTA clicks / views</span>
                          <strong className="num">
                            {s.ctaClicks} / {s.ctaImpressions}
                          </strong>
                        </div>
                        <div className="ocp-bar-row__kv">
                          <span>Exits after section</span>
                          <strong className="num">{s.exitsAfter.toLocaleString()}</strong>
                        </div>
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <MetricDefinitionsDisclosure definitions={data.metricDefinitions} />
      </div>

      <div className="ocp-foot-meta">
        <span>
          {data.dataQuality.sampleSize.toLocaleString()} visits · {data.dataQuality.windowDays}d
          window
          {data.blueprintHash ? " · Matched to Site Blueprint" : " · No Site Blueprint connected"}
        </span>
      </div>
    </div>
  );
}
