import type { OcpInteractionsData } from "../../lib/api";
import { MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtPct, resolvePageTitle, resolveSectionLabel, resolveTargetLabel } from "./formatters";

export function InteractionsView({
  data,
  titleMap,
}: {
  data: OcpInteractionsData;
  titleMap?: ReadonlyMap<string, string>;
}) {
  const ff = data.formFriction;
  const maxCta = Math.max(1, ...data.ctas.map((c) => c.clicks || c.impressions));
  const maxNav = Math.max(1, ...data.navigationFlows.map((n) => n.clicks));

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Button &amp; link clicks</h2>
          {data.ctas.length > 0 && (
            <span className="field__hint" style={{ margin: 0 }}>
              {data.ctas.length} tracked CTA{data.ctas.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        {data.ctas.length === 0 ? (
          <p className="field__hint ocp-pad">No CTA clicks or impressions recorded yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.ctas.map((c, idx) => {
              const title = c.label?.trim() || resolveTargetLabel(c.targetId);
              const val = c.clicks || 0;
              const fill = val > 0 ? Math.max(4, Math.round((val / maxCta) * 100)) : 0;
              return (
                <li
                  key={`${c.targetId}-${c.path ?? ""}-${c.sectionId ?? ""}-${idx}`}
                  className="ocp-bar-row"
                >
                  {fill > 0 && (
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                    </div>
                  )}
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">{title}</span>
                    <span className="ocp-bar-row__val num">
                      {c.clicks.toLocaleString()} {c.clicks === 1 ? "click" : "clicks"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    {c.path && <span>{resolvePageTitle(c.path, titleMap)}</span>}
                    {c.sectionId && <span>{resolveSectionLabel(c.sectionId)}</span>}
                    {c.impressions > 0 && <span>{c.impressions.toLocaleString()} views</span>}
                    {c.ctrPct !== null && <span>{fmtPct(c.ctrPct)} CTR</span>}
                    {c.intent && <span className="pill">{c.intent}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Page-to-page navigation</h2>
        </div>
        {data.navigationFlows.length === 0 ? (
          <p className="field__hint ocp-pad">No navigation clicks recorded yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.navigationFlows.map((n, idx) => {
              const dest = n.toPath ?? n.destinationPath;
              const fill = Math.max(4, Math.round((n.clicks / maxNav) * 100));
              return (
                <li
                  key={`${n.fromPath}-${dest}-${n.navRegion ?? ""}-${idx}`}
                  className="ocp-bar-row"
                >
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">
                      {resolvePageTitle(n.fromPath, titleMap)} → {resolvePageTitle(dest, titleMap)}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {n.clicks.toLocaleString()} {n.clicks === 1 ? "click" : "clicks"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    {n.navRegion && <span className="pill">{resolveSectionLabel(n.navRegion)}</span>}
                    {n.label && <span>“{n.label}”</span>}
                    <span>
                      {n.fromPath} → {dest}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Forms</h2>
        </div>

        {ff.items.length === 0 ? (
          <p className="field__hint ocp-pad">
            No form activity recorded in this period. Forms report starts, submits, and drop-off
            fields without storing anything visitors type.
          </p>
        ) : (
          <>
            <dl className="analytics-grid">
              <div className="analytics-stat">
                <dt className="analytics-stat__label">Starts</dt>
                <dd className="analytics-stat__val num">{ff.totals.starts.toLocaleString()}</dd>
                <dd className="analytics-stat__sub">
                  {ff.totals.confirmedConversions} confirmed
                </dd>
              </div>
              <div className="analytics-stat">
                <dt className="analytics-stat__label">Submit attempts</dt>
                <dd className="analytics-stat__val num">
                  {ff.totals.submitAttempts.toLocaleString()}
                </dd>
                <dd className="analytics-stat__sub">
                  {fmtPct(ff.totals.completionAttemptRatePct)} of starts
                </dd>
              </div>
              <div className="analytics-stat">
                <dt className="analytics-stat__label">Validation errors</dt>
                <dd className="analytics-stat__val num">
                  {ff.totals.validationErrors.toLocaleString()}
                </dd>
                <dd className="analytics-stat__sub">
                  {fmtPct(ff.totals.validationErrorRatePct)} error rate
                </dd>
              </div>
              <div className="analytics-stat">
                <dt className="analytics-stat__label">Abandoned</dt>
                <dd className="analytics-stat__val num">{ff.totals.abandons.toLocaleString()}</dd>
                <dd className="analytics-stat__sub">
                  {fmtPct(ff.totals.abandonRatePct)} abandon rate
                </dd>
              </div>
            </dl>

            <div className="ocp-card-grid">
              {ff.items.map((item) => (
                <div key={`${item.formId}-${item.path ?? ""}`} className="ocp-subcard">
                  <div className="ocp-subcard__head">
                    <div>
                      <strong>{resolveTargetLabel(item.formId)}</strong>
                      {item.path && (
                        <div className="field__hint" style={{ margin: 0 }}>
                          {resolvePageTitle(item.path, titleMap)}
                        </div>
                      )}
                    </div>
                    <span className="pill">{fmtPct(item.completionAttemptRatePct)} attempted</span>
                  </div>

                  <div className="ocp-mini-stats">
                    <div>
                      <span>Starts</span>
                      <strong className="num">{item.starts}</strong>
                    </div>
                    <div>
                      <span>Submits</span>
                      <strong className="num">{item.submitAttempts}</strong>
                    </div>
                    <div>
                      <span>Errors</span>
                      <strong className="num">{item.validationErrors}</strong>
                    </div>
                    <div>
                      <span>Abandons</span>
                      <strong className="num">{item.abandons}</strong>
                    </div>
                  </div>

                  {(item.lastFocusedFields.length > 0 || item.errorFields.length > 0) && (
                    <div className="ocp-two-col" style={{ gap: 10, marginTop: 10 }}>
                      {item.lastFocusedFields.length > 0 && (
                        <div>
                          <div className="ocp-micro-label">Last-touched fields</div>
                          <ul className="ocp-field-list">
                            {item.lastFocusedFields.slice(0, 5).map((f) => (
                              <li key={f.field}>
                                <span>{resolveTargetLabel(f.field)}</span>
                                <span className="num">{f.count}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {item.errorFields.length > 0 && (
                        <div>
                          <div className="ocp-micro-label">Error fields</div>
                          <ul className="ocp-field-list">
                            {item.errorFields.slice(0, 5).map((f) => (
                              <li key={f.field}>
                                <span>{resolveTargetLabel(f.field)}</span>
                                <span className="num ocp-err-count">{f.count}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <p className="ocp-note ocp-pad">
              Only field names and aggregate counts are collected — input values are never stored.
            </p>
          </>
        )}

        <MetricDefinitionsDisclosure
          definitions={[...data.metricDefinitions, ...ff.metricDefinitions]}
        />
      </div>

      <div className="ocp-foot-meta">
        <span>
          {data.dataQuality.sampleSize.toLocaleString()} visits · {data.dataQuality.windowDays}d
          window
        </span>
      </div>
    </div>
  );
}
