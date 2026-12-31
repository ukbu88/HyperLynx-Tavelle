import type { OcpAttributionSnapshot, OcpUtm } from "./types.js";

function asOptionalString(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}

/**
 * Sanitise a referrer header/URL string forwarded from a website form to Tavelle.
 */
export function sanitizeOcpReferrer(raw: unknown): string | undefined {
  return asOptionalString(raw, 500);
}

/**
 * Canonical server-side sanitiser for `ocpAttribution` snapshots forwarded from
 * any HyperLynx website lead/booking form to Tavelle's inbound lead webhook.
 */
export function sanitizeOcpAttribution(raw: unknown): OcpAttributionSnapshot | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const sessionId = asOptionalString(obj.sessionId, 64);
  if (!sessionId || sessionId.length < 4) return undefined;

  const rawUtm =
    obj.utm && typeof obj.utm === "object" && !Array.isArray(obj.utm)
      ? (obj.utm as Record<string, unknown>)
      : null;
  let utm: OcpUtm | undefined;
  if (rawUtm) {
    const candidate: OcpUtm = {};
    const source = asOptionalString(rawUtm.source, 100);
    const medium = asOptionalString(rawUtm.medium, 100);
    const campaign = asOptionalString(rawUtm.campaign, 140);
    const content = asOptionalString(rawUtm.content, 140);
    const term = asOptionalString(rawUtm.term, 140);
    if (source) candidate.source = source;
    if (medium) candidate.medium = medium;
    if (campaign) candidate.campaign = campaign;
    if (content) candidate.content = content;
    if (term) candidate.term = term;
    if (Object.keys(candidate).length > 0) utm = candidate;
  }

  let experiments: Record<string, string> | undefined;
  if (obj.experiments && typeof obj.experiments === "object" && !Array.isArray(obj.experiments)) {
    const expOut: Record<string, string> = {};
    let count = 0;
    for (const [k, v] of Object.entries(obj.experiments as Record<string, unknown>)) {
      if (count >= 8) break;
      const ck = asOptionalString(k, 40);
      const cv = asOptionalString(v, 40);
      if (ck && cv) {
        expOut[ck] = cv;
        count += 1;
      }
    }
    if (count > 0) experiments = expOut;
  }

  const touchedContentSlugs = Array.isArray(obj.touchedContentSlugs)
    ? obj.touchedContentSlugs
        .filter((s): s is string => typeof s === "string")
        .map((s) => asOptionalString(s, 120))
        .filter((s): s is string => Boolean(s))
        .slice(0, 10)
    : [];

  const websiteKey = asOptionalString(obj.websiteKey, 120);
  const entryPath = asOptionalString(obj.entryPath, 200);
  const conversionPath = asOptionalString(obj.conversionPath, 200);
  const referrerHost = asOptionalString(obj.referrerHost, 120);
  const appVersion = asOptionalString(obj.appVersion, 40);
  const deploymentId = asOptionalString(obj.deploymentId, 120);

  return {
    ...(websiteKey ? { websiteKey } : {}),
    sessionId,
    ...(entryPath ? { entryPath } : {}),
    ...(conversionPath ? { conversionPath } : {}),
    ...(referrerHost ? { referrerHost } : {}),
    ...(utm ? { utm } : {}),
    ...(experiments ? { experiments } : {}),
    ...(appVersion ? { appVersion } : {}),
    ...(deploymentId ? { deploymentId } : {}),
    touchedContentSlugs,
  };
}
