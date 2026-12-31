import {
  OcpResearchSourceItemSchema,
  type OcpResearchSourceItem,
  type OcpResearchTopic,
} from "@hyperlynx/ocp-contracts";
import type { OcpResearchProviderRef } from "../adapters.js";
import { quarantineExternalSnippet, scoreSourceQuality } from "./sanitizer.js";

/**
 * Provider-independent Tavily external web research adapter and zero-credential
 * mock provider. Uses standard `fetch` (zero `node:*` imports).
 */

export const DEFAULT_TAVILY_API_URL = "https://api.tavily.com/search";
export const DEFAULT_TAVILY_TIMEOUT_MS = 10_000;
export const DEFAULT_TAVILY_MAX_RETRIES = 2;
export const DEFAULT_BASIC_SEARCH_COST_MICRO_USD = 8_000;
export const DEFAULT_ADVANCED_SEARCH_COST_MICRO_USD = 16_000;

export interface OcpResearchSearchOptions {
  topic?: OcpResearchTopic;
  searchDepth?: "basic" | "advanced";
  maxResults?: number;
  days?: number;
}

export interface OcpResearchProviderResult {
  sources: OcpResearchSourceItem[];
  latencyMs: number;
  estimatedCostMicroUsd: number;
}

export interface OcpResearchProvider {
  readonly name: string;
  search(
    sanitizedQuery: string,
    opts?: OcpResearchSearchOptions,
  ): Promise<OcpResearchProviderResult>;
}

export interface CreateTavilyResearchProviderOptions {
  apiKey: string;
  apiUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
  costPerBasicSearchMicroUsd?: number;
  costPerAdvancedSearchMicroUsd?: number;
}

export interface CreateMockResearchProviderOptions {
  name?: string;
  handler?: (
    query: string,
    opts?: OcpResearchSearchOptions,
  ) => OcpResearchSourceItem[] | Promise<OcpResearchSourceItem[]>;
  estimatedCostMicroUsd?: number;
}

function scrubSecret(message: string, secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed || trimmed.length < 4) return message;
  return message.split(trimmed).join("[REDACTED]");
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase() || "unknown";
  } catch {
    return "unknown";
  }
}

function clampScore(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 0.5;
  return Math.max(0, Math.min(1, num));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSourceId(index: number, url: string): string {
  let hash = 2166136261;
  for (let i = 0; i < url.length; i++) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  return `src_${index}_${hex}`;
}

interface TavilyRawResult {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  score?: unknown;
}

/**
 * HTTP client for the official Tavily Search API (`POST https://api.tavily.com/search`).
 * Enforces `include_answer: false`, `include_raw_content: false`, bounded retries
 * on 429/5xx, secret scrubbing on error paths, OWASP LLM01 quarantine, and
 * `taint: "untrusted_external"` on every returned source.
 */
export function createTavilyResearchProvider(
  opts: CreateTavilyResearchProviderOptions,
): OcpResearchProvider {
  const apiKey = (opts.apiKey ?? "").trim();
  const apiUrl = opts.apiUrl?.trim() || DEFAULT_TAVILY_API_URL;
  const timeoutMs = Math.max(
    500,
    Math.min(opts.timeoutMs ?? DEFAULT_TAVILY_TIMEOUT_MS, 60_000),
  );
  const maxRetries = Math.max(
    0,
    Math.min(opts.maxRetries ?? DEFAULT_TAVILY_MAX_RETRIES, 4),
  );
  const retryBaseDelayMs = Math.max(0, Math.min(opts.retryBaseDelayMs ?? 150, 2_000));
  const fetchFn = opts.fetchImpl ?? fetch;
  const basicCost =
    opts.costPerBasicSearchMicroUsd ?? DEFAULT_BASIC_SEARCH_COST_MICRO_USD;
  const advancedCost =
    opts.costPerAdvancedSearchMicroUsd ?? DEFAULT_ADVANCED_SEARCH_COST_MICRO_USD;

  return {
    name: "tavily",
    async search(
      sanitizedQuery: string,
      searchOpts: OcpResearchSearchOptions = {},
    ): Promise<OcpResearchProviderResult> {
      if (!apiKey) {
        throw new Error("Tavily research provider API key is not configured.");
      }

      const topic: OcpResearchTopic = searchOpts.topic ?? "general";
      const searchDepth = searchOpts.searchDepth ?? "basic";
      const maxResults = Math.max(1, Math.min(searchOpts.maxResults ?? 5, 10));
      const days =
        typeof searchOpts.days === "number" &&
        Number.isFinite(searchOpts.days) &&
        searchOpts.days > 0
          ? Math.round(searchOpts.days)
          : undefined;

      const requestBody: Record<string, unknown> = {
        query: sanitizedQuery,
        search_depth: searchDepth,
        topic,
        max_results: maxResults,
        include_answer: false,
        include_raw_content: false,
        ...(days ? { days } : {}),
      };

      const startMs = Date.now();
      let lastError: Error | null = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetchFn(apiUrl, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(requestBody),
            signal: controller.signal,
          });

          if (!response.ok) {
            if (isRetryableStatus(response.status) && attempt < maxRetries) {
              lastError = new Error(`Tavily search HTTP ${response.status}`);
              if (retryBaseDelayMs > 0) {
                await delay(retryBaseDelayMs * Math.pow(2, attempt));
              }
              continue;
            }
            throw new Error(`Tavily search HTTP ${response.status}`);
          }

          const rawJson = (await response.json()) as { results?: unknown };
          const rawResults = Array.isArray(rawJson?.results)
            ? (rawJson.results as TavilyRawResult[])
            : [];
          const retrievedAt = new Date().toISOString();

          const sources: OcpResearchSourceItem[] = [];
          for (let i = 0; i < Math.min(rawResults.length, maxResults); i++) {
            const item = rawResults[i];
            if (!item || typeof item !== "object") continue;
            const url = typeof item.url === "string" ? item.url.trim() : "";
            if (!url) continue;

            const rawTitle =
              typeof item.title === "string" ? item.title : url;
            const rawContent =
              typeof item.content === "string" ? item.content : "";
            const providerScore = clampScore(item.score);

            const titleQuarantine = quarantineExternalSnippet(rawTitle, url);
            const snippetQuarantine = quarantineExternalSnippet(rawContent, url);
            const injectionFlags = [
              ...new Set([
                ...titleQuarantine.injectionFlags,
                ...snippetQuarantine.injectionFlags,
              ]),
            ];
            const riskPenalty = Math.min(
              1,
              Math.max(titleQuarantine.riskPenalty, snippetQuarantine.riskPenalty),
            );
            const sourceQualityScore = scoreSourceQuality({
              url,
              content: snippetQuarantine.cleanText,
              score: providerScore,
              injectionFlags,
            });

            const parsed = OcpResearchSourceItemSchema.parse({
              id: buildSourceId(i, url),
              url: url.slice(0, 2000),
              domain: extractDomain(url).slice(0, 255),
              title: (titleQuarantine.cleanText || url).slice(0, 400),
              snippet: snippetQuarantine.cleanText,
              score: providerScore,
              sourceQualityScore,
              retrievedAt,
              taint: "untrusted_external",
              injectionFlags,
              riskPenalty,
            });
            sources.push(parsed);
          }

          return {
            sources,
            latencyMs: Math.max(0, Date.now() - startMs),
            estimatedCostMicroUsd:
              searchDepth === "advanced" ? advancedCost : basicCost,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const scrubbed = new Error(scrubSecret(msg, apiKey));
          lastError = scrubbed;
          const isHttpNonRetryable = /^Tavily search HTTP \d{3}$/.test(msg) &&
            !isRetryableStatus(Number(msg.slice(-3)));
          if (isHttpNonRetryable || attempt >= maxRetries) {
            throw scrubbed;
          }
          if (retryBaseDelayMs > 0) {
            await delay(retryBaseDelayMs * Math.pow(2, attempt));
          }
        } finally {
          clearTimeout(timer);
        }
      }

      throw lastError ?? new Error("Tavily search failed.");
    },
  };
}

/**
 * Zero-network, zero-credential mock research provider for deterministic unit
 * and integration testing. Always enforces `taint: "untrusted_external"`.
 */
export function createMockResearchProvider(
  opts: CreateMockResearchProviderOptions = {},
): OcpResearchProvider {
  const name = opts.name?.trim() || "mock_research";
  const cost = opts.estimatedCostMicroUsd ?? 0;

  return {
    name,
    async search(
      sanitizedQuery: string,
      searchOpts: OcpResearchSearchOptions = {},
    ): Promise<OcpResearchProviderResult> {
      const startMs = Date.now();
      const rawItems: OcpResearchSourceItem[] = opts.handler
        ? await opts.handler(sanitizedQuery, searchOpts)
        : [
            {
              id: buildSourceId(0, "https://web.dev/vitals"),
              url: "https://web.dev/vitals",
              domain: "web.dev",
              title: `Reference guidance for ${sanitizedQuery.slice(0, 80)}`,
              snippet: `Public reference overview matching query "${sanitizedQuery.slice(0, 120)}".`,
              score: 0.85,
              sourceQualityScore: 0.85,
              retrievedAt: new Date().toISOString(),
              taint: "untrusted_external",
              injectionFlags: [],
              riskPenalty: 0,
            },
          ];

      const maxResults = Math.max(1, Math.min(searchOpts.maxResults ?? 5, 10));
      const sources = rawItems.slice(0, maxResults).map((item, idx) =>
        OcpResearchSourceItemSchema.parse({
          ...item,
          id: item.id || buildSourceId(idx, item.url),
          taint: "untrusted_external",
        }),
      );

      return {
        sources,
        latencyMs: Math.max(0, Date.now() - startMs),
        estimatedCostMicroUsd: cost,
      };
    },
  };
}

/**
 * Adapts `OcpResearchProvider` (`search(query, opts)`) to the host adapter
 * interface `OcpResearchProviderRef` (`search({ query, topic, ... })`).
 */
export function toResearchProviderRef(
  provider: OcpResearchProvider,
): OcpResearchProviderRef {
  return {
    name: provider.name,
    search: (req) =>
      provider.search(req.query, {
        topic: req.topic,
        searchDepth: req.searchDepth,
        maxResults: req.maxResults,
      }),
  };
}
