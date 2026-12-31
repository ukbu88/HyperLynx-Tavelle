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
