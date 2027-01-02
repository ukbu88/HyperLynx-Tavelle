import { isExcludedPath, makeId, sanitizeErrorText, sanitizePath } from "./privacy.js";
import {
  OCP_EVENT_SCHEMA_VERSION,
  type DetectedAiAgent,
  type OcpAiAgentClass,
  type OcpDeploymentEnv,
  type OcpEventBatch,
} from "./types.js";

export interface AiAgentSignature {
  name: string;
  operator: string;
  agentClass: OcpAiAgentClass;
  pattern: RegExp;
}

/**
 * Ordered registry of known AI agents, fetchers, search crawlers, and training crawlers.
 * More specific tokens (e.g. `ChatGPT-User`, `OAI-SearchBot`) precede generic ones (`GPTBot`).
 */
export const AI_AGENT_REGISTRY: readonly AiAgentSignature[] = [
  // OpenAI
  { name: "ChatGPT-User", operator: "OpenAI", agentClass: "ai_user_fetch", pattern: /\bChatGPT-User\b/i },
  { name: "OAI-SearchBot", operator: "OpenAI", agentClass: "ai_search_crawler", pattern: /\bOAI-SearchBot\b/i },
  { name: "GPTBot", operator: "OpenAI", agentClass: "ai_training_crawler", pattern: /\bGPTBot\b/i },
  { name: "OpenAI Operator", operator: "OpenAI", agentClass: "ai_browser_agent", pattern: /\bOperator\/[\d.]+/i },
  // Anthropic
  { name: "Claude-User", operator: "Anthropic", agentClass: "ai_user_fetch", pattern: /\bClaude-User\b/i },
  { name: "Claude-SearchBot", operator: "Anthropic", agentClass: "ai_search_crawler", pattern: /\bClaude-SearchBot\b/i },
  { name: "ClaudeBot", operator: "Anthropic", agentClass: "ai_training_crawler", pattern: /\bClaudeBot\b/i },
  { name: "anthropic-ai", operator: "Anthropic", agentClass: "ai_training_crawler", pattern: /\banthropic-ai\b/i },
  // Perplexity
  { name: "Perplexity-User", operator: "Perplexity", agentClass: "ai_user_fetch", pattern: /\bPerplexity-User\b/i },
  { name: "PerplexityBot", operator: "Perplexity", agentClass: "ai_search_crawler", pattern: /\bPerplexityBot\b/i },
  // Google
  { name: "Gemini-Deep-Research", operator: "Google", agentClass: "ai_user_fetch", pattern: /\bGemini-Deep-Research\b/i },
  { name: "Google-Extended", operator: "Google", agentClass: "ai_training_crawler", pattern: /\bGoogle-Extended\b/i },
  { name: "GoogleOther", operator: "Google", agentClass: "ai_search_crawler", pattern: /\bGoogleOther\b/i },
  // Apple
  { name: "Applebot-Extended", operator: "Apple", agentClass: "ai_training_crawler", pattern: /\bApplebot-Extended\b/i },
  // DuckDuckGo
  { name: "DuckAssistBot", operator: "DuckDuckGo", agentClass: "ai_search_crawler", pattern: /\bDuckAssistBot\b/i },
  // Meta
  { name: "Meta-ExternalFetcher", operator: "Meta", agentClass: "ai_user_fetch", pattern: /\bMeta-ExternalFetcher\b/i },
  { name: "Meta-ExternalAgent", operator: "Meta", agentClass: "ai_training_crawler", pattern: /\bMeta-ExternalAgent\b/i },
  // Mistral
  { name: "MistralAI-User", operator: "Mistral", agentClass: "ai_user_fetch", pattern: /\bMistralAI-User\b/i },
  // Amazon / ByteDance / Common Crawl / Cohere / You / Phind
  { name: "Amazonbot", operator: "Amazon", agentClass: "ai_training_crawler", pattern: /\bAmazonbot\b/i },
  { name: "Bytespider", operator: "ByteDance", agentClass: "ai_training_crawler", pattern: /\bBytespider\b/i },
  { name: "CCBot", operator: "Common Crawl", agentClass: "ai_training_crawler", pattern: /\bCCBot\b/i },
  { name: "cohere-ai", operator: "Cohere", agentClass: "ai_training_crawler", pattern: /\bcohere-(?:training-data-crawler|ai)\b/i },
  { name: "YouBot", operator: "You.com", agentClass: "ai_search_crawler", pattern: /\bYouBot\b/i },
  { name: "PhindBot", operator: "Phind", agentClass: "ai_search_crawler", pattern: /\bPhindBot\b/i },
];

const STATIC_PREFIXES = ["/_next/", "/_vercel/", "/assets/", "/static/", "/favicon"] as const;
const STATIC_EXT_RE =
  /\.(?:js|mjs|cjs|css|png|jpg|jpeg|webp|avif|gif|svg|ico|woff|woff2|ttf|eot|map|mp4|webm|mp3|wav|pdf)$/i;

/**
 * Skips framework bundles/images while explicitly keeping AI discovery endpoints
 * such as `/robots.txt`, `/sitemap.xml`, `/llms.txt`, and `/llms-full.txt`.
 */
export function isStaticAssetPath(rawPath: string): boolean {
  const clean = sanitizePath(rawPath).toLowerCase();
  if (
    clean === "/robots.txt" ||
    clean === "/sitemap.xml" ||
    clean === "/llms.txt" ||
    clean === "/llms-full.txt"
  ) {
    return false;
  }
  if (STATIC_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
    return true;
  }
  return STATIC_EXT_RE.test(clean);
}

function readHeader(
  headers: Headers | Record<string, string | null | undefined>,
  name: string,
): string | null {
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name);
  }
  const lower = name.toLowerCase();
  const record = headers as Record<string, string | null | undefined>;
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === lower) {
      return v ?? null;
    }
  }
  return null;
}

function sanitizeSignatureAgent(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/https?:\/\/[^\s"',;)]+/i);
  if (urlMatch) {
    try {
      const parsed = new URL(urlMatch[0]);
      return parsed.hostname.toLowerCase().slice(0, 120) || null;
    } catch {
      // fall through
    }
  }
  const firstMember = trimmed.split(",")[0] ?? "";
  const withoutParams = firstMember.split(";")[0]?.trim() ?? "";
  const withoutKey = withoutParams.replace(/^[a-z*][a-z0-9_.*-]*=\s*/i, "");
  const candidate = withoutKey.replace(/^["']+|["']+$/g, "").trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(`https://${candidate}`);
    return parsed.hostname.toLowerCase().slice(0, 120) || null;
  } catch {
    return sanitizeErrorText(candidate).slice(0, 120) || null;
  }
}

function inferOperatorFromHost(host: string): string | null {
  if (host.includes("openai.com") || host.includes("chatgpt.com")) return "OpenAI";
  if (host.includes("anthropic.com") || host.includes("claude.ai")) return "Anthropic";
  if (host.includes("perplexity.ai")) return "Perplexity";
  if (
    host.includes("google.com") ||
    host.includes("gemini.google.com") ||
    host === "bot.goog" ||
    host.endsWith(".bot.goog") ||
    host.endsWith(".goog")
  ) {
    return "Google";
  }
  if (host.includes("mistral.ai")) return "Mistral";
  if (host.includes("meta.com")) return "Meta";
  if (host.includes("apple.com")) return "Apple";
  if (host.includes("duckduckgo.com")) return "DuckDuckGo";
  return null;
}

/**
 * Pure Web-standard AI agent detector for edge middleware, Next.js `proxy.ts`,
 * Cloudflare Workers, Hono, and server routes (zero Node-only imports).
 */
export function detectAiAgentFromHeaders(
  headers: Headers | Record<string, string | null | undefined>,
): DetectedAiAgent | null {
  const sigAgent = sanitizeSignatureAgent(readHeader(headers, "signature-agent"));
  const rawUa = readHeader(headers, "user-agent")?.trim() ?? "";
  const uaSnippet = rawUa ? sanitizeErrorText(rawUa).slice(0, 120) : null;

  const matched = rawUa ? AI_AGENT_REGISTRY.find((entry) => entry.pattern.test(rawUa)) : undefined;

  if (sigAgent) {
    return {
      agentName: matched?.name ?? sigAgent.slice(0, 80),
      agentOperator: matched?.operator ?? inferOperatorFromHost(sigAgent) ?? "Declared Agent",
      agentClass: matched?.agentClass ?? "ai_user_fetch",
      detectionMethod: "signature_agent_header",
      confidence: "cryptographic_header_present",
      signatureAgent: sigAgent,
      userAgentSnippet: uaSnippet,
    };
  }

  if (!matched) {
    return null;
  }

  return {
    agentName: matched.name,
    agentOperator: matched.operator,
    agentClass: matched.agentClass,
    detectionMethod: "user_agent",
    confidence: "self_declared_ua",
    signatureAgent: null,
    userAgentSnippet: uaSnippet,
  };
}

/**
 * Browser-side AI agent / automated browser detection (`navigator.userAgent` and
 * `navigator.webdriver`). Returns `null` for normal human browsers.
 */
export function detectBrowserAiAgent(): DetectedAiAgent | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent || "";
  const fromUa = ua ? detectAiAgentFromHeaders({ "user-agent": ua }) : null;
  if (fromUa) return fromUa;

  if ((navigator as { webdriver?: boolean }).webdriver === true) {
    return {
      agentName: "Automated-Browser",
      agentOperator: "Automated Browser",
      agentClass: "ai_browser_agent",
      detectionMethod: "browser_automation",
      confidence: "heuristic_browser",
      signatureAgent: null,
      userAgentSnippet: ua ? sanitizeErrorText(ua).slice(0, 120) : null,
    };
  }
  return null;
}

export interface ReportAiAgentHitOptions {
  endpoint?: string;
  siteKey?: string;
  siteVersion?: string;
  environment?: OcpDeploymentEnv;
  path: string;
  method?: string;
  headers: Headers | Record<string, string | null | undefined>;
  excludePaths?: readonly string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Non-throwing server/edge helper to report a detected AI agent request to OCP's
 * write-only ingest plane. Designed for `event.waitUntil(reportAiAgentHit(...))`.
 */
export async function reportAiAgentHit(
  opts: ReportAiAgentHitOptions,
): Promise<{ detected: DetectedAiAgent | null; sent: boolean }> {
  if (!opts.endpoint?.trim()) {
    return { detected: null, sent: false };
  }
  const cleanPath = sanitizePath(opts.path);
  if (isStaticAssetPath(cleanPath) || isExcludedPath(cleanPath, opts.excludePaths)) {
    return { detected: null, sent: false };
  }

  const detected = detectAiAgentFromHeaders(opts.headers);
  if (!detected) {
    return { detected: null, sent: false };
  }

  const upperMethod = (opts.method ?? "GET").toUpperCase();
  const httpMethod: "GET" | "HEAD" | "POST" | "OPTIONS" =
    upperMethod === "HEAD" || upperMethod === "POST" || upperMethod === "OPTIONS"
      ? upperMethod
      : "GET";

  const batch: OcpEventBatch = {
    schemaVersion: OCP_EVENT_SCHEMA_VERSION,
    ...(opts.siteKey ? { siteKey: opts.siteKey } : {}),
    ...(opts.siteVersion ? { siteVersion: opts.siteVersion } : {}),
    ...(opts.environment ? { environment: opts.environment } : {}),
    sessionId: makeId("agent"),
    deviceCategory: "unknown",
    viewportBucket: "md",
    sentAt: new Date().toISOString(),
    events: [
      {
        eventId: makeId("aevt"),
        type: "ai_agent_hit",
        path: cleanPath,
        occurredAt: new Date().toISOString(),
        agentName: detected.agentName,
        agentOperator: detected.agentOperator,
        agentClass: detected.agentClass,
        detectionMethod: detected.detectionMethod,
        confidence: detected.confidence,
        httpMethod,
        signatureAgent: detected.signatureAgent,
        userAgentSnippet: detected.userAgentSnippet,
        isJsRuntime: false,
      },
    ],
  };

  const fetchFn = opts.fetchImpl ?? (typeof fetch !== "undefined" ? fetch : undefined);
  if (!fetchFn) {
    return { detected, sent: false };
  }

  try {
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(opts.timeoutMs ?? 2000)
        : undefined;
    const res = await fetchFn(opts.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
      ...(signal ? { signal } : {}),
    });
    return { detected, sent: res.ok };
  } catch {
    return { detected, sent: false };
  }
}
