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
