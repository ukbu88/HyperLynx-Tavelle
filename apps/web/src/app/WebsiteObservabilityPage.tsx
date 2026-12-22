import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { formatAud } from "@tavelle/contracts";
import {
  getOcpAiAgents,
  getOcpAttribution,
  getOcpContentPerformance,
  getOcpHealth,
  getOcpHeatmaps,
  getOcpJourneys,
  getOcpOverview,
  type OcpAiAgentsData,
  type OcpAttributionData,
  type OcpContentPerformanceData,
  type OcpHealthData,
  type OcpHeatmapsData,
  type OcpJourneysData,
  type OcpOverviewData,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, setViewCache } from "../lib/view-cache";
import { PageHeader, SegmentedControl } from "./ui";
import { PageGate } from "./PageGate";
import "./ocp.css";

type TabId =
  | "overview"
  | "traffic"
  | "journeys"
  | "heatmaps"
  | "conversions"
  | "content"
  | "ai_agents"
  | "health";

const AGENT_CLASS_LABELS: Record<string, string> = {
  ai_user_fetch: "Live fetch",
  ai_search_crawler: "Search crawler",
  ai_training_crawler: "Training crawler",
  ai_browser_agent: "Browser agent",
};

const AGENT_SIGNAL_LABELS: Record<string, string> = {
  cryptographic_header_present: "Web Bot Auth",
  self_declared_ua: "Self-declared UA",
  heuristic_browser: "Browser signal",
};

const CHANNEL_LABELS: Record<string, string> = {
  organic: "Organic search",
  ai_assistant: "AI assistants",
  direct: "Direct",
  social: "Social",
  paid: "Paid",
  referral: "Referral",
  unknown: "Unknown",
};

function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function fmtMins(mins: number | null | undefined): string {
  if (mins === null || mins === undefined) return "—";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round((mins / 60) * 10) / 10;
  return `${hrs}h`;
}

function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-AU", { month: "short", day: "numeric" });
  } catch {
    return "—";
  }
}

export function WebsiteObservabilityPage() {
  const { activeBusiness } = useWorkspace();
  const [tab, setTab] = useState<TabId>("overview");
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [environmentId, setEnvironmentId] = useState("");
  const [device, setDevice] = useState("all");
  const [channel, setChannel] = useState("all");
  const [pathFilter, setPathFilter] = useState("");
  const [pageVersion, setPageVersion] = useState("all");
  const [viewportBucket, setViewportBucket] = useState("all");

  const [overview, setOverview] = useState<OcpOverviewData | null>(
    () =>
      getViewCache<OcpOverviewData>(activeBusiness.id, "ocp:overview:30:all:all:all:") ??
      getViewCache<OcpOverviewData>(activeBusiness.id, "ocp:overview:30:all:all:") ??
      null,
  );
  const [journeys, setJourneys] = useState<OcpJourneysData | null>(
    () => getViewCache<OcpJourneysData>(activeBusiness.id, "ocp:journeys:30:all:all:all:") ?? null,
  );
  const [heatmaps, setHeatmaps] = useState<OcpHeatmapsData | null>(
    () =>
      getViewCache<OcpHeatmapsData>(activeBusiness.id, "ocp:heatmaps:30:all:all:all::all:all") ??
      null,
  );
  const [content, setContent] = useState<OcpContentPerformanceData | null>(
    () =>
      getViewCache<OcpContentPerformanceData>(
        activeBusiness.id,
        "ocp:content:30:all:all:all:",
      ) ?? null,
  );
  const [aiAgents, setAiAgents] = useState<OcpAiAgentsData | null>(
    () =>
      getViewCache<OcpAiAgentsData>(activeBusiness.id, "ocp:ai_agents:30:all:all:all:") ?? null,
  );
  const [attribution, setAttribution] = useState<OcpAttributionData | null>(
    () =>
      getViewCache<OcpAttributionData>(activeBusiness.id, "ocp:conversions:30:all:all:all:") ??
      null,
  );
  const [health, setHealth] = useState<OcpHealthData | null>(
    () => getViewCache<OcpHealthData>(activeBusiness.id, "ocp:health:30:all:all:all:") ?? null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filters = useMemo(
    () => ({
      days,
      ...(environmentId ? { environmentId } : {}),
      device,
      channel,
      ...(pathFilter.trim() ? { path: pathFilter.trim() } : {}),
    }),
    [days, environmentId, device, channel, pathFilter],
  );

  const loadTab = useCallback(async () => {
    const bid = activeBusiness.id;
    const baseKey = `${days}:${environmentId || "all"}:${device}:${channel}:${pathFilter.trim()}`;
    const ovKey = `ocp:overview:${baseKey}`;
    const cacheId =
      tab === "overview" || tab === "traffic"
        ? ovKey
        : tab === "heatmaps"
          ? `ocp:heatmaps:${baseKey}:${pageVersion}:${viewportBucket}`
          : `ocp:${tab}:${baseKey}`;

    // Synchronously hydrate from cache if available so tab/filter switches paint on Frame 0.
    let hasCached = false;
    if (tab === "overview" || tab === "traffic") {
      const c = getViewCache<OcpOverviewData>(bid, ovKey);
      if (c) {
        setOverview(c);
        hasCached = true;
      }
    } else if (tab === "journeys") {
      const c = getViewCache<OcpJourneysData>(bid, cacheId);
      if (c) {
        setJourneys(c);
        hasCached = true;
      }
    } else if (tab === "heatmaps") {
      const c = getViewCache<OcpHeatmapsData>(bid, cacheId);
      if (c) {
        setHeatmaps(c);
        hasCached = true;
      }
    } else if (tab === "conversions") {
      const c = getViewCache<OcpAttributionData>(bid, cacheId);
      if (c) {
        setAttribution(c);
        hasCached = true;
      }
    } else if (tab === "content") {
      const c = getViewCache<OcpContentPerformanceData>(bid, cacheId);
      if (c) {
        setContent(c);
        hasCached = true;
      }
    } else if (tab === "ai_agents") {
      const c = getViewCache<OcpAiAgentsData>(bid, cacheId);
      if (c) {
        setAiAgents(c);
        hasCached = true;
      }
    } else if (tab === "health") {
      const c = getViewCache<OcpHealthData>(bid, cacheId);
      if (c) {
        setHealth(c);
        hasCached = true;
      }
    }

    setRefreshing(!hasCached);
    setError(null);

    if (tab === "overview" || tab === "traffic") {
      const res = await fetchApiCached(bid, ovKey, () => getOcpOverview(filters));
      if (res.ok) {
        setOverview(res.data);
        setViewCache(bid, ovKey, res.data);
      } else setError(res.error ?? "Couldn’t load website overview.");
    } else if (tab === "journeys") {
      const res = await fetchApiCached(bid, cacheId, () => getOcpJourneys(filters));
      if (res.ok) {
        setJourneys(res.data);
        setViewCache(bid, cacheId, res.data);
      } else setError(res.error ?? "Couldn’t load visitor journeys.");
    } else if (tab === "heatmaps") {
      const res = await fetchApiCached(bid, cacheId, () =>
        getOcpHeatmaps({ ...filters, pageVersion, viewportBucket }),
      );
      if (res.ok) {
        setHeatmaps(res.data);
        setViewCache(bid, cacheId, res.data);
      } else setError(res.error ?? "Couldn’t load heatmaps.");
    } else if (tab === "conversions") {
      const res = await fetchApiCached(bid, cacheId, () => getOcpAttribution(filters));
      if (res.ok) {
        setAttribution(res.data);
        setViewCache(bid, cacheId, res.data);
      } else setError(res.error ?? "Couldn’t load lead attribution.");
    } else if (tab === "content") {
      const res = await fetchApiCached(bid, cacheId, () => getOcpContentPerformance(filters));
      if (res.ok) {
        setContent(res.data);
        setViewCache(bid, cacheId, res.data);
      } else setError(res.error ?? "Couldn’t load content performance.");
    } else if (tab === "ai_agents") {
      const res = await fetchApiCached(bid, cacheId, () => getOcpAiAgents(filters));
      if (res.ok) {
        setAiAgents(res.data);
        setViewCache(bid, cacheId, res.data);
      } else setError(res.error ?? "Couldn’t load AI agent activity.");
    } else if (tab === "health") {
      const res = await fetchApiCached(bid, cacheId, () => getOcpHealth(filters));
      if (res.ok) {
        setHealth(res.data);
        setViewCache(bid, cacheId, res.data);
      } else setError(res.error ?? "Couldn’t load website health.");
    }
    setRefreshing(false);
  }, [activeBusiness.id, tab, days, environmentId, device, channel, pathFilter, filters, pageVersion, viewportBucket]);

  useEffect(() => {
    void loadTab();
  }, [activeBusiness.id, loadTab]);

  const envOptions = overview?.environments ?? [];
  const activeTabReady =
    tab === "overview" || tab === "traffic"
      ? overview !== null
      : tab === "journeys"
        ? journeys !== null
        : tab === "heatmaps"
          ? heatmaps !== null
          : tab === "conversions"
            ? attribution !== null
            : tab === "content"
              ? content !== null
              : tab === "ai_agents"
                ? aiAgents !== null
                : health !== null;

  return (
    <PageGate ready={overview !== null || error !== null}>
      <div className="ocp-page">
      <PageHeader
        title="Website observability"
        actions={
          <Link className="btn btn--ghost btn--sm" to="/app/settings#website-analytics">
            Tracking settings
          </Link>
        }
      />

      <div className="frame ocp-filters">
        <SegmentedControl
          label="Date range"
          value={String(days)}
          options={[
            { value: "7", label: "7d" },
            { value: "30", label: "30d" },
            { value: "90", label: "90d" },
          ]}
          onChange={(v) => setDays(v === "7" ? 7 : v === "90" ? 90 : 30)}
        />
        {envOptions.length > 0 && (
          <select
            aria-label="Website environment"
            value={environmentId}
            onChange={(e) => setEnvironmentId(e.target.value)}
          >
            <option value="">All sites ({envOptions.length})</option>
            {envOptions.map((env) => (
              <option key={env.id} value={env.id}>
                {env.name} ({env.environment})
              </option>
            ))}
          </select>
        )}
        <select aria-label="Device category" value={device} onChange={(e) => setDevice(e.target.value)}>
          <option value="all">All devices</option>
          <option value="mobile">Mobile</option>
          <option value="desktop">Desktop</option>
          <option value="tablet">Tablet</option>
        </select>
        <select aria-label="Traffic source" value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="all">All sources</option>
          {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        {tab !== "heatmaps" && (
          <input
            type="search"
            placeholder="Filter path (e.g. /work)"
            value={pathFilter}
            onChange={(e) => setPathFilter(e.target.value)}
            aria-label="Filter by path"
          />
        )}
      </div>

      <div className="ocp-tabs-wrap">
        <SegmentedControl
          label="Observability section"
          value={tab}
          options={[
            { value: "overview", label: "Overview" },
            { value: "traffic", label: "Traffic" },
            { value: "journeys", label: "Journeys" },
            { value: "heatmaps", label: "Heatmaps" },
            { value: "conversions", label: "Conversions" },
            { value: "content", label: "Content" },
            { value: "ai_agents", label: "AI Agents" },
            { value: "health", label: "Health" },
          ]}
          onChange={(v) => setTab(v as TabId)}
        />
      </div>

      {error && (
        <div className="frame">
          <div className="frame__state">
            <p className="form__error" role="alert">
              {error}
            </p>
          </div>
        </div>
      )}

      <PageGate ready={activeTabReady || error !== null} delayMs={160}>
        <div className={refreshing && activeTabReady ? "ocp-panel ocp-panel--busy" : "ocp-panel"}>
          {!error && tab === "overview" && overview && (
            <OverviewTab data={overview} />
          )}
          {!error && tab === "traffic" && overview && (
            <TrafficTab data={overview} />
          )}
          {!error && tab === "journeys" && journeys && (
            <JourneysTab data={journeys} />
          )}
          {!error && tab === "heatmaps" && heatmaps && (
            <HeatmapsTab
              data={heatmaps}
              onSelectPath={setPathFilter}
              onSelectVersion={setPageVersion}
              onSelectViewport={setViewportBucket}
            />
          )}
          {!error && tab === "conversions" && attribution && (
            <ConversionsTab data={attribution} />
          )}
          {!error && tab === "content" && content && (
            <ContentTab data={content} />
          )}
          {!error && tab === "ai_agents" && aiAgents && (
            <AiAgentsTab data={aiAgents} />
          )}
          {!error && tab === "health" && health && (
            <HealthTab data={health} />
          )}
        </div>
      </PageGate>
    </div>
    </PageGate>
  );
}

function OverviewTab({ data }: { data: OcpOverviewData }) {
  const intents =
    data.measured.callClicks +
    data.measured.whatsappClicks +
    data.measured.bookingClicks +
    data.measured.formStarts;
  const confirmed = data.measured.confirmedEnquiries + data.measured.confirmedBookings;
  const maxViews = Math.max(1, ...data.dailySeries.map((d) => d.pageviews));

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Key metrics</h2>
          <span className="field__hint" style={{ margin: 0 }}>
            Measured counts separated from session estimates
          </span>
        </div>
        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Pageviews (measured)</dt>
            <dd className="analytics-stat__val num">{data.measured.pageviews.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">First-party cookieless</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Sessions (estimated)</dt>
            <dd className="analytics-stat__val num">{data.estimated.sessions.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">Per-site sessionStorage</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Intent clicks (measured)</dt>
            <dd className="analytics-stat__val num">{intents.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {data.measured.callClicks} call · {data.measured.bookingClicks} book ·{" "}
              {data.measured.formStarts} form
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Confirmed leads</dt>
            <dd className="analytics-stat__val num">{confirmed.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {data.estimated.conversionRatePct !== null
                ? `${data.estimated.conversionRatePct}% of sessions`
                : "Server-confirmed"}
            </dd>
          </div>
        </dl>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Daily traffic trend</h2>
        </div>
        <div className="ocp-spark" role="img" aria-label="Daily pageview trend">
          {data.dailySeries.map((day) => {
            const pct = Math.max(2, Math.round((day.pageviews / maxViews) * 100));
            return (
              <div
                key={day.day}
                className="ocp-spark__col"
                title={`${day.day}: ${day.pageviews} views, ${day.confirmedLeads} leads`}
              >
                <div className="ocp-spark__bar" style={{ height: `${pct}%` }} />
              </div>
            );
          })}
        </div>
        <div className="ocp-spark__axis">
          <span>{data.dailySeries[0]?.day ?? ""}</span>
          <span>{data.dailySeries[data.dailySeries.length - 1]?.day ?? ""}</span>
        </div>
      </div>

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Top pages</h2>
          </div>
          {data.topPages.length === 0 ? (
            <p className="field__hint ocp-pad">No pageviews recorded in this range.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="ocp-table">
                <thead>
                  <tr>
                    <th>Path</th>
                    <th className="num">Views</th>
                    <th className="num">Avg scroll</th>
                    <th className="num">Intents</th>
                    <th className="num">Leads</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topPages.slice(0, 10).map((p) => (
                    <tr key={p.path}>
                      <td className="mono">{p.path}</td>
                      <td className="num" data-label="Views">{p.pageviews.toLocaleString()}</td>
                      <td className="num" data-label="Avg scroll">{p.avgScrollPct !== null ? `${p.avgScrollPct}%` : "—"}</td>
                      <td className="num" data-label="Intents">{p.intentClicks}</td>
                      <td className="num" data-label="Leads">{p.confirmedLeads}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Acquisition channels</h2>
          </div>
          {data.channels.length === 0 ? (
            <p className="field__hint ocp-pad">No acquisition data yet.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="ocp-table">
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th className="num">Sessions</th>
                    <th className="num">Views</th>
                    <th className="num">Leads</th>
                  </tr>
                </thead>
                <tbody>
                  {data.channels.map((ch) => (
                    <tr key={ch.channel}>
                      <td>{CHANNEL_LABELS[ch.channel] ?? ch.channel}</td>
                      <td className="num" data-label="Sessions">{ch.sessions}</td>
                      <td className="num" data-label="Views">{ch.pageviews}</td>
                      <td className="num" data-label="Leads">{ch.conversions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TrafficTab({ data }: { data: OcpOverviewData }) {
  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Channels (unknown never merged into direct)</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Channel</th>
                <th className="num">Sessions (est.)</th>
                <th className="num">Pageviews (measured)</th>
                <th className="num">Confirmed leads</th>
              </tr>
            </thead>
            <tbody>
              {data.channels.length === 0 ? (
                <tr>
                  <td colSpan={4} className="field__hint">
                    No traffic recorded yet.
                  </td>
                </tr>
              ) : (
                data.channels.map((ch) => (
                  <tr key={ch.channel}>
                    <td>{CHANNEL_LABELS[ch.channel] ?? ch.channel}</td>
                    <td className="num" data-label="Sessions (est.)">{ch.sessions}</td>
                    <td className="num" data-label="Pageviews">{ch.pageviews}</td>
                    <td className="num" data-label="Confirmed leads">{ch.conversions}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">UTM campaigns</h2>
          </div>
          {data.campaigns.length === 0 ? (
            <p className="field__hint ocp-pad">No UTM-tagged campaigns seen in this period.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="ocp-table">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Source / Medium</th>
                    <th className="num">Sessions</th>
                    <th className="num">Converted</th>
                  </tr>
                </thead>
                <tbody>
                  {data.campaigns.map((c, idx) => (
                    <tr key={`${c.utmCampaign}-${idx}`}>
                      <td>{c.utmCampaign}</td>
                      <td data-label="Source / Medium">
                        {c.utmSource ?? "—"} / {c.utmMedium ?? "—"}
                      </td>
                      <td className="num" data-label="Sessions">{c.sessions}</td>
                      <td className="num" data-label="Converted">{c.conversions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Devices &amp; scroll depth</h2>
          </div>
          {data.devices.length === 0 ? (
            <p className="field__hint ocp-pad">No device data yet.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="ocp-table">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th className="num">Sessions</th>
                    <th className="num">Views</th>
                    <th className="num">Avg scroll</th>
                  </tr>
                </thead>
                <tbody>
                  {data.devices.map((d) => (
                    <tr key={d.device}>
                      <td style={{ textTransform: "capitalize" }}>{d.device}</td>
                      <td className="num" data-label="Sessions">{d.sessions}</td>
                      <td className="num" data-label="Views">{d.pageviews}</td>
                      <td className="num" data-label="Avg scroll">{d.avgMaxScrollPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function JourneysTab({ data }: { data: OcpJourneysData }) {
  const f = data.funnel;
  const max = Math.max(1, f.totalSessions);
  const steps = [
    { label: "Total sessions (est.)", count: f.totalSessions },
    { label: "Viewed service, work, or article", count: f.viewedServiceOrContent },
    { label: "Reached booking or contact", count: f.reachedBookingOrContact },
    { label: "Clicked CTA or started form", count: f.startedFormOrClickedCta },
    { label: "Confirmed lead", count: f.confirmedLeads },
  ];

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Conversion funnel</h2>
        </div>
        <div className="ocp-funnel">
          {steps.map((s) => (
            <div key={s.label} className="ocp-funnel__row">
              <div className="ocp-funnel__meta">
                <span>{s.label}</span>
                <span className="num">
                  <strong>{s.count}</strong>{" "}
                  <span className="field__hint">({Math.round((s.count / max) * 100)}%)</span>
                </span>
              </div>
              <div className="ocp-funnel__track">
                <div
                  className="ocp-funnel__fill"
                  style={{ width: `${Math.max(2, Math.round((s.count / max) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Top entry pages</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Path</th>
                  <th className="num">Sessions</th>
                  <th className="num">Converted</th>
                </tr>
              </thead>
              <tbody>
                {data.topEntryPages.map((p) => (
                  <tr key={p.path}>
                    <td className="mono">{p.path}</td>
                    <td className="num" data-label="Sessions">{p.sessions}</td>
                    <td className="num" data-label="Converted">{p.converted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Top exit pages</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Path</th>
                  <th className="num">Sessions</th>
                  <th className="num">Converted</th>
                </tr>
              </thead>
              <tbody>
                {data.topExitPages.map((p) => (
                  <tr key={p.path}>
                    <td className="mono">{p.path}</td>
                    <td className="num" data-label="Sessions">{p.sessions}</td>
                    <td className="num" data-label="Converted">{p.converted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Common visitor paths</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Page sequence</th>
                <th className="num">Sessions</th>
                <th className="num">Converted</th>
              </tr>
            </thead>
            <tbody>
              {data.commonPaths.length === 0 ? (
                <tr>
                  <td colSpan={3} className="field__hint">
                    No journeys recorded yet.
                  </td>
                </tr>
              ) : (
                data.commonPaths.map((cp, idx) => (
                  <tr key={idx}>
                    <td className="mono">{cp.sequence.join(" → ")}</td>
                    <td className="num" data-label="Sessions">{cp.sessions}</td>
                    <td className="num" data-label="Converted">{cp.converted}</td>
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

function HeatmapsTab({
  data,
  onSelectPath,
  onSelectVersion,
  onSelectViewport,
}: {
  data: OcpHeatmapsData;
  onSelectPath: (p: string) => void;
  onSelectVersion: (v: string) => void;
  onSelectViewport: (vp: string) => void;
}) {
  const maxClicks = Math.max(1, ...data.grid.map((c) => c.clicks));
  const sf = data.scrollFunnel;
  const maxScroll = Math.max(1, sf.depth25, sf.depth50, sf.depth75, sf.depth100);

  return (
    <div className="ocp-stack">
      <div className="frame ocp-filters">
        <select
          aria-label="Heatmap page path"
          value={data.selected.path}
          onChange={(e) => onSelectPath(e.target.value)}
        >
          {(data.availablePaths.length > 0 ? data.availablePaths : [data.selected.path]).map(
            (p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ),
          )}
        </select>
        <select
          aria-label="Page version"
          value={data.selected.pageVersion}
          onChange={(e) => onSelectVersion(e.target.value)}
        >
          <option value="all">All versions</option>
          {data.availableVersions.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <select
          aria-label="Viewport bucket"
          value={data.selected.viewportBucket}
          onChange={(e) => onSelectViewport(e.target.value)}
        >
          <option value="all">All viewports</option>
          {data.availableViewports.map((vp) => (
            <option key={vp} value={vp}>
              {vp.toUpperCase()}
            </option>
          ))}
        </select>
      </div>

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Click hotspot map</h2>
            <span className="field__hint" style={{ margin: 0 }}>
              {data.caption}
            </span>
          </div>
          <div className="ocp-heat-wrap">
            <svg viewBox="0 0 50 100" className="ocp-heat-svg" role="img" aria-label="Aggregated click heatmap">
              <rect x="0" y="0" width="50" height="100" fill="rgba(15,23,42,0.03)" />
              {[25, 50, 75].map((y) => (
                <line
                  key={y}
                  x1="0"
                  y1={y}
                  x2="50"
                  y2={y}
                  stroke="rgba(15,23,42,0.10)"
                  strokeWidth="0.3"
                  strokeDasharray="1 1"
                />
              ))}
              {data.grid.map((cell) => {
                const intensity = Math.min(1, Math.max(0.18, cell.clicks / maxClicks));
                const fill =
                  cell.frustrationClicks > 0
                    ? `rgba(220, 38, 38, ${intensity})`
                    : `rgba(234, 88, 12, ${intensity})`;
                return (
                  <circle
                    key={`${cell.gridX}-${cell.gridY}`}
                    cx={cell.gridX + 0.5}
                    cy={cell.gridY + 0.5}
                    r={Math.min(3.5, 0.9 + intensity * 2.1)}
                    fill={fill}
                  >
                    <title>
                      {cell.clicks} click{cell.clicks === 1 ? "" : "s"}
                      {cell.frustrationClicks ? `, ${cell.frustrationClicks} frustration` : ""}
                      {cell.nonInteractiveClicks ? `, ${cell.nonInteractiveClicks} non-interactive` : ""}
                    </title>
                  </circle>
                );
              })}
            </svg>
            {data.grid.length === 0 && (
              <p className="field__hint ocp-heat-empty">No click coordinates recorded for this selection yet.</p>
            )}
          </div>
        </div>

        <div className="ocp-stack">
          <div className="frame">
            <div className="frame__head">
              <h2 className="frame__title">Scroll depth milestones</h2>
              {sf.avgMaxScrollPct !== null && (
                <span className="pill">Avg {sf.avgMaxScrollPct}%</span>
              )}
            </div>
            <div className="ocp-funnel">
              {[
                { label: "25% scrolled", count: sf.depth25 },
                { label: "50% scrolled", count: sf.depth50 },
                { label: "75% scrolled", count: sf.depth75 },
                { label: "100% reached footer", count: sf.depth100 },
              ].map((row) => (
                <div key={row.label} className="ocp-funnel__row">
                  <div className="ocp-funnel__meta">
                    <span>{row.label}</span>
                    <span className="num">{row.count}</span>
                  </div>
                  <div className="ocp-funnel__track">
                    <div
                      className="ocp-funnel__fill"
                      style={{ width: `${Math.max(2, Math.round((row.count / maxScroll) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="frame">
            <div className="frame__head">
              <h2 className="frame__title">Section engagement</h2>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="ocp-table">
                <thead>
                  <tr>
                    <th>Section</th>
                    <th className="num">Views</th>
                    <th className="num">Avg active</th>
                    <th className="num">CTAs</th>
                    <th className="num">Exits</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sections.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="field__hint">
                        No section timers recorded for this page yet.
                      </td>
                    </tr>
                  ) : (
                    data.sections.map((s) => (
                      <tr key={s.sectionId}>
                        <td className="mono">{s.sectionId}</td>
                        <td className="num" data-label="Views">{s.impressions}</td>
                        <td className="num" data-label="Avg active">{fmtMs(s.avgActiveViewMs)}</td>
                        <td className="num" data-label="CTAs">{s.ctaClicks}</td>
                        <td className="num" data-label="Exits">{s.exitsAfter}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Semantic click targets</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Target</th>
                <th>Section</th>
                <th className="num">Clicks</th>
                <th className="num">Frustration</th>
                <th className="num">Non-interactive</th>
              </tr>
            </thead>
            <tbody>
              {data.semanticTargets.length === 0 ? (
                <tr>
                  <td colSpan={5} className="field__hint">
                    No click targets recorded yet.
                  </td>
                </tr>
              ) : (
                data.semanticTargets.map((t, idx) => (
                  <tr key={`${t.sectionId}-${t.semanticTarget}-${idx}`}>
                    <td className="mono">{t.semanticTarget}</td>
                    <td className="mono" data-label="Section">{t.sectionId}</td>
                    <td className="num" data-label="Clicks">{t.clicks}</td>
                    <td className="num" data-label="Frustration">{t.frustrationClicks}</td>
                    <td className="num" data-label="Non-interactive">{t.nonInteractiveClicks}</td>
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

function ConversionsTab({ data }: { data: OcpAttributionData }) {
  const t = data.totals;
  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Attributed business outcomes</h2>
        </div>
        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Attributed leads</dt>
            <dd className="analytics-stat__val num">{t.attributedLeads}</dd>
            <dd className="analytics-stat__sub">{t.linkedRepairs} linked repairs</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Pipeline status</dt>
            <dd className="analytics-stat__val num">{t.wonDeals} won</dd>
            <dd className="analytics-stat__sub">
              {t.openDeals} open · {t.lostDeals} lost
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Median response</dt>
            <dd className="analytics-stat__val num">{fmtMins(t.medianResponseMinutes)}</dd>
            <dd className="analytics-stat__sub">Submit to first reply/note</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Attributed revenue</dt>
            <dd className="analytics-stat__val num">
              {data.revenueVisible && t.attributedRevenueCents !== null
                ? formatAud(t.attributedRevenueCents)
                : "Restricted"}
            </dd>
            <dd className="analytics-stat__sub">
              {data.revenueVisible ? "Won deals only" : "Owner/admin only"}
            </dd>
          </div>
        </dl>
      </div>

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By source channel</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th className="num">Leads</th>
                  <th className="num">Won</th>
                  {data.revenueVisible && <th className="num">Revenue</th>}
                </tr>
              </thead>
              <tbody>
                {data.byChannel.map((c) => (
                  <tr key={c.channel}>
                    <td>{CHANNEL_LABELS[c.channel] ?? c.channel}</td>
                    <td className="num" data-label="Leads">{c.leads}</td>
                    <td className="num" data-label="Won">{c.wonDeals}</td>
                    {data.revenueVisible && (
                      <td className="num" data-label="Revenue">
                        {c.attributedRevenueCents !== null
                          ? formatAud(c.attributedRevenueCents)
                          : "—"}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By entry page &amp; content</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Page / slug</th>
                  <th className="num">Leads</th>
                  <th className="num">Won</th>
                </tr>
              </thead>
              <tbody>
                {data.byEntryPath.map((p) => (
                  <tr key={`ep-${p.path}`}>
                    <td className="mono">{p.path}</td>
                    <td className="num" data-label="Leads">{p.leads}</td>
                    <td className="num" data-label="Won">{p.wonDeals}</td>
                  </tr>
                ))}
                {data.byContentSlug.map((s) => (
                  <tr key={`sl-${s.slug}`}>
                    <td className="mono">content: {s.slug}</td>
                    <td className="num" data-label="Leads">{s.leads}</td>
                    <td className="num" data-label="Won">{s.wonDeals}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Recent attributed submissions</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Channel</th>
                <th>Entry → Conversion</th>
                <th>Status</th>
                <th className="num">Response</th>
                {data.revenueVisible && <th className="num">Value</th>}
              </tr>
            </thead>
            <tbody>
              {data.recentAttributions.length === 0 ? (
                <tr>
                  <td colSpan={data.revenueVisible ? 6 : 5} className="field__hint">
                    No attributed leads recorded in this range.
                  </td>
                </tr>
              ) : (
                data.recentAttributions.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.clientId ? (
                        <Link to={`/app/customers/${row.clientId}`}>
                          {row.externalReference || "Open lead"}
                        </Link>
                      ) : (
                        row.externalReference || "Anonymised"
                      )}
                    </td>
                    <td data-label="Channel">{CHANNEL_LABELS[row.sourceChannel] ?? row.sourceChannel}</td>
                    <td className="mono" data-label="Path">
                      {row.entryPath ?? "—"} → {row.conversionPath ?? "—"}
                    </td>
                    <td data-label="Status">{row.opportunityStatus ?? "lead"}</td>
                    <td className="num" data-label="Response">{fmtMins(row.responseMinutes)}</td>
                    {data.revenueVisible && (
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

function ContentTab({ data }: { data: OcpContentPerformanceData }) {
  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Repair gallery &amp; article performance</h2>
          <span className="pill">
            {data.searchConsoleReady ? "GSC connected" : "GSC slot ready"}
          </span>
        </div>
        <p className="field__hint ocp-pad" style={{ paddingBottom: 0 }}>
          {data.note}
        </p>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Type</th>
                <th>Published</th>
                <th className="num">Views</th>
                <th className="num">Organic</th>
                <th className="num">Leads</th>
                <th className="num">Conv.</th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="field__hint">
                    No content items yet.
                  </td>
                </tr>
              ) : (
                data.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.title}</strong>
                      <div className="field__hint" style={{ margin: 0 }}>
                        {item.manufacturer} · {item.deviceCategory}
                      </div>
                    </td>
                    <td data-label="Type">{item.contentType === "repair_case" ? "Repair case" : "Article"}</td>
                    <td className="num" data-label="Published">{fmtShortDate(item.publishedAt)}</td>
                    <td className="num" data-label="Views">{item.pageviews}</td>
                    <td className="num" data-label="Organic">{item.organicPageviews}</td>
                    <td className="num" data-label="Leads">{item.attributedLeads}</td>
                    <td className="num" data-label="Conv.">
                      {item.conversionRatePct !== null ? `${item.conversionRatePct}%` : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">By device &amp; manufacturer</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Manufacturer</th>
                  <th className="num">Cases</th>
                  <th className="num">Views</th>
                  <th className="num">Leads</th>
                </tr>
              </thead>
              <tbody>
                {data.byCategory.map((c) => (
                  <tr key={`${c.deviceCategory}-${c.manufacturer}`}>
                    <td>{c.deviceCategory}</td>
                    <td data-label="Manufacturer">{c.manufacturer}</td>
                    <td className="num" data-label="Cases">{c.items}</td>
                    <td className="num" data-label="Views">{c.pageviews}</td>
                    <td className="num" data-label="Leads">{c.attributedLeads}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Publication vs traffic timeline</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th className="num">Views</th>
                  <th className="num">Organic</th>
                  <th>Published</th>
                </tr>
              </thead>
              <tbody>
                {data.timeline
                  .filter((d) => d.totalPageviews > 0 || d.publishedItems.length > 0)
                  .slice(-14)
                  .reverse()
                  .map((d) => (
                    <tr key={d.day}>
                      <td className="num">{d.day}</td>
                      <td className="num" data-label="Views">{d.totalPageviews}</td>
                      <td className="num" data-label="Organic">{d.organicPageviews}</td>
                      <td data-label="Published">
                        {d.publishedItems.length > 0
                          ? d.publishedItems.map((p) => p.title).join(", ")
                          : "—"}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function HealthTab({ data }: { data: OcpHealthData }) {
  const vitalRatingColor = (rating: string | null) =>
    rating === "good" ? "#15803d" : rating === "needs-improvement" ? "#b45309" : rating === "poor" ? "#b91c1c" : "var(--muted)";

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Core Web Vitals &amp; error rate</h2>
        </div>
        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">LCP (avg)</dt>
            <dd className="analytics-stat__val num" style={{ color: vitalRatingColor(data.vitals.lcp.rating) }}>
              {fmtMs(data.vitals.lcp.avgMs)}
            </dd>
            <dd className="analytics-stat__sub">
              {data.vitals.lcp.samples} samples · {data.vitals.lcp.rating ?? "waiting"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">INP (avg)</dt>
            <dd className="analytics-stat__val num" style={{ color: vitalRatingColor(data.vitals.inp.rating) }}>
              {fmtMs(data.vitals.inp.avgMs)}
            </dd>
            <dd className="analytics-stat__sub">
              {data.vitals.inp.samples} samples · {data.vitals.inp.rating ?? "waiting"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">CLS (avg)</dt>
            <dd className="analytics-stat__val num" style={{ color: vitalRatingColor(data.vitals.cls.rating) }}>
              {data.vitals.cls.avg !== null ? data.vitals.cls.avg : "—"}
            </dd>
            <dd className="analytics-stat__sub">
              {data.vitals.cls.samples} samples · {data.vitals.cls.rating ?? "waiting"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Client errors</dt>
            <dd className="analytics-stat__val num">
              {data.errorTotals.jsErrors + data.errorTotals.failedRequests}
            </dd>
            <dd className="analytics-stat__sub">
              {data.errorTotals.jsErrors} JS · {data.errorTotals.failedRequests} requests
            </dd>
          </div>
        </dl>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Recent sanitised errors</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Kind</th>
                <th>Path</th>
                <th>Message (redacted)</th>
                <th className="num">Count</th>
              </tr>
            </thead>
            <tbody>
              {data.recentErrors.length === 0 ? (
                <tr>
                  <td colSpan={4} className="field__hint">
                    No client errors recorded in this window.
                  </td>
                </tr>
              ) : (
                data.recentErrors.map((err, idx) => (
                  <tr key={idx}>
                    <td>{err.errorKind}</td>
                    <td className="mono" data-label="Path">{err.path}</td>
                    <td data-label="Message">{err.message}</td>
                    <td className="num" data-label="Count">{err.count}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Connected OCP environments</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Site</th>
                <th>Health</th>
                <th>SDK / Protocol</th>
                <th>Last event</th>
                <th>Raw TTL</th>
              </tr>
            </thead>
            <tbody>
              {data.environments.map((env) => (
                <tr key={env.id}>
                  <td>
                    <strong>{env.name}</strong>
                    <div className="field__hint" style={{ margin: 0 }}>
                      {env.origin}
                    </div>
                  </td>
                  <td data-label="Health">{env.healthStatus}</td>
                  <td className="num" data-label="SDK / Protocol">
                    {env.sdkVersion} / {env.protocolVersion}
                  </td>
                  <td className="num" data-label="Last event">{fmtShortDate(env.lastEventAt)}</td>
                  <td className="num" data-label="Raw TTL">{env.retentionDays}d</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function AiAgentsTab({ data }: { data: OcpAiAgentsData }) {
  const maxHits = Math.max(1, ...data.dailySeries.map((d) => d.hits));
  const crawlers = data.totals.searchCrawlerHits + data.totals.trainingCrawlerHits;

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">AI agent activity</h2>
          <span className="field__hint" style={{ margin: 0 }}>
            Separate from human pageviews &amp; sessions
          </span>
        </div>
        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Agent hits</dt>
            <dd className="analytics-stat__val num">{data.totals.totalHits.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {data.totals.uniqueAgents} unique agent{data.totals.uniqueAgents === 1 ? "" : "s"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Live user fetches</dt>
            <dd className="analytics-stat__val num">
              {data.totals.liveUserFetches.toLocaleString()}
            </dd>
            <dd className="analytics-stat__sub">ChatGPT / Claude / Perplexity</dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Search &amp; training bots</dt>
            <dd className="analytics-stat__val num">{crawlers.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {data.totals.searchCrawlerHits} search · {data.totals.trainingCrawlerHits} training
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">AI-referred humans</dt>
            <dd className="analytics-stat__val num">
              {data.totals.humanAiReferralSessions.toLocaleString()}
            </dd>
            <dd className="analytics-stat__sub">
              {data.totals.humanAiReferralConversions} converted visit
              {data.totals.humanAiReferralConversions === 1 ? "" : "s"}
            </dd>
          </div>
        </dl>
      </div>

      {data.dailySeries.length > 0 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Daily AI agent hits</h2>
          </div>
          <div className="ocp-spark" role="img" aria-label="Daily AI agent hits chart">
            {data.dailySeries.map((d) => (
              <div
                key={d.day}
                className="ocp-spark__col"
                title={`${d.day}: ${d.hits} hits (${d.liveUserFetches} live fetches)`}
              >
                <div
                  className="ocp-spark__bar"
                  style={{ height: `${Math.max(6, Math.round((d.hits / maxHits) * 100))}%` }}
                />
              </div>
            ))}
          </div>
          <div className="ocp-spark__axis">
            <span>{data.dailySeries[0]?.day}</span>
            <span>{data.dailySeries[data.dailySeries.length - 1]?.day}</span>
          </div>
        </div>
      )}

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Detected AI agents</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Operator</th>
                <th>Type</th>
                <th>Signal</th>
                <th className="num">Hits</th>
                <th className="num">Pages</th>
                <th className="num">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {data.agents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="field__hint">
                    No AI agent requests detected in this window yet.
                  </td>
                </tr>
              ) : (
                data.agents.map((a) => (
                  <tr key={`${a.agentName}-${a.agentClass}-${a.detectionMethod}`}>
                    <td>
                      <strong>{a.agentName}</strong>
                    </td>
                    <td data-label="Operator">{a.agentOperator}</td>
                    <td data-label="Type">
                      <span className="pill">{AGENT_CLASS_LABELS[a.agentClass] ?? a.agentClass}</span>
                    </td>
                    <td data-label="Signal">
                      <span className="pill">
                        {AGENT_SIGNAL_LABELS[a.confidence] ?? a.confidence}
                      </span>
                    </td>
                    <td className="num" data-label="Hits">
                      {a.hits.toLocaleString()}
                    </td>
                    <td className="num" data-label="Pages">
                      {a.uniquePaths}
                    </td>
                    <td className="num" data-label="Last seen">
                      {fmtShortDate(a.lastSeenAt)}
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
          <h2 className="frame__title">Top pages read by AI agents</h2>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="ocp-table">
            <thead>
              <tr>
                <th>Page</th>
                <th className="num">Live fetches</th>
                <th className="num">Crawlers</th>
                <th className="num">Total hits</th>
                <th className="num">Agents</th>
              </tr>
            </thead>
            <tbody>
              {data.topPaths.length === 0 ? (
                <tr>
                  <td colSpan={5} className="field__hint">
                    No pages read by AI agents in this window yet.
                  </td>
                </tr>
              ) : (
                data.topPaths.map((p) => (
                  <tr key={p.path}>
                    <td className="mono">{p.path}</td>
                    <td className="num" data-label="Live fetches">
                      {p.liveUserFetches}
                    </td>
                    <td className="num" data-label="Crawlers">
                      {p.crawlers}
                    </td>
                    <td className="num" data-label="Total hits">
                      {p.hits}
                    </td>
                    <td className="num" data-label="Agents">
                      {p.uniqueAgents}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="field__hint" style={{ margin: 0, paddingInline: 4 }}>
        {data.honestyNote}
      </p>
    </div>
  );
}
