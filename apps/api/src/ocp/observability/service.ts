import { and, eq, gte, isNull } from "drizzle-orm";
import {
  clients,
  contentItems,
  ocpDailyGeoMetrics,
  ocpDailyPageMetrics,
  ocpLeadAttributions,
  ocpSessions,
  publications,
  repairRecords,
  type TavelleDb,
} from "@tavelle/db";
import type { OcpBusinessContextInput } from "@hyperlynx/ocp-contracts";
import type { IntelligenceBundleOptions, ObservabilityFilters } from "@hyperlynx/ocp-host";
import { sanitizeEventPath } from "../ingest/classify.js";
import { createTavelleOcpHost } from "../adapter/d1-storage.js";

export type OcpScope = { orgId: string; businessId: string };
export type { ObservabilityFilters };

function startDayIso(days: number, now = new Date()): string {
  return new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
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

function extractPathnameFromUrl(url: string | null | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    return sanitizeEventPath(new URL(url).pathname);
  } catch {
    return sanitizeEventPath(url);
  }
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
  return createTavelleOcpHost(db).analytics.overview(scope, filters);
}

export async function getVisitorJourneys(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.journeys(scope, filters);
}

export async function getHeatmapReport(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters & { pageVersion?: string; viewportBucket?: string; month?: string },
) {
  return createTavelleOcpHost(db).analytics.heatmaps(scope, filters);
}

export async function getAttributionSummary(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
  opts: { canSeeFinance: boolean; includeIdentifiers?: boolean },
) {
  return createTavelleOcpHost(db).analytics.attribution(scope, filters, {
    canReadFinance: opts.canSeeFinance,
    includeIdentifiers: opts.includeIdentifiers,
  });
}

export async function getWebsiteHealth(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.health(scope, filters);
}

export async function getAiAgentsReport(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.aiAgents(scope, filters);
}

export async function getStructuredEventsAndReleases(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.eventsAndReleases(scope, filters);
}

export async function listBlueprints(
  db: TavelleDb,
  scope: OcpScope,
  opts?: { environmentId?: string; limit?: number },
) {
  return createTavelleOcpHost(db).blueprints.list(scope, opts);
}

export async function getBlueprintById(
  db: TavelleDb,
  scope: OcpScope,
  blueprintId: string,
) {
  return createTavelleOcpHost(db).blueprints.get(scope, blueprintId);
}

export async function getConfigurableFunnels(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.funnels(scope, filters);
}

export async function getInteractionsReport(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.interactions(scope, filters);
}

export async function getMediaReport(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.media(scope, filters);
}

export async function getPageAndSectionReport(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.pagesAndSections(scope, filters);
}

export async function getDeploymentComparisons(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  return createTavelleOcpHost(db).analytics.deployments(scope, filters);
}

export async function getExperimentComparisons(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
  opts: { canSeeFinance: boolean },
) {
  return createTavelleOcpHost(db).analytics.experiments(scope, filters, {
    canReadFinance: opts.canSeeFinance,
  });
}

export async function getCommercialFunnelReport(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
  opts: { canSeeFinance: boolean },
) {
  return createTavelleOcpHost(db).analytics.commercial(scope, filters, {
    canReadFinance: opts.canSeeFinance,
  });
}

export async function getBusinessContext(
  db: TavelleDb,
  scope: OcpScope,
  environmentId?: string | null,
) {
  return createTavelleOcpHost(db).context.get(scope, environmentId);
}

export async function upsertBusinessContext(
  db: TavelleDb,
  scope: OcpScope,
  input: OcpBusinessContextInput,
  opts?: { environmentId?: string | null; updatedBy?: string | null },
) {
  return createTavelleOcpHost(db).context.upsert(scope, input, opts);
}

export async function getIntelligenceContextBundle(
  db: TavelleDb,
  scope: OcpScope,
  opts: IntelligenceBundleOptions,
  policy: { canSeeFinance: boolean },
) {
  return createTavelleOcpHost(db).intelligence.bundle(scope, opts, {
    canReadFinance: policy.canSeeFinance,
  });
}

/**
 * Tavelle-specific content performance report joining Tavelle's `contentItems`,
 * `publications`, and `repairRecords` with OCP page metrics and attributions.
 */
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

const AU_STATE_RE = /\b(QLD|NSW|VIC|WA|SA|TAS|ACT|NT)\b/i;
const AU_POSTCODE_RE = /\b(0[289]\d{2}|[1-9]\d{3})\b/;

function parseSuburbFromAddress(raw: string | null | undefined): {
  suburb: string;
  state: string;
  postcode: string;
} | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const stateMatch = AU_STATE_RE.exec(cleaned);
  const postcodeMatch = AU_POSTCODE_RE.exec(cleaned);
  const state = stateMatch?.[1]?.toUpperCase() ?? "";
  const postcode = postcodeMatch?.[1] ?? "";

  // Common formats: "Carina, QLD 4152", "12 Main St, Carina QLD 4152", "Carina QLD", "Carina"
  let suburbPart = "";
  const commaParts = cleaned.split(",").map((p) => p.trim()).filter(Boolean);
  if (stateMatch) {
    const beforeState = cleaned.slice(0, stateMatch.index).replace(/[,\s]+$/g, "").trim();
    const segments = beforeState.split(",").map((p) => p.trim()).filter(Boolean);
    suburbPart = segments[segments.length - 1] ?? "";
  } else if (commaParts.length >= 2) {
    suburbPart = commaParts[commaParts.length - 1] ?? "";
  } else {
    suburbPart = cleaned;
  }

  suburbPart = suburbPart
    .replace(AU_POSTCODE_RE, "")
    .replace(/\bAustralia\b/gi, "")
    .replace(/[,\s]+$/g, "")
    .trim();

  // Filter out pure street numbers or noisy full street lines when no state marker was matched.
  if (!suburbPart || suburbPart.length < 2 || suburbPart.length > 48) return null;
  if (/^\d+$/.test(suburbPart)) return null;
  if (!state && /\d/.test(suburbPart)) return null;
  if (/\b(?:street|st|road|rd|avenue|ave|drive|dr|lane|ln|court|ct|unit|suite|po box)\b/i.test(suburbPart)) {
    return null;
  }

  return {
    suburb: suburbPart
      .toLowerCase()
      .replace(/\b([a-z])/g, (m) => m.toUpperCase()),
    state,
    postcode,
  };
}

export async function getLocationsReport(
  db: TavelleDb,
  scope: OcpScope,
  filters: ObservabilityFilters,
) {
  const sinceDay = startDayIso(filters.days);
  const sinceDate = startDateMs(filters.days);

  const geoConds = [
    eq(ocpDailyGeoMetrics.orgId, scope.orgId),
    eq(ocpDailyGeoMetrics.businessId, scope.businessId),
    gte(ocpDailyGeoMetrics.day, sinceDay),
  ];
  if (filters.environmentId) {
    geoConds.push(eq(ocpDailyGeoMetrics.environmentId, filters.environmentId));
  }

  const sessConds = [
    eq(ocpSessions.orgId, scope.orgId),
    eq(ocpSessions.businessId, scope.businessId),
    gte(ocpSessions.startedAt, sinceDate),
  ];
  if (filters.environmentId) {
    sessConds.push(eq(ocpSessions.environmentId, filters.environmentId));
  }

  const [geoRows, sessionRows, clientRows] = await Promise.all([
    db.select().from(ocpDailyGeoMetrics).where(and(...geoConds)).all(),
    db
      .select({
        id: ocpSessions.id,
        countryCode: ocpSessions.countryCode,
      })
      .from(ocpSessions)
      .where(and(...sessConds))
      .all(),
    db
      .select({
        businessAddress: clients.businessAddress,
        billingAddress: clients.billingAddress,
      })
      .from(clients)
      .where(
        and(
          eq(clients.orgId, scope.orgId),
          eq(clients.businessId, scope.businessId),
          isNull(clients.deletedAt),
        ),
      )
      .all(),
  ]);

  const stateMap = new Map<
    string,
    {
      countryCode: string;
      regionCode: string;
      regionName: string;
      sessions: number;
      pageviews: number;
      intentClicks: number;
      conversions: number;
    }
  >();
  const areaMap = new Map<
    string,
    {
      countryCode: string;
      regionCode: string;
      regionName: string;
      city: string;
      postalCode: string;
      sessions: number;
      pageviews: number;
      intentClicks: number;
      conversions: number;
    }
  >();

  let geoSessionTotal = 0;
  for (const row of geoRows) {
    const cc = row.countryCode || "UNKNOWN";
    const rc = row.regionCode || "";
    const rn = row.regionName || rc || cc;
    const city = row.city || "";
    const pc = row.postalCode || "";
    geoSessionTotal += row.sessions;

    const sk = `${cc}|${rc || rn}`;
    const sEntry = stateMap.get(sk) ?? {
      countryCode: cc,
      regionCode: rc,
      regionName: rn,
      sessions: 0,
      pageviews: 0,
      intentClicks: 0,
      conversions: 0,
    };
    sEntry.sessions += row.sessions;
    sEntry.pageviews += row.pageviews;
    sEntry.intentClicks += row.intentClicks;
    sEntry.conversions += row.conversions;
    stateMap.set(sk, sEntry);

    if (city || pc) {
      const ak = `${cc}|${rc}|${city.toLowerCase()}|${pc}`;
      const aEntry = areaMap.get(ak) ?? {
        countryCode: cc,
        regionCode: rc,
        regionName: rn,
        city: city || "Unknown area",
        postalCode: pc,
        sessions: 0,
        pageviews: 0,
        intentClicks: 0,
        conversions: 0,
      };
      aEntry.sessions += row.sessions;
      aEntry.pageviews += row.pageviews;
      aEntry.intentClicks += row.intentClicks;
      aEntry.conversions += row.conversions;
      areaMap.set(ak, aEntry);
    }
  }

  const totalSessions = sessionRows.length;
  const sessionsWithGeo = Math.max(
    geoSessionTotal,
    sessionRows.filter((s) => Boolean(s.countryCode)).length,
  );
  const denom = Math.max(1, geoSessionTotal);

  const byState = [...stateMap.values()]
    .map((s) => ({
      ...s,
      sharePct: geoSessionTotal > 0 ? Math.round((s.sessions / denom) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions || b.pageviews - a.pageviews)
    .slice(0, 25);

  const byArea = [...areaMap.values()]
    .map((a) => ({
      ...a,
      sharePct: geoSessionTotal > 0 ? Math.round((a.sessions / denom) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions || b.pageviews - a.pageviews)
    .slice(0, 40);

  // Aggregate confirmed customer suburbs (zero PII returned — counts only).
  const suburbMap = new Map<
    string,
    { suburb: string; state: string; postcode: string; count: number }
  >();
  for (const c of clientRows) {
    const parsed = parseSuburbFromAddress(c.businessAddress) ?? parseSuburbFromAddress(c.billingAddress);
    if (!parsed) continue;
    const key = `${parsed.suburb.toLowerCase()}|${parsed.state}|${parsed.postcode}`;
    const entry = suburbMap.get(key) ?? { ...parsed, count: 0 };
    entry.count += 1;
    suburbMap.set(key, entry);
  }

  const confirmedSuburbs = [...suburbMap.values()]
    .sort((a, b) => b.count - a.count || a.suburb.localeCompare(b.suburb))
    .slice(0, 30);

  return {
    rangeDays: filters.days,
    byState,
    byArea,
    confirmedSuburbs,
    totals: {
      sessionsWithGeo,
      totalSessions,
      geoCoveragePct:
        totalSessions > 0 ? Math.min(100, Math.round((sessionsWithGeo / totalSessions) * 100)) : 0,
      uniqueStates: byState.length,
      uniqueAreas: byArea.length,
      confirmedSuburbCount: confirmedSuburbs.reduce((sum, s) => sum + s.count, 0),
    },
    accuracyNote:
      "Visitor locations are estimated from Cloudflare edge network routing (no IP addresses stored). State and country are reliable; mobile carriers may route traffic through a capital-city hub rather than an exact suburb. Confirmed customer suburbs come directly from CRM addresses.",
  };
}
