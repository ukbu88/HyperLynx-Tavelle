import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { WebsiteAnalyticsSummary } from "@tavelle/contracts";
import { getWebsiteAnalytics } from "../lib/api";

const CHANNEL_LABEL: Record<string, string> = {
  direct: "Direct",
  organic: "Organic search",
  social: "Social",
  referral: "Referral",
};

/** Compact website performance summary shown on the Overview dashboard. */
export function WebsiteAnalyticsCard({ businessId }: { businessId: string }) {
  const [days, setDays] = useState<7 | 30>(30);
  const [data, setData] = useState<WebsiteAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (range: 7 | 30) => {
    setLoading(true);
    const res = await getWebsiteAnalytics(range);
    setLoading(false);
    if (res.ok) setData(res.data);
  }, []);

  useEffect(() => {
    void load(days);
  }, [businessId, days, load]);

  const totalLeads = (data?.totals.bookings ?? 0) + (data?.totals.enquiries ?? 0);
  const totalClicks =
    (data?.totals.callClicks ?? 0) +
    (data?.totals.whatsappClicks ?? 0) +
    (data?.totals.bookingClicks ?? 0);

  return (
    <section className="frame" aria-labelledby="website-analytics-heading" style={{ marginTop: "var(--space-5)" }}>
      <div className="frame__head dash__head">
        <h2 id="website-analytics-heading" className="frame__title">
          Website performance
        </h2>
        <div className="views views--inline" role="group" aria-label="Analytics range">
          {([7, 30] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={days === p}
              className={days === p ? "view view--active" : "view"}
              onClick={() => setDays(p)}
            >
              {p}d
            </button>
          ))}
        </div>
      </div>

      {loading && !data ? (
        <div className="frame__state">
          <span className="skeleton" style={{ width: "45%" }} />
        </div>
      ) : data && !data.analyticsEnabled ? (
        <div className="portal-home__block stack">
          <p className="field__hint">
            Website tracking isn’t switched on yet. Generate a write-only tracking URL in settings to start seeing visits, clicks, and bookings here.
          </p>
          <div>
            <Link className="btn btn--ghost btn--sm" to="/app/settings#website-analytics">
              Set up website analytics
            </Link>
          </div>
        </div>
      ) : data ? (
        <div className="portal-home__block stack">
          <dl className="figures">
            <div className="figure">
              <dt>Page views</dt>
              <dd className="num">{data.totals.pageViews.toLocaleString()}</dd>
            </div>
            <div className="figure">
              <dt>Estimated visits</dt>
              <dd className="num">{data.totals.estimatedVisits.toLocaleString()}</dd>
            </div>
            <div className="figure">
              <dt>Bookings &amp; enquiries</dt>
              <dd className="num">
                {totalLeads.toLocaleString()}
                {data.totals.conversionRate !== null ? (
                  <span className="field__hint" style={{ marginLeft: "0.4rem", fontWeight: 400 }}>
                    ({data.totals.conversionRate}%)
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="figure">
              <dt>Call &amp; book clicks</dt>
              <dd className="num">{totalClicks.toLocaleString()}</dd>
            </div>
          </dl>

          <p className="field__hint" style={{ margin: 0 }}>
            Breakdown — Bookings: {data.totals.bookings} · Enquiries: {data.totals.enquiries} · Call: {data.totals.callClicks} · WhatsApp: {data.totals.whatsappClicks} · Book buttons: {data.totals.bookingClicks}
          </p>

          {(data.topPages.length > 0 || data.sources.length > 0) && (
            <div
              style={{
                display: "grid",
                gap: "1rem",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              }}
            >
              <div>
                <h3 className="field__hint" style={{ fontWeight: 600, marginBottom: "0.4rem" }}>
                  Most viewed pages
                </h3>
                {data.topPages.length === 0 ? (
                  <p className="field__hint">No page views yet.</p>
                ) : (
                  <ul className="rows">
                    {data.topPages.slice(0, 6).map((p) => (
                      <li key={p.path} className="rows__link" style={{ justifyContent: "space-between", display: "flex" }}>
                        <span className="rows__name" style={{ fontFamily: "var(--font-mono, monospace)", fontSize: "0.85em" }}>
                          {p.path}
                        </span>
                        <span className="rows__date num">{p.views}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h3 className="field__hint" style={{ fontWeight: 600, marginBottom: "0.4rem" }}>
                  Traffic sources
                </h3>
                {data.sources.length === 0 ? (
                  <p className="field__hint">No referrer data yet.</p>
                ) : (
                  <ul className="rows">
                    {data.sources.slice(0, 6).map((s) => (
                      <li key={`${s.host}:${s.channel}`} className="rows__link" style={{ justifyContent: "space-between", display: "flex" }}>
                        <span className="rows__stack">
                          <span className="rows__name">{s.host}</span>
                          <span className="rows__sub">{CHANNEL_LABEL[s.channel] ?? s.channel}</span>
                        </span>
                        <span className="rows__date num">{s.visits} visits</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
