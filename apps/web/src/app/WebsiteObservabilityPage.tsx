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
  getOcpLocations,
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
  type OcpLocationsData,
  type OcpMediaData,
  type OcpOverviewData,
  type OcpPagesAndSectionsData,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, invalidateViewCache, setViewCache } from "../lib/view-cache";
import { PageHeader, SegmentedControl } from "./ui";
import { PageGate } from "./PageGate";
import { DeltaPill } from "./ocp/DataQualityBadge";
import { FunnelsView } from "./ocp/FunnelsView";
import { PagesSectionsView } from "./ocp/PagesSectionsView";
import { InteractionsView } from "./ocp/InteractionsView";
import { MediaView } from "./ocp/MediaView";
import { CommercialAttributionView } from "./ocp/CommercialAttributionView";
import { DeploymentsView } from "./ocp/DeploymentsView";
import { BlueprintInspectorView } from "./ocp/BlueprintInspectorView";
import { BusinessContextView } from "./ocp/BusinessContextView";
import { LocationsView } from "./ocp/LocationsView";
import {
  WebsiteIntelligenceBrief,
  deriveWebsiteInsights,
  type InsightTarget,
} from "./ocp/WebsiteIntelligenceBrief";
import {
  CHANNEL_LABELS,
  buildBlueprintTitleMap,
  fmtAttributionPath,
  fmtMs,
  fmtShortDate,
  isUnattributedPath,
  resolvePageTitle,
  resolveSectionLabel,
  resolveTargetLabel,
} from "./ocp/formatters";
import "./ocp.css";

type MainTab = "overview" | "leads" | "behaviour" | "traffic" | "technical";
type LeadsSub = "funnels" | "attribution";
type BehaviourSub = "pages" | "interactions" | "heatmaps" | "journeys" | "content_media";
type TrafficSub = "locations" | "sources" | "ai_agents";
type TechnicalSub = "health" | "deployments" | "blueprint" | "context";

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
  const [tab, setTab] = useState<MainTab>("overview");
  const [leadsSub, setLeadsSub] = useState<LeadsSub>("funnels");
  const [behaviourSub, setBehaviourSub] = useState<BehaviourSub>("pages");
  const [trafficSub, setTrafficSub] = useState<TrafficSub>("locations");
  const [technicalSub, setTechnicalSub] = useState<TechnicalSub>("health");
  const [contentSub, setContentSub] = useState<"content" | "media">("content");

  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [environmentId, setEnvironmentId] = useState("");
  const [device, setDevice] = useState("all");
  const [channel, setChannel] = useState("all");
  const [pathFilter, setPathFilter] = useState("");
  const [pageVersion, setPageVersion] = useState("all");
  const [viewportBucket, setViewportBucket] = useState("all");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [overview, setOverview] = useState<OcpOverviewData | null>(
    () =>
      getViewCache<OcpOverviewData>(activeBusiness.id, "ocp:overview:30:all:all:all:") ??
      getViewCache<OcpOverviewData>(activeBusiness.id, "ocp:overview:30:all:all:") ??
      null,
  );
  const [bundle, setBundle] = useState<OcpIntelligenceContextBundle | null>(
    () => getViewCache<OcpIntelligenceContextBundle>(activeBusiness.id, "ocp:bundle:30:all") ?? null,
  );
  const [locations, setLocations] = useState<OcpLocationsData | null>(
    () =>
      getViewCache<OcpLocationsData>(activeBusiness.id, "ocp:locations:30:all:all:all:") ?? null,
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

  const navigateInsight = useCallback((target: InsightTarget) => {
    setTab(target.tab);
    if (target.tab === "leads" && target.sub) setLeadsSub(target.sub);
    if (target.tab === "behaviour" && target.sub) setBehaviourSub(target.sub);
    if (target.tab === "traffic" && target.sub) setTrafficSub(target.sub);
    if (target.tab === "technical" && target.sub) setTechnicalSub(target.sub);
  }, []);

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
        const locKey = `ocp:locations:${baseKey}`;
        const aiKey = `ocp:ai_agents:${baseKey}`;
        const healthKey = `ocp:health:${baseKey}`;
        const heatKey = `ocp:heatmaps:${baseKey}:${pageVersion}:${viewportBucket}`;

        const cOv = getViewCache<OcpOverviewData>(bid, ovKey);
        if (cOv) {
          setOverview(cOv);
          hasCached = true;
        }
        const cBundle = getViewCache<OcpIntelligenceContextBundle>(bid, bundleKey);
        if (cBundle) setBundle(cBundle);
        const cLoc = getViewCache<OcpLocationsData>(bid, locKey);
        if (cLoc) setLocations(cLoc);
        const cAi = getViewCache<OcpAiAgentsData>(bid, aiKey);
        if (cAi) setAiAgents(cAi);
        const cHealth = getViewCache<OcpHealthData>(bid, healthKey);
        if (cHealth) setHealth(cHealth);
        const cHeat = getViewCache<OcpHeatmapsData>(bid, heatKey);
        if (cHeat) setHeatmaps(cHeat);

        setRefreshing(!hasCached);

        // Fetch primary overview + intelligence/geo/health/ai/heatmap inputs in parallel
        // so Key Signals stays 100% grounded in verifiable live metrics.
        const [ovRes, bundleRes, locRes, aiRes, healthRes, heatRes] = await Promise.all([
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
          fetchApiCached(bid, locKey, () => getOcpLocations(filters), { force }),
          fetchApiCached(bid, aiKey, () => getOcpAiAgents(filters), { force }),
          fetchApiCached(bid, healthKey, () => getOcpHealth(filters), { force }),
          fetchApiCached(
            bid,
            heatKey,
            () => getOcpHeatmaps({ ...filters, pageVersion, viewportBucket }),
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
        if (locRes.ok) {
          setLocations(locRes.data);
          setViewCache(bid, locKey, locRes.data);
        }
        if (aiRes.ok) {
          setAiAgents(aiRes.data);
          setViewCache(bid, aiKey, aiRes.data);
        }
        if (healthRes.ok) {
          setHealth(healthRes.data);
          setViewCache(bid, healthKey, healthRes.data);
        }
        if (heatRes.ok) {
          setHeatmaps(heatRes.data);
          setViewCache(bid, heatKey, heatRes.data);
        }
      } else if (tab === "leads") {
        if (leadsSub === "funnels") {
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
        } else {
          const commKey = `ocp:commercial:${baseKey}`;
          const expKey = `ocp:experiments:${baseKey}`;
          const attrKey = `ocp:attribution:${baseKey}`;
          const cComm = getViewCache<OcpCommercialFunnelData>(bid, commKey);
          if (cComm) {
            setCommercial(cComm);
            hasCached = true;
          }
          const cExp = getViewCache<OcpExperimentsData>(bid, expKey);
          if (cExp) setExperiments(cExp);
          const cAttr = getViewCache<OcpAttributionData>(bid, attrKey);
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
        }
      } else if (tab === "behaviour") {
        if (behaviourSub === "pages") {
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
        } else if (behaviourSub === "interactions") {
          const intKey = `ocp:interactions:${baseKey}`;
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
        } else if (behaviourSub === "heatmaps") {
          const heatKey = `ocp:heatmaps:${baseKey}:${pageVersion}:${viewportBucket}`;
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
        } else if (behaviourSub === "journeys") {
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
        } else if (behaviourSub === "content_media") {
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
        }
      } else if (tab === "traffic") {
        if (trafficSub === "locations") {
          const key = `ocp:locations:${baseKey}`;
          const c = getViewCache<OcpLocationsData>(bid, key);
          if (c) {
            setLocations(c);
            hasCached = true;
          }
          setRefreshing(!hasCached);
          const res = await fetchApiCached(bid, key, () => getOcpLocations(filters), { force });
          if (res.ok) {
            setLocations(res.data);
            setViewCache(bid, key, res.data);
          } else setError(res.error ?? "Couldn’t load location analytics.");
        } else if (trafficSub === "sources") {
          const key = `ocp:overview:${baseKey}`;
          const c = getViewCache<OcpOverviewData>(bid, key);
          if (c) {
            setOverview(c);
            hasCached = true;
          }
          setRefreshing(!hasCached);
          const res = await fetchApiCached(bid, key, () => getOcpOverview(filters), { force });
          if (res.ok) {
            setOverview(res.data);
            setViewCache(bid, key, res.data);
          } else setError(res.error ?? "Couldn’t load traffic sources.");
        } else {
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
          } else setError(res.error ?? "Couldn’t load AI search activity.");
        }
      } else if (tab === "technical") {
        if (technicalSub === "health") {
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
        } else if (technicalSub === "deployments") {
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
          } else setError(res.error ?? "Couldn’t load deployments.");
        } else if (technicalSub === "blueprint") {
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
        } else {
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
      }

      setRefreshing(false);
    },
    [
      activeBusiness.id,
      tab,
      leadsSub,
      behaviourSub,
      trafficSub,
      technicalSub,
      contentSub,
      days,
      environmentId,
      device,
      channel,
      pathFilter,
      filters,
      pageVersion,
      viewportBucket,
    ],
  );

  useEffect(() => {
    void loadTab();
  }, [activeBusiness.id, loadTab]);

  // Keep environment list warm even if switching directly to another view.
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

  // Keep Blueprint route titles warm so every sub-page displays human page names.
  useEffect(() => {
    if (bundle !== null) return;
    const bid = activeBusiness.id;
    const envKey = environmentId || "all";
    const key = `ocp:bundle:${days}:${envKey}`;
    void fetchApiCached(bid, key, () =>
      getOcpIntelligenceBundle({
        days,
        ...(environmentId ? { environmentId } : {}),
      }),
    ).then((res) => {
      if (res.ok) {
        setBundle(res.data);
        setViewCache(bid, key, res.data);
      }
    });
  }, [activeBusiness.id, bundle, days, environmentId]);

  const envOptions = overview?.environments ?? [];
  const showHeatmapsFilters = tab === "behaviour" && behaviourSub === "heatmaps";
  const showFilterBar = !(tab === "technical" && (technicalSub === "blueprint" || technicalSub === "context"));
  const activeFilterCount =
    (environmentId ? 1 : 0) +
    (device !== "all" ? 1 : 0) +
    (channel !== "all" ? 1 : 0) +
    (pathFilter.trim() ? 1 : 0);

  const titleMap = useMemo(
    () => buildBlueprintTitleMap(bundle?.blueprintSummary?.routes),
    [bundle?.blueprintSummary?.routes],
  );

  const activeTabReady =
    tab === "overview"
      ? overview !== null
      : tab === "leads"
        ? leadsSub === "funnels"
          ? funnels !== null
          : commercial !== null
        : tab === "behaviour"
          ? behaviourSub === "pages"
            ? pagesData !== null
            : behaviourSub === "interactions"
              ? interactions !== null
              : behaviourSub === "heatmaps"
                ? heatmaps !== null
                : behaviourSub === "journeys"
                  ? journeys !== null
                  : contentSub === "content"
                    ? content !== null
                    : media !== null
          : tab === "traffic"
            ? trafficSub === "locations"
              ? locations !== null
              : trafficSub === "sources"
                ? overview !== null
                : aiAgents !== null
            : technicalSub === "health"
              ? health !== null
              : technicalSub === "deployments"
                ? deployments !== null
                : technicalSub === "blueprint"
                  ? blueprints !== null
                  : businessContext.loaded;

  return (
    <PageGate ready={overview !== null || activeTabReady || error !== null}>
      <div className="ocp-page">
        <PageHeader
          title="Website"
          actions={
            <div className="ocp-head-actions">
              <Link className="btn btn--ghost btn--sm" to="/app/org/command">
                Command Centre
              </Link>
              <Link className="btn btn--ghost btn--sm" to="/app/settings#website-analytics">
                Settings
              </Link>
            </div>
          }
        />

        <div className="ocp-toolbar">
          <div className="ocp-toolbar__row">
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

            {showFilterBar && (
              <button
                type="button"
                className={
                  filtersOpen || activeFilterCount > 0
                    ? "btn btn--ghost btn--sm ocp-filter-toggle is-active"
                    : "btn btn--ghost btn--sm ocp-filter-toggle"
                }
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((v) => !v)}
              >
                Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
              </button>
            )}
          </div>

          {showFilterBar && (
            <div className={filtersOpen ? "ocp-filters-drawer is-open" : "ocp-filters-drawer"}>
              {envOptions.length > 1 && (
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
                  placeholder="Filter page path"
                  value={pathFilter}
                  onChange={(e) => setPathFilter(e.target.value)}
                  aria-label="Filter by path"
                />
              )}
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setEnvironmentId("");
                    setDevice("all");
                    setChannel("all");
                    setPathFilter("");
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        <div className="ocp-tabs-wrap">
          <SegmentedControl
            label="Website section"
            value={tab}
            options={[
              { value: "overview", label: "Overview" },
              { value: "leads", label: "Leads & Funnels" },
              { value: "behaviour", label: "Pages & Behaviour" },
              { value: "traffic", label: "Traffic & Locations" },
              { value: "technical", label: "Technical" },
            ]}
            onChange={(v) => setTab(v as MainTab)}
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
              <OverviewTab
                data={overview}
                bundle={bundle}
                locations={locations}
                aiAgents={aiAgents}
                health={health}
                heatmaps={heatmaps}
                titleMap={titleMap}
                onNavigate={navigateInsight}
              />
            )}

            {!error && tab === "leads" && (
              <div className="ocp-stack">
                <SubNav
                  label="Leads and funnels view"
                  value={leadsSub}
                  options={[
                    { value: "funnels", label: "Funnels" },
                    { value: "attribution", label: "Attribution & Revenue" },
                  ]}
                  onChange={(v) => setLeadsSub(v as LeadsSub)}
                />
                {leadsSub === "funnels" && funnels && (
                  <FunnelsView data={funnels} titleMap={titleMap} />
                )}
                {leadsSub === "attribution" && commercial && (
                  <div className="ocp-stack">
                    <CommercialAttributionView
                      commercial={commercial}
                      experiments={experiments}
                      titleMap={titleMap}
                    />
                    {attribution && attribution.byContentSlug.length > 0 && (
                      <div className="frame">
                        <div className="frame__head">
                          <h2 className="frame__title">Attributed content</h2>
                        </div>
                        <ul className="ocp-bar-list">
                          {attribution.byContentSlug.map((s) => (
                            <li key={s.slug} className="ocp-bar-row">
                              <div className="ocp-bar-row__top">
                                <span className="ocp-bar-row__title">
                                  {resolveTargetLabel(s.slug)}
                                </span>
                                <span className="ocp-bar-row__val num">
                                  {s.leads} {s.leads === 1 ? "lead" : "leads"}
                                </span>
                              </div>
                              <div className="ocp-bar-row__sub">
                                <span>{s.slug}</span>
                                {s.wonDeals > 0 && <span>{s.wonDeals} won</span>}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {!error && tab === "behaviour" && (
              <div className="ocp-stack">
                <SubNav
                  label="Pages and behaviour view"
                  value={behaviourSub}
                  options={[
                    { value: "pages", label: "Pages & Sections" },
                    { value: "interactions", label: "CTAs & Forms" },
                    { value: "heatmaps", label: "Click Heatmaps" },
                    { value: "journeys", label: "Journeys" },
                    { value: "content_media", label: "Content & Media" },
                  ]}
                  onChange={(v) => setBehaviourSub(v as BehaviourSub)}
                />
                {behaviourSub === "pages" && pagesData && (
                  <PagesSectionsView data={pagesData} titleMap={titleMap} />
                )}
                {behaviourSub === "interactions" && interactions && (
                  <InteractionsView data={interactions} titleMap={titleMap} />
                )}
                {behaviourSub === "heatmaps" && heatmaps && (
                  <HeatmapsTab
                    data={heatmaps}
                    titleMap={titleMap}
                    onSelectPath={setPathFilter}
                    onSelectVersion={setPageVersion}
                    onSelectViewport={setViewportBucket}
                  />
                )}
                {behaviourSub === "journeys" && journeys && (
                  <JourneysTab data={journeys} titleMap={titleMap} />
                )}
                {behaviourSub === "content_media" && (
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
                    {contentSub === "content" && content && (
                      <ContentTab data={content} titleMap={titleMap} />
                    )}
                    {contentSub === "media" && media && (
                      <MediaView data={media} titleMap={titleMap} />
                    )}
                  </div>
                )}
              </div>
            )}

            {!error && tab === "traffic" && (
              <div className="ocp-stack">
                <SubNav
                  label="Traffic and locations view"
                  value={trafficSub}
                  options={[
                    { value: "locations", label: "Locations" },
                    { value: "sources", label: "Sources & Campaigns" },
                    { value: "ai_agents", label: "AI Search" },
                  ]}
                  onChange={(v) => setTrafficSub(v as TrafficSub)}
                />
                {trafficSub === "locations" && locations && <LocationsView data={locations} />}
                {trafficSub === "sources" && overview && <SourcesTab data={overview} />}
                {trafficSub === "ai_agents" && aiAgents && (
                  <AiAgentsTab data={aiAgents} titleMap={titleMap} />
                )}
              </div>
            )}

            {!error && tab === "technical" && (
              <div className="ocp-stack">
                <SubNav
                  label="Technical view"
                  value={technicalSub}
                  options={[
                    { value: "health", label: "Speed & Errors" },
                    { value: "deployments", label: "Deployments" },
                    { value: "blueprint", label: "Site Blueprint" },
                    { value: "context", label: "Business Context" },
                  ]}
                  onChange={(v) => setTechnicalSub(v as TechnicalSub)}
                />
                {technicalSub === "health" && health && (
                  <HealthTab data={health} titleMap={titleMap} />
                )}
                {technicalSub === "deployments" && deployments && (
                  <DeploymentsView data={deployments} />
                )}
                {technicalSub === "blueprint" && blueprints !== null && (
                  <BlueprintInspectorView
                    blueprints={blueprints}
                    titleMap={titleMap}
                    onRefresh={() => {
                      invalidateViewCache(activeBusiness.id, "ocp:blueprints:");
                      void loadTab(true);
                    }}
                  />
                )}
                {technicalSub === "context" && businessContext.loaded && (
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
            )}
          </div>
        </PageGate>
      </div>
    </PageGate>
  );
}

function SubNav({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ocp-subnav" role="tablist" aria-label={label}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          className={value === opt.value ? "ocp-subnav__btn is-active" : "ocp-subnav__btn"}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function OverviewTab({
  data,
  bundle,
  locations,
  aiAgents,
  health,
  heatmaps,
  titleMap,
  onNavigate,
}: {
  data: OcpOverviewData;
  bundle: OcpIntelligenceContextBundle | null;
  locations: OcpLocationsData | null;
  aiAgents: OcpAiAgentsData | null;
  health: OcpHealthData | null;
  heatmaps: OcpHeatmapsData | null;
  titleMap: ReadonlyMap<string, string>;
  onNavigate: (target: InsightTarget) => void;
}) {
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const intents =
    data.measured.callClicks +
    data.measured.whatsappClicks +
    data.measured.bookingClicks +
    data.measured.formStarts;
  const confirmed = data.measured.confirmedEnquiries + data.measured.confirmedBookings;
  const sessions = data.estimated.sessions;
  const convRate =
    data.estimated.conversionRatePct ??
    (sessions > 0 ? Math.round((confirmed / sessions) * 1000) / 10 : null);

  const deltas = bundle?.deltas ?? {};
  const hasDelta = (val: number | null | undefined) => val !== undefined && val !== null;

  const insights = useMemo(
    () =>
      deriveWebsiteInsights({
        overview: data,
        bundle,
        locations,
        aiAgents,
        health,
        heatmaps,
        titleMap,
      }),
    [data, bundle, locations, aiAgents, health, heatmaps, titleMap],
  );

  // Trim leading empty days so the chart focuses cleanly on actual site history.
  const chartDays = useMemo(() => {
    const firstActiveIdx = data.dailySeries.findIndex(
      (d) => d.pageviews > 0 || d.sessions > 0 || d.confirmedLeads > 0,
    );
    if (firstActiveIdx <= 0) return data.dailySeries;
    const startIdx = Math.max(0, firstActiveIdx - 1);
    return data.dailySeries.slice(startIdx);
  }, [data.dailySeries]);

  const maxViews = Math.max(1, ...chartDays.map((d) => d.pageviews));
  const activeDay =
    chartDays.find((d) => d.day === selectedDay) ?? chartDays[chartDays.length - 1] ?? null;

  const visibleDevices = data.devices.filter((d) => d.sessions > 0 || d.pageviews > 0);
  const totalDevSessions = Math.max(
    1,
    visibleDevices.reduce((sum, d) => sum + d.sessions, 0),
  );
  const maxChannel = Math.max(1, ...data.channels.map((c) => c.sessions));
  const topPages = data.topPages.slice(0, 5);
  const maxPageViews = Math.max(1, ...topPages.map((p) => p.pageviews));

  const topSections = useMemo(() => {
    if (!bundle?.topSections?.length) return [];
    return [...bundle.topSections]
      .sort(
        (a, b) =>
          (b.avgActiveViewMs ?? 0) * b.views - (a.avgActiveViewMs ?? 0) * a.views,
      )
      .slice(0, 4);
  }, [bundle?.topSections]);

  const outcomeSteps = [
    { label: "Visits", value: sessions, detail: `${data.measured.pageviews} views` },
    { label: "Enquiry clicks", value: intents, detail: sessions > 0 ? `${Math.round((intents / sessions) * 100)}% of visits` : "—" },
    { label: "Form starts", value: data.measured.formStarts, detail: `${data.measured.bookingClicks} booking taps` },
    { label: "Confirmed leads", value: confirmed, detail: convRate !== null ? `${convRate}% rate` : "Server-confirmed" },
  ];

  const qualityNote = bundle?.dataQuality;

  return (
    <div className="ocp-stack">
      {/* Intelligence Brief: cross-metric findings with 1-click drill-downs */}
      <WebsiteIntelligenceBrief insights={insights} onNavigate={onNavigate} />

      {/* Q1: How much attention is the website receiving? */}
      <section className="frame" aria-label="Attention">
        <div className="frame__head">
          <div>
            <p className="ocp-q">Attention</p>
            <h2 className="frame__title">How much activity is coming in</h2>
          </div>
          {aiAgents && aiAgents.totals.totalHits > 0 && (
            <button
              type="button"
              className="ocp-link-pill"
              onClick={() => onNavigate({ tab: "traffic", sub: "ai_agents" })}
            >
              {aiAgents.totals.totalHits.toLocaleString()} AI crawls →
            </button>
          )}
        </div>

        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Visits</dt>
            <dd className="analytics-stat__val num">{sessions.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {hasDelta(deltas.sessionsPct) ? (
                <DeltaPill value={deltas.sessionsPct} />
              ) : (
                `${data.rangeDays}d window`
              )}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Page views</dt>
            <dd className="analytics-stat__val num">{data.measured.pageviews.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {hasDelta(deltas.pageviewsPct) ? (
                <DeltaPill value={deltas.pageviewsPct} />
              ) : sessions > 0 ? (
                `${(data.measured.pageviews / sessions).toFixed(1)} per visit`
              ) : (
                "No views yet"
              )}
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Enquiry clicks</dt>
            <dd className="analytics-stat__val num">{intents.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {data.measured.bookingClicks} book · {data.measured.formStarts} form ·{" "}
              {data.measured.callClicks} call
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Leads</dt>
            <dd className="analytics-stat__val num">{confirmed.toLocaleString()}</dd>
            <dd className="analytics-stat__sub">
              {convRate !== null ? `${convRate}% of visits` : "Server-confirmed"}
              {hasDelta(deltas.confirmedLeadsPct) && (
                <span style={{ marginLeft: 6 }}>
                  <DeltaPill value={deltas.confirmedLeadsPct} />
                </span>
              )}
            </dd>
          </div>
        </dl>

        {chartDays.length > 0 && (
          <div className="ocp-chart-block">
            <div className="ocp-spark" role="group" aria-label="Daily page views">
              {chartDays.map((day) => {
                const pct =
                  day.pageviews === 0 ? 3 : Math.max(8, Math.round((day.pageviews / maxViews) * 100));
                const isActive = activeDay?.day === day.day;
                return (
                  <button
                    key={day.day}
                    type="button"
                    className={isActive ? "ocp-spark__col is-active" : "ocp-spark__col"}
                    aria-label={`${day.day}: ${day.pageviews} views, ${day.sessions} visits, ${day.confirmedLeads} leads`}
                    onClick={() => setSelectedDay(day.day)}
                    onMouseEnter={() => setSelectedDay(day.day)}
                  >
                    <div
                      className={
                        day.pageviews === 0
                          ? "ocp-spark__bar ocp-spark__bar--zero"
                          : "ocp-spark__bar"
                      }
                      style={{ height: `${pct}%` }}
                    />
                  </button>
                );
              })}
            </div>
            <div className="ocp-spark__axis">
              <span>{chartDays[0]?.day ?? ""}</span>
              {activeDay && (
                <span className="ocp-spark__readout">
                  {activeDay.day}: {activeDay.pageviews} views · {activeDay.sessions} visits
                  {activeDay.confirmedLeads > 0 ? ` · ${activeDay.confirmedLeads} leads` : ""}
                </span>
              )}
              <span>{chartDays[chartDays.length - 1]?.day ?? ""}</span>
            </div>
          </div>
        )}
      </section>

      {/* Q2: Where is that attention coming from? */}
      <div className="ocp-two-col">
        <section className="frame" aria-label="Traffic sources">
          <div className="frame__head">
            <div>
              <p className="ocp-q">Sources</p>
              <h2 className="frame__title">Where visits come from</h2>
            </div>
            <button
              type="button"
              className="ocp-link-btn"
              onClick={() => onNavigate({ tab: "traffic", sub: "sources" })}
            >
              Details →
            </button>
          </div>

          {data.channels.length === 0 ? (
            <p className="field__hint ocp-pad">No source data in this period yet.</p>
          ) : (
            <ul className="ocp-bar-list">
              {data.channels.map((ch) => {
                const fill = Math.max(5, Math.round((ch.sessions / maxChannel) * 100));
                const share = sessions > 0 ? Math.round((ch.sessions / sessions) * 100) : 0;
                return (
                  <li key={ch.channel} className="ocp-bar-row">
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                    </div>
                    <div className="ocp-bar-row__top">
                      <span className="ocp-bar-row__title">
                        {CHANNEL_LABELS[ch.channel] ?? ch.channel}
                      </span>
                      <span className="ocp-bar-row__val num">
                        {ch.sessions} {ch.sessions === 1 ? "visit" : "visits"}
                      </span>
                    </div>
                    <div className="ocp-bar-row__sub">
                      <span>{share}% share</span>
                      <span>{ch.pageviews} views</span>
                      {ch.conversions > 0 && <span>{ch.conversions} leads</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {visibleDevices.length > 0 && (
            <div className="ocp-device-wrap">
              <div className="ocp-device-bar" role="img" aria-label="Device breakdown">
                {visibleDevices.map((d) => {
                  const pct = Math.max(4, Math.round((d.sessions / totalDevSessions) * 100));
                  return (
                    <span
                      key={d.device}
                      className={`ocp-device-seg ocp-device-seg--${d.device}`}
                      style={{ width: `${pct}%` }}
                      title={`${d.device}: ${d.sessions} visits`}
                    />
                  );
                })}
              </div>
              <div className="ocp-device-legend">
                {visibleDevices.map((d) => {
                  const pct = Math.round((d.sessions / totalDevSessions) * 100);
                  return (
                    <span key={d.device} className="ocp-device-legend__item">
                      <i className={`ocp-device-dot ocp-device-seg--${d.device}`} />
                      <span style={{ textTransform: "capitalize" }}>{d.device}</span>{" "}
                      <strong className="num">{pct}%</strong>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section className="frame" aria-label="Visitor and customer locations">
          <div className="frame__head">
            <div>
              <p className="ocp-q">Locations</p>
              <h2 className="frame__title">States &amp; suburbs</h2>
            </div>
            <button
              type="button"
              className="ocp-link-btn"
              onClick={() => onNavigate({ tab: "traffic", sub: "locations" })}
            >
              All locations →
            </button>
          </div>

          {!locations ? (
            <p className="field__hint ocp-pad">Loading location summary…</p>
          ) : locations.byState.length === 0 && locations.confirmedSuburbs.length === 0 ? (
            <p className="field__hint ocp-pad">
              Edge location tracking is live. New visits will populate states &amp; postcode areas
              automatically without storing IP addresses.
            </p>
          ) : (
            <ul className="ocp-bar-list">
              {locations.byState.slice(0, 4).map((s) => (
                <li key={`${s.countryCode}-${s.regionCode}`} className="ocp-bar-row">
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div
                      className="ocp-bar-row__fill"
                      style={{ width: `${Math.max(6, s.sharePct)}%` }}
                    />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">
                      {s.regionName || s.regionCode || s.countryCode}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {s.sessions} {s.sessions === 1 ? "visit" : "visits"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{s.sharePct}% of located</span>
                    <span>Network estimate</span>
                  </div>
                </li>
              ))}
              {locations.confirmedSuburbs.slice(0, 3).map((s) => (
                <li key={`sub-${s.suburb}-${s.postcode}`} className="ocp-bar-row">
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">{s.suburb}</span>
                    <span className="ocp-bar-row__val num">
                      {s.count} {s.count === 1 ? "customer" : "customers"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{[s.state, s.postcode].filter(Boolean).join(" ") || "Confirmed suburb"}</span>
                    <span>From CRM</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Q3: What are visitors interested in and engaging with? */}
      <section className="frame" aria-label="Engagement">
        <div className="frame__head">
          <div>
            <p className="ocp-q">Interest &amp; engagement</p>
            <h2 className="frame__title">What visitors look at most</h2>
          </div>
          <button
            type="button"
            className="ocp-link-btn"
            onClick={() => onNavigate({ tab: "behaviour", sub: "pages" })}
          >
            All pages →
          </button>
        </div>

        {topPages.length === 0 ? (
          <p className="field__hint ocp-pad">No page views recorded in this period yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {topPages.map((p) => {
              const title = resolvePageTitle(p.path, titleMap);
              const fill = Math.max(5, Math.round((p.pageviews / maxPageViews) * 100));
              return (
                <li key={p.path} className="ocp-bar-row">
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span
                      className={
                        isUnattributedPath(p.path)
                          ? "ocp-bar-row__title ocp-path-unattributed"
                          : "ocp-bar-row__title"
                      }
                    >
                      {title}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {p.pageviews.toLocaleString()} {p.pageviews === 1 ? "view" : "views"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{fmtAttributionPath(p.path)}</span>
                    {p.avgScrollPct !== null && <span>{p.avgScrollPct}% scroll</span>}
                    {p.intentClicks > 0 && <span>{p.intentClicks} clicks</span>}
                    {p.confirmedLeads > 0 && <span>{p.confirmedLeads} leads</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {topSections.length > 0 && (
          <div className="ocp-section-chips">
            <span className="ocp-section-chips__label">Most read sections</span>
            <div className="ocp-section-chips__list">
              {topSections.map((s) => (
                <button
                  key={`${s.path}-${s.sectionId}`}
                  type="button"
                  className="ocp-chip-btn"
                  onClick={() => onNavigate({ tab: "behaviour", sub: "pages" })}
                >
                  <strong>{resolveSectionLabel(s.sectionId)}</strong>
                  <span>{fmtMs(s.avgActiveViewMs)} avg</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Q4: What commercial outcomes is that activity generating? */}
      <section className="frame" aria-label="Commercial outcomes">
        <div className="frame__head">
          <div>
            <p className="ocp-q">Commercial outcomes</p>
            <h2 className="frame__title">Path from visit to lead</h2>
          </div>
          <button
            type="button"
            className="ocp-link-btn"
            onClick={() => onNavigate({ tab: "leads", sub: "attribution" })}
          >
            Attribution &amp; revenue →
          </button>
        </div>

        <div className="ocp-outcome-strip">
          {outcomeSteps.map((step, i) => (
            <div key={step.label} className="ocp-outcome-step">
              {i > 0 && (
                <span className="ocp-outcome-arrow" aria-hidden="true">
                  →
                </span>
              )}
              <div className="ocp-outcome-step__body">
                <span className="ocp-outcome-step__label">{step.label}</span>
                <strong className="ocp-outcome-step__val num">
                  {step.value.toLocaleString()}
                </strong>
                <span className="ocp-outcome-step__sub">{step.detail}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Quiet metadata footer (replaces noisy technical banners) */}
      <div className="ocp-foot-meta">
        <span>
          {sessions} visits · {data.rangeDays}d window · First-party cookieless
          {qualityNote?.status === "low_sample" ? " · Low sample size" : ""}
        </span>
        {qualityNote?.blueprintCoverage?.coverageLevel === "missing" && (
          <button
            type="button"
            className="ocp-link-btn"
            onClick={() => onNavigate({ tab: "technical", sub: "blueprint" })}
          >
            Connect Site Blueprint →
          </button>
        )}
      </div>
    </div>
  );
}

function SourcesTab({ data }: { data: OcpOverviewData }) {
  const maxChannel = Math.max(1, ...data.channels.map((c) => c.sessions));
  const visibleDevices = data.devices.filter((d) => d.sessions > 0 || d.pageviews > 0);
  const totalDevSessions = Math.max(
    1,
    visibleDevices.reduce((sum, d) => sum + d.sessions, 0),
  );
  const maxDevice = Math.max(1, ...visibleDevices.map((d) => d.sessions));
  const maxCampaign = Math.max(1, ...data.campaigns.map((c) => c.sessions));

  return (
    <div className="ocp-stack">
      <div className="ocp-two-col">
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Acquisition channels</h2>
          </div>
          {data.channels.length === 0 ? (
            <p className="field__hint ocp-pad">No acquisition data yet.</p>
          ) : (
            <ul className="ocp-bar-list">
              {data.channels.map((ch) => (
                <li key={ch.channel} className="ocp-bar-row">
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div
                      className="ocp-bar-row__fill"
                      style={{ width: `${Math.max(5, Math.round((ch.sessions / maxChannel) * 100))}%` }}
                    />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">
                      {CHANNEL_LABELS[ch.channel] ?? ch.channel}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {ch.sessions} {ch.sessions === 1 ? "visit" : "visits"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{ch.pageviews} views</span>
                    <span>{ch.conversions} leads</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Devices</h2>
          </div>
          {visibleDevices.length === 0 ? (
            <p className="field__hint ocp-pad">No device data yet.</p>
          ) : (
            <>
              <div className="ocp-device-wrap" style={{ borderTop: 0, paddingTop: 2 }}>
                <div className="ocp-device-bar" role="img" aria-label="Device breakdown">
                  {visibleDevices.map((d) => {
                    const pct = Math.max(4, Math.round((d.sessions / totalDevSessions) * 100));
                    return (
                      <span
                        key={d.device}
                        className={`ocp-device-seg ocp-device-seg--${d.device}`}
                        style={{ width: `${pct}%` }}
                        title={`${d.device}: ${d.sessions} visits`}
                      />
                    );
                  })}
                </div>
              </div>
              <ul className="ocp-bar-list">
                {visibleDevices.map((d) => {
                  const share = Math.round((d.sessions / totalDevSessions) * 100);
                  const fill = Math.max(4, Math.round((d.sessions / maxDevice) * 100));
                  return (
                    <li key={d.device} className="ocp-bar-row">
                      <div className="ocp-bar-row__track" aria-hidden="true">
                        <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                      </div>
                      <div className="ocp-bar-row__top">
                        <span
                          className="ocp-bar-row__title"
                          style={{ textTransform: "capitalize" }}
                        >
                          {d.device}
                        </span>
                        <span className="ocp-bar-row__val num">
                          {d.sessions} {d.sessions === 1 ? "visit" : "visits"}
                        </span>
                      </div>
                      <div className="ocp-bar-row__sub">
                        <span>{share}% share</span>
                        <span>{d.pageviews} views</span>
                        <span>{d.avgMaxScrollPct}% avg scroll</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>

      {data.campaigns.length > 0 && (
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">UTM campaigns</h2>
          </div>
          <ul className="ocp-bar-list">
            {data.campaigns.map((c, idx) => {
              const fill = Math.max(5, Math.round((c.sessions / maxCampaign) * 100));
              return (
                <li key={`${c.utmCampaign}-${idx}`} className="ocp-bar-row">
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">{c.utmCampaign}</span>
                    <span className="ocp-bar-row__val num">
                      {c.sessions} {c.sessions === 1 ? "visit" : "visits"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>
                      {c.utmSource ?? "—"} / {c.utmMedium ?? "—"}
                    </span>
                    {c.conversions > 0 && <span>{c.conversions} leads</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="ocp-note">Direct visits and unattributed traffic are kept separate.</p>
    </div>
  );
}

function JourneysTab({
  data,
  titleMap,
}: {
  data: OcpJourneysData;
  titleMap: ReadonlyMap<string, string>;
}) {
  const f = data.funnel;
  const max = Math.max(1, f.totalSessions);
  const steps = [
    { label: "Visits", count: f.totalSessions },
    { label: "Viewed service, work, or article", count: f.viewedServiceOrContent },
    { label: "Reached booking or contact", count: f.reachedBookingOrContact },
    { label: "Clicked CTA or started form", count: f.startedFormOrClickedCta },
    { label: "Confirmed lead", count: f.confirmedLeads },
  ];
  const maxEntry = Math.max(1, ...data.topEntryPages.map((p) => p.sessions));
  const maxExit = Math.max(1, ...data.topExitPages.map((p) => p.sessions));
  const maxPath = Math.max(1, ...data.commonPaths.map((cp) => cp.sessions));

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
                  style={{ width: `${s.count > 0 ? Math.max(2, Math.round((s.count / max) * 100)) : 0}%` }}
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
          {data.topEntryPages.length === 0 ? (
            <p className="field__hint ocp-pad">No entry pages recorded yet.</p>
          ) : (
            <ul className="ocp-bar-list">
              {data.topEntryPages.map((p) => (
                <li key={p.path} className="ocp-bar-row">
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div
                      className="ocp-bar-row__fill"
                      style={{ width: `${Math.max(5, Math.round((p.sessions / maxEntry) * 100))}%` }}
                    />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span
                      className={
                        isUnattributedPath(p.path)
                          ? "ocp-bar-row__title ocp-path-unattributed"
                          : "ocp-bar-row__title"
                      }
                    >
                      {resolvePageTitle(p.path, titleMap)}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {p.sessions} {p.sessions === 1 ? "visit" : "visits"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    {!isUnattributedPath(p.path) && <span>{fmtAttributionPath(p.path)}</span>}
                    {p.converted > 0 && <span>{p.converted} converted</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="frame">
          <div className="frame__head">
            <h2 className="frame__title">Top exit pages</h2>
          </div>
          {data.topExitPages.length === 0 ? (
            <p className="field__hint ocp-pad">No exit pages recorded yet.</p>
          ) : (
            <ul className="ocp-bar-list">
              {data.topExitPages.map((p) => (
                <li key={p.path} className="ocp-bar-row">
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div
                      className="ocp-bar-row__fill"
                      style={{ width: `${Math.max(5, Math.round((p.sessions / maxExit) * 100))}%` }}
                    />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span
                      className={
                        isUnattributedPath(p.path)
                          ? "ocp-bar-row__title ocp-path-unattributed"
                          : "ocp-bar-row__title"
                      }
                    >
                      {resolvePageTitle(p.path, titleMap)}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {p.sessions} {p.sessions === 1 ? "visit" : "visits"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    {!isUnattributedPath(p.path) && <span>{fmtAttributionPath(p.path)}</span>}
                    {p.converted > 0 && <span>{p.converted} converted</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Common visitor paths</h2>
        </div>
        {data.commonPaths.length === 0 ? (
          <p className="field__hint ocp-pad">No journeys recorded yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.commonPaths.map((cp, idx) => (
              <li key={idx} className="ocp-bar-row">
                <div className="ocp-bar-row__track" aria-hidden="true">
                  <div
                    className="ocp-bar-row__fill"
                    style={{ width: `${Math.max(5, Math.round((cp.sessions / maxPath) * 100))}%` }}
                  />
                </div>
                <div className="ocp-bar-row__top">
                  <span className="ocp-bar-row__title" style={{ whiteSpace: "normal" }}>
                    {cp.sequence.map((s) => resolvePageTitle(s, titleMap)).join(" → ")}
                  </span>
                  <span className="ocp-bar-row__val num">
                    {cp.sessions} {cp.sessions === 1 ? "visit" : "visits"}
                  </span>
                </div>
                <div className="ocp-bar-row__sub">
                  <span>{cp.sequence.map((s) => fmtAttributionPath(s)).join(" → ")}</span>
                  {cp.converted > 0 && <span>{cp.converted} converted</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function HeatmapsTab({
  data,
  titleMap,
  onSelectPath,
  onSelectVersion,
  onSelectViewport,
}: {
  data: OcpHeatmapsData;
  titleMap: ReadonlyMap<string, string>;
  onSelectPath: (p: string) => void;
  onSelectVersion: (v: string) => void;
  onSelectViewport: (vp: string) => void;
}) {
  const maxClicks = Math.max(1, ...data.grid.map((c) => c.clicks));
  const sf = data.scrollFunnel;
  const maxScroll = Math.max(1, sf.depth25, sf.depth50, sf.depth75, sf.depth100);
  const maxSecViews = Math.max(1, ...data.sections.map((s) => s.impressions));
  const maxTargetClicks = Math.max(1, ...data.semanticTargets.map((t) => t.clicks));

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
                {resolvePageTitle(p, titleMap)} ({p})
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
                        width: `${row.count > 0 ? Math.max(2, Math.round((row.count / maxScroll) * 100)) : 0}%`,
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
            {data.sections.length === 0 ? (
              <p className="field__hint ocp-pad">No section timers recorded for this page yet.</p>
            ) : (
              <ul className="ocp-bar-list">
                {data.sections.map((s) => (
                  <li key={s.sectionId} className="ocp-bar-row">
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div
                        className="ocp-bar-row__fill"
                        style={{
                          width: `${Math.max(4, Math.round((s.impressions / maxSecViews) * 100))}%`,
                        }}
                      />
                    </div>
                    <div className="ocp-bar-row__top">
                      <span className="ocp-bar-row__title">{resolveSectionLabel(s.sectionId)}</span>
                      <span className="ocp-bar-row__val num">
                        {s.impressions} {s.impressions === 1 ? "view" : "views"}
                      </span>
                    </div>
                    <div className="ocp-bar-row__sub">
                      <span>{fmtMs(s.avgActiveViewMs)} avg read</span>
                      {s.ctaClicks > 0 && <span>{s.ctaClicks} clicks</span>}
                      {s.exitsAfter > 0 && <span>{s.exitsAfter} exits</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Click targets</h2>
        </div>
        {data.semanticTargets.length === 0 ? (
          <p className="field__hint ocp-pad">No click targets recorded yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.semanticTargets.map((t, idx) => {
              const fillClass =
                t.frustrationClicks > 0
                  ? "ocp-bar-row__fill ocp-bar-row__fill--danger"
                  : t.nonInteractiveClicks > 0
                    ? "ocp-bar-row__fill ocp-bar-row__fill--warn"
                    : "ocp-bar-row__fill";
              return (
                <li
                  key={`${t.sectionId}-${t.semanticTarget}-${idx}`}
                  className="ocp-bar-row"
                >
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div
                      className={fillClass}
                      style={{
                        width: `${Math.max(4, Math.round((t.clicks / maxTargetClicks) * 100))}%`,
                      }}
                    />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">
                      {resolveTargetLabel(t.semanticTarget)}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {t.clicks} {t.clicks === 1 ? "click" : "clicks"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{resolveSectionLabel(t.sectionId)}</span>
                    {t.frustrationClicks > 0 && (
                      <span className="pill ocp-pill--danger">
                        {t.frustrationClicks} frustration
                      </span>
                    )}
                    {t.nonInteractiveClicks > 0 && (
                      <span className="pill ocp-pill--warn">
                        {t.nonInteractiveClicks} dead {t.nonInteractiveClicks === 1 ? "click" : "clicks"}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function ContentTab({
  data,
  titleMap: _titleMap,
}: {
  data: OcpContentPerformanceData;
  titleMap: ReadonlyMap<string, string>;
}) {
  const totalViews = data.items.reduce((sum, i) => sum + i.pageviews, 0);
  const totalOrganic = data.items.reduce((sum, i) => sum + i.organicPageviews, 0);
  const totalLeads = data.items.reduce((sum, i) => sum + i.attributedLeads, 0);
  const maxItemViews = Math.max(1, ...data.items.map((i) => i.pageviews));
  const maxCatViews = Math.max(1, ...data.byCategory.map((c) => c.pageviews));
  const activeTimeline = data.timeline
    .filter((d) => d.totalPageviews > 0 || d.publishedItems.length > 0)
    .slice(-14)
    .reverse();

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Content performance</h2>
          {data.searchConsoleReady && (
            <span className="pill ocp-pill--good">Search Console connected</span>
          )}
        </div>

        {data.items.length > 0 && (
          <dl className="analytics-grid">
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Published items</dt>
              <dd className="analytics-stat__val num">{data.items.length}</dd>
            </div>
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Total views</dt>
              <dd className="analytics-stat__val num">{totalViews.toLocaleString()}</dd>
            </div>
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Organic views</dt>
              <dd className="analytics-stat__val num">{totalOrganic.toLocaleString()}</dd>
            </div>
            <div className="analytics-stat">
              <dt className="analytics-stat__label">Attributed leads</dt>
              <dd className="analytics-stat__val num">{totalLeads.toLocaleString()}</dd>
            </div>
          </dl>
        )}

        {data.items.length === 0 ? (
          <p className="field__hint ocp-pad">No content items published yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.items.map((item) => {
              const fill =
                item.pageviews > 0
                  ? Math.max(4, Math.round((item.pageviews / maxItemViews) * 100))
                  : 0;
              return (
                <li key={item.id} className="ocp-bar-row">
                  {fill > 0 && (
                    <div className="ocp-bar-row__track" aria-hidden="true">
                      <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                    </div>
                  )}
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">{item.title}</span>
                    <span className="ocp-bar-row__val num">
                      {item.pageviews.toLocaleString()} {item.pageviews === 1 ? "view" : "views"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{item.contentType === "repair_case" ? "Case study" : "Article"}</span>
                    <span>
                      {item.manufacturer} · {item.deviceCategory}
                    </span>
                    {item.publishedAt && <span>{fmtShortDate(item.publishedAt)}</span>}
                    {item.organicPageviews > 0 && <span>{item.organicPageviews} organic</span>}
                    {item.attributedLeads > 0 && (
                      <span>
                        {item.attributedLeads} leads
                        {item.conversionRatePct !== null ? ` (${item.conversionRatePct}%)` : ""}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(data.byCategory.length > 0 || activeTimeline.length > 0) && (
        <div className="ocp-two-col">
          {data.byCategory.length > 0 && (
            <div className="frame">
              <div className="frame__head">
                <h2 className="frame__title">By category</h2>
              </div>
              <ul className="ocp-bar-list">
                {data.byCategory.map((c) => {
                  const fill =
                    c.pageviews > 0
                      ? Math.max(4, Math.round((c.pageviews / maxCatViews) * 100))
                      : 0;
                  return (
                    <li key={`${c.deviceCategory}-${c.manufacturer}`} className="ocp-bar-row">
                      {fill > 0 && (
                        <div className="ocp-bar-row__track" aria-hidden="true">
                          <div className="ocp-bar-row__fill" style={{ width: `${fill}%` }} />
                        </div>
                      )}
                      <div className="ocp-bar-row__top">
                        <span className="ocp-bar-row__title">{c.deviceCategory}</span>
                        <span className="ocp-bar-row__val num">
                          {c.pageviews.toLocaleString()} {c.pageviews === 1 ? "view" : "views"}
                        </span>
                      </div>
                      <div className="ocp-bar-row__sub">
                        <span>{c.manufacturer}</span>
                        <span>
                          {c.items} {c.items === 1 ? "item" : "items"}
                        </span>
                        {c.attributedLeads > 0 && <span>{c.attributedLeads} leads</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {activeTimeline.length > 0 && (
            <div className="frame">
              <div className="frame__head">
                <h2 className="frame__title">Recent activity &amp; publishing</h2>
              </div>
              <ul className="ocp-bar-list">
                {activeTimeline.map((d) => (
                  <li key={d.day} className="ocp-bar-row">
                    <div className="ocp-bar-row__top">
                      <span className="ocp-bar-row__title">{d.day}</span>
                      <span className="ocp-bar-row__val num">
                        {d.totalPageviews} {d.totalPageviews === 1 ? "view" : "views"}
                      </span>
                    </div>
                    <div className="ocp-bar-row__sub">
                      {d.organicPageviews > 0 && <span>{d.organicPageviews} organic</span>}
                      {d.publishedItems.length > 0 && (
                        <span>Published: {d.publishedItems.map((p) => p.title).join(", ")}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {data.note && <p className="ocp-note">{data.note}</p>}
    </div>
  );
}

function HealthTab({
  data,
  titleMap,
}: {
  data: OcpHealthData;
  titleMap: ReadonlyMap<string, string>;
}) {
  const vitalRatingColor = (rating: string | null) =>
    rating === "good"
      ? "#15803d"
      : rating === "needs-improvement"
        ? "#b45309"
        : rating === "poor"
          ? "#b91c1c"
          : "var(--muted)";

  const ratingLabel = (rating: string | null) =>
    rating === "good"
      ? "Good"
      : rating === "needs-improvement"
        ? "Needs work"
        : rating === "poor"
          ? "Slow"
          : "Waiting";

  const totalErrors = data.errorTotals.jsErrors + data.errorTotals.failedRequests;

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Site speed &amp; stability</h2>
        </div>
        <dl className="analytics-grid">
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Page load (LCP)</dt>
            <dd
              className="analytics-stat__val num"
              style={{ color: vitalRatingColor(data.vitals.lcp.rating) }}
            >
              {fmtMs(data.vitals.lcp.avgMs)}
            </dd>
            <dd className="analytics-stat__sub">
              {ratingLabel(data.vitals.lcp.rating)} · target &lt; 2.5s ({data.vitals.lcp.samples})
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Tap speed (INP)</dt>
            <dd
              className="analytics-stat__val num"
              style={{ color: vitalRatingColor(data.vitals.inp.rating) }}
            >
              {fmtMs(data.vitals.inp.avgMs)}
            </dd>
            <dd className="analytics-stat__sub">
              {ratingLabel(data.vitals.inp.rating)} · target &lt; 200ms ({data.vitals.inp.samples})
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Layout stability (CLS)</dt>
            <dd
              className="analytics-stat__val num"
              style={{ color: vitalRatingColor(data.vitals.cls.rating) }}
            >
              {data.vitals.cls.avg !== null ? data.vitals.cls.avg : "—"}
            </dd>
            <dd className="analytics-stat__sub">
              {ratingLabel(data.vitals.cls.rating)} · target &lt; 0.1 ({data.vitals.cls.samples})
            </dd>
          </div>
          <div className="analytics-stat">
            <dt className="analytics-stat__label">Site errors</dt>
            <dd
              className="analytics-stat__val num"
              style={{ color: totalErrors > 0 ? "#b91c1c" : undefined }}
            >
              {totalErrors}
            </dd>
            <dd className="analytics-stat__sub">
              {data.errorTotals.jsErrors} JS · {data.errorTotals.failedRequests} failed requests
            </dd>
          </div>
        </dl>
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Recent errors</h2>
        </div>
        {data.recentErrors.length === 0 ? (
          <p className="field__hint ocp-pad" style={{ color: "#15803d" }}>
            No client errors recorded in this window.
          </p>
        ) : (
          <ul className="ocp-bar-list">
            {data.recentErrors.map((err, idx) => (
              <li key={idx} className="ocp-bar-row">
                <div className="ocp-bar-row__track" aria-hidden="true">
                  <div className="ocp-bar-row__fill ocp-bar-row__fill--danger" style={{ width: "100%" }} />
                </div>
                <div className="ocp-bar-row__top">
                  <span className="ocp-bar-row__badges">
                    <span className="pill ocp-pill--danger">{err.errorKind}</span>
                    <span
                      className={
                        isUnattributedPath(err.path)
                          ? "ocp-bar-row__title ocp-path-unattributed"
                          : "ocp-bar-row__title"
                      }
                    >
                      {resolvePageTitle(err.path, titleMap)}
                    </span>
                  </span>
                  <span className="ocp-bar-row__val num">{err.count}×</span>
                </div>
                <div className="ocp-bar-row__sub">
                  <span style={{ color: "var(--ink-2)" }}>{err.message}</span>
                  {!isUnattributedPath(err.path) && <span>{fmtAttributionPath(err.path)}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Connected sites</h2>
        </div>
        {data.environments.length === 0 ? (
          <p className="field__hint ocp-pad">No sites connected yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.environments.map((env) => {
              const healthy = env.healthStatus.toLowerCase() === "healthy" || env.healthStatus.toLowerCase() === "ok" || env.healthStatus.toLowerCase() === "live";
              return (
                <li key={env.id} className="ocp-bar-row">
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">{env.name}</span>
                    <span className={`pill ${healthy ? "ocp-pill--good" : "ocp-pill--warn"}`}>
                      {env.healthStatus}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span>{env.origin}</span>
                    <span>
                      SDK {env.sdkVersion} / v{env.protocolVersion}
                    </span>
                    <span>Last event {fmtShortDate(env.lastEventAt)}</span>
                    <span>{env.retentionDays}d retention</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function AiAgentsTab({
  data,
  titleMap,
}: {
  data: OcpAiAgentsData;
  titleMap: ReadonlyMap<string, string>;
}) {
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const crawlers = data.totals.searchCrawlerHits + data.totals.trainingCrawlerHits;

  const chartDays = useMemo(() => {
    const firstActiveIdx = data.dailySeries.findIndex((d) => d.hits > 0);
    if (firstActiveIdx <= 0) return data.dailySeries;
    return data.dailySeries.slice(Math.max(0, firstActiveIdx - 1));
  }, [data.dailySeries]);

  const maxHits = Math.max(1, ...chartDays.map((d) => d.hits));
  const activeDay =
    chartDays.find((d) => d.day === selectedDay) ?? chartDays[chartDays.length - 1] ?? null;

  const maxAgentHits = Math.max(1, ...data.agents.map((a) => a.hits));
  const maxPathHits = Math.max(1, ...data.topPaths.map((p) => p.hits));

  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">AI search &amp; crawlers</h2>
          <span className="field__hint" style={{ margin: 0 }}>
            Separate from human visits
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

        {chartDays.length > 0 && (
          <div className="ocp-chart-block">
            <div className="ocp-spark" role="group" aria-label="Daily AI agent hits">
              {chartDays.map((d) => {
                const pct = d.hits === 0 ? 3 : Math.max(8, Math.round((d.hits / maxHits) * 100));
                const isActive = activeDay?.day === d.day;
                return (
                  <button
                    key={d.day}
                    type="button"
                    className={isActive ? "ocp-spark__col is-active" : "ocp-spark__col"}
                    aria-label={`${d.day}: ${d.hits} hits (${d.liveUserFetches} live fetches)`}
                    onClick={() => setSelectedDay(d.day)}
                    onMouseEnter={() => setSelectedDay(d.day)}
                  >
                    <div
                      className={
                        d.hits === 0 ? "ocp-spark__bar ocp-spark__bar--zero" : "ocp-spark__bar"
                      }
                      style={{ height: `${pct}%` }}
                    />
                  </button>
                );
              })}
            </div>
            <div className="ocp-spark__axis">
              <span>{chartDays[0]?.day ?? ""}</span>
              {activeDay && (
                <span className="ocp-spark__readout">
                  {activeDay.day}: {activeDay.hits} hits ({activeDay.liveUserFetches} live fetches)
                </span>
              )}
              <span>{chartDays[chartDays.length - 1]?.day ?? ""}</span>
            </div>
          </div>
        )}
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Detected AI agents</h2>
        </div>
        {data.agents.length === 0 ? (
          <p className="field__hint ocp-pad">No AI agent requests detected in this window yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.agents.map((a) => {
              const showOperator =
                a.agentOperator &&
                a.agentOperator.toLowerCase() !== a.agentName.toLowerCase();
              return (
                <li
                  key={`${a.agentName}-${a.agentClass}-${a.detectionMethod}`}
                  className="ocp-bar-row"
                >
                  <div className="ocp-bar-row__track" aria-hidden="true">
                    <div
                      className="ocp-bar-row__fill"
                      style={{ width: `${Math.max(4, Math.round((a.hits / maxAgentHits) * 100))}%` }}
                    />
                  </div>
                  <div className="ocp-bar-row__top">
                    <span className="ocp-bar-row__title">
                      {a.agentName}
                      {showOperator && (
                        <span className="field__hint" style={{ fontWeight: 400, marginLeft: 6 }}>
                          {a.agentOperator}
                        </span>
                      )}
                    </span>
                    <span className="ocp-bar-row__val num">
                      {a.hits.toLocaleString()} {a.hits === 1 ? "hit" : "hits"}
                    </span>
                  </div>
                  <div className="ocp-bar-row__sub">
                    <span className="pill">{AGENT_CLASS_LABELS[a.agentClass] ?? a.agentClass}</span>
                    <span className="pill">
                      {AGENT_SIGNAL_LABELS[a.confidence] ?? a.confidence}
                    </span>
                    <span>
                      {a.uniquePaths} {a.uniquePaths === 1 ? "page" : "pages"}
                    </span>
                    <span>Last seen {fmtShortDate(a.lastSeenAt)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="frame">
        <div className="frame__head">
          <h2 className="frame__title">Top pages read by AI</h2>
        </div>
        {data.topPaths.length === 0 ? (
          <p className="field__hint ocp-pad">No pages read by AI agents in this window yet.</p>
        ) : (
          <ul className="ocp-bar-list">
            {data.topPaths.map((p) => (
              <li key={p.path} className="ocp-bar-row">
                <div className="ocp-bar-row__track" aria-hidden="true">
                  <div
                    className="ocp-bar-row__fill"
                    style={{ width: `${Math.max(4, Math.round((p.hits / maxPathHits) * 100))}%` }}
                  />
                </div>
                <div className="ocp-bar-row__top">
                  <span
                    className={
                      isUnattributedPath(p.path)
                        ? "ocp-bar-row__title ocp-path-unattributed"
                        : "ocp-bar-row__title"
                    }
                  >
                    {resolvePageTitle(p.path, titleMap)}
                  </span>
                  <span className="ocp-bar-row__val num">
                    {p.hits.toLocaleString()} {p.hits === 1 ? "hit" : "hits"}
                  </span>
                </div>
                <div className="ocp-bar-row__sub">
                  {!isUnattributedPath(p.path) && <span>{fmtAttributionPath(p.path)}</span>}
                  {p.liveUserFetches > 0 && <span>{p.liveUserFetches} live fetches</span>}
                  {p.crawlers > 0 && <span>{p.crawlers} crawlers</span>}
                  <span>
                    {p.uniqueAgents} {p.uniqueAgents === 1 ? "agent" : "agents"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="ocp-note">{data.honestyNote}</p>
    </div>
  );
}
