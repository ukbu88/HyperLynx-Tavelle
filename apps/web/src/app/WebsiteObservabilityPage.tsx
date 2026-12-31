import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  getOcpAiAgents,
  getOcpAttribution,
  getOcpBlueprints,
  getOcpBusinessContext,
  getOcpCommercialFunnel,
  getOcpContentPerformance,
  getOcpDeployments,
  getOcpExperiments,
  getOcpFunnels,
  getOcpHealth,
  getOcpHeatmaps,
  getOcpIntelligenceBundle,
  getOcpInteractions,
  getOcpJourneys,
  getOcpMedia,
  getOcpOverview,
  getOcpPagesAndSections,
  type OcpAiAgentsData,
  type OcpAttributionData,
  type OcpBlueprintListItem,
  type OcpBusinessContext,
  type OcpCommercialFunnelData,
  type OcpConfigurableFunnelsData,
  type OcpContentPerformanceData,
  type OcpDeploymentsData,
  type OcpExperimentsData,
  type OcpHealthData,
  type OcpHeatmapsData,
  type OcpIntelligenceContextBundle,
  type OcpInteractionsData,
  type OcpJourneysData,
  type OcpMediaData,
  type OcpOverviewData,
  type OcpPagesAndSectionsData,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, invalidateViewCache, setViewCache } from "../lib/view-cache";
import { PageHeader, SegmentedControl } from "./ui";
import { PageGate } from "./PageGate";
import { DataQualityBadge, DeltaPill } from "./ocp/DataQualityBadge";
import { FunnelsView } from "./ocp/FunnelsView";
import { PagesSectionsView } from "./ocp/PagesSectionsView";
import { InteractionsView } from "./ocp/InteractionsView";
import { MediaView } from "./ocp/MediaView";
import { CommercialAttributionView } from "./ocp/CommercialAttributionView";
import { DeploymentsView } from "./ocp/DeploymentsView";
import { BlueprintInspectorView } from "./ocp/BlueprintInspectorView";
import { BusinessContextView } from "./ocp/BusinessContextView";
import {
  CHANNEL_LABELS,
  fmtAttributionPath,
  fmtMs,
  fmtShortDate,
  isUnattributedPath,
} from "./ocp/formatters";
import "./ocp.css";

type TabId =
  | "overview"
  | "funnels"
  | "journeys"
  | "pages"
  | "interactions"
  | "content_media"
  | "attribution"
  | "deployments"
  | "blueprint"
  | "health"
  | "ai_agents"
  | "context";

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

export function WebsiteObservabilityPage() {
  const { activeBusiness, canManage } = useWorkspace();
  const [tab, setTab] = useState<TabId>("overview");
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [environmentId, setEnvironmentId] = useState("");
  const [device, setDevice] = useState("all");
  const [channel, setChannel] = useState("all");
  const [pathFilter, setPathFilter] = useState("");
  const [pageVersion, setPageVersion] = useState("all");
  const [viewportBucket, setViewportBucket] = useState("all");
  const [interactionsSub, setInteractionsSub] = useState<"interactions" | "heatmaps">("interactions");
  const [contentSub, setContentSub] = useState<"content" | "media">("content");

  const [overview, setOverview] = useState<OcpOverviewData | null>(
    () =>
      getViewCache<OcpOverviewData>(activeBusiness.id, "ocp:overview:30:all:all:all:") ??
      getViewCache<OcpOverviewData>(activeBusiness.id, "ocp:overview:30:all:all:") ??
      null,
  );
  const [bundle, setBundle] = useState<OcpIntelligenceContextBundle | null>(
    () => getViewCache<OcpIntelligenceContextBundle>(activeBusiness.id, "ocp:bundle:30:all") ?? null,
  );
  const [funnels, setFunnels] = useState<OcpConfigurableFunnelsData | null>(
    () =>
      getViewCache<OcpConfigurableFunnelsData>(activeBusiness.id, "ocp:funnels:30:all:all:all:") ??
      null,
  );
  const [journeys, setJourneys] = useState<OcpJourneysData | null>(
    () => getViewCache<OcpJourneysData>(activeBusiness.id, "ocp:journeys:30:all:all:all:") ?? null,
  );
  const [pagesData, setPagesData] = useState<OcpPagesAndSectionsData | null>(
    () =>
      getViewCache<OcpPagesAndSectionsData>(activeBusiness.id, "ocp:pages:30:all:all:all:") ?? null,
  );
  const [interactions, setInteractions] = useState<OcpInteractionsData | null>(
    () =>
      getViewCache<OcpInteractionsData>(activeBusiness.id, "ocp:interactions:30:all:all:all:") ??
      null,
  );
  const [heatmaps, setHeatmaps] = useState<OcpHeatmapsData | null>(
    () =>
      getViewCache<OcpHeatmapsData>(activeBusiness.id, "ocp:heatmaps:30:all:all:all::all:all") ??
      null,
  );
  const [content, setContent] = useState<OcpContentPerformanceData | null>(
    () =>
      getViewCache<OcpContentPerformanceData>(activeBusiness.id, "ocp:content:30:all:all:all:") ??
      null,
  );
  const [media, setMedia] = useState<OcpMediaData | null>(
    () => getViewCache<OcpMediaData>(activeBusiness.id, "ocp:media:30:all:all:all:") ?? null,
  );
  const [commercial, setCommercial] = useState<OcpCommercialFunnelData | null>(
    () =>
      getViewCache<OcpCommercialFunnelData>(activeBusiness.id, "ocp:commercial:30:all:all:all:") ??
      null,
  );
  const [experiments, setExperiments] = useState<OcpExperimentsData | null>(
    () =>
      getViewCache<OcpExperimentsData>(activeBusiness.id, "ocp:experiments:30:all:all:all:") ??
      null,
  );
  const [attribution, setAttribution] = useState<OcpAttributionData | null>(
    () =>
      getViewCache<OcpAttributionData>(activeBusiness.id, "ocp:attribution:30:all:all:all:") ??
      null,
  );
  const [deployments, setDeployments] = useState<OcpDeploymentsData | null>(
    () =>
      getViewCache<OcpDeploymentsData>(activeBusiness.id, "ocp:deployments:30:all:all:all:") ??
      null,
  );
  const [blueprints, setBlueprints] = useState<OcpBlueprintListItem[] | null>(
    () => getViewCache<OcpBlueprintListItem[]>(activeBusiness.id, "ocp:blueprints:all") ?? null,
  );
  const [aiAgents, setAiAgents] = useState<OcpAiAgentsData | null>(
    () =>
      getViewCache<OcpAiAgentsData>(activeBusiness.id, "ocp:ai_agents:30:all:all:all:") ?? null,
  );
  const [health, setHealth] = useState<OcpHealthData | null>(
    () => getViewCache<OcpHealthData>(activeBusiness.id, "ocp:health:30:all:all:all:") ?? null,
  );
  const [businessContext, setBusinessContext] = useState<{
    loaded: boolean;
    value: OcpBusinessContext | null;
  }>(() => {
    const cached = getViewCache<OcpBusinessContext | null>(activeBusiness.id, "ocp:context:all");
    return cached !== undefined ? { loaded: true, value: cached } : { loaded: false, value: null };
  });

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

  const loadTab = useCallback(
    async (force = false) => {
      const bid = activeBusiness.id;
      const baseKey = `${days}:${environmentId || "all"}:${device}:${channel}:${pathFilter.trim()}`;
      const envKey = environmentId || "all";

      let hasCached = false;
      setError(null);

      if (tab === "overview") {
        const ovKey = `ocp:overview:${baseKey}`;
        const bundleKey = `ocp:bundle:${days}:${envKey}`;
        const cOv = getViewCache<OcpOverviewData>(bid, ovKey);
        const cBundle = getViewCache<OcpIntelligenceContextBundle>(bid, bundleKey);
        if (cOv) {
          setOverview(cOv);
          hasCached = true;
        }
        if (cBundle) setBundle(cBundle);
        setRefreshing(!hasCached);

        const [ovRes, bundleRes] = await Promise.all([
          fetchApiCached(bid, ovKey, () => getOcpOverview(filters), { force }),
          fetchApiCached(
            bid,
            bundleKey,
            () =>
              getOcpIntelligenceBundle({
                days,
                ...(environmentId ? { environmentId } : {}),
              }),
            { force },
          ),
        ]);
        if (ovRes.ok) {
          setOverview(ovRes.data);
          setViewCache(bid, ovKey, ovRes.data);
        } else {
          setError(ovRes.error ?? "Couldn’t load website overview.");
        }
        if (bundleRes.ok) {
          setBundle(bundleRes.data);
          setViewCache(bid, bundleKey, bundleRes.data);
        }
      } else if (tab === "funnels") {
        const key = `ocp:funnels:${baseKey}`;
        const c = getViewCache<OcpConfigurableFunnelsData>(bid, key);
        if (c) {
          setFunnels(c);
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(bid, key, () => getOcpFunnels(filters), { force });
        if (res.ok) {
          setFunnels(res.data);
          setViewCache(bid, key, res.data);
        } else setError(res.error ?? "Couldn’t load conversion funnels.");
      } else if (tab === "journeys") {
        const key = `ocp:journeys:${baseKey}`;
        const c = getViewCache<OcpJourneysData>(bid, key);
        if (c) {
          setJourneys(c);
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(bid, key, () => getOcpJourneys(filters), { force });
        if (res.ok) {
          setJourneys(res.data);
          setViewCache(bid, key, res.data);
        } else setError(res.error ?? "Couldn’t load visitor journeys.");
      } else if (tab === "pages") {
        const key = `ocp:pages:${baseKey}`;
        const c = getViewCache<OcpPagesAndSectionsData>(bid, key);
        if (c) {
          setPagesData(c);
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(bid, key, () => getOcpPagesAndSections(filters), {
          force,
        });
        if (res.ok) {
          setPagesData(res.data);
          setViewCache(bid, key, res.data);
        } else setError(res.error ?? "Couldn’t load page and section report.");
      } else if (tab === "interactions") {
        const intKey = `ocp:interactions:${baseKey}`;
        const heatKey = `ocp:heatmaps:${baseKey}:${pageVersion}:${viewportBucket}`;
        if (interactionsSub === "interactions") {
          const c = getViewCache<OcpInteractionsData>(bid, intKey);
          if (c) {
            setInteractions(c);
            hasCached = true;
          }
          setRefreshing(!hasCached);
          const res = await fetchApiCached(bid, intKey, () => getOcpInteractions(filters), {
            force,
          });
          if (res.ok) {
            setInteractions(res.data);
            setViewCache(bid, intKey, res.data);
          } else setError(res.error ?? "Couldn’t load interactions report.");
        } else {
          const c = getViewCache<OcpHeatmapsData>(bid, heatKey);
          if (c) {
            setHeatmaps(c);
            hasCached = true;
          }
          setRefreshing(!hasCached);
          const res = await fetchApiCached(
            bid,
            heatKey,
            () => getOcpHeatmaps({ ...filters, pageVersion, viewportBucket }),
            { force },
          );
          if (res.ok) {
            setHeatmaps(res.data);
            setViewCache(bid, heatKey, res.data);
          } else setError(res.error ?? "Couldn’t load heatmaps.");
        }
      } else if (tab === "content_media") {
        if (contentSub === "content") {
          const key = `ocp:content:${baseKey}`;
          const c = getViewCache<OcpContentPerformanceData>(bid, key);
          if (c) {
            setContent(c);
            hasCached = true;
          }
          setRefreshing(!hasCached);
          const res = await fetchApiCached(bid, key, () => getOcpContentPerformance(filters), {
            force,
          });
          if (res.ok) {
            setContent(res.data);
            setViewCache(bid, key, res.data);
          } else setError(res.error ?? "Couldn’t load content performance.");
        } else {
          const key = `ocp:media:${baseKey}`;
          const c = getViewCache<OcpMediaData>(bid, key);
          if (c) {
            setMedia(c);
            hasCached = true;
          }
          setRefreshing(!hasCached);
          const res = await fetchApiCached(bid, key, () => getOcpMedia(filters), { force });
          if (res.ok) {
            setMedia(res.data);
            setViewCache(bid, key, res.data);
          } else setError(res.error ?? "Couldn’t load media engagement.");
        }
      } else if (tab === "attribution") {
        const commKey = `ocp:commercial:${baseKey}`;
        const expKey = `ocp:experiments:${baseKey}`;
        const attrKey = `ocp:attribution:${baseKey}`;
        const cComm = getViewCache<OcpCommercialFunnelData>(bid, commKey);
        const cExp = getViewCache<OcpExperimentsData>(bid, expKey);
        const cAttr = getViewCache<OcpAttributionData>(bid, attrKey);
        if (cComm) {
          setCommercial(cComm);
          hasCached = true;
        }
        if (cExp) setExperiments(cExp);
        if (cAttr) setAttribution(cAttr);
        setRefreshing(!hasCached);
        const [commRes, expRes, attrRes] = await Promise.all([
          fetchApiCached(bid, commKey, () => getOcpCommercialFunnel(filters), { force }),
          fetchApiCached(bid, expKey, () => getOcpExperiments(filters), { force }),
          fetchApiCached(bid, attrKey, () => getOcpAttribution(filters), { force }),
        ]);
        if (commRes.ok) {
          setCommercial(commRes.data);
          setViewCache(bid, commKey, commRes.data);
        } else setError(commRes.error ?? "Couldn’t load commercial attribution.");
        if (expRes.ok) {
          setExperiments(expRes.data);
          setViewCache(bid, expKey, expRes.data);
        }
        if (attrRes.ok) {
          setAttribution(attrRes.data);
          setViewCache(bid, attrKey, attrRes.data);
        }
      } else if (tab === "deployments") {
        const key = `ocp:deployments:${baseKey}`;
        const c = getViewCache<OcpDeploymentsData>(bid, key);
        if (c) {
          setDeployments(c);
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(bid, key, () => getOcpDeployments(filters), { force });
        if (res.ok) {
          setDeployments(res.data);
          setViewCache(bid, key, res.data);
        } else setError(res.error ?? "Couldn’t load deployment comparisons.");
      } else if (tab === "blueprint") {
        const key = `ocp:blueprints:${envKey}`;
        const c = getViewCache<OcpBlueprintListItem[]>(bid, key);
        if (c) {
          setBlueprints(c);
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(
          bid,
          key,
          () => getOcpBlueprints({ ...(environmentId ? { environmentId } : {}), limit: 50 }),
          { force, map: (d) => d.blueprints },
        );
        if (res.ok) {
          setBlueprints(res.data.blueprints);
          setViewCache(bid, key, res.data.blueprints);
        } else setError(res.error ?? "Couldn’t load Site Blueprints.");
      } else if (tab === "health") {
        const key = `ocp:health:${baseKey}`;
        const c = getViewCache<OcpHealthData>(bid, key);
        if (c) {
          setHealth(c);
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(bid, key, () => getOcpHealth(filters), { force });
        if (res.ok) {
          setHealth(res.data);
          setViewCache(bid, key, res.data);
        } else setError(res.error ?? "Couldn’t load website health.");
      } else if (tab === "ai_agents") {
        const key = `ocp:ai_agents:${baseKey}`;
        const c = getViewCache<OcpAiAgentsData>(bid, key);
        if (c) {
          setAiAgents(c);
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(bid, key, () => getOcpAiAgents(filters), { force });
        if (res.ok) {
          setAiAgents(res.data);
          setViewCache(bid, key, res.data);
        } else setError(res.error ?? "Couldn’t load AI agent activity.");
      } else if (tab === "context") {
        const key = `ocp:context:${envKey}`;
        const c = getViewCache<OcpBusinessContext | null>(bid, key);
        if (c !== undefined) {
          setBusinessContext({ loaded: true, value: c });
          hasCached = true;
        }
        setRefreshing(!hasCached);
        const res = await fetchApiCached(
          bid,
          key,
          () => getOcpBusinessContext({ environmentId: environmentId || null }),
          { force, map: (d) => d.context },
        );
        if (res.ok) {
          setBusinessContext({ loaded: true, value: res.data.context });
          setViewCache(bid, key, res.data.context);
        } else setError(res.error ?? "Couldn’t load business context.");
      }

      setRefreshing(false);
    },
    [
      activeBusiness.id,
      tab,
      days,
      environmentId,
      device,
      channel,
      pathFilter,
      filters,
      pageVersion,
      viewportBucket,
      interactionsSub,
      contentSub,
    ],
  );

  useEffect(() => {
    void loadTab();
  }, [activeBusiness.id, loadTab]);

  // Ensure overview/environment list is available even if user jumps straight to another tab
  useEffect(() => {
    if (overview !== null) return;
    const bid = activeBusiness.id;
    const key = `ocp:overview:${days}:${environmentId || "all"}:${device}:${channel}:${pathFilter.trim()}`;
    void fetchApiCached(bid, key, () => getOcpOverview(filters)).then((res) => {
      if (res.ok) {
        setOverview(res.data);
        setViewCache(bid, key, res.data);
      }
    });
  }, [activeBusiness.id, overview, days, environmentId, device, channel, pathFilter, filters]);

  const envOptions = overview?.environments ?? [];
  const showHeatmapsFilters = tab === "interactions" && interactionsSub === "heatmaps";

  const activeTabReady =
    tab === "overview"
      ? overview !== null
      : tab === "funnels"
        ? funnels !== null
        : tab === "journeys"
          ? journeys !== null
          : tab === "pages"
            ? pagesData !== null
            : tab === "interactions"
              ? interactionsSub === "interactions"
                ? interactions !== null
                : heatmaps !== null
              : tab === "content_media"
                ? contentSub === "content"
                  ? content !== null
                  : media !== null
                : tab === "attribution"
                  ? commercial !== null
                  : tab === "deployments"
                    ? deployments !== null
                    : tab === "blueprint"
                      ? blueprints !== null
                      : tab === "health"
                        ? health !== null
                        : tab === "ai_agents"
                          ? aiAgents !== null
                          : businessContext.loaded;

  return (
    <PageGate ready={overview !== null || activeTabReady || error !== null}>
      <div className="ocp-page">
        <PageHeader
          title="Website observability"
          actions={
            <div className="ocp-head-actions">
              <Link className="btn btn--ghost btn--sm" to="/app/org/command">
                Command Centre
              </Link>
              <Link className="btn btn--ghost btn--sm" to="/app/settings#website-analytics">
                Tracking settings
              </Link>
            </div>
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
          {tab !== "blueprint" && tab !== "context" && (
            <>
              <select
                aria-label="Device category"
                value={device}
                onChange={(e) => setDevice(e.target.value)}
              >
                <option value="all">All devices</option>
                <option value="mobile">Mobile</option>
                <option value="desktop">Desktop</option>
                <option value="tablet">Tablet</option>
              </select>
              <select
                aria-label="Traffic source"
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
              >
                <option value="all">All sources</option>
                {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              {!showHeatmapsFilters && (
                <input
                  type="search"
                  placeholder="Filter path (e.g. /pricing)"
                  value={pathFilter}
                  onChange={(e) => setPathFilter(e.target.value)}
                  aria-label="Filter by path"
                />
              )}
            </>
          )}
        </div>

        <div className="ocp-tabs-wrap">
          <SegmentedControl
            label="Observability section"
            value={tab}
            options={[
              { value: "overview", label: "Overview" },
              { value: "funnels", label: "Funnels" },
              { value: "journeys", label: "Journeys" },
              { value: "pages", label: "Pages" },
              { value: "interactions", label: "Interactions" },
              { value: "content_media", label: "Content & Media" },
              { value: "attribution", label: "Attribution" },
              { value: "deployments", label: "Deployments" },
              { value: "blueprint", label: "Blueprint" },
              { value: "health", label: "Health" },
              { value: "ai_agents", label: "AI Discovery" },
              { value: "context", label: "Context" },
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
              <OverviewTab data={overview} bundle={bundle} onOpenBlueprint={() => setTab("blueprint")} />
            )}

            {!error && tab === "funnels" && funnels && <FunnelsView data={funnels} />}

            {!error && tab === "journeys" && journeys && <JourneysTab data={journeys} />}

            {!error && tab === "pages" && pagesData && <PagesSectionsView data={pagesData} />}

            {!error && tab === "interactions" && (
              <div className="ocp-stack">
                <div className="ocp-scope-row">
                  <div className="ocp-mini-toggle" role="tablist" aria-label="Interactions view">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={interactionsSub === "interactions"}
                      className={interactionsSub === "interactions" ? "is-active" : ""}
                      onClick={() => setInteractionsSub("interactions")}
                    >
                      CTAs, Navigation &amp; Forms
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={interactionsSub === "heatmaps"}
                      className={interactionsSub === "heatmaps" ? "is-active" : ""}
                      onClick={() => setInteractionsSub("heatmaps")}
                    >
                      Click &amp; Scroll Heatmaps
                    </button>
                  </div>
                </div>
                {interactionsSub === "interactions" && interactions && (
                  <InteractionsView data={interactions} />
                )}
                {interactionsSub === "heatmaps" && heatmaps && (
                  <HeatmapsTab
                    data={heatmaps}
                    onSelectPath={setPathFilter}
                    onSelectVersion={setPageVersion}
                    onSelectViewport={setViewportBucket}
                  />
                )}
              </div>
            )}

            {!error && tab === "content_media" && (
              <div className="ocp-stack">
                <div className="ocp-scope-row">
                  <div className="ocp-mini-toggle" role="tablist" aria-label="Content and media view">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={contentSub === "content"}
                      className={contentSub === "content" ? "is-active" : ""}
                      onClick={() => setContentSub("content")}
                    >
                      Content performance
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={contentSub === "media"}
                      className={contentSub === "media" ? "is-active" : ""}
                      onClick={() => setContentSub("media")}
                    >
                      Media engagement
                    </button>
                  </div>
                </div>
                {contentSub === "content" && content && <ContentTab data={content} />}
                {contentSub === "media" && media && <MediaView data={media} />}
              </div>
            )}

            {!error && tab === "attribution" && commercial && (
              <div className="ocp-stack">
                <CommercialAttributionView commercial={commercial} experiments={experiments} />
                {attribution && attribution.byContentSlug.length > 0 && (
                  <div className="frame">
                    <div className="frame__head">
                      <h2 className="frame__title">Attributed content slugs</h2>
                    </div>
                    <div style={{ overflowX: "auto" }}>
                      <table className="ocp-table">
                        <thead>
                          <tr>
                            <th>Content slug</th>
                            <th className="num">Leads</th>
                            <th className="num">Won</th>
                          </tr>
                        </thead>
                        <tbody>
                          {attribution.byContentSlug.map((s) => (
                            <tr key={s.slug}>
                              <td className="mono">{s.slug}</td>
                              <td className="num" data-label="Leads">
                                {s.leads}
                              </td>
                              <td className="num" data-label="Won">
                                {s.wonDeals}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!error && tab === "deployments" && deployments && (
              <DeploymentsView data={deployments} />
            )}

            {!error && tab === "blueprint" && blueprints !== null && (
              <BlueprintInspectorView
                blueprints={blueprints}
                onRefresh={() => {
                  invalidateViewCache(activeBusiness.id, "ocp:blueprints:");
                  void loadTab(true);
                }}
              />
            )}

            {!error && tab === "health" && health && <HealthTab data={health} />}

            {!error && tab === "ai_agents" && aiAgents && <AiAgentsTab data={aiAgents} />}

            {!error && tab === "context" && businessContext.loaded && (
              <BusinessContextView
                environmentId={environmentId}
                environments={envOptions}
                initialContext={businessContext.value}
                canManage={canManage}
                onSaved={(saved, scopeEnvId) => {
                  const key = `ocp:context:${scopeEnvId || "all"}`;
                  setViewCache(activeBusiness.id, key, saved);
                  invalidateViewCache(activeBusiness.id, "ocp:bundle:");
                  if ((scopeEnvId || "") === environmentId) {
                    setBusinessContext({ loaded: true, value: saved });
                  }
                }}
              />
            )}
          </div>
        </PageGate>
      </div>
    </PageGate>
  );
}

function OverviewTab({
  data,
  bundle,
  onOpenBlueprint,
}: {
  data: OcpOverviewData;
  bundle: OcpIntelligenceContextBundle | null;
  onOpenBlueprint: () => void;
}) {
  const intents =
    data.measured.callClicks +
    data.measured.whatsappClicks +
    data.measured.bookingClicks +
    data.measured.formStarts;
  const confirmed = data.measured.confirmedEnquiries + data.measured.confirmedBookings;
  const maxViews = Math.max(1, ...data.dailySeries.map((d) => d.pageviews));
  const deltas = bundle?.deltas ?? {};
  const blueprintCoverage = bundle?.dataQuality?.blueprintCoverage;

  return (
    <div className="ocp-stack">
      {bundle?.dataQuality && <DataQualityBadge quality={bundle.dataQuality} />}

      {blueprintCoverage && blueprintCoverage.coverageLevel !== "complete" && (
        <div className="cmd-coverage-card" role="note">
          <div className="cmd-coverage-card__main">
            <strong>
              {blueprintCoverage.coverageLevel === "missing"
                ? "Connect a Site Blueprint to unlock section-level tracking"
                : "Expand your Site Blueprint for fuller coverage"}
            </strong>
            <span className="cmd-muted">
              {blueprintCoverage.coverageLevel === "missing"
                ? "No Blueprint has been uploaded yet. Adding declared pages, sections, and forms improves drop-off and friction detection."
                : `${blueprintCoverage.sectionCount} section${blueprintCoverage.sectionCount === 1 ? "" : "s"} declared across ${blueprintCoverage.pageCount} page${blueprintCoverage.pageCount === 1 ? "" : "s"}. Expanding sections helps detect mobile form friction and scroll drop-offs.`}
            </span>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onOpenBlueprint}
          >
            Inspect Blueprint
          </button>
        </div>
      )}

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
            <dd className="analytics-stat__sub">
              {bundle ? <DeltaPill value={deltas.pageviewsPct} /> : "First-party cookieless"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Sessions (estimated)</dt>
            <dd className="analytics-stat__val num">{data.estimated.sessions.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {bundle ? <DeltaPill value={deltas.sessionsPct} /> : "Per-site sessionStorage"}
            </dd>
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
              {bundle ? (
                <span className="ocp-head-row" style={{ gap: 6 }}>
                  <DeltaPill value={deltas.confirmedLeadsPct} />
                  {deltas.conversionRatePts !== undefined && deltas.conversionRatePts !== null && (
                    <DeltaPill value={deltas.conversionRatePts} unit=" pts" />
                  )}
                </span>
              ) : data.estimated.conversionRatePct !== null ? (
                `${data.estimated.conversionRatePct}% of sessions`
              ) : (
                "Server-confirmed"
              )}
            </dd>
          </div>
        </dl>
      </div>

      {bundle && (deltas.lcpMsDelta !== null || deltas.jsErrorsPct !== null) && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Reliability &amp; speed vs prior {data.rangeDays}d</h2>
            <div className="ocp-head-row">
              <DeltaPill value={deltas.lcpMsDelta} unit=" ms" invertGood label="LCP" />
              <DeltaPill value={deltas.jsErrorsPct} unit="%" invertGood label="JS errors" />
            </div>
          </div>
        </div>
      )}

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
                      <td className={isUnattributedPath(p.path) ? "ocp-path-unattributed" : "mono"}>
                        {fmtAttributionPath(p.path)}
                      </td>
                      <td className="num" data-label="Views">
                        {p.pageviews.toLocaleString()}
                      </td>
                      <td className="num" data-label="Avg scroll">
                        {p.avgScrollPct !== null ? `${p.avgScrollPct}%` : "—"}
                      </td>
                      <td className="num" data-label="Intents">
                        {p.intentClicks}
                      </td>
                      <td className="num" data-label="Leads">
                        {p.confirmedLeads}
                      </td>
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
            <span className="field__hint" style={{ margin: 0 }}>
              Unknown never merged into direct
            </span>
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
                      <td className="num" data-label="Sessions">
                        {ch.sessions}
                      </td>
                      <td className="num" data-label="Views">
                        {ch.pageviews}
                      </td>
                      <td className="num" data-label="Leads">
                        {ch.conversions}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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
                      <td className="num" data-label="Sessions">
                        {c.sessions}
                      </td>
                      <td className="num" data-label="Converted">
                        {c.conversions}
                      </td>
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
                      <td className="num" data-label="Sessions">
                        {d.sessions}
                      </td>
                      <td className="num" data-label="Views">
                        {d.pageviews}
                      </td>
                      <td className="num" data-label="Avg scroll">
                        {d.avgMaxScrollPct}%
                      </td>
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
          <h2 className="frame__title">Journey progression</h2>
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
                    <td className={isUnattributedPath(p.path) ? "ocp-path-unattributed" : "mono"}>
                      {fmtAttributionPath(p.path)}
                    </td>
                    <td className="num" data-label="Sessions">
                      {p.sessions}
                    </td>
                    <td className="num" data-label="Converted">
                      {p.converted}
                    </td>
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
                    <td className={isUnattributedPath(p.path) ? "ocp-path-unattributed" : "mono"}>
                      {fmtAttributionPath(p.path)}
                    </td>
                    <td className="num" data-label="Sessions">
                      {p.sessions}
                    </td>
                    <td className="num" data-label="Converted">
                      {p.converted}
                    </td>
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
                    <td className="mono">{cp.sequence.map((s) => fmtAttributionPath(s)).join(" → ")}</td>
                    <td className="num" data-label="Sessions">
                      {cp.sessions}
                    </td>
                    <td className="num" data-label="Converted">
                      {cp.converted}
                    </td>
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
            <svg
              viewBox="0 0 50 100"
              className="ocp-heat-svg"
              role="img"
              aria-label="Aggregated click heatmap"
            >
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
                      {cell.nonInteractiveClicks
                        ? `, ${cell.nonInteractiveClicks} non-interactive`
                        : ""}
                    </title>
                  </circle>
                );
              })}
            </svg>
            {data.grid.length === 0 && (
              <p className="field__hint ocp-heat-empty">
                No click coordinates recorded for this selection yet.
              </p>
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
                      style={{
                        width: `${Math.max(2, Math.round((row.count / maxScroll) * 100))}%`,
                      }}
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
                        <td className="num" data-label="Views">
                          {s.impressions}
                        </td>
                        <td className="num" data-label="Avg active">
                          {fmtMs(s.avgActiveViewMs)}
                        </td>
                        <td className="num" data-label="CTAs">
                          {s.ctaClicks}
                        </td>
                        <td className="num" data-label="Exits">
                          {s.exitsAfter}
                        </td>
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
                    <td className="mono" data-label="Section">
                      {t.sectionId}
                    </td>
                    <td className="num" data-label="Clicks">
                      {t.clicks}
                    </td>
                    <td className="num" data-label="Frustration">
                      {t.frustrationClicks}
                    </td>
                    <td className="num" data-label="Non-interactive">
                      {t.nonInteractiveClicks}
                    </td>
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
          <h2 className="frame__title">Content performance</h2>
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
                    <td data-label="Type">
                      {item.contentType === "repair_case" ? "Case study" : "Article"}
                    </td>
                    <td className="num" data-label="Published">
                      {fmtShortDate(item.publishedAt)}
                    </td>
                    <td className="num" data-label="Views">
                      {item.pageviews}
                    </td>
                    <td className="num" data-label="Organic">
                      {item.organicPageviews}
                    </td>
                    <td className="num" data-label="Leads">
                      {item.attributedLeads}
                    </td>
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
            <h2 className="frame__title">By category</h2>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="ocp-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Group</th>
                  <th className="num">Items</th>
                  <th className="num">Views</th>
                  <th className="num">Leads</th>
                </tr>
              </thead>
              <tbody>
                {data.byCategory.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="field__hint">
                      No categories recorded yet.
                    </td>
                  </tr>
                ) : (
                  data.byCategory.map((c) => (
                    <tr key={`${c.deviceCategory}-${c.manufacturer}`}>
                      <td>{c.deviceCategory}</td>
                      <td data-label="Group">{c.manufacturer}</td>
                      <td className="num" data-label="Items">
                        {c.items}
                      </td>
                      <td className="num" data-label="Views">
                        {c.pageviews}
                      </td>
                      <td className="num" data-label="Leads">
                        {c.attributedLeads}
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
                      <td className="num" data-label="Views">
                        {d.totalPageviews}
                      </td>
                      <td className="num" data-label="Organic">
                        {d.organicPageviews}
                      </td>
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
    rating === "good"
      ? "#15803d"
      : rating === "needs-improvement"
        ? "#b45309"
        : rating === "poor"
          ? "#b91c1c"
          : "var(--muted)";

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Core Web Vitals &amp; error rate</h2>
        </div>
        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">LCP (avg)</dt>
            <dd
              className="analytics-stat__val num"
              style={{ color: vitalRatingColor(data.vitals.lcp.rating) }}
            >
              {fmtMs(data.vitals.lcp.avgMs)}
            </dd>
            <dd className="analytics-stat__sub">
              {data.vitals.lcp.samples} samples · {data.vitals.lcp.rating ?? "waiting"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">INP (avg)</dt>
            <dd
              className="analytics-stat__val num"
              style={{ color: vitalRatingColor(data.vitals.inp.rating) }}
            >
              {fmtMs(data.vitals.inp.avgMs)}
            </dd>
            <dd className="analytics-stat__sub">
              {data.vitals.inp.samples} samples · {data.vitals.inp.rating ?? "waiting"}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">CLS (avg)</dt>
            <dd
              className="analytics-stat__val num"
              style={{ color: vitalRatingColor(data.vitals.cls.rating) }}
            >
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
                    <td
                      className={isUnattributedPath(err.path) ? "ocp-path-unattributed" : "mono"}
                      data-label="Path"
                    >
                      {fmtAttributionPath(err.path)}
                    </td>
                    <td data-label="Message">{err.message}</td>
                    <td className="num" data-label="Count">
                      {err.count}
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
                  <td className="num" data-label="Last event">
                    {fmtShortDate(env.lastEventAt)}
                  </td>
                  <td className="num" data-label="Raw TTL">
                    {env.retentionDays}d
                  </td>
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
          <h2 className="frame__title">AI discovery &amp; agent activity</h2>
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
                    <td className={isUnattributedPath(p.path) ? "ocp-path-unattributed" : "mono"}>
                      {fmtAttributionPath(p.path)}
                    </td>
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
