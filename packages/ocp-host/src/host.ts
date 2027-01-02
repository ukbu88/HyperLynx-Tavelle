import type {
  OcpBusinessClusterInput,
  OcpBusinessContextInput,
  OcpDecisionActionInput,
  OcpDecisionCreateInput,
  OcpDecisionStatus,
  OcpEnvironmentCreateInput,
  OcpEnvironmentUpdateInput,
  OcpEventAuthority,
  OcpEventBatchInput,
  OcpExperimentCreateInput,
  OcpExperimentStatus,
  OcpFunnelDefinition,
  OcpHandshakeInput,
  OcpInvestigationStatus,
  OcpMonitoringCadence,
  OcpMonitoringConfigInput,
  OcpProviderPolicy,
  OcpResearchRecord,
  OcpSignalActionInput,
  OcpSignalLifecycleStatus,
  OcpSignalScopeKind,
  OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpAuthPolicy,
  type OcpEdgeGeo,
  type OcpEnvironmentRecord,
  type OcpHostDeps,
  type OcpListSignalsOptions,
  type OcpTenantScope,
} from "./adapters.js";
import {
  getAiAgentsReport,
  getAttributionSummary,
  getHeatmapReport,
  getObservabilityOverview,
  getStructuredEventsAndReleases,
  getVisitorJourneys,
  getWebsiteHealth,
  type ObservabilityFilters,
} from "./analytics.js";
import {
  getCommercialFunnelReport,
  getDeploymentComparisons,
  getExperimentComparisons,
  getFormFrictionReport,
  getInteractionsReport,
  getMediaReport,
  getPageAndSectionReport,
} from "./analytics-v2.js";
import { getConfigurableFunnels } from "./funnels.js";
import {
  getIntelligenceContextBundle,
  type IntelligenceBundleOptions,
} from "./intelligence-retrieval.js";
import {
  anonymiseSubjectAttribution,
  recordLeadAttribution,
  type RecordLeadAttributionInput,
} from "./attribution.js";
import {
  diffBlueprints,
  getBlueprintDetail,
  getBusinessContext,
  getLatestEnvironmentBlueprint,
  listEnvironmentBlueprints,
  upsertBusinessContext,
  verifyAndStoreBlueprint,
} from "./blueprints.js";
import {
  buildArchitectureGraph,
  buildRegistrySnapshot,
  createEnvironment,
  disableEnvironmentHandshakeSecret,
  disableEnvironmentIngestKey,
  listBusinessEnvironments,
  processOcpHandshake,
  pruneExpiredHandshakeReplays,
  purgeEnvironmentData,
  rotateEnvironmentHandshakeSecret,
  rotateEnvironmentIngestKey,
  updateEnvironmentSettings,
} from "./handshake.js";
import {
  ingestOcpEventBatch,
  pruneExpiredOcpRawEvents,
  validatePublicEventBatch,
} from "./ingest.js";
import { dispatchOcpPublication, type DispatchOcpPublicationOptions } from "./publishing.js";
import {
  applySignalAction,
  generateAttentionDigest,
  hydrateSignalGroupRecord,
  hydrateSignalRecord,
} from "./signals/attention.js";
import { hydrateInvestigationRecord } from "./signals/investigation.js";
import {
  defaultMonitoringConfig,
  getCommandCentreSnapshot,
  hydrateClusterRecord,
  hydrateMonitoringConfigRecord,
  hydrateMonitoringJobRecord,
  runMonitoringSweep,
  type CommandCentreSnapshotOptions,
  type RunMonitoringSweepOptions,
} from "./signals/scheduler.js";
import {
  executeExternalResearch,
  type ExecuteExternalResearchOptions,
} from "./research/service.js";
import {
  runSystem2Investigation,
  type RunSystem2InvestigationOptions,
} from "./system2/service.js";
import {
  applyDecisionAction,
  createDecisionProposal,
  getDecision,
  listDecisions,
  updateDecisionProposal,
  type ApplyDecisionActionOptions,
  type CreateDecisionProposalOptions,
  type DecisionProposalPatch,
  type UpdateDecisionProposalOptions,
} from "./decisions/lifecycle.js";
import {
  evaluateEmergencyRollback,
  executeApprovedDecision,
  hydrateExecutionReceipt,
  rollbackDecisionExecution,
  type EmergencyRollbackHealthMetrics,
  type EvaluateEmergencyRollbackOptions,
  type ExecuteApprovedDecisionOptions,
  type RollbackDecisionExecutionOptions,
} from "./decisions/executor.js";
import {
  analyzeExperiment,
  assignExperimentVariant,
  completeExperiment,
  createExperiment,
  hydrateExperimentRecord,
  recordExperimentExposure,
  startExperiment,
  type AnalyzeExperimentOptions,
} from "./experiments/manager.js";
import {
  evaluateDecisionOutcome,
  hydrateOutcomeEvaluation,
  type EvaluateDecisionOutcomeOptions,
} from "./experiments/evaluation.js";
import {
  queryRelevantKnowledge,
  recordBusinessKnowledge,
  supersedeBusinessKnowledge,
  type QueryRelevantKnowledgeOptions,
  type RecordBusinessKnowledgeInput,
} from "./experiments/knowledge.js";

/**
 * Primary factory assembling a storage- and framework-independent OCP Host runtime.
 */
export function createOcpHost(deps: OcpHostDeps) {
  return {
    deps,
    handshake: (headers: Headers, rawBody: string, payload: OcpHandshakeInput) =>
      processOcpHandshake(deps, headers, rawBody, payload),
    validatePublicEventBatch,
    ingestEvents: (
      envRow: OcpEnvironmentRecord,
      batch: OcpEventBatchInput,
      originHost?: string | null,
      opts?: { authority?: OcpEventAuthority; edgeGeo?: OcpEdgeGeo | null },
    ) => ingestOcpEventBatch(deps, envRow, batch, originHost, opts),
    recordAttribution: (input: RecordLeadAttributionInput) =>
      recordLeadAttribution(deps, input),
    anonymiseSubjectAttribution: (scope: OcpTenantScope, subjectId: string) =>
      anonymiseSubjectAttribution(deps, scope, subjectId),
    environments: {
      list: (scope: OcpTenantScope) => listBusinessEnvironments(deps, scope),
      create: (scope: OcpTenantScope, input: OcpEnvironmentCreateInput) =>
        createEnvironment(deps, scope, input),
      rotateIngestKey: (scope: OcpTenantScope, envId: string) =>
        rotateEnvironmentIngestKey(deps, scope, envId),
      disableIngestKey: (scope: OcpTenantScope, envId: string) =>
        disableEnvironmentIngestKey(deps, scope, envId),
      rotateHandshakeSecret: (scope: OcpTenantScope, envId: string) =>
        rotateEnvironmentHandshakeSecret(deps, scope, envId),
      disableHandshakeSecret: (scope: OcpTenantScope, envId: string) =>
        disableEnvironmentHandshakeSecret(deps, scope, envId),
      update: (scope: OcpTenantScope, envId: string, patch: OcpEnvironmentUpdateInput) =>
        updateEnvironmentSettings(deps, scope, envId, patch),
      purgeData: (scope: OcpTenantScope, envId: string, opts: { scope: "all" | "raw" }) =>
        purgeEnvironmentData(deps, scope, envId, opts),
    },
    registry: {
      snapshot: (
        opts: { scope: "platform" | "org"; orgId?: string } & Pick<
          OcpAuthPolicy,
          "allowedBusinessIds"
        >,
      ) => buildRegistrySnapshot(deps, opts),
      graph: (
        opts: { scope: "platform" | "org"; orgId?: string; hostLabel?: string } & Pick<
          OcpAuthPolicy,
          "allowedBusinessIds"
        >,
      ) => buildArchitectureGraph(deps, opts),
    },
    analytics: {
      overview: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getObservabilityOverview(deps, scope, filters),
      journeys: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getVisitorJourneys(deps, scope, filters),
      heatmaps: (
        scope: OcpTenantScope,
        filters: ObservabilityFilters & {
          pageVersion?: string;
          viewportBucket?: string;
          month?: string;
        },
      ) => getHeatmapReport(deps, scope, filters),
      attribution: (
        scope: OcpTenantScope,
        filters: ObservabilityFilters,
        policy?: Pick<OcpAuthPolicy, "canReadFinance" | "includeIdentifiers">,
      ) => getAttributionSummary(deps, scope, filters, policy),
      health: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getWebsiteHealth(deps, scope, filters),
      aiAgents: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getAiAgentsReport(deps, scope, filters),
      eventsAndReleases: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getStructuredEventsAndReleases(deps, scope, filters),
      funnels: (
        scope: OcpTenantScope,
        filters: ObservabilityFilters,
        opts?: { customFunnels?: OcpFunnelDefinition[] },
      ) => getConfigurableFunnels(deps, scope, filters, opts),
      formFriction: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getFormFrictionReport(deps, scope, filters),
      interactions: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getInteractionsReport(deps, scope, filters),
      media: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getMediaReport(deps, scope, filters),
      pagesAndSections: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getPageAndSectionReport(deps, scope, filters),
      deployments: (scope: OcpTenantScope, filters: ObservabilityFilters) =>
        getDeploymentComparisons(deps, scope, filters),
      experiments: (
        scope: OcpTenantScope,
        filters: ObservabilityFilters,
        policy?: Pick<OcpAuthPolicy, "canReadFinance">,
      ) => getExperimentComparisons(deps, scope, filters, policy),
      commercial: (
        scope: OcpTenantScope,
        filters: ObservabilityFilters,
        policy?: Pick<OcpAuthPolicy, "canReadFinance">,
      ) => getCommercialFunnelReport(deps, scope, filters, policy),
    },
    intelligence: {
      bundle: (
        scope: OcpTenantScope,
        filters: IntelligenceBundleOptions,
        policy?: Pick<OcpAuthPolicy, "canReadFinance">,
      ) => getIntelligenceContextBundle(deps, scope, filters, policy),
    },
    blueprints: {
      list: (scope: OcpTenantScope, opts?: { environmentId?: string; limit?: number }) =>
        listEnvironmentBlueprints(deps, scope, opts),
      get: (scope: OcpTenantScope, blueprintId: string) =>
        getBlueprintDetail(deps, scope, blueprintId),
      latest: (environmentId: string) => getLatestEnvironmentBlueprint(deps, environmentId),
      diff: (prev: OcpSiteBlueprint | null, next: OcpSiteBlueprint) => diffBlueprints(prev, next),
      store: (
        envRow: Pick<OcpEnvironmentRecord, "id" | "orgId" | "businessId">,
        rawBlueprint: unknown,
        opts?: { appVersion?: string; gitSha?: string | null },
      ) => verifyAndStoreBlueprint(deps, envRow, rawBlueprint, opts),
    },
    context: {
      get: (scope: OcpTenantScope, environmentId?: string | null) =>
        getBusinessContext(deps, scope, environmentId),
      upsert: (
        scope: OcpTenantScope,
        input: OcpBusinessContextInput,
        opts?: { environmentId?: string | null; updatedBy?: string | null },
      ) => upsertBusinessContext(deps, scope, input, opts),
    },
    publishing: {
      dispatch: (opts: DispatchOcpPublicationOptions) => dispatchOcpPublication(opts),
    },
    signals: {
      list: async (orgId: string, opts?: OcpListSignalsOptions) => {
        const rows = await deps.storage.listSignals(orgId, opts);
        return rows.map(hydrateSignalRecord);
      },
      get: async (orgId: string, signalId: string) => {
        const row = await deps.storage.getSignalById(orgId, signalId);
        return row ? hydrateSignalRecord(row) : null;
      },
      action: (orgId: string, signalId: string, input: OcpSignalActionInput, now?: Date) =>
        applySignalAction(deps, orgId, signalId, input, now),
      groups: async (
        orgId: string,
        opts?: { status?: OcpSignalLifecycleStatus; limit?: number },
      ) => {
        const rows = await deps.storage.listSignalGroups(orgId, opts);
        return rows.map(hydrateSignalGroupRecord);
      },
    },
    investigations: {
      list: async (
        orgId: string,
        opts?: { status?: OcpInvestigationStatus; limit?: number },
      ) => {
        const rows = await deps.storage.listInvestigations(orgId, opts);
        return rows.map(hydrateInvestigationRecord);
      },
      get: async (orgId: string, id: string) => {
        const row = await deps.storage.getInvestigationById(orgId, id);
        return row ? hydrateInvestigationRecord(row) : null;
      },
      updateStatus: async (
        orgId: string,
        id: string,
        status: OcpInvestigationStatus,
        now?: Date,
      ) => {
        const existing = await deps.storage.getInvestigationById(orgId, id);
        if (!existing) return null;
        const ts = now ?? (deps.clock ?? defaultOcpClock).now();
        const updated = { ...existing, status, updatedAt: ts };
        await deps.storage.upsertInvestigation(updated);
        return hydrateInvestigationRecord(updated);
      },
    },
    monitoring: {
      runSweep: (opts: RunMonitoringSweepOptions) => runMonitoringSweep(deps, opts),
      commandCentre: (opts: CommandCentreSnapshotOptions) =>
        getCommandCentreSnapshot(deps, opts),
      listClusters: async (orgId: string) => {
        const rows = await deps.storage.listBusinessClusters(orgId);
        return rows.map(hydrateClusterRecord);
      },
      upsertCluster: async (
        orgId: string,
        input: OcpBusinessClusterInput,
        opts?: { id?: string; now?: Date },
      ) => {
        const ts = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
        const existingRows = await deps.storage.listBusinessClusters(orgId);
        const existing = existingRows.find(
          (c) => (opts?.id && c.id === opts.id) || c.slug === input.slug,
        );
        const record = {
          id: existing?.id ?? opts?.id ?? (deps.ids ?? defaultOcpIdGenerator).newId(),
          orgId,
          name: input.name,
          slug: input.slug,
          description: input.description ?? null,
          criteriaJson: JSON.stringify(input.criteria),
          minCohortSize: input.minCohortSize ?? 3,
          enabled: input.enabled ?? true,
          createdAt: existing?.createdAt ?? ts,
          updatedAt: ts,
        };
        await deps.storage.upsertBusinessCluster(record);
        return hydrateClusterRecord(record);
      },
      deleteCluster: (orgId: string, clusterId: string) =>
        deps.storage.deleteBusinessCluster(orgId, clusterId),
      getConfig: async (
        orgId: string,
        scopeKind: OcpSignalScopeKind = "portfolio",
        scopeTargetId?: string,
      ) => {
        const targetId = scopeTargetId?.trim() || orgId;
        const row = await deps.storage.getMonitoringConfig(orgId, scopeKind, targetId);
        return row
          ? hydrateMonitoringConfigRecord(row)
          : defaultMonitoringConfig(orgId, scopeKind, targetId);
      },
      upsertConfig: async (
        orgId: string,
        input: OcpMonitoringConfigInput,
        opts?: { updatedBy?: string | null; now?: Date },
      ) => {
        const ts = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
        const targetId = input.scopeTargetId?.trim() || orgId;
        const existing = await deps.storage.getMonitoringConfig(
          orgId,
          input.scopeKind,
          targetId,
        );
        const record = {
          id: existing?.id ?? (deps.ids ?? defaultOcpIdGenerator).newId(),
          orgId,
          scopeKind: input.scopeKind,
          scopeTargetId: targetId,
          enabled: input.enabled ?? true,
          cadencesJson: JSON.stringify(input.cadences),
          notificationPolicyJson: JSON.stringify(input.notificationPolicy),
          budgetJson: JSON.stringify(input.budget),
          updatedBy: opts?.updatedBy ?? existing?.updatedBy ?? null,
          createdAt: existing?.createdAt ?? ts,
          updatedAt: ts,
        };
        await deps.storage.upsertMonitoringConfig(record);
        return hydrateMonitoringConfigRecord(record);
      },
      listJobs: async (
        orgId: string,
        opts?: {
          scopeKind?: OcpSignalScopeKind;
          scopeTargetId?: string;
          cadence?: OcpMonitoringCadence;
          limit?: number;
        },
      ) => {
        const rows = await deps.storage.listMonitoringJobs(orgId, opts);
        return rows.map(hydrateMonitoringJobRecord);
      },
      listUsage: (
        orgId: string,
        opts?: { sinceDay?: string; businessId?: string },
      ) => deps.storage.listInferenceUsage(orgId, opts),
      digest: (
        orgId: string,
        opts: {
          kind: "daily" | "weekly";
          allowedBusinessIds?: readonly string[] | null;
          totalBusinesses: number;
          now?: Date;
        },
      ) => generateAttentionDigest(deps, orgId, opts),
    },
    research: {
      execute: (opts: ExecuteExternalResearchOptions) =>
        executeExternalResearch(
          {
            ...deps,
            research: deps.research
              ? {
                  name: deps.research.name,
                  search: (sanitizedQuery, searchOpts) =>
                    deps.research!.search({
                      query: sanitizedQuery,
                      topic: searchOpts?.topic,
                      searchDepth: searchOpts?.searchDepth,
                      maxResults: searchOpts?.maxResults,
                    }),
                }
              : undefined,
          },
          opts,
        ),
      list: async (
        orgId: string,
        opts?: { investigationId?: string; limit?: number },
      ): Promise<OcpResearchRecord[]> => {
        const rows = await deps.storage.listResearchRecords(orgId, opts);
        return rows.map((r) => ({
          id: r.id,
          orgId: r.orgId,
          businessId: r.businessId ?? null,
          investigationId: r.investigationId ?? null,
          provider: r.provider,
          queryHash: r.queryHash,
          sanitizedQuery: r.sanitizedQuery,
          topic: r.topic as OcpResearchRecord["topic"],
          searchDepth: r.searchDepth as OcpResearchRecord["searchDepth"],
          sources: (() => {
            try {
              const p = JSON.parse(r.sourcesJson);
              return Array.isArray(p) ? p : [];
            } catch {
              return [];
            }
          })(),
          cacheHit: r.cacheHit,
          latencyMs: r.latencyMs,
          estimatedCostMicroUsd: r.estimatedCostMicroUsd,
          expiresAt: r.expiresAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
        }));
      },
    },
    system2: {
      run: (orgId: string, investigationId: string, opts?: RunSystem2InvestigationOptions) =>
        runSystem2Investigation(deps, orgId, investigationId, opts),
      listRuns: async (
        orgId: string,
        opts?: { investigationId?: string; limit?: number },
      ) => {
        const rows = await deps.storage.listSystem2Runs(orgId, opts);
        return rows.map((r) => {
          try {
            return JSON.parse(r.resultJson);
          } catch {
            return r;
          }
        });
      },
    },
    decisions: {
      list: (
        orgId: string,
        opts?: { businessId?: string; status?: OcpDecisionStatus; limit?: number },
      ) => listDecisions(deps, orgId, opts),
      get: (orgId: string, decisionId: string) => getDecision(deps, orgId, decisionId),
      create: (
        orgId: string,
        input: OcpDecisionCreateInput,
        opts: CreateDecisionProposalOptions,
      ) => createDecisionProposal(deps, orgId, input, opts),
      update: (
        orgId: string,
        decisionId: string,
        patch: DecisionProposalPatch,
        opts: UpdateDecisionProposalOptions,
      ) => updateDecisionProposal(deps, orgId, decisionId, patch, opts),
      action: (
        orgId: string,
        decisionId: string,
        input: OcpDecisionActionInput,
        opts: ApplyDecisionActionOptions,
      ) => applyDecisionAction(deps, orgId, decisionId, input, opts),
      execute: (
        orgId: string,
        decisionId: string,
        opts: ExecuteApprovedDecisionOptions,
      ) => executeApprovedDecision(deps, orgId, decisionId, opts),
      rollback: (
        orgId: string,
        executionId: string,
        opts: RollbackDecisionExecutionOptions,
      ) => rollbackDecisionExecution(deps, orgId, executionId, opts),
      evaluateEmergencyRollback: (
        orgId: string,
        executionId: string,
        healthMetrics: EmergencyRollbackHealthMetrics,
        opts?: EvaluateEmergencyRollbackOptions,
      ) => evaluateEmergencyRollback(deps, orgId, executionId, healthMetrics, opts),
      listExecutions: async (
        orgId: string,
        opts?: { decisionId?: string; limit?: number },
      ) => {
        const rows = await deps.storage.listDecisionExecutions(orgId, opts);
        return rows.map(hydrateExecutionReceipt);
      },
    },
    experiments: {
      list: async (
        orgId: string,
        opts?: { businessId?: string; status?: OcpExperimentStatus; limit?: number },
      ) => {
        const rows = await deps.storage.listExperiments(orgId, opts);
        return rows.map(hydrateExperimentRecord);
      },
      get: async (orgId: string, experimentId: string) => {
        const row = await deps.storage.getExperimentById(orgId, experimentId);
        return row ? hydrateExperimentRecord(row) : null;
      },
      create: (orgId: string, input: OcpExperimentCreateInput, opts?: { now?: Date }) =>
        createExperiment(deps, orgId, input, opts),
      start: (orgId: string, experimentId: string, now?: Date) =>
        startExperiment(deps, orgId, experimentId, now),
      assignVariant: assignExperimentVariant,
      recordExposure: (
        orgId: string,
        experimentId: string,
        sessionKey: string,
        opts?: { variant?: string; converted?: boolean; now?: Date },
      ) => recordExperimentExposure(deps, orgId, experimentId, sessionKey, opts),
      analyze: (orgId: string, experimentId: string, opts?: AnalyzeExperimentOptions) =>
        analyzeExperiment(deps, orgId, experimentId, opts),
      complete: (orgId: string, experimentId: string, opts?: AnalyzeExperimentOptions) =>
        completeExperiment(deps, orgId, experimentId, opts),
    },
    evaluations: {
      list: async (
        orgId: string,
        opts?: { decisionId?: string; businessId?: string; limit?: number },
      ) => {
        const rows = await deps.storage.listOutcomeEvaluations(orgId, opts);
        return rows.map(hydrateOutcomeEvaluation);
      },
      evaluate: (orgId: string, opts: EvaluateDecisionOutcomeOptions) =>
        evaluateDecisionOutcome(deps, orgId, opts),
    },
    knowledge: {
      query: (orgId: string, opts: QueryRelevantKnowledgeOptions) =>
        queryRelevantKnowledge(deps, orgId, opts),
      record: (orgId: string, input: RecordBusinessKnowledgeInput, opts?: { now?: Date }) =>
        recordBusinessKnowledge(deps, orgId, input, opts),
      supersede: (
        orgId: string,
        oldId: string,
        replacementInput: RecordBusinessKnowledgeInput,
        opts?: { now?: Date },
      ) => supersedeBusinessKnowledge(deps, orgId, oldId, replacementInput, opts),
    },
    providers: {
      listConfigs: async (orgId: string): Promise<OcpProviderPolicy[]> => {
        const rows = await deps.storage.listProviderConfigs(orgId);
        return rows.map((r) => ({
          provider: r.provider as OcpProviderPolicy["provider"],
          mode: r.mode as OcpProviderPolicy["mode"],
          model: r.model ?? null,
          dailyCallLimit: r.dailyCallLimit,
          dailyTokenLimit: r.dailyTokenLimit,
          dailyCostMicroUsdLimit: r.dailyCostMicroUsdLimit,
          timeoutMs: r.timeoutMs,
          cacheTtlMinutes: r.cacheTtlMinutes,
          updatedAt: r.updatedAt.toISOString(),
          updatedBy: r.updatedBy ?? undefined,
        }));
      },
      upsertConfig: async (
        orgId: string,
        policy: OcpProviderPolicy,
        opts?: { updatedBy?: string | null; now?: Date },
      ): Promise<OcpProviderPolicy> => {
        const ts = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
        const existing = await deps.storage.getProviderConfig(orgId, policy.provider);
        const record = {
          id: existing?.id ?? (deps.ids ?? defaultOcpIdGenerator).newId(),
          orgId,
          provider: policy.provider,
          mode: policy.mode,
          model: policy.model ?? null,
          dailyCallLimit: policy.dailyCallLimit,
          dailyTokenLimit: policy.dailyTokenLimit,
          dailyCostMicroUsdLimit: policy.dailyCostMicroUsdLimit,
          timeoutMs: policy.timeoutMs,
          cacheTtlMinutes: policy.cacheTtlMinutes,
          updatedBy: opts?.updatedBy ?? existing?.updatedBy ?? null,
          updatedAt: ts,
        };
        await deps.storage.upsertProviderConfig(record);
        return {
          provider: record.provider as OcpProviderPolicy["provider"],
          mode: record.mode as OcpProviderPolicy["mode"],
          model: record.model,
          dailyCallLimit: record.dailyCallLimit,
          dailyTokenLimit: record.dailyTokenLimit,
          dailyCostMicroUsdLimit: record.dailyCostMicroUsdLimit,
          timeoutMs: record.timeoutMs,
          cacheTtlMinutes: record.cacheTtlMinutes,
          updatedAt: ts.toISOString(),
          updatedBy: record.updatedBy ?? undefined,
        };
      },
    },
    maintenance: {
      pruneExpiredRawEvents: (now?: Date) => pruneExpiredOcpRawEvents(deps, now),
      pruneExpiredHandshakeReplays: (now?: Date) => pruneExpiredHandshakeReplays(deps, now),
    },
  };
}

export type OcpHost = ReturnType<typeof createOcpHost>;
