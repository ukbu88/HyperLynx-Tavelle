import type { HyperlynxPackageManifest } from "@hyperlynx/ocp-contracts";
import type {
  OcpCommercialOutcome,
  OcpCommercialOutcomesAdapter,
  OcpConnectorCredentialRecord,
  OcpDailyAiAgentMetricRecord,
  OcpDailyCustomEventRecord,
  OcpDailyIntentMetricRecord,
  OcpDailyPageMetricRecord,
  OcpDailySectionMetricRecord,
  OcpDeploymentRecord,
  OcpEnvironmentRecord,
  OcpHandshakeReplayRecord,
  OcpHeatmapBucketRecord,
  OcpHostDeps,
  OcpLeadAttributionRecord,
  OcpRawEventRecord,
  OcpSessionRecord,
  OcpStorageAdapter,
} from "./adapters.js";
import { createAesGcmSecretManager } from "./crypto.js";
import { createOcpHost } from "./host.js";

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
  const rawEvents = new Map<string, OcpRawEventRecord>();
  const sessions = new Map<string, OcpSessionRecord>();
  const dailyPages = new Map<string, OcpDailyPageMetricRecord>();
  const dailySections = new Map<string, OcpDailySectionMetricRecord>();
  const dailyIntents = new Map<string, OcpDailyIntentMetricRecord>();
  const dailyCustom = new Map<string, OcpDailyCustomEventRecord>();
  const dailyAgents = new Map<string, OcpDailyAiAgentMetricRecord>();
  const heatmaps = new Map<string, OcpHeatmapBucketRecord>();
  const attributions = new Map<string, OcpLeadAttributionRecord>();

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
