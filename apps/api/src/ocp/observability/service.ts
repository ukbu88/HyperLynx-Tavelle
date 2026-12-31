import { and, desc, eq, gte } from "drizzle-orm";
import {
  clientNotes,
  contentItems,
  ocpDailyAiAgentMetrics,
  ocpDailyCustomEvents,
  ocpDailyIntentMetrics,
  ocpDailyPageMetrics,
  ocpDailySectionMetrics,
  ocpDeployments,
  ocpEnvironments,
  ocpEventsRaw,
  ocpHeatmapBuckets,
  ocpLeadAttributions,
  ocpSessions,
  opportunities,
  outreachMessages,
  publications,
  repairRecords,
  type TavelleDb,
} from "@tavelle/db";
import type { OcpSourceChannel } from "@hyperlynx/ocp-contracts";
import { sanitizeEventPath } from "../ingest/classify.js";

export type OcpScope = { orgId: string; businessId: string };

export type ObservabilityFilters = {
  days: 7 | 30 | 90;
  environmentId?: string;
  device?: string;
  channel?: string;
  campaign?: string;
  path?: string;
};

const ALL_CHANNELS: readonly OcpSourceChannel[] = [
  "organic",
  "ai_assistant",
  "direct",
  "social",
  "paid",
  "referral",
  "unknown",
];

function startDayIso(days: number, now = new Date()): string {
  const d = new Date(now.getTime() - (days - 1) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function startDateMs(days: number, now = new Date()): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

function buildDaySeriesKeys(days: number, now = new Date()): string[] {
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

function extractSlugFromPath(path: string): string | null {
  for (const prefix of ["/work/", "/knowledge/", "/blog/"]) {
    if (path.startsWith(prefix)) {
      const slug = path.slice(prefix.length).split("/")[0]?.trim();
      return slug || null;
    }
  }
  return null;
}

function extractPathnameFromUrl(url: string | null | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    return sanitizeEventPath(new URL(url).pathname);
  } catch {
    return sanitizeEventPath(url);
  }
}

function rateVital(metric: "LCP" | "INP" | "CLS", value: number | null): "good" | "needs-improvement" | "poor" | null {
  if (value === null) return null;
  if (metric === "LCP") return value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
  if (metric === "INP") return value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
  return value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
}

function filterSessionRow(
  row: typeof ocpSessions.$inferSelect,
  filters: ObservabilityFilters,
): boolean {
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

function filterDailyMetricRow(
  row: typeof ocpDailyPageMetrics.$inferSelect,
  filters: ObservabilityFilters,
): boolean {
  if (filters.environmentId && row.environmentId !== filters.environmentId) return false;
  if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) return false;
  if (filters.channel && filters.channel !== "all" && row.sourceChannel !== filters.channel) return false;
  if (filters.path && row.path !== sanitizeEventPath(filters.path)) return false;
  return true;
}

export async function getObservabilityOverview(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  const now = new Date();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, metricRows, sessionRows, attrRows, intentRows] = await Promise.all([
    db
      .select()
      .from(ocpEnvironments)
      .where(
        and(eq(ocpEnvironments.orgId, scope.orgId), eq(ocpEnvironments.businessId, scope.businessId)),
      )
      .all(),
    db
      .select()
      .from(ocpDailyPageMetrics)
      .where(
        and(
          eq(ocpDailyPageMetrics.orgId, scope.orgId),
          eq(ocpDailyPageMetrics.businessId, scope.businessId),
          gte(ocpDailyPageMetrics.day, sinceDay),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpSessions)
      .where(
        and(
          eq(ocpSessions.orgId, scope.orgId),
          eq(ocpSessions.businessId, scope.businessId),
          gte(ocpSessions.startedAt, sinceDate),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpLeadAttributions)
      .where(
        and(
          eq(ocpLeadAttributions.orgId, scope.orgId),
          eq(ocpLeadAttributions.businessId, scope.businessId),
          gte(ocpLeadAttributions.submittedAt, sinceDate),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpDailyIntentMetrics)
      .where(
        and(
          eq(ocpDailyIntentMetrics.orgId, scope.orgId),
          eq(ocpDailyIntentMetrics.businessId, scope.businessId),
          gte(ocpDailyIntentMetrics.day, sinceDay),
        ),
      )
      .all(),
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
    {
      path: string;
      pageviews: number;
      entries: number;
      exits: number;
      maxScrollSum: number;
      scrollSamples: number;
      intentClicks: number;
      confirmedLeads: number;
    }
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

    const ch = (ALL_CHANNELS.includes(row.sourceChannel as OcpSourceChannel)
      ? row.sourceChannel
      : "unknown") as OcpSourceChannel;
    const chEntry = channelMap.get(ch)!;
    chEntry.pageviews += row.pageviews;
    chEntry.conversions += row.enquiries + row.bookings;

    const dEntry = deviceMap.get(row.deviceCategory) ?? {
      device: row.deviceCategory,
      sessions: 0,
      pageviews: 0,
      maxScrollSum: 0,
    };
    dEntry.pageviews += row.pageviews;
    deviceMap.set(row.deviceCategory, dEntry);

    const pEntry = pageMap.get(row.path) ?? {
      path: row.path,
      pageviews: 0,
      entries: 0,
      exits: 0,
      maxScrollSum: 0,
      scrollSamples: 0,
      intentClicks: 0,
      confirmedLeads: 0,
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

  const campaignMap = new Map<
    string,
    { utmSource: string | null; utmMedium: string | null; utmCampaign: string; sessions: number; conversions: number }
  >();

  for (const s of sessions) {
    const ch = (ALL_CHANNELS.includes(s.sourceChannel as OcpSourceChannel)
      ? s.sourceChannel
      : "unknown") as OcpSourceChannel;
    channelMap.get(ch)!.sessions += 1;

    const dEntry = deviceMap.get(s.deviceCategory) ?? {
      device: s.deviceCategory,
      sessions: 0,
      pageviews: 0,
      maxScrollSum: 0,
    };
    dEntry.sessions += 1;
    dEntry.maxScrollSum += s.maxScrollPct;
    deviceMap.set(s.deviceCategory, dEntry);

    if (s.utmCampaign) {
      const key = `${s.utmSource ?? ""}|${s.utmMedium ?? ""}|${s.utmCampaign}`;
      const cEntry = campaignMap.get(key) ?? {
        utmSource: s.utmSource,
        utmMedium: s.utmMedium,
        utmCampaign: s.utmCampaign,
        sessions: 0,
        conversions: 0,
      };
      cEntry.sessions += 1;
      if (s.converted) cEntry.conversions += 1;
      campaignMap.set(key, cEntry);
    }
  }

  const totalSessions = sessions.length;
  const totalConfirmed = confirmedEnquiries + confirmedBookings;
  const conversionRatePct =
    totalSessions > 0 ? Math.round((totalConfirmed / totalSessions) * 1000) / 10 : null;

  const intentCategoryMap = new Map<string, number>();
  const intentDetailMap = new Map<string, { category: string; intent: string; count: number }>();
  for (const row of intentRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.path !== sanitizeEventPath(filters.path)) continue;
    intentCategoryMap.set(row.intentCategory, (intentCategoryMap.get(row.intentCategory) ?? 0) + row.count);
    const key = `${row.intentCategory}:${row.intentName}`;
    const entry = intentDetailMap.get(key) ?? {
      category: row.intentCategory,
      intent: row.intentName,
      count: 0,
    };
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
        avgMaxScrollPct: d.sessions > 0 ? Math.round(d.maxScrollSum / d.sessions) : 0,
      }))
      .sort((a, b) => b.pageviews - a.pageviews),
    topPages: [...pageMap.values()]
      .map((p) => ({
        path: p.path,
        pageviews: p.pageviews,
        entries: p.entries,
        exits: p.exits,
        avgScrollPct: p.scrollSamples > 0 ? Math.round(p.maxScrollSum / p.scrollSamples) : null,
        intentClicks: p.intentClicks,
        confirmedLeads: p.confirmedLeads,
      }))
      .sort((a, b) => b.pageviews - a.pageviews)
      .slice(0, 20),
    dailySeries: [...dailyMap.values()],
  };
}

export async function getVisitorJourneys(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  const sinceDate = startDateMs(filters.days);
  const rows = await db
    .select()
    .from(ocpSessions)
    .where(
      and(
        eq(ocpSessions.orgId, scope.orgId),
        eq(ocpSessions.businessId, scope.businessId),
        gte(ocpSessions.startedAt, sinceDate),
      ),
    )
    .all();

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

    if (
      paths.some(
        (p) =>
          p.startsWith("/repair/") ||
          p.startsWith("/work/") ||
          p.startsWith("/knowledge/") ||
          p.startsWith("/blog/"),
      )
    ) {
      viewedServiceOrContent += 1;
    }
    if (paths.some((p) => p === "/book" || p.startsWith("/book/") || p === "/contact" || p.startsWith("/contact/"))) {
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
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters & { pageVersion?: string; viewportBucket?: string; month?: string },
) {
  const sinceDay = startDayIso(filters.days);
  const [bucketRows, sectionRows, pageRows] = await Promise.all([
    db
      .select()
      .from(ocpHeatmapBuckets)
      .where(
        and(
          eq(ocpHeatmapBuckets.orgId, scope.orgId),
          eq(ocpHeatmapBuckets.businessId, scope.businessId),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpDailySectionMetrics)
      .where(
        and(
          eq(ocpDailySectionMetrics.orgId, scope.orgId),
          eq(ocpDailySectionMetrics.businessId, scope.businessId),
          gte(ocpDailySectionMetrics.day, sinceDay),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpDailyPageMetrics)
      .where(
        and(
          eq(ocpDailyPageMetrics.orgId, scope.orgId),
          eq(ocpDailyPageMetrics.businessId, scope.businessId),
          gte(ocpDailyPageMetrics.day, sinceDay),
        ),
      )
      .all(),
  ]);

  const scopedBuckets = bucketRows.filter((b) =>
    !filters.environmentId || b.environmentId === filters.environmentId,
  );
  const availablePaths = [
    ...new Set([
      ...scopedBuckets.map((b) => b.path),
      ...sectionRows
        .filter((s) => !filters.environmentId || s.environmentId === filters.environmentId)
        .map((s) => s.path),
      ...pageRows
        .filter((p) => !filters.environmentId || p.environmentId === filters.environmentId)
        .map((p) => p.path),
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

  const gridMap = new Map<
    string,
    { gridX: number; gridY: number; clicks: number; frustrationClicks: number; nonInteractiveClicks: number }
  >();
  const targetMap = new Map<
    string,
    { semanticTarget: string; sectionId: string; clicks: number; frustrationClicks: number; nonInteractiveClicks: number }
  >();

  for (const b of filteredBuckets) {
    const gk = `${b.gridX}:${b.gridY}`;
    const g = gridMap.get(gk) ?? {
      gridX: b.gridX,
      gridY: b.gridY,
      clicks: 0,
      frustrationClicks: 0,
      nonInteractiveClicks: 0,
    };
    g.clicks += b.clicks;
    g.frustrationClicks += b.frustrationClicks;
    g.nonInteractiveClicks += b.nonInteractiveClicks;
    gridMap.set(gk, g);

    const tName = b.semanticTarget || "(unlabelled)";
    const tk = `${b.sectionId}:${tName}`;
    const t = targetMap.get(tk) ?? {
      semanticTarget: tName,
      sectionId: b.sectionId || "—",
      clicks: 0,
      frustrationClicks: 0,
      nonInteractiveClicks: 0,
    };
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
  for (const p of pageRows) {
    if (p.path !== selectedPath) continue;
    if (!filterDailyMetricRow(p, { ...filters, path: undefined })) continue;
    depth25 += p.scroll25;
    depth50 += p.scroll50;
    depth75 += p.scroll75;
    depth100 += p.scroll100;
    maxScrollSum += p.maxScrollSum;
    exits += p.exits;
  }

  const sectionMap = new Map<
    string,
    { sectionId: string; impressions: number; activeViewMsSum: number; exitsAfter: number; ctaClicks: number }
  >();
  for (const s of sectionRows) {
    if (s.path !== selectedPath) continue;
    if (filters.environmentId && s.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && s.deviceCategory !== filters.device) continue;
    const entry = sectionMap.get(s.sectionId) ?? {
      sectionId: s.sectionId,
      impressions: 0,
      activeViewMsSum: 0,
      exitsAfter: 0,
      ctaClicks: 0,
    };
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
      avgMaxScrollPct: exits > 0 ? Math.round(maxScrollSum / exits) : null,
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

export async function getContentPerformance(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  const now = new Date();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [items, pubRows, repairRows, metricRows, attrRows] = await Promise.all([
    db
      .select()
      .from(contentItems)
      .where(
        and(eq(contentItems.orgId, scope.orgId), eq(contentItems.businessId, scope.businessId)),
      )
      .all(),
    db
      .select()
      .from(publications)
      .where(
        and(
          eq(publications.orgId, scope.orgId),
          eq(publications.businessId, scope.businessId),
          eq(publications.status, "published"),
        ),
      )
      .all(),
    db
      .select({
        id: repairRecords.id,
        deviceCategory: repairRecords.deviceCategory,
        manufacturer: repairRecords.manufacturer,
        model: repairRecords.model,
      })
      .from(repairRecords)
      .where(
        and(eq(repairRecords.orgId, scope.orgId), eq(repairRecords.businessId, scope.businessId)),
      )
      .all(),
    db
      .select()
      .from(ocpDailyPageMetrics)
      .where(
        and(
          eq(ocpDailyPageMetrics.orgId, scope.orgId),
          eq(ocpDailyPageMetrics.businessId, scope.businessId),
          gte(ocpDailyPageMetrics.day, sinceDay),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpLeadAttributions)
      .where(
        and(
          eq(ocpLeadAttributions.orgId, scope.orgId),
          eq(ocpLeadAttributions.businessId, scope.businessId),
          gte(ocpLeadAttributions.submittedAt, sinceDate),
        ),
      )
      .all(),
  ]);

  const metrics = metricRows.filter((r) => filterDailyMetricRow(r, { ...filters, path: undefined }));
  const repairById = new Map(repairRows.map((r) => [r.id, r]));
  const latestPubByItem = new Map<string, typeof publications.$inferSelect>();
  for (const pub of pubRows) {
    const prev = latestPubByItem.get(pub.contentItemId);
    const pubAt = pub.publishedAt?.getTime() ?? 0;
    const prevAt = prev?.publishedAt?.getTime() ?? 0;
    if (!prev || pubAt >= prevAt) latestPubByItem.set(pub.contentItemId, pub);
  }

  const slugLeads = new Map<string, number>();
  for (const attr of attrRows) {
    if (filters.environmentId && attr.environmentId !== filters.environmentId) continue;
    for (const slug of parseJsonArray(attr.touchedContentSlugsJson)) {
      slugLeads.set(slug, (slugLeads.get(slug) ?? 0) + 1);
    }
  }

  const pathStats = new Map<
    string,
    { pageviews: number; organicPageviews: number; maxScrollSum: number; exits: number }
  >();
  const daySeriesMap = new Map<
    string,
    {
      day: string;
      totalPageviews: number;
      organicPageviews: number;
      confirmedLeads: number;
      publishedItems: Array<{ id: string; title: string; slug: string; contentType: string }>;
    }
  >();
  for (const day of buildDaySeriesKeys(filters.days, now)) {
    daySeriesMap.set(day, {
      day,
      totalPageviews: 0,
      organicPageviews: 0,
      confirmedLeads: 0,
      publishedItems: [],
    });
  }

  for (const m of metrics) {
    const ps = pathStats.get(m.path) ?? { pageviews: 0, organicPageviews: 0, maxScrollSum: 0, exits: 0 };
    ps.pageviews += m.pageviews;
    if (m.sourceChannel === "organic") ps.organicPageviews += m.pageviews;
    ps.maxScrollSum += m.maxScrollSum;
    ps.exits += m.exits;
    pathStats.set(m.path, ps);

    const ds = daySeriesMap.get(m.day);
    if (ds) {
      ds.totalPageviews += m.pageviews;
      if (m.sourceChannel === "organic") ds.organicPageviews += m.pageviews;
      ds.confirmedLeads += m.enquiries + m.bookings;
    }
  }

  const performanceItems = items.map((item) => {
    const pub = latestPubByItem.get(item.id);
    const repair = repairById.get(item.repairRecordId);
    const livePath = extractPathnameFromUrl(pub?.liveUrl);
    const candidatePaths = new Set<string>([
      `/work/${item.slug}`,
      `/knowledge/${item.slug}`,
      `/blog/${item.slug}`,
      ...(livePath ? [livePath] : []),
    ]);

    let pageviews = 0;
    let organicPageviews = 0;
    let maxScrollSum = 0;
    let exits = 0;
    for (const p of candidatePaths) {
      const s = pathStats.get(p);
      if (s) {
        pageviews += s.pageviews;
        organicPageviews += s.organicPageviews;
        maxScrollSum += s.maxScrollSum;
        exits += s.exits;
      }
    }

    const publishedAt = pub?.publishedAt?.toISOString() ?? null;
    if (publishedAt) {
      const pubDay = publishedAt.slice(0, 10);
      const ds = daySeriesMap.get(pubDay);
      if (ds) {
        ds.publishedItems.push({
          id: item.id,
          title: item.title,
          slug: item.slug,
          contentType: item.contentType,
        });
      }
    }

    const attributedLeads = slugLeads.get(item.slug) ?? 0;
    return {
      id: item.id,
      title: item.title,
      slug: item.slug,
      contentType: item.contentType,
      status: item.status,
      publishedAt,
      deviceCategory: repair?.deviceCategory ?? item.deviceCategory,
      manufacturer: repair?.manufacturer ?? "Unknown",
      pageviews,
      organicPageviews,
      avgScrollPct: exits > 0 ? Math.round(maxScrollSum / exits) : null,
      attributedLeads,
      conversionRatePct: pageviews > 0 ? Math.round((attributedLeads / pageviews) * 1000) / 10 : null,
    };
  });

  performanceItems.sort((a, b) => b.attributedLeads - a.attributedLeads || b.pageviews - a.pageviews);

  const categoryMap = new Map<
    string,
    { deviceCategory: string; manufacturer: string; items: number; pageviews: number; attributedLeads: number }
  >();
  for (const item of performanceItems) {
    const key = `${item.deviceCategory}:${item.manufacturer}`;
    const c = categoryMap.get(key) ?? {
      deviceCategory: item.deviceCategory,
      manufacturer: item.manufacturer,
      items: 0,
      pageviews: 0,
      attributedLeads: 0,
    };
    c.items += 1;
    c.pageviews += item.pageviews;
    c.attributedLeads += item.attributedLeads;
    categoryMap.set(key, c);
  }

  return {
    rangeDays: filters.days,
    searchConsoleReady: false,
    note: "Measured from first-party website telemetry and CRM attribution. AI search impressions and external search rankings are not fabricated; Search Console integration slot ready.",
    items: performanceItems.slice(0, 50),
    byCategory: [...categoryMap.values()]
      .sort((a, b) => b.pageviews - a.pageviews || b.attributedLeads - a.attributedLeads)
      .slice(0, 20),
    timeline: [...daySeriesMap.values()],
  };
}

export async function getAttributionSummary(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
  opts: { canSeeFinance: boolean; includeIdentifiers?: boolean },
) {
  const sinceDate = startDateMs(filters.days);
  const [attrRows, oppRows, noteRows, msgRows] = await Promise.all([
    db
      .select()
      .from(ocpLeadAttributions)
      .where(
        and(
          eq(ocpLeadAttributions.orgId, scope.orgId),
          eq(ocpLeadAttributions.businessId, scope.businessId),
          gte(ocpLeadAttributions.submittedAt, sinceDate),
        ),
      )
      .orderBy(desc(ocpLeadAttributions.submittedAt))
      .all(),
    db
      .select({
        id: opportunities.id,
        status: opportunities.status,
        valueCents: opportunities.valueCents,
      })
      .from(opportunities)
      .where(and(eq(opportunities.orgId, scope.orgId), eq(opportunities.businessId, scope.businessId)))
      .all(),
    db
      .select({ clientId: clientNotes.clientId, createdAt: clientNotes.createdAt })
      .from(clientNotes)
      .where(and(eq(clientNotes.orgId, scope.orgId), eq(clientNotes.businessId, scope.businessId)))
      .all(),
    db
      .select({ clientId: outreachMessages.clientId, createdAt: outreachMessages.createdAt })
      .from(outreachMessages)
      .where(
        and(eq(outreachMessages.orgId, scope.orgId), eq(outreachMessages.businessId, scope.businessId)),
      )
      .all(),
  ]);

  const oppById = new Map(oppRows.map((o) => [o.id, o]));
  const responsesByClient = new Map<string, number[]>();
  for (const r of [...noteRows, ...msgRows]) {
    if (!r.clientId) continue;
    const list = responsesByClient.get(r.clientId) ?? [];
    list.push(r.createdAt.getTime());
    responsesByClient.set(r.clientId, list);
  }

  const attrs = attrRows.filter((a) => {
    if (filters.environmentId && a.environmentId !== filters.environmentId) return false;
    if (filters.channel && filters.channel !== "all" && a.sourceChannel !== filters.channel) return false;
    if (filters.campaign && a.utmCampaign !== filters.campaign) return false;
    if (filters.path) {
      const clean = sanitizeEventPath(filters.path);
      const slug = extractSlugFromPath(clean);
      const slugs = parseJsonArray(a.touchedContentSlugsJson);
      if (a.entryPath !== clean && a.conversionPath !== clean && (!slug || !slugs.includes(slug))) return false;
    }
    return true;
  });

  let linkedRepairs = 0;
  let openDeals = 0;
  let wonDeals = 0;
  let lostDeals = 0;
  let attributedRevenueCents = 0;
  const responseMinutesList: number[] = [];

  const byChannelMap = new Map<string, { channel: string; leads: number; wonDeals: number; revenueCents: number }>();
  const byEntryPathMap = new Map<string, { path: string; leads: number; wonDeals: number }>();
  const bySlugMap = new Map<string, { slug: string; leads: number; wonDeals: number }>();
  const byExperimentMap = new Map<
    string,
    { experiment: string; variant: string; leads: number; wonDeals: number; revenueCents: number }
  >();

  const recentAttributions = attrs.slice(0, 25).map((a) => {
    const opp = a.opportunityId ? oppById.get(a.opportunityId) : undefined;
    const submittedMs = a.submittedAt.getTime();
    const firstResp = a.clientId
      ? (responsesByClient.get(a.clientId) ?? []).filter((ms) => ms >= submittedMs).sort((x, y) => x - y)[0]
      : undefined;
    const responseMinutes =
      firstResp !== undefined ? Math.max(0, Math.round((firstResp - submittedMs) / 60_000)) : null;

    return {
      id: a.id,
      ...(opts.includeIdentifiers !== false
        ? { clientId: a.clientId, externalReference: a.externalReference }
        : {}),
      sourceChannel: a.sourceChannel,
      entryPath: a.entryPath,
      conversionPath: a.conversionPath,
      utmCampaign: a.utmCampaign,
      experiments: parseJsonRecord(a.experimentsJson),
      appVersion: a.appVersion ?? null,
      deploymentId: a.deploymentId ?? null,
      touchedContentSlugs: parseJsonArray(a.touchedContentSlugsJson),
      opportunityStatus: opp?.status ?? null,
      submittedAt: a.submittedAt.toISOString(),
      responseMinutes,
      valueCents: opts.canSeeFinance ? (opp?.valueCents ?? 0) : null,
    };
  });

  for (const a of attrs) {
    if (a.repairRecordId) linkedRepairs += 1;
    const opp = a.opportunityId ? oppById.get(a.opportunityId) : undefined;
    const isWon = opp?.status === "won";
    const rev = isWon ? (opp?.valueCents ?? 0) : 0;

    if (opp?.status === "open") openDeals += 1;
    else if (opp?.status === "won") {
      wonDeals += 1;
      attributedRevenueCents += rev;
    } else if (opp?.status === "lost") {
      lostDeals += 1;
    }

    if (a.clientId) {
      const submittedMs = a.submittedAt.getTime();
      const firstResp = (responsesByClient.get(a.clientId) ?? [])
        .filter((ms) => ms >= submittedMs)
        .sort((x, y) => x - y)[0];
      if (firstResp !== undefined) {
        responseMinutesList.push(Math.max(0, Math.round((firstResp - submittedMs) / 60_000)));
      }
    }

    const ch = byChannelMap.get(a.sourceChannel) ?? {
      channel: a.sourceChannel,
      leads: 0,
      wonDeals: 0,
      revenueCents: 0,
    };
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
        const ex = byExperimentMap.get(key) ?? {
          experiment,
          variant,
          leads: 0,
          wonDeals: 0,
          revenueCents: 0,
        };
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
    revenueVisible: opts.canSeeFinance,
    totals: {
      attributedLeads: attrs.length,
      linkedRepairs,
      openDeals,
      wonDeals,
      lostDeals,
      medianResponseMinutes,
      attributedRevenueCents: opts.canSeeFinance ? attributedRevenueCents : null,
    },
    byChannel: [...byChannelMap.values()]
      .map((c) => ({
        channel: c.channel,
        leads: c.leads,
        wonDeals: c.wonDeals,
        attributedRevenueCents: opts.canSeeFinance ? c.revenueCents : null,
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
        attributedRevenueCents: opts.canSeeFinance ? ex.revenueCents : null,
      }))
      .sort((a, b) => b.leads - a.leads)
      .slice(0, 20),
    recentAttributions,
  };
}

export async function getWebsiteHealth(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  const sinceDay = startDayIso(filters.days);
  const sinceDate = startDateMs(filters.days);

  const [envRows, metricRows, errRows] = await Promise.all([
    db
      .select()
      .from(ocpEnvironments)
      .where(
        and(eq(ocpEnvironments.orgId, scope.orgId), eq(ocpEnvironments.businessId, scope.businessId)),
      )
      .all(),
    db
      .select()
      .from(ocpDailyPageMetrics)
      .where(
        and(
          eq(ocpDailyPageMetrics.orgId, scope.orgId),
          eq(ocpDailyPageMetrics.businessId, scope.businessId),
          gte(ocpDailyPageMetrics.day, sinceDay),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpEventsRaw)
      .where(
        and(
          eq(ocpEventsRaw.orgId, scope.orgId),
          eq(ocpEventsRaw.businessId, scope.businessId),
          eq(ocpEventsRaw.eventType, "client_error"),
          gte(ocpEventsRaw.receivedAt, sinceDate),
        ),
      )
      .orderBy(desc(ocpEventsRaw.receivedAt))
      .all(),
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
    errorTotals: {
      jsErrors,
      failedRequests,
    },
    recentErrors: [...groupedErrors.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 20),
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
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  const sinceDay = startDayIso(filters.days);
  const sinceDate = startDateMs(filters.days);

  const [agentRows, aiReferralSessions] = await Promise.all([
    db
      .select()
      .from(ocpDailyAiAgentMetrics)
      .where(
        and(
          eq(ocpDailyAiAgentMetrics.orgId, scope.orgId),
          eq(ocpDailyAiAgentMetrics.businessId, scope.businessId),
          gte(ocpDailyAiAgentMetrics.day, sinceDay),
        ),
      )
      .limit(5000)
      .all(),
    db
      .select({
        environmentId: ocpSessions.environmentId,
        converted: ocpSessions.converted,
        entryPath: ocpSessions.entryPath,
      })
      .from(ocpSessions)
      .where(
        and(
          eq(ocpSessions.orgId, scope.orgId),
          eq(ocpSessions.businessId, scope.businessId),
          eq(ocpSessions.sourceChannel, "ai_assistant"),
          gte(ocpSessions.startedAt, sinceDate),
        ),
      )
      .limit(2000)
      .all(),
  ]);

  const pathFilter = filters.path ? sanitizeEventPath(filters.path) : undefined;
  const rows = agentRows.filter((r) => {
    if (filters.environmentId && r.environmentId !== filters.environmentId) return false;
    if (pathFilter && r.path !== pathFilter && !r.path.startsWith(`${pathFilter}/`)) return false;
    return true;
  });

  const referralRows = aiReferralSessions.filter((s) => {
    if (filters.environmentId && s.environmentId !== filters.environmentId) return false;
    if (pathFilter && s.entryPath !== pathFilter && !s.entryPath.startsWith(`${pathFilter}/`)) {
      return false;
    }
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
    {
      agentName: string;
      agentOperator: string;
      agentClass: string;
      detectionMethod: string;
      confidence: string;
      hits: number;
      jsHits: number;
      paths: Set<string>;
      lastSeenMs: number;
    }
  >();

  const pathMap = new Map<
    string,
    {
      path: string;
      hits: number;
      liveUserFetches: number;
      crawlers: number;
      agents: Set<string>;
    }
  >();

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
    const isCrawler =
      r.agentClass === "ai_search_crawler" || r.agentClass === "ai_training_crawler" ? r.hits : 0;
    if (existingPath) {
      existingPath.hits += r.hits;
      existingPath.liveUserFetches += isLive;
      existingPath.crawlers += isCrawler;
      existingPath.agents.add(r.agentName);
    } else {
      pathMap.set(r.path, {
        path: r.path,
        hits: r.hits,
        liveUserFetches: isLive,
        crawlers: isCrawler,
        agents: new Set([r.agentName]),
      });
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
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  const sinceDay = startDayIso(filters.days);
  const [envRows, eventRows, deployRows] = await Promise.all([
    db
      .select()
      .from(ocpEnvironments)
      .where(and(eq(ocpEnvironments.orgId, scope.orgId), eq(ocpEnvironments.businessId, scope.businessId)))
      .all(),
    db
      .select()
      .from(ocpDailyCustomEvents)
      .where(
        and(
          eq(ocpDailyCustomEvents.orgId, scope.orgId),
          eq(ocpDailyCustomEvents.businessId, scope.businessId),
          gte(ocpDailyCustomEvents.day, sinceDay),
        ),
      )
      .all(),
    db
      .select()
      .from(ocpDeployments)
      .where(and(eq(ocpDeployments.orgId, scope.orgId), eq(ocpDeployments.businessId, scope.businessId)))
      .orderBy(desc(ocpDeployments.deployedAt))
      .limit(30)
      .all(),
  ]);

  const envMap = new Map(envRows.map((e) => [e.id, e]));
  const filteredEvents = eventRows.filter((r) => {
    if (filters.environmentId && r.environmentId !== filters.environmentId) return false;
    if (filters.device && filters.device !== "all" && r.deviceCategory !== filters.device) return false;
    if (filters.path && r.path !== sanitizeEventPath(filters.path)) return false;
    return true;
  });

  const eventMap = new Map<
    string,
    {
      eventName: string;
      category: string;
      count: number;
      valueSum: number;
      paths: Map<string, number>;
      sampleProps: Record<string, unknown> | null;
    }
  >();

  for (const r of filteredEvents) {
    let agg = eventMap.get(r.eventName);
    if (!agg) {
      let sample: Record<string, unknown> | null = null;
      if (r.propsSampleJson) {
        try {
          const parsed = JSON.parse(r.propsSampleJson);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            sample = parsed as Record<string, unknown>;
          }
        } catch {
          sample = null;
        }
      }
      agg = {
        eventName: r.eventName,
        category: r.category,
        count: 0,
        valueSum: 0,
        paths: new Map(),
        sampleProps: sample,
      };
      eventMap.set(r.eventName, agg);
    }
    agg.count += r.count;
    agg.valueSum += r.valueSum;
    agg.paths.set(r.path, (agg.paths.get(r.path) ?? 0) + r.count);
  }

  const filteredDeploys = deployRows.filter((d) =>
    filters.environmentId ? d.environmentId === filters.environmentId : true,
  );

  return {
    rangeDays: filters.days,
    customEvents: [...eventMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 60)
      .map((e) => ({
        eventName: e.eventName,
        category: e.category,
        count: e.count,
        valueSum: e.valueSum,
        topPaths: [...e.paths.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([path, count]) => ({ path, count })),
        sampleProps: e.sampleProps,
      })),
    deployments: filteredDeploys.map((d) => ({
      id: d.id,
      environmentId: d.environmentId,
      environmentName: envMap.get(d.environmentId)?.name ?? d.environmentId,
      appVersion: d.appVersion,
      sdkVersion: d.sdkVersion,
      gitSha: d.gitSha ?? null,
      source: d.source,
      deployedAt: d.deployedAt.toISOString(),
    })),
    governance: envRows.map((e) => ({
      id: e.id,
      name: e.name,
      environment: e.environment,
      origin: e.origin,
      strictOrigin: e.strictOrigin !== false,
      retentionDays: e.retentionDays,
      handshakeConfigured: Boolean(e.handshakeSecretCiphertext),
      lastHandshakeAt: e.lastHandshakeAt ? e.lastHandshakeAt.toISOString() : null,
      lastEventAt: e.lastEventAt ? e.lastEventAt.toISOString() : null,
      healthStatus: e.healthStatus,
    })),
  };
}
