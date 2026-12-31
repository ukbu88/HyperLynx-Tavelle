import type { OcpConsentMode, OcpDeviceCategory, OcpUtm, OcpViewportBucket } from "./types.js";

export const DEFAULT_EXCLUDE_PATHS = ["/api", "/track", "/portal", "/admin"] as const;
const CONSENT_STORAGE_KEY = "ocp_consent_pref";
const SESSION_STORAGE_KEY = "ocp_session_v1";
const SESSION_TTL_MS = 30 * 60 * 1000;

export function makeId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function"
      ? Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, "0")).join("")
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`.slice(0, 64);
}

export function sanitizePath(raw: string): string {
  const base = raw.split(/[?#]/)[0]?.trim() || "/";
  const withSlash = base.startsWith("/") ? base : `/${base}`;
  const collapsed = withSlash.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1).slice(0, 200);
  }
  return collapsed.slice(0, 200) || "/";
}

export function isExcludedPath(path: string, extraExcludes: readonly string[] = []): boolean {
  const clean = sanitizePath(path).toLowerCase();
  const list = [...DEFAULT_EXCLUDE_PATHS, ...extraExcludes.map((p) => sanitizePath(p).toLowerCase())];
  return list.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
}

export function parseWhitelistedUtm(search: string): OcpUtm | undefined {
  if (!search) return undefined;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const utm: OcpUtm = {};
  const map: Array<[keyof OcpUtm, string, number]> = [
    ["source", "utm_source", 100],
    ["medium", "utm_medium", 100],
    ["campaign", "utm_campaign", 140],
    ["content", "utm_content", 140],
    ["term", "utm_term", 140],
  ];
  let found = false;
  for (const [key, param, max] of map) {
    const val = params.get(param)?.trim();
    if (val) {
      utm[key] = val.slice(0, max);
      found = true;
    }
  }
  return found ? utm : undefined;
}

export function sanitizeReferrer(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.hostname}`.slice(0, 500);
  } catch {
    return "opaque";
  }
}

export function sanitizeErrorText(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw
    .replace(/https?:\/\/[^\s?#]+(\?[^\s#]*)?(#[^\s]*)?/gi, (m) => m.split(/[?#]/)[0] ?? m)
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[redacted-email]")
    .replace(/\+?\d[\d\s-]{6,}\d/g, "[redacted-number]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted-key]")
    .replace(/\b(ocp_pub_|ocp_hs_|tvl_conn_|tvl_an_|sk_|re_|AQ\.)[A-Za-z0-9._-]+/g, "[redacted-key]")
    .trim()
    .slice(0, 240);
}

export function detectDeviceAndViewport(): {
  deviceCategory: OcpDeviceCategory;
  viewportBucket: OcpViewportBucket;
  browserFamily: string;
} {
  if (typeof window === "undefined") {
    return { deviceCategory: "unknown", viewportBucket: "md", browserFamily: "unknown" };
  }
  const w = window.innerWidth || 1024;
  const viewportBucket: OcpViewportBucket =
    w < 480 ? "xs" : w < 768 ? "sm" : w < 1024 ? "md" : w < 1440 ? "lg" : "xl";
  const deviceCategory: OcpDeviceCategory =
    w < 768 ? "mobile" : w < 1024 ? "tablet" : "desktop";

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  let browserFamily = "Other";
  if (/Edg\//.test(ua)) browserFamily = "Edge";
  else if (/Chrome\//.test(ua) && !/Chromium\//.test(ua)) browserFamily = "Chrome";
  else if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) browserFamily = "Safari";
  else if (/Firefox\//.test(ua)) browserFamily = "Firefox";

  return { deviceCategory, viewportBucket, browserFamily };
}

export function isGpcEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  return (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

let inMemoryConsent: boolean | null = null;

/** Test helper to reset the in-memory consent fallback between cases. */
export function resetInMemoryConsentForTests(): void {
  inMemoryConsent = null;
}

export function readStoredConsent(): boolean | null {
  try {
    const val = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (val === "granted") {
      inMemoryConsent = true;
      return true;
    }
    if (val === "denied") {
      inMemoryConsent = false;
      return false;
    }
    return inMemoryConsent;
  } catch {
    return inMemoryConsent;
  }
}

export function writeStoredConsent(granted: boolean): void {
  inMemoryConsent = granted;
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, granted ? "granted" : "denied");
  } catch {
    // Retain in-memory consent preference when storage is blocked (HLX-PRIV-002).
  }
}

export function isTrackingAllowed(consentMode: OcpConsentMode, respectGpc: boolean): boolean {
  const stored = readStoredConsent();
  if (stored === false) return false;
  if (stored === true) return true;
  if (respectGpc && isGpcEnabled()) return false;
  return consentMode === "notice_opt_out";
}

export interface StoredSessionState {
  sessionId: string;
  entryPath: string;
  referrerHost?: string;
  utm?: OcpUtm;
  touchedContentSlugs: string[];
  lastSeenAt: number;
}

export function getOrCreateSession(
  initialPath: string,
  opts?: { referrerHost?: string; utm?: OcpUtm; nowMs?: number },
): StoredSessionState {
  const now = opts?.nowMs ?? Date.now();
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSessionState>;
      if (
        typeof parsed.sessionId === "string" &&
        /^[a-zA-Z0-9_-]{8,64}$/.test(parsed.sessionId) &&
        typeof parsed.lastSeenAt === "number" &&
        now - parsed.lastSeenAt < SESSION_TTL_MS
      ) {
        const next: StoredSessionState = {
          sessionId: parsed.sessionId,
          entryPath: typeof parsed.entryPath === "string" ? parsed.entryPath : sanitizePath(initialPath),
          referrerHost: parsed.referrerHost ?? opts?.referrerHost,
          utm: parsed.utm ?? opts?.utm,
          touchedContentSlugs: Array.isArray(parsed.touchedContentSlugs)
            ? parsed.touchedContentSlugs.filter((s): s is string => typeof s === "string").slice(0, 10)
            : [],
          lastSeenAt: now,
        };
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
        return next;
      }
    }
  } catch {
    // Fall through to in-memory session creation.
  }

  const created: StoredSessionState = {
    sessionId: makeId("sess"),
    entryPath: sanitizePath(initialPath),
    referrerHost: opts?.referrerHost,
    utm: opts?.utm,
    touchedContentSlugs: [],
    lastSeenAt: now,
  };
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(created));
  } catch {
    // Ignore storage unavailability.
  }
  return created;
}

export function saveSessionState(state: StoredSessionState): void {
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage unavailability.
  }
}
