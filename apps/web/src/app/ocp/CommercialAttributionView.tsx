import { formatAud } from "@tavelle/contracts";
import type { OcpCommercialFunnelData, OcpExperimentsData } from "../../lib/api";
import { DataQualityBadge, MetricDefinitionsDisclosure } from "./DataQualityBadge";
import {
  CHANNEL_LABELS,
  fmtAttributionPath,
  fmtMins,
  fmtPct,
  fmtShortDate,
  isUnattributedPath,
} from "./formatters";

const SAMPLE_STATUS_LABELS: Record<string, string> = {
  sufficient: "Sufficient sample",
  low_sample: "Low sample",
  insufficient: "Insufficient sample",
};

export function CommercialAttributionView({
  commercial,
  experiments,
}: {
  commercial: OcpCommercialFunnelData;
  experiments: OcpExperimentsData | null;
}) {
  const maxStage = Math.max(1, ...commercial.stages.map((s) => s.count));

  return (
    <div className="ocp-stack">
      <DataQualityBadge quality={commercial.dataQuality} />

      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Commercial outcomes (host-confirmed)</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Enquiries → qualified → opportunities → confirmed bookings → won customers
            </p>
          </div>
          <span className="pill">
            {commercial.revenueVisible ? "Finance visible" : "Revenue restricted"}
          </span>
        </div>

        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Enquiries</dt>
            <dd className="analytics-stat__val num">{commercial.enquiries.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {commercial.qualified} qualified · {commercial.opportunities} opportunities
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Bookings &amp; wins</dt>
            <dd className="analytics-stat__val num">{commercial.wonCustomers.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {commercial.confirmedBookings} confirmed booking
              {commercial.confirmedBookings === 1 ? "" : "s"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Median response</dt>
            <dd className="analytics-stat__val num">
              {fmtMins(commercial.medianResponseMinutes)}
            </dd>
            <dd className="analytics-stat__sub">Submit to first reply/note</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Won revenue</dt>
            <dd className="analytics-stat__val num">
              {commercial.revenueVisible && commercial.wonRevenueCents !== null
                ? formatAud(commercial.wonRevenueCents)
                : "Restricted"}
            </dd>
            <dd className="analytics-stat__sub">
              {commercial.revenueVisible ? "Won customers only" : "Finance permission required"}
            </dd>
          </div>
        </dl>

        {commercial.unknownAttributionCount > 0 && (
          <div className="ocp-honesty-callout" role="note">
            <strong>Unknown attribution honesty notice:</strong>{" "}
            {commercial.unknownAttributionCount} of {commercial.enquiries} host-confirmed enquir
            {commercial.enquiries === 1 ? "y" : "ies"} had a missing channel or unlinked browser
            session and are never silently merged into Direct.
          </div>
        )}

        <div className="ocp-funnel">
          {commercial.stages.map((stage) => {
            const width =
              stage.count > 0 ? Math.max(2, Math.round((stage.count / maxStage) * 100)) : 0;
            return (
              <div key={stage.stage} className="ocp-funnel__row">
                <div className="ocp-funnel__meta">
                  <span>{stage.label}</span>
                  <span className="num">
                    <strong>{stage.count.toLocaleString()}</strong>
                    {stage.conversionFromStartPct !== null && (
                      <span className="field__hint">
                        {" "}
                        ({fmtPct(stage.conversionFromStartPct)} of enquiries)
                      </span>
                    )}
                    {stage.conversionFromPrevPct !== null && stage.stage !== "enquiries" && (
                      <span className="ocp-step-prev">
                        {fmtPct(stage.conversionFromPrevPct)} prev
                      </span>
                    )}
                  </span>
                </div>
                <div className="ocp-funnel__track">
                  <div className="ocp-funnel__fill ocp-funnel__fill--host" style={{ width: `${width}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        <MetricDefinitionsDisclosure definitions={commercial.metricDefinitions} />
      </div>

      {commercial.pipelineStages.length > 0 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Opportunities by pipeline &amp; stage</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Pipeline</th>
                  <th>Stage</th>
                  <th className="num">Opportunities</th>
                </tr>
              </thead>
              <tbody>
                {commercial.pipelineStages.map((ps, idx) => (
                  <tr key={`${ps.pipelineName}-${ps.stageName}-${idx}`}>
                    <td>{ps.pipelineName}</td>
                    <td data-label="Stage">{ps.stageName}</td>
                    <td className="num" data-label="Opportunities">
                      {ps.count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By channel</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th className="num">Enquiries</th>
                  <th className="num">Won</th>
                  {commercial.revenueVisible && <th className="num">Revenue</th>}
                </tr>
              </thead>
              <tbody>
                {commercial.byChannel.length === 0 ? (
                  <tr>
                    <td colSpan={commercial.revenueVisible ? 4 : 3} className="field__hint">
                      No attributed channels in this range.
                    </td>
                  </tr>
                ) : (
                  commercial.byChannel.map((c) => (
                    <tr key={c.channel}>
                      <td>{CHANNEL_LABELS[c.channel] ?? c.channel}</td>
                      <td className="num" data-label="Enquiries">
                        {c.enquiries}
                      </td>
                      <td className="num" data-label="Won">
                        {c.wonCustomers}
                      </td>
                      {commercial.revenueVisible && (
                        <td className="num" data-label="Revenue">
                          {c.revenueCents !== null ? formatAud(c.revenueCents) : "—"}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By entry path</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Entry path</th>
                  <th className="num">Enquiries</th>
                  <th className="num">Won</th>
                </tr>
              </thead>
              <tbody>
                {commercial.byEntryPath.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="field__hint">
                      No entry paths attributed yet.
                    </td>
                  </tr>
                ) : (
                  commercial.byEntryPath.map((ep) => (
                    <tr key={ep.path}>
                      <td
                        className={isUnattributedPath(ep.path) ? "ocp-path-unattributed" : "mono"}
                        title={isUnattributedPath(ep.path) ? "Origin page was not captured for this conversion" : undefined}
                      >
                        {fmtAttributionPath(ep.path)}
                      </td>
                      <td className="num" data-label="Enquiries">
                        {ep.enquiries}
                      </td>
                      <td className="num" data-label="Won">
                        {ep.wonCustomers}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {commercial.byCampaign.length > 0 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By campaign</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Source / Medium</th>
                  <th className="num">Enquiries</th>
                  <th className="num">Won</th>
                  {commercial.revenueVisible && <th className="num">Revenue</th>}
                </tr>
              </thead>
              <tbody>
                {commercial.byCampaign.map((c, idx) => (
                  <tr key={`${c.campaign}-${idx}`}>
                    <td>{c.campaign}</td>
                    <td data-label="Source / Medium">
                      {c.utmSource ?? "—"} / {c.utmMedium ?? "—"}
                    </td>
                    <td className="num" data-label="Enquiries">
                      {c.enquiries}
                    </td>
                    <td className="num" data-label="Won">
                      {c.wonCustomers}
                    </td>
                    {commercial.revenueVisible && (
                      <td className="num" data-label="Revenue">
                        {c.revenueCents !== null ? formatAud(c.revenueCents) : "—"}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {experiments && (
        <div className="frame">
          <div className="frame__head">
            <div>
              <h2 className="frame__title">Experiment variant comparisons</h2>
              <p className="field__hint" style={{ margin: "4px 0 0" }}>
                Sample sufficiency is evaluated per variant before comparing conversion rates.
              </p>
            </div>
            <DataQualityBadge quality={experiments.dataQuality} variant="compact" />
          </div>

          {experiments.experiments.length === 0 ? (
            <p className="field__hint ocp-pad">
              No active or observed experiments recorded in this window.
            </p>
          ) : (
            <div className="ocp-card-grid">
              {experiments.experiments.map((exp) => (
                <div key={exp.experimentId} className="ocp-subcard">
                  <div className="ocp-subcard__head">
                    <div>
                      <strong>{exp.name || exp.experimentKey}</strong>
                      <div className="field__hint mono" style={{ margin: 0 }}>
                        {exp.experimentKey}
                        {exp.primaryMetric ? ` · metric: ${exp.primaryMetric}` : ""}
                      </div>
                    </div>
                    <div className="ocp-head-row">
                      {exp.status && <span className="pill">{exp.status}</span>}
                      <span
                        className={`pill ${exp.sampleSufficient ? "ocp-dq--sufficient" : "ocp-dq--low_sample"}`}
                      >
                        {exp.sampleSufficient ? "Sufficient" : "Needs more data"}
                      </span>
                    </div>
                  </div>
                  <div style={{ overflowX: "auto", marginTop: 8 }}>
                    <table className="ocp-table">
                      <thead>
                        <tr>
                          <th>Variant</th>
                          <th>Sample</th>
                          <th className="num">Sessions</th>
                          <th className="num">Leads</th>
                          <th className="num">Conv.</th>
                          {experiments.revenueVisible && <th className="num">Revenue</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {exp.variants.map((v) => (
                          <tr key={v.variant}>
                            <td className="mono">{v.variant}</td>
                            <td data-label="Sample">
                              <span
                                className={`pill ocp-dq-pill ${
                                  v.sampleStatus === "sufficient"
                                    ? "ocp-dq--sufficient"
                                    : v.sampleStatus === "low_sample"
                                      ? "ocp-dq--low_sample"
                                      : "ocp-dq--no_activity"
                                }`}
                              >
                                <span className="ocp-dq-dot" aria-hidden="true" />
                                {SAMPLE_STATUS_LABELS[v.sampleStatus] ?? v.sampleStatus}
                              </span>
                            </td>
                            <td className="num" data-label="Sessions">
                              {v.sessions}
                            </td>
                            <td className="num" data-label="Leads">
                              {v.confirmedLeads}
                            </td>
                            <td className="num" data-label="Conv.">
                              {fmtPct(v.conversionRatePct)}
                            </td>
                            {experiments.revenueVisible && (
                              <td className="num" data-label="Revenue">
                                {v.attributedRevenueCents !== null
                                  ? formatAud(v.attributedRevenueCents)
                                  : "—"}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}

          <MetricDefinitionsDisclosure definitions={experiments.metricDefinitions} />
        </div>
      )}

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Recent attributed submissions</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Submitted</th>
                <th>Channel</th>
                <th>Entry → Conversion</th>
                <th>Pipeline / Stage</th>
                <th className="num">Response</th>
                {commercial.revenueVisible && <th className="num">Value</th>}
              </tr>
            </thead>
            <tbody>
              {commercial.recentAttributions.length === 0 ? (
                <tr>
                  <td colSpan={commercial.revenueVisible ? 6 : 5} className="field__hint">
                    No attributed submissions recorded in this window.
                  </td>
                </tr>
              ) : (
                commercial.recentAttributions.map((row) => (
                  <tr key={row.id}>
                    <td className="num">{fmtShortDate(row.submittedAt)}</td>
                    <td data-label="Channel">
                      {CHANNEL_LABELS[row.sourceChannel] ?? row.sourceChannel}
                      {!row.sessionKey && (
                        <span className="field__hint" style={{ display: "block", margin: 0 }}>
                          unlinked session
                        </span>
                      )}
                    </td>
                    <td className="mono" data-label="Path">
                      <span
                        className={isUnattributedPath(row.entryPath) ? "ocp-path-unattributed" : undefined}
                      >
                        {fmtAttributionPath(row.entryPath)}
                      </span>{" "}
                      →{" "}
                      <span
                        className={isUnattributedPath(row.conversionPath) ? "ocp-path-unattributed" : undefined}
                      >
                        {fmtAttributionPath(row.conversionPath)}
                      </span>
                    </td>
                    <td data-label="Pipeline / Stage">
                      {row.pipelineName || row.stageName
                        ? `${row.pipelineName ?? "—"} / ${row.stageName ?? "—"}`
                        : row.wonCustomer
                          ? "Won"
                          : row.confirmedBooking
                            ? "Booked"
                            : row.qualified
                              ? "Qualified"
                              : row.status ?? "Enquiry"}
                    </td>
                    <td className="num" data-label="Response">
                      {fmtMins(row.responseMinutes)}
                    </td>
                    {commercial.revenueVisible && (
                      <td className="num" data-label="Value">
                        {row.valueCents !== null ? formatAud(row.valueCents) : "—"}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
