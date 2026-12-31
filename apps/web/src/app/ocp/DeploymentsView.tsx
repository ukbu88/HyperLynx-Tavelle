import type { OcpDeploymentsData } from "../../lib/api";
import { DataQualityBadge, DeltaPill, MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtMs, fmtPct, fmtShortDate, shortHash } from "./formatters";

export function DeploymentsView({ data }: { data: OcpDeploymentsData }) {
  const delta = data.delta ?? {};
  const hasDelta =
    delta.conversionRatePts !== undefined ||
    delta.clientErrorsDelta !== undefined ||
    delta.lcpMsDelta !== undefined;

  return (
    <div className="ocp-stack">
      <DataQualityBadge quality={data.dataQuality} />

      {hasDelta && data.deployments.length >= 2 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Latest release vs previous</h2>
            <div className="ocp-head-row">
              <DeltaPill value={delta.conversionRatePts} unit=" pts" label="Conv." />
              <DeltaPill
                value={delta.lcpMsDelta}
                unit=" ms"
                invertGood
                label="LCP"
              />
              {typeof delta.clientErrorsDelta === "number" && (
                <span
                  className={`ocp-delta ${
                    delta.clientErrorsDelta === 0
                      ? "ocp-delta--flat"
                      : delta.clientErrorsDelta < 0
                        ? "ocp-delta--good"
                        : "ocp-delta--bad"
                  }`}
                >
                  Errors {delta.clientErrorsDelta > 0 ? `+${delta.clientErrorsDelta}` : delta.clientErrorsDelta}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Release timeline</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Correlates app version, Blueprint diffs, Core Web Vitals, errors, and host-confirmed
              conversions.
            </p>
          </div>
          <span className="pill">
            {data.deployments.length} release{data.deployments.length === 1 ? "" : "s"}
          </span>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Release</th>
                <th>Blueprint &amp; diff</th>
                <th className="num">Sample</th>
                <th className="num">CWV (LCP / INP / CLS)</th>
                <th className="num">Errors</th>
                <th className="num">Leads / Conv.</th>
              </tr>
            </thead>
            <tbody>
              {data.deployments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="field__hint">
                    No deployments recorded yet. Send deployment metadata during handshake or via
                    the deployment endpoint to unlock release comparisons.
                  </td>
                </tr>
              ) : (
                data.deployments.map((dep) => {
                  const diff = dep.diffFromPrevious;
                  return (
                    <tr key={dep.deploymentId}>
                      <td>
                        <div className="mono">
                          <strong>{dep.appVersion || "unversioned"}</strong>
                        </div>
                        <div className="ocp-row-sub">
                          <span className="field__hint">{fmtShortDate(dep.firstSeenAt)}</span>
                          {dep.gitSha && (
                            <span className="ocp-tag mono">{shortHash(dep.gitSha, 7)}</span>
                          )}
                          {dep.sdkVersion && (
                            <span className="ocp-tag">SDK {dep.sdkVersion}</span>
                          )}
                          <span className="field__hint">{dep.source}</span>
                        </div>
                      </td>
                      <td data-label="Blueprint & diff">
                        <div className="mono" style={{ fontSize: 12 }}>
                          {dep.blueprintHash ? shortHash(dep.blueprintHash, 10) : "—"}
                        </div>
                        {diff ? (
                          <div className="ocp-diff-chips">
                            {diff.addedPages.length > 0 && (
                              <span className="ocp-chip ocp-chip--add">
                                +{diff.addedPages.length}p
                              </span>
                            )}
                            {diff.removedPages.length > 0 && (
                              <span className="ocp-chip ocp-chip--rem">
                                −{diff.removedPages.length}p
                              </span>
                            )}
                            {diff.changedPages.length > 0 && (
                              <span className="ocp-chip ocp-chip--chg">
                                ~{diff.changedPages.length}p
                              </span>
                            )}
                            {diff.addedSections.length > 0 && (
                              <span className="ocp-chip ocp-chip--add">
                                +{diff.addedSections.length}s
                              </span>
                            )}
                            {diff.addedFunnels.length > 0 && (
                              <span className="ocp-chip ocp-chip--add">
                                +{diff.addedFunnels.length}f
                              </span>
                            )}
                            {diff.addedPages.length === 0 &&
                              diff.removedPages.length === 0 &&
                              diff.changedPages.length === 0 &&
                              diff.addedSections.length === 0 &&
                              diff.addedFunnels.length === 0 && (
                                <span className="field__hint">No diff</span>
                              )}
                          </div>
                        ) : (
                          <span className="field__hint">Baseline / no Blueprint</span>
                        )}
                      </td>
                      <td className="num" data-label="Sample">
                        {dep.sampleSize.toLocaleString()}
                        <div className="field__hint" style={{ margin: 0 }}>
                          {dep.pageviews.toLocaleString()} pv
                        </div>
                      </td>
                      <td className="num" data-label="CWV">
                        <div>{fmtMs(dep.avgLcpMs)}</div>
                        <div className="field__hint" style={{ margin: 0 }}>
                          {fmtMs(dep.avgInpMs)} · {dep.avgCls !== null ? dep.avgCls : "—"}
                        </div>
                      </td>
                      <td className="num" data-label="Errors">
                        <span className={dep.clientErrors > 0 ? "ocp-err-count" : ""}>
                          {dep.clientErrors}
                        </span>
                        <div className="field__hint" style={{ margin: 0 }}>
                          {dep.jsErrors} JS · {dep.failedRequests} req
                        </div>
                      </td>
                      <td className="num" data-label="Leads / Conv.">
                        <strong>{dep.confirmedConversions}</strong>
                        <div className="field__hint" style={{ margin: 0 }}>
                          {fmtPct(dep.conversionRatePct)}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <MetricDefinitionsDisclosure definitions={data.metricDefinitions} />
      </div>
    </div>
  );
}
