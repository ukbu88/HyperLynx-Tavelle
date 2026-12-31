import type { OcpInteractionsData } from "../../lib/api";
import { DataQualityBadge, MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtPct } from "./formatters";

export function InteractionsView({ data }: { data: OcpInteractionsData }) {
  const ff = data.formFriction;

  return (
    <div className="ocp-stack">
      <DataQualityBadge quality={data.dataQuality} />

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">CTA performance</h2>
          <span className="field__hint" style={{ margin: 0 }}>
            Impressions vs clicks for instrumented CTA targets
          </span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Target ID</th>
                <th>Path / Section</th>
                <th>Intent</th>
                <th className="num">Impressions</th>
                <th className="num">Clicks</th>
                <th className="num">CTR</th>
              </tr>
            </thead>
            <tbody>
              {data.ctas.length === 0 ? (
                <tr>
                  <td colSpan={6} className="field__hint">
                    No CTA impression or click events recorded in this window yet.
                  </td>
                </tr>
              ) : (
                data.ctas.map((c, idx) => (
                  <tr key={`${c.targetId}-${c.path ?? ""}-${c.sectionId ?? ""}-${idx}`}>
                    <td>
                      <div className="mono">
                        <strong>{c.targetId}</strong>
                      </div>
                      {c.label && <div className="field__hint">{c.label}</div>}
                    </td>
                    <td className="mono" data-label="Path / Section">
                      {c.path ?? "—"}
                      {c.sectionId ? ` #${c.sectionId}` : ""}
                    </td>
                    <td data-label="Intent">
                      {c.intent ? <span className="pill">{c.intent}</span> : "—"}
                    </td>
                    <td className="num" data-label="Impressions">
                      {c.impressions.toLocaleString()}
                    </td>
                    <td className="num" data-label="Clicks">
                      {c.clicks.toLocaleString()}
                    </td>
                    <td className="num" data-label="CTR">
                      {fmtPct(c.ctrPct)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Navigation flow matrix</h2>
          <span className="field__hint" style={{ margin: 0 }}>
            fromPath → toPath grouped by region
          </span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Flow</th>
                <th>Region</th>
                <th>Label</th>
                <th className="num">Clicks</th>
              </tr>
            </thead>
            <tbody>
              {data.navigationFlows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="field__hint">
                    No navigation click events recorded in this window yet.
                  </td>
                </tr>
              ) : (
                data.navigationFlows.map((n, idx) => (
                  <tr key={`${n.fromPath}-${n.destinationPath}-${n.navRegion ?? ""}-${idx}`}>
                    <td className="mono">
                      {n.fromPath} <span className="field__hint">→</span>{" "}
                      <strong>{n.toPath ?? n.destinationPath}</strong>
                    </td>
                    <td data-label="Region">
                      {n.navRegion ? <span className="pill">{n.navRegion}</span> : "—"}
                    </td>
                    <td data-label="Label">{n.label ?? "—"}</td>
                    <td className="num" data-label="Clicks">
                      {n.clicks.toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Form friction</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Privacy notice: only structural field IDs and aggregate counts are stored — zero form
              field values are ever collected.
            </p>
          </div>
          <DataQualityBadge quality={ff.dataQuality} variant="compact" />
        </div>

        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Form starts</dt>
            <dd className="analytics-stat__val num">{ff.totals.starts.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {ff.totals.confirmedConversions} host-confirmed
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Submit attempts</dt>
            <dd className="analytics-stat__val num">
              {ff.totals.submitAttempts.toLocaleString()}
            </dd>
            <dd className="analytics-stat__sub">
              {fmtPct(ff.totals.completionAttemptRatePct)} completion attempt rate
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Validation errors</dt>
            <dd className="analytics-stat__val num">
              {ff.totals.validationErrors.toLocaleString()}
            </dd>
            <dd className="analytics-stat__sub">
              {fmtPct(ff.totals.validationErrorRatePct)} of starts
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Abandons</dt>
            <dd className="analytics-stat__val num">{ff.totals.abandons.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {fmtPct(ff.totals.abandonRatePct)} abandon rate
            </dd>
          </div>
        </dl>

        {ff.items.length === 0 ? (
          <p className="field__hint ocp-pad">
            No form lifecycle events recorded in this window yet.
          </p>
        ) : (
          <div className="ocp-card-grid">
            {ff.items.map((item) => (
              <div key={`${item.formId}-${item.path ?? ""}`} className="ocp-subcard">
                <div className="ocp-subcard__head">
                  <div>
                    <strong className="mono">{item.formId}</strong>
                    {item.path && (
                      <div className="field__hint mono" style={{ margin: 0 }}>
                        {item.path}
                      </div>
                    )}
                  </div>
                  <span className="pill">
                    {fmtPct(item.completionAttemptRatePct)} attempted
                  </span>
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

                <div className="ocp-two-col" style={{ gap: 10, marginTop: 10 }}>
                  <div>
                    <div className="ocp-micro-label">Top last-focused fields</div>
                    {item.lastFocusedFields.length === 0 ? (
                      <span className="field__hint">—</span>
                    ) : (
                      <ul className="ocp-field-list">
                        {item.lastFocusedFields.slice(0, 5).map((f) => (
                          <li key={f.field}>
                            <span className="mono">{f.field}</span>
                            <span className="num">{f.count}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <div className="ocp-micro-label">Top failing fields</div>
                    {item.errorFields.length === 0 ? (
                      <span className="field__hint">—</span>
                    ) : (
                      <ul className="ocp-field-list">
                        {item.errorFields.slice(0, 5).map((f) => (
                          <li key={f.field}>
                            <span className="mono">{f.field}</span>
                            <span className="num">{f.count}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <MetricDefinitionsDisclosure
          definitions={[...data.metricDefinitions, ...ff.metricDefinitions]}
        />
      </div>
    </div>
  );
}
