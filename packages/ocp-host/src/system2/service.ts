import {
  OcpSystem2ResultSchema,
  canonicalJsonStringify,
  type OcpInferenceBudgetConfig,
  type OcpResearchRecord,
  type OcpResearchSourceItem,
  type OcpSystem2OutcomeKind,
  type OcpSystem2Result,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpHostDeps,
  type OcpSystem2PromptInput,
  type OcpSystem2RunStorageRecord,
} from "../adapters.js";
import { sha256Hex } from "../crypto.js";

export {
  DEFAULT_GEMINI_MODEL,
  buildSystem2Prompt,
  createGeminiSystem2Provider,
  createMockSystem2Provider,
  resolveGeminiEndpoint,
  type CreateGeminiSystem2ProviderOptions,
  type CreateMockSystem2ProviderOptions,
} from "./gemini.js";

export const DEFAULT_SYSTEM2_BUDGET: Pick<
  OcpInferenceBudgetConfig,
  "dailyModelCallLimit" | "dailyTokenLimit" | "dailyCostMicroUsdLimit"
> = {
  dailyModelCallLimit: 20,
  dailyTokenLimit: 100_000,
  dailyCostMicroUsdLimit: 500_000,
};

export type System2RunSource = "cache" | "model" | "fallback" | "budget_blocked";

export interface RunSystem2InvestigationOptions {
  businessContext?: Record<string, unknown> | null;
  blueprintSummary?: Record<string, unknown> | null;
  portfolioContext?: Record<string, unknown> | null;
  knowledgeEntries?: readonly Record<string, unknown>[];
  researchRecords?: readonly OcpResearchRecord[];
  budget?: Partial<
    Pick<
      OcpInferenceBudgetConfig,
      "dailyModelCallLimit" | "dailyTokenLimit" | "dailyCostMicroUsdLimit"
    >
  >;
  now?: Date;
  force?: boolean;
}

export interface RunSystem2InvestigationOutcome {
  result: OcpSystem2Result;
  source: System2RunSource;
  run: OcpSystem2RunStorageRecord;
  error?: string;
}

const INSUFFICIENT_EVIDENCE_RE =
  /low[_\s-]?sample|missing[_\s-]?instrument|not[_\s-]?instrumented|no[_\s-]?activity|partial[_\s-]?coverage|insufficient|sparse/i;

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Deterministic fallback used when no System 2 provider is configured, daily
 * budget is exhausted, or the provider errors / returns malformed JSON.
 * Refuses to force a recommendation when data limitations indicate sparse or
 * incomplete coverage.
 */
export function runDeterministicSystem2Fallback(
  input: OcpSystem2PromptInput,
  opts?: { id?: string; reason?: string; now?: Date },
): OcpSystem2Result {
  const now = opts?.now ?? new Date();
  const hasInsufficientEvidence = input.dataLimitations.some((note) =>
    INSUFFICIENT_EVIDENCE_RE.test(note),
  );
  const title = typeof input.investigation.title === "string" ? input.investigation.title : "Investigation";
  const summaryRaw =
    typeof input.investigation.summary === "string" ? input.investigation.summary : "";
  const combinedText = `${title} ${summaryRaw}`;
  const classification =
    typeof input.investigation.system1Classification === "string"
      ? input.investigation.system1Classification
      : null;

  const isCriticalOutageSignal =
    classification === "urgent_incident" ||
    /error rate|outage|telemetry stream stale|shared cluster/i.test(combinedText);
  const isSevereCommercialOrDeployRegression =
    /deployment .* regressed|abandon rate|confirmed conversions dropped|lcp \+\s*(?:[89]\d{2}|[1-9]\d{3,})ms/i.test(
      combinedText,
    );

  let outcomeKind: OcpSystem2OutcomeKind;
  let summary: string;

  if (isCriticalOutageSignal) {
    outcomeKind = "escalate_operational";
    summary = `High priority: "${title}" indicates an active operational incident and requires immediate human review.`;
  } else if (hasInsufficientEvidence) {
    outcomeKind = "request_more_evidence";
    summary = `More evidence needed for "${title}" because current sample coverage or instrumentation is incomplete.`;
  } else if (isSevereCommercialOrDeployRegression) {
    outcomeKind = "escalate_operational";
    summary = `High priority: "${title}" shows a severe conversion or performance regression and requires human review.`;
  } else if (classification === "benign_variance") {
    outcomeKind = "no_action_required";
    summary = `"${title}" appears consistent with routine variance; no change recommended.`;
  } else {
    outcomeKind = "continue_monitoring";
    summary = `"${title}" requires additional confirmation before proposing changes; continue monitoring.`;
  }

  const uncertaintyNotes = [
    "Produced by deterministic fallback without live System 2 reasoning.",
    ...(opts?.reason ? [`Fallback reason: ${opts.reason}`] : []),
  ];

  return OcpSystem2ResultSchema.parse({
    id: opts?.id ?? `s2_fallback_${input.investigationId}_${now.getTime()}`,
    investigationId: input.investigationId,
    orgId: input.orgId,
    epistemicKind: "model_interpretation",
    provider: "deterministic_fallback",
    model: "deterministic-v1",
    outcomeKind,
    summary: summary.slice(0, 4000),
    evidenceCitations: input.researchRecordIds?.length ? [...input.researchRecordIds] : [],
    hypotheses: hasInsufficientEvidence
      ? ["Additional instrumentation or larger sample size is required before forming a causal hypothesis."]
      : ["Observed pattern should be verified by human review against recent changes."],
    uncertaintyNotes,
    dataLimitations: [...input.dataLimitations],
    recommendations: [],
    researchUsed: (input.researchSources?.length ?? 0) > 0,
    researchRecordIds: [...(input.researchRecordIds ?? [])],
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostMicroUsd: 0,
    latencyMs: 0,
    cached: false,
    createdAt: now.toISOString(),
  });
}

function flattenResearchSources(
  records: readonly OcpResearchRecord[] | undefined,
): { sources: OcpResearchSourceItem[]; recordIds: string[] } {
  if (!records || records.length === 0) return { sources: [], recordIds: [] };
  const sources: OcpResearchSourceItem[] = [];
  const recordIds: string[] = [];
  for (const rec of records) {
    recordIds.push(rec.id);
    for (const item of rec.sources) {
      sources.push(item);
    }
  }
  return { sources, recordIds };
}

/**
 * Orchestrate a cached, budget-governed System 2 deep analysis run for an
 * existing OCP investigation.
 */
export async function runSystem2Investigation(
  deps: OcpHostDeps,
  orgId: string,
  investigationId: string,
  opts: RunSystem2InvestigationOptions = {},
): Promise<RunSystem2InvestigationOutcome> {
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const now = opts.now ?? clock.now();
  const day = utcDay(now);

  const investigation = await deps.storage.getInvestigationById(orgId, investigationId);
  if (!investigation) {
    throw new Error(`Investigation not found: ${investigationId}`);
  }

  const dataLimitations = safeParseJson<string[]>(investigation.dataLimitationsJson, []);
  const affectedBusinessIds = safeParseJson<string[]>(investigation.affectedBusinessIdsJson, []);
  const primaryBusinessId = affectedBusinessIds[0] ?? "";
  const { sources: researchSources, recordIds: researchRecordIds } = flattenResearchSources(
    opts.researchRecords,
  );

  const promptInput: OcpSystem2PromptInput = {
    orgId,
    investigationId,
    investigation: {
      id: investigation.id,
      title: investigation.title,
      summary: investigation.summary,
      priorityScore: investigation.priorityScore,
      affectedBusinessIds,
      supportingMetrics: safeParseJson<unknown[]>(investigation.supportingMetricsJson, []),
      observationPeriod: safeParseJson<Record<string, unknown>>(
        investigation.observationPeriodJson,
        {},
      ),
      relevantBlueprintContent: safeParseJson<Record<string, unknown>>(
        investigation.relevantBlueprintContentJson,
        {},
      ),
      relevantBusinessObjectives: safeParseJson<string[]>(
        investigation.relevantBusinessObjectivesJson,
        [],
      ),
      suggestedQuestions: safeParseJson<string[]>(investigation.suggestedQuestionsJson, []),
      system1Classification: investigation.system1Classification,
    },
    businessContext: opts.businessContext ?? null,
    blueprintSummary: opts.blueprintSummary ?? null,
    portfolioContext: opts.portfolioContext ?? null,
    knowledgeEntries: opts.knowledgeEntries ?? [],
    researchSources,
    researchRecordIds,
    dataLimitations,
  };

  const providerName = deps.system2?.name ?? "deterministic_fallback";
  const modelName = deps.system2?.model ?? "deterministic-v1";
  const inputHash = await sha256Hex(
    canonicalJsonStringify({
      provider: providerName,
      model: modelName,
      promptInput,
    }),
  );

  // 1. Check cache by deterministic inputHash (zero repeat model calls on unchanged input)
  if (!opts.force) {
    const cachedRun = await deps.storage.getSystem2RunByInputHash(orgId, inputHash);
    if (cachedRun) {
      const parsed = OcpSystem2ResultSchema.safeParse(
        safeParseJson<unknown>(cachedRun.resultJson, null),
      );
      if (parsed.success) {
        await deps.storage.incrementInferenceUsage(
          { id: ids.newId(), orgId, businessId: primaryBusinessId, day },
          { cacheHits: 1 },
          now,
        );
        return {
          result: { ...parsed.data, cached: true },
          source: "cache",
          run: cachedRun,
        };
      }
    }
  }

  // 2. Determine whether provider is configured & within daily budget
  const budget = {
    dailyModelCallLimit:
      opts.budget?.dailyModelCallLimit ?? DEFAULT_SYSTEM2_BUDGET.dailyModelCallLimit,
    dailyTokenLimit: opts.budget?.dailyTokenLimit ?? DEFAULT_SYSTEM2_BUDGET.dailyTokenLimit,
    dailyCostMicroUsdLimit:
      opts.budget?.dailyCostMicroUsdLimit ?? DEFAULT_SYSTEM2_BUDGET.dailyCostMicroUsdLimit,
  };

  let source: System2RunSource;
  let result: OcpSystem2Result;
  let tokensIn = 0;
  let tokensOut = 0;
  let estimatedCostMicroUsd = 0;
  let latencyMs = 0;
  let errorMessage: string | undefined;

  if (!deps.system2) {
    source = "fallback";
    result = runDeterministicSystem2Fallback(promptInput, {
      id: ids.newId(),
      reason: "No System 2 provider configured.",
      now,
    });
    await deps.storage.incrementInferenceUsage(
      { id: ids.newId(), orgId, businessId: primaryBusinessId, day },
      { fallbackCalls: 1 },
      now,
    );
  } else {
    const usageRows = await deps.storage.listInferenceUsage(orgId, { sinceDay: day });
    const todayRows = usageRows.filter((r) => r.day === day);
    const totalCalls = todayRows.reduce((s, r) => s + r.modelCalls, 0);
    const totalTokens = todayRows.reduce((s, r) => s + r.tokensUsed, 0);
    const totalCost = todayRows.reduce((s, r) => s + r.estimatedCostMicroUsd, 0);

    const budgetExceeded =
      totalCalls >= budget.dailyModelCallLimit ||
      totalTokens >= budget.dailyTokenLimit ||
      totalCost >= budget.dailyCostMicroUsdLimit;

    if (budgetExceeded) {
      source = "budget_blocked";
      result = runDeterministicSystem2Fallback(promptInput, {
        id: ids.newId(),
        reason: "Daily inference budget reached.",
        now,
      });
      await deps.storage.incrementInferenceUsage(
        { id: ids.newId(), orgId, businessId: primaryBusinessId, day },
        { budgetBlockedCalls: 1 },
        now,
      );
    } else {
      try {
        const providerOut = await deps.system2.analyze(promptInput);
        const lockedRecs = providerOut.result.recommendations.map((rec) => ({
          ...rec,
          requiresHumanApproval: true as const,
        }));
        const validated = OcpSystem2ResultSchema.parse({
          ...providerOut.result,
          investigationId,
          orgId,
          epistemicKind: "model_interpretation",
          recommendations: lockedRecs,
          cached: false,
        });
        source = "model";
        result = validated;
        tokensIn = providerOut.tokensIn;
        tokensOut = providerOut.tokensOut;
        estimatedCostMicroUsd = providerOut.estimatedCostMicroUsd;
        latencyMs = providerOut.latencyMs;

        await deps.storage.incrementInferenceUsage(
          { id: ids.newId(), orgId, businessId: primaryBusinessId, day },
          {
            modelCalls: 1,
            tokensUsed: tokensIn + tokensOut,
            estimatedCostMicroUsd,
          },
          now,
        );
      } catch (err) {
        source = "fallback";
        errorMessage = err instanceof Error ? err.message : String(err);
        result = runDeterministicSystem2Fallback(promptInput, {
          id: ids.newId(),
          reason: errorMessage.slice(0, 240),
          now,
        });
        await deps.storage.incrementInferenceUsage(
          { id: ids.newId(), orgId, businessId: primaryBusinessId, day },
          { fallbackCalls: 1 },
          now,
        );
      }
    }
  }

  // 3. Persist System 2 run record
  const run: OcpSystem2RunStorageRecord = {
    id: result.id,
    orgId,
    investigationId,
    provider: result.provider,
    model: result.model,
    inputHash,
    outcomeKind: result.outcomeKind,
    resultJson: JSON.stringify(result),
    researchUsed: result.researchUsed,
    researchRecordIdsJson: JSON.stringify(result.researchRecordIds),
    tokensIn,
    tokensOut,
    estimatedCostMicroUsd,
    latencyMs,
    cached: false,
    createdAt: now,
  };
  await deps.storage.insertSystem2Run(run);

  // 4. Transition investigation status
  const nextStatus = result.recommendations.length > 0 ? "in_review" : "completed";
  await deps.storage.upsertInvestigation({
    ...investigation,
    status: nextStatus,
    updatedAt: now,
  });

  return {
    result,
    source,
    run,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}
