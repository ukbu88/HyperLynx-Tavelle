import { and, asc, desc, eq, gt, gte, inArray, lt, or, sql } from "drizzle-orm";
import {
  businesses,
  clientNotes,
  clients,
  ocpBlueprints,
  ocpBusinessClusters,
  ocpBusinessContexts,
  ocpBusinessKnowledge,
  ocpDailyAiAgentMetrics,
  ocpDailyCtaMetrics,
  ocpDailyCustomEvents,
  ocpDailyFormMetrics,
  ocpDailyGeoMetrics,
  ocpDailyIntentMetrics,
  ocpDailyMediaMetrics,
  ocpDailyNavigationMetrics,
  ocpDailyPageMetrics,
  ocpDailySectionMetrics,
  ocpDecisionExecutions,
  ocpDecisions,
  ocpDeployments,
  ocpEnvironments,
  ocpEventsRaw,
  ocpExperimentExposures,
  ocpExperiments,
  ocpHandshakeReplays,
  ocpHeatmapBuckets,
  ocpInferenceUsageDaily,
  ocpInvestigations,
  ocpLeadAttributions,
  ocpMonitoringConfigs,
  ocpMonitoringJobs,
  ocpOutcomeEvaluations,
  ocpPackages,
  ocpProviderConfigs,
  ocpResearchCache,
  ocpResearchRecords,
  ocpSessions,
  ocpSignalGroups,
  ocpSignals,
  ocpSystem1Cache,
  ocpSystem2Runs,
  opportunities,
  outreachMessages,
  pipelineStages,
  pipelines,
  repairRecords,
  websiteConnections,
  type TavelleDb,
} from "@tavelle/db";
import type {
  CapabilityKey,
  DeploymentEnv,
  EnvironmentKind,
  OcpCausalStrength,
  OcpDecisionStatus,
  OcpEvaluationMethodology,
  OcpEvaluationVerdict,
  OcpEventAuthority,
  OcpExecutionMode,
  OcpExperimentStatus,
  OcpGovernedActionType,
  OcpInvestigationStatus,
  OcpKnowledgeEpistemicStatus,
  OcpKnowledgeScope,
  OcpMonitoringCadence,
  OcpMonitoringJobStatus,
  OcpProviderMode,
  OcpResearchTopic,
  OcpSignalCategory,
  OcpSignalDirection,
  OcpSignalLifecycleStatus,
  OcpSignalScopeKind,
  OcpSignalSeverity,
  OcpSystem1Classification,
  OcpSystem2OutcomeKind,
  PlatformKind,
} from "@hyperlynx/ocp-contracts";
import {
  createAesGcmSecretManager,
  createOcpHost,
  type OcpCommercialOutcome,
  type OcpCommercialOutcomesAdapter,
  type OcpEnvironmentRecord,
  type OcpHost,
  type OcpLeadAttributionRecord,
  type OcpStorageAdapter,
} from "@hyperlynx/ocp-host";
import type {
  OcpBusinessClusterRecord,
  OcpBusinessKnowledgeStorageRecord,
  OcpDecisionExecutionStorageRecord,
  OcpDecisionStorageRecord,
  OcpExperimentExposureStorageRecord,
  OcpExperimentStorageRecord,
  OcpInferenceUsageDailyRecord,
  OcpInvestigationStorageRecord,
  OcpMonitoringConfigRecord,
  OcpMonitoringJobStorageRecord,
  OcpOutcomeEvaluationStorageRecord,
  OcpProviderConfigStorageRecord,
  OcpResearchCacheRecord,
  OcpResearchStorageRecord,
  OcpSignalGroupStorageRecord,
  OcpSignalStorageRecord,
  OcpSystem1CacheRecord,
  OcpSystem2RunStorageRecord,
} from "@hyperlynx/ocp-host/adapters";
import { createTavilyResearchProvider, toResearchProviderRef } from "@hyperlynx/ocp-host/research/tavily";
import { createJevSystem1Provider } from "@hyperlynx/ocp-host/system1";
import { createGeminiSystem2Provider } from "@hyperlynx/ocp-host/system2";
import type { Env } from "../../env.js";
import { newId, newToken } from "../../lib/ids.js";
import { connectorEncryptionKey } from "../../modules/publishing/service.js";

function toEnvRecord(row: typeof ocpEnvironments.$inferSelect): OcpEnvironmentRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    appId: row.appId,
    name: row.name,
    kind: row.kind as EnvironmentKind,
    platform: row.platform as PlatformKind,
    environment: row.environment as DeploymentEnv,
    origin: row.origin,
    siteKey: row.siteKey,
    ingestKey: row.ingestKey ?? null,
    handshakeSecretCiphertext: row.handshakeSecretCiphertext ?? null,
    handshakeSecretPrefix: row.handshakeSecretPrefix ?? null,
    strictOrigin: row.strictOrigin !== false,
    connectionId: row.connectionId ?? null,
    appVersion: row.appVersion,
    sdkVersion: row.sdkVersion,
    protocolVersion: row.protocolVersion,
    capabilitiesJson: row.capabilitiesJson,
    privacyConfigJson: row.privacyConfigJson,
    manifestJson: row.manifestJson ?? null,
    retentionDays: row.retentionDays,
    status: row.status as "active" | "disabled",
    healthStatus: row.healthStatus as "pending" | "healthy" | "degraded" | "offline",
    lastHandshakeAt: row.lastHandshakeAt ?? null,
    lastEventAt: row.lastEventAt ?? null,
    lastError: row.lastError ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mergeCountMapJson(rawJson: string | null | undefined, keys: readonly string[]): string {
  if (keys.length === 0) return rawJson ?? "{}";
  let map: Record<string, number> = {};
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        map = parsed as Record<string, number>;
      }
    } catch {
      map = {};
    }
  }
  for (const key of keys) {
    if (!key) continue;
    map[key] = (typeof map[key] === "number" ? map[key] : 0) + 1;
  }
  return JSON.stringify(map);
}

function toClusterRecord(row: typeof ocpBusinessClusters.$inferSelect): OcpBusinessClusterRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    name: row.name,
    slug: row.slug,
    description: row.description ?? null,
    criteriaJson: row.criteriaJson,
    minCohortSize: row.minCohortSize,
    enabled: Boolean(row.enabled),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toMonitoringConfigRecord(
  row: typeof ocpMonitoringConfigs.$inferSelect,
): OcpMonitoringConfigRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    scopeKind: row.scopeKind as OcpSignalScopeKind,
    scopeTargetId: row.scopeTargetId,
    enabled: Boolean(row.enabled),
    cadencesJson: row.cadencesJson,
    notificationPolicyJson: row.notificationPolicyJson,
    budgetJson: row.budgetJson,
    updatedBy: row.updatedBy ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toSignalRecord(row: typeof ocpSignals.$inferSelect): OcpSignalStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    scopeKind: row.scopeKind as OcpSignalScopeKind,
    scopeTargetId: row.scopeTargetId,
    businessId: row.businessId ?? null,
    environmentId: row.environmentId ?? null,
    clusterId: row.clusterId ?? null,
    signalCode: row.signalCode,
    fingerprint: row.fingerprint,
    evidenceHash: row.evidenceHash,
    category: row.category as OcpSignalCategory,
    direction: row.direction as OcpSignalDirection,
    severity: row.severity as OcpSignalSeverity,
    status: row.status as OcpSignalLifecycleStatus,
    priorityScore: Number(row.priorityScore),
    commercialRelevance: Number(row.commercialRelevance),
    confidence: Number(row.confidence),
    urgency: Number(row.urgency),
    estimatedImpact: Number(row.estimatedImpact),
    humanEffortRequired: Number(row.humanEffortRequired),
    title: row.title,
    summary: row.summary,
    observationWindowJson: row.observationWindowJson,
    evidenceJson: row.evidenceJson,
    dataQualityJson: row.dataQualityJson,
    groupId: row.groupId ?? null,
    isNewIssue: Boolean(row.isNewIssue),
    investigationEligible: Boolean(row.investigationEligible),
    system1SummaryJson: row.system1SummaryJson ?? null,
    dismissalReason: row.dismissalReason ?? null,
    suppressionReason: row.suppressionReason ?? null,
    snoozedUntil: row.snoozedUntil ?? null,
    occurrenceCount: row.occurrenceCount,
    materialChangeCount: row.materialChangeCount,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    resolvedAt: row.resolvedAt ?? null,
    updatedAt: row.updatedAt,
  };
}

function toSignalGroupRecord(
  row: typeof ocpSignalGroups.$inferSelect,
): OcpSignalGroupStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    groupKey: row.groupKey,
    title: row.title,
    summary: row.summary,
    category: row.category as OcpSignalCategory,
    severity: row.severity as OcpSignalSeverity,
    priorityScore: Number(row.priorityScore),
    affectedBusinessIdsJson: row.affectedBusinessIdsJson,
    affectedBusinessNamesJson: row.affectedBusinessNamesJson,
    signalIdsJson: row.signalIdsJson,
    memberCount: row.memberCount,
    status: row.status as OcpSignalLifecycleStatus,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    updatedAt: row.updatedAt,
  };
}

function toInvestigationRecord(
  row: typeof ocpInvestigations.$inferSelect,
): OcpInvestigationStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    triggeringSignalId: row.triggeringSignalId ?? null,
    groupId: row.groupId ?? null,
    status: row.status as OcpInvestigationStatus,
    priorityScore: Number(row.priorityScore),
    title: row.title,
    summary: row.summary,
    affectedBusinessIdsJson: row.affectedBusinessIdsJson,
    affectedWebsiteIdsJson: row.affectedWebsiteIdsJson,
    supportingMetricsJson: row.supportingMetricsJson,
    observationPeriodJson: row.observationPeriodJson,
    relevantBlueprintContentJson: row.relevantBlueprintContentJson,
    relevantBusinessObjectivesJson: row.relevantBusinessObjectivesJson,
    dataLimitationsJson: row.dataLimitationsJson,
    relatedFindingIdsJson: row.relatedFindingIdsJson,
    suggestedQuestionsJson: row.suggestedQuestionsJson,
    externalResearchUseful: Boolean(row.externalResearchUseful),
    externalResearchTopicsJson: row.externalResearchTopicsJson,
    recommendedSystem2Provider: row.recommendedSystem2Provider,
    system1Classification: (row.system1Classification as OcpSystem1Classification | null) ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toMonitoringJobRecord(
  row: typeof ocpMonitoringJobs.$inferSelect,
): OcpMonitoringJobStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    dedupeKey: row.dedupeKey,
    scopeKind: row.scopeKind as OcpSignalScopeKind,
    scopeTargetId: row.scopeTargetId,
    cadence: row.cadence as OcpMonitoringCadence,
    status: row.status as OcpMonitoringJobStatus,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextRetryAt: row.nextRetryAt ?? null,
    checkpointJson: row.checkpointJson,
    checksRun: row.checksRun,
    signalsDetected: row.signalsDetected,
    modelCalls: row.modelCalls,
    cacheHits: row.cacheHits,
    deterministicSkips: row.deterministicSkips,
    errorMessage: row.errorMessage ?? null,
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toSystem1CacheRecord(
  row: typeof ocpSystem1Cache.$inferSelect,
): OcpSystem1CacheRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    evidenceHash: row.evidenceHash,
    provider: row.provider,
    model: row.model,
    assessmentJson: row.assessmentJson,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
}

function toInferenceUsageRecord(
  row: typeof ocpInferenceUsageDaily.$inferSelect,
): OcpInferenceUsageDailyRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    day: row.day,
    modelCalls: row.modelCalls,
    cacheHits: row.cacheHits,
    deterministicSkips: row.deterministicSkips,
    fallbackCalls: row.fallbackCalls,
    budgetBlockedCalls: row.budgetBlockedCalls,
    tokensUsed: row.tokensUsed,
    estimatedCostMicroUsd: row.estimatedCostMicroUsd,
    updatedAt: row.updatedAt,
  };
}

function toResearchCacheRecord(
  row: typeof ocpResearchCache.$inferSelect,
): OcpResearchCacheRecord {
  return {
    queryHash: row.queryHash,
    sanitizedQuery: row.sanitizedQuery,
    topic: row.topic as OcpResearchTopic,
    sourcesJson: row.sourcesJson,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
}

function toResearchStorageRecord(
  row: typeof ocpResearchRecords.$inferSelect,
): OcpResearchStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId ?? null,
    investigationId: row.investigationId ?? null,
    provider: row.provider,
    queryHash: row.queryHash,
    sanitizedQuery: row.sanitizedQuery,
    topic: row.topic as OcpResearchTopic,
    searchDepth: row.searchDepth as "basic" | "advanced",
    sourcesJson: row.sourcesJson,
    cacheHit: Boolean(row.cacheHit),
    latencyMs: row.latencyMs,
    estimatedCostMicroUsd: row.estimatedCostMicroUsd,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
}

function toSystem2RunRecord(
  row: typeof ocpSystem2Runs.$inferSelect,
): OcpSystem2RunStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    investigationId: row.investigationId,
    provider: row.provider,
    model: row.model,
    inputHash: row.inputHash,
    outcomeKind: row.outcomeKind as OcpSystem2OutcomeKind,
    resultJson: row.resultJson,
    researchUsed: Boolean(row.researchUsed),
    researchRecordIdsJson: row.researchRecordIdsJson,
    tokensIn: row.tokensIn,
    tokensOut: row.tokensOut,
    estimatedCostMicroUsd: row.estimatedCostMicroUsd,
    latencyMs: row.latencyMs,
    cached: Boolean(row.cached),
    createdAt: row.createdAt,
  };
}

function toDecisionRecord(
  row: typeof ocpDecisions.$inferSelect,
): OcpDecisionStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    environmentId: row.environmentId ?? null,
    investigationId: row.investigationId ?? null,
    system2RunId: row.system2RunId ?? null,
    title: row.title,
    summary: row.summary,
    status: row.status as OcpDecisionStatus,
    actionType: row.actionType as OcpGovernedActionType,
    targetId: row.targetId ?? null,
    proposedPayloadJson: row.proposedPayloadJson,
    executionScope: row.executionScope,
    actionRevisionHash: row.actionRevisionHash,
    approvedRevisionHash: row.approvedRevisionHash ?? null,
    approvedBy: row.approvedBy ?? null,
    approvedAt: row.approvedAt ?? null,
    approvalExpiresAt: row.approvalExpiresAt ?? null,
    requiredPermissionsJson: row.requiredPermissionsJson,
    evidenceCitationsJson: row.evidenceCitationsJson,
    hypothesis: row.hypothesis,
    expectedBenefit: row.expectedBenefit,
    uncertainty: row.uncertainty,
    potentialDrawbacksJson: row.potentialDrawbacksJson,
    baselineMetricsJson: row.baselineMetricsJson,
    successMetricsJson: row.successMetricsJson,
    guardrailMetricsJson: row.guardrailMetricsJson,
    rollbackPolicyJson: row.rollbackPolicyJson,
    scheduledFor: row.scheduledFor ?? null,
    supersededByDecisionId: row.supersededByDecisionId ?? null,
    auditLogJson: row.auditLogJson,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toDecisionExecutionRecord(
  row: typeof ocpDecisionExecutions.$inferSelect,
): OcpDecisionExecutionStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    decisionId: row.decisionId,
    actionRevisionHash: row.actionRevisionHash,
    idempotencyKey: row.idempotencyKey,
    actionType: row.actionType as OcpGovernedActionType,
    adapterName: row.adapterName,
    executionMode: row.executionMode as OcpExecutionMode,
    status: row.status as "completed" | "failed" | "rolled_back",
    preflightChecksJson: row.preflightChecksJson,
    resultSummary: row.resultSummary,
    rollbackSnapshotJson: row.rollbackSnapshotJson ?? null,
    errorMessage: row.errorMessage ?? null,
    executedBy: row.executedBy,
    executedAt: row.executedAt,
    rolledBackAt: row.rolledBackAt ?? null,
    rollbackReason: row.rollbackReason ?? null,
  };
}

function toExperimentRecord(
  row: typeof ocpExperiments.$inferSelect,
): OcpExperimentStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    environmentId: row.environmentId ?? null,
    decisionId: row.decisionId ?? null,
    name: row.name,
    hypothesis: row.hypothesis,
    status: row.status as OcpExperimentStatus,
    controlVariant: row.controlVariant,
    treatmentVariantsJson: row.treatmentVariantsJson,
    allocationJson: row.allocationJson,
    primaryMetric: row.primaryMetric,
    guardrailMetricsJson: row.guardrailMetricsJson,
    minSamplePerVariant: row.minSamplePerVariant,
    minDurationDays: row.minDurationDays,
    evaluationWindowDays: row.evaluationWindowDays,
    alpha: Number(row.alpha),
    baselineMetricsJson: row.baselineMetricsJson,
    latestStatsJson: row.latestStatsJson ?? null,
    startedAt: row.startedAt ?? null,
    endedAt: row.endedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toExperimentExposureRecord(
  row: typeof ocpExperimentExposures.$inferSelect,
): OcpExperimentExposureStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    experimentId: row.experimentId,
    sessionKey: row.sessionKey,
    variant: row.variant,
    converted: Boolean(row.converted),
    exposedAt: row.exposedAt,
    convertedAt: row.convertedAt ?? null,
  };
}

function toOutcomeEvaluationRecord(
  row: typeof ocpOutcomeEvaluations.$inferSelect,
): OcpOutcomeEvaluationStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    decisionId: row.decisionId,
    experimentId: row.experimentId ?? null,
    windowDays: row.windowDays,
    methodology: row.methodology as OcpEvaluationMethodology,
    causalStrength: row.causalStrength as OcpCausalStrength,
    verdict: row.verdict as OcpEvaluationVerdict,
    summary: row.summary,
    beforeMetricsJson: row.beforeMetricsJson,
    afterMetricsJson: row.afterMetricsJson,
    deltasJson: row.deltasJson,
    statsJson: row.statsJson ?? null,
    confoundNotesJson: row.confoundNotesJson,
    delayedOutcomesPending: Boolean(row.delayedOutcomesPending),
    unexpectedNegativeEffectsJson: row.unexpectedNegativeEffectsJson,
    reproducibleInputsJson: row.reproducibleInputsJson,
    evaluatedAt: row.evaluatedAt,
  };
}

function toBusinessKnowledgeRecord(
  row: typeof ocpBusinessKnowledge.$inferSelect,
): OcpBusinessKnowledgeStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId ?? null,
    scope: row.scope as OcpKnowledgeScope,
    epistemicStatus: row.epistemicStatus as OcpKnowledgeEpistemicStatus,
    title: row.title,
    summary: row.summary,
    hypothesis: row.hypothesis ?? null,
    decisionId: row.decisionId ?? null,
    evaluationId: row.evaluationId ?? null,
    evidenceQuality: row.evidenceQuality,
    limitationsJson: row.limitationsJson,
    applicableIndustry: row.applicableIndustry ?? null,
    applicableWorkflow: row.applicableWorkflow ?? null,
    supersededByKnowledgeId: row.supersededByKnowledgeId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toProviderConfigRecord(
  row: typeof ocpProviderConfigs.$inferSelect,
): OcpProviderConfigStorageRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    provider: row.provider as "jev" | "gemini" | "tavily",
    mode: row.mode as OcpProviderMode,
    model: row.model ?? null,
    dailyCallLimit: row.dailyCallLimit,
    dailyTokenLimit: row.dailyTokenLimit,
    dailyCostMicroUsdLimit: row.dailyCostMicroUsdLimit,
    timeoutMs: row.timeoutMs,
    cacheTtlMinutes: row.cacheTtlMinutes,
    updatedBy: row.updatedBy ?? null,
    updatedAt: row.updatedAt,
  };
}

/**
 * Cloudflare D1 / Drizzle implementation of `@hyperlynx/ocp-host`'s `OcpStorageAdapter`.
 */
export function createD1OcpStorageAdapter(db: TavelleDb): OcpStorageAdapter {
  return {
    async upsertPackages(packages, now) {
      for (const pkg of packages) {
        await db
          .insert(ocpPackages)
          .values({
            id: `pkg_${pkg.name.replace(/[^a-z0-9]+/gi, "_")}`,
            name: pkg.name,
            platform: pkg.platform,
            version: pkg.version,
            protocolVersion: pkg.protocolVersion,
            description: pkg.description,
            capabilitiesJson: JSON.stringify(pkg.capabilities),
            compatibilityJson: JSON.stringify(pkg.compatibility),
            docsPath: pkg.docsPath ?? null,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: ocpPackages.name,
            set: {
              version: pkg.version,
              protocolVersion: pkg.protocolVersion,
              description: pkg.description,
              capabilitiesJson: JSON.stringify(pkg.capabilities),
              compatibilityJson: JSON.stringify(pkg.compatibility),
              docsPath: pkg.docsPath ?? null,
              updatedAt: now,
            },
          });
      }
    },

    async listPackages() {
      const rows = await db.select().from(ocpPackages).orderBy(asc(ocpPackages.name)).all();
      return rows.map((p) => ({
        name: p.name,
        platform: p.platform as PlatformKind,
        version: p.version,
        protocolVersion: p.protocolVersion,
        description: p.description,
        capabilities: parseJsonArray<CapabilityKey>(p.capabilitiesJson),
        compatibility: (() => {
          try {
            return JSON.parse(p.compatibilityJson) as Record<string, string>;
          } catch {
            return {};
          }
        })(),
        ...(p.docsPath ? { docsPath: p.docsPath } : {}),
      }));
    },

    async listBusinessLabels(opts) {
      if (opts.scope === "platform" || !opts.orgId) {
        return db.select({ id: businesses.id, name: businesses.name }).from(businesses).all();
      }
      return db
        .select({ id: businesses.id, name: businesses.name })
        .from(businesses)
        .where(eq(businesses.orgId, opts.orgId))
        .all();
    },

    async listEnvironments(opts) {
      if (opts.scope === "business" && opts.orgId && opts.businessId) {
        const rows = await db
          .select()
          .from(ocpEnvironments)
          .where(
            and(
              eq(ocpEnvironments.orgId, opts.orgId),
              eq(ocpEnvironments.businessId, opts.businessId),
            ),
          )
          .orderBy(asc(ocpEnvironments.name), asc(ocpEnvironments.environment))
          .all();
        return rows.map(toEnvRecord);
      }
      if (opts.scope === "org" && opts.orgId) {
        const rows = await db
          .select()
          .from(ocpEnvironments)
          .where(eq(ocpEnvironments.orgId, opts.orgId))
          .orderBy(asc(ocpEnvironments.name))
          .all();
        return rows.map(toEnvRecord);
      }
      const rows = await db.select().from(ocpEnvironments).orderBy(asc(ocpEnvironments.name)).all();
      return rows.map(toEnvRecord);
    },

    async listActiveEnvironments() {
      const rows = await db
        .select()
        .from(ocpEnvironments)
        .where(eq(ocpEnvironments.status, "active"))
        .all();
      return rows.map(toEnvRecord);
    },

    async getEnvironmentById(scope, envId) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.id, envId),
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getEnvironmentByIngestKey(ingestKey) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(and(eq(ocpEnvironments.ingestKey, ingestKey), eq(ocpEnvironments.status, "active")))
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getEnvironmentBySiteKey(scope, siteKey) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
            eq(ocpEnvironments.siteKey, siteKey),
            eq(ocpEnvironments.status, "active"),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getFirstActiveEnvironment(scope) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
            eq(ocpEnvironments.status, "active"),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getEnvironmentByAppEnv(scope, appId, environment) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
            eq(ocpEnvironments.appId, appId),
            eq(ocpEnvironments.environment, environment),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async insertEnvironment(record) {
      await db.insert(ocpEnvironments).values({
        id: record.id,
        orgId: record.orgId,
        businessId: record.businessId,
        appId: record.appId,
        name: record.name,
        kind: record.kind,
        platform: record.platform,
        environment: record.environment,
        origin: record.origin,
        siteKey: record.siteKey,
        ingestKey: record.ingestKey,
        handshakeSecretCiphertext: record.handshakeSecretCiphertext,
        handshakeSecretPrefix: record.handshakeSecretPrefix,
        strictOrigin: record.strictOrigin,
        connectionId: record.connectionId,
        appVersion: record.appVersion,
        sdkVersion: record.sdkVersion,
        protocolVersion: record.protocolVersion,
        capabilitiesJson: record.capabilitiesJson,
        privacyConfigJson: record.privacyConfigJson,
        manifestJson: record.manifestJson,
        retentionDays: record.retentionDays,
        status: record.status,
        healthStatus: record.healthStatus,
        lastHandshakeAt: record.lastHandshakeAt,
        lastEventAt: record.lastEventAt,
        lastError: record.lastError,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });
    },

    async updateEnvironment(envId, patch) {
      await db
        .update(ocpEnvironments)
        .set({
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
          ...(patch.platform !== undefined ? { platform: patch.platform } : {}),
          ...(patch.origin !== undefined ? { origin: patch.origin } : {}),
          ...(patch.ingestKey !== undefined ? { ingestKey: patch.ingestKey } : {}),
          ...(patch.handshakeSecretCiphertext !== undefined
            ? { handshakeSecretCiphertext: patch.handshakeSecretCiphertext }
            : {}),
          ...(patch.handshakeSecretPrefix !== undefined
            ? { handshakeSecretPrefix: patch.handshakeSecretPrefix }
            : {}),
          ...(patch.strictOrigin !== undefined ? { strictOrigin: patch.strictOrigin } : {}),
          ...(patch.connectionId !== undefined ? { connectionId: patch.connectionId } : {}),
          ...(patch.appVersion !== undefined ? { appVersion: patch.appVersion } : {}),
          ...(patch.sdkVersion !== undefined ? { sdkVersion: patch.sdkVersion } : {}),
          ...(patch.protocolVersion !== undefined ? { protocolVersion: patch.protocolVersion } : {}),
          ...(patch.capabilitiesJson !== undefined ? { capabilitiesJson: patch.capabilitiesJson } : {}),
          ...(patch.privacyConfigJson !== undefined ? { privacyConfigJson: patch.privacyConfigJson } : {}),
          ...(patch.manifestJson !== undefined ? { manifestJson: patch.manifestJson } : {}),
          ...(patch.retentionDays !== undefined ? { retentionDays: patch.retentionDays } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.healthStatus !== undefined ? { healthStatus: patch.healthStatus } : {}),
          ...(patch.lastHandshakeAt !== undefined ? { lastHandshakeAt: patch.lastHandshakeAt } : {}),
          ...(patch.lastEventAt !== undefined ? { lastEventAt: patch.lastEventAt } : {}),
          ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
          ...(patch.updatedAt !== undefined ? { updatedAt: patch.updatedAt } : {}),
        })
        .where(eq(ocpEnvironments.id, envId));
    },

    async purgeEnvironmentData(envId, scope, now) {
      await db.delete(ocpEventsRaw).where(eq(ocpEventsRaw.environmentId, envId));
      if (scope === "all") {
        await Promise.all([
          db.delete(ocpSessions).where(eq(ocpSessions.environmentId, envId)),
          db.delete(ocpDailyPageMetrics).where(eq(ocpDailyPageMetrics.environmentId, envId)),
          db.delete(ocpDailySectionMetrics).where(eq(ocpDailySectionMetrics.environmentId, envId)),
          db.delete(ocpHeatmapBuckets).where(eq(ocpHeatmapBuckets.environmentId, envId)),
          db.delete(ocpDailyAiAgentMetrics).where(eq(ocpDailyAiAgentMetrics.environmentId, envId)),
          db.delete(ocpDailyCustomEvents).where(eq(ocpDailyCustomEvents.environmentId, envId)),
          db.delete(ocpDailyIntentMetrics).where(eq(ocpDailyIntentMetrics.environmentId, envId)),
          db.delete(ocpDailyFormMetrics).where(eq(ocpDailyFormMetrics.environmentId, envId)),
          db.delete(ocpDailyCtaMetrics).where(eq(ocpDailyCtaMetrics.environmentId, envId)),
          db.delete(ocpDailyMediaMetrics).where(eq(ocpDailyMediaMetrics.environmentId, envId)),
          db.delete(ocpDailyNavigationMetrics).where(eq(ocpDailyNavigationMetrics.environmentId, envId)),
        ]);
        await db
          .update(ocpEnvironments)
          .set({
            lastEventAt: null,
            healthStatus: "pending",
            lastError: null,
            updatedAt: now,
          })
          .where(eq(ocpEnvironments.id, envId));
      }
    },

    async listActiveConnectorCredentials() {
      const rows = await db
        .select({
          id: websiteConnections.id,
          orgId: websiteConnections.orgId,
          businessId: websiteConnections.businessId,
          credentialCiphertext: websiteConnections.credentialCiphertext,
          status: websiteConnections.status,
        })
        .from(websiteConnections)
        .where(eq(websiteConnections.status, "active"))
        .all();
      return rows;
    },

    async reserveHandshakeReplay(record) {
      const inserted = await db
        .insert(ocpHandshakeReplays)
        .values({
          replayKey: record.replayKey,
          environmentId: record.environmentId,
          credentialScope: record.credentialScope,
          expiresAt: record.expiresAt,
          createdAt: record.createdAt,
        })
        .onConflictDoNothing()
        .returning({ replayKey: ocpHandshakeReplays.replayKey })
        .get();
      return Boolean(inserted);
    },

    async pruneExpiredHandshakeReplays(cutoff) {
      const removed = await db
        .delete(ocpHandshakeReplays)
        .where(lt(ocpHandshakeReplays.expiresAt, cutoff))
        .returning({ replayKey: ocpHandshakeReplays.replayKey })
        .all();
      return removed.length;
    },

    async getLatestDeployment(environmentId, opts) {
      const row = await db
        .select()
        .from(ocpDeployments)
        .where(
          opts?.appVersion
            ? and(
                eq(ocpDeployments.environmentId, environmentId),
                eq(ocpDeployments.appVersion, opts.appVersion),
              )
            : eq(ocpDeployments.environmentId, environmentId),
        )
        .orderBy(desc(ocpDeployments.deployedAt))
        .limit(1)
        .get();
      return row ?? null;
    },

    async listDeployments(scope, limit) {
      return db
        .select()
        .from(ocpDeployments)
        .where(
          and(
            eq(ocpDeployments.orgId, scope.orgId),
            eq(ocpDeployments.businessId, scope.businessId),
          ),
        )
        .orderBy(desc(ocpDeployments.deployedAt))
        .limit(limit)
        .all();
    },

    async insertDeployment(record) {
      await db.insert(ocpDeployments).values(record);
    },

    async updateDeployment(deploymentId, patch) {
      await db
        .update(ocpDeployments)
        .set({
          ...(patch.blueprintId !== undefined ? { blueprintId: patch.blueprintId } : {}),
          ...(patch.blueprintHash !== undefined ? { blueprintHash: patch.blueprintHash } : {}),
        })
        .where(eq(ocpDeployments.id, deploymentId));
    },

    async getBlueprintByHash(environmentId, contentHash) {
      const row = await db
        .select()
        .from(ocpBlueprints)
        .where(
          and(
            eq(ocpBlueprints.environmentId, environmentId),
            eq(ocpBlueprints.contentHash, contentHash.toLowerCase()),
          ),
        )
        .get();
      return row ?? null;
    },

    async getBlueprintById(scope, blueprintId) {
      const row = await db
        .select()
        .from(ocpBlueprints)
        .where(
          and(
            eq(ocpBlueprints.id, blueprintId),
            eq(ocpBlueprints.orgId, scope.orgId),
            eq(ocpBlueprints.businessId, scope.businessId),
          ),
        )
        .get();
      return row ?? null;
    },

    async getLatestBlueprint(environmentId) {
      const row = await db
        .select()
        .from(ocpBlueprints)
        .where(eq(ocpBlueprints.environmentId, environmentId))
        .orderBy(desc(ocpBlueprints.createdAt))
        .limit(1)
        .get();
      return row ?? null;
    },

    async listBlueprints(scope, opts) {
      const conds = [
        eq(ocpBlueprints.orgId, scope.orgId),
        eq(ocpBlueprints.businessId, scope.businessId),
      ];
      if (opts?.environmentId) conds.push(eq(ocpBlueprints.environmentId, opts.environmentId));
      return db
        .select()
        .from(ocpBlueprints)
        .where(and(...conds))
        .orderBy(desc(ocpBlueprints.createdAt))
        .limit(opts?.limit ?? 50)
        .all();
    },

    async insertBlueprint(record) {
      await db
        .insert(ocpBlueprints)
        .values({ ...record, contentHash: record.contentHash.toLowerCase() })
        .onConflictDoNothing();
    },

    async insertRawEventIfAbsent(record) {
      const inserted = await db
        .insert(ocpEventsRaw)
        .values(record)
        .onConflictDoNothing()
        .returning({ id: ocpEventsRaw.id })
        .get();
      return Boolean(inserted);
    },

    async listRawErrors(scope, sinceDate) {
      const rows = await db
        .select()
        .from(ocpEventsRaw)
        .where(
          and(
            eq(ocpEventsRaw.orgId, scope.orgId),
            eq(ocpEventsRaw.businessId, scope.businessId),
            eq(ocpEventsRaw.eventType, "client_error"),
            gte(ocpEventsRaw.receivedAt, sinceDate),
          ),
        )
        .orderBy(desc(ocpEventsRaw.receivedAt))
        .all();
      return rows.map((r) => ({
        ...r,
        eventAuthority: r.eventAuthority as OcpEventAuthority,
      }));
    },

    async listRawEventsSummary(scope, sinceDate) {
      const row = await db
        .select({
          total: sql<number>`count(*)`,
          lateCount: sql<number>`coalesce(sum(case when ${ocpEventsRaw.isLate} = 1 then 1 else 0 end), 0)`,
        })
        .from(ocpEventsRaw)
        .where(
          and(
            eq(ocpEventsRaw.orgId, scope.orgId),
            eq(ocpEventsRaw.businessId, scope.businessId),
            gte(ocpEventsRaw.receivedAt, sinceDate),
          ),
        )
        .get();
      return {
        total: Number(row?.total ?? 0),
        lateCount: Number(row?.lateCount ?? 0),
      };
    },

    async pruneExpiredRawEvents(environmentId, cutoff) {
      const removed = await db
        .delete(ocpEventsRaw)
        .where(
          and(
            eq(ocpEventsRaw.environmentId, environmentId),
            lt(ocpEventsRaw.receivedAt, cutoff),
          ),
        )
        .returning({ id: ocpEventsRaw.id })
        .all();
      return removed.length;
    },

    async getSession(environmentId, sessionKey) {
      const row = await db
        .select()
        .from(ocpSessions)
        .where(
          and(
            eq(ocpSessions.environmentId, environmentId),
            eq(ocpSessions.sessionKey, sessionKey),
          ),
        )
        .get();
      return row ?? null;
    },

    async insertSession(record) {
      await db.insert(ocpSessions).values(record);
    },

    async updateSession(sessionId, patch) {
      await db
        .update(ocpSessions)
        .set({
          ...(patch.exitPath !== undefined ? { exitPath: patch.exitPath } : {}),
          ...(patch.pageCount !== undefined ? { pageCount: patch.pageCount } : {}),
          ...(patch.pageSequenceJson !== undefined ? { pageSequenceJson: patch.pageSequenceJson } : {}),
          ...(patch.countryCode !== undefined ? { countryCode: patch.countryCode } : {}),
          ...(patch.regionCode !== undefined ? { regionCode: patch.regionCode } : {}),
          ...(patch.regionName !== undefined ? { regionName: patch.regionName } : {}),
          ...(patch.city !== undefined ? { city: patch.city } : {}),
          ...(patch.postalCode !== undefined ? { postalCode: patch.postalCode } : {}),
          ...(patch.maxScrollPct !== undefined ? { maxScrollPct: patch.maxScrollPct } : {}),
          ...(patch.lastSectionId !== undefined ? { lastSectionId: patch.lastSectionId } : {}),
          ...(patch.intentCount !== undefined ? { intentCount: patch.intentCount } : {}),
          ...(patch.activeTimeMs !== undefined ? { activeTimeMs: patch.activeTimeMs } : {}),
          ...(patch.appVersion !== undefined ? { appVersion: patch.appVersion } : {}),
          ...(patch.deploymentId !== undefined ? { deploymentId: patch.deploymentId } : {}),
          ...(patch.eventsSummaryJson !== undefined ? { eventsSummaryJson: patch.eventsSummaryJson } : {}),
          ...(patch.experimentsJson !== undefined ? { experimentsJson: patch.experimentsJson } : {}),
          ...(patch.converted !== undefined ? { converted: patch.converted } : {}),
          ...(patch.lastSeenAt !== undefined ? { lastSeenAt: patch.lastSeenAt } : {}),
        })
        .where(eq(ocpSessions.id, sessionId));
    },

    async listSessions(scope, sinceDate, opts) {
      const conds = [
        eq(ocpSessions.orgId, scope.orgId),
        eq(ocpSessions.businessId, scope.businessId),
        gte(ocpSessions.startedAt, sinceDate),
      ];
      if (opts?.sourceChannel) conds.push(eq(ocpSessions.sourceChannel, opts.sourceChannel));
      const base = db.select().from(ocpSessions).where(and(...conds));
      return opts?.limit ? base.limit(opts.limit).all() : base.all();
    },

    async incrementDailyPageMetric(key, inc, now) {
      await db
        .insert(ocpDailyPageMetrics)
        .values({ ...key, ...inc, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            ocpDailyPageMetrics.environmentId,
            ocpDailyPageMetrics.day,
            ocpDailyPageMetrics.path,
            ocpDailyPageMetrics.deviceCategory,
            ocpDailyPageMetrics.sourceChannel,
          ],
          set: {
            pageviews: sql`${ocpDailyPageMetrics.pageviews} + ${inc.pageviews}`,
            sessions: sql`${ocpDailyPageMetrics.sessions} + ${inc.sessions}`,
            entries: sql`${ocpDailyPageMetrics.entries} + ${inc.entries}`,
            exits: sql`${ocpDailyPageMetrics.exits} + ${inc.exits}`,
            scroll25: sql`${ocpDailyPageMetrics.scroll25} + ${inc.scroll25}`,
            scroll50: sql`${ocpDailyPageMetrics.scroll50} + ${inc.scroll50}`,
            scroll75: sql`${ocpDailyPageMetrics.scroll75} + ${inc.scroll75}`,
            scroll100: sql`${ocpDailyPageMetrics.scroll100} + ${inc.scroll100}`,
            maxScrollSum: sql`${ocpDailyPageMetrics.maxScrollSum} + ${inc.maxScrollSum}`,
            callClicks: sql`${ocpDailyPageMetrics.callClicks} + ${inc.callClicks}`,
            whatsappClicks: sql`${ocpDailyPageMetrics.whatsappClicks} + ${inc.whatsappClicks}`,
            bookingClicks: sql`${ocpDailyPageMetrics.bookingClicks} + ${inc.bookingClicks}`,
            formStarts: sql`${ocpDailyPageMetrics.formStarts} + ${inc.formStarts}`,
            enquiries: sql`${ocpDailyPageMetrics.enquiries} + ${inc.enquiries}`,
            bookings: sql`${ocpDailyPageMetrics.bookings} + ${inc.bookings}`,
            lcpSumMs: sql`${ocpDailyPageMetrics.lcpSumMs} + ${inc.lcpSumMs}`,
            lcpCount: sql`${ocpDailyPageMetrics.lcpCount} + ${inc.lcpCount}`,
            inpSumMs: sql`${ocpDailyPageMetrics.inpSumMs} + ${inc.inpSumMs}`,
            inpCount: sql`${ocpDailyPageMetrics.inpCount} + ${inc.inpCount}`,
            clsSumMilli: sql`${ocpDailyPageMetrics.clsSumMilli} + ${inc.clsSumMilli}`,
            clsCount: sql`${ocpDailyPageMetrics.clsCount} + ${inc.clsCount}`,
            jsErrors: sql`${ocpDailyPageMetrics.jsErrors} + ${inc.jsErrors}`,
            failedRequests: sql`${ocpDailyPageMetrics.failedRequests} + ${inc.failedRequests}`,
            updatedAt: now,
          },
        });
    },

    async listDailyPageMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyPageMetrics)
        .where(
          and(
            eq(ocpDailyPageMetrics.orgId, scope.orgId),
            eq(ocpDailyPageMetrics.businessId, scope.businessId),
            gte(ocpDailyPageMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailySectionMetric(key, inc, now) {
      await db
        .insert(ocpDailySectionMetrics)
        .values({ ...key, ...inc, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            ocpDailySectionMetrics.environmentId,
            ocpDailySectionMetrics.day,
            ocpDailySectionMetrics.path,
            ocpDailySectionMetrics.sectionId,
            ocpDailySectionMetrics.deviceCategory,
          ],
          set: {
            impressions: sql`${ocpDailySectionMetrics.impressions} + ${inc.impressions}`,
            activeViewMsSum: sql`${ocpDailySectionMetrics.activeViewMsSum} + ${inc.activeViewMsSum}`,
            exitsAfter: sql`${ocpDailySectionMetrics.exitsAfter} + ${inc.exitsAfter}`,
            ctaClicks: sql`${ocpDailySectionMetrics.ctaClicks} + ${inc.ctaClicks}`,
            updatedAt: now,
          },
        });
    },

    async listDailySectionMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailySectionMetrics)
        .where(
          and(
            eq(ocpDailySectionMetrics.orgId, scope.orgId),
            eq(ocpDailySectionMetrics.businessId, scope.businessId),
            gte(ocpDailySectionMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyIntentMetric(key, now) {
      await db
        .insert(ocpDailyIntentMetrics)
        .values({ ...key, count: 1, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            ocpDailyIntentMetrics.environmentId,
            ocpDailyIntentMetrics.day,
            ocpDailyIntentMetrics.intentCategory,
            ocpDailyIntentMetrics.intentName,
            ocpDailyIntentMetrics.path,
            ocpDailyIntentMetrics.deviceCategory,
          ],
          set: {
            count: sql`${ocpDailyIntentMetrics.count} + 1`,
            updatedAt: now,
          },
        });
    },

    async listDailyIntentMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyIntentMetrics)
        .where(
          and(
            eq(ocpDailyIntentMetrics.orgId, scope.orgId),
            eq(ocpDailyIntentMetrics.businessId, scope.businessId),
            gte(ocpDailyIntentMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyCustomEvent(key, inc, maxDistinctPerDay, now) {
      const existing = await db
        .select({ id: ocpDailyCustomEvents.id })
        .from(ocpDailyCustomEvents)
        .where(
          and(
            eq(ocpDailyCustomEvents.environmentId, key.environmentId),
            eq(ocpDailyCustomEvents.day, key.day),
            eq(ocpDailyCustomEvents.eventName, key.eventName),
            eq(ocpDailyCustomEvents.path, key.path),
            eq(ocpDailyCustomEvents.deviceCategory, key.deviceCategory),
          ),
        )
        .get();
      if (existing) {
        await db
          .update(ocpDailyCustomEvents)
          .set({
            count: sql`${ocpDailyCustomEvents.count} + 1`,
            valueSum: sql`${ocpDailyCustomEvents.valueSum} + ${inc.valueInt}`,
            updatedAt: now,
          })
          .where(eq(ocpDailyCustomEvents.id, existing.id));
        return true;
      }

      const nameExists = await db
        .select({ id: ocpDailyCustomEvents.id })
        .from(ocpDailyCustomEvents)
        .where(
          and(
            eq(ocpDailyCustomEvents.environmentId, key.environmentId),
            eq(ocpDailyCustomEvents.day, key.day),
            eq(ocpDailyCustomEvents.eventName, key.eventName),
          ),
        )
        .limit(1)
        .get();

      if (!nameExists) {
        const countRow = await db
          .select({ cnt: sql<number>`count(distinct ${ocpDailyCustomEvents.eventName})` })
          .from(ocpDailyCustomEvents)
          .where(
            and(
              eq(ocpDailyCustomEvents.environmentId, key.environmentId),
              eq(ocpDailyCustomEvents.day, key.day),
            ),
          )
          .get();
        if (Number(countRow?.cnt ?? 0) >= maxDistinctPerDay) return false;
      }

      await db
        .insert(ocpDailyCustomEvents)
        .values({
          ...key,
          count: 1,
          valueSum: inc.valueInt,
          propsSampleJson: inc.propsSampleJson,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            ocpDailyCustomEvents.environmentId,
            ocpDailyCustomEvents.day,
            ocpDailyCustomEvents.eventName,
            ocpDailyCustomEvents.path,
            ocpDailyCustomEvents.deviceCategory,
          ],
          set: {
            count: sql`${ocpDailyCustomEvents.count} + 1`,
            valueSum: sql`${ocpDailyCustomEvents.valueSum} + ${inc.valueInt}`,
            updatedAt: now,
          },
        });
      return true;
    },

    async listDailyCustomEvents(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyCustomEvents)
        .where(
          and(
            eq(ocpDailyCustomEvents.orgId, scope.orgId),
            eq(ocpDailyCustomEvents.businessId, scope.businessId),
            gte(ocpDailyCustomEvents.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyAiAgentMetric(key, inc, now) {
      await db
        .insert(ocpDailyAiAgentMetrics)
        .values({ ...key, hits: 1, jsHits: inc.jsHits, lastSeenAt: inc.occurredAt, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            ocpDailyAiAgentMetrics.environmentId,
            ocpDailyAiAgentMetrics.day,
            ocpDailyAiAgentMetrics.path,
            ocpDailyAiAgentMetrics.agentName,
            ocpDailyAiAgentMetrics.agentClass,
            ocpDailyAiAgentMetrics.detectionMethod,
          ],
          set: {
            hits: sql`${ocpDailyAiAgentMetrics.hits} + 1`,
            jsHits: sql`${ocpDailyAiAgentMetrics.jsHits} + ${inc.jsHits}`,
            lastSeenAt: sql`CASE WHEN ${ocpDailyAiAgentMetrics.lastSeenAt} > ${inc.occurredAt.getTime()} THEN ${ocpDailyAiAgentMetrics.lastSeenAt} ELSE ${inc.occurredAt.getTime()} END`,
            updatedAt: now,
          },
        });
    },

    async listDailyAiAgentMetrics(scope, sinceDay, limit) {
      return db
        .select()
        .from(ocpDailyAiAgentMetrics)
        .where(
          and(
            eq(ocpDailyAiAgentMetrics.orgId, scope.orgId),
            eq(ocpDailyAiAgentMetrics.businessId, scope.businessId),
            gte(ocpDailyAiAgentMetrics.day, sinceDay),
          ),
        )
        .limit(limit)
        .all();
    },

    async incrementHeatmapBucket(key, inc, now) {
      await db
        .insert(ocpHeatmapBuckets)
        .values({
          ...key,
          clicks: 1,
          frustrationClicks: inc.frustration,
          nonInteractiveClicks: inc.nonInteractive,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            ocpHeatmapBuckets.environmentId,
            ocpHeatmapBuckets.month,
            ocpHeatmapBuckets.path,
            ocpHeatmapBuckets.pageVersion,
            ocpHeatmapBuckets.viewportBucket,
            ocpHeatmapBuckets.sectionId,
            ocpHeatmapBuckets.semanticTarget,
            ocpHeatmapBuckets.gridX,
            ocpHeatmapBuckets.gridY,
          ],
          set: {
            clicks: sql`${ocpHeatmapBuckets.clicks} + 1`,
            frustrationClicks: sql`${ocpHeatmapBuckets.frustrationClicks} + ${inc.frustration}`,
            nonInteractiveClicks: sql`${ocpHeatmapBuckets.nonInteractiveClicks} + ${inc.nonInteractive}`,
            updatedAt: now,
          },
        });
    },

    async listHeatmapBuckets(scope) {
      return db
        .select()
        .from(ocpHeatmapBuckets)
        .where(
          and(
            eq(ocpHeatmapBuckets.orgId, scope.orgId),
            eq(ocpHeatmapBuckets.businessId, scope.businessId),
          ),
        )
        .all();
    },

    async incrementDailyFormMetric(key, inc, now) {
      const focusedKeys = inc.lastFocusedField ? [inc.lastFocusedField] : [];
      const errKeys = inc.errorFields ?? [];
      const existing = await db
        .select({
          id: ocpDailyFormMetrics.id,
          lastFocusedFieldsJson: ocpDailyFormMetrics.lastFocusedFieldsJson,
          errorFieldsJson: ocpDailyFormMetrics.errorFieldsJson,
        })
        .from(ocpDailyFormMetrics)
        .where(
          and(
            eq(ocpDailyFormMetrics.environmentId, key.environmentId),
            eq(ocpDailyFormMetrics.day, key.day),
            eq(ocpDailyFormMetrics.formId, key.formId),
            eq(ocpDailyFormMetrics.path, key.path),
            eq(ocpDailyFormMetrics.deviceCategory, key.deviceCategory),
          ),
        )
        .get();
      if (existing) {
        await db
          .update(ocpDailyFormMetrics)
          .set({
            starts: sql`${ocpDailyFormMetrics.starts} + ${inc.starts}`,
            submitAttempts: sql`${ocpDailyFormMetrics.submitAttempts} + ${inc.submitAttempts}`,
            validationErrors: sql`${ocpDailyFormMetrics.validationErrors} + ${inc.validationErrors}`,
            abandons: sql`${ocpDailyFormMetrics.abandons} + ${inc.abandons}`,
            lastFocusedFieldsJson: mergeCountMapJson(existing.lastFocusedFieldsJson, focusedKeys),
            errorFieldsJson: mergeCountMapJson(existing.errorFieldsJson, errKeys),
            updatedAt: now,
          })
          .where(eq(ocpDailyFormMetrics.id, existing.id));
        return;
      }
      await db
        .insert(ocpDailyFormMetrics)
        .values({
          ...key,
          starts: inc.starts,
          submitAttempts: inc.submitAttempts,
          validationErrors: inc.validationErrors,
          abandons: inc.abandons,
          lastFocusedFieldsJson: mergeCountMapJson("{}", focusedKeys),
          errorFieldsJson: mergeCountMapJson("{}", errKeys),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            ocpDailyFormMetrics.environmentId,
            ocpDailyFormMetrics.day,
            ocpDailyFormMetrics.formId,
            ocpDailyFormMetrics.path,
            ocpDailyFormMetrics.deviceCategory,
          ],
          set: {
            starts: sql`${ocpDailyFormMetrics.starts} + ${inc.starts}`,
            submitAttempts: sql`${ocpDailyFormMetrics.submitAttempts} + ${inc.submitAttempts}`,
            validationErrors: sql`${ocpDailyFormMetrics.validationErrors} + ${inc.validationErrors}`,
            abandons: sql`${ocpDailyFormMetrics.abandons} + ${inc.abandons}`,
            updatedAt: now,
          },
        });
    },

    async listDailyFormMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyFormMetrics)
        .where(
          and(
            eq(ocpDailyFormMetrics.orgId, scope.orgId),
            eq(ocpDailyFormMetrics.businessId, scope.businessId),
            gte(ocpDailyFormMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyCtaMetric(key, inc, now) {
      await db
        .insert(ocpDailyCtaMetrics)
        .values({ ...key, ...inc, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            ocpDailyCtaMetrics.environmentId,
            ocpDailyCtaMetrics.day,
            ocpDailyCtaMetrics.targetId,
            ocpDailyCtaMetrics.sectionId,
            ocpDailyCtaMetrics.path,
            ocpDailyCtaMetrics.deviceCategory,
          ],
          set: {
            impressions: sql`${ocpDailyCtaMetrics.impressions} + ${inc.impressions}`,
            clicks: sql`${ocpDailyCtaMetrics.clicks} + ${inc.clicks}`,
            ...(key.intent
              ? {
                  intent: sql`CASE WHEN ${ocpDailyCtaMetrics.intent} = '' THEN ${key.intent} ELSE ${ocpDailyCtaMetrics.intent} END`,
                }
              : {}),
            updatedAt: now,
          },
        });
    },

    async listDailyCtaMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyCtaMetrics)
        .where(
          and(
            eq(ocpDailyCtaMetrics.orgId, scope.orgId),
            eq(ocpDailyCtaMetrics.businessId, scope.businessId),
            gte(ocpDailyCtaMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyMediaMetric(key, inc, now) {
      await db
        .insert(ocpDailyMediaMetrics)
        .values({ ...key, ...inc, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            ocpDailyMediaMetrics.environmentId,
            ocpDailyMediaMetrics.day,
            ocpDailyMediaMetrics.mediaId,
            ocpDailyMediaMetrics.sectionId,
            ocpDailyMediaMetrics.path,
            ocpDailyMediaMetrics.deviceCategory,
          ],
          set: {
            plays: sql`${ocpDailyMediaMetrics.plays} + ${inc.plays}`,
            progress25: sql`${ocpDailyMediaMetrics.progress25} + ${inc.progress25}`,
            progress50: sql`${ocpDailyMediaMetrics.progress50} + ${inc.progress50}`,
            progress75: sql`${ocpDailyMediaMetrics.progress75} + ${inc.progress75}`,
            progress100: sql`${ocpDailyMediaMetrics.progress100} + ${inc.progress100}`,
            updatedAt: now,
          },
        });
    },

    async listDailyMediaMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyMediaMetrics)
        .where(
          and(
            eq(ocpDailyMediaMetrics.orgId, scope.orgId),
            eq(ocpDailyMediaMetrics.businessId, scope.businessId),
            gte(ocpDailyMediaMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyNavigationMetric(key, now) {
      await db
        .insert(ocpDailyNavigationMetrics)
        .values({ ...key, clicks: 1, updatedAt: now })
        .onConflictDoUpdate({
          target: [
            ocpDailyNavigationMetrics.environmentId,
            ocpDailyNavigationMetrics.day,
            ocpDailyNavigationMetrics.fromPath,
            ocpDailyNavigationMetrics.toPath,
            ocpDailyNavigationMetrics.navRegion,
            ocpDailyNavigationMetrics.deviceCategory,
          ],
          set: {
            clicks: sql`${ocpDailyNavigationMetrics.clicks} + 1`,
            ...(key.label
              ? {
                  label: sql`CASE WHEN ${ocpDailyNavigationMetrics.label} = '' THEN ${key.label} ELSE ${ocpDailyNavigationMetrics.label} END`,
                }
              : {}),
            updatedAt: now,
          },
        });
    },

    async listDailyNavigationMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyNavigationMetrics)
        .where(
          and(
            eq(ocpDailyNavigationMetrics.orgId, scope.orgId),
            eq(ocpDailyNavigationMetrics.businessId, scope.businessId),
            gte(ocpDailyNavigationMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyGeoMetric(delta) {
      await db
        .insert(ocpDailyGeoMetrics)
        .values(delta)
        .onConflictDoUpdate({
          target: [
            ocpDailyGeoMetrics.environmentId,
            ocpDailyGeoMetrics.day,
            ocpDailyGeoMetrics.countryCode,
            ocpDailyGeoMetrics.regionCode,
            ocpDailyGeoMetrics.city,
            ocpDailyGeoMetrics.postalCode,
          ],
          set: {
            sessions: sql`${ocpDailyGeoMetrics.sessions} + ${delta.sessions}`,
            pageviews: sql`${ocpDailyGeoMetrics.pageviews} + ${delta.pageviews}`,
            intentClicks: sql`${ocpDailyGeoMetrics.intentClicks} + ${delta.intentClicks}`,
            conversions: sql`${ocpDailyGeoMetrics.conversions} + ${delta.conversions}`,
            ...(delta.regionName
              ? {
                  regionName: sql`CASE WHEN ${ocpDailyGeoMetrics.regionName} = '' THEN ${delta.regionName} ELSE ${ocpDailyGeoMetrics.regionName} END`,
                }
              : {}),
            updatedAt: delta.updatedAt,
          },
        });
    },

    async listDailyGeoMetrics(scope, opts) {
      const conds = [
        eq(ocpDailyGeoMetrics.orgId, scope.orgId),
        eq(ocpDailyGeoMetrics.businessId, scope.businessId),
        gte(ocpDailyGeoMetrics.day, opts.sinceDay),
      ];
      if (opts.environmentId) {
        conds.push(eq(ocpDailyGeoMetrics.environmentId, opts.environmentId));
      }
      return db
        .select()
        .from(ocpDailyGeoMetrics)
        .where(and(...conds))
        .all();
    },

    async getBusinessContext(scope, environmentId) {
      const row = await db
        .select()
        .from(ocpBusinessContexts)
        .where(
          and(
            eq(ocpBusinessContexts.orgId, scope.orgId),
            eq(ocpBusinessContexts.businessId, scope.businessId),
            eq(ocpBusinessContexts.environmentId, environmentId),
          ),
        )
        .get();
      return row ?? null;
    },

    async upsertBusinessContext(record) {
      await db
        .insert(ocpBusinessContexts)
        .values(record)
        .onConflictDoUpdate({
          target: [
            ocpBusinessContexts.orgId,
            ocpBusinessContexts.businessId,
            ocpBusinessContexts.environmentId,
          ],
          set: {
            contextJson: record.contextJson,
            updatedBy: record.updatedBy,
            updatedAt: record.updatedAt,
          },
        });
    },

    async getLeadAttributionByExternalRef(scope, externalReference) {
      const row = await db
        .select()
        .from(ocpLeadAttributions)
        .where(
          and(
            eq(ocpLeadAttributions.orgId, scope.orgId),
            eq(ocpLeadAttributions.businessId, scope.businessId),
            eq(ocpLeadAttributions.externalReference, externalReference),
          ),
        )
        .get();
      return row ?? null;
    },

    async insertLeadAttribution(record) {
      await db.insert(ocpLeadAttributions).values(record);
    },

    async listLeadAttributions(scope, sinceDate) {
      return db
        .select()
        .from(ocpLeadAttributions)
        .where(
          and(
            eq(ocpLeadAttributions.orgId, scope.orgId),
            eq(ocpLeadAttributions.businessId, scope.businessId),
            gte(ocpLeadAttributions.submittedAt, sinceDate),
          ),
        )
        .orderBy(desc(ocpLeadAttributions.submittedAt))
        .all();
    },

    async anonymiseSubjectAttributions(scope, subjectId, now) {
      await db
        .update(ocpLeadAttributions)
        .set({ clientId: null, updatedAt: now })
        .where(
          and(
            eq(ocpLeadAttributions.orgId, scope.orgId),
            eq(ocpLeadAttributions.businessId, scope.businessId),
            eq(ocpLeadAttributions.clientId, subjectId),
          ),
        );
    },

    // Phase 05: Business clusters
    async listBusinessClusters(orgId) {
      const rows = await db
        .select()
        .from(ocpBusinessClusters)
        .where(eq(ocpBusinessClusters.orgId, orgId))
        .orderBy(asc(ocpBusinessClusters.name))
        .all();
      return rows.map(toClusterRecord);
    },

    async upsertBusinessCluster(record) {
      await db
        .insert(ocpBusinessClusters)
        .values({
          id: record.id,
          orgId: record.orgId,
          name: record.name,
          slug: record.slug,
          description: record.description,
          criteriaJson: record.criteriaJson,
          minCohortSize: record.minCohortSize,
          enabled: record.enabled,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: [ocpBusinessClusters.orgId, ocpBusinessClusters.slug],
          set: {
            name: record.name,
            description: record.description,
            criteriaJson: record.criteriaJson,
            minCohortSize: record.minCohortSize,
            enabled: record.enabled,
            updatedAt: record.updatedAt,
          },
        });
    },

    async deleteBusinessCluster(orgId, clusterId) {
      await db
        .delete(ocpBusinessClusters)
        .where(and(eq(ocpBusinessClusters.orgId, orgId), eq(ocpBusinessClusters.id, clusterId)));
    },

    // Phase 05: Monitoring configs
    async getMonitoringConfig(orgId, scopeKind, scopeTargetId) {
      const row = await db
        .select()
        .from(ocpMonitoringConfigs)
        .where(
          and(
            eq(ocpMonitoringConfigs.orgId, orgId),
            eq(ocpMonitoringConfigs.scopeKind, scopeKind),
            eq(ocpMonitoringConfigs.scopeTargetId, scopeTargetId),
          ),
        )
        .get();
      return row ? toMonitoringConfigRecord(row) : null;
    },

    async listMonitoringConfigs(orgId) {
      const rows = await db
        .select()
        .from(ocpMonitoringConfigs)
        .where(eq(ocpMonitoringConfigs.orgId, orgId))
        .all();
      return rows.map(toMonitoringConfigRecord);
    },

    async upsertMonitoringConfig(record) {
      await db
        .insert(ocpMonitoringConfigs)
        .values({
          id: record.id,
          orgId: record.orgId,
          scopeKind: record.scopeKind,
          scopeTargetId: record.scopeTargetId,
          enabled: record.enabled,
          cadencesJson: record.cadencesJson,
          notificationPolicyJson: record.notificationPolicyJson,
          budgetJson: record.budgetJson,
          updatedBy: record.updatedBy,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: [
            ocpMonitoringConfigs.orgId,
            ocpMonitoringConfigs.scopeKind,
            ocpMonitoringConfigs.scopeTargetId,
          ],
          set: {
            enabled: record.enabled,
            cadencesJson: record.cadencesJson,
            notificationPolicyJson: record.notificationPolicyJson,
            budgetJson: record.budgetJson,
            updatedBy: record.updatedBy,
            updatedAt: record.updatedAt,
          },
        });
    },

    // Phase 05: Signals
    async getSignalById(orgId, signalId) {
      const row = await db
        .select()
        .from(ocpSignals)
        .where(and(eq(ocpSignals.orgId, orgId), eq(ocpSignals.id, signalId)))
        .get();
      return row ? toSignalRecord(row) : null;
    },

    async getSignalByFingerprint(orgId, scopeKind, scopeTargetId, fingerprint) {
      const row = await db
        .select()
        .from(ocpSignals)
        .where(
          and(
            eq(ocpSignals.orgId, orgId),
            eq(ocpSignals.scopeKind, scopeKind),
            eq(ocpSignals.scopeTargetId, scopeTargetId),
            eq(ocpSignals.fingerprint, fingerprint),
          ),
        )
        .get();
      return row ? toSignalRecord(row) : null;
    },

    async listSignals(orgId, opts) {
      const conds = [eq(ocpSignals.orgId, orgId)];
      if (opts?.businessId) conds.push(eq(ocpSignals.businessId, opts.businessId));
      if (opts?.status) conds.push(eq(ocpSignals.status, opts.status));
      if (opts?.statuses && opts.statuses.length > 0) {
        conds.push(inArray(ocpSignals.status, [...opts.statuses]));
      }
      if (opts?.severity) conds.push(eq(ocpSignals.severity, opts.severity));
      if (opts?.category) conds.push(eq(ocpSignals.category, opts.category));
      if (opts?.groupId) conds.push(eq(ocpSignals.groupId, opts.groupId));
      const rows = await db
        .select()
        .from(ocpSignals)
        .where(and(...conds))
        .orderBy(desc(ocpSignals.priorityScore), desc(ocpSignals.lastSeenAt))
        .limit(opts?.limit ?? 200)
        .all();
      return rows.map(toSignalRecord);
    },

    async upsertSignal(record) {
      await db
        .insert(ocpSignals)
        .values({
          id: record.id,
          orgId: record.orgId,
          scopeKind: record.scopeKind,
          scopeTargetId: record.scopeTargetId,
          businessId: record.businessId,
          environmentId: record.environmentId,
          clusterId: record.clusterId,
          signalCode: record.signalCode,
          fingerprint: record.fingerprint,
          evidenceHash: record.evidenceHash,
          category: record.category,
          direction: record.direction,
          severity: record.severity,
          status: record.status,
          priorityScore: record.priorityScore,
          commercialRelevance: record.commercialRelevance,
          confidence: record.confidence,
          urgency: record.urgency,
          estimatedImpact: record.estimatedImpact,
          humanEffortRequired: record.humanEffortRequired,
          title: record.title,
          summary: record.summary,
          observationWindowJson: record.observationWindowJson,
          evidenceJson: record.evidenceJson,
          dataQualityJson: record.dataQualityJson,
          groupId: record.groupId,
          isNewIssue: record.isNewIssue,
          investigationEligible: record.investigationEligible,
          system1SummaryJson: record.system1SummaryJson,
          dismissalReason: record.dismissalReason,
          suppressionReason: record.suppressionReason,
          snoozedUntil: record.snoozedUntil,
          occurrenceCount: record.occurrenceCount,
          materialChangeCount: record.materialChangeCount,
          firstSeenAt: record.firstSeenAt,
          lastSeenAt: record.lastSeenAt,
          resolvedAt: record.resolvedAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: [
            ocpSignals.orgId,
            ocpSignals.scopeKind,
            ocpSignals.scopeTargetId,
            ocpSignals.fingerprint,
          ],
          set: {
            businessId: record.businessId,
            environmentId: record.environmentId,
            clusterId: record.clusterId,
            evidenceHash: record.evidenceHash,
            category: record.category,
            direction: record.direction,
            severity: record.severity,
            status: record.status,
            priorityScore: record.priorityScore,
            commercialRelevance: record.commercialRelevance,
            confidence: record.confidence,
            urgency: record.urgency,
            estimatedImpact: record.estimatedImpact,
            humanEffortRequired: record.humanEffortRequired,
            title: record.title,
            summary: record.summary,
            observationWindowJson: record.observationWindowJson,
            evidenceJson: record.evidenceJson,
            dataQualityJson: record.dataQualityJson,
            groupId: record.groupId,
            isNewIssue: record.isNewIssue,
            investigationEligible: record.investigationEligible,
            system1SummaryJson: record.system1SummaryJson,
            dismissalReason: record.dismissalReason,
            suppressionReason: record.suppressionReason,
            snoozedUntil: record.snoozedUntil,
            occurrenceCount: record.occurrenceCount,
            materialChangeCount: record.materialChangeCount,
            lastSeenAt: record.lastSeenAt,
            resolvedAt: record.resolvedAt,
            updatedAt: record.updatedAt,
          },
        });
    },

    // Phase 05: Signal groups
    async listSignalGroups(orgId, opts) {
      const conds = [eq(ocpSignalGroups.orgId, orgId)];
      if (opts?.status) conds.push(eq(ocpSignalGroups.status, opts.status));
      const rows = await db
        .select()
        .from(ocpSignalGroups)
        .where(and(...conds))
        .orderBy(desc(ocpSignalGroups.priorityScore), desc(ocpSignalGroups.lastSeenAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toSignalGroupRecord);
    },

    async upsertSignalGroup(record) {
      await db
        .insert(ocpSignalGroups)
        .values({
          id: record.id,
          orgId: record.orgId,
          groupKey: record.groupKey,
          title: record.title,
          summary: record.summary,
          category: record.category,
          severity: record.severity,
          priorityScore: record.priorityScore,
          affectedBusinessIdsJson: record.affectedBusinessIdsJson,
          affectedBusinessNamesJson: record.affectedBusinessNamesJson,
          signalIdsJson: record.signalIdsJson,
          memberCount: record.memberCount,
          status: record.status,
          firstSeenAt: record.firstSeenAt,
          lastSeenAt: record.lastSeenAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: [ocpSignalGroups.orgId, ocpSignalGroups.groupKey],
          set: {
            title: record.title,
            summary: record.summary,
            category: record.category,
            severity: record.severity,
            priorityScore: record.priorityScore,
            affectedBusinessIdsJson: record.affectedBusinessIdsJson,
            affectedBusinessNamesJson: record.affectedBusinessNamesJson,
            signalIdsJson: record.signalIdsJson,
            memberCount: record.memberCount,
            status: record.status,
            lastSeenAt: record.lastSeenAt,
            updatedAt: record.updatedAt,
          },
        });
    },

    // Phase 05: Investigations
    async getInvestigationById(orgId, id) {
      const row = await db
        .select()
        .from(ocpInvestigations)
        .where(and(eq(ocpInvestigations.orgId, orgId), eq(ocpInvestigations.id, id)))
        .get();
      return row ? toInvestigationRecord(row) : null;
    },

    async getInvestigationByTriggeringSignal(orgId, signalId) {
      const row = await db
        .select()
        .from(ocpInvestigations)
        .where(
          and(
            eq(ocpInvestigations.orgId, orgId),
            eq(ocpInvestigations.triggeringSignalId, signalId),
          ),
        )
        .get();
      return row ? toInvestigationRecord(row) : null;
    },

    async listInvestigations(orgId, opts) {
      const conds = [eq(ocpInvestigations.orgId, orgId)];
      if (opts?.status) conds.push(eq(ocpInvestigations.status, opts.status));
      const rows = await db
        .select()
        .from(ocpInvestigations)
        .where(and(...conds))
        .orderBy(desc(ocpInvestigations.priorityScore), desc(ocpInvestigations.updatedAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toInvestigationRecord);
    },

    async upsertInvestigation(record) {
      await db
        .insert(ocpInvestigations)
        .values({
          id: record.id,
          orgId: record.orgId,
          triggeringSignalId: record.triggeringSignalId,
          groupId: record.groupId,
          status: record.status,
          priorityScore: record.priorityScore,
          title: record.title,
          summary: record.summary,
          affectedBusinessIdsJson: record.affectedBusinessIdsJson,
          affectedWebsiteIdsJson: record.affectedWebsiteIdsJson,
          supportingMetricsJson: record.supportingMetricsJson,
          observationPeriodJson: record.observationPeriodJson,
          relevantBlueprintContentJson: record.relevantBlueprintContentJson,
          relevantBusinessObjectivesJson: record.relevantBusinessObjectivesJson,
          dataLimitationsJson: record.dataLimitationsJson,
          relatedFindingIdsJson: record.relatedFindingIdsJson,
          suggestedQuestionsJson: record.suggestedQuestionsJson,
          externalResearchUseful: record.externalResearchUseful,
          externalResearchTopicsJson: record.externalResearchTopicsJson,
          recommendedSystem2Provider: record.recommendedSystem2Provider,
          system1Classification: record.system1Classification,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: ocpInvestigations.id,
          set: {
            groupId: record.groupId,
            status: record.status,
            priorityScore: record.priorityScore,
            title: record.title,
            summary: record.summary,
            affectedBusinessIdsJson: record.affectedBusinessIdsJson,
            affectedWebsiteIdsJson: record.affectedWebsiteIdsJson,
            supportingMetricsJson: record.supportingMetricsJson,
            observationPeriodJson: record.observationPeriodJson,
            relevantBlueprintContentJson: record.relevantBlueprintContentJson,
            relevantBusinessObjectivesJson: record.relevantBusinessObjectivesJson,
            dataLimitationsJson: record.dataLimitationsJson,
            relatedFindingIdsJson: record.relatedFindingIdsJson,
            suggestedQuestionsJson: record.suggestedQuestionsJson,
            externalResearchUseful: record.externalResearchUseful,
            externalResearchTopicsJson: record.externalResearchTopicsJson,
            recommendedSystem2Provider: record.recommendedSystem2Provider,
            system1Classification: record.system1Classification,
            updatedAt: record.updatedAt,
          },
        });
    },

    // Phase 05: Monitoring jobs
    async claimOrCreateMonitoringJob(record) {
      const inserted = await db
        .insert(ocpMonitoringJobs)
        .values({
          id: record.id,
          orgId: record.orgId,
          dedupeKey: record.dedupeKey,
          scopeKind: record.scopeKind,
          scopeTargetId: record.scopeTargetId,
          cadence: record.cadence,
          status: record.status,
          attempts: record.attempts,
          maxAttempts: record.maxAttempts,
          nextRetryAt: record.nextRetryAt,
          checkpointJson: record.checkpointJson,
          checksRun: record.checksRun,
          signalsDetected: record.signalsDetected,
          modelCalls: record.modelCalls,
          cacheHits: record.cacheHits,
          deterministicSkips: record.deterministicSkips,
          errorMessage: record.errorMessage,
          startedAt: record.startedAt,
          finishedAt: record.finishedAt,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoNothing()
        .returning()
        .get();
      if (inserted) {
        return { claimed: true, job: toMonitoringJobRecord(inserted) };
      }
      const existing = await db
        .select()
        .from(ocpMonitoringJobs)
        .where(eq(ocpMonitoringJobs.dedupeKey, record.dedupeKey))
        .get();
      return {
        claimed: false,
        job: existing ? toMonitoringJobRecord(existing) : record,
      };
    },

    async updateMonitoringJob(jobId, patch) {
      await db
        .update(ocpMonitoringJobs)
        .set({
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.attempts !== undefined ? { attempts: patch.attempts } : {}),
          ...(patch.maxAttempts !== undefined ? { maxAttempts: patch.maxAttempts } : {}),
          ...(patch.nextRetryAt !== undefined ? { nextRetryAt: patch.nextRetryAt } : {}),
          ...(patch.checkpointJson !== undefined ? { checkpointJson: patch.checkpointJson } : {}),
          ...(patch.checksRun !== undefined ? { checksRun: patch.checksRun } : {}),
          ...(patch.signalsDetected !== undefined ? { signalsDetected: patch.signalsDetected } : {}),
          ...(patch.modelCalls !== undefined ? { modelCalls: patch.modelCalls } : {}),
          ...(patch.cacheHits !== undefined ? { cacheHits: patch.cacheHits } : {}),
          ...(patch.deterministicSkips !== undefined
            ? { deterministicSkips: patch.deterministicSkips }
            : {}),
          ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
          ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
          ...(patch.finishedAt !== undefined ? { finishedAt: patch.finishedAt } : {}),
          ...(patch.updatedAt !== undefined ? { updatedAt: patch.updatedAt } : {}),
        })
        .where(eq(ocpMonitoringJobs.id, jobId));
    },

    async listMonitoringJobs(orgId, opts) {
      const conds = [eq(ocpMonitoringJobs.orgId, orgId)];
      if (opts?.scopeKind) conds.push(eq(ocpMonitoringJobs.scopeKind, opts.scopeKind));
      if (opts?.scopeTargetId) conds.push(eq(ocpMonitoringJobs.scopeTargetId, opts.scopeTargetId));
      if (opts?.cadence) conds.push(eq(ocpMonitoringJobs.cadence, opts.cadence));
      const rows = await db
        .select()
        .from(ocpMonitoringJobs)
        .where(and(...conds))
        .orderBy(desc(ocpMonitoringJobs.createdAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toMonitoringJobRecord);
    },

    // Phase 05: System 1 cache & inference usage
    async getSystem1Cache(orgId, evidenceHash, provider, model, now) {
      const row = await db
        .select()
        .from(ocpSystem1Cache)
        .where(
          and(
            eq(ocpSystem1Cache.orgId, orgId),
            eq(ocpSystem1Cache.evidenceHash, evidenceHash),
            eq(ocpSystem1Cache.provider, provider),
            eq(ocpSystem1Cache.model, model),
            gt(ocpSystem1Cache.expiresAt, now),
          ),
        )
        .get();
      return row ? toSystem1CacheRecord(row) : null;
    },

    async setSystem1Cache(record) {
      await db
        .insert(ocpSystem1Cache)
        .values({
          id: record.id,
          orgId: record.orgId,
          evidenceHash: record.evidenceHash,
          provider: record.provider,
          model: record.model,
          assessmentJson: record.assessmentJson,
          expiresAt: record.expiresAt,
          createdAt: record.createdAt,
        })
        .onConflictDoUpdate({
          target: [
            ocpSystem1Cache.orgId,
            ocpSystem1Cache.evidenceHash,
            ocpSystem1Cache.provider,
            ocpSystem1Cache.model,
          ],
          set: {
            assessmentJson: record.assessmentJson,
            expiresAt: record.expiresAt,
          },
        });
    },

    async incrementInferenceUsage(key, inc, now) {
      const modelCalls = inc.modelCalls ?? 0;
      const cacheHits = inc.cacheHits ?? 0;
      const deterministicSkips = inc.deterministicSkips ?? 0;
      const fallbackCalls = inc.fallbackCalls ?? 0;
      const budgetBlockedCalls = inc.budgetBlockedCalls ?? 0;
      const tokensUsed = inc.tokensUsed ?? 0;
      const estimatedCostMicroUsd = inc.estimatedCostMicroUsd ?? 0;

      await db
        .insert(ocpInferenceUsageDaily)
        .values({
          id: key.id,
          orgId: key.orgId,
          businessId: key.businessId,
          day: key.day,
          modelCalls,
          cacheHits,
          deterministicSkips,
          fallbackCalls,
          budgetBlockedCalls,
          tokensUsed,
          estimatedCostMicroUsd,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            ocpInferenceUsageDaily.orgId,
            ocpInferenceUsageDaily.businessId,
            ocpInferenceUsageDaily.day,
          ],
          set: {
            modelCalls: sql`${ocpInferenceUsageDaily.modelCalls} + ${modelCalls}`,
            cacheHits: sql`${ocpInferenceUsageDaily.cacheHits} + ${cacheHits}`,
            deterministicSkips: sql`${ocpInferenceUsageDaily.deterministicSkips} + ${deterministicSkips}`,
            fallbackCalls: sql`${ocpInferenceUsageDaily.fallbackCalls} + ${fallbackCalls}`,
            budgetBlockedCalls: sql`${ocpInferenceUsageDaily.budgetBlockedCalls} + ${budgetBlockedCalls}`,
            tokensUsed: sql`${ocpInferenceUsageDaily.tokensUsed} + ${tokensUsed}`,
            estimatedCostMicroUsd: sql`${ocpInferenceUsageDaily.estimatedCostMicroUsd} + ${estimatedCostMicroUsd}`,
            updatedAt: now,
          },
        });
    },

    async listInferenceUsage(orgId, opts) {
      const conds = [eq(ocpInferenceUsageDaily.orgId, orgId)];
      if (opts?.sinceDay) conds.push(gte(ocpInferenceUsageDaily.day, opts.sinceDay));
      if (opts?.businessId !== undefined) {
        conds.push(eq(ocpInferenceUsageDaily.businessId, opts.businessId));
      }
      const rows = await db
        .select()
        .from(ocpInferenceUsageDaily)
        .where(and(...conds))
        .orderBy(desc(ocpInferenceUsageDaily.day))
        .all();
      return rows.map(toInferenceUsageRecord);
    },

    // Phase 06: Research cache & tenant-scoped research records
    async getResearchCache(queryHash, now) {
      const row = await db
        .select()
        .from(ocpResearchCache)
        .where(and(eq(ocpResearchCache.queryHash, queryHash), gt(ocpResearchCache.expiresAt, now)))
        .get();
      return row ? toResearchCacheRecord(row) : null;
    },

    async setResearchCache(record) {
      await db
        .insert(ocpResearchCache)
        .values({
          queryHash: record.queryHash,
          sanitizedQuery: record.sanitizedQuery,
          topic: record.topic,
          sourcesJson: record.sourcesJson,
          expiresAt: record.expiresAt,
          createdAt: record.createdAt,
        })
        .onConflictDoUpdate({
          target: ocpResearchCache.queryHash,
          set: {
            sanitizedQuery: record.sanitizedQuery,
            topic: record.topic,
            sourcesJson: record.sourcesJson,
            expiresAt: record.expiresAt,
          },
        });
    },

    async insertResearchRecord(record) {
      await db.insert(ocpResearchRecords).values({
        id: record.id,
        orgId: record.orgId,
        businessId: record.businessId,
        investigationId: record.investigationId,
        provider: record.provider,
        queryHash: record.queryHash,
        sanitizedQuery: record.sanitizedQuery,
        topic: record.topic,
        searchDepth: record.searchDepth,
        sourcesJson: record.sourcesJson,
        cacheHit: record.cacheHit,
        latencyMs: record.latencyMs,
        estimatedCostMicroUsd: record.estimatedCostMicroUsd,
        expiresAt: record.expiresAt,
        createdAt: record.createdAt,
      });
    },

    async listResearchRecords(orgId, opts) {
      const conds = [eq(ocpResearchRecords.orgId, orgId)];
      if (opts?.investigationId) {
        conds.push(eq(ocpResearchRecords.investigationId, opts.investigationId));
      }
      const rows = await db
        .select()
        .from(ocpResearchRecords)
        .where(and(...conds))
        .orderBy(desc(ocpResearchRecords.createdAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toResearchStorageRecord);
    },

    // Phase 06: System 2 runs
    async getSystem2RunByInputHash(orgId, inputHash) {
      const row = await db
        .select()
        .from(ocpSystem2Runs)
        .where(and(eq(ocpSystem2Runs.orgId, orgId), eq(ocpSystem2Runs.inputHash, inputHash)))
        .orderBy(desc(ocpSystem2Runs.createdAt))
        .get();
      return row ? toSystem2RunRecord(row) : null;
    },

    async insertSystem2Run(record) {
      await db.insert(ocpSystem2Runs).values({
        id: record.id,
        orgId: record.orgId,
        investigationId: record.investigationId,
        provider: record.provider,
        model: record.model,
        inputHash: record.inputHash,
        outcomeKind: record.outcomeKind,
        resultJson: record.resultJson,
        researchUsed: record.researchUsed,
        researchRecordIdsJson: record.researchRecordIdsJson,
        tokensIn: record.tokensIn,
        tokensOut: record.tokensOut,
        estimatedCostMicroUsd: record.estimatedCostMicroUsd,
        latencyMs: record.latencyMs,
        cached: record.cached,
        createdAt: record.createdAt,
      });
    },

    async listSystem2Runs(orgId, opts) {
      const conds = [eq(ocpSystem2Runs.orgId, orgId)];
      if (opts?.investigationId) {
        conds.push(eq(ocpSystem2Runs.investigationId, opts.investigationId));
      }
      const rows = await db
        .select()
        .from(ocpSystem2Runs)
        .where(and(...conds))
        .orderBy(desc(ocpSystem2Runs.createdAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toSystem2RunRecord);
    },

    // Phase 07: Decisions & execution receipts
    async getDecisionById(orgId, id) {
      const row = await db
        .select()
        .from(ocpDecisions)
        .where(and(eq(ocpDecisions.orgId, orgId), eq(ocpDecisions.id, id)))
        .get();
      return row ? toDecisionRecord(row) : null;
    },

    async listDecisions(orgId, opts) {
      const conds = [eq(ocpDecisions.orgId, orgId)];
      if (opts?.businessId) conds.push(eq(ocpDecisions.businessId, opts.businessId));
      if (opts?.status) conds.push(eq(ocpDecisions.status, opts.status));
      const rows = await db
        .select()
        .from(ocpDecisions)
        .where(and(...conds))
        .orderBy(desc(ocpDecisions.updatedAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toDecisionRecord);
    },

    async upsertDecision(record) {
      await db
        .insert(ocpDecisions)
        .values({
          id: record.id,
          orgId: record.orgId,
          businessId: record.businessId,
          environmentId: record.environmentId,
          investigationId: record.investigationId,
          system2RunId: record.system2RunId,
          title: record.title,
          summary: record.summary,
          status: record.status,
          actionType: record.actionType,
          targetId: record.targetId,
          proposedPayloadJson: record.proposedPayloadJson,
          executionScope: record.executionScope,
          actionRevisionHash: record.actionRevisionHash,
          approvedRevisionHash: record.approvedRevisionHash,
          approvedBy: record.approvedBy,
          approvedAt: record.approvedAt,
          approvalExpiresAt: record.approvalExpiresAt,
          requiredPermissionsJson: record.requiredPermissionsJson,
          evidenceCitationsJson: record.evidenceCitationsJson,
          hypothesis: record.hypothesis,
          expectedBenefit: record.expectedBenefit,
          uncertainty: record.uncertainty,
          potentialDrawbacksJson: record.potentialDrawbacksJson,
          baselineMetricsJson: record.baselineMetricsJson,
          successMetricsJson: record.successMetricsJson,
          guardrailMetricsJson: record.guardrailMetricsJson,
          rollbackPolicyJson: record.rollbackPolicyJson,
          scheduledFor: record.scheduledFor,
          supersededByDecisionId: record.supersededByDecisionId,
          auditLogJson: record.auditLogJson,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: ocpDecisions.id,
          set: {
            title: record.title,
            summary: record.summary,
            status: record.status,
            actionType: record.actionType,
            targetId: record.targetId,
            proposedPayloadJson: record.proposedPayloadJson,
            executionScope: record.executionScope,
            actionRevisionHash: record.actionRevisionHash,
            approvedRevisionHash: record.approvedRevisionHash,
            approvedBy: record.approvedBy,
            approvedAt: record.approvedAt,
            approvalExpiresAt: record.approvalExpiresAt,
            requiredPermissionsJson: record.requiredPermissionsJson,
            evidenceCitationsJson: record.evidenceCitationsJson,
            hypothesis: record.hypothesis,
            expectedBenefit: record.expectedBenefit,
            uncertainty: record.uncertainty,
            potentialDrawbacksJson: record.potentialDrawbacksJson,
            baselineMetricsJson: record.baselineMetricsJson,
            successMetricsJson: record.successMetricsJson,
            guardrailMetricsJson: record.guardrailMetricsJson,
            rollbackPolicyJson: record.rollbackPolicyJson,
            scheduledFor: record.scheduledFor,
            supersededByDecisionId: record.supersededByDecisionId,
            auditLogJson: record.auditLogJson,
            updatedAt: record.updatedAt,
          },
        });
    },

    async getDecisionExecutionByIdempotencyKey(idempotencyKey) {
      const row = await db
        .select()
        .from(ocpDecisionExecutions)
        .where(eq(ocpDecisionExecutions.idempotencyKey, idempotencyKey))
        .get();
      return row ? toDecisionExecutionRecord(row) : null;
    },

    async getDecisionExecutionById(orgId, id) {
      const row = await db
        .select()
        .from(ocpDecisionExecutions)
        .where(and(eq(ocpDecisionExecutions.orgId, orgId), eq(ocpDecisionExecutions.id, id)))
        .get();
      return row ? toDecisionExecutionRecord(row) : null;
    },

    async listDecisionExecutions(orgId, opts) {
      const conds = [eq(ocpDecisionExecutions.orgId, orgId)];
      if (opts?.decisionId) conds.push(eq(ocpDecisionExecutions.decisionId, opts.decisionId));
      const rows = await db
        .select()
        .from(ocpDecisionExecutions)
        .where(and(...conds))
        .orderBy(desc(ocpDecisionExecutions.executedAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toDecisionExecutionRecord);
    },

    async insertDecisionExecution(record) {
      await db.insert(ocpDecisionExecutions).values({
        id: record.id,
        orgId: record.orgId,
        decisionId: record.decisionId,
        actionRevisionHash: record.actionRevisionHash,
        idempotencyKey: record.idempotencyKey,
        actionType: record.actionType,
        adapterName: record.adapterName,
        executionMode: record.executionMode,
        status: record.status,
        preflightChecksJson: record.preflightChecksJson,
        resultSummary: record.resultSummary,
        rollbackSnapshotJson: record.rollbackSnapshotJson,
        errorMessage: record.errorMessage,
        executedBy: record.executedBy,
        executedAt: record.executedAt,
        rolledBackAt: record.rolledBackAt,
        rollbackReason: record.rollbackReason,
      });
    },

    async updateDecisionExecution(id, patch) {
      const values: Partial<typeof ocpDecisionExecutions.$inferInsert> = {};
      if (patch.status !== undefined) values.status = patch.status;
      if (patch.preflightChecksJson !== undefined) {
        values.preflightChecksJson = patch.preflightChecksJson;
      }
      if (patch.resultSummary !== undefined) values.resultSummary = patch.resultSummary;
      if (patch.rollbackSnapshotJson !== undefined) {
        values.rollbackSnapshotJson = patch.rollbackSnapshotJson;
      }
      if (patch.errorMessage !== undefined) values.errorMessage = patch.errorMessage;
      if (patch.rolledBackAt !== undefined) values.rolledBackAt = patch.rolledBackAt;
      if (patch.rollbackReason !== undefined) values.rollbackReason = patch.rollbackReason;
      if (Object.keys(values).length === 0) return;
      await db
        .update(ocpDecisionExecutions)
        .set(values)
        .where(eq(ocpDecisionExecutions.id, id));
    },

    // Phase 08: Experiments & exposures
    async getExperimentById(orgId, id) {
      const row = await db
        .select()
        .from(ocpExperiments)
        .where(and(eq(ocpExperiments.orgId, orgId), eq(ocpExperiments.id, id)))
        .get();
      return row ? toExperimentRecord(row) : null;
    },

    async listExperiments(orgId, opts) {
      const conds = [eq(ocpExperiments.orgId, orgId)];
      if (opts?.businessId) conds.push(eq(ocpExperiments.businessId, opts.businessId));
      if (opts?.status) conds.push(eq(ocpExperiments.status, opts.status));
      const rows = await db
        .select()
        .from(ocpExperiments)
        .where(and(...conds))
        .orderBy(desc(ocpExperiments.updatedAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toExperimentRecord);
    },

    async upsertExperiment(record) {
      await db
        .insert(ocpExperiments)
        .values({
          id: record.id,
          orgId: record.orgId,
          businessId: record.businessId,
          environmentId: record.environmentId,
          decisionId: record.decisionId,
          name: record.name,
          hypothesis: record.hypothesis,
          status: record.status,
          controlVariant: record.controlVariant,
          treatmentVariantsJson: record.treatmentVariantsJson,
          allocationJson: record.allocationJson,
          primaryMetric: record.primaryMetric,
          guardrailMetricsJson: record.guardrailMetricsJson,
          minSamplePerVariant: record.minSamplePerVariant,
          minDurationDays: record.minDurationDays,
          evaluationWindowDays: record.evaluationWindowDays,
          alpha: record.alpha,
          baselineMetricsJson: record.baselineMetricsJson,
          latestStatsJson: record.latestStatsJson,
          startedAt: record.startedAt,
          endedAt: record.endedAt,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: ocpExperiments.id,
          set: {
            name: record.name,
            hypothesis: record.hypothesis,
            status: record.status,
            controlVariant: record.controlVariant,
            treatmentVariantsJson: record.treatmentVariantsJson,
            allocationJson: record.allocationJson,
            primaryMetric: record.primaryMetric,
            guardrailMetricsJson: record.guardrailMetricsJson,
            minSamplePerVariant: record.minSamplePerVariant,
            minDurationDays: record.minDurationDays,
            evaluationWindowDays: record.evaluationWindowDays,
            alpha: record.alpha,
            baselineMetricsJson: record.baselineMetricsJson,
            latestStatsJson: record.latestStatsJson,
            startedAt: record.startedAt,
            endedAt: record.endedAt,
            updatedAt: record.updatedAt,
          },
        });
    },

    async upsertExperimentExposure(record) {
      await db
        .insert(ocpExperimentExposures)
        .values({
          id: record.id,
          orgId: record.orgId,
          experimentId: record.experimentId,
          sessionKey: record.sessionKey,
          variant: record.variant,
          converted: record.converted,
          exposedAt: record.exposedAt,
          convertedAt: record.convertedAt,
        })
        .onConflictDoUpdate({
          target: [ocpExperimentExposures.experimentId, ocpExperimentExposures.sessionKey],
          set: {
            converted: sql`CASE WHEN ${ocpExperimentExposures.converted} = 1 OR ${record.converted ? 1 : 0} = 1 THEN 1 ELSE 0 END`,
            convertedAt: sql`COALESCE(${ocpExperimentExposures.convertedAt}, ${record.convertedAt ? record.convertedAt.getTime() : null})`,
          },
        });
    },

    async listExperimentExposures(orgId, experimentId) {
      const rows = await db
        .select()
        .from(ocpExperimentExposures)
        .where(
          and(
            eq(ocpExperimentExposures.orgId, orgId),
            eq(ocpExperimentExposures.experimentId, experimentId),
          ),
        )
        .orderBy(asc(ocpExperimentExposures.exposedAt))
        .all();
      return rows.map(toExperimentExposureRecord);
    },

    // Phase 08: Outcome evaluations
    async insertOutcomeEvaluation(record) {
      await db.insert(ocpOutcomeEvaluations).values({
        id: record.id,
        orgId: record.orgId,
        businessId: record.businessId,
        decisionId: record.decisionId,
        experimentId: record.experimentId,
        windowDays: record.windowDays,
        methodology: record.methodology,
        causalStrength: record.causalStrength,
        verdict: record.verdict,
        summary: record.summary,
        beforeMetricsJson: record.beforeMetricsJson,
        afterMetricsJson: record.afterMetricsJson,
        deltasJson: record.deltasJson,
        statsJson: record.statsJson,
        confoundNotesJson: record.confoundNotesJson,
        delayedOutcomesPending: record.delayedOutcomesPending,
        unexpectedNegativeEffectsJson: record.unexpectedNegativeEffectsJson,
        reproducibleInputsJson: record.reproducibleInputsJson,
        evaluatedAt: record.evaluatedAt,
      });
    },

    async listOutcomeEvaluations(orgId, opts) {
      const conds = [eq(ocpOutcomeEvaluations.orgId, orgId)];
      if (opts?.decisionId) conds.push(eq(ocpOutcomeEvaluations.decisionId, opts.decisionId));
      if (opts?.businessId) conds.push(eq(ocpOutcomeEvaluations.businessId, opts.businessId));
      const rows = await db
        .select()
        .from(ocpOutcomeEvaluations)
        .where(and(...conds))
        .orderBy(desc(ocpOutcomeEvaluations.evaluatedAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toOutcomeEvaluationRecord);
    },

    // Phase 08: Business knowledge memory
    async getBusinessKnowledgeById(orgId, id) {
      const row = await db
        .select()
        .from(ocpBusinessKnowledge)
        .where(and(eq(ocpBusinessKnowledge.orgId, orgId), eq(ocpBusinessKnowledge.id, id)))
        .get();
      return row ? toBusinessKnowledgeRecord(row) : null;
    },

    async listBusinessKnowledge(orgId, opts) {
      const conds = [eq(ocpBusinessKnowledge.orgId, orgId)];
      if (opts?.epistemicStatus) {
        conds.push(eq(ocpBusinessKnowledge.epistemicStatus, opts.epistemicStatus));
      }
      if (opts?.scope) {
        conds.push(eq(ocpBusinessKnowledge.scope, opts.scope));
      }
      if (opts?.businessId) {
        if (opts.includePortfolioAnonymized) {
          const scopeCond = or(
            eq(ocpBusinessKnowledge.businessId, opts.businessId),
            eq(ocpBusinessKnowledge.scope, "portfolio_anonymized"),
          );
          if (scopeCond) conds.push(scopeCond);
        } else {
          conds.push(eq(ocpBusinessKnowledge.businessId, opts.businessId));
        }
      }
      const rows = await db
        .select()
        .from(ocpBusinessKnowledge)
        .where(and(...conds))
        .orderBy(desc(ocpBusinessKnowledge.updatedAt))
        .limit(opts?.limit ?? 100)
        .all();
      return rows.map(toBusinessKnowledgeRecord);
    },

    async upsertBusinessKnowledge(record) {
      await db
        .insert(ocpBusinessKnowledge)
        .values({
          id: record.id,
          orgId: record.orgId,
          businessId: record.businessId,
          scope: record.scope,
          epistemicStatus: record.epistemicStatus,
          title: record.title,
          summary: record.summary,
          hypothesis: record.hypothesis,
          decisionId: record.decisionId,
          evaluationId: record.evaluationId,
          evidenceQuality: record.evidenceQuality,
          limitationsJson: record.limitationsJson,
          applicableIndustry: record.applicableIndustry,
          applicableWorkflow: record.applicableWorkflow,
          supersededByKnowledgeId: record.supersededByKnowledgeId,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: ocpBusinessKnowledge.id,
          set: {
            businessId: record.businessId,
            scope: record.scope,
            epistemicStatus: record.epistemicStatus,
            title: record.title,
            summary: record.summary,
            hypothesis: record.hypothesis,
            decisionId: record.decisionId,
            evaluationId: record.evaluationId,
            evidenceQuality: record.evidenceQuality,
            limitationsJson: record.limitationsJson,
            applicableIndustry: record.applicableIndustry,
            applicableWorkflow: record.applicableWorkflow,
            supersededByKnowledgeId: record.supersededByKnowledgeId,
            updatedAt: record.updatedAt,
          },
        });
    },

    // Phase 06: Non-secret provider configs
    async getProviderConfig(orgId, provider) {
      const row = await db
        .select()
        .from(ocpProviderConfigs)
        .where(
          and(eq(ocpProviderConfigs.orgId, orgId), eq(ocpProviderConfigs.provider, provider)),
        )
        .get();
      return row ? toProviderConfigRecord(row) : null;
    },

    async listProviderConfigs(orgId) {
      const rows = await db
        .select()
        .from(ocpProviderConfigs)
        .where(eq(ocpProviderConfigs.orgId, orgId))
        .orderBy(asc(ocpProviderConfigs.provider))
        .all();
      return rows.map(toProviderConfigRecord);
    },

    async upsertProviderConfig(record) {
      await db
        .insert(ocpProviderConfigs)
        .values({
          id: record.id,
          orgId: record.orgId,
          provider: record.provider,
          mode: record.mode,
          model: record.model,
          dailyCallLimit: record.dailyCallLimit,
          dailyTokenLimit: record.dailyTokenLimit,
          dailyCostMicroUsdLimit: record.dailyCostMicroUsdLimit,
          timeoutMs: record.timeoutMs,
          cacheTtlMinutes: record.cacheTtlMinutes,
          updatedBy: record.updatedBy,
          updatedAt: record.updatedAt,
        })
        .onConflictDoUpdate({
          target: [ocpProviderConfigs.orgId, ocpProviderConfigs.provider],
          set: {
            mode: record.mode,
            model: record.model,
            dailyCallLimit: record.dailyCallLimit,
            dailyTokenLimit: record.dailyTokenLimit,
            dailyCostMicroUsdLimit: record.dailyCostMicroUsdLimit,
            timeoutMs: record.timeoutMs,
            cacheTtlMinutes: record.cacheTtlMinutes,
            updatedBy: record.updatedBy,
            updatedAt: record.updatedAt,
          },
        });
    },
  };
}

/**
 * Tavelle CRM implementation of `@hyperlynx/ocp-host`'s `OcpCommercialOutcomesAdapter`.
 * Joins OCP attributions with Tavelle opportunities, notes, outreach, and repair records.
 */
export function createTavelleOutcomesAdapter(db: TavelleDb): OcpCommercialOutcomesAdapter {
  return {
    async getOutcomes(scope, attributions: readonly OcpLeadAttributionRecord[]) {
      const result = new Map<string, OcpCommercialOutcome>();
      if (attributions.length === 0) return result;

      const [clientRows, oppRows, pipelineRows, stageRows, repairRows, noteRows, msgRows] =
        await Promise.all([
          db
            .select({ id: clients.id, status: clients.status })
            .from(clients)
            .where(and(eq(clients.orgId, scope.orgId), eq(clients.businessId, scope.businessId)))
            .all(),
          db
            .select({
              id: opportunities.id,
              clientId: opportunities.clientId,
              pipelineId: opportunities.pipelineId,
              stageId: opportunities.stageId,
              status: opportunities.status,
              valueCents: opportunities.valueCents,
            })
            .from(opportunities)
            .where(
              and(
                eq(opportunities.orgId, scope.orgId),
                eq(opportunities.businessId, scope.businessId),
              ),
            )
            .all(),
          db
            .select({ id: pipelines.id, name: pipelines.name })
            .from(pipelines)
            .where(
              and(eq(pipelines.orgId, scope.orgId), eq(pipelines.businessId, scope.businessId)),
            )
            .all(),
          db
            .select({ id: pipelineStages.id, name: pipelineStages.name })
            .from(pipelineStages)
            .where(
              and(
                eq(pipelineStages.orgId, scope.orgId),
                eq(pipelineStages.businessId, scope.businessId),
              ),
            )
            .all(),
          db
            .select({ id: repairRecords.id })
            .from(repairRecords)
            .where(
              and(
                eq(repairRecords.orgId, scope.orgId),
                eq(repairRecords.businessId, scope.businessId),
              ),
            )
            .all(),
          db
            .select({ clientId: clientNotes.clientId, createdAt: clientNotes.createdAt })
            .from(clientNotes)
            .where(
              and(eq(clientNotes.orgId, scope.orgId), eq(clientNotes.businessId, scope.businessId)),
            )
            .all(),
          db
            .select({ clientId: outreachMessages.clientId, createdAt: outreachMessages.createdAt })
            .from(outreachMessages)
            .where(
              and(
                eq(outreachMessages.orgId, scope.orgId),
                eq(outreachMessages.businessId, scope.businessId),
              ),
            )
            .all(),
        ]);

      const clientById = new Map(clientRows.map((c) => [c.id, c]));
      const oppById = new Map(oppRows.map((o) => [o.id, o]));
      const pipelineById = new Map(pipelineRows.map((p) => [p.id, p]));
      const stageById = new Map(stageRows.map((s) => [s.id, s]));
      const repairIdSet = new Set(repairRows.map((r) => r.id));
      const responsesByClient = new Map<string, number[]>();
      for (const r of [...noteRows, ...msgRows]) {
        if (!r.clientId) continue;
        const list = responsesByClient.get(r.clientId) ?? [];
        list.push(r.createdAt.getTime());
        responsesByClient.set(r.clientId, list);
      }

      for (const attr of attributions) {
        const opp = attr.opportunityId ? oppById.get(attr.opportunityId) : undefined;
        const client = attr.clientId ? clientById.get(attr.clientId) : undefined;
        const pipeline = opp ? pipelineById.get(opp.pipelineId) : undefined;
        const stage = opp ? stageById.get(opp.stageId) : undefined;
        const hasRepair = Boolean(attr.repairRecordId && repairIdSet.has(attr.repairRecordId));
        const confirmedBooking = Boolean(attr.repairRecordId);
        const wonCustomer = opp?.status === "won";
        const qualified = Boolean(
          opp || confirmedBooking || (client && client.status && client.status !== "lead"),
        );

        const submittedMs = attr.submittedAt.getTime();
        const firstResp = attr.clientId
          ? (responsesByClient.get(attr.clientId) ?? [])
              .filter((ms) => ms >= submittedMs)
              .sort((x, y) => x - y)[0]
          : undefined;
        const responseMinutes =
          firstResp !== undefined ? Math.max(0, Math.round((firstResp - submittedMs) / 60_000)) : null;

        result.set(attr.id, {
          attributionId: attr.id,
          status: (opp?.status as "open" | "won" | "lost" | undefined) ?? null,
          valueCents: opp?.valueCents ?? 0,
          responseMinutes,
          linkedEntityCount: (hasRepair ? 1 : 0) + (opp ? 1 : 0),
          qualified,
          opportunityId: opp?.id ?? attr.opportunityId ?? null,
          pipelineName: pipeline?.name ?? null,
          stageName: stage?.name ?? null,
          confirmedBooking,
          wonCustomer,
        });
      }

      return result;
    },
  };
}

/** Creates a Tavelle-configured `@hyperlynx/ocp-host` instance backed by D1 and CRM outcomes. */
export function createTavelleOcpHost(db: TavelleDb, env?: Env): OcpHost {
  const keyMaterial = env ? connectorEncryptionKey(env) : "unconfigured-read-only-context";
  const jevUrl = env?.JEV_API_URL?.trim();
  const jevKey = env?.JEV_API_KEY?.trim();
  const parsedJevTimeout = env?.JEV_TIMEOUT_MS ? Number(env.JEV_TIMEOUT_MS) : NaN;
  const system1 =
    jevKey || jevUrl
      ? createJevSystem1Provider({
          apiUrl: jevUrl || undefined,
          apiKey: jevKey || undefined,
          model: env?.JEV_MODEL?.trim() || undefined,
          timeoutMs:
            Number.isFinite(parsedJevTimeout) && parsedJevTimeout > 0
              ? parsedJevTimeout
              : undefined,
        })
      : undefined;

  const tavilyKey = env?.TAVILY_API_KEY?.trim();
  const parsedTavilyTimeout = env?.TAVILY_TIMEOUT_MS ? Number(env.TAVILY_TIMEOUT_MS) : NaN;
  const research = tavilyKey
    ? toResearchProviderRef(
        createTavilyResearchProvider({
          apiKey: tavilyKey,
          timeoutMs:
            Number.isFinite(parsedTavilyTimeout) && parsedTavilyTimeout > 0
              ? parsedTavilyTimeout
              : undefined,
        }),
      )
    : undefined;

  const geminiKey = env?.GEMINI_API_KEY?.trim();
  const parsedGeminiTimeout = env?.GEMINI_TIMEOUT_MS ? Number(env.GEMINI_TIMEOUT_MS) : NaN;
  const geminiModel =
    env?.GEMINI_SYSTEM2_MODEL?.trim() ||
    env?.GEMINI_MODEL?.trim() ||
    "gemini-3.5-flash-lite";
  const system2 = geminiKey
    ? createGeminiSystem2Provider({
        apiKey: geminiKey,
        model: geminiModel,
        timeoutMs:
          Number.isFinite(parsedGeminiTimeout) && parsedGeminiTimeout > 0
            ? parsedGeminiTimeout
            : undefined,
      })
    : undefined;

  const primarySecrets = createAesGcmSecretManager(keyMaterial);
  const legacyKey =
    env?.CONNECTOR_SECRET_KEY?.trim() &&
    env?.BETTER_AUTH_SECRET?.trim() &&
    env.CONNECTOR_SECRET_KEY.trim() !== env.BETTER_AUTH_SECRET.trim()
      ? env.BETTER_AUTH_SECRET.trim()
      : null;
  const legacySecrets = legacyKey ? createAesGcmSecretManager(legacyKey) : null;
  const secrets = legacySecrets
    ? {
        encrypt: (plaintext: string) => primarySecrets.encrypt(plaintext),
        decrypt: async (ciphertext: string) => {
          try {
            return await primarySecrets.decrypt(ciphertext);
          } catch {
            return legacySecrets.decrypt(ciphertext);
          }
        },
      }
    : primarySecrets;

  return createOcpHost({
    storage: createD1OcpStorageAdapter(db),
    secrets,
    outcomes: createTavelleOutcomesAdapter(db),
    ...(system1 ? { system1 } : {}),
    ...(research ? { research } : {}),
    ...(system2 ? { system2 } : {}),
    liveExecutionAllowed: env?.OCP_LIVE_EXECUTION_ENABLED === "1",
    ids: { newId, newToken },
    journeyRoutes: {
      contentPrefixes: ["/repair/", "/work/", "/knowledge/", "/blog/", "/products/", "/solutions/"],
      conversionPaths: ["/book", "/contact", "/demo", "/quote"],
    },
  });
}
