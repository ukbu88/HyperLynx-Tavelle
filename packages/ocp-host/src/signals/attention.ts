import {
  OcpDataQualitySchema,
  OcpEvidenceRecordSchema,
  OcpSignalActionInputSchema,
  OcpSignalObservationWindowSchema,
  OcpSignalRecordSchema,
  type OcpAttentionDigest,
  type OcpDataQuality,
  type OcpEvidenceRecord,
  type OcpNotificationPolicy,
  type OcpSignalActionInput,
  type OcpSignalCategory,
  type OcpSignalDirection,
  type OcpSignalGroup,
  type OcpSignalLifecycleStatus,
  type OcpSignalObservationWindow,
  type OcpSignalRecord,
  type OcpSignalScopeKind,
  type OcpSignalSeverity,
  type OcpSystem1Assessment,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpHostDeps,
  type OcpSignalGroupStorageRecord,
  type OcpSignalStorageRecord,
} from "../adapters.js";

/**
 * Duck-typed signal candidate accepted by `reconcileDetectedSignals`.
 * Compatible with both `OcpSignalRecord` and detector candidate objects.
 */
export interface ReconcilableSignalCandidate {
  id?: string;
  scopeKind: OcpSignalScopeKind;
  scopeTargetId: string;
  businessId: string | null;
  environmentId?: string | null;
  clusterId?: string | null;
  signalCode: string;
  fingerprint: string;
  evidenceHash: string;
  category: OcpSignalCategory;
  direction: OcpSignalDirection;
  severity: OcpSignalSeverity;
  commercialRelevance: number;
  confidence: number;
  urgency: number;
  estimatedImpact: number;
  humanEffortRequired: number;
  title: string;
  summary: string;
  observationWindow: OcpSignalObservationWindow;
  evidence: OcpEvidenceRecord[];
  dataQuality: OcpDataQuality;
  groupId?: string | null;
  investigationEligible?: boolean;
  system1Summary?: Record<string, unknown> | null;
}

export interface ReconcileSignalsOptions {
  notificationPolicy?: Partial<OcpNotificationPolicy>;
  now?: Date;
  system1AssessmentsByFingerprint?: Map<string, OcpSystem1Assessment>;
}

export interface ReconcileSignalsResult {
  records: OcpSignalRecord[];
  newCount: number;
  ongoingCount: number;
  reopenedCount: number;
  suppressedCount: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Deterministic 0..100 priority formula weighting:
 * - commercialRelevance (30%)
 * - confidence (15%, normalized from 0..1 to 0..100)
 * - urgency (25%)
 * - estimatedImpact (25%)
 * - inverse humanEffortRequired (5%)
 * plus clamped System 1 adjustment (-25..25).
 */
export function computePriorityScore(
  signal: Pick<
    OcpSignalRecord,
    "commercialRelevance" | "confidence" | "urgency" | "estimatedImpact" | "humanEffortRequired"
  >,
  system1Adjustment = 0,
): number {
  const confidencePct = signal.confidence <= 1 ? signal.confidence * 100 : signal.confidence;
  const base =
    clamp(signal.commercialRelevance, 0, 100) * 0.3 +
    clamp(confidencePct, 0, 100) * 0.15 +
    clamp(signal.urgency, 0, 100) * 0.25 +
    clamp(signal.estimatedImpact, 0, 100) * 0.25 +
    (100 - clamp(signal.humanEffortRequired, 0, 100)) * 0.05;
  const adjusted = base + clamp(system1Adjustment, -25, 25);
  return Math.round(clamp(adjusted, 0, 100) * 100) / 100;
}

export function hydrateSignalRecord(row: OcpSignalStorageRecord): OcpSignalRecord {
  const observationWindow = OcpSignalObservationWindowSchema.parse(
    safeJsonParse(row.observationWindowJson, {
      from: row.firstSeenAt.toISOString(),
      to: row.lastSeenAt.toISOString(),
      windowDays: 7,
      cadence: "periodic_operational",
    }),
  );
  const evidence = safeJsonParse<unknown[]>(row.evidenceJson, [])
    .map((e) => OcpEvidenceRecordSchema.safeParse(e))
    .filter((r) => r.success)
    .map((r) => r.data);
  const dataQuality = OcpDataQualitySchema.parse(
    safeJsonParse(row.dataQualityJson, {
      sampleSize: 0,
      windowDays: observationWindow.windowDays,
      status: "no_activity",
    }),
  );
  const system1Summary = row.system1SummaryJson
    ? safeJsonParse<Record<string, unknown> | null>(row.system1SummaryJson, null)
    : null;

  return OcpSignalRecordSchema.parse({
    id: row.id,
    orgId: row.orgId,
    scopeKind: row.scopeKind,
    scopeTargetId: row.scopeTargetId,
    businessId: row.businessId,
    environmentId: row.environmentId,
    clusterId: row.clusterId,
    signalCode: row.signalCode,
    fingerprint: row.fingerprint,
    evidenceHash: row.evidenceHash,
    category: row.category,
    direction: row.direction,
    severity: row.severity,
    status: row.status,
    priorityScore: row.priorityScore,
    commercialRelevance: row.commercialRelevance,
    confidence: row.confidence,
    urgency: row.urgency,
    estimatedImpact: row.estimatedImpact,
    humanEffortRequired: row.humanEffortRequired,
    title: row.title,
    summary: row.summary,
    observationWindow,
    evidence,
    dataQuality,
    groupId: row.groupId,
    isNewIssue: row.isNewIssue,
    investigationEligible: row.investigationEligible,
    system1Summary,
    dismissalReason: row.dismissalReason,
    suppressionReason: row.suppressionReason,
    snoozedUntil: row.snoozedUntil ? row.snoozedUntil.toISOString() : null,
    occurrenceCount: row.occurrenceCount,
    materialChangeCount: row.materialChangeCount,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  });
}

export function hydrateSignalGroupRecord(row: OcpSignalGroupStorageRecord): OcpSignalGroup {
  return {
    id: row.id,
    orgId: row.orgId,
    groupKey: row.groupKey,
    title: row.title,
    summary: row.summary,
    category: row.category,
    severity: row.severity,
    priorityScore: row.priorityScore,
    affectedBusinessIds: safeJsonParse<string[]>(row.affectedBusinessIdsJson, []),
    affectedBusinessNames: safeJsonParse<string[]>(row.affectedBusinessNamesJson, []),
    signalIds: safeJsonParse<string[]>(row.signalIdsJson, []),
    memberCount: row.memberCount,
    status: row.status,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function shouldSuppressCandidate(
  candidate: ReconcilableSignalCandidate,
  policy: Partial<OcpNotificationPolicy> | undefined,
  system1: OcpSystem1Assessment | undefined,
): string | null {
  const suppressInsufficient = policy?.suppressInsufficientEvidence ?? true;
  if (
    suppressInsufficient &&
    candidate.category !== "instrumentation_gap" &&
    (candidate.dataQuality.status === "low_sample" ||
      candidate.dataQuality.status === "no_activity")
  ) {
    return `Suppressed due to ${candidate.dataQuality.status} (sampleSize=${candidate.dataQuality.sampleSize}).`;
  }
  if (
    suppressInsufficient &&
    system1 &&
    system1.classification === "insufficient_evidence" &&
    candidate.severity !== "critical"
  ) {
    return "Suppressed by System 1 due to insufficient evidence.";
  }
  return null;
}

export const BLUEPRINT_GAP_COOLDOWN_DAYS = 14;
const BLUEPRINT_GAP_COOLDOWN_MS = BLUEPRINT_GAP_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
const BLUEPRINT_GAP_SIGNAL_CODE = "instrumentation_blueprint_coverage_gap";

const OPEN_STATUSES = new Set<OcpSignalLifecycleStatus>([
  "new",
  "ongoing",
  "acknowledged",
  "investigating",
  "reopened",
]);

const CLOSED_OR_SUPPRESSED_STATUSES = new Set<OcpSignalLifecycleStatus>([
  "resolved",
  "dismissed",
  "suppressed",
]);

/**
 * Reconciles newly detected signal candidates against persisted state with
 * fingerprint deduplication, material-change reopening, and snooze expiration.
 */
export async function reconcileDetectedSignals(
  deps: OcpHostDeps,
  orgId: string,
  candidates: readonly ReconcilableSignalCandidate[],
  opts: ReconcileSignalsOptions = {},
): Promise<ReconcileSignalsResult> {
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const now = opts.now ?? clock.now();

  const records: OcpSignalRecord[] = [];
  let newCount = 0;
  let ongoingCount = 0;
  let reopenedCount = 0;
  let suppressedCount = 0;
  const seenBlueprintGapEnvs = new Set<string>();

  for (const candidate of candidates) {
    const isBlueprintGap = candidate.signalCode === BLUEPRINT_GAP_SIGNAL_CODE;
    const blueprintEnvKey = candidate.environmentId ?? candidate.scopeTargetId;
    if (isBlueprintGap) {
      if (seenBlueprintGapEnvs.has(blueprintEnvKey)) {
        continue;
      }
      seenBlueprintGapEnvs.add(blueprintEnvKey);
    }

    const system1 = opts.system1AssessmentsByFingerprint?.get(candidate.fingerprint);
    const system1Summary = system1
      ? (system1 as unknown as Record<string, unknown>)
      : (candidate.system1Summary ?? null);
    const priorityScore = computePriorityScore(
      candidate,
      system1?.recommendedPriorityAdjustment ?? 0,
    );
    const investigationEligible =
      system1?.escalateToSystem2 ??
      Boolean(
        candidate.investigationEligible ??
          (candidate.severity === "critical" ||
            (candidate.severity === "high" && candidate.dataQuality.status === "sufficient")),
      );

    let existing = await deps.storage.getSignalByFingerprint(
      orgId,
      candidate.scopeKind,
      candidate.scopeTargetId,
      candidate.fingerprint,
    );
    if (!existing && isBlueprintGap) {
      const priorSignals = await deps.storage.listSignals(orgId, {
        limit: 500,
      });
      existing =
        priorSignals.find(
          (s) =>
            s.signalCode === BLUEPRINT_GAP_SIGNAL_CODE &&
            (s.environmentId ?? s.scopeTargetId) === blueprintEnvKey,
        ) ?? null;
    }

    if (!existing) {
      const suppressionReason = shouldSuppressCandidate(
        candidate,
        opts.notificationPolicy,
        system1,
      );
      const status: OcpSignalLifecycleStatus = suppressionReason ? "suppressed" : "new";
      const storageRecord: OcpSignalStorageRecord = {
        id: candidate.id?.trim() || ids.newId(),
        orgId,
        scopeKind: candidate.scopeKind,
        scopeTargetId: candidate.scopeTargetId,
        businessId: candidate.businessId ?? null,
        environmentId: candidate.environmentId ?? null,
        clusterId: candidate.clusterId ?? null,
        signalCode: candidate.signalCode,
        fingerprint: candidate.fingerprint,
        evidenceHash: candidate.evidenceHash,
        category: candidate.category,
        direction: candidate.direction,
        severity: candidate.severity,
        status,
        priorityScore,
        commercialRelevance: clamp(candidate.commercialRelevance, 0, 100),
        confidence: clamp(candidate.confidence, 0, 1),
        urgency: clamp(candidate.urgency, 0, 100),
        estimatedImpact: clamp(candidate.estimatedImpact, 0, 100),
        humanEffortRequired: clamp(candidate.humanEffortRequired, 0, 100),
        title: candidate.title,
        summary: candidate.summary,
        observationWindowJson: JSON.stringify(candidate.observationWindow),
        evidenceJson: JSON.stringify(candidate.evidence),
        dataQualityJson: JSON.stringify(candidate.dataQuality),
        groupId: candidate.groupId ?? null,
        isNewIssue: !suppressionReason,
        investigationEligible: suppressionReason ? false : investigationEligible,
        system1SummaryJson: system1Summary ? JSON.stringify(system1Summary) : null,
        dismissalReason: null,
        suppressionReason,
        snoozedUntil: null,
        occurrenceCount: 1,
        materialChangeCount: 0,
        firstSeenAt: now,
        lastSeenAt: now,
        resolvedAt: null,
        updatedAt: now,
      };
      await deps.storage.upsertSignal(storageRecord);
      records.push(hydrateSignalRecord(storageRecord));
      if (suppressionReason) {
        suppressedCount += 1;
      } else {
        newCount += 1;
      }
      continue;
    }

    const materialChange = existing.evidenceHash !== candidate.evidenceHash;
    let nextStatus: OcpSignalLifecycleStatus = existing.status;
    let nextResolvedAt: Date | null = existing.resolvedAt;
    let nextSnoozedUntil: Date | null = existing.snoozedUntil;
    let nextSuppressionReason: string | null = existing.suppressionReason;
    let nextMaterialChangeCount = existing.materialChangeCount;

    if (materialChange) {
      nextMaterialChangeCount += 1;
    }

    let inBlueprintGapCooldown = false;
    if (existing.status === "snoozed") {
      if (existing.snoozedUntil && existing.snoozedUntil.getTime() > now.getTime()) {
        nextStatus = "snoozed";
      } else {
        nextStatus = "ongoing";
        nextSnoozedUntil = null;
        ongoingCount += 1;
      }
    } else if (CLOSED_OR_SUPPRESSED_STATUSES.has(existing.status)) {
      const cooldownRefMs = (existing.resolvedAt ?? existing.updatedAt ?? existing.firstSeenAt).getTime();
      inBlueprintGapCooldown =
        isBlueprintGap && now.getTime() - cooldownRefMs < BLUEPRINT_GAP_COOLDOWN_MS;
      if (materialChange && !inBlueprintGapCooldown) {
        nextStatus = "reopened";
        nextResolvedAt = null;
        nextSuppressionReason = null;
        reopenedCount += 1;
      } else {
        if (existing.status === "suppressed") suppressedCount += 1;
      }
    } else if (OPEN_STATUSES.has(existing.status)) {
      if (existing.status === "new" && !materialChange) {
        nextStatus = "ongoing";
      }
      ongoingCount += 1;
    }

    if (inBlueprintGapCooldown) {
      // Preserve existing evidenceHash and updatedAt so the 14-day cooldown window
      // does not slide forward on every sweep and pending material changes reopen
      // once the cooldown expires.
      const throttled: OcpSignalStorageRecord = {
        ...existing,
        occurrenceCount: existing.occurrenceCount + 1,
        lastSeenAt: now,
      };
      await deps.storage.upsertSignal(throttled);
      records.push(hydrateSignalRecord(throttled));
      continue;
    }

    const updated: OcpSignalStorageRecord = {
      ...existing,
      environmentId: candidate.environmentId ?? existing.environmentId,
      clusterId: candidate.clusterId ?? existing.clusterId,
      evidenceHash: candidate.evidenceHash,
      severity: candidate.severity,
      status: nextStatus,
      priorityScore,
      commercialRelevance: clamp(candidate.commercialRelevance, 0, 100),
      confidence: clamp(candidate.confidence, 0, 1),
      urgency: clamp(candidate.urgency, 0, 100),
      estimatedImpact: clamp(candidate.estimatedImpact, 0, 100),
      humanEffortRequired: clamp(candidate.humanEffortRequired, 0, 100),
      title: candidate.title,
      summary: candidate.summary,
      observationWindowJson: JSON.stringify(candidate.observationWindow),
      evidenceJson: JSON.stringify(candidate.evidence),
      dataQualityJson: JSON.stringify(candidate.dataQuality),
      groupId: candidate.groupId ?? existing.groupId,
      isNewIssue: false,
      investigationEligible:
        nextStatus === "suppressed" || nextStatus === "dismissed"
          ? false
          : investigationEligible,
      system1SummaryJson: system1Summary
        ? JSON.stringify(system1Summary)
        : existing.system1SummaryJson,
      suppressionReason: nextSuppressionReason,
      snoozedUntil: nextSnoozedUntil,
      occurrenceCount: existing.occurrenceCount + 1,
      materialChangeCount: nextMaterialChangeCount,
      lastSeenAt: now,
      resolvedAt: nextResolvedAt,
      updatedAt: now,
    };

    await deps.storage.upsertSignal(updated);
    records.push(hydrateSignalRecord(updated));
  }

  return {
    records,
    newCount,
    ongoingCount,
    reopenedCount,
    suppressedCount,
  };
}

/**
 * Applies a validated lifecycle action (`acknowledge`, `snooze`, `dismiss`, `resolve`,
 * `reopen`, `suppress`) to a persisted signal. Enforces `reason` on dismissal.
 */
export async function applySignalAction(
  deps: OcpHostDeps,
  orgId: string,
  signalId: string,
  input: OcpSignalActionInput,
  now?: Date,
): Promise<OcpSignalRecord | null> {
  const validated = OcpSignalActionInputSchema.parse(input);
  const existing = await deps.storage.getSignalById(orgId, signalId);
  if (!existing) return null;

  const ts = now ?? (deps.clock ?? defaultOcpClock).now();
  let status: OcpSignalLifecycleStatus = existing.status;
  let dismissalReason = existing.dismissalReason;
  let suppressionReason = existing.suppressionReason;
  let snoozedUntil = existing.snoozedUntil;
  let resolvedAt = existing.resolvedAt;
  let isNewIssue = false;

  switch (validated.action) {
    case "acknowledge":
      status = "acknowledged";
      snoozedUntil = null;
      break;
    case "snooze": {
      status = "snoozed";
      const parsedUntil = validated.snoozeUntil ? Date.parse(validated.snoozeUntil) : NaN;
      snoozedUntil = Number.isNaN(parsedUntil)
        ? new Date(ts.getTime() + 24 * 60 * 60 * 1000)
        : new Date(parsedUntil);
      break;
    }
    case "dismiss":
      status = "dismissed";
      dismissalReason = validated.reason?.trim() ?? null;
      snoozedUntil = null;
      break;
    case "resolve":
      status = "resolved";
      resolvedAt = ts;
      snoozedUntil = null;
      break;
    case "reopen":
      status = "reopened";
      resolvedAt = null;
      snoozedUntil = null;
      suppressionReason = null;
      break;
    case "suppress":
      status = "suppressed";
      suppressionReason = validated.reason?.trim() ?? "Manually suppressed";
      snoozedUntil = null;
      break;
  }

  const updated: OcpSignalStorageRecord = {
    ...existing,
    status,
    dismissalReason,
    suppressionReason,
    snoozedUntil,
    resolvedAt,
    isNewIssue,
    updatedAt: ts,
  };
  await deps.storage.upsertSignal(updated);
  return hydrateSignalRecord(updated);
}

/**
 * Generates a strictly permission-scoped daily or weekly attention digest.
 * Filters both individual signals and cross-business groups against `allowedBusinessIds`.
 */
export async function generateAttentionDigest(
  deps: OcpHostDeps,
  orgId: string,
  opts: {
    kind: "daily" | "weekly";
    allowedBusinessIds?: readonly string[] | null;
    totalBusinesses: number;
    now?: Date;
  },
): Promise<OcpAttentionDigest> {
  const now = opts.now ?? (deps.clock ?? defaultOcpClock).now();
  const periodMs = opts.kind === "daily" ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
  const periodFrom = new Date(now.getTime() - periodMs);

  const allowedSet =
    opts.allowedBusinessIds === null || opts.allowedBusinessIds === undefined
      ? null
      : new Set(opts.allowedBusinessIds);

  const [rawSignals, rawGroups] = await Promise.all([
    deps.storage.listSignals(orgId, { limit: 500 }),
    deps.storage.listSignalGroups(orgId, { limit: 100 }),
  ]);

  const signals = rawSignals
    .filter((s) => {
      if (!allowedSet) return true;
      if (s.businessId) return allowedSet.has(s.businessId);
      return false;
    })
    .map(hydrateSignalRecord);

  const groups = rawGroups
    .map(hydrateSignalGroupRecord)
    .filter((g) => {
      if (!allowedSet) return true;
      return (
        g.affectedBusinessIds.length > 0 &&
        g.affectedBusinessIds.every((id) => allowedSet.has(id))
      );
    });

  const activeSignals = signals.filter((s) => OPEN_STATUSES.has(s.status));
  const newSignalsCount = signals.filter(
    (s) => s.status === "new" || new Date(s.firstSeenAt).getTime() >= periodFrom.getTime(),
  ).length;
  const ongoingSignalsCount = activeSignals.filter((s) => s.status !== "new").length;
  const resolvedSignalsCount = signals.filter(
    (s) =>
      s.status === "resolved" &&
      s.resolvedAt &&
      new Date(s.resolvedAt).getTime() >= periodFrom.getTime(),
  ).length;
  const urgentCount = activeSignals.filter(
    (s) => s.severity === "critical" || s.severity === "high",
  ).length;

  const affectedBusinessSet = new Set<string>();
  for (const s of activeSignals) {
    if (s.businessId) affectedBusinessSet.add(s.businessId);
  }
  const requiringInvestigationCount = activeSignals.filter((s) => s.investigationEligible).length;
  const operatingNormallyCount = Math.max(0, opts.totalBusinesses - affectedBusinessSet.size);

  const topFindings = [...activeSignals]
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 10)
    .map((s) => ({
      id: s.id,
      title: s.title,
      severity: s.severity,
      priorityScore: s.priorityScore,
      businessId: s.businessId,
      status: s.status,
    }));

  const weeklyDigestBatch = [...activeSignals]
    .filter((s) => {
      if (s.severity === "critical" || s.severity === "high") return false;
      const s1Class =
        s.system1Summary && typeof s.system1Summary.classification === "string"
          ? s.system1Summary.classification
          : null;
      const s1Outcome =
        s.system1Summary && typeof s.system1Summary.outcomeKind === "string"
          ? s.system1Summary.outcomeKind
          : null;
      return (
        s1Outcome === "request_more_evidence" ||
        s1Class === "insufficient_evidence" ||
        s.dataQuality.status === "low_sample" ||
        s.dataQuality.status === "no_activity" ||
        s.dataQuality.status === "not_instrumented" ||
        s.category === "instrumentation_gap"
      );
    })
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .map((s) => ({
      id: s.id,
      title: s.title,
      severity: s.severity,
      priorityScore: s.priorityScore,
      businessId: s.businessId,
      status: s.status,
    }));

  const topGroups = [...groups]
    .filter((g) => OPEN_STATUSES.has(g.status))
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 5)
    .map((g) => ({
      id: g.id,
      title: g.title,
      memberCount: g.memberCount,
      severity: g.severity,
      priorityScore: g.priorityScore,
    }));

  const dataQualityNotes: string[] = [];
  const lowSampleCount = activeSignals.filter((s) => s.dataQuality.status === "low_sample").length;
  const gapCount = activeSignals.filter((s) => s.category === "instrumentation_gap").length;
  if (lowSampleCount > 0) {
    dataQualityNotes.push(
      `${lowSampleCount} active signal(s) have low sample size and should be interpreted cautiously.`,
    );
  }
  if (gapCount > 0) {
    dataQualityNotes.push(`${gapCount} active instrumentation gap signal(s) detected.`);
  }

  const label = opts.kind === "daily" ? "Daily" : "Weekly";
  const summaryText =
    activeSignals.length === 0
      ? `${label} digest: All ${opts.totalBusinesses} monitored business(es) are operating normally with zero open signals.`
      : `${label} digest: ${operatingNormallyCount}/${opts.totalBusinesses} business(es) normal, ${urgentCount} urgent signal(s), ${requiringInvestigationCount} queued for deeper investigation, ${newSignalsCount} new, ${ongoingSignalsCount} ongoing, ${resolvedSignalsCount} resolved.`;

  return {
    kind: opts.kind,
    orgId,
    generatedAt: now.toISOString(),
    periodFrom: periodFrom.toISOString(),
    periodTo: now.toISOString(),
    totalBusinesses: opts.totalBusinesses,
    operatingNormallyCount,
    requiringInvestigationCount,
    urgentCount,
    groupedIssueCount: topGroups.length,
    newSignalsCount,
    ongoingSignalsCount,
    resolvedSignalsCount,
    topFindings,
    topGroups,
    weeklyDigestBatch,
    dataQualityNotes,
    summaryText: summaryText.slice(0, 4000),
  };
}
