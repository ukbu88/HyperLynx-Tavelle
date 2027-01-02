import type { HyperlynxPackageManifest } from "@hyperlynx/ocp-contracts";
import type {
  OcpBlueprintRecord,
  OcpBusinessClusterRecord,
  OcpBusinessContextRecord,
  OcpBusinessKnowledgeStorageRecord,
  OcpCommercialOutcome,
  OcpCommercialOutcomesAdapter,
  OcpConnectorCredentialRecord,
  OcpDailyAiAgentMetricRecord,
  OcpDailyCtaMetricRecord,
  OcpDailyCustomEventRecord,
  OcpDailyFormMetricRecord,
  OcpDailyGeoMetricRecord,
  OcpDailyIntentMetricRecord,
  OcpDailyMediaMetricRecord,
  OcpDailyNavigationMetricRecord,
  OcpDailyPageMetricRecord,
  OcpDailySectionMetricRecord,
  OcpDecisionExecutionStorageRecord,
  OcpDecisionStorageRecord,
  OcpDeploymentRecord,
  OcpEnvironmentRecord,
  OcpExperimentExposureStorageRecord,
  OcpExperimentStorageRecord,
  OcpHandshakeReplayRecord,
  OcpHeatmapBucketRecord,
  OcpHostDeps,
  OcpInferenceUsageDailyRecord,
  OcpInvestigationStorageRecord,
  OcpLeadAttributionRecord,
  OcpMonitoringConfigRecord,
  OcpMonitoringJobStorageRecord,
  OcpOutcomeEvaluationStorageRecord,
  OcpProviderConfigStorageRecord,
  OcpRawEventRecord,
  OcpResearchCacheRecord,
  OcpResearchStorageRecord,
  OcpSessionRecord,
  OcpSignalGroupStorageRecord,
  OcpSignalStorageRecord,
  OcpStorageAdapter,
  OcpSystem1CacheRecord,
  OcpSystem2RunStorageRecord,
} from "./adapters.js";
import { createAesGcmSecretManager } from "./crypto.js";
import { createOcpHost } from "./host.js";

function mergeCountMap(rawJson: string, keys: readonly string[]): string {
  if (keys.length === 0) return rawJson;
  let map: Record<string, number> = {};
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      map = parsed as Record<string, number>;
    }
  } catch {
    map = {};
  }
  for (const key of keys) {
    if (!key) continue;
    map[key] = (typeof map[key] === "number" ? map[key] : 0) + 1;
  }
  return JSON.stringify(map);
}

/**
 * Lightweight in-memory OCP storage adapter for tests and independent reference hosts.
 * Zero external database dependencies.
 */
export function createInMemoryOcpStorage(): OcpStorageAdapter & {
  addBusinessLabel(id: string, name: string): void;
  addConnectorCredential(cred: OcpConnectorCredentialRecord): void;
  getRawEvents(): OcpRawEventRecord[];
  getReplays(): OcpHandshakeReplayRecord[];
} {
  const packages = new Map<string, HyperlynxPackageManifest>();
  const businessLabels = new Map<string, string>();
  const environments = new Map<string, OcpEnvironmentRecord>();
  const credentials = new Map<string, OcpConnectorCredentialRecord>();
  const replays = new Map<string, OcpHandshakeReplayRecord>();
  const deployments: OcpDeploymentRecord[] = [];
  const blueprints = new Map<string, OcpBlueprintRecord>();
  const rawEvents = new Map<string, OcpRawEventRecord>();
  const sessions = new Map<string, OcpSessionRecord>();
  const dailyPages = new Map<string, OcpDailyPageMetricRecord>();
  const dailySections = new Map<string, OcpDailySectionMetricRecord>();
  const dailyIntents = new Map<string, OcpDailyIntentMetricRecord>();
  const dailyCustom = new Map<string, OcpDailyCustomEventRecord>();
  const dailyAgents = new Map<string, OcpDailyAiAgentMetricRecord>();
  const dailyForms = new Map<string, OcpDailyFormMetricRecord>();
  const dailyCtas = new Map<string, OcpDailyCtaMetricRecord>();
  const dailyMedia = new Map<string, OcpDailyMediaMetricRecord>();
  const dailyNav = new Map<string, OcpDailyNavigationMetricRecord>();
  const dailyGeo = new Map<string, OcpDailyGeoMetricRecord>();
  const businessContexts = new Map<string, OcpBusinessContextRecord>();
  const heatmaps = new Map<string, OcpHeatmapBucketRecord>();
  const attributions = new Map<string, OcpLeadAttributionRecord>();
  const businessClusters = new Map<string, OcpBusinessClusterRecord>();
  const monitoringConfigs = new Map<string, OcpMonitoringConfigRecord>();
  const signals = new Map<string, OcpSignalStorageRecord>();
  const signalGroups = new Map<string, OcpSignalGroupStorageRecord>();
  const investigations = new Map<string, OcpInvestigationStorageRecord>();
  const monitoringJobs = new Map<string, OcpMonitoringJobStorageRecord>();
  const system1Cache = new Map<string, OcpSystem1CacheRecord>();
  const inferenceUsage = new Map<string, OcpInferenceUsageDailyRecord>();
  const researchCache = new Map<string, OcpResearchCacheRecord>();
  const researchRecords = new Map<string, OcpResearchStorageRecord>();
  const system2Runs = new Map<string, OcpSystem2RunStorageRecord>();
  const decisions = new Map<string, OcpDecisionStorageRecord>();
  const decisionExecutions = new Map<string, OcpDecisionExecutionStorageRecord>();
  const experiments = new Map<string, OcpExperimentStorageRecord>();
  const experimentExposures = new Map<string, OcpExperimentExposureStorageRecord>();
  const outcomeEvaluations = new Map<string, OcpOutcomeEvaluationStorageRecord>();
  const businessKnowledge = new Map<string, OcpBusinessKnowledgeStorageRecord>();
  const providerConfigs = new Map<string, OcpProviderConfigStorageRecord>();

  const storage: OcpStorageAdapter & {
    addBusinessLabel(id: string, name: string): void;
    addConnectorCredential(cred: OcpConnectorCredentialRecord): void;
    getRawEvents(): OcpRawEventRecord[];
    getReplays(): OcpHandshakeReplayRecord[];
  } = {
    addBusinessLabel(id, name) {
      businessLabels.set(id, name);
    },
    addConnectorCredential(cred) {
      credentials.set(cred.id, cred);
    },
    getRawEvents() {
      return [...rawEvents.values()];
    },
    getReplays() {
      return [...replays.values()];
    },

    async upsertPackages(list) {
      for (const pkg of list) packages.set(pkg.name, pkg);
    },
    async listPackages() {
      return [...packages.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    async listBusinessLabels() {
      return [...businessLabels.entries()].map(([id, name]) => ({ id, name }));
    },

    async listEnvironments(opts) {
      return [...environments.values()]
        .filter((e) => {
          if (opts.scope === "business") return e.orgId === opts.orgId && e.businessId === opts.businessId;
          if (opts.scope === "org") return e.orgId === opts.orgId;
          return true;
        })
        .sort((a, b) => a.name.localeCompare(b.name) || a.environment.localeCompare(b.environment));
    },
    async listActiveEnvironments() {
      return [...environments.values()].filter((e) => e.status === "active");
    },
    async getEnvironmentById(scope, envId) {
      const e = environments.get(envId);
      if (!e || e.orgId !== scope.orgId || e.businessId !== scope.businessId) return null;
      return { ...e };
    },
    async getEnvironmentByIngestKey(ingestKey) {
      for (const e of environments.values()) {
        if (e.ingestKey === ingestKey && e.status === "active") return { ...e };
      }
      return null;
    },
    async getEnvironmentBySiteKey(scope, siteKey) {
      for (const e of environments.values()) {
        if (e.orgId === scope.orgId && e.businessId === scope.businessId && e.siteKey === siteKey && e.status === "active") {
          return { ...e };
        }
      }
      return null;
    },
    async getFirstActiveEnvironment(scope) {
      for (const e of environments.values()) {
        if (e.orgId === scope.orgId && e.businessId === scope.businessId && e.status === "active") {
          return { ...e };
        }
      }
      return null;
    },
    async getEnvironmentByAppEnv(scope, appId, environment) {
      for (const e of environments.values()) {
        if (e.orgId === scope.orgId && e.businessId === scope.businessId && e.appId === appId && e.environment === environment) {
          return { ...e };
        }
      }
      return null;
    },
    async insertEnvironment(record) {
      environments.set(record.id, { ...record });
    },
    async updateEnvironment(envId, patch) {
      const existing = environments.get(envId);
      if (existing) environments.set(envId, { ...existing, ...patch });
    },
    async purgeEnvironmentData(envId, scope, now) {
      for (const [k, v] of rawEvents) if (v.environmentId === envId) rawEvents.delete(k);
      if (scope === "all") {
        for (const [k, v] of sessions) if (v.environmentId === envId) sessions.delete(k);
        for (const [k, v] of dailyPages) if (v.environmentId === envId) dailyPages.delete(k);
        for (const [k, v] of dailySections) if (v.environmentId === envId) dailySections.delete(k);
        for (const [k, v] of dailyIntents) if (v.environmentId === envId) dailyIntents.delete(k);
        for (const [k, v] of dailyCustom) if (v.environmentId === envId) dailyCustom.delete(k);
        for (const [k, v] of dailyAgents) if (v.environmentId === envId) dailyAgents.delete(k);
        for (const [k, v] of dailyForms) if (v.environmentId === envId) dailyForms.delete(k);
        for (const [k, v] of dailyCtas) if (v.environmentId === envId) dailyCtas.delete(k);
        for (const [k, v] of dailyMedia) if (v.environmentId === envId) dailyMedia.delete(k);
        for (const [k, v] of dailyNav) if (v.environmentId === envId) dailyNav.delete(k);
        for (const [k, v] of dailyGeo) if (v.environmentId === envId) dailyGeo.delete(k);
        for (const [k, v] of heatmaps) if (v.environmentId === envId) heatmaps.delete(k);
        const env = environments.get(envId);
        if (env) {
          environments.set(envId, { ...env, lastEventAt: null, healthStatus: "pending", lastError: null, updatedAt: now });
        }
      }
    },

    async listActiveConnectorCredentials() {
      return [...credentials.values()].filter((c) => c.status === "active");
    },

    async reserveHandshakeReplay(record) {
      if (replays.has(record.replayKey)) return false;
      replays.set(record.replayKey, { ...record });
      return true;
    },
    async pruneExpiredHandshakeReplays(cutoff) {
      let count = 0;
      for (const [k, v] of replays) {
        if (v.expiresAt.getTime() < cutoff.getTime()) {
          replays.delete(k);
          count += 1;
        }
      }
      return count;
    },

    async getLatestDeployment(environmentId, opts) {
      const list = deployments
        .filter((d) => d.environmentId === environmentId && (!opts?.appVersion || d.appVersion === opts.appVersion))
        .sort((a, b) => b.deployedAt.getTime() - a.deployedAt.getTime());
      return list[0] ? { ...list[0] } : null;
    },
    async listDeployments(scope, limit) {
      return deployments
        .filter((d) => d.orgId === scope.orgId && d.businessId === scope.businessId)
        .sort((a, b) => b.deployedAt.getTime() - a.deployedAt.getTime())
        .slice(0, limit);
    },
    async insertDeployment(record) {
      deployments.push({ ...record });
    },
    async updateDeployment(deploymentId, patch) {
      const idx = deployments.findIndex((d) => d.id === deploymentId);
      if (idx >= 0) {
        deployments[idx] = { ...deployments[idx]!, ...patch };
      }
    },

    async getBlueprintByHash(environmentId, contentHash) {
      const needle = contentHash.toLowerCase();
      for (const bp of blueprints.values()) {
        if (bp.environmentId === environmentId && bp.contentHash.toLowerCase() === needle) {
          return { ...bp };
        }
      }
      return null;
    },
    async getBlueprintById(scope, blueprintId) {
      const bp = blueprints.get(blueprintId);
      if (!bp || bp.orgId !== scope.orgId || bp.businessId !== scope.businessId) return null;
      return { ...bp };
    },
    async getLatestBlueprint(environmentId) {
      const list = [...blueprints.values()]
        .filter((bp) => bp.environmentId === environmentId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return list[0] ? { ...list[0] } : null;
    },
    async listBlueprints(scope, opts) {
      return [...blueprints.values()]
        .filter(
          (bp) =>
            bp.orgId === scope.orgId &&
            bp.businessId === scope.businessId &&
            (!opts?.environmentId || bp.environmentId === opts.environmentId),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, opts?.limit ?? 50)
        .map((bp) => ({ ...bp }));
    },
    async insertBlueprint(record) {
      const dup = [...blueprints.values()].some(
        (bp) =>
          bp.environmentId === record.environmentId &&
          bp.contentHash.toLowerCase() === record.contentHash.toLowerCase(),
      );
      if (!dup) blueprints.set(record.id, { ...record });
    },

    async insertRawEventIfAbsent(record) {
      const key = `${record.environmentId}:${record.eventId}`;
      if (rawEvents.has(key)) return false;
      rawEvents.set(key, { ...record });
      return true;
    },
    async listRawErrors(scope, sinceDate) {
      return [...rawEvents.values()]
        .filter((e) => e.orgId === scope.orgId && e.businessId === scope.businessId && e.eventType === "client_error" && e.receivedAt.getTime() >= sinceDate.getTime())
        .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
    },
    async listRawEventsSummary(scope, sinceDate) {
      let total = 0;
      let lateCount = 0;
      const sinceMs = sinceDate.getTime();
      for (const e of rawEvents.values()) {
        if (
          e.orgId === scope.orgId &&
          e.businessId === scope.businessId &&
          e.receivedAt.getTime() >= sinceMs
        ) {
          total += 1;
          if (e.isLate) lateCount += 1;
        }
      }
      return { total, lateCount };
    },
    async pruneExpiredRawEvents(environmentId, cutoff) {
      let count = 0;
      for (const [k, v] of rawEvents) {
        if (v.environmentId === environmentId && v.receivedAt.getTime() < cutoff.getTime()) {
          rawEvents.delete(k);
          count += 1;
        }
      }
      return count;
    },

    async getSession(environmentId, sessionKey) {
      for (const s of sessions.values()) {
        if (s.environmentId === environmentId && s.sessionKey === sessionKey) return { ...s };
      }
      return null;
    },
    async insertSession(record) {
      sessions.set(record.id, { ...record });
    },
    async updateSession(sessionId, patch) {
      const existing = sessions.get(sessionId);
      if (existing) sessions.set(sessionId, { ...existing, ...patch });
    },
    async listSessions(scope, sinceDate, opts) {
      return [...sessions.values()]
        .filter((s) => s.orgId === scope.orgId && s.businessId === scope.businessId && s.startedAt.getTime() >= sinceDate.getTime() && (!opts?.sourceChannel || s.sourceChannel === opts.sourceChannel))
        .slice(0, opts?.limit ?? 100_000);
    },

    async incrementDailyPageMetric(key, inc, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.path}|${key.deviceCategory}|${key.sourceChannel}`;
      const existing = dailyPages.get(mapKey);
      if (existing) {
        for (const [k, v] of Object.entries(inc)) {
          (existing as unknown as Record<string, number>)[k] =
            ((existing as unknown as Record<string, number>)[k] ?? 0) + v;
        }
        existing.updatedAt = now;
      } else {
        dailyPages.set(mapKey, { ...key, ...inc, updatedAt: now });
      }
    },
    async listDailyPageMetrics(scope, sinceDay) {
      return [...dailyPages.values()].filter((r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay);
    },

    async incrementDailySectionMetric(key, inc, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.path}|${key.sectionId}|${key.deviceCategory}`;
      const existing = dailySections.get(mapKey);
      if (existing) {
        existing.impressions += inc.impressions;
        existing.activeViewMsSum += inc.activeViewMsSum;
        existing.exitsAfter += inc.exitsAfter;
        existing.ctaClicks += inc.ctaClicks;
        existing.updatedAt = now;
      } else {
        dailySections.set(mapKey, { ...key, ...inc, updatedAt: now });
      }
    },
    async listDailySectionMetrics(scope, sinceDay) {
      return [...dailySections.values()].filter((r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay);
    },

    async incrementDailyIntentMetric(key, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.intentCategory}|${key.intentName}|${key.path}|${key.deviceCategory}`;
      const existing = dailyIntents.get(mapKey);
      if (existing) {
        existing.count += 1;
        existing.updatedAt = now;
      } else {
        dailyIntents.set(mapKey, { ...key, count: 1, updatedAt: now });
      }
    },
    async listDailyIntentMetrics(scope, sinceDay) {
      return [...dailyIntents.values()].filter((r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay);
    },

    async incrementDailyCustomEvent(key, inc, maxDistinctPerDay, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.eventName}|${key.path}|${key.deviceCategory}`;
      const existing = dailyCustom.get(mapKey);
      if (existing) {
        existing.count += 1;
        existing.valueSum += inc.valueInt;
        existing.updatedAt = now;
        return true;
      }
      const distinct = new Set<string>();
      for (const r of dailyCustom.values()) {
        if (r.environmentId === key.environmentId && r.day === key.day) distinct.add(r.eventName);
      }
      if (!distinct.has(key.eventName) && distinct.size >= maxDistinctPerDay) {
        return false;
      }
      dailyCustom.set(mapKey, {
        ...key,
        count: 1,
        valueSum: inc.valueInt,
        propsSampleJson: inc.propsSampleJson,
        updatedAt: now,
      });
      return true;
    },
    async listDailyCustomEvents(scope, sinceDay) {
      return [...dailyCustom.values()].filter((r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay);
    },

    async incrementDailyAiAgentMetric(key, inc, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.path}|${key.agentName}|${key.agentClass}|${key.detectionMethod}`;
      const existing = dailyAgents.get(mapKey);
      if (existing) {
        existing.hits += 1;
        existing.jsHits += inc.jsHits;
        if (inc.occurredAt.getTime() > existing.lastSeenAt.getTime()) existing.lastSeenAt = inc.occurredAt;
        existing.updatedAt = now;
      } else {
        dailyAgents.set(mapKey, { ...key, hits: 1, jsHits: inc.jsHits, lastSeenAt: inc.occurredAt, updatedAt: now });
      }
    },
    async listDailyAiAgentMetrics(scope, sinceDay, limit) {
      return [...dailyAgents.values()]
        .filter((r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay)
        .slice(0, limit);
    },

    async incrementHeatmapBucket(key, inc, now) {
      const mapKey = `${key.environmentId}|${key.month}|${key.path}|${key.pageVersion}|${key.viewportBucket}|${key.sectionId}|${key.semanticTarget}|${key.gridX}|${key.gridY}`;
      const existing = heatmaps.get(mapKey);
      if (existing) {
        existing.clicks += 1;
        existing.frustrationClicks += inc.frustration;
        existing.nonInteractiveClicks += inc.nonInteractive;
        existing.updatedAt = now;
      } else {
        heatmaps.set(mapKey, {
          ...key,
          clicks: 1,
          frustrationClicks: inc.frustration,
          nonInteractiveClicks: inc.nonInteractive,
          updatedAt: now,
        });
      }
    },
    async listHeatmapBuckets(scope) {
      return [...heatmaps.values()].filter((r) => r.orgId === scope.orgId && r.businessId === scope.businessId);
    },

    async incrementDailyFormMetric(key, inc, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.formId}|${key.path}|${key.deviceCategory}`;
      const existing = dailyForms.get(mapKey);
      const focusedKeys = inc.lastFocusedField ? [inc.lastFocusedField] : [];
      const errKeys = inc.errorFields ?? [];
      if (existing) {
        existing.starts += inc.starts;
        existing.submitAttempts += inc.submitAttempts;
        existing.validationErrors += inc.validationErrors;
        existing.abandons += inc.abandons;
        existing.lastFocusedFieldsJson = mergeCountMap(existing.lastFocusedFieldsJson, focusedKeys);
        existing.errorFieldsJson = mergeCountMap(existing.errorFieldsJson, errKeys);
        existing.updatedAt = now;
      } else {
        dailyForms.set(mapKey, {
          ...key,
          starts: inc.starts,
          submitAttempts: inc.submitAttempts,
          validationErrors: inc.validationErrors,
          abandons: inc.abandons,
          lastFocusedFieldsJson: mergeCountMap("{}", focusedKeys),
          errorFieldsJson: mergeCountMap("{}", errKeys),
          updatedAt: now,
        });
      }
    },
    async listDailyFormMetrics(scope, sinceDay) {
      return [...dailyForms.values()].filter(
        (r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay,
      );
    },

    async incrementDailyCtaMetric(key, inc, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.targetId}|${key.sectionId}|${key.path}|${key.deviceCategory}`;
      const existing = dailyCtas.get(mapKey);
      if (existing) {
        existing.impressions += inc.impressions;
        existing.clicks += inc.clicks;
        if (key.intent && !existing.intent) existing.intent = key.intent;
        existing.updatedAt = now;
      } else {
        dailyCtas.set(mapKey, {
          ...key,
          impressions: inc.impressions,
          clicks: inc.clicks,
          updatedAt: now,
        });
      }
    },
    async listDailyCtaMetrics(scope, sinceDay) {
      return [...dailyCtas.values()].filter(
        (r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay,
      );
    },

    async incrementDailyMediaMetric(key, inc, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.mediaId}|${key.sectionId}|${key.path}|${key.deviceCategory}`;
      const existing = dailyMedia.get(mapKey);
      if (existing) {
        existing.plays += inc.plays;
        existing.progress25 += inc.progress25;
        existing.progress50 += inc.progress50;
        existing.progress75 += inc.progress75;
        existing.progress100 += inc.progress100;
        existing.updatedAt = now;
      } else {
        dailyMedia.set(mapKey, { ...key, ...inc, updatedAt: now });
      }
    },
    async listDailyMediaMetrics(scope, sinceDay) {
      return [...dailyMedia.values()].filter(
        (r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay,
      );
    },

    async incrementDailyNavigationMetric(key, now) {
      const mapKey = `${key.environmentId}|${key.day}|${key.fromPath}|${key.toPath}|${key.navRegion}|${key.deviceCategory}`;
      const existing = dailyNav.get(mapKey);
      if (existing) {
        existing.clicks += 1;
        if (key.label && !existing.label) existing.label = key.label;
        existing.updatedAt = now;
      } else {
        dailyNav.set(mapKey, { ...key, clicks: 1, updatedAt: now });
      }
    },
    async listDailyNavigationMetrics(scope, sinceDay) {
      return [...dailyNav.values()].filter(
        (r) => r.orgId === scope.orgId && r.businessId === scope.businessId && r.day >= sinceDay,
      );
    },

    async incrementDailyGeoMetric(delta) {
      const mapKey = `${delta.environmentId}|${delta.day}|${delta.countryCode}|${delta.regionCode}|${delta.city}|${delta.postalCode}`;
      const existing = dailyGeo.get(mapKey);
      if (existing) {
        existing.sessions += delta.sessions;
        existing.pageviews += delta.pageviews;
        existing.intentClicks += delta.intentClicks;
        existing.conversions += delta.conversions;
        if (!existing.regionName && delta.regionName) existing.regionName = delta.regionName;
        existing.updatedAt = delta.updatedAt;
      } else {
        dailyGeo.set(mapKey, { ...delta });
      }
    },
    async listDailyGeoMetrics(scope, opts) {
      return [...dailyGeo.values()].filter(
        (r) =>
          r.orgId === scope.orgId &&
          r.businessId === scope.businessId &&
          r.day >= opts.sinceDay &&
          (!opts.environmentId || r.environmentId === opts.environmentId),
      );
    },

    async getBusinessContext(scope, environmentId) {
      const mapKey = `${scope.orgId}|${scope.businessId}|${environmentId}`;
      const found = businessContexts.get(mapKey);
      return found ? { ...found } : null;
    },
    async upsertBusinessContext(record) {
      const mapKey = `${record.orgId}|${record.businessId}|${record.environmentId}`;
      businessContexts.set(mapKey, { ...record });
    },

    async getLeadAttributionByExternalRef(scope, externalReference) {
      for (const a of attributions.values()) {
        if (a.orgId === scope.orgId && a.businessId === scope.businessId && a.externalReference === externalReference) {
          return { ...a };
        }
      }
      return null;
    },
    async insertLeadAttribution(record) {
      attributions.set(record.id, { ...record });
    },
    async listLeadAttributions(scope, sinceDate) {
      return [...attributions.values()]
        .filter((a) => a.orgId === scope.orgId && a.businessId === scope.businessId && a.submittedAt.getTime() >= sinceDate.getTime())
        .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
    },
    async anonymiseSubjectAttributions(scope, subjectId, now) {
      for (const a of attributions.values()) {
        if (a.orgId === scope.orgId && a.businessId === scope.businessId && a.clientId === subjectId) {
          a.clientId = null;
          a.updatedAt = now;
        }
      }
    },

    // Phase 05: Business clusters
    async listBusinessClusters(orgId) {
      return [...businessClusters.values()]
        .filter((c) => c.orgId === orgId)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => ({ ...c }));
    },
    async upsertBusinessCluster(record) {
      for (const [k, existing] of businessClusters) {
        if (existing.orgId === record.orgId && existing.slug === record.slug && k !== record.id) {
          businessClusters.set(k, { ...record, id: k, createdAt: existing.createdAt });
          return;
        }
      }
      const existing = businessClusters.get(record.id);
      businessClusters.set(record.id, {
        ...record,
        createdAt: existing?.createdAt ?? record.createdAt,
      });
    },
    async deleteBusinessCluster(orgId, clusterId) {
      const existing = businessClusters.get(clusterId);
      if (existing && existing.orgId === orgId) {
        businessClusters.delete(clusterId);
      }
    },

    // Phase 05: Monitoring configs
    async getMonitoringConfig(orgId, scopeKind, scopeTargetId) {
      const key = `${orgId}|${scopeKind}|${scopeTargetId}`;
      const found = monitoringConfigs.get(key);
      return found ? { ...found } : null;
    },
    async listMonitoringConfigs(orgId) {
      return [...monitoringConfigs.values()]
        .filter((c) => c.orgId === orgId)
        .map((c) => ({ ...c }));
    },
    async upsertMonitoringConfig(record) {
      const key = `${record.orgId}|${record.scopeKind}|${record.scopeTargetId}`;
      const existing = monitoringConfigs.get(key);
      monitoringConfigs.set(key, {
        ...record,
        id: existing?.id ?? record.id,
        createdAt: existing?.createdAt ?? record.createdAt,
      });
    },

    // Phase 05: Signals
    async getSignalById(orgId, signalId) {
      const found = signals.get(signalId);
      if (!found || found.orgId !== orgId) return null;
      return { ...found };
    },
    async getSignalByFingerprint(orgId, scopeKind, scopeTargetId, fingerprint) {
      for (const s of signals.values()) {
        if (
          s.orgId === orgId &&
          s.scopeKind === scopeKind &&
          s.scopeTargetId === scopeTargetId &&
          s.fingerprint === fingerprint
        ) {
          return { ...s };
        }
      }
      return null;
    },
    async listSignals(orgId, opts) {
      const statusSet = opts?.statuses ? new Set(opts.statuses) : null;
      return [...signals.values()]
        .filter((s) => {
          if (s.orgId !== orgId) return false;
          if (opts?.businessId && s.businessId !== opts.businessId) return false;
          if (opts?.status && s.status !== opts.status) return false;
          if (statusSet && !statusSet.has(s.status)) return false;
          if (opts?.severity && s.severity !== opts.severity) return false;
          if (opts?.category && s.category !== opts.category) return false;
          if (opts?.groupId && s.groupId !== opts.groupId) return false;
          return true;
        })
        .sort((a, b) => b.priorityScore - a.priorityScore || b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
        .slice(0, opts?.limit ?? 200)
        .map((s) => ({ ...s }));
    },
    async upsertSignal(record) {
      for (const [k, existing] of signals) {
        if (
          k !== record.id &&
          existing.orgId === record.orgId &&
          existing.scopeKind === record.scopeKind &&
          existing.scopeTargetId === record.scopeTargetId &&
          existing.fingerprint === record.fingerprint
        ) {
          signals.set(k, { ...record, id: k });
          return;
        }
      }
      signals.set(record.id, { ...record });
    },

    // Phase 05: Signal groups
    async listSignalGroups(orgId, opts) {
      return [...signalGroups.values()]
        .filter((g) => g.orgId === orgId && (!opts?.status || g.status === opts.status))
        .sort((a, b) => b.priorityScore - a.priorityScore || b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((g) => ({ ...g }));
    },
    async upsertSignalGroup(record) {
      const key = `${record.orgId}|${record.groupKey}`;
      const existing = signalGroups.get(key);
      signalGroups.set(key, {
        ...record,
        id: existing?.id ?? record.id,
        firstSeenAt: existing?.firstSeenAt ?? record.firstSeenAt,
      });
    },

    // Phase 05: Investigations
    async getInvestigationById(orgId, id) {
      const found = investigations.get(id);
      if (!found || found.orgId !== orgId) return null;
      return { ...found };
    },
    async getInvestigationByTriggeringSignal(orgId, signalId) {
      for (const inv of investigations.values()) {
        if (inv.orgId === orgId && inv.triggeringSignalId === signalId) {
          return { ...inv };
        }
      }
      return null;
    },
    async listInvestigations(orgId, opts) {
      return [...investigations.values()]
        .filter((inv) => inv.orgId === orgId && (!opts?.status || inv.status === opts.status))
        .sort((a, b) => b.priorityScore - a.priorityScore || b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((inv) => ({ ...inv }));
    },
    async upsertInvestigation(record) {
      const existing = investigations.get(record.id);
      investigations.set(record.id, {
        ...record,
        createdAt: existing?.createdAt ?? record.createdAt,
      });
    },

    // Phase 05: Monitoring jobs
    async claimOrCreateMonitoringJob(record) {
      for (const existing of monitoringJobs.values()) {
        if (existing.dedupeKey === record.dedupeKey) {
          return { claimed: false, job: { ...existing } };
        }
      }
      monitoringJobs.set(record.id, { ...record });
      return { claimed: true, job: { ...record } };
    },
    async updateMonitoringJob(jobId, patch) {
      const existing = monitoringJobs.get(jobId);
      if (existing) {
        monitoringJobs.set(jobId, { ...existing, ...patch });
      }
    },
    async listMonitoringJobs(orgId, opts) {
      return [...monitoringJobs.values()]
        .filter((j) => {
          if (j.orgId !== orgId) return false;
          if (opts?.scopeKind && j.scopeKind !== opts.scopeKind) return false;
          if (opts?.scopeTargetId && j.scopeTargetId !== opts.scopeTargetId) return false;
          if (opts?.cadence && j.cadence !== opts.cadence) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((j) => ({ ...j }));
    },

    // Phase 05: System 1 cache & inference usage
    async getSystem1Cache(orgId, evidenceHash, provider, model, now) {
      const key = `${orgId}|${evidenceHash}|${provider}|${model}`;
      const found = system1Cache.get(key);
      if (!found) return null;
      if (found.expiresAt.getTime() <= now.getTime()) {
        system1Cache.delete(key);
        return null;
      }
      return { ...found };
    },
    async setSystem1Cache(record) {
      const key = `${record.orgId}|${record.evidenceHash}|${record.provider}|${record.model}`;
      system1Cache.set(key, { ...record });
    },
    async incrementInferenceUsage(key, inc, now) {
      const mapKey = `${key.orgId}|${key.businessId}|${key.day}`;
      const existing = inferenceUsage.get(mapKey);
      if (existing) {
        existing.modelCalls += inc.modelCalls ?? 0;
        existing.cacheHits += inc.cacheHits ?? 0;
        existing.deterministicSkips += inc.deterministicSkips ?? 0;
        existing.fallbackCalls += inc.fallbackCalls ?? 0;
        existing.budgetBlockedCalls += inc.budgetBlockedCalls ?? 0;
        existing.tokensUsed += inc.tokensUsed ?? 0;
        existing.estimatedCostMicroUsd += inc.estimatedCostMicroUsd ?? 0;
        existing.updatedAt = now;
      } else {
        inferenceUsage.set(mapKey, {
          id: key.id,
          orgId: key.orgId,
          businessId: key.businessId,
          day: key.day,
          modelCalls: inc.modelCalls ?? 0,
          cacheHits: inc.cacheHits ?? 0,
          deterministicSkips: inc.deterministicSkips ?? 0,
          fallbackCalls: inc.fallbackCalls ?? 0,
          budgetBlockedCalls: inc.budgetBlockedCalls ?? 0,
          tokensUsed: inc.tokensUsed ?? 0,
          estimatedCostMicroUsd: inc.estimatedCostMicroUsd ?? 0,
          updatedAt: now,
        });
      }
    },
    async listInferenceUsage(orgId, opts) {
      return [...inferenceUsage.values()]
        .filter((u) => {
          if (u.orgId !== orgId) return false;
          if (opts?.sinceDay && u.day < opts.sinceDay) return false;
          if (opts?.businessId !== undefined && u.businessId !== opts.businessId) return false;
          return true;
        })
        .sort((a, b) => b.day.localeCompare(a.day))
        .map((u) => ({ ...u }));
    },

    // Phase 06: Research cache & tenant-scoped research records
    async getResearchCache(queryHash, now) {
      const found = researchCache.get(queryHash);
      if (!found) return null;
      if (found.expiresAt.getTime() <= now.getTime()) {
        researchCache.delete(queryHash);
        return null;
      }
      return { ...found };
    },
    async setResearchCache(record) {
      researchCache.set(record.queryHash, { ...record });
    },
    async insertResearchRecord(record) {
      researchRecords.set(record.id, { ...record });
    },
    async listResearchRecords(orgId, opts) {
      return [...researchRecords.values()]
        .filter((r) => {
          if (r.orgId !== orgId) return false;
          if (opts?.investigationId && r.investigationId !== opts.investigationId) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((r) => ({ ...r }));
    },

    // Phase 06: System 2 runs
    async getSystem2RunByInputHash(orgId, inputHash) {
      const found = [...system2Runs.values()]
        .filter((r) => r.orgId === orgId && r.inputHash === inputHash)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      return found ? { ...found } : null;
    },
    async insertSystem2Run(record) {
      system2Runs.set(record.id, { ...record });
    },
    async listSystem2Runs(orgId, opts) {
      return [...system2Runs.values()]
        .filter((r) => {
          if (r.orgId !== orgId) return false;
          if (opts?.investigationId && r.investigationId !== opts.investigationId) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((r) => ({ ...r }));
    },

    // Phase 07: Decisions & execution receipts
    async getDecisionById(orgId, id) {
      const found = decisions.get(id);
      if (!found || found.orgId !== orgId) return null;
      return { ...found };
    },
    async listDecisions(orgId, opts) {
      return [...decisions.values()]
        .filter((d) => {
          if (d.orgId !== orgId) return false;
          if (opts?.businessId && d.businessId !== opts.businessId) return false;
          if (opts?.status && d.status !== opts.status) return false;
          return true;
        })
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((d) => ({ ...d }));
    },
    async upsertDecision(record) {
      decisions.set(record.id, { ...record });
    },
    async getDecisionExecutionByIdempotencyKey(idempotencyKey) {
      const found = [...decisionExecutions.values()].find(
        (e) => e.idempotencyKey === idempotencyKey,
      );
      return found ? { ...found } : null;
    },
    async getDecisionExecutionById(orgId, id) {
      const found = decisionExecutions.get(id);
      if (!found || found.orgId !== orgId) return null;
      return { ...found };
    },
    async listDecisionExecutions(orgId, opts) {
      return [...decisionExecutions.values()]
        .filter((e) => {
          if (e.orgId !== orgId) return false;
          if (opts?.decisionId && e.decisionId !== opts.decisionId) return false;
          return true;
        })
        .sort((a, b) => b.executedAt.getTime() - a.executedAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((e) => ({ ...e }));
    },
    async insertDecisionExecution(record) {
      const dup = [...decisionExecutions.values()].find(
        (e) => e.idempotencyKey === record.idempotencyKey,
      );
      if (dup) {
        throw new Error(`Duplicate idempotencyKey: ${record.idempotencyKey}`);
      }
      decisionExecutions.set(record.id, { ...record });
    },
    async updateDecisionExecution(id, patch) {
      const existing = decisionExecutions.get(id);
      if (!existing) return;
      decisionExecutions.set(id, { ...existing, ...patch, id: existing.id });
    },

    // Phase 08: Experiments & exposures
    async getExperimentById(orgId, id) {
      const found = experiments.get(id);
      if (!found || found.orgId !== orgId) return null;
      return { ...found };
    },
    async listExperiments(orgId, opts) {
      return [...experiments.values()]
        .filter((e) => {
          if (e.orgId !== orgId) return false;
          if (opts?.businessId && e.businessId !== opts.businessId) return false;
          if (opts?.status && e.status !== opts.status) return false;
          return true;
        })
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((e) => ({ ...e }));
    },
    async upsertExperiment(record) {
      experiments.set(record.id, { ...record });
    },
    async upsertExperimentExposure(record) {
      const key = `${record.experimentId}|${record.sessionKey}`;
      const existing = experimentExposures.get(key);
      if (existing) {
        experimentExposures.set(key, {
          ...existing,
          converted: existing.converted || record.converted,
          convertedAt: existing.convertedAt ?? record.convertedAt,
        });
      } else {
        experimentExposures.set(key, { ...record });
      }
    },
    async listExperimentExposures(orgId, experimentId) {
      return [...experimentExposures.values()]
        .filter((e) => e.orgId === orgId && e.experimentId === experimentId)
        .sort((a, b) => a.exposedAt.getTime() - b.exposedAt.getTime())
        .map((e) => ({ ...e }));
    },

    // Phase 08: Outcome evaluations
    async insertOutcomeEvaluation(record) {
      outcomeEvaluations.set(record.id, { ...record });
    },
    async listOutcomeEvaluations(orgId, opts) {
      return [...outcomeEvaluations.values()]
        .filter((e) => {
          if (e.orgId !== orgId) return false;
          if (opts?.decisionId && e.decisionId !== opts.decisionId) return false;
          if (opts?.businessId && e.businessId !== opts.businessId) return false;
          return true;
        })
        .sort((a, b) => b.evaluatedAt.getTime() - a.evaluatedAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((e) => ({ ...e }));
    },

    // Phase 08: Business knowledge memory
    async getBusinessKnowledgeById(orgId, id) {
      const found = businessKnowledge.get(id);
      if (!found || found.orgId !== orgId) return null;
      return { ...found };
    },
    async listBusinessKnowledge(orgId, opts) {
      return [...businessKnowledge.values()]
        .filter((k) => {
          if (k.orgId !== orgId) return false;
          if (opts?.epistemicStatus && k.epistemicStatus !== opts.epistemicStatus) return false;
          if (opts?.scope && k.scope !== opts.scope) return false;
          if (opts?.businessId) {
            if (opts.includePortfolioAnonymized) {
              if (k.businessId !== opts.businessId && k.scope !== "portfolio_anonymized") {
                return false;
              }
            } else if (k.businessId !== opts.businessId) {
              return false;
            }
          }
          return true;
        })
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, opts?.limit ?? 100)
        .map((k) => ({ ...k }));
    },
    async upsertBusinessKnowledge(record) {
      businessKnowledge.set(record.id, { ...record });
    },

    // Phase 06: Non-secret provider configs
    async getProviderConfig(orgId, provider) {
      const found = providerConfigs.get(`${orgId}|${provider}`);
      return found ? { ...found } : null;
    },
    async listProviderConfigs(orgId) {
      return [...providerConfigs.values()]
        .filter((c) => c.orgId === orgId)
        .sort((a, b) => a.provider.localeCompare(b.provider))
        .map((c) => ({ ...c }));
    },
    async upsertProviderConfig(record) {
      providerConfigs.set(`${record.orgId}|${record.provider}`, { ...record });
    },
  };

  return storage;
}

/** Lightweight in-memory commercial outcomes adapter keyed by opportunityId or externalReference. */
export function createInMemoryOutcomesAdapter(): OcpCommercialOutcomesAdapter & {
  setOutcomeByOpportunity(opportunityId: string, outcome: Omit<OcpCommercialOutcome, "attributionId">): void;
  setOutcomeByExternalRef(externalRef: string, outcome: Omit<OcpCommercialOutcome, "attributionId">): void;
} {
  const byOpp = new Map<string, Omit<OcpCommercialOutcome, "attributionId">>();
  const byRef = new Map<string, Omit<OcpCommercialOutcome, "attributionId">>();
  return {
    setOutcomeByOpportunity(opportunityId, outcome) {
      byOpp.set(opportunityId, outcome);
    },
    setOutcomeByExternalRef(externalRef, outcome) {
      byRef.set(externalRef, outcome);
    },
    async getOutcomes(_scope, attributions) {
      const result = new Map<string, OcpCommercialOutcome>();
      for (const attr of attributions) {
        const found =
          (attr.opportunityId ? byOpp.get(attr.opportunityId) : undefined) ??
          (attr.externalReference ? byRef.get(attr.externalReference) : undefined);
        if (found) result.set(attr.id, { attributionId: attr.id, ...found });
      }
      return result;
    },
  };
}

/** Convenience factory creating a ready-to-run in-memory OCP Host instance. */
export function createMemoryOcpHost(opts?: Partial<Omit<OcpHostDeps, "storage" | "secrets">> & { secretKey?: string }) {
  const storage = createInMemoryOcpStorage();
  const outcomes = opts?.outcomes ?? createInMemoryOutcomesAdapter();
  const secrets = createAesGcmSecretManager(opts?.secretKey ?? "ocp-memory-host-secret-key-material-32");
  const host = createOcpHost({
    ...opts,
    storage,
    secrets,
    outcomes,
  });
  return { host, storage, outcomes, secrets };
}
