import type {
  OcpBusinessContextInput,
  OcpEnvironmentCreateInput,
  OcpEnvironmentUpdateInput,
  OcpEventAuthority,
  OcpEventBatchInput,
  OcpFunnelDefinition,
  OcpHandshakeInput,
  OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import type {
  OcpAuthPolicy,
  OcpEnvironmentRecord,
  OcpHostDeps,
  OcpTenantScope,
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
      opts?: { authority?: OcpEventAuthority },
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
    maintenance: {
      pruneExpiredRawEvents: (now?: Date) => pruneExpiredOcpRawEvents(deps, now),
      pruneExpiredHandshakeReplays: (now?: Date) => pruneExpiredHandshakeReplays(deps, now),
    },
  };
}

export type OcpHost = ReturnType<typeof createOcpHost>;
