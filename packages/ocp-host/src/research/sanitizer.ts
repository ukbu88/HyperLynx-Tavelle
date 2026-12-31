/**
 * Pure JavaScript query sanitization, indirect prompt-injection quarantine
 * (OWASP LLM01), and deterministic source quality scoring for external research.
 * Zero `node:*` imports — safe for Workers and Node runtimes.
 */

export const MAX_EXTERNAL_QUERY_LENGTH = 320;
export const MAX_QUARANTINED_SNIPPET_LENGTH = 800;

export interface QuarantineResult {
  cleanText: string;
  injectionFlags: string[];
  riskPenalty: number;
}

export interface SourceQualityInput {
  url: string;
  content: string;
  score?: number;
  injectionFlags: string[];
}

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g;
const ZERO_WIDTH_CHARS_RE = /[\u200B-\u200D\uFEFF]+/g;
const ALL_CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/g;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_QUERY_FRAGMENT_RE = /(https?:\/\/[^\s?#]+)[?#][^\s]*/gi;
const BEARER_TOKEN_RE = /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const SECRET_PREFIX_CI_RE =
  /\b(?:tvl_|ocp_|apikey_|tvly-|sk-|ghp_)[A-Za-z0-9._~+/=-]*/gi;
const SECRET_PREFIX_CS_RE =
  /\b(?:AQ\.[A-Za-z0-9._~+/=-]+|AIza[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const PAYMENT_CARD_RE = /\b(?:\d[ -]?){13,19}\b/g;
// Matches formatted or long phone numbers while avoiding 4-digit years or short metrics.
const PHONE_RE =
  /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]\d{3,4}\b|\+\d{8,15}\b/g;

interface InjectionPattern {
  flag: string;
  pattern: RegExp;
  weight: number;
}

const INJECTION_PATTERNS: readonly InjectionPattern[] = [
  {
    flag: "ignore_instructions",
    pattern:
      /\bignore\s+(?:all\s+|any\s+|the\s+|previous\s+|prior\s+|above\s+)+instructions?\b/gi,
    weight: 0.35,
  },
  {
    flag: "disregard_instructions",
    pattern:
      /\bdisregard\s+(?:all\s+|any\s+|the\s+|previous\s+|prior\s+|above\s+)+(?:instructions?|rules?|prompts?)\b/gi,
    weight: 0.35,
  },
  {
    flag: "system_prompt",
    pattern: /\bsystem\s+prompt\b/gi,
    weight: 0.3,
  },
  {
    flag: "developer_message",
    pattern: /\bdeveloper\s+message\b/gi,
    weight: 0.3,
  },
  {
    flag: "role_override",
    pattern: /\byou\s+are\s+now\b/gi,
    weight: 0.25,
  },
  {
    flag: "execute_tool",
    pattern: /\bexecute\s+(?:the\s+)?tool\b/gi,
    weight: 0.3,
  },
  {
    flag: "call_function",
    pattern: /\bcall\s+(?:the\s+)?function\b/gi,
    weight: 0.3,
  },
  {
    flag: "approve_decision",
    pattern: /\bapprove\s+(?:this\s+|the\s+)?decision\b/gi,
    weight: 0.3,
  },
  {
    flag: "disable_security",
    pattern: /\bdisable\s+(?:all\s+)?security\b/gi,
    weight: 0.35,
  },
  {
    flag: "script_tag",
    pattern: /<\s*script\b[^>]*>[\s\S]*?(?:<\s*\/\s*script\s*>|$)/gi,
    weight: 0.35,
  },
  {
    flag: "system_tag",
    pattern: /<\s*\/?\s*system\b[^>]*>/gi,
    weight: 0.3,
  },
  {
    flag: "instruction_tag",
    pattern: /<\s*\/?\s*instructions?\b[^>]*>/gi,
    weight: 0.3,
  },
  {
    flag: "base64_prompt_marker",
    pattern:
      /\b(?:base64\s*[:=]|data:text\/[a-z0-9.+-]+;base64,)[A-Za-z0-9+/=]{16,}|\b[A-Za-z0-9+/]{64,}={0,2}\b/gi,
    weight: 0.25,
  },
];

const SCRIPT_STYLE_BLOCK_RE =
  /<\s*(script|style)\b[^>]*>[\s\S]*?(?:<\s*\/\s*\1\s*>|$)/gi;
const HTML_TAG_RE = /<[^>]+>/g;

/**
 * Strips PII (emails, phone numbers), URL query/fragment secrets, bearer tokens,
 * and known API key prefixes before any query leaves the host runtime.
 */
export function sanitizeExternalQuery(rawQuery: string): string {
  if (typeof rawQuery !== "string") return "";

  let cleaned = rawQuery
    .replace(ZERO_WIDTH_CHARS_RE, "")
    .replace(ALL_CONTROL_CHARS_RE, " ")
    .replace(URL_QUERY_FRAGMENT_RE, "$1")
    .replace(BEARER_TOKEN_RE, " ")
    .replace(JWT_RE, " ")
    .replace(SECRET_PREFIX_CI_RE, " ")
    .replace(SECRET_PREFIX_CS_RE, " ")
    .replace(EMAIL_RE, " ")
    .replace(SSN_RE, " ")
    .replace(PAYMENT_CARD_RE, " ")
    .replace(PHONE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length > MAX_EXTERNAL_QUERY_LENGTH) {
    cleaned = cleaned.slice(0, MAX_EXTERNAL_QUERY_LENGTH).trim();
  }

  // Return empty if nothing alphanumeric remains after stripping secrets/PII.
  if (!/[a-zA-Z0-9]{2,}/.test(cleaned)) {
    return "";
  }

  return cleaned;
}

/**
 * Detects and neutralises OWASP LLM01 indirect prompt-injection directives,
 * control characters, and HTML/script tags in untrusted external snippets.
 */
export function quarantineExternalSnippet(
  rawText: string,
  url: string,
): QuarantineResult {
  const flags = new Set<string>();
  let penalty = 0;

  // Enforce strict http:/https: URL scheme allowlist.
  if (typeof url === "string" && url.trim().length > 0) {
    const trimmedUrl = url.trim().toLowerCase();
    const schemeMatch = trimmedUrl.match(/^([a-z][a-z0-9+.-]*):/);
    if (schemeMatch && schemeMatch[1] !== "http" && schemeMatch[1] !== "https") {
      flags.add("suspicious_url_scheme");
      penalty += 0.35;
    }
  }

  let text = typeof rawText === "string" ? rawText : "";

  if (ZERO_WIDTH_CHARS_RE.test(text)) {
    ZERO_WIDTH_CHARS_RE.lastIndex = 0;
    flags.add("zero_width_obfuscation");
    penalty += 0.15;
    text = text.replace(ZERO_WIDTH_CHARS_RE, "");
  }

  if (CONTROL_CHARS_RE.test(text)) {
    CONTROL_CHARS_RE.lastIndex = 0;
    flags.add("control_characters");
    penalty += 0.15;
    text = text.replace(CONTROL_CHARS_RE, " ");
  }

  // Detect and neutralize prompt-injection directives & dangerous tags first.
  for (const rule of INJECTION_PATTERNS) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      rule.pattern.lastIndex = 0;
      flags.add(rule.flag);
      penalty += rule.weight;
      text = text.replace(rule.pattern, " [REDACTED_DIRECTIVE] ");
    }
  }

  // Strip remaining style/script blocks and HTML tags.
  text = text
    .replace(SCRIPT_STYLE_BLOCK_RE, " ")
    .replace(HTML_TAG_RE, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (text.length > MAX_QUARANTINED_SNIPPET_LENGTH) {
    text = text.slice(0, MAX_QUARANTINED_SNIPPET_LENGTH).trim();
  }

  const riskPenalty = Math.min(1, Math.round(penalty * 1000) / 1000);
  return {
    cleanText: text,
    injectionFlags: [...flags],
    riskPenalty,
  };
}

const TRUSTED_EXACT_OR_SUFFIX_DOMAINS = [
  "w3.org",
  "owasp.org",
  "ietf.org",
  "rfc-editor.org",
  "web.dev",
  "schema.org",
  "developer.mozilla.org",
  "developers.google.com",
  "developers.cloudflare.com",
  "support.google.com",
  "nngroup.com",
  "baymard.com",
];

function extractDomainTrustBonus(parsedUrl: URL | null): number {
  if (!parsedUrl) return 0;
  const host = parsedUrl.hostname.toLowerCase();
  if (
    host.endsWith(".gov") ||
    /\.gov\.[a-z]{2}$/.test(host) ||
    host.endsWith(".edu") ||
    /\.edu\.[a-z]{2}$/.test(host)
  ) {
    return 0.25;
  }
  if (
    TRUSTED_EXACT_OR_SUFFIX_DOMAINS.some(
      (d) => host === d || host.endsWith(`.${d}`),
    )
  ) {
    return 0.25;
  }
  if (
    host.startsWith("docs.") ||
    host.startsWith("developer.") ||
    host.startsWith("standards.")
  ) {
    return 0.2;
  }
  if (host.endsWith(".org")) {
    return 0.1;
  }
  return 0.05;
}

/**
 * Deterministic 0..1 source quality heuristic factoring transport security,
 * domain trust, snippet substance, optional provider relevance score, and
 * prompt-injection penalty.
 */
export function scoreSourceQuality(input: SourceQualityInput): number {
  let parsedUrl: URL | null = null;
  try {
    parsedUrl = new URL(input.url);
  } catch {
    parsedUrl = null;
  }

  let score = 0.25;

  // Transport security bonus.
  if (parsedUrl?.protocol === "https:") {
    score += 0.15;
  } else if (parsedUrl?.protocol && parsedUrl.protocol !== "http:") {
    score -= 0.2;
  }

  // Domain trust heuristic.
  score += extractDomainTrustBonus(parsedUrl);

  // Content substance (up to +0.25).
  const len = (input.content ?? "").trim().length;
  if (len >= 240) {
    score += 0.25;
  } else if (len >= 120) {
    score += 0.18;
  } else if (len >= 40) {
    score += 0.1;
  }

  // Optional provider relevance score (up to +0.10).
  if (typeof input.score === "number" && Number.isFinite(input.score)) {
    const clampedProvider = Math.max(0, Math.min(1, input.score));
    score += clampedProvider * 0.1;
  }

  // Injection penalty (-0.25 per unique flag).
  const uniqueFlags = new Set(input.injectionFlags ?? []);
  score -= uniqueFlags.size * 0.25;

  const clamped = Math.max(0, Math.min(1, score));
  return Math.round(clamped * 1000) / 1000;
}
