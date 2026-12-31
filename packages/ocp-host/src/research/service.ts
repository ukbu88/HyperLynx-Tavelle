import {
  OcpResearchRecordSchema,
  OcpResearchSourceItemSchema,
  type OcpResearchBudgetConfig,
  type OcpResearchRecord,
  type OcpResearchSourceItem,
  type OcpResearchTopic,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpHostDeps,
} from "../adapters.js";
import { sha256Hex } from "../crypto.js";
import { sanitizeExternalQuery } from "./sanitizer.js";
import type { OcpResearchProvider } from "./tavily.js";

/**
 * Policy-gated, query-sanitized, shared-cache, and budget-enforced external
 * research execution service. Zero `node:*` imports.
 */

export const DEFAULT_RESEARCH_BUDGET: OcpResearchBudgetConfig = {
  dailyRequestLimit: 20,
  dailyCostMicroUsdLimit: 200_000,
  cacheTtlHours: 72,
  maxResultsPerQuery: 5,
};

export interface OcpResearchCacheStorageEntry {
  queryHash: string;
  sanitizedQuery: string;
  topic: OcpResearchTopic;
  sourcesJson: string;
  expiresAt: Date | string;
  createdAt: Date | string;
}

export interface OcpResearchRecordStorageEntry {
  id: string;
  orgId: string;
  businessId: string | null;
  investigationId: string | null;
  provider: string;
  queryHash: string;
  sanitizedQuery: string;
  topic: OcpResearchTopic;
  searchDepth: "basic" | "advanced";
  sourcesJson: string;
  cacheHit: boolean;
  latencyMs: number;
  estimatedCostMicroUsd: number;
  expiresAt: Date;
  createdAt: Date;
}

export interface OcpResearchStorageBridge {
  getResearchCache?(
    queryHash: string,
    now: Date,
  ): Promise<OcpResearchCacheStorageEntry | null>;
  setResearchCache?(record: {
    queryHash: string;
    sanitizedQuery: string;
    topic: OcpResearchTopic;
    sourcesJson: string;
    expiresAt: Date;
    createdAt: Date;
  }): Promise<void>;
  insertResearchRecord?(record: OcpResearchRecordStorageEntry): Promise<void>;
}

export interface OcpResearchHostDeps
  extends Omit<OcpHostDeps, "storage" | "research"> {
  storage: OcpHostDeps["storage"] & OcpResearchStorageBridge;
  research?: OcpResearchProvider;
}

export interface ExecuteExternalResearchOptions {
  orgId: string;
  businessId?: string | null;
  investigationId?: string | null;
  query: string;
  topic?: OcpResearchTopic;
  searchDepth?: "basic" | "advanced";
  maxResults?: number;
  days?: number;
  informationGapVerified: boolean;
  budget?: Partial<OcpResearchBudgetConfig>;
  now?: Date;
}

export type ExternalResearchSkipReason =
  | "no_information_gap"
  | "empty_or_unsafe_query"
  | "budget_exhausted"
  | "provider_not_configured"
  | "provider_error";

export interface ExecuteExternalResearchResult {
  ok: boolean;
  skipped: boolean;
  reason?: ExternalResearchSkipReason;
  error?: string;
  record: OcpResearchRecord | null;
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toIsoString(value: Date | string, fallback: Date): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.trim()) return value.trim();
  return fallback.toISOString();
}

function parseAndRevalidateSources(
  rawSources: unknown,
): OcpResearchSourceItem[] {
  if (!Array.isArray(rawSources)) {
    throw new Error("Cached research sources must be an array.");
  }
  return rawSources.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Research source item must be an object.");
    }
    return OcpResearchSourceItemSchema.parse({
      ...(item as Record<string, unknown>),
      taint: "untrusted_external",
    });
  });
}

function buildCanonicalCacheKeyInput(
  topic: OcpResearchTopic,
  searchDepth: "basic" | "advanced",
  days: number | undefined,
  sanitizedQuery: string,
): string {
  return `${topic}:${searchDepth}:${days ?? "any"}:${sanitizedQuery.toLowerCase()}`;
}

/**
 * Executes policy-gated external web research:
 * 1. Skips unless `informationGapVerified` is true.
 * 2. Sanitizes the query (stripping PII, URL secrets, bearer tokens, key prefixes).
 * 3. Checks shared public cache keyed by canonical SHA-256 `queryHash`.
 * 4. Enforces daily org-level request and cost budgets via inference usage ledger.
 * 5. Calls the configured research provider, re-validates every source with strict
 *    Zod schemas forcing `taint: "untrusted_external"`, caches, persists org-scoped
 *    audit record, and records usage. Never crashes the caller on provider outage.
 */
export async function executeExternalResearch(
  deps: OcpResearchHostDeps,
  opts: ExecuteExternalResearchOptions,
): Promise<ExecuteExternalResearchResult> {
  if (!opts.informationGapVerified) {
    return {
      ok: true,
      skipped: true,
      reason: "no_information_gap",
      record: null,
    };
  }

  const sanitizedQuery = sanitizeExternalQuery(opts.query);
  if (!sanitizedQuery) {
    return {
      ok: false,
      skipped: true,
      reason: "empty_or_unsafe_query",
      record: null,
    };
  }

  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const now = opts.now ?? clock.now();
  const day = utcDay(now);
  const topic: OcpResearchTopic = opts.topic ?? "general";
  const searchDepth = opts.searchDepth ?? "basic";
  const budget: OcpResearchBudgetConfig = {
    ...DEFAULT_RESEARCH_BUDGET,
    ...(opts.budget ?? {}),
  };
  const maxResults = Math.max(
    1,
    Math.min(opts.maxResults ?? budget.maxResultsPerQuery, 10),
  );
  const days =
    typeof opts.days === "number" && Number.isFinite(opts.days) && opts.days > 0
      ? Math.round(opts.days)
      : undefined;

  const usageKey = {
    id: ids.newId(),
    orgId: opts.orgId,
    businessId: opts.businessId ?? "",
    day,
  };

  const queryHash = await sha256Hex(
    buildCanonicalCacheKeyInput(topic, searchDepth, days, sanitizedQuery),
  );

  // 1. Check shared public research cache (zero external API call on hit).
  if (typeof deps.storage.getResearchCache === "function") {
    const cached = await deps.storage.getResearchCache(queryHash, now);
    if (cached) {
      const expiresAtDate =
        cached.expiresAt instanceof Date
          ? cached.expiresAt
          : new Date(cached.expiresAt);
      const isFresh =
        !Number.isNaN(expiresAtDate.getTime()) && expiresAtDate.getTime() > now.getTime();
      if (isFresh) {
        try {
          const parsedSources = parseAndRevalidateSources(
            JSON.parse(cached.sourcesJson),
          );
          const record = OcpResearchRecordSchema.parse({
            id: ids.newId(),
            orgId: opts.orgId,
            businessId: opts.businessId ?? null,
            investigationId: opts.investigationId ?? null,
            provider: deps.research?.name ?? "cache",
            queryHash,
            sanitizedQuery,
            topic,
            searchDepth,
            sources: parsedSources,
            cacheHit: true,
            latencyMs: 0,
            estimatedCostMicroUsd: 0,
            expiresAt: toIsoString(cached.expiresAt, now),
            createdAt: now.toISOString(),
          });

          if (typeof deps.storage.insertResearchRecord === "function") {
            await deps.storage.insertResearchRecord({
              id: record.id,
              orgId: record.orgId,
              businessId: record.businessId,
              investigationId: record.investigationId,
              provider: record.provider,
              queryHash: record.queryHash,
              sanitizedQuery: record.sanitizedQuery,
              topic: record.topic,
              searchDepth: record.searchDepth,
              sourcesJson: JSON.stringify(record.sources),
              cacheHit: true,
              latencyMs: 0,
              estimatedCostMicroUsd: 0,
              expiresAt: expiresAtDate,
              createdAt: now,
            });
          }

          await deps.storage.incrementInferenceUsage(
            usageKey,
            { cacheHits: 1 },
            now,
          );

          return {
            ok: true,
            skipped: false,
            record,
          };
        } catch {
          // Corrupt cache entry falls through to live provider lookup.
        }
      }
    }
  }

  // 2. Enforce daily org-level request & cost budget.
  const usageRows = await deps.storage.listInferenceUsage(opts.orgId, {
    sinceDay: day,
  });
  const todaysUsage = usageRows.filter((u) => u.day === day);
  const usedRequests = todaysUsage.reduce((acc, r) => acc + r.modelCalls, 0);
  const usedCost = todaysUsage.reduce(
    (acc, r) => acc + r.estimatedCostMicroUsd,
    0,
  );

  if (
    usedRequests >= budget.dailyRequestLimit ||
    usedCost >= budget.dailyCostMicroUsdLimit
  ) {
    await deps.storage.incrementInferenceUsage(
      usageKey,
      { budgetBlockedCalls: 1 },
      now,
    );
    return {
      ok: false,
      skipped: true,
      reason: "budget_exhausted",
      record: null,
    };
  }

  // 3. Ensure research provider is configured.
  if (!deps.research) {
    return {
      ok: false,
      skipped: true,
      reason: "provider_not_configured",
      record: null,
    };
  }

  // 4. Execute provider call, validate, cache, persist org-scoped record, meter usage.
  try {
    const result = await deps.research.search(sanitizedQuery, {
      topic,
      searchDepth,
      maxResults,
      days,
    });
    const validatedSources = parseAndRevalidateSources(result.sources);
    const sourcesJson = JSON.stringify(validatedSources);
    const expiresAt = new Date(
      now.getTime() + Math.max(1, budget.cacheTtlHours) * 3_600_000,
    );
    const estimatedCostMicroUsd = Math.max(
      0,
      Math.round(result.estimatedCostMicroUsd ?? 0),
    );
    const latencyMs = Math.max(0, Math.round(result.latencyMs ?? 0));

    const record = OcpResearchRecordSchema.parse({
      id: ids.newId(),
      orgId: opts.orgId,
      businessId: opts.businessId ?? null,
      investigationId: opts.investigationId ?? null,
      provider: deps.research.name,
      queryHash,
      sanitizedQuery,
      topic,
      searchDepth,
      sources: validatedSources,
      cacheHit: false,
      latencyMs,
      estimatedCostMicroUsd,
      expiresAt: expiresAt.toISOString(),
      createdAt: now.toISOString(),
    });

    if (typeof deps.storage.setResearchCache === "function") {
      await deps.storage.setResearchCache({
        queryHash,
        sanitizedQuery,
        topic,
        sourcesJson,
        expiresAt,
        createdAt: now,
      });
    }

    if (typeof deps.storage.insertResearchRecord === "function") {
      await deps.storage.insertResearchRecord({
        id: record.id,
        orgId: record.orgId,
        businessId: record.businessId,
        investigationId: record.investigationId,
        provider: record.provider,
        queryHash: record.queryHash,
        sanitizedQuery: record.sanitizedQuery,
        topic: record.topic,
        searchDepth: record.searchDepth,
        sourcesJson,
        cacheHit: false,
        latencyMs: record.latencyMs,
        estimatedCostMicroUsd: record.estimatedCostMicroUsd,
        expiresAt,
        createdAt: now,
      });
    }

    await deps.storage.incrementInferenceUsage(
      usageKey,
      {
        modelCalls: 1,
        estimatedCostMicroUsd,
      },
      now,
    );

    return {
      ok: true,
      skipped: false,
      record,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await deps.storage
      .incrementInferenceUsage(usageKey, { fallbackCalls: 1 }, now)
      .catch(() => {});
    return {
      ok: false,
      skipped: false,
      reason: "provider_error",
      error: errorMessage,
      record: null,
    };
  }
}
