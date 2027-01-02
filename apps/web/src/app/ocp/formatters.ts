export const CHANNEL_LABELS: Record<string, string> = {
  organic: "Organic search",
  ai_assistant: "AI assistants",
  direct: "Direct",
  social: "Social",
  paid: "Paid",
  referral: "Referral",
  unknown: "Unknown",
};

export function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function fmtMins(mins: number | null | undefined): string {
  if (mins === null || mins === undefined || !Number.isFinite(mins)) return "—";
  if (mins < 60) return `${Math.round(mins)}m`;
  const hrs = Math.round((mins / 60) * 10) / 10;
  return `${hrs}h`;
}

export function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-AU", { month: "short", day: "numeric" });
  } catch {
    return "—";
  }
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-AU", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export function shortHash(hash: string | null | undefined, len = 8): string {
  if (!hash) return "—";
  return hash.length > len ? hash.slice(0, len) : hash;
}

export function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return `${val}%`;
}

export const UNATTRIBUTED_PATH_SENTINEL = "/_unattributed";

export function isUnattributedPath(path: string | null | undefined): boolean {
  return path === UNATTRIBUTED_PATH_SENTINEL;
}

export function fmtAttributionPath(path: string | null | undefined, emptyFallback = "—"): string {
  if (!path) return emptyFallback;
  if (path === UNATTRIBUTED_PATH_SENTINEL) return "Source unknown";
  return path;
}

export function fmtSigned(val: number, suffix = ""): string {
  const sign = val > 0 ? "+" : "";
  return `${sign}${val}${suffix}`;
}

export function buildBlueprintTitleMap(
  routes?: ReadonlyArray<{ path: string; title?: string | null }> | null,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!routes) return map;
  for (const r of routes) {
    const cleanTitle = r.title?.trim();
    if (!cleanTitle || cleanTitle.includes("${")) continue;
    map.set(r.path, cleanTitle);
  }
  return map;
}

const SHORT_PATH_LABELS: Record<string, string> = {
  "/": "Home",
  "/book": "Booking",
  "/book/done": "Booking confirmed",
  "/contact": "Contact",
  "/about": "About",
  "/work": "Our work",
  "/portfolio": "Portfolio",
  "/services": "Services",
  "/products": "Products",
  "/faq": "FAQ",
  "/method": "Method",
  "/privacy": "Privacy policy",
  "/terms": "Terms",
  "/repair": "Repairs",
  "/grapheneos": "GrapheneOS",
  "/motherboard-repair": "Motherboard repair",
  "/custom-pc": "Custom PCs",
  "/software": "Software help",
  "/business": "Business",
  "/recycle": "Recycling",
  "/refurbished": "Refurbished",
  "/knowledge": "Knowledge",
  "/policies/repair-terms": "Repair terms",
  "/policies/privacy": "Privacy policy",
  "/areas": "Service areas",
  "/areas/brisbane-cbd": "Brisbane CBD repairs",
};

function humaniseSegment(segment: string): string {
  const words = segment
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Resolves a raw path into a concise, human-readable page title.
 * Prefers Site Blueprint titles when available, falling back cleanly to path labels.
 */
export function resolvePageTitle(
  path: string | null | undefined,
  titleMap?: ReadonlyMap<string, string>,
): string {
  if (!path) return "—";
  if (path === UNATTRIBUTED_PATH_SENTINEL) return "Source unknown";

  const exactBlueprint = titleMap?.get(path);
  if (exactBlueprint && exactBlueprint.length <= 52) return exactBlueprint;

  const known = SHORT_PATH_LABELS[path];
  if (known) return known;

  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return "Home";
  if (segments[0] === "repair" && segments[1]) {
    return `${humaniseSegment(segments[1])} repairs`;
  }
  if (segments[0] === "grapheneos" && segments[1]) {
    return `GrapheneOS ${segments[1]}`;
  }
  if (segments[0] === "business" && segments[1]) {
    return `Business: ${humaniseSegment(segments[1])}`;
  }
  if (segments[0] === "areas" && segments[1]) {
    return `${humaniseSegment(segments[1])} repairs`;
  }
  const last = segments[segments.length - 1] ?? path;
  const label = humaniseSegment(last);
  return label.length > 48 ? `${label.slice(0, 45).trim()}…` : label;
}

export function resolveSectionLabel(sectionId: string | null | undefined): string {
  if (!sectionId) return "Page";
  return humaniseSegment(sectionId);
}

/**
 * Turns a raw CTA/form/media/nav target ID into a plain readable label.
 */
export function resolveTargetLabel(raw: string | null | undefined): string {
  if (!raw) return "—";
  const stripped = raw.replace(/^(cta|nav|btn|form|media|link):/i, "");
  const cleaned = stripped
    .replace(/[-_./:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "—";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Formats a funnel step matching rule into plain English for optional disclosure.
 */
export function formatMatcherRule(
  matchKind: string,
  matchValue: string,
  titleMap?: ReadonlyMap<string, string>,
): string {
  const kind = matchKind.toLowerCase();
  if (kind === "page_view" || kind === "pageview") {
    return `Visits ${resolvePageTitle(matchValue, titleMap)} (${matchValue})`;
  }
  if (kind === "cta_click" || kind === "click") {
    return `Clicks "${resolveTargetLabel(matchValue)}"`;
  }
  if (kind === "form_start") {
    return `Starts form "${resolveTargetLabel(matchValue)}"`;
  }
  if (
    kind === "host_lead" ||
    kind === "confirmed_lead" ||
    kind === "host_confirmed" ||
    kind === "conversion"
  ) {
    return "Confirmed in CRM";
  }
  return `${matchKind}: ${matchValue}`;
}
