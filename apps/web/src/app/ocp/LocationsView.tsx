import type { OcpLocationsData } from "../../lib/api";

export function LocationsView({ data }: { data: OcpLocationsData }) {
  const maxState = Math.max(1, ...data.byState.map((s) => s.sessions));
  const maxArea = Math.max(1, ...data.byArea.map((a) => a.sessions));
  const maxSuburb = Math.max(1, ...data.confirmedSuburbs.map((s) => s.count));

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Visitor &amp; customer locations</h2>
          <span className="pill">No IPs stored</span>
        </div>
        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Locations captured</dt>
            <dd className="analytics-stat__val num">
              {data.totals.sessionsWithGeo.toLocaleString()}
            </dd>
            <dd className="analytics-stat__sub">
              {data.totals.totalSessions > 0
                ? `${data.totals.geoCoveragePct}% of ${data.totals.totalSessions} visits`
                : "No visits yet"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">States / regions</dt>
            <dd className="analytics-stat__val num">{data.totals.uniqueStates}</dd>
            <dd className="analytics-stat__sub">Network routing</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Cities &amp; postcodes</dt>
            <dd className="analytics-stat__val num">{data.totals.uniqueAreas}</dd>
            <dd className="analytics-stat__sub">Approximate area</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Confirmed suburbs</dt>
            <dd className="analytics-stat__val num">{data.totals.confirmedSuburbCount}</dd>
            <dd className="analytics-stat__sub">From CRM addresses</dd>
          </div>
        </dl>
      </div>

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By state / region</h2>
            <span className="field__hint" style={{ margin: 0 }}>
              Network estimate
            </span>
          </div>
          {data.byState.length === 0 ? (
            <p className="field__hint ocp-pad">
              Location tracking is now active. New visits arriving through Cloudflare will appear
              here automatically by country and state without storing IP addresses.
            </p>
          ) : (
            <ul className="ocp-bar-list">
              {data.byState.map((s) => {
                const label =
                  s.regionCode && s.countryCode === "AU"
                    ? `${s.regionName || s.regionCode} (${s.regionCode})`
                    : `${s.regionName || s.regionCode || s.countryCode}`;
                const fill = Math.max(4, Math.round((s.sessions / maxState) * 100));
                return (
                  <li key={`${s.countryCode}-${s.regionCode}-${s.regionName}`} className="ocp-bar-row">
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                    </div>
                    <div className="ocp-bar-row__top">
                      <span className="ocp-bar-row__title">{label}</span>
                      <span className="ocp-bar-row__val num">
                        {s.sessions} {s.sessions === 1 ? "visit" : "visits"}
                      </span>
                    </div>
                    <div className="ocp-bar-row__sub">
                      <span>{s.countryCode}</span>
                      <span>{s.sharePct}% share</span>
                      <span>{s.pageviews} views</span>
                      {s.conversions > 0 && <span>{s.conversions} leads</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Confirmed customer suburbs</h2>
            <span className="field__hint" style={{ margin: 0 }}>
              Exact from CRM
            </span>
          </div>
          {data.confirmedSuburbs.length === 0 ? (
            <p className="field__hint ocp-pad">
              No suburb data recorded on customer profiles yet. Confirmed enquiries with a suburb
              or postcode will appear here automatically.
            </p>
          ) : (
            <ul className="ocp-bar-list">
              {data.confirmedSuburbs.map((s) => {
                const fill = Math.max(6, Math.round((s.count / maxSuburb) * 100));
                const meta = [s.state, s.postcode].filter(Boolean).join(" ");
                return (
                  <li key={`${s.suburb}-${s.state}-${s.postcode}`} className="ocp-bar-row">
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div
                        className="ocp-bar-row__fill ocp-bar-row__fill--accent"
                        style={{ width: `${fill}%` }}
                      />
                    </div>
                    <div className="ocp-bar-row__top">
                      <span className="ocp-bar-row__title">{s.suburb}</span>
                      <span className="ocp-bar-row__val num">
                        {s.count} {s.count === 1 ? "customer" : "customers"}
                      </span>
                    </div>
                    {meta && (
                      <div className="ocp-bar-row__sub">
                        <span>{meta}</span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {data.byArea.length > 0 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By city &amp; postcode area</h2>
            <span className="field__hint" style={{ margin: 0 }}>
              Approximate network area
            </span>
          </div>
          <ul className="ocp-bar-list">
            {data.byArea.map((a) => {
              const fill = Math.max(4, Math.round((a.sessions / maxArea) * 100));
              const title = a.postalCode ? `${a.city} · ${a.postalCode}` : a.city;
              return (
                <li
                  key={`${a.countryCode}-${a.regionCode}-${a.city}-${a.postalCode}`}
                  className="ocp-bar-row"
                >
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">{title}</span>
                    <span className="ocp-bar-row__val num">
                      {a.sessions} {a.sessions === 1 ? "visit" : "visits"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{[a.regionCode || a.regionName, a.countryCode].filter(Boolean).join(", ")}</span>
                    <span>{a.sharePct}% share</span>
                    <span>{a.pageviews} views</span>
                    {a.intentClicks > 0 && <span>{a.intentClicks} clicks</span>}
                    {a.conversions > 0 && <span>{a.conversions} leads</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="ocp-note">{data.accuracyNote}</p>
    </div>
  );
}
