import { formatAud } from "@tavelle/contracts";
import type { OcpCommercialFunnelData, OcpExperimentsData } from "../../lib/api";
import { MetricDefinitionsDisclosure } from "./DataQualityBadge";
import {
  CHANNEL_LABELS,
  fmtAttributionPath,
  fmtMins,
  fmtPct,
  fmtShortDate,
  isUnattributedPath,
  resolvePageTitle,
} from "./formatters";

const SAMPLE_STATUS_LABELS: Record<string, string> = {
  sufficient: "Sufficient sample",
  low_sample: "Low sample",
  insufficient: "Insufficient sample",
};

export function CommercialAttributionView({
  commercial,
  experiments,
  titleMap,
}: {
  commercial: OcpCommercialFunnelData;
  experiments: OcpExperimentsData | null;
  titleMap?: ReadonlyMap<string, string>;
}) {
  const maxStage = Math.max(1, ...commercial.stages.map((s) => s.count));
  const maxChannel = Math.max(1, ...commercial.byChannel.map((c) => c.enquiries));
  const maxEntry = Math.max(1, ...commercial.byEntryPath.map((ep) => ep.enquiries));
  const maxCampaign = Math.max(1, ...commercial.byCampaign.map((c) => c.enquiries));
  const hasExperiments = Boolean(experiments && experiments.experiments.length > 0);

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Leads &amp; revenue</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              From enquiry through to won customer
            </p>
          </div>
          <span className="pill ocp-pill--good">Confirmed by CRM</span>
        </div>

        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Enquiries</dt>
            <dd className="analytics-stat__val num">{commercial.enquiries.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {commercial.qualified} qualified · {commercial.opportunities} open
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Won customers</dt>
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
            <dd className="analytics-stat__sub">Submit to first reply</dd>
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
          <p className="ocp-note ocp-pad" role="note">
            {commercial.unknownAttributionCount} of {commercial.enquiries} submission
            {commercial.enquiries === 1 ? "" : "s"} couldn’t be linked to a browser visit (direct
            contact, phone, or privacy-blocked).
          </p>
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
                        ({fmtPct(stage.conversionFromStartPct)})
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
                  <div
                    className="ocp-funnel__fill ocp-funnel__fill--host"
                    style={{ width: `${width}%` }}
                  />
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
            <h2 className="frame__title">Opportunities by stage</h2>
          </div>
          <ul className="ocp-bar-list">
            {commercial.pipelineStages.map((ps, idx) => (
              <li key={`${ps.pipelineName}-${ps.stageName}-${idx}`} className="ocp-bar-row">
                <div className="ocp-bar-row__top">
                  <span className="ocp-bar-row__title">{ps.stageName}</span>
                  <span className="ocp-bar-row__val num">
                    {ps.count} {ps.count === 1 ? "deal" : "deals"}
                  </span>
                </div>
                <div className="ocp-bar-row__sub">
                  <span>{ps.pipelineName}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By channel</h2>
          </div>
          {commercial.byChannel.length === 0 ? (
            <p className="field__hint ocp-pad">No attributed leads in this period yet.</p>
          ) : (
            <ul className="ocp-bar-list">
              {commercial.byChannel.map((c) => {
                const fill = Math.max(5, Math.round((c.enquiries / maxChannel) * 100));
                return (
                  <li key={c.channel} className="ocp-bar-row">
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div
                        className="ocp-bar-row__fill ocp-bar-row__fill--accent"
                        style={{ width: `${fill}%` }}
                      />
                    </div>
                    <div className="ocp-bar-row__top">
                      <span className="ocp-bar-row__title">
                        {CHANNEL_LABELS[c.channel] ?? c.channel}
                      </span>
                      <span className="ocp-bar-row__val num">
                        {c.enquiries} {c.enquiries === 1 ? "lead" : "leads"}
                      </span>
                    </div>
                    <div className="ocp-bar-row__sub">
                      <span>{c.wonCustomers} won</span>
                      {commercial.revenueVisible && c.revenueCents !== null && (
                        <span>{formatAud(c.revenueCents)}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By entry page</h2>
          </div>
          {commercial.byEntryPath.length === 0 ? (
            <p className="field__hint ocp-pad">No entry pages attributed yet.</p>
          ) : (
            <ul className="ocp-bar-list">
              {commercial.byEntryPath.map((ep) => {
                const fill = Math.max(5, Math.round((ep.enquiries / maxEntry) * 100));
                return (
                  <li key={ep.path} className="ocp-bar-row">
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div
                        className="ocp-bar-row__fill ocp-bar-row__fill--accent"
                        style={{ width: `${fill}%` }}
                      />
                    </div>
                    <div className="ocp-bar-row__top">
                      <span
                        className={
                          isUnattributedPath(ep.path)
                            ? "ocp-bar-row__title ocp-path-unattributed"
                            : "ocp-bar-row__title"
                        }
                      >
                        {resolvePageTitle(ep.path, titleMap)}
                      </span>
                      <span className="ocp-bar-row__val num">
                        {ep.enquiries} {ep.enquiries === 1 ? "lead" : "leads"}
                      </span>
                    </div>
                    <div className="ocp-bar-row__sub">
                      {!isUnattributedPath(ep.path) && <span>{fmtAttributionPath(ep.path)}</span>}
                      <span>{ep.wonCustomers} won</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {commercial.byCampaign.length > 0 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By campaign</h2>
          </div>
          <ul className="ocp-bar-list">
            {commercial.byCampaign.map((c, idx) => {
              const fill = Math.max(5, Math.round((c.enquiries / maxCampaign) * 100));
              return (
                <li key={`${c.campaign}-${idx}`} className="ocp-bar-row">
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div
                      className="ocp-bar-row__fill ocp-bar-row__fill--accent"
                      style={{ width: `${fill}%` }}
                    />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">{c.campaign}</span>
                    <span className="ocp-bar-row__val num">
                      {c.enquiries} {c.enquiries === 1 ? "lead" : "leads"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>
                      {c.utmSource ?? "—"} / {c.utmMedium ?? "—"}
                    </span>
                    <span>{c.wonCustomers} won</span>
                    {commercial.revenueVisible && c.revenueCents !== null && (
                      <span>{formatAud(c.revenueCents)}</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {hasExperiments && experiments && (
        <div className="frame">
          <div className="frame__head">
            <div>
              <h2 className="frame__title">Experiments</h2>
              <p className="field__hint" style={{ margin: "4px 0 0" }}>
                Variant comparison checked for sample size
              </p>
            </div>
          </div>

          <div className="ocp-card-grid">
            {experiments.experiments.map((exp) => (
              <div key={exp.experimentId} className="ocp-subcard">
                <div className="ocp-subcard__head">
                  <div>
                    <strong>{exp.name || exp.experimentKey}</strong>
                    {exp.primaryMetric && (
                      <div className="field__hint" style={{ margin: 0 }}>
                        Metric: {exp.primaryMetric}
                      </div>
                    )}
                  </div>
                  <div className="ocp-head-row">
                    {exp.status && <span className="pill">{exp.status}</span>}
                    <span
                      className={`pill ${exp.sampleSufficient ? "ocp-pill--good" : "ocp-pill--warn"}`}
                    >
                      {exp.sampleSufficient ? "Sufficient" : "Needs more data"}
                    </span>
                  </div>
                </div>
                <ul className="ocp-bar-list" style={{ padding: "10px 0 0" }}>
                  {exp.variants.map((v) => (
                    <li key={v.variant} className="ocp-bar-row">
                      <div className="ocp-bar-row__top">
                        <span className="ocp-bar-row__title">{v.variant}</span>
                        <span className="ocp-bar-row__val num">{fmtPct(v.conversionRatePct)}</span>
                      </div>
                      <div className="ocp-bar-row__sub">
                        <span className="pill">
                          {SAMPLE_STATUS_LABELS[v.sampleStatus] ?? v.sampleStatus}
                        </span>
                        <span>{v.sessions} visits</span>
                        <span>{v.confirmedLeads} leads</span>
                        {experiments.revenueVisible && v.attributedRevenueCents !== null && (
                          <span>{formatAud(v.attributedRevenueCents)}</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <MetricDefinitionsDisclosure definitions={experiments.metricDefinitions} />
        </div>
      )}

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Recent submissions</h2>
        </div>
        {commercial.recentAttributions.length === 0 ? (
          <p className="field__hint ocp-pad">No attributed submissions in this period yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {commercial.recentAttributions.map((row) => {
              const statusLabel =
                row.pipelineName || row.stageName
                  ? row.stageName ?? row.pipelineName ?? "Enquiry"
                  : row.wonCustomer
                    ? "Won"
                    : row.confirmedBooking
                      ? "Booked"
                      : row.qualified
                        ? "Qualified"
                        : row.status ?? "Enquiry";
              const entryTitle = resolvePageTitle(row.entryPath, titleMap);
              const convTitle = resolvePageTitle(row.conversionPath, titleMap);
              return (
                <li key={row.id} className="ocp-bar-row">
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">
                      {CHANNEL_LABELS[row.sourceChannel] ?? row.sourceChannel}
                      <span className="field__hint" style={{ fontWeight: 400, marginLeft: 8 }}>
                        {fmtShortDate(row.submittedAt)}
                      </span>
                    </span>
                    <span className="ocp-bar-row__badges">
                      <span className={`pill ${row.wonCustomer ? "ocp-pill--good" : ""}`}>
                        {statusLabel}
                      </span>
                      {commercial.revenueVisible && row.valueCents !== null && (
                        <strong className="num" style={{ fontSize: 13 }}>
                          {formatAud(row.valueCents)}
                        </strong>
                      )}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>
                      {entryTitle} → {convTitle}
                    </span>
                    {row.responseMinutes !== null && (
                      <span>{fmtMins(row.responseMinutes)} response</span>
                    )}
                    {!row.sessionKey && <span>Unlinked visit</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="ocp-foot-meta">
        <span>
          {commercial.dataQuality.sampleSize.toLocaleString()} submissions ·{" "}
          {commercial.dataQuality.windowDays}d window
        </span>
      </div>
    </div>
  );
}
