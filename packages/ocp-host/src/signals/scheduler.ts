import {
  OcpBusinessClusterCriteriaSchema,
  OcpBusinessClusterSchema,
  OcpInferenceBudgetConfigSchema,
  OcpMonitoringCadenceConfigSchema,
  OcpMonitoringConfigSchema,
  OcpMonitoringJobCheckpointSchema,
  OcpMonitoringJobSchema,
  OcpNotificationPolicySchema,
  type OcpBusinessCluster,
  type OcpInferenceBudgetConfig,
  type OcpInferenceUsageSummary,
  type OcpInvestigationRecord,
  type OcpMonitoringCadence,
  type OcpMonitoringConfig,
  type OcpMonitoringJob,
  type OcpMonitoringJobStatus,
  type OcpNotificationPolicy,
  type OcpSignalGroup,
  type OcpSignalLifecycleStatus,
  type OcpSignalRecord,
  type OcpSignalScopeKind,
  type OcpSignalSeverity,
  type OcpSystem1Assessment,
  type OcpAttentionDigest,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpBusinessClusterRecord,
  type OcpHostDeps,
  type OcpMonitoringConfigRecord,
  type OcpMonitoringJobStorageRecord,
} from "../adapters.js";
import { getIntelligenceContextBundle } from "../intelligence-retrieval.js";
import {
  generateAttentionDigest,
  hydrateSignalGroupRecord,
  hydrateSignalRecord,
  reconcileDetectedSignals,
} from "./attention.js";
import {
  detectSignalsForBundle,
  type DetectedSignalCandidate,
  type DetectorThresholds,
} from "./detectors.js";
import {
  hydrateInvestigationRecord,
  prepareInvestigationRecord,
} from "./investigation.js";
import {
  evaluatePortfolioAndClusters,
  groupSharedBusinessSignals,
  type PortfolioBusinessSnapshot,
} from "./portfolio.js";
import {
  assessSignalWithSystem1,
  DEFAULT_SYSTEM1_BUDGET,
} from "./system1.js";

/**
 * Storage- and framework-independent monitoring sweep scheduler and portfolio
 * Command Centre aggregator for HyperLynx OCP Phase 05.
 * Pure platform runtime with zero host-specific, ORM, HTTP framework, or edge-runtime imports.
 */

export interface MonitoringBusinessProfile {
  name: string;
  industry?: string;
  geographicMarkets?: string[];
  businessModel?: string;
  managedServices?: string[];
  tags?: string[];
}

export interface RunMonitoringSweepOptions {
  orgId: string;
  scopeKind: OcpSignalScopeKind;
  scopeTargetId?: string;
  businessIds: string[];
  businessProfiles?: Record<string, MonitoringBusinessProfile>;
  allowedBusinessIds?: readonly string[] | null;
  environmentId?: string | null;
  clusterId?: string | null;
  cadence: OcpMonitoringCadence;
  windowDays?: 7 | 30 | 90;
  force?: boolean;
  canReadFinance?: boolean;
  maxConcurrency?: number;
  budget?: Partial<OcpInferenceBudgetConfig>;
  notificationPolicy?: Partial<OcpNotificationPolicy>;
  thresholds?: Partial<DetectorThresholds>;
  now?: Date;
  dedupeKeyOverride?: string;
  preloadedSnapshots?: PortfolioBusinessSnapshot[];
  maxAttempts?: number;
}

export interface RunMonitoringSweepResult {
  status: OcpMonitoringJobStatus;
  job: OcpMonitoringJob;
  businessesChecked: number;
  checksRun: number;
  signalsDetected: number;
  signalsNew: number;
  signalsOngoing: number;
  signalsReopened: number;
  signalsSuppressed: number;
  groupsCreatedOrUpdated: number;
  investigationsPrepared: number;
  modelCalls: number;
  cacheHits: number;
  deterministicSkips: number;
  fallbackCalls: number;
  budgetBlockedCalls: number;
  tokensUsed: number;
  estimatedCostMicroUsd: number;
  error?: string;
}

export interface CommandCentreBusinessRow {
  id: string;
  name: string;
  status: "normal" | "attention" | "investigation" | "urgent";
  openSignalsCount: number;
  highestSeverity: OcpSignalSeverity | null;
  topSignalTitle: string | null;
}

export interface CommandCentreSummary {
  totalBusinesses: number;
  operatingNormallyCount: number;
  requiringInvestigationCount: number;
  urgentCount: number;
  openSignalsCount: number;
  groupedIssueCount: number;
  queuedInvestigationsCount: number;
}

export interface CommandCentreSnapshot {
  generatedAt: string;
  summary: CommandCentreSummary;
  businesses: CommandCentreBusinessRow[];
  urgentFindings: OcpSignalRecord[];
  groupedIssues: OcpSignalGroup[];
  emergingTrends: OcpSignalRecord[];
  investigations: OcpInvestigationRecord[];
  recentJobs: OcpMonitoringJob[];
  usageSummary: OcpInferenceUsageSummary;
  clusters: OcpBusinessCluster[];
  digestPreview: {
    daily: OcpAttentionDigest;
  };
}

export interface CommandCentreSnapshotOptions {
  orgId: string;
  allowedBusinessIds?: readonly string[] | null;
  canReadFinance?: boolean;
  businessLabels: Array<{ id: string; name: string }>;
  now?: Date;
}

const DEFAULT_NOTIFICATION_POLICY: OcpNotificationPolicy = {
  urgentSeverityThreshold: "high",
  cooldownMinutes: 240,
  digestEnabled: true,
  suppressInsufficientEvidence: true,
  maxAlertsPerDay: 10,
};

const OPEN_STATUSES = new Set<OcpSignalLifecycleStatus>([
  "new",
  "ongoing",
  "acknowledged",
  "investigating",
  "reopened",
]);

const CLOSED_OR_SUPPRESSED_STATUSES = new Set<OcpSignalLifecycleStatus>([
  "suppressed",
  "dismissed",
  "resolved",
]);

const ACTIVE_INVESTIGATION_STATUSES = new Set([
  "queued",
  "ready_for_system2",
  "in_review",
]);

const SEVERITY_RANK: Record<OcpSignalSeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const CADENCE_DETECTOR_CHECK_COUNT: Record<OcpMonitoringCadence, number> = {
  realtime_reliability: 2,
  periodic_operational: 4,
  statistical_performance: 12,
  commercial_outcome: 2,
  portfolio_trend: 0,
};

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function defaultWindowDaysForCadence(cadence: OcpMonitoringCadence): 7 | 30 | 90 {
  if (cadence === "realtime_reliability" || cadence === "periodic_operational") {
    return 7;
  }
  return 30;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function computeCadenceBucketIso(cadence: OcpMonitoringCadence, now: Date): string {
  const y = now.getUTCFullYear();
  const m = pad2(now.getUTCMonth() + 1);
  const d = pad2(now.getUTCDate());
  const h = now.getUTCHours();
  const min = now.getUTCMinutes();

  switch (cadence) {
    case "realtime_reliability": {
      const bucketMin = Math.floor(min / 15) * 15;
      return `${y}-${m}-${d}T${pad2(h)}:${pad2(bucketMin)}`;
    }
    case "periodic_operational":
      return `${y}-${m}-${d}T${pad2(h)}:00`;
    case "statistical_performance": {
      const bucketHour = Math.floor(h / 6) * 6;
      return `${y}-${m}-${d}T${pad2(bucketHour)}:00`;
    }
    case "commercial_outcome":
    case "portfolio_trend":
    default:
      return `${y}-${m}-${d}`;
  }
}

function shouldAssessWithSystem1(candidate: DetectedSignalCandidate): boolean {
  return (
    candidate.investigationEligible ||
    candidate.severity === "critical" ||
    candidate.severity === "high" ||
    candidate.severity === "medium"
  );
}

function shouldPrepareInvestigation(
  record: OcpSignalRecord,
  s1: OcpSystem1Assessment | undefined,
): boolean {
  if (!record.investigationEligible) return false;
  if (CLOSED_OR_SUPPRESSED_STATUSES.has(record.status)) return false;
  return Boolean(
    s1?.escalateToSystem2 ||
      record.priorityScore >= 50 ||
      record.severity === "critical" ||
      record.severity === "high",
  );
}

function resolveHighestSeverity(
  signals: readonly OcpSignalRecord[],
): OcpSignalSeverity | null {
  let best: OcpSignalSeverity | null = null;
  for (const s of signals) {
    if (!best || SEVERITY_RANK[s.severity] > SEVERITY_RANK[best]) {
      best = s.severity;
    }
  }
  return best;
}

export function defaultMonitoringConfig(
  orgId: string,
  scopeKind: OcpSignalScopeKind,
  scopeTargetId: string,
): OcpMonitoringConfig {
  return {
    orgId,
    scopeKind,
    scopeTargetId,
    enabled: true,
    cadences: [
      {
        cadence: "realtime_reliability",
        enabled: true,
        intervalMinutes: 15,
        windowDays: 7,
        minSampleSize: 10,
        effectSizePct: 50,
        maxFreshnessMinutes: 1440,
      },
      {
        cadence: "periodic_operational",
        enabled: true,
        intervalMinutes: 60,
        windowDays: 7,
        minSampleSize: 20,
        effectSizePct: 25,
        maxFreshnessMinutes: 1440,
      },
      {
        cadence: "statistical_performance",
        enabled: true,
        intervalMinutes: 360,
        windowDays: 30,
        minSampleSize: 30,
        effectSizePct: 20,
        maxFreshnessMinutes: 1440,
      },
      {
        cadence: "commercial_outcome",
        enabled: true,
        intervalMinutes: 1440,
        windowDays: 30,
        minSampleSize: 15,
        effectSizePct: 20,
        maxFreshnessMinutes: 1440,
      },
      {
        cadence: "portfolio_trend",
        enabled: true,
        intervalMinutes: 1440,
        windowDays: 30,
        minSampleSize: 30,
        effectSizePct: 20,
        maxFreshnessMinutes: 1440,
      },
    ],
    notificationPolicy: { ...DEFAULT_NOTIFICATION_POLICY },
    budget: { ...DEFAULT_SYSTEM1_BUDGET },
  };
}

export function hydrateMonitoringJobRecord(
  row: OcpMonitoringJobStorageRecord,
): OcpMonitoringJob {
  const parsedCheckpoint = OcpMonitoringJobCheckpointSchema.safeParse(
    safeJsonParse(row.checkpointJson, { completedBusinessIds: [] }),
  );
  const checkpoint = parsedCheckpoint.success
    ? parsedCheckpoint.data
    : { completedBusinessIds: [] };

  return OcpMonitoringJobSchema.parse({
    id: row.id,
    orgId: row.orgId,
    dedupeKey: row.dedupeKey,
    scopeKind: row.scopeKind,
    scopeTargetId: row.scopeTargetId,
    cadence: row.cadence,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextRetryAt: row.nextRetryAt ? row.nextRetryAt.toISOString() : null,
    checkpoint,
    checksRun: row.checksRun,
    signalsDetected: row.signalsDetected,
    modelCalls: row.modelCalls,
    cacheHits: row.cacheHits,
    deterministicSkips: row.deterministicSkips,
    errorMessage: row.errorMessage ?? null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export function hydrateClusterRecord(
  row: OcpBusinessClusterRecord,
): OcpBusinessCluster {
  const parsedCriteria = OcpBusinessClusterCriteriaSchema.safeParse(
    safeJsonParse(row.criteriaJson, {}),
  );
  return OcpBusinessClusterSchema.parse({
    id: row.id,
    orgId: row.orgId,
    name: row.name,
    slug: row.slug,
    ...(row.description ? { description: row.description } : {}),
    criteria: parsedCriteria.success ? parsedCriteria.data : {},
    minCohortSize: row.minCohortSize,
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export function hydrateMonitoringConfigRecord(
  row: OcpMonitoringConfigRecord,
): OcpMonitoringConfig {
  const defaults = defaultMonitoringConfig(row.orgId, row.scopeKind, row.scopeTargetId);
  const rawCadences = safeJsonParse<unknown[]>(row.cadencesJson, defaults.cadences);
  const cadences = rawCadences
    .map((c) => OcpMonitoringCadenceConfigSchema.safeParse(c))
    .filter((r) => r.success)
    .map((r) => r.data);

  const parsedPolicy = OcpNotificationPolicySchema.safeParse(
    safeJsonParse(row.notificationPolicyJson, defaults.notificationPolicy),
  );
  const parsedBudget = OcpInferenceBudgetConfigSchema.safeParse(
    safeJsonParse(row.budgetJson, defaults.budget),
  );

  return OcpMonitoringConfigSchema.parse({
    id: row.id,
    orgId: row.orgId,
    scopeKind: row.scopeKind,
    scopeTargetId: row.scopeTargetId,
    enabled: row.enabled,
    cadences: cadences.length > 0 ? cadences : defaults.cadences,
    notificationPolicy: parsedPolicy.success ? parsedPolicy.data : defaults.notificationPolicy,
    budget: parsedBudget.success ? parsedBudget.data : defaults.budget,
    updatedAt: row.updatedAt.toISOString(),
    ...(row.updatedBy ? { updatedBy: row.updatedBy } : {}),
  });
}

/**
 * Executes a deduplicated, checkpoint-recoverable, bounded-concurrency Phase 05
 * monitoring sweep across authorised businesses, clusters, and portfolio scope.
 */
export async function runMonitoringSweep(
  deps: OcpHostDeps,
  opts: RunMonitoringSweepOptions,
): Promise<RunMonitoringSweepResult> {
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const now = opts.now ?? clock.now();
  const windowDays = opts.windowDays ?? defaultWindowDaysForCadence(opts.cadence);

  const allowedSet =
    opts.allowedBusinessIds != null ? new Set(opts.allowedBusinessIds) : null;
  const scopedBusinessIds: string[] = [];
  const seenBiz = new Set<string>();
  for (const id of opts.businessIds) {
    const clean = id.trim();
    if (!clean || seenBiz.has(clean)) continue;
    if (allowedSet && !allowedSet.has(clean)) continue;
    seenBiz.add(clean);
    scopedBusinessIds.push(clean);
  }

  const scopeTargetId =
    opts.scopeTargetId?.trim() ||
    opts.clusterId?.trim() ||
    (opts.scopeKind === "business" && scopedBusinessIds[0]) ||
    opts.orgId;

  const bucketIso = computeCadenceBucketIso(opts.cadence, now);
  const dedupeKey = opts.dedupeKeyOverride?.trim()
    ? opts.dedupeKeyOverride.trim().slice(0, 240)
    : opts.force
      ? `ocp:${opts.orgId}:${opts.scopeKind}:${scopeTargetId}:${opts.cadence}:${bucketIso}:force:${ids.newToken(6)}`.slice(
          0,
          240,
        )
      : `ocp:${opts.orgId}:${opts.scopeKind}:${scopeTargetId}:${opts.cadence}:${bucketIso}`.slice(
          0,
          240,
        );

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const initialJobRecord: OcpMonitoringJobStorageRecord = {
    id: ids.newId(),
    orgId: opts.orgId,
    dedupeKey,
    scopeKind: opts.scopeKind,
    scopeTargetId,
    cadence: opts.cadence,
    status: "running",
    attempts: 0,
    maxAttempts,
    nextRetryAt: null,
    checkpointJson: JSON.stringify({ completedBusinessIds: [] }),
    checksRun: 0,
    signalsDetected: 0,
    modelCalls: 0,
    cacheHits: 0,
    deterministicSkips: 0,
    errorMessage: null,
    startedAt: now,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const claim = await deps.storage.claimOrCreateMonitoringJob(initialJobRecord);
  if (!claim.claimed) {
    return {
      status: "skipped_duplicate",
      job: hydrateMonitoringJobRecord(claim.job),
      businessesChecked: 0,
      checksRun: 0,
      signalsDetected: 0,
      signalsNew: 0,
      signalsOngoing: 0,
      signalsReopened: 0,
      signalsSuppressed: 0,
      groupsCreatedOrUpdated: 0,
      investigationsPrepared: 0,
      modelCalls: 0,
      cacheHits: 0,
      deterministicSkips: 0,
      fallbackCalls: 0,
      budgetBlockedCalls: 0,
      tokensUsed: 0,
      estimatedCostMicroUsd: 0,
    };
  }

  const jobRow = claim.job;
  const parsedCheckpoint = OcpMonitoringJobCheckpointSchema.safeParse(
    safeJsonParse(jobRow.checkpointJson, { completedBusinessIds: [] }),
  );
  const completedSet = new Set<string>(
    parsedCheckpoint.success ? parsedCheckpoint.data.completedBusinessIds : [],
  );

  const effectiveBudget: OcpInferenceBudgetConfig = {
    ...DEFAULT_SYSTEM1_BUDGET,
    ...(opts.budget ?? {}),
  };
  const effectivePolicy: OcpNotificationPolicy = {
    ...DEFAULT_NOTIFICATION_POLICY,
    ...(opts.notificationPolicy ?? {}),
  };
  const concurrency = Math.max(
    1,
    Math.min(opts.maxConcurrency ?? effectiveBudget.maxConcurrency ?? 4, 20),
  );

  const preloadedByBusinessId = new Map<string, PortfolioBusinessSnapshot>();
  if (opts.preloadedSnapshots) {
    for (const snap of opts.preloadedSnapshots) {
      if (snap.orgId !== opts.orgId) continue;
      if (allowedSet && !allowedSet.has(snap.businessId)) continue;
      preloadedByBusinessId.set(snap.businessId, snap);
    }
  }

  const runPortfolioPass =
    opts.scopeKind === "cluster" ||
    opts.scopeKind === "portfolio" ||
    opts.cadence === "portfolio_trend";

  let businessesChecked = 0;
  let checksRun = 0;
  let signalsDetected = 0;
  let signalsNew = 0;
  let signalsOngoing = 0;
  let signalsReopened = 0;
  let signalsSuppressed = 0;
  let groupsCreatedOrUpdated = 0;
  let investigationsPrepared = 0;
  let modelCalls = 0;
  let cacheHits = 0;
  let deterministicSkips = 0;
  let fallbackCalls = 0;
  let budgetBlockedCalls = 0;
  let tokensUsed = 0;
  let estimatedCostMicroUsd = 0;

  const allReconciledBusinessSignals: OcpSignalRecord[] = [];
  const collectedSnapshots: PortfolioBusinessSnapshot[] = [];
  const businessLabelMap = new Map<string, string>();

  const pendingBusinessIds = scopedBusinessIds.filter((id) => !completedSet.has(id));
  const persistCheckpoint = async () => {
    await deps.storage.updateMonitoringJob(jobRow.id, {
      checkpointJson: JSON.stringify({ completedBusinessIds: [...completedSet] }),
      checksRun,
      signalsDetected,
      modelCalls,
      cacheHits,
      deterministicSkips,
      updatedAt: clock.now(),
    });
  };

  try {
    let cursor = 0;
    let firstWorkerError: unknown = null;

    const processBusiness = async (businessId: string) => {
      const profile = opts.businessProfiles?.[businessId];
      const snapshot = preloadedByBusinessId.get(businessId);
      const businessName =
        profile?.name?.trim() || snapshot?.businessName?.trim() || businessId;
      businessLabelMap.set(businessId, businessName);

      const bundle = snapshot
        ? snapshot.bundle
        : await getIntelligenceContextBundle(
            deps,
            { orgId: opts.orgId, businessId },
            {
              days: windowDays,
              ...(opts.environmentId ? { environmentId: opts.environmentId } : {}),
            },
            { canReadFinance: opts.canReadFinance ?? false },
          );

      let lastEventAt: Date | null = snapshot?.lastEventAt ?? null;
      if (!lastEventAt && !snapshot) {
        const envs = await deps.storage.listEnvironments({
          scope: "business",
          orgId: opts.orgId,
          businessId,
        });
        const filteredEnvs = opts.environmentId
          ? envs.filter((e) => e.id === opts.environmentId)
          : envs;
        for (const env of filteredEnvs) {
          if (env.lastEventAt && (!lastEventAt || env.lastEventAt > lastEventAt)) {
            lastEventAt = env.lastEventAt;
          }
        }
      }

      if (runPortfolioPass) {
        collectedSnapshots.push({
          orgId: opts.orgId,
          businessId,
          businessName,
          industry: profile?.industry ?? snapshot?.industry ?? null,
          geographicMarkets:
            profile?.geographicMarkets ?? snapshot?.geographicMarkets ?? undefined,
          businessModel: profile?.businessModel ?? snapshot?.businessModel ?? null,
          managedServices:
            profile?.managedServices ?? snapshot?.managedServices ?? undefined,
          tags: profile?.tags ?? snapshot?.tags ?? undefined,
          bundle,
          lastEventAt,
        });
      }

      if (opts.cadence !== "portfolio_trend") {
        const candidates = await detectSignalsForBundle({
          orgId: opts.orgId,
          businessId,
          businessName,
          environmentId: opts.environmentId ?? bundle.environmentId ?? null,
          cadence: opts.cadence,
          bundle,
          now,
          thresholds: opts.thresholds,
          lastEventAt,
          businessContext: bundle.businessContext ?? null,
        });

        checksRun += CADENCE_DETECTOR_CHECK_COUNT[opts.cadence];
        signalsDetected += candidates.length;

        const system1ByFingerprint = new Map<string, OcpSystem1Assessment>();
        for (const candidate of candidates) {
          if (!shouldAssessWithSystem1(candidate)) {
            deterministicSkips += 1;
            continue;
          }
          const outcome = await assessSignalWithSystem1(
            deps,
            { orgId: opts.orgId, businessId },
            {
              signalCode: candidate.signalCode,
              category: candidate.category,
              direction: candidate.direction,
              severity: candidate.severity,
              scopeKind: candidate.scopeKind,
              businessName,
              title: candidate.title,
              summary: candidate.summary,
              evidence: candidate.evidence,
              dataQuality: candidate.dataQuality,
              businessContext: bundle.businessContext ?? null,
              blueprintSummary: bundle.blueprintSummary ?? null,
              relatedSignalTitles: candidates
                .filter((c) => c.fingerprint !== candidate.fingerprint)
                .map((c) => c.title)
                .slice(0, 8),
              observationWindow: candidate.observationWindow,
            },
            {
              evidenceHash: candidate.evidenceHash,
              budget: effectiveBudget,
              now,
            },
          );
          system1ByFingerprint.set(candidate.fingerprint, outcome.assessment);
          if (outcome.source === "model") {
            modelCalls += 1;
            tokensUsed += outcome.assessment.tokensUsed ?? 0;
            estimatedCostMicroUsd += outcome.assessment.estimatedCostMicroUsd ?? 0;
          } else if (outcome.source === "cache") {
            cacheHits += 1;
          } else if (outcome.source === "deterministic_skip") {
            deterministicSkips += 1;
          } else if (outcome.source === "fallback") {
            fallbackCalls += 1;
          } else if (outcome.source === "budget_blocked") {
            budgetBlockedCalls += 1;
          }
        }

        const reconciled = await reconcileDetectedSignals(deps, opts.orgId, candidates, {
          notificationPolicy: effectivePolicy,
          now,
          system1AssessmentsByFingerprint: system1ByFingerprint,
        });
        signalsNew += reconciled.newCount;
        signalsOngoing += reconciled.ongoingCount;
        signalsReopened += reconciled.reopenedCount;
        signalsSuppressed += reconciled.suppressedCount;
        allReconciledBusinessSignals.push(...reconciled.records);

        for (const rec of reconciled.records) {
          const s1 = system1ByFingerprint.get(rec.fingerprint);
          if (!shouldPrepareInvestigation(rec, s1)) continue;
          const relatedIds = reconciled.records
            .filter((r) => r.id !== rec.id)
            .map((r) => r.id)
            .slice(0, 8);
          await prepareInvestigationRecord(deps, opts.orgId, rec, {
            businessIds: [businessId],
            websiteIds: rec.environmentId ? [rec.environmentId] : [],
            blueprintSummary: bundle.blueprintSummary ?? null,
            businessContext: bundle.businessContext ?? null,
            relatedFindingIds: relatedIds,
            system1: s1 ?? null,
            now,
          });
          investigationsPrepared += 1;
        }
      }

      businessesChecked += 1;
      completedSet.add(businessId);
      await persistCheckpoint();
    };

    const workers: Promise<void>[] = [];
    const workerCount = Math.min(concurrency, pendingBusinessIds.length);
    for (let w = 0; w < workerCount; w += 1) {
      workers.push(
        (async () => {
          while (!firstWorkerError) {
            const idx = cursor;
            cursor += 1;
            if (idx >= pendingBusinessIds.length) break;
            const businessId = pendingBusinessIds[idx]!;
            try {
              await processBusiness(businessId);
            } catch (err) {
              firstWorkerError = err;
              break;
            }
          }
        })(),
      );
    }
    await Promise.all(workers);
    if (firstWorkerError) {
      throw firstWorkerError;
    }

    // Cluster & portfolio evaluation pass
    if (runPortfolioPass) {
      // Include any preloaded snapshots for already-completed businesses if resuming
      if (completedSet.size > collectedSnapshots.length) {
        for (const bid of completedSet) {
          if (collectedSnapshots.some((s) => s.businessId === bid)) continue;
          const snap = preloadedByBusinessId.get(bid);
          if (snap) {
            collectedSnapshots.push(snap);
            businessLabelMap.set(bid, snap.businessName);
          }
        }
      }

      const rawClusters = await deps.storage.listBusinessClusters(opts.orgId);
      const hydratedClusters = rawClusters.map(hydrateClusterRecord);
      const targetClusters = opts.clusterId
        ? hydratedClusters.filter((c) => c.id === opts.clusterId)
        : hydratedClusters;

      if (collectedSnapshots.length > 0) {
        const portfolioResult = await evaluatePortfolioAndClusters({
          orgId: opts.orgId,
          allowedBusinessIds: opts.allowedBusinessIds,
          clusters: targetClusters,
          snapshots: collectedSnapshots,
          now,
        });
        checksRun += targetClusters.length + 1;

        const sharedGroups = await groupSharedBusinessSignals(
          opts.orgId,
          allReconciledBusinessSignals,
          businessLabelMap,
          now,
        );

        const mergedGroups = [...portfolioResult.groups, ...sharedGroups];
        for (const grp of mergedGroups) {
          await deps.storage.upsertSignalGroup({
            id: grp.id,
            orgId: grp.orgId,
            groupKey: grp.groupKey,
            title: grp.title,
            summary: grp.summary,
            category: grp.category,
            severity: grp.severity,
            priorityScore: grp.priorityScore,
            affectedBusinessIdsJson: JSON.stringify(grp.affectedBusinessIds),
            affectedBusinessNamesJson: JSON.stringify(grp.affectedBusinessNames),
            signalIdsJson: JSON.stringify(grp.signalIds),
            memberCount: grp.memberCount,
            status: grp.status,
            firstSeenAt: new Date(grp.firstSeenAt),
            lastSeenAt: new Date(grp.lastSeenAt),
            updatedAt: new Date(grp.updatedAt),
          });
          groupsCreatedOrUpdated += 1;
        }

        if (portfolioResult.signals.length > 0) {
          signalsDetected += portfolioResult.signals.length;
          const reconciledCohort = await reconcileDetectedSignals(
            deps,
            opts.orgId,
            portfolioResult.signals,
            {
              notificationPolicy: effectivePolicy,
              now,
            },
          );
          signalsNew += reconciledCohort.newCount;
          signalsOngoing += reconciledCohort.ongoingCount;
          signalsReopened += reconciledCohort.reopenedCount;
          signalsSuppressed += reconciledCohort.suppressedCount;

          for (const rec of reconciledCohort.records) {
            if (!shouldPrepareInvestigation(rec, undefined)) continue;
            const affectedBusinessIds =
              rec.scopeKind === "cluster" && rec.clusterId
                ? mergedGroups.find((g) => g.groupKey.includes(rec.clusterId!))
                    ?.affectedBusinessIds ?? []
                : collectedSnapshots.map((s) => s.businessId);
            await prepareInvestigationRecord(deps, opts.orgId, rec, {
              businessIds: affectedBusinessIds,
              now,
            });
            investigationsPrepared += 1;
          }
        }
      }
    }

    const finishedAt = clock.now();
    const updatedRow: OcpMonitoringJobStorageRecord = {
      ...jobRow,
      status: "completed",
      nextRetryAt: null,
      checkpointJson: JSON.stringify({ completedBusinessIds: [...completedSet] }),
      checksRun,
      signalsDetected,
      modelCalls,
      cacheHits,
      deterministicSkips,
      errorMessage: null,
      finishedAt,
      updatedAt: finishedAt,
    };
    await deps.storage.updateMonitoringJob(jobRow.id, updatedRow);

    return {
      status: "completed",
      job: hydrateMonitoringJobRecord(updatedRow),
      businessesChecked,
      checksRun,
      signalsDetected,
      signalsNew,
      signalsOngoing,
      signalsReopened,
      signalsSuppressed,
      groupsCreatedOrUpdated,
      investigationsPrepared,
      modelCalls,
      cacheHits,
      deterministicSkips,
      fallbackCalls,
      budgetBlockedCalls,
      tokensUsed,
      estimatedCostMicroUsd,
    };
  } catch (err) {
    const errorMessage = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
    const failedAt = clock.now();
    const nextAttempts = (jobRow.attempts || 0) + 1;
    const shouldRetry = nextAttempts < jobRow.maxAttempts;
    const nextStatus: OcpMonitoringJobStatus = shouldRetry ? "retrying" : "failed";
    const nextRetryAt = shouldRetry
      ? new Date(failedAt.getTime() + Math.pow(2, nextAttempts) * 60_000)
      : null;

    const updatedRow: OcpMonitoringJobStorageRecord = {
      ...jobRow,
      status: nextStatus,
      attempts: nextAttempts,
      nextRetryAt,
      checkpointJson: JSON.stringify({ completedBusinessIds: [...completedSet] }),
      checksRun,
      signalsDetected,
      modelCalls,
      cacheHits,
      deterministicSkips,
      errorMessage,
      finishedAt: shouldRetry ? null : failedAt,
      updatedAt: failedAt,
    };
    await deps.storage.updateMonitoringJob(jobRow.id, updatedRow);

    return {
      status: nextStatus,
      job: hydrateMonitoringJobRecord(updatedRow),
      businessesChecked,
      checksRun,
      signalsDetected,
      signalsNew,
      signalsOngoing,
      signalsReopened,
      signalsSuppressed,
      groupsCreatedOrUpdated,
      investigationsPrepared,
      modelCalls,
      cacheHits,
      deterministicSkips,
      fallbackCalls,
      budgetBlockedCalls,
      tokensUsed,
      estimatedCostMicroUsd,
      error: errorMessage,
    };
  }
}

/**
 * Returns the strictly permission-scoped portfolio Command Centre state.
 * Enforces `allowedBusinessIds` filtering on signals, signal groups, investigations,
 * monitoring jobs, clusters, and daily attention digest.
 */
export async function getCommandCentreSnapshot(
  deps: OcpHostDeps,
  opts: CommandCentreSnapshotOptions,
): Promise<CommandCentreSnapshot> {
  const clock = deps.clock ?? defaultOcpClock;
  const now = opts.now ?? clock.now();
  const todayDay = now.toISOString().slice(0, 10);

  const allowedSet =
    opts.allowedBusinessIds != null ? new Set(opts.allowedBusinessIds) : null;
  const scopedLabels = opts.businessLabels.filter(
    (b) => !allowedSet || allowedSet.has(b.id),
  );

  const [
    rawSignals,
    rawGroups,
    rawInvestigations,
    rawJobs,
    rawClusters,
    usageRows,
    portfolioConfigRow,
    dailyDigest,
  ] = await Promise.all([
    deps.storage.listSignals(opts.orgId, { limit: 500 }),
    deps.storage.listSignalGroups(opts.orgId, { limit: 100 }),
    deps.storage.listInvestigations(opts.orgId, { limit: 100 }),
    deps.storage.listMonitoringJobs(opts.orgId, { limit: 20 }),
    deps.storage.listBusinessClusters(opts.orgId),
    deps.storage.listInferenceUsage(opts.orgId, { sinceDay: todayDay }),
    deps.storage.getMonitoringConfig(opts.orgId, "portfolio", opts.orgId),
    generateAttentionDigest(deps, opts.orgId, {
      kind: "daily",
      allowedBusinessIds: opts.allowedBusinessIds,
      totalBusinesses: scopedLabels.length,
      now,
    }),
  ]);

  const signals = rawSignals
    .filter((s) => {
      if (!allowedSet) return true;
      return Boolean(s.businessId && allowedSet.has(s.businessId));
    })
    .map(hydrateSignalRecord);

  const openSignals = signals.filter((s) => OPEN_STATUSES.has(s.status));

  const groupedIssues = rawGroups
    .map(hydrateSignalGroupRecord)
    .filter((g) => {
      if (!allowedSet) return true;
      return (
        g.affectedBusinessIds.length > 0 &&
        g.affectedBusinessIds.every((id) => allowedSet.has(id))
      );
    });

  const investigations = rawInvestigations
    .map(hydrateInvestigationRecord)
    .filter((inv) => {
      if (!ACTIVE_INVESTIGATION_STATUSES.has(inv.status)) return false;
      if (!allowedSet) return true;
      return (
        inv.affectedBusinessIds.length > 0 &&
        inv.affectedBusinessIds.every((id) => allowedSet.has(id))
      );
    });

  const recentJobs = rawJobs
    .filter((j) => {
      if (!allowedSet) return true;
      return j.scopeKind === "business" && allowedSet.has(j.scopeTargetId);
    })
    .slice(0, 20)
    .map(hydrateMonitoringJobRecord);

  const clusters = rawClusters
    .map(hydrateClusterRecord)
    .filter((c) => {
      if (!allowedSet) return true;
      const ids = c.criteria.businessIds;
      if (!ids || ids.length === 0) return true;
      return ids.every((id) => allowedSet.has(id));
    });

  const signalsByBusiness = new Map<string, OcpSignalRecord[]>();
  for (const sig of openSignals) {
    if (!sig.businessId) continue;
    const list = signalsByBusiness.get(sig.businessId) ?? [];
    list.push(sig);
    signalsByBusiness.set(sig.businessId, list);
  }

  let operatingNormallyCount = 0;
  let requiringInvestigationCount = 0;
  const businesses: CommandCentreBusinessRow[] = scopedLabels.map((b) => {
    const bizSignals = (signalsByBusiness.get(b.id) ?? []).sort(
      (a, c) => c.priorityScore - a.priorityScore,
    );
    const highestSeverity = resolveHighestSeverity(bizSignals);
    let status: CommandCentreBusinessRow["status"] = "normal";
    if (bizSignals.some((s) => s.severity === "critical" || s.severity === "high")) {
      status = "urgent";
    } else if (bizSignals.some((s) => s.investigationEligible)) {
      status = "investigation";
    } else if (bizSignals.length > 0) {
      status = "attention";
    }

    if (status === "normal") operatingNormallyCount += 1;
    if (status === "investigation" || status === "urgent") requiringInvestigationCount += 1;

    return {
      id: b.id,
      name: b.name,
      status,
      openSignalsCount: bizSignals.length,
      highestSeverity,
      topSignalTitle: bizSignals[0]?.title ?? null,
    };
  });

  const urgentFindings = openSignals
    .filter((s) => s.severity === "critical" || s.severity === "high")
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const emergingTrends = openSignals
    .filter((s) => s.direction === "positive" || s.category === "cross_business_pattern")
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const todaysUsage = usageRows.filter((u) => {
    if (u.day !== todayDay) return false;
    if (!allowedSet) return true;
    return u.businessId ? allowedSet.has(u.businessId) : false;
  });
  const activeConfig = portfolioConfigRow
    ? hydrateMonitoringConfigRecord(portfolioConfigRow)
    : defaultMonitoringConfig(opts.orgId, "portfolio", opts.orgId);

  const usageSummary: OcpInferenceUsageSummary = {
    orgId: opts.orgId,
    day: todayDay,
    businessId: null,
    modelCalls: todaysUsage.reduce((acc, r) => acc + r.modelCalls, 0),
    cacheHits: todaysUsage.reduce((acc, r) => acc + r.cacheHits, 0),
    deterministicSkips: todaysUsage.reduce((acc, r) => acc + r.deterministicSkips, 0),
    fallbackCalls: todaysUsage.reduce((acc, r) => acc + r.fallbackCalls, 0),
    budgetBlockedCalls: todaysUsage.reduce((acc, r) => acc + r.budgetBlockedCalls, 0),
    tokensUsed: todaysUsage.reduce((acc, r) => acc + r.tokensUsed, 0),
    estimatedCostMicroUsd: todaysUsage.reduce((acc, r) => acc + r.estimatedCostMicroUsd, 0),
    dailyModelCallLimit: activeConfig.budget.dailyModelCallLimit,
    dailyTokenLimit: activeConfig.budget.dailyTokenLimit,
    dailyCostMicroUsdLimit: activeConfig.budget.dailyCostMicroUsdLimit,
  };

  return {
    generatedAt: now.toISOString(),
    summary: {
      totalBusinesses: scopedLabels.length,
      operatingNormallyCount,
      requiringInvestigationCount,
      urgentCount: urgentFindings.length,
      openSignalsCount: openSignals.length,
      groupedIssueCount: groupedIssues.filter((g) => OPEN_STATUSES.has(g.status)).length,
      queuedInvestigationsCount: investigations.length,
    },
    businesses,
    urgentFindings,
    groupedIssues,
    emergingTrends,
    investigations,
    recentJobs,
    usageSummary,
    clusters,
    digestPreview: {
      daily: dailyDigest,
    },
  };
}
