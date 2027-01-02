import type { OcpDeploymentsData } from "../../lib/api";
import { DeltaPill, MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtDateTime, fmtMs, fmtPct, shortHash } from "./formatters";

export function DeploymentsView({ data }: { data: OcpDeploymentsData }) {
  const delta = data.delta ?? {};
  const hasDelta =
    delta.conversionRatePts !== undefined ||
    delta.clientErrorsDelta !== undefined ||
    delta.lcpMsDelta !== undefined;

  return (
    <div className="ocp-stack">
      {hasDelta && data.deployments.length >= 2 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Latest release vs previous</h2>
            <div className="ocp-head-row">
              <DeltaPill value={delta.conversionRatePts} unit=" pts" label="Conv." />
              <DeltaPill value={delta.lcpMsDelta} unit=" ms" invertGood label="LCP" />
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
                  Errors{" "}
                  {delta.clientErrorsDelta > 0
                    ? `+${delta.clientErrorsDelta}`
                    : delta.clientErrorsDelta}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Releases &amp; impact</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Speed, errors, and conversions grouped by site release
            </p>
          </div>
          {data.deployments.length > 0 && (
            <span className="pill">
              {data.deployments.length} release{data.deployments.length === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {data.deployments.length === 0 ? (
          <p className="field__hint ocp-pad">
            No releases recorded yet. Deploy metadata appears here automatically after the next site
            handshake.
          </p>
        ) : (
          <div className="ocp-card-grid">
            {data.deployments.map((dep) => {
              const diff = dep.diffFromPrevious;
              const diffCount = diff
                ? diff.addedPages.length +
                  diff.removedPages.length +
                  diff.changedPages.length +
                  diff.addedSections.length +
                  diff.addedFunnels.length
                : 0;

              return (
                <div key={dep.deploymentId} className="ocp-subcard">
                  <div className="ocp-release-card-top">
                    <div className="ocp-head-row">
                      <strong className="mono">{dep.appVersion || "unversioned"}</strong>
                      {dep.gitSha && (
                        <span className="ocp-tag mono">{shortHash(dep.gitSha, 7)}</span>
                      )}
                      {dep.source && <span className="pill">{dep.source}</span>}
                    </div>
                    <span className="field__hint" style={{ margin: 0 }}>
                      {fmtDateTime(dep.firstSeenAt)}
                    </span>
                  </div>

                  <div className="ocp-mini-stats">
                    <div>
                      <span>Views</span>
                      <strong className="num">{dep.pageviews.toLocaleString()}</strong>
                    </div>
                    <div>
                      <span>Conv. rate</span>
                      <strong className="num">{fmtPct(dep.conversionRatePct)}</strong>
                    </div>
                    <div>
                      <span>Avg load (LCP)</span>
                      <strong className="num">{fmtMs(dep.avgLcpMs)}</strong>
                    </div>
                    <div>
                      <span>Errors</span>
                      <strong className={dep.clientErrors > 0 ? "num ocp-err-count" : "num"}>
                        {dep.clientErrors}
                      </strong>
                    </div>
                  </div>

                  <div className="ocp-release-meta">
                    <span>
                      {dep.sampleSize.toLocaleString()} samples · {dep.confirmedConversions} leads
                    </span>
                    <span>
                      {dep.metricsAttribution === "deployment_id_and_version"
                        ? "Exact release tag"
                        : "Date-window estimate"}
                    </span>
                    {dep.sdkVersion && <span>SDK {dep.sdkVersion}</span>}
                    {diff && diffCount > 0 && (
                      <div className="ocp-diff-chips" style={{ marginTop: 0 }}>
                        {diff.addedPages.length > 0 && (
                          <span className="ocp-chip ocp-chip--add">
                            +{diff.addedPages.length} pages
                          </span>
                        )}
                        {diff.removedPages.length > 0 && (
                          <span className="ocp-chip ocp-chip--rem">
                            −{diff.removedPages.length} pages
                          </span>
                        )}
                        {diff.changedPages.length > 0 && (
                          <span className="ocp-chip ocp-chip--chg">
                            ~{diff.changedPages.length} pages
                          </span>
                        )}
                        {diff.addedSections.length > 0 && (
                          <span className="ocp-chip ocp-chip--add">
                            +{diff.addedSections.length} sections
                          </span>
                        )}
                        {diff.addedFunnels.length > 0 && (
                          <span className="ocp-chip ocp-chip--add">
                            +{diff.addedFunnels.length} funnels
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <MetricDefinitionsDisclosure definitions={data.metricDefinitions} />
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
