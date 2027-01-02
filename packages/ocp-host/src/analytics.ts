import type { OcpSourceChannel } from "@hyperlynx/ocp-contracts";
import {
  DEFAULT_JOURNEY_ROUTE_CONFIG,
  defaultOcpClock,
  type OcpAuthPolicy,
  type OcpDailyPageMetricRecord,
  type OcpHostDeps,
  type OcpSessionRecord,
  type OcpTenantScope,
} from "./adapters.js";
import { sanitizeEventPath } from "./classify.js";

export interface ObservabilityFilters {
  days: 7 | 30 | 90;
  environmentId?: string;
  device?: string;
  channel?: string;
  campaign?: string;
  path?: string;
}

const ALL_CHANNELS: readonly OcpSourceChannel[] = [
  "organic",
  "ai_assistant",
  "direct",
  "social",
  "paid",
  "referral",
  "unknown",
];

function startDayIso(days: number, now: Date): string {
  return new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
}

function startDateMs(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

function buildDaySeriesKeys(days: number, now: Date): string[] {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    keys.push(new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10));
  }
  return keys;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseJsonRecord(raw: string | null | undefined): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function extractSlugFromPath(path: string, prefixes: readonly string[]): string | null {
  for (const prefix of prefixes) {
    if (path.startsWith(prefix)) {
      const slug = path.slice(prefix.length).split("/")[0]?.trim();
      return slug || null;
    }
  }
  return null;
}

function clampScrollPct(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function computeAvgScrollPct(maxScrollSum: number, exits: number, pageviews = 0): number | null {
  const denom = exits > 0 ? exits : pageviews;
  return denom > 0 ? clampScrollPct(maxScrollSum / denom) : null;
}

function rateVital(
  metric: "LCP" | "INP" | "CLS",
  value: number | null,
): "good" | "needs-improvement" | "poor" | null {
  if (value === null) return null;
  if (metric === "LCP") return value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
  if (metric === "INP") return value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
  return value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
}

function filterSessionRow(row: OcpSessionRecord, filters: ObservabilityFilters): boolean {
  if (filters.environmentId && row.environmentId !== filters.environmentId) return false;
  if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) return false;
  if (filters.channel && filters.channel !== "all" && row.sourceChannel !== filters.channel) return false;
  if (filters.campaign && row.utmCampaign !== filters.campaign) return false;
  if (filters.path) {
    const clean = sanitizeEventPath(filters.path);
    const seq = parseJsonArray(row.pageSequenceJson);
    if (row.entryPath !== clean && row.exitPath !== clean && !seq.includes(clean)) return false;
  }
  return true;
}

function filterDailyMetricRow(row: OcpDailyPageMetricRecord, filters: ObservabilityFilters): boolean {
  if (filters.environmentId && row.environmentId !== filters.environmentId) return false;
  if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) return false;
  if (filters.channel && filters.channel !== "all" && row.sourceChannel !== filters.channel) return false;
  if (filters.path && row.path !== sanitizeEventPath(filters.path)) return false;
  return true;
}

export async function getObservabilityOverview(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
) {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, metricRows, sessionRows, attrRows, intentRows] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyPageMetrics(scope, sinceDay),
    deps.storage.listSessions(scope, sinceDate),
    deps.storage.listLeadAttributions(scope, sinceDate),
    deps.storage.listDailyIntentMetrics(scope, sinceDay),
  ]);

  const metrics = metricRows.filter((r) => filterDailyMetricRow(r, filters));
  const sessions = sessionRows.filter((r) => filterSessionRow(r, filters));
  const attrs = attrRows.filter((r) => {
    if (filters.environmentId && r.environmentId !== filters.environmentId) return false;
    if (filters.channel && filters.channel !== "all" && r.sourceChannel !== filters.channel) return false;
    if (filters.campaign && r.utmCampaign !== filters.campaign) return false;
    return true;
  });

  let pageviews = 0;
  let callClicks = 0;
  let whatsappClicks = 0;
  let bookingClicks = 0;
  let formStarts = 0;
  let confirmedEnquiries = 0;
  let confirmedBookings = 0;
  let jsErrors = 0;
  let failedRequests = 0;

  const channelMap = new Map<string, { channel: OcpSourceChannel; pageviews: number; sessions: number; conversions: number }>();
  for (const ch of ALL_CHANNELS) {
    channelMap.set(ch, { channel: ch, pageviews: 0, sessions: 0, conversions: 0 });
  }
  const deviceMap = new Map<string, { device: string; sessions: number; pageviews: number; maxScrollSum: number }>();
  const pageMap = new Map<
    string,
    { path: string; pageviews: number; entries: number; exits: number; maxScrollSum: number; scrollSamples: number; intentClicks: number; confirmedLeads: number }
  >();
  const dailyMap = new Map<
    string,
    { day: string; pageviews: number; sessions: number; organicPageviews: number; confirmedLeads: number }
  >();
  for (const day of buildDaySeriesKeys(filters.days, now)) {
    dailyMap.set(day, { day, pageviews: 0, sessions: 0, organicPageviews: 0, confirmedLeads: 0 });
  }

  for (const row of metrics) {
    pageviews += row.pageviews;
    callClicks += row.callClicks;
    whatsappClicks += row.whatsappClicks;
    bookingClicks += row.bookingClicks;
    formStarts += row.formStarts;
    confirmedEnquiries += row.enquiries;
    confirmedBookings += row.bookings;
    jsErrors += row.jsErrors;
    failedRequests += row.failedRequests;

    const ch = (ALL_CHANNELS.includes(row.sourceChannel as OcpSourceChannel) ? row.sourceChannel : "unknown") as OcpSourceChannel;
    const chEntry = channelMap.get(ch)!;
    chEntry.pageviews += row.pageviews;
    chEntry.conversions += row.enquiries + row.bookings;

    const dEntry = deviceMap.get(row.deviceCategory) ?? { device: row.deviceCategory, sessions: 0, pageviews: 0, maxScrollSum: 0 };
    dEntry.pageviews += row.pageviews;
    deviceMap.set(row.deviceCategory, dEntry);

    const pEntry = pageMap.get(row.path) ?? {
      path: row.path, pageviews: 0, entries: 0, exits: 0, maxScrollSum: 0, scrollSamples: 0, intentClicks: 0, confirmedLeads: 0,
    };
    pEntry.pageviews += row.pageviews;
    pEntry.entries += row.entries;
    pEntry.exits += row.exits;
    pEntry.maxScrollSum += row.maxScrollSum;
    pEntry.scrollSamples += row.exits;
    pEntry.intentClicks += row.callClicks + row.whatsappClicks + row.bookingClicks + row.formStarts;
    pEntry.confirmedLeads += row.enquiries + row.bookings;
    pageMap.set(row.path, pEntry);

    const dayEntry = dailyMap.get(row.day);
    if (dayEntry) {
      dayEntry.pageviews += row.pageviews;
      dayEntry.sessions += row.sessions;
      if (ch === "organic") dayEntry.organicPageviews += row.pageviews;
      dayEntry.confirmedLeads += row.enquiries + row.bookings;
    }
  }

  const campaignMap = new Map<string, { utmSource: string | null; utmMedium: string | null; utmCampaign: string; sessions: number; conversions: number }>();
  for (const s of sessions) {
    const ch = (ALL_CHANNELS.includes(s.sourceChannel as OcpSourceChannel) ? s.sourceChannel : "unknown") as OcpSourceChannel;
    channelMap.get(ch)!.sessions += 1;

    const dEntry = deviceMap.get(s.deviceCategory) ?? { device: s.deviceCategory, sessions: 0, pageviews: 0, maxScrollSum: 0 };
    dEntry.sessions += 1;
    dEntry.maxScrollSum += s.maxScrollPct;
    deviceMap.set(s.deviceCategory, dEntry);

    if (s.utmCampaign) {
      const key = `${s.utmSource ?? ""}|${s.utmMedium ?? ""}|${s.utmCampaign}`;
      const cEntry = campaignMap.get(key) ?? { utmSource: s.utmSource, utmMedium: s.utmMedium, utmCampaign: s.utmCampaign, sessions: 0, conversions: 0 };
      cEntry.sessions += 1;
      if (s.converted) cEntry.conversions += 1;
      campaignMap.set(key, cEntry);
    }
  }

  const totalSessions = sessions.length;
  const totalConfirmed = confirmedEnquiries + confirmedBookings;
  const conversionRatePct = totalSessions > 0 ? Math.round((totalConfirmed / totalSessions) * 1000) / 10 : null;

  const intentCategoryMap = new Map<string, number>();
  const intentDetailMap = new Map<string, { category: string; intent: string; count: number }>();
  for (const row of intentRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.path !== sanitizeEventPath(filters.path)) continue;
    intentCategoryMap.set(row.intentCategory, (intentCategoryMap.get(row.intentCategory) ?? 0) + row.count);
    const key = `${row.intentCategory}:${row.intentName}`;
    const entry = intentDetailMap.get(key) ?? { category: row.intentCategory, intent: row.intentName, count: 0 };
    entry.count += row.count;
    intentDetailMap.set(key, entry);
  }

  return {
    rangeDays: filters.days,
    environments: envRows.map((e) => ({
      id: e.id,
      name: e.name,
      appId: e.appId,
      environment: e.environment,
      origin: e.origin,
      siteKey: e.siteKey,
      healthStatus: e.healthStatus,
      sdkVersion: e.sdkVersion,
      protocolVersion: e.protocolVersion,
      lastHandshakeAt: e.lastHandshakeAt?.toISOString() ?? null,
      lastEventAt: e.lastEventAt?.toISOString() ?? null,
      retentionDays: e.retentionDays,
    })),
    measured: {
      pageviews,
      callClicks,
      whatsappClicks,
      bookingClicks,
      formStarts,
      confirmedEnquiries,
      confirmedBookings,
      attributedLeads: attrs.length,
      jsErrors,
      failedRequests,
    },
    estimated: {
      sessions: totalSessions,
      estimatedVisits: totalSessions > 0 ? totalSessions : pageviews,
      conversionRatePct,
    },
    intentsByCategory: [...intentCategoryMap.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
    topIntents: [...intentDetailMap.values()].sort((a, b) => b.count - a.count).slice(0, 20),
    channels: [...channelMap.values()].filter((c) => c.sessions > 0 || c.pageviews > 0 || c.conversions > 0),
    campaigns: [...campaignMap.values()].sort((a, b) => b.sessions - a.sessions).slice(0, 15),
    devices: [...deviceMap.values()]
      .map((d) => ({
        device: d.device,
        sessions: d.sessions,
        pageviews: d.pageviews,
        avgMaxScrollPct: d.sessions > 0 ? clampScrollPct(d.maxScrollSum / d.sessions) : 0,
      }))
      .sort((a, b) => b.pageviews - a.pageviews),
    topPages: [...pageMap.values()]
      .map((p) => ({
        path: p.path,
        pageviews: p.pageviews,
        entries: p.entries,
        exits: p.exits,
        avgScrollPct: computeAvgScrollPct(p.maxScrollSum, p.scrollSamples, p.pageviews),
        intentClicks: p.intentClicks,
        confirmedLeads: p.confirmedLeads,
      }))
      .sort((a, b) => b.pageviews - a.pageviews)
      .slice(0, 20),
    dailySeries: [...dailyMap.values()],
  };
}

export async function getVisitorJourneys(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
) {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDate = startDateMs(filters.days, now);
  const contentPrefixes = deps.journeyRoutes?.contentPrefixes ?? DEFAULT_JOURNEY_ROUTE_CONFIG.contentPrefixes;
  const conversionPaths = deps.journeyRoutes?.conversionPaths ?? DEFAULT_JOURNEY_ROUTE_CONFIG.conversionPaths;

  const rows = await deps.storage.listSessions(scope, sinceDate);
  const sessions = rows.filter((r) => filterSessionRow(r, filters));
  const entryCounts = new Map<string, { path: string; sessions: number; converted: number }>();
  const exitCounts = new Map<string, { path: string; sessions: number; converted: number }>();
  const seqCounts = new Map<string, { sequence: string[]; sessions: number; converted: number }>();

  let viewedServiceOrContent = 0;
  let reachedBookingOrContact = 0;
  let startedFormOrClickedCta = 0;
  let confirmedLeads = 0;

  for (const s of sessions) {
    const seq = parseJsonArray(s.pageSequenceJson);
    const paths = seq.length > 0 ? seq : [s.entryPath];

    const en = entryCounts.get(s.entryPath) ?? { path: s.entryPath, sessions: 0, converted: 0 };
    en.sessions += 1;
    if (s.converted) en.converted += 1;
    entryCounts.set(s.entryPath, en);

    const ex = exitCounts.get(s.exitPath) ?? { path: s.exitPath, sessions: 0, converted: 0 };
    ex.sessions += 1;
    if (s.converted) ex.converted += 1;
    exitCounts.set(s.exitPath, ex);

    const seqKey = paths.slice(0, 6).join(" -> ");
    const sq = seqCounts.get(seqKey) ?? { sequence: paths.slice(0, 6), sessions: 0, converted: 0 };
    sq.sessions += 1;
    if (s.converted) sq.converted += 1;
    seqCounts.set(seqKey, sq);

    if (paths.some((p) => contentPrefixes.some((prefix) => p.startsWith(prefix)))) {
      viewedServiceOrContent += 1;
    }
    if (paths.some((p) => conversionPaths.some((cp) => p === cp || p.startsWith(`${cp}/`)))) {
      reachedBookingOrContact += 1;
    }
    if (s.intentCount > 0) startedFormOrClickedCta += 1;
    if (s.converted) confirmedLeads += 1;
  }

  return {
    rangeDays: filters.days,
    funnel: {
      totalSessions: sessions.length,
      viewedServiceOrContent,
      reachedBookingOrContact,
      startedFormOrClickedCta,
      confirmedLeads,
    },
    topEntryPages: [...entryCounts.values()].sort((a, b) => b.sessions - a.sessions).slice(0, 12),
    topExitPages: [...exitCounts.values()].sort((a, b) => b.sessions - a.sessions).slice(0, 12),
    commonPaths: [...seqCounts.values()].sort((a, b) => b.sessions - a.sessions).slice(0, 12),
  };
}

export async function getHeatmapReport(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters & { pageVersion?: string; viewportBucket?: string; month?: string },
) {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const [bucketRows, sectionRows, pageRows] = await Promise.all([
    deps.storage.listHeatmapBuckets(scope),
    deps.storage.listDailySectionMetrics(scope, sinceDay),
    deps.storage.listDailyPageMetrics(scope, sinceDay),
  ]);

  const scopedBuckets = bucketRows.filter((b) => !filters.environmentId || b.environmentId === filters.environmentId);
  const availablePaths = [
    ...new Set([
      ...scopedBuckets.map((b) => b.path),
      ...sectionRows.filter((s) => !filters.environmentId || s.environmentId === filters.environmentId).map((s) => s.path),
      ...pageRows.filter((p) => !filters.environmentId || p.environmentId === filters.environmentId).map((p) => p.path),
    ]),
  ].sort();

  const selectedPath = filters.path
    ? sanitizeEventPath(filters.path)
    : availablePaths.includes("/")
      ? "/"
      : availablePaths[0] ?? "/";

  const pathBuckets = scopedBuckets.filter((b) => b.path === selectedPath);
  const availableVersions = [...new Set(pathBuckets.map((b) => b.pageVersion))].sort();
  const availableViewports = [...new Set(pathBuckets.map((b) => b.viewportBucket))].sort();

  const filteredBuckets = pathBuckets.filter((b) => {
    if (filters.pageVersion && filters.pageVersion !== "all" && b.pageVersion !== filters.pageVersion) return false;
    if (filters.viewportBucket && filters.viewportBucket !== "all" && b.viewportBucket !== filters.viewportBucket) return false;
    if (filters.month && b.month !== filters.month) return false;
    return true;
  });

  const gridMap = new Map<string, { gridX: number; gridY: number; clicks: number; frustrationClicks: number; nonInteractiveClicks: number }>();
  const targetMap = new Map<string, { semanticTarget: string; sectionId: string; clicks: number; frustrationClicks: number; nonInteractiveClicks: number }>();

  for (const b of filteredBuckets) {
    const gk = `${b.gridX}:${b.gridY}`;
    const g = gridMap.get(gk) ?? { gridX: b.gridX, gridY: b.gridY, clicks: 0, frustrationClicks: 0, nonInteractiveClicks: 0 };
    g.clicks += b.clicks;
    g.frustrationClicks += b.frustrationClicks;
    g.nonInteractiveClicks += b.nonInteractiveClicks;
    gridMap.set(gk, g);

    const tName = b.semanticTarget || "(unlabelled)";
    const tk = `${b.sectionId}:${tName}`;
    const t = targetMap.get(tk) ?? { semanticTarget: tName, sectionId: b.sectionId || "—", clicks: 0, frustrationClicks: 0, nonInteractiveClicks: 0 };
    t.clicks += b.clicks;
    t.frustrationClicks += b.frustrationClicks;
    t.nonInteractiveClicks += b.nonInteractiveClicks;
    targetMap.set(tk, t);
  }

  let depth25 = 0;
  let depth50 = 0;
  let depth75 = 0;
  let depth100 = 0;
  let maxScrollSum = 0;
  let exits = 0;
  let pageviews = 0;
  for (const p of pageRows) {
    if (p.path !== selectedPath) continue;
    if (!filterDailyMetricRow(p, { ...filters, path: undefined })) continue;
    depth25 += p.scroll25;
    depth50 += p.scroll50;
    depth75 += p.scroll75;
    depth100 += p.scroll100;
    maxScrollSum += p.maxScrollSum;
    exits += p.exits;
    pageviews += p.pageviews;
  }

  const sectionMap = new Map<string, { sectionId: string; impressions: number; activeViewMsSum: number; exitsAfter: number; ctaClicks: number }>();
  for (const s of sectionRows) {
    if (s.path !== selectedPath) continue;
    if (filters.environmentId && s.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && s.deviceCategory !== filters.device) continue;
    const entry = sectionMap.get(s.sectionId) ?? { sectionId: s.sectionId, impressions: 0, activeViewMsSum: 0, exitsAfter: 0, ctaClicks: 0 };
    entry.impressions += s.impressions;
    entry.activeViewMsSum += s.activeViewMsSum;
    entry.exitsAfter += s.exitsAfter;
    entry.ctaClicks += s.ctaClicks;
    sectionMap.set(s.sectionId, entry);
  }

  return {
    selected: {
      path: selectedPath,
      pageVersion: filters.pageVersion ?? "all",
      viewportBucket: filters.viewportBucket ?? "all",
    },
    availablePaths,
    availableVersions,
    availableViewports,
    caption: "Aggregated click interactions — not eye tracking.",
    grid: [...gridMap.values()],
    semanticTargets: [...targetMap.values()].sort((a, b) => b.clicks - a.clicks).slice(0, 20),
    scrollFunnel: {
      depth25,
      depth50,
      depth75,
      depth100,
      avgMaxScrollPct: computeAvgScrollPct(maxScrollSum, exits, pageviews),
    },
    sections: [...sectionMap.values()]
      .map((s) => ({
        sectionId: s.sectionId,
        impressions: s.impressions,
        avgActiveViewMs: s.impressions > 0 ? Math.round(s.activeViewMsSum / s.impressions) : 0,
        exitsAfter: s.exitsAfter,
        ctaClicks: s.ctaClicks,
      }))
      .sort((a, b) => b.impressions - a.impressions || b.ctaClicks - a.ctaClicks),
  };
}

export async function getAttributionSummary(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
  policy: Pick<OcpAuthPolicy, "canReadFinance" | "includeIdentifiers"> = {},
) {
  const canSeeFinance = Boolean(policy.canReadFinance);
  const includeIdentifiers = policy.includeIdentifiers !== false;
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDate = startDateMs(filters.days, now);
  const contentPrefixes = deps.journeyRoutes?.contentPrefixes ?? DEFAULT_JOURNEY_ROUTE_CONFIG.contentPrefixes;

  const attrRows = await deps.storage.listLeadAttributions(scope, sinceDate);
  const attrs = attrRows.filter((a) => {
    if (filters.environmentId && a.environmentId !== filters.environmentId) return false;
    if (filters.channel && filters.channel !== "all" && a.sourceChannel !== filters.channel) return false;
    if (filters.campaign && a.utmCampaign !== filters.campaign) return false;
    if (filters.path) {
      const clean = sanitizeEventPath(filters.path);
      const slug = extractSlugFromPath(clean, contentPrefixes);
      const slugs = parseJsonArray(a.touchedContentSlugsJson);
      if (a.entryPath !== clean && a.conversionPath !== clean && (!slug || !slugs.includes(slug))) return false;
    }
    return true;
  });

  const outcomesMap = deps.outcomes
    ? await deps.outcomes.getOutcomes(scope, attrs)
    : new Map();

  let linkedRepairs = 0;
  let openDeals = 0;
  let wonDeals = 0;
  let lostDeals = 0;
  let attributedRevenueCents = 0;
  const responseMinutesList: number[] = [];

  const byChannelMap = new Map<string, { channel: string; leads: number; wonDeals: number; revenueCents: number }>();
  const byEntryPathMap = new Map<string, { path: string; leads: number; wonDeals: number }>();
  const bySlugMap = new Map<string, { slug: string; leads: number; wonDeals: number }>();
  const byExperimentMap = new Map<string, { experiment: string; variant: string; leads: number; wonDeals: number; revenueCents: number }>();

  const recentAttributions = attrs.slice(0, 25).map((a) => {
    const outcome = outcomesMap.get(a.id);
    return {
      id: a.id,
      ...(includeIdentifiers ? { clientId: a.clientId, externalReference: a.externalReference } : {}),
      sourceChannel: a.sourceChannel,
      entryPath: a.entryPath,
      conversionPath: a.conversionPath,
      utmCampaign: a.utmCampaign,
      experiments: parseJsonRecord(a.experimentsJson),
      appVersion: a.appVersion ?? null,
      deploymentId: a.deploymentId ?? null,
      touchedContentSlugs: parseJsonArray(a.touchedContentSlugsJson),
      opportunityStatus: outcome?.status ?? null,
      submittedAt: a.submittedAt.toISOString(),
      responseMinutes: outcome?.responseMinutes ?? null,
      valueCents: canSeeFinance ? (outcome?.valueCents ?? 0) : null,
    };
  });

  for (const a of attrs) {
    const outcome = outcomesMap.get(a.id);
    if (a.repairRecordId || (outcome?.linkedEntityCount ?? 0) > 0) linkedRepairs += 1;
    const isWon = outcome?.status === "won";
    const rev = isWon ? (outcome?.valueCents ?? 0) : 0;

    if (outcome?.status === "open") openDeals += 1;
    else if (outcome?.status === "won") {
      wonDeals += 1;
      attributedRevenueCents += rev;
    } else if (outcome?.status === "lost") {
      lostDeals += 1;
    }

    if (outcome?.responseMinutes !== null && outcome?.responseMinutes !== undefined) {
      responseMinutesList.push(outcome.responseMinutes);
    }

    const ch = byChannelMap.get(a.sourceChannel) ?? { channel: a.sourceChannel, leads: 0, wonDeals: 0, revenueCents: 0 };
    ch.leads += 1;
    if (isWon) {
      ch.wonDeals += 1;
      ch.revenueCents += rev;
    }
    byChannelMap.set(a.sourceChannel, ch);

    if (a.entryPath) {
      const ep = byEntryPathMap.get(a.entryPath) ?? { path: a.entryPath, leads: 0, wonDeals: 0 };
      ep.leads += 1;
      if (isWon) ep.wonDeals += 1;
      byEntryPathMap.set(a.entryPath, ep);
    }

    for (const slug of parseJsonArray(a.touchedContentSlugsJson)) {
      const sl = bySlugMap.get(slug) ?? { slug, leads: 0, wonDeals: 0 };
      sl.leads += 1;
      if (isWon) sl.wonDeals += 1;
      bySlugMap.set(slug, sl);
    }

    const expRecord = parseJsonRecord(a.experimentsJson);
    if (expRecord) {
      for (const [experiment, variant] of Object.entries(expRecord)) {
        const key = `${experiment}=${variant}`;
        const ex = byExperimentMap.get(key) ?? { experiment, variant, leads: 0, wonDeals: 0, revenueCents: 0 };
        ex.leads += 1;
        if (isWon) {
          ex.wonDeals += 1;
          ex.revenueCents += rev;
        }
        byExperimentMap.set(key, ex);
      }
    }
  }

  responseMinutesList.sort((a, b) => a - b);
  const medianResponseMinutes =
    responseMinutesList.length > 0
      ? responseMinutesList[Math.floor(responseMinutesList.length / 2)] ?? null
      : null;

  return {
    rangeDays: filters.days,
    revenueVisible: canSeeFinance,
    totals: {
      attributedLeads: attrs.length,
      linkedRepairs,
      openDeals,
      wonDeals,
      lostDeals,
      medianResponseMinutes,
      attributedRevenueCents: canSeeFinance ? attributedRevenueCents : null,
    },
    byChannel: [...byChannelMap.values()]
      .map((c) => ({
        channel: c.channel,
        leads: c.leads,
        wonDeals: c.wonDeals,
        attributedRevenueCents: canSeeFinance ? c.revenueCents : null,
      }))
      .sort((a, b) => b.leads - a.leads),
    byEntryPath: [...byEntryPathMap.values()].sort((a, b) => b.leads - a.leads).slice(0, 12),
    byContentSlug: [...bySlugMap.values()].sort((a, b) => b.leads - a.leads).slice(0, 12),
    byExperiment: [...byExperimentMap.values()]
      .map((ex) => ({
        experiment: ex.experiment,
        variant: ex.variant,
        leads: ex.leads,
        wonDeals: ex.wonDeals,
        attributedRevenueCents: canSeeFinance ? ex.revenueCents : null,
      }))
      .sort((a, b) => b.leads - a.leads)
      .slice(0, 20),
    recentAttributions,
  };
}

export async function getWebsiteHealth(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
) {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, metricRows, errRows] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyPageMetrics(scope, sinceDay),
    deps.storage.listRawErrors(scope, sinceDate),
  ]);

  const metrics = metricRows.filter((r) => filterDailyMetricRow(r, filters));
  let lcpSum = 0;
  let lcpCount = 0;
  let inpSum = 0;
  let inpCount = 0;
  let clsSumMilli = 0;
  let clsCount = 0;
  let jsErrors = 0;
  let failedRequests = 0;

  for (const m of metrics) {
    lcpSum += m.lcpSumMs;
    lcpCount += m.lcpCount;
    inpSum += m.inpSumMs;
    inpCount += m.inpCount;
    clsSumMilli += m.clsSumMilli;
    clsCount += m.clsCount;
    jsErrors += m.jsErrors;
    failedRequests += m.failedRequests;
  }

  const avgLcpMs = lcpCount > 0 ? Math.round(lcpSum / lcpCount) : null;
  const avgInpMs = inpCount > 0 ? Math.round(inpSum / inpCount) : null;
  const avgCls = clsCount > 0 ? Number((clsSumMilli / clsCount / 1000).toFixed(3)) : null;

  const groupedErrors = new Map<
    string,
    { path: string; errorKind: string; message: string; statusCode: number | null; count: number; lastSeenAt: string }
  >();
  for (const e of errRows) {
    if (filters.environmentId && e.environmentId !== filters.environmentId) continue;
    let payload: { errorKind?: string; message?: string; statusCode?: number } = {};
    try {
      payload = JSON.parse(e.payloadJson) as typeof payload;
    } catch {
      payload = {};
    }
    const kind = payload.errorKind ?? "js_error";
    const msg = (payload.message ?? "").slice(0, 240);
    const key = `${e.path}|${kind}|${msg}|${payload.statusCode ?? ""}`;
    const existing = groupedErrors.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      groupedErrors.set(key, {
        path: e.path,
        errorKind: kind,
        message: msg || "Uncategorised client error",
        statusCode: payload.statusCode ?? null,
        count: 1,
        lastSeenAt: e.receivedAt.toISOString(),
      });
    }
  }

  return {
    rangeDays: filters.days,
    vitals: {
      lcp: { avgMs: avgLcpMs, samples: lcpCount, rating: rateVital("LCP", avgLcpMs) },
      inp: { avgMs: avgInpMs, samples: inpCount, rating: rateVital("INP", avgInpMs) },
      cls: { avg: avgCls, samples: clsCount, rating: rateVital("CLS", avgCls) },
    },
    errorTotals: { jsErrors, failedRequests },
    recentErrors: [...groupedErrors.values()].sort((a, b) => b.count - a.count).slice(0, 20),
    environments: envRows.map((e) => ({
      id: e.id,
      name: e.name,
      appId: e.appId,
      environment: e.environment,
      origin: e.origin,
      healthStatus: e.healthStatus,
      sdkVersion: e.sdkVersion,
      protocolVersion: e.protocolVersion,
      retentionDays: e.retentionDays,
      lastHandshakeAt: e.lastHandshakeAt?.toISOString() ?? null,
      lastEventAt: e.lastEventAt?.toISOString() ?? null,
      lastError: e.lastError,
    })),
  };
}

export async function getAiAgentsReport(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
) {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [agentRows, aiReferralSessions] = await Promise.all([
    deps.storage.listDailyAiAgentMetrics(scope, sinceDay, 5000),
    deps.storage.listSessions(scope, sinceDate, { sourceChannel: "ai_assistant", limit: 2000 }),
  ]);

  const pathFilter = filters.path ? sanitizeEventPath(filters.path) : undefined;
  const rows = agentRows.filter((r) => {
    if (filters.environmentId && r.environmentId !== filters.environmentId) return false;
    if (pathFilter && r.path !== pathFilter && !r.path.startsWith(`${pathFilter}/`)) return false;
    return true;
  });
  const referralRows = aiReferralSessions.filter((s) => {
    if (filters.environmentId && s.environmentId !== filters.environmentId) return false;
    if (pathFilter && s.entryPath !== pathFilter && !s.entryPath.startsWith(`${pathFilter}/`)) return false;
    return true;
  });

  let totalHits = 0;
  let liveUserFetches = 0;
  let searchCrawlerHits = 0;
  let trainingCrawlerHits = 0;
  let browserAgentHits = 0;
  let jsAgentHits = 0;
  const classMap = new Map<string, number>([
    ["ai_user_fetch", 0],
    ["ai_search_crawler", 0],
    ["ai_training_crawler", 0],
    ["ai_browser_agent", 0],
  ]);
  const agentMap = new Map<
    string,
    { agentName: string; agentOperator: string; agentClass: string; detectionMethod: string; confidence: string; hits: number; jsHits: number; paths: Set<string>; lastSeenMs: number }
  >();
  const pathMap = new Map<string, { path: string; hits: number; liveUserFetches: number; crawlers: number; agents: Set<string> }>();
  const dayMap = new Map<string, { day: string; hits: number; liveUserFetches: number }>();

  for (const r of rows) {
    totalHits += r.hits;
    jsAgentHits += r.jsHits;
    classMap.set(r.agentClass, (classMap.get(r.agentClass) ?? 0) + r.hits);
    if (r.agentClass === "ai_user_fetch") liveUserFetches += r.hits;
    else if (r.agentClass === "ai_search_crawler") searchCrawlerHits += r.hits;
    else if (r.agentClass === "ai_training_crawler") trainingCrawlerHits += r.hits;
    else if (r.agentClass === "ai_browser_agent") browserAgentHits += r.hits;

    const aKey = `${r.agentName}|${r.agentClass}|${r.detectionMethod}`;
    const existingAgent = agentMap.get(aKey);
    const seenMs = r.lastSeenAt.getTime();
    if (existingAgent) {
      existingAgent.hits += r.hits;
      existingAgent.jsHits += r.jsHits;
      existingAgent.paths.add(r.path);
      if (seenMs > existingAgent.lastSeenMs) existingAgent.lastSeenMs = seenMs;
    } else {
      agentMap.set(aKey, {
        agentName: r.agentName,
        agentOperator: r.agentOperator,
        agentClass: r.agentClass,
        detectionMethod: r.detectionMethod,
        confidence: r.confidence,
        hits: r.hits,
        jsHits: r.jsHits,
        paths: new Set([r.path]),
        lastSeenMs: seenMs,
      });
    }

    const existingPath = pathMap.get(r.path);
    const isLive = r.agentClass === "ai_user_fetch" ? r.hits : 0;
    const isCrawler = r.agentClass === "ai_search_crawler" || r.agentClass === "ai_training_crawler" ? r.hits : 0;
    if (existingPath) {
      existingPath.hits += r.hits;
      existingPath.liveUserFetches += isLive;
      existingPath.crawlers += isCrawler;
      existingPath.agents.add(r.agentName);
    } else {
      pathMap.set(r.path, { path: r.path, hits: r.hits, liveUserFetches: isLive, crawlers: isCrawler, agents: new Set([r.agentName]) });
    }

    const existingDay = dayMap.get(r.day);
    if (existingDay) {
      existingDay.hits += r.hits;
      existingDay.liveUserFetches += isLive;
    } else {
      dayMap.set(r.day, { day: r.day, hits: r.hits, liveUserFetches: isLive });
    }
  }

  return {
    rangeDays: filters.days,
    totals: {
      totalHits,
      liveUserFetches,
      searchCrawlerHits,
      trainingCrawlerHits,
      browserAgentHits,
      jsAgentHits,
      uniqueAgents: new Set([...agentMap.values()].map((a) => a.agentName)).size,
      humanAiReferralSessions: referralRows.length,
      humanAiReferralConversions: referralRows.filter((s) => s.converted).length,
    },
    byClass: [...classMap.entries()].map(([agentClass, hits]) => ({ agentClass, hits })),
    agents: [...agentMap.values()]
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 40)
      .map((a) => ({
        agentName: a.agentName,
        agentOperator: a.agentOperator,
        agentClass: a.agentClass,
        detectionMethod: a.detectionMethod,
        confidence: a.confidence,
        hits: a.hits,
        jsHits: a.jsHits,
        uniquePaths: a.paths.size,
        lastSeenAt: new Date(a.lastSeenMs).toISOString(),
      })),
    topPaths: [...pathMap.values()]
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 20)
      .map((p) => ({
        path: p.path,
        hits: p.hits,
        liveUserFetches: p.liveUserFetches,
        crawlers: p.crawlers,
        uniqueAgents: p.agents.size,
      })),
    dailySeries: [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
    honestyNote:
      "AI agent hits are tracked separately from human pageviews and sessions. User-Agent matches are self-declared and can be spoofed; Signature-Agent indicates a Web Bot Auth header was present. AI-referred human sessions are visits where a person clicked a link from an AI assistant.",
  };
}

export async function getStructuredEventsAndReleases(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
) {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const [envRows, eventRows, deployRows] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyCustomEvents(scope, sinceDay),
    deps.storage.listDeployments(scope, 30),
  ]);

  const envMap = new Map(envRows.map((e) => [e.id, e]));
  const filteredEvents = eventRows.filter((r) => {
    if (filters.environmentId && r.environmentId !== filters.environmentId) return false;
    if (filters.device && filters.device !== "all" && r.deviceCategory !== filters.device) return false;
    if (filters.path && r.path !== sanitizeEventPath(filters.path)) return false;
    return true;
  });

  const grouped = new Map<
    string,
    {
      eventName: string;
      category: string;
      count: number;
      valueSum: number;
      paths: Set<string>;
      sampleProps: Record<string, string | number | boolean> | null;
      lastDay: string;
    }
  >();

  for (const r of filteredEvents) {
    const key = `${r.eventName}|${r.category}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.count += r.count;
      existing.valueSum += r.valueSum;
      existing.paths.add(r.path);
      if (r.day > existing.lastDay) existing.lastDay = r.day;
      if (!existing.sampleProps && r.propsSampleJson) {
        try {
          existing.sampleProps = JSON.parse(r.propsSampleJson);
        } catch {
          // ignore
        }
      }
    } else {
      let sampleProps: Record<string, string | number | boolean> | null = null;
      if (r.propsSampleJson) {
        try {
          sampleProps = JSON.parse(r.propsSampleJson);
        } catch {
          sampleProps = null;
        }
      }
      grouped.set(key, {
        eventName: r.eventName,
        category: r.category,
        count: r.count,
        valueSum: r.valueSum,
        paths: new Set([r.path]),
        sampleProps,
        lastDay: r.day,
      });
    }
  }

  return {
    rangeDays: filters.days,
    totalEventHits: [...grouped.values()].reduce((sum, e) => sum + e.count, 0),
    uniqueEventNames: grouped.size,
    customEvents: [...grouped.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 100)
      .map((e) => ({
        eventName: e.eventName,
        category: e.category,
        count: e.count,
        valueSum: e.valueSum,
        uniquePaths: e.paths.size,
        sampleProps: e.sampleProps,
        lastDay: e.lastDay,
      })),
    deployments: deployRows
      .filter((d) => !filters.environmentId || d.environmentId === filters.environmentId)
      .map((d) => {
        const env = envMap.get(d.environmentId);
        return {
          id: d.id,
          environmentId: d.environmentId,
          environmentName: env?.name ?? "Environment",
          environment: env?.environment ?? "production",
          appVersion: d.appVersion,
          sdkVersion: d.sdkVersion,
          gitSha: d.gitSha,
          source: d.source,
          deployedAt: d.deployedAt.toISOString(),
        };
      }),
  };
}
