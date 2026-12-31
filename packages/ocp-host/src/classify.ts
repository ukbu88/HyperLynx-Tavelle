import type { OcpIntentDeclaration, OcpSourceChannel, OcpUtm } from "@hyperlynx/ocp-contracts";

const AI_ASSISTANT_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "claude.ai",
  "copilot.microsoft.com",
  "gemini.google.com",
  "you.com",
  "phind.com",
] as const;

const SEARCH_HOSTS = [
  "bing.com",
  "duckduckgo.com",
  "search.yahoo.com",
  "ecosia.org",
  "search.brave.com",
  "baidu.com",
  "yandex.com",
] as const;

const SOCIAL_HOSTS = [
  "facebook.com",
  "m.facebook.com",
  "l.facebook.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "reddit.com",
  "linkedin.com",
  "t.co",
  "x.com",
  "twitter.com",
  "threads.net",
] as const;

const PAID_MEDIUMS = new Set([
  "cpc",
  "ppc",
  "paid",
  "paidsearch",
  "paidsocial",
  "display",
  "ad",
  "ads",
]);

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function matchesHost(host: string, list: readonly string[]): boolean {
  return list.some((s) => host === s || host.endsWith(`.${s}`));
}

export function sanitizeEventPath(raw: string): string {
  const withoutQuery = raw.split(/[?#]/)[0]?.trim() || "/";
  const withSlash = withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
  const collapsed = withSlash.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1).slice(0, 200);
  }
  return collapsed.slice(0, 200) || "/";
}

/** Strip emails, phone numbers, query strings, and token-like secrets from telemetry text. */
export function sanitizeErrorMessage(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw
    .replace(/https?:\/\/[^\s?#]+(\?[^\s#]*)?(#[^\s]*)?/gi, (match) => match.split(/[?#]/)[0] ?? match)
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[redacted-email]")
    .replace(/\+?\d[\d\s-]{6,}\d/g, "[redacted-number]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted-key]")
    .replace(/\b(ocp_pub_|ocp_hs_|tvl_conn_|tvl_an_|sk_|re_|AQ\.)[A-Za-z0-9._-]+/g, "[redacted-key]")
    .trim()
    .slice(0, 240);
}

function isLocalhostHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local")
  );
}

/**
 * Guards production OCP environments from accidental localhost / mismatched-origin traffic.
 * Fails cleanly (caller drops events with HTTP 202) so production storage stays unpolluted.
 */
export function isOriginAllowedForEnvironment(
  envRow: { environment: string; origin: string; strictOrigin?: boolean | number | null },
  originHost: string | null | undefined,
  opts: { allEventsAreAiAgents?: boolean; batchEnvironment?: string } = {},
): boolean {
  const strict = envRow.strictOrigin !== false && envRow.strictOrigin !== 0;
  if (envRow.environment !== "production" || !strict) return true;
  if (opts.allEventsAreAiAgents && !originHost) return true;
  if (!originHost) return opts.batchEnvironment !== "development";

  const normalizedOrigin = stripWww(originHost);
  if (isLocalhostHost(normalizedOrigin)) return false;

  try {
    const allowedHost = stripWww(new URL(envRow.origin).hostname);
    return normalizedOrigin === allowedHost;
  } catch {
    return false;
  }
}

/**
 * Classifies acquisition source cleanly.
 * Unknown/opaque non-empty referrers stay `"unknown"` rather than being misattributed as `"direct"`.
 */
export function classifyAcquisition(opts: {
  referrer?: string | null;
  originHost?: string | null;
  utm?: Partial<OcpUtm> | null;
}): { referrerHost: string; sourceChannel: OcpSourceChannel } {
  const utmMedium = opts.utm?.medium?.trim().toLowerCase() ?? "";
  const utmSource = opts.utm?.source?.trim().toLowerCase() ?? "";

  let referrerHost = "direct";
  let parsedHost = "";
  const rawRef = opts.referrer?.trim() ?? "";

  if (rawRef) {
    try {
      parsedHost = stripWww(new URL(rawRef).hostname);
      referrerHost = parsedHost || "unknown";
    } catch {
      return {
        referrerHost: "unknown",
        sourceChannel: PAID_MEDIUMS.has(utmMedium) ? "paid" : "unknown",
      };
    }
  }

  if (parsedHost && opts.originHost && parsedHost === stripWww(opts.originHost)) {
    referrerHost = "direct";
    parsedHost = "";
  }

  if (PAID_MEDIUMS.has(utmMedium)) {
    return {
      referrerHost: parsedHost || utmSource || "paid",
      sourceChannel: "paid",
    };
  }

  if (utmMedium === "ai" || matchesHost(utmSource, AI_ASSISTANT_HOSTS)) {
    return {
      referrerHost: parsedHost || utmSource || "ai",
      sourceChannel: "ai_assistant",
    };
  }

  if (!parsedHost) {
    if (utmSource) {
      if (matchesHost(utmSource, SOCIAL_HOSTS)) {
        return { referrerHost: utmSource, sourceChannel: "social" };
      }
      if (utmSource === "google" || matchesHost(utmSource, SEARCH_HOSTS)) {
        return { referrerHost: utmSource, sourceChannel: "organic" };
      }
      return { referrerHost: utmSource, sourceChannel: "referral" };
    }
    return { referrerHost: "direct", sourceChannel: "direct" };
  }

  if (matchesHost(parsedHost, AI_ASSISTANT_HOSTS)) {
    return { referrerHost: parsedHost, sourceChannel: "ai_assistant" };
  }
  if (
    parsedHost === "google.com" ||
    parsedHost.startsWith("google.") ||
    matchesHost(parsedHost, SEARCH_HOSTS)
  ) {
    return { referrerHost: parsedHost, sourceChannel: "organic" };
  }
  if (matchesHost(parsedHost, SOCIAL_HOSTS)) {
    return { referrerHost: parsedHost, sourceChannel: "social" };
  }
  return { referrerHost: parsedHost, sourceChannel: "referral" };
}

/** Extract valid site-declared intent definitions from stored manifest JSON. */
export function parseManifestIntents(
  manifestJson: string | null | undefined,
): OcpIntentDeclaration[] {
  if (!manifestJson) return [];
  try {
    const parsed = JSON.parse(manifestJson) as { intents?: unknown };
    if (!Array.isArray(parsed?.intents)) return [];
    return parsed.intents.filter(
      (i): i is OcpIntentDeclaration =>
        Boolean(
          i &&
            typeof i === "object" &&
            typeof (i as OcpIntentDeclaration).id === "string" &&
            typeof (i as OcpIntentDeclaration).category === "string",
        ),
    );
  } catch {
    return [];
  }
}
