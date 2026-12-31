import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { WebsiteAnalyticsSummary } from "@tavelle/contracts";
import { getWebsiteAnalytics } from "../lib/api";
import { fetchApiCached, getViewCache } from "../lib/view-cache";
import { SegmentedControl } from "./ui";

const CHANNEL_LABEL: Record<string, string> = {
  direct: "Direct",
  organic: "Organic",
  social: "Social",
  referral: "Referral",
};

/** Compact, evenly-gridded website performance card shown on the Overview dashboard. */
export function WebsiteAnalyticsCard({
  businessId,
  initialData,
}: {
  businessId: string;
  initialData?: WebsiteAnalyticsSummary | null;
}) {
  const [days, setDays] = useState<7 | 30>(30);
  const [data, setData] = useState<WebsiteAnalyticsSummary | null>(
    () =>
      initialData ??
      getViewCache<WebsiteAnalyticsSummary>(businessId, "overview:website:30") ??
      null,
  );
  const [busy, setBusy] = useState(false);

  // Sync if Overview's atomic batch passes or refreshes the 30d snapshot.
  useEffect(() => {
    if (days === 30 && initialData) {
      setData(initialData);
    }
  }, [days, initialData]);

  useEffect(() => {
    const cached = getViewCache<WebsiteAnalyticsSummary>(businessId, `overview:website:${days}`);
    if (cached) setData(cached);
    setBusy(!cached && days !== 30);

    let cancelled = false;
    void fetchApiCached(businessId, `overview:website:${days}`, () => getWebsiteAnalytics(days)).then(
      (res) => {
        if (cancelled) return;
        setBusy(false);
        if (res.ok) setData(res.data);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [businessId, days]);

  function onRangeChange(next: string) {
    const range: 7 | 30 = next === "7" ? 7 : 30;
    const cached = getViewCache<WebsiteAnalyticsSummary>(businessId, `overview:website:${range}`);
    if (cached) {
      setData(cached);
      setBusy(false);
    } else {
      setBusy(true);
    }
    setDays(range);
  }

  const totalLeads = (data?.totals.bookings ?? 0) + (data?.totals.enquiries ?? 0);
  const totalClicks =
    (data?.totals.callClicks ?? 0) +
    (data?.totals.whatsappClicks ?? 0) +
    (data?.totals.bookingClicks ?? 0);

  const maxPageViews = Math.max(1, ...(data?.topPages ?? []).map((p) => p.views));
  const maxSourceVisits = Math.max(1, ...(data?.sources ?? []).map((s) => s.visits));
  const hasDetail = Boolean(data && (data.topPages.length > 0 || data.sources.length > 0));

  return (
    <section
      className="frame analytics-card"
      data-busy={busy ? "1" : undefined}
      aria-labelledby="website-analytics-heading"
    >
      <div className="frame__head analytics-head">
        <div className="analytics-head__title">
          <h2 id="website-analytics-heading" className="frame__title">
            Website
          </h2>
          {data?.analyticsEnabled && (
            <span className="analytics-live" title="Tracking endpoint active">
              <span className="analytics-live__dot" aria-hidden="true" />
              Live
            </span>
          )}
        </div>
        <SegmentedControl
          label="Analytics range"
          value={String(days)}
          options={[
            { value: "7", label: "7d" },
            { value: "30", label: "30d" },
          ]}
          onChange={onRangeChange}
        />
      </div>

      {!data ? (
        <div className="analytics-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="analytics-stat">
              <span className="skeleton" style={{ width: "52%" }} />
              <span className="skeleton" style={{ width: "36%", height: "22px" }} />
              <span className="skeleton" style={{ width: "68%" }} />
            </div>
          ))}
        </div>
      ) : !data.analyticsEnabled ? (
        <div className="analytics-empty">
          <p className="field__hint" style={{ margin: 0 }}>
            Tracking isn’t connected yet. Generate a write-only tracking URL in settings to see visits, leads, and taps here.
          </p>
          <Link className="btn btn--ghost btn--sm" to="/app/settings#website-analytics">
            Set up tracking
          </Link>
        </div>
      ) : (
        <>
          <dl className="analytics-grid">
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Visits</dt>
              <dd className="analytics-stat__val num">
                {data.totals.estimatedVisits.toLocaleString()}
              </dd>
              <dd className="analytics-stat__sub">
                {data.totals.pageViews.toLocaleString()} page view
                {data.totals.pageViews === 1 ? "" : "s"}
              </dd>
            </div>
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Leads</dt>
              <dd className="analytics-stat__val num">{totalLeads.toLocaleString()}</dd>
              <dd className="analytics-stat__sub">
                {data.totals.bookings} booking{data.totals.bookings === 1 ? "" : "s"} ·{" "}
                {data.totals.enquiries} enquir{data.totals.enquiries === 1 ? "y" : "ies"}
              </dd>
            </div>
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Conversion</dt>
              <dd className="analytics-stat__val num">
                {data.totals.conversionRate !== null ? `${data.totals.conversionRate}%` : "—"}
              </dd>
              <dd className="analytics-stat__sub">Visits to leads</dd>
            </div>
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Site taps</dt>
              <dd className="analytics-stat__val num">{totalClicks.toLocaleString()}</dd>
              <dd className="analytics-stat__sub">
                {totalClicks > 0
                  ? `${data.totals.callClicks} call · ${data.totals.whatsappClicks} WA · ${data.totals.bookingClicks} book`
                  : "Calls, WhatsApp & book"}
              </dd>
            </div>
          </dl>

          {hasDetail && (
            <div className="analytics-split">
              <div className="analytics-col">
                <h3 className="analytics-col__title">Top pages</h3>
                {data.topPages.length === 0 ? (
                  <p className="analytics-col__empty">No page views yet.</p>
                ) : (
                  <ul className="analytics-bars">
                    {data.topPages.slice(0, 5).map((p) => (
                      <li
                        key={p.path}
                        className="analytics-bar analytics-bar--page"
                        style={
                          {
                            "--bar-pct": `${Math.max(4, Math.round((p.views / maxPageViews) * 100))}%`,
                          } as React.CSSProperties
                        }
                      >
                        <span className="analytics-bar__label analytics-bar__path">
                          {p.path === "/_unattributed" ? "Source unknown" : p.path}
                        </span>
                        <span className="analytics-bar__val num">{p.views.toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="analytics-col">
                <h3 className="analytics-col__title">Traffic sources</h3>
                {data.sources.length === 0 ? (
                  <p className="analytics-col__empty">No referrer data yet.</p>
                ) : (
                  <ul className="analytics-bars">
                    {data.sources.slice(0, 5).map((s) => (
                      <li
                        key={`${s.host}:${s.channel}`}
                        className="analytics-bar analytics-bar--src"
                        style={
                          {
                            "--bar-pct": `${Math.max(4, Math.round((s.visits / maxSourceVisits) * 100))}%`,
                          } as React.CSSProperties
                        }
                      >
                        <span className="analytics-bar__src">
                          <span className="analytics-bar__label">{s.host}</span>
                          <span className="analytics-bar__tag">
                            {CHANNEL_LABEL[s.channel] ?? s.channel}
                          </span>
                        </span>
                        <span className="analytics-bar__val num">{s.visits.toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          <div className="analytics-foot">
            <Link className="analytics-foot__link" to="/app/website">
              Full website analytics →
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
