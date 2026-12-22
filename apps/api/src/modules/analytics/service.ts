import { and, eq, gte } from "drizzle-orm";
import { websiteEvents, type TavelleDb } from "@tavelle/db";
import type {
  WebsiteAnalyticsSummary,
  WebsiteEventCollectInput,
  WebsiteSourceChannel,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";

type Scope = { orgId: string; businessId: string };

const SEARCH_HOSTS = [
  "bing.com",
  "duckduckgo.com",
  "search.yahoo.com",
  "ecosia.org",
  "search.brave.com",
];

const SOCIAL_HOSTS = [
  "facebook.com",
  "m.facebook.com",
  "l.facebook.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "reddit.com",
  "linkedin.com",
  "t.co",
  "x.com",
];

/** Strip query string and hash, normalise leading/trailing slashes. */
export function sanitizeEventPath(raw: string): string {
  const withoutQuery = raw.split(/[?#]/)[0]?.trim() || "/";
  const withSlash = withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
  const collapsed = withSlash.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1).slice(0, 200);
  }
  return collapsed.slice(0, 200) || "/";
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

/** Classify a referrer URL into host + broad channel without storing personal URLs or queries. */
export function classifyReferrer(
  rawReferrer: string | null | undefined,
  siteHost?: string | null,
): { referrerHost: string; sourceChannel: WebsiteSourceChannel } {
  if (!rawReferrer?.trim()) {
    return { referrerHost: "direct", sourceChannel: "direct" };
  }
  let host = "";
  try {
    host = stripWww(new URL(rawReferrer).hostname);
  } catch {
    return { referrerHost: "direct", sourceChannel: "direct" };
  }
  if (!host) return { referrerHost: "direct", sourceChannel: "direct" };

  if (siteHost) {
    const cleanSite = stripWww(siteHost);
    if (host === cleanSite) {
      return { referrerHost: "direct", sourceChannel: "direct" };
    }
  }

  if (host === "google.com" || host.startsWith("google.") || SEARCH_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
    return { referrerHost: host, sourceChannel: "organic" };
  }
  if (SOCIAL_HOSTS.some((s) => host === s || host.endsWith(`.${s}`))) {
    return { referrerHost: host, sourceChannel: "social" };
  }
  return { referrerHost: host, sourceChannel: "referral" };
}

export async function recordWebsiteEvent(
  db: TavelleDb,
  scope: Scope,
  input: WebsiteEventCollectInput,
  originHost?: string | null,
): Promise<void> {
  const path = sanitizeEventPath(input.path);
  const { referrerHost, sourceChannel } = classifyReferrer(input.referrer, originHost);

  await db.insert(websiteEvents).values({
    id: newId(),
    orgId: scope.orgId,
    businessId: scope.businessId,
    eventType: input.type,
    path,
    visitId: input.visitId ?? null,
    referrerHost,
    sourceChannel,
    label: input.label ?? null,
    createdAt: new Date(),
  });
}

export async function getWebsiteAnalyticsSummary(
  db: TavelleDb,
  scope: Scope,
  opts: { rangeDays: 7 | 30; analyticsEnabled: boolean; nowMs?: number },
): Promise<WebsiteAnalyticsSummary> {
  const nowMs = opts.nowMs ?? Date.now();
  const since = new Date(nowMs - opts.rangeDays * 24 * 60 * 60 * 1000);

  const rows = await db
    .select({
      eventType: websiteEvents.eventType,
      path: websiteEvents.path,
      visitId: websiteEvents.visitId,
      referrerHost: websiteEvents.referrerHost,
      sourceChannel: websiteEvents.sourceChannel,
    })
    .from(websiteEvents)
    .where(
      and(
        eq(websiteEvents.orgId, scope.orgId),
        eq(websiteEvents.businessId, scope.businessId),
        gte(websiteEvents.createdAt, since),
      ),
    )
    .all();

  let pageViews = 0;
  let enquiries = 0;
  let bookings = 0;
  let callClicks = 0;
  let whatsappClicks = 0;
  let bookingClicks = 0;

  const visitIds = new Set<string>();
  const pageCounts = new Map<string, number>();
  const sourceMap = new Map<
    string,
    { host: string; channel: WebsiteSourceChannel; views: number; visits: Set<string> }
  >();

  for (const row of rows) {
    switch (row.eventType) {
      case "pageview": {
        pageViews++;
        if (row.visitId) visitIds.add(row.visitId);
        pageCounts.set(row.path, (pageCounts.get(row.path) ?? 0) + 1);
        const channel = (
          ["direct", "organic", "social", "referral"].includes(row.sourceChannel)
            ? row.sourceChannel
            : "direct"
        ) as WebsiteSourceChannel;
        const key = `${row.referrerHost}:${channel}`;
        let entry = sourceMap.get(key);
        if (!entry) {
          entry = { host: row.referrerHost, channel, views: 0, visits: new Set<string>() };
          sourceMap.set(key, entry);
        }
        entry.views++;
        if (row.visitId) entry.visits.add(row.visitId);
        break;
      }
      case "call_click":
        callClicks++;
        break;
      case "whatsapp_click":
        whatsappClicks++;
        break;
      case "booking_click":
        bookingClicks++;
        break;
      case "enquiry_submitted":
        enquiries++;
        break;
      case "booking_submitted":
        bookings++;
        break;
    }
  }

  const estimatedVisits = visitIds.size > 0 ? visitIds.size : pageViews;
  const totalLeads = bookings + enquiries;
  const conversionRate =
    estimatedVisits > 0 ? Math.round((totalLeads / estimatedVisits) * 1000) / 10 : null;

  const topPages = [...pageCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([path, views]) => ({ path, views }));

  const sources = [...sourceMap.values()]
    .sort((a, b) => b.views - a.views)
    .slice(0, 8)
    .map((s) => ({
      host: s.host,
      channel: s.channel,
      views: s.views,
      visits: s.visits.size > 0 ? s.visits.size : s.views,
    }));

  return {
    rangeDays: opts.rangeDays,
    analyticsEnabled: opts.analyticsEnabled,
    totals: {
      pageViews,
      estimatedVisits,
      enquiries,
      bookings,
      callClicks,
      whatsappClicks,
      bookingClicks,
      conversionRate,
    },
    topPages,
    sources,
  };
}
