import type {
  OcpBlueprintDiff,
  OcpBlueprintSummary,
  OcpBusinessContext,
  OcpBusinessContextInput,
  OcpCommercialStageSummary,
  OcpCtaPerformanceItem,
  OcpDataQuality,
  OcpDataQualityStatus,
  OcpDeploymentComparisonItem,
  OcpExperimentComparisonItem,
  OcpExperimentVariantMetrics,
  OcpFieldCountItem,
  OcpFormFrictionItem,
  OcpFunnelReport,
  OcpIntelligenceContextBundle,
  OcpMediaItemReport,
  OcpMetricDefinition,
  OcpNavigationFlowItem,
  OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import { api } from "./core";

export type OcpEnvSummary = {
  id: string;
  name: string;
  appId: string;
  environment: string;
  origin: string;
  siteKey: string;
  ingestEnabled?: boolean;
  ingestKeyPrefix?: string | null;
  handshakeConfigured?: boolean;
  handshakeSecretPrefix?: string | null;
  strictOrigin?: boolean;
  platform?: string;
  kind?: string;
  healthStatus: string;
  sdkVersion: string;
  protocolVersion: string;
  retentionDays: number;
  lastHandshakeAt: string | null;
  lastEventAt: string | null;
  lastError?: string | null;
};

export type OcpOverviewData = {
  rangeDays: 7 | 30 | 90;
  environments: OcpEnvSummary[];
  measured: {
    pageviews: number;
    callClicks: number;
    whatsappClicks: number;
    bookingClicks: number;
    formStarts: number;
    confirmedEnquiries: number;
    confirmedBookings: number;
    attributedLeads: number;
    jsErrors: number;
    failedRequests: number;
  };
  estimated: {
    sessions: number;
    estimatedVisits: number;
    conversionRatePct: number | null;
  };
  channels: Array<{ channel: string; pageviews: number; sessions: number; conversions: number }>;
  campaigns: Array<{
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string;
    sessions: number;
    conversions: number;
  }>;
  devices: Array<{ device: string; sessions: number; pageviews: number; avgMaxScrollPct: number }>;
  topPages: Array<{
    path: string;
    pageviews: number;
    entries: number;
    exits: number;
    avgScrollPct: number | null;
    intentClicks: number;
    confirmedLeads: number;
  }>;
  dailySeries: Array<{
    day: string;
    pageviews: number;
    sessions: number;
    organicPageviews: number;
    confirmedLeads: number;
  }>;
};

export type OcpJourneysData = {
  rangeDays: 7 | 30 | 90;
  funnel: {
    totalSessions: number;
    viewedServiceOrContent: number;
    reachedBookingOrContact: number;
    startedFormOrClickedCta: number;
    confirmedLeads: number;
  };
  topEntryPages: Array<{ path: string; sessions: number; converted: number }>;
  topExitPages: Array<{ path: string; sessions: number; converted: number }>;
  commonPaths: Array<{ sequence: string[]; sessions: number; converted: number }>;
};

export type OcpHeatmapsData = {
  selected: { path: string; pageVersion: string; viewportBucket: string };
  availablePaths: string[];
  availableVersions: string[];
  availableViewports: string[];
  caption: string;
  grid: Array<{
    gridX: number;
    gridY: number;
    clicks: number;
    frustrationClicks: number;
    nonInteractiveClicks: number;
  }>;
  semanticTargets: Array<{
    semanticTarget: string;
    sectionId: string;
    clicks: number;
    frustrationClicks: number;
    nonInteractiveClicks: number;
  }>;
  scrollFunnel: {
    depth25: number;
    depth50: number;
    depth75: number;
    depth100: number;
    avgMaxScrollPct: number | null;
  };
  sections: Array<{
    sectionId: string;
    impressions: number;
    avgActiveViewMs: number;
    exitsAfter: number;
    ctaClicks: number;
  }>;
};

export type OcpContentPerformanceData = {
  rangeDays: 7 | 30 | 90;
  searchConsoleReady: boolean;
  note: string;
  items: Array<{
    id: string;
    title: string;
    slug: string;
    contentType: string;
    status: string;
    publishedAt: string | null;
    deviceCategory: string;
    manufacturer: string;
    pageviews: number;
    organicPageviews: number;
    avgScrollPct: number | null;
    attributedLeads: number;
    conversionRatePct: number | null;
  }>;
  byCategory: Array<{
    deviceCategory: string;
    manufacturer: string;
    items: number;
    pageviews: number;
    attributedLeads: number;
  }>;
  timeline: Array<{
    day: string;
    totalPageviews: number;
    organicPageviews: number;
    confirmedLeads: number;
    publishedItems: Array<{ id: string; title: string; slug: string; contentType: string }>;
  }>;
};

export type OcpAttributionData = {
  rangeDays: 7 | 30 | 90;
  revenueVisible: boolean;
  totals: {
    attributedLeads: number;
    linkedRepairs: number;
    openDeals: number;
    wonDeals: number;
    lostDeals: number;
    medianResponseMinutes: number | null;
    attributedRevenueCents: number | null;
  };
  byChannel: Array<{
    channel: string;
    leads: number;
    wonDeals: number;
    attributedRevenueCents: number | null;
  }>;
  byEntryPath: Array<{ path: string; leads: number; wonDeals: number }>;
  byContentSlug: Array<{ slug: string; leads: number; wonDeals: number }>;
  recentAttributions: Array<{
    id: string;
    clientId?: string | null;
    externalReference?: string | null;
    sourceChannel: string;
    entryPath: string | null;
    conversionPath: string | null;
    utmCampaign: string | null;
    touchedContentSlugs: string[];
    opportunityStatus: string | null;
    submittedAt: string;
    responseMinutes: number | null;
    valueCents: number | null;
  }>;
};

export type OcpHealthData = {
  rangeDays: 7 | 30 | 90;
  vitals: {
    lcp: { avgMs: number | null; samples: number; rating: "good" | "needs-improvement" | "poor" | null };
    inp: { avgMs: number | null; samples: number; rating: "good" | "needs-improvement" | "poor" | null };
    cls: { avg: number | null; samples: number; rating: "good" | "needs-improvement" | "poor" | null };
  };
  errorTotals: { jsErrors: number; failedRequests: number };
  recentErrors: Array<{
    path: string;
    errorKind: string;
    message: string;
    statusCode: number | null;
    count: number;
    lastSeenAt: string;
  }>;
  environments: OcpEnvSummary[];
};

export type OcpAiAgentsData = {
  rangeDays: 7 | 30 | 90;
  totals: {
    totalHits: number;
    liveUserFetches: number;
    searchCrawlerHits: number;
    trainingCrawlerHits: number;
    browserAgentHits: number;
    jsAgentHits: number;
    uniqueAgents: number;
    humanAiReferralSessions: number;
    humanAiReferralConversions: number;
  };
  byClass: Array<{ agentClass: string; hits: number }>;
  agents: Array<{
    agentName: string;
    agentOperator: string;
    agentClass: string;
    detectionMethod: string;
    confidence: string;
    hits: number;
    jsHits: number;
    uniquePaths: number;
    lastSeenAt: string;
  }>;
  topPaths: Array<{
    path: string;
    hits: number;
    liveUserFetches: number;
    crawlers: number;
    uniqueAgents: number;
  }>;
  dailySeries: Array<{ day: string; hits: number; liveUserFetches: number }>;
  honestyNote: string;
};

export type OcpRegistrySnapshot = {
  generatedAt: string;
  protocolVersion: string;
  capabilities: Array<{
    key: string;
    plane: string;
    access: string;
    requiredAuth: string;
    privacyClass: string;
    schemaVersion: string;
    description: string;
  }>;
  packages: Array<{
    name: string;
    platform: string;
    version: string;
    protocolVersion: string;
    description: string;
    capabilities: string[];
    docsPath: string | null;
  }>;
  environments: Array<{
    id: string;
    appId: string;
    name: string;
    kind: string;
    platform: string;
    environment: string;
    origin: string;
    siteKey: string;
    appVersion: string;
    sdkVersion: string;
    protocolVersion: string;
    capabilities: string[];
    retentionDays: number;
    healthStatus: string;
    lastHandshakeAt: string | null;
    lastEventAt: string | null;
    lastError: string | null;
  }>;
};

export type OcpArchitectureGraph = {
  generatedAt: string;
  nodes: Array<{ id: string; label: string; kind: string; status: string; meta?: Record<string, unknown> }>;
  edges: Array<{ from: string; to: string; label: string }>;
  mermaid: string;
};

export type OcpFilterParams = {
  days?: 7 | 30 | 90;
  environmentId?: string;
  device?: string;
  channel?: string;
  campaign?: string;
  path?: string;
  pageVersion?: string;
  viewportBucket?: string;
};

function toQs(params: OcpFilterParams): string {
  const qs = new URLSearchParams();
  if (params.days) qs.set("days", String(params.days));
  if (params.environmentId) qs.set("environmentId", params.environmentId);
  if (params.device && params.device !== "all") qs.set("device", params.device);
  if (params.channel && params.channel !== "all") qs.set("channel", params.channel);
  if (params.campaign) qs.set("campaign", params.campaign);
  if (params.path) qs.set("path", params.path);
  if (params.pageVersion && params.pageVersion !== "all") qs.set("pageVersion", params.pageVersion);
  if (params.viewportBucket && params.viewportBucket !== "all") {
    qs.set("viewportBucket", params.viewportBucket);
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export function getOcpOverview(params: OcpFilterParams = {}) {
  return api<OcpOverviewData>(`/api/ocp/v1/observability/overview${toQs(params)}`);
}

export function getOcpJourneys(params: OcpFilterParams = {}) {
  return api<OcpJourneysData>(`/api/ocp/v1/observability/journeys${toQs(params)}`);
}

export function getOcpHeatmaps(params: OcpFilterParams = {}) {
  return api<OcpHeatmapsData>(`/api/ocp/v1/observability/heatmaps${toQs(params)}`);
}

export function getOcpContentPerformance(params: OcpFilterParams = {}) {
  return api<OcpContentPerformanceData>(`/api/ocp/v1/observability/content${toQs(params)}`);
}

export function getOcpAttribution(params: OcpFilterParams = {}) {
  return api<OcpAttributionData>(`/api/ocp/v1/observability/attribution${toQs(params)}`);
}

export function getOcpHealth(params: OcpFilterParams = {}) {
  return api<OcpHealthData>(`/api/ocp/v1/observability/health${toQs(params)}`);
}

export function getOcpAiAgents(params: OcpFilterParams = {}) {
  return api<OcpAiAgentsData>(`/api/ocp/v1/observability/ai-agents${toQs(params)}`);
}

export function listOcpEnvironments() {
  return api<{ environments: OcpEnvSummary[] }>(`/api/ocp/v1/environments`);
}

export function createOcpEnvironment(input: {
  appId: string;
  name: string;
  origin: string;
  environment?: "development" | "staging" | "production";
  platform?: "ocp" | "tap";
  kind?: "website" | "web_app" | "service" | "edge";
}) {
  return api<{ environment: OcpEnvSummary; ingestKey: string }>(`/api/ocp/v1/environments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function rotateOcpIngestKey(environmentId: string) {
  return api<{ environment: OcpEnvSummary; ingestKey: string }>(
    `/api/ocp/v1/environments/${environmentId}/ingest-key/rotate`,
    { method: "POST", body: "{}" },
  );
}

export function disableOcpIngestKey(environmentId: string) {
  return api<{ environment: OcpEnvSummary }>(
    `/api/ocp/v1/environments/${environmentId}/ingest-key`,
    { method: "DELETE" },
  );
}

export function rotateOcpHandshakeSecret(environmentId: string) {
  return api<{ environment: OcpEnvSummary; handshakeSecret: string }>(
    `/api/ocp/v1/environments/${environmentId}/handshake-secret/rotate`,
    { method: "POST", body: "{}" },
  );
}

export function disableOcpHandshakeSecret(environmentId: string) {
  return api<{ environment: OcpEnvSummary }>(
    `/api/ocp/v1/environments/${environmentId}/handshake-secret`,
    { method: "DELETE" },
  );
}

export function updateOcpEnvironment(
  environmentId: string,
  input: {
    origin?: string;
    strictOrigin?: boolean;
    retentionDays?: number;
    status?: "active" | "disabled";
  },
) {
  return api<{ environment: OcpEnvSummary }>(`/api/ocp/v1/environments/${environmentId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function purgeOcpEnvironmentData(environmentId: string, scope: "all" | "raw" = "all") {
  return api<{ ok: true; environment: OcpEnvSummary; deletedScope: "all" | "raw" }>(
    `/api/ocp/v1/environments/${environmentId}/data`,
    { method: "DELETE", body: JSON.stringify({ confirm: true, scope }) },
  );
}

export function getOcpRegistry() {
  return api<OcpRegistrySnapshot>(`/api/ocp/v1/registry`);
}

export function getOcpArchitectureGraph() {
  return api<OcpArchitectureGraph>(`/api/ocp/v1/registry/graph`);
}

/* ——— Phase 03 + Phase 04 Blueprint, Funnels, Analytics v2, Context & Intelligence Bundle ——— */

export type {
  OcpBlueprintDiff,
  OcpBlueprintSummary,
  OcpBusinessContext,
  OcpBusinessContextInput,
  OcpCommercialStageSummary,
  OcpCtaPerformanceItem,
  OcpDataQuality,
  OcpDataQualityStatus,
  OcpFieldCountItem,
  OcpFunnelReport,
  OcpIntelligenceContextBundle,
  OcpMetricDefinition,
  OcpSiteBlueprint,
};

export type OcpBlueprintListItem = {
  id: string;
  environmentId: string;
  appId: string;
  appVersion: string;
  gitSha: string | null;
  schemaVersion: string;
  contentHash: string;
  pageCount: number;
  sectionCount: number;
  interactionCount: number;
  funnelCount: number;
  createdAt: string;
  summary: OcpBlueprintSummary;
};

export type OcpBlueprintDetail = {
  id: string;
  environmentId: string;
  appId: string;
  appVersion: string;
  gitSha: string | null;
  schemaVersion: string;
  contentHash: string;
  createdAt: string;
  summary: OcpBlueprintSummary;
  blueprint: OcpSiteBlueprint;
  diffFromPrevious: OcpBlueprintDiff;
};

export type OcpConfigurableFunnelsData = {
  rangeDays: number;
  environments: Array<{
    id: string;
    name: string;
    appId: string;
    environment: string;
    siteKey: string;
  }>;
  funnels: OcpFunnelReport[];
  dataQuality: OcpDataQuality;
};

export type OcpFormFrictionItemExtended = OcpFormFrictionItem & {
  completionAttemptRatePct: number | null;
  validationErrorRatePct: number | null;
  lastFocusedFields: OcpFieldCountItem[];
  errorFields: OcpFieldCountItem[];
};

export type OcpFormFrictionReportData = {
  rangeDays: number;
  windowDays: number;
  items: OcpFormFrictionItemExtended[];
  totals: {
    starts: number;
    submitAttempts: number;
    validationErrors: number;
    abandons: number;
    confirmedConversions: number;
    completionAttemptRatePct: number | null;
    validationErrorRatePct: number | null;
    abandonRatePct: number | null;
  };
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
};

export type OcpNavigationFlowExtended = OcpNavigationFlowItem & {
  toPath?: string;
};

export type OcpInteractionsData = {
  rangeDays: number;
  windowDays: number;
  ctas: OcpCtaPerformanceItem[];
  navigationFlows: OcpNavigationFlowExtended[];
  formFriction: OcpFormFrictionReportData;
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
};

export type OcpMediaItemExtended = OcpMediaItemReport & {
  progress25: number;
  progress50: number;
  progress75: number;
  progress100: number;
};

export type OcpMediaData = {
  rangeDays: number;
  windowDays: number;
  items: OcpMediaItemExtended[];
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
};

export type OcpPageReportRow = {
  path: string;
  title: string | null;
  kind: string | null;
  inBlueprint: boolean;
  status: OcpDataQualityStatus;
  pageviews: number;
  sessions: number;
  entries: number;
  exits: number;
  avgScrollPct: number | null;
  exitRatePct: number | null;
  intentClicks: number;
  confirmedLeads: number;
  ctaImpressions: number;
  ctaClicks: number;
  jsErrors: number;
  failedRequests: number;
  avgLcpMs: number | null;
  avgInpMs: number | null;
  avgCls: number | null;
  sectionCount: number;
};

export type OcpSectionReportRow = {
  path: string;
  sectionId: string;
  label: string | null;
  heading: string | null;
  order: number | null;
  inBlueprint: boolean;
  status: OcpDataQualityStatus;
  impressions: number;
  views: number;
  avgActiveViewMs: number | null;
  exitsAfter: number;
  exitAfterCount: number;
  ctaImpressions: number;
  ctaClicks: number;
};

export type OcpPagesAndSectionsData = {
  rangeDays: number;
  windowDays: number;
  blueprintHash: string | null;
  pages: OcpPageReportRow[];
  sections: OcpSectionReportRow[];
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
};

export type OcpDeploymentComparisonItemExtended = OcpDeploymentComparisonItem & {
  environmentId: string;
  source: string;
  sdkVersion?: string | null;
  sampleSize: number;
  jsErrors: number;
  failedRequests: number;
  avgLcpMs: number | null;
  avgInpMs: number | null;
  avgCls: number | null;
  blueprintSummary: OcpBlueprintSummary | null;
  diffFromPrevious: OcpBlueprintDiff | null;
  metricsAttribution: "deployment_id_and_version" | "date_window_estimate";
};

export type OcpDeploymentsData = {
  rangeDays: number;
  windowDays: number;
  deployments: OcpDeploymentComparisonItemExtended[];
  delta?: Record<string, number | null>;
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
};

export type OcpExperimentSampleStatus = "insufficient" | "low_sample" | "sufficient";

export type OcpExperimentVariantMetricsExtended = OcpExperimentVariantMetrics & {
  confirmedLeads: number;
  wonDeals: number;
  attributedRevenueCents: number | null;
  sampleStatus: OcpExperimentSampleStatus;
};

export type OcpExperimentComparisonItemExtended = Omit<OcpExperimentComparisonItem, "variants"> & {
  experimentKey: string;
  variants: OcpExperimentVariantMetricsExtended[];
};

export type OcpExperimentsData = {
  rangeDays: number;
  windowDays: number;
  revenueVisible: boolean;
  experiments: OcpExperimentComparisonItemExtended[];
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
};

export type OcpCommercialFunnelData = {
  rangeDays: number;
  windowDays: number;
  stages: OcpCommercialStageSummary[];
  attributedLeads: number;
  wonCount: number;
  wonRevenueCents: number | null;
  totalRevenueCents: number | null;
  revenueVisible: boolean;
  enquiries: number;
  qualified: number;
  opportunities: number;
  confirmedBookings: number;
  wonCustomers: number;
  unknownAttributionCount: number;
  medianResponseMinutes: number | null;
  pipelineStages: Array<{ pipelineName: string; stageName: string; count: number }>;
  byChannel: Array<{
    channel: string;
    enquiries: number;
    wonCustomers: number;
    revenueCents: number | null;
  }>;
  byCampaign: Array<{
    campaign: string;
    utmSource: string | null;
    utmMedium: string | null;
    enquiries: number;
    wonCustomers: number;
    revenueCents: number | null;
  }>;
  byEntryPath: Array<{
    path: string;
    enquiries: number;
    wonCustomers: number;
  }>;
  recentAttributions: Array<{
    id: string;
    sourceChannel: string;
    entryPath: string | null;
    conversionPath: string | null;
    utmCampaign: string | null;
    sessionKey: string | null;
    submittedAt: string;
    opportunityId: string | null;
    pipelineName: string | null;
    stageName: string | null;
    qualified: boolean;
    confirmedBooking: boolean;
    wonCustomer: boolean;
    status: "open" | "won" | "lost" | null;
    responseMinutes: number | null;
    valueCents: number | null;
  }>;
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
};

export type OcpBusinessContextResponse = {
  environmentId: string | null;
  context: OcpBusinessContext | null;
};

export type OcpBusinessContextSaveResponse = {
  ok: true;
  environmentId: string | null;
  context: OcpBusinessContext;
};

export function getOcpBlueprints(params: { environmentId?: string; limit?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.environmentId) qs.set("environmentId", params.environmentId);
  if (params.limit) qs.set("limit", String(params.limit));
  const s = qs.toString();
  return api<{ blueprints: OcpBlueprintListItem[] }>(`/api/ocp/v1/blueprints${s ? `?${s}` : ""}`);
}

export function getOcpBlueprintDetail(id: string) {
  return api<OcpBlueprintDetail>(`/api/ocp/v1/blueprints/${encodeURIComponent(id)}`);
}

export function getOcpFunnels(params: OcpFilterParams = {}) {
  return api<OcpConfigurableFunnelsData>(`/api/ocp/v1/observability/funnels${toQs(params)}`);
}

export function getOcpInteractions(params: OcpFilterParams = {}) {
  return api<OcpInteractionsData>(`/api/ocp/v1/observability/interactions${toQs(params)}`);
}

export function getOcpMedia(params: OcpFilterParams = {}) {
  return api<OcpMediaData>(`/api/ocp/v1/observability/media${toQs(params)}`);
}

export function getOcpPagesAndSections(params: OcpFilterParams = {}) {
  return api<OcpPagesAndSectionsData>(`/api/ocp/v1/observability/pages${toQs(params)}`);
}

export function getOcpDeployments(params: OcpFilterParams = {}) {
  return api<OcpDeploymentsData>(`/api/ocp/v1/observability/deployments${toQs(params)}`);
}

export function getOcpExperiments(params: OcpFilterParams = {}) {
  return api<OcpExperimentsData>(`/api/ocp/v1/observability/experiments${toQs(params)}`);
}

export function getOcpCommercialFunnel(params: OcpFilterParams = {}) {
  return api<OcpCommercialFunnelData>(`/api/ocp/v1/observability/commercial${toQs(params)}`);
}

export function getOcpBusinessContext(params: { environmentId?: string | null } = {}) {
  const qs = new URLSearchParams();
  if (params.environmentId) qs.set("environmentId", params.environmentId);
  const s = qs.toString();
  return api<OcpBusinessContextResponse>(`/api/ocp/v1/context${s ? `?${s}` : ""}`);
}

export function saveOcpBusinessContext(input: {
  environmentId?: string | null;
  context: OcpBusinessContextInput;
}) {
  return api<OcpBusinessContextSaveResponse>(`/api/ocp/v1/context`, {
    method: "PUT",
    body: JSON.stringify({
      environmentId: input.environmentId ?? null,
      context: input.context,
    }),
  });
}

export type OcpLocationsData = {
  rangeDays: 7 | 30 | 90;
  byState: Array<{
    countryCode: string;
    regionCode: string;
    regionName: string;
    sessions: number;
    pageviews: number;
    intentClicks: number;
    conversions: number;
    sharePct: number;
  }>;
  byArea: Array<{
    countryCode: string;
    regionCode: string;
    regionName: string;
    city: string;
    postalCode: string;
    sessions: number;
    pageviews: number;
    intentClicks: number;
    conversions: number;
    sharePct: number;
  }>;
  confirmedSuburbs: Array<{
    suburb: string;
    state: string;
    postcode: string;
    count: number;
  }>;
  totals: {
    sessionsWithGeo: number;
    totalSessions: number;
    geoCoveragePct: number;
    uniqueStates: number;
    uniqueAreas: number;
    confirmedSuburbCount: number;
  };
  accuracyNote: string;
};

export function getOcpLocations(params: OcpFilterParams = {}) {
  return api<OcpLocationsData>(`/api/ocp/v1/observability/locations${toQs(params)}`);
}

export function getOcpIntelligenceBundle(params: { days?: 7 | 30 | 90; environmentId?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.days) qs.set("days", String(params.days));
  if (params.environmentId) qs.set("environmentId", params.environmentId);
  const s = qs.toString();
  return api<OcpIntelligenceContextBundle>(`/api/ocp/v1/intelligence/bundle${s ? `?${s}` : ""}`);
}
