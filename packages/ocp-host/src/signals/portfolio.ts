import type {
  OcpBusinessCluster,
  OcpDataQuality,
  OcpEvidenceRecord,
  OcpIntelligenceContextBundle,
  OcpSignalCategory,
  OcpSignalDirection,
  OcpSignalGroup,
  OcpSignalLifecycleStatus,
  OcpSignalObservationWindow,
  OcpSignalRecord,
  OcpSignalSeverity,
} from "@hyperlynx/ocp-contracts";
import { sha256Hex } from "../crypto.js";
import {
  buildSignalFingerprint,
  computeEvidenceHash,
  type DetectedSignalCandidate,
} from "./detectors.js";

/**
 * Pure, deterministic single-organisation cluster & portfolio signal engine.
 * Enforces strict orgId & RBAC allowedBusinessIds filtering and emits only
 * normalised aggregate findings (ZERO customer names, emails, clientIds, or
 * raw event payloads).
 */

export interface PortfolioBusinessSnapshot {
  orgId: string;
  businessId: string;
  businessName: string;
  industry?: string | null;
  geographicMarkets?: readonly string[];
  businessModel?: string | null;
  managedServices?: readonly string[];
  tags?: readonly string[];
  bundle: OcpIntelligenceContextBundle;
  lastEventAt?: Date | null;
}

export interface EvaluatePortfolioInput {
  orgId: string;
  allowedBusinessIds?: readonly string[] | null;
  clusters: readonly OcpBusinessCluster[];
  snapshots: readonly PortfolioBusinessSnapshot[];
  now: Date;
  minCohortSize?: number;
}

export interface PortfolioCohortSummary {
  scopeKind: "cluster" | "portfolio";
  scopeTargetId: string;
  name: string;
  businessCount: number;
  comparableBusinessCount: number;
  avgConversionRatePct: number | null;
  avgErrorRatePer100Sessions: number | null;
  totalConfirmedConversions: number;
}

export interface EvaluatePortfolioResult {
  signals: DetectedSignalCandidate[];
  groups: OcpSignalGroup[];
  cohortSummaries: PortfolioCohortSummary[];
}

const SEVERITY_RANK: Record<OcpSignalSeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const COMPARABLE_MIN_SESSIONS = 10;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return round1(values.reduce((sum, v) => sum + v, 0) / values.length);
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

function matchesAny(
  candidates: readonly string[] | undefined,
  actualValues: readonly (string | null | undefined)[],
): boolean {
  if (!candidates || candidates.length === 0) return true;
  const actualSet = new Set(
    actualValues.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map(normalizeToken),
  );
  if (actualSet.size === 0) return false;
  return candidates.some((c) => actualSet.has(normalizeToken(c)));
}

export function matchesBusinessCluster(
  snapshot: PortfolioBusinessSnapshot,
  cluster: OcpBusinessCluster,
): boolean {
  if (!cluster.enabled) return false;
  if (snapshot.orgId !== cluster.orgId) return false;
  const c = cluster.criteria;
  const hasAnyCriterion = Boolean(
    (c.businessIds && c.businessIds.length > 0) ||
      (c.industries && c.industries.length > 0) ||
      (c.geographicMarkets && c.geographicMarkets.length > 0) ||
      (c.businessModels && c.businessModels.length > 0) ||
      (c.managedServices && c.managedServices.length > 0) ||
      (c.tags && c.tags.length > 0),
  );
  if (!hasAnyCriterion) return false;

  const ctx = snapshot.bundle.businessContext;
  const industries = [snapshot.industry, ctx?.industry];
  const markets = [...(snapshot.geographicMarkets ?? []), ...(ctx?.geographicMarkets ?? [])];

  return (
    matchesAny(c.businessIds, [snapshot.businessId]) &&
    matchesAny(c.industries, industries) &&
    matchesAny(c.geographicMarkets, markets) &&
    matchesAny(c.businessModels, [snapshot.businessModel]) &&
    matchesAny(c.managedServices, snapshot.managedServices ?? []) &&
    matchesAny(c.tags, snapshot.tags ?? [])
  );
}

function highestSeverity(severities: readonly OcpSignalSeverity[]): OcpSignalSeverity {
  let best: OcpSignalSeverity = "info";
  for (const s of severities) {
    if (SEVERITY_RANK[s] > SEVERITY_RANK[best]) best = s;
  }
  return best;
}

/**
 * Collapses 2+ distinct businesses sharing the same `(category, signalCode)`
 * into a single `OcpSignalGroup`.
 */
export async function groupSharedBusinessSignals(
  orgId: string,
  signals: readonly OcpSignalRecord[],
  businessLabels: ReadonlyMap<string, string>,
  now: Date,
): Promise<OcpSignalGroup[]> {
  const buckets = new Map<string, OcpSignalRecord[]>();
  for (const sig of signals) {
    if (sig.orgId !== orgId || !sig.businessId) continue;
    const key = `${sig.category}::${sig.signalCode}`;
    const list = buckets.get(key) ?? [];
    list.push(sig);
    buckets.set(key, list);
  }

  const groups: OcpSignalGroup[] = [];
  const nowIso = now.toISOString();

  for (const [groupKey, members] of buckets.entries()) {
    const distinctBizIds = [...new Set(members.map((m) => m.businessId!).filter(Boolean))].sort();
    if (distinctBizIds.length < 2) continue;

    const first = members[0]!;
    const digest = (await sha256Hex(`${orgId}|${groupKey}`)).slice(0, 24);
    const id = `grp_${digest}`;
    const severity = highestSeverity(members.map((m) => m.severity));
    const maxPriority = Math.max(...members.map((m) => m.priorityScore));
    const breadthBonus = Math.min(10, (distinctBizIds.length - 1) * 3);
    const priorityScore = clamp(Math.round(maxPriority + breadthBonus), 0, 100);
    const hasNew = members.some((m) => m.status === "new" || m.status === "reopened");
    const status: OcpSignalLifecycleStatus = hasNew ? "new" : "ongoing";
    const firstSeenAt = members.reduce(
      (min, m) => (m.firstSeenAt < min ? m.firstSeenAt : min),
      first.firstSeenAt,
    );
    const lastSeenAt = members.reduce(
      (max, m) => (m.lastSeenAt > max ? m.lastSeenAt : max),
      first.lastSeenAt,
    );
    const names = distinctBizIds.map((bid) => businessLabels.get(bid) ?? bid);

    groups.push({
      id,
      orgId,
      groupKey,
      title: `Shared ${first.category.replace(/_/g, " ")} across ${distinctBizIds.length} businesses`,
      summary: `${members.length} matching signals (${first.signalCode}) detected across ${names.join(", ")}.`,
      category: first.category,
      severity,
      priorityScore,
      affectedBusinessIds: distinctBizIds,
      affectedBusinessNames: names,
      signalIds: members.map((m) => m.id),
      memberCount: members.length,
      status,
      firstSeenAt,
      lastSeenAt,
      updatedAt: nowIso,
    });
  }

  return groups.sort((a, b) => b.priorityScore - a.priorityScore || a.groupKey.localeCompare(b.groupKey));
}

interface NormalisedBusinessMetrics {
  snapshot: PortfolioBusinessSnapshot;
  sessions: number;
  confirmedConversions: number;
  errorRatePer100Sessions: number | null;
  conversionRatePct: number | null;
  formAbandonRatePct: number | null;
  primaryFunnelConvPct: number | null;
  sessionsDeltaPct: number | null;
  confirmedLeadsDeltaPct: number | null;
}

function normaliseSnapshot(snapshot: PortfolioBusinessSnapshot): NormalisedBusinessMetrics {
  const b = snapshot.bundle;
  const sessions = b.period.sessions;
  const comparable = sessions >= COMPARABLE_MIN_SESSIONS;

  let totalStarts = 0;
  let totalAbandons = 0;
  for (const f of b.formFriction) {
    totalStarts += f.starts;
    totalAbandons += f.abandons;
  }
  const formAbandonRatePct =
    totalStarts >= 10 ? round1((totalAbandons / totalStarts) * 100) : null;

  const primaryFunnel = b.funnels.find((f) => f.primary) ?? b.funnels[0] ?? null;
  const primaryFunnelConvPct =
    primaryFunnel && (primaryFunnel.steps[0]?.sessions ?? 0) >= 30
      ? primaryFunnel.overallConversionRatePct
      : null;

  return {
    snapshot,
    sessions,
    confirmedConversions: b.period.confirmedConversions,
    errorRatePer100Sessions: comparable ? round1((b.period.clientErrors / sessions) * 100) : null,
    conversionRatePct: comparable ? round1((b.period.confirmedConversions / sessions) * 100) : null,
    formAbandonRatePct,
    primaryFunnelConvPct,
    sessionsDeltaPct:
      comparable && typeof b.deltas.sessionsPct === "number" ? b.deltas.sessionsPct : null,
    confirmedLeadsDeltaPct:
      typeof b.deltas.confirmedLeadsPct === "number" ? b.deltas.confirmedLeadsPct : null,
  };
}

function cohortDataQuality(
  windowDays: number,
  comparableCount: number,
  minCohort: number,
): OcpDataQuality {
  return {
    sampleSize: comparableCount,
    windowDays,
    status: comparableCount >= minCohort ? "sufficient" : comparableCount > 0 ? "low_sample" : "no_activity",
    instrumentedCapabilities: ["observability.traffic", "observability.events"],
    missingCapabilities: [],
    lateEventsCount: 0,
    duplicateEventsCount: null,
    metricPrecisionNotes: [
      "Cohort metrics are normalised across comparable businesses within a single organisation.",
      "Duplicate event drop counts are not persisted in daily rollups.",
    ],
  };
}

async function buildCohortSignalAndGroup(opts: {
  orgId: string;
  scopeKind: "cluster" | "portfolio";
  scopeTargetId: string;
  clusterId: string | null;
  cohortName: string;
  signalCode: string;
  category: OcpSignalCategory;
  direction: OcpSignalDirection;
  severity: OcpSignalSeverity;
  commercialRelevance: number;
  urgency: number;
  estimatedImpact: number;
  humanEffortRequired: number;
  title: string;
  summary: string;
  observationWindow: OcpSignalObservationWindow;
  evidence: OcpEvidenceRecord[];
  dataQuality: OcpDataQuality;
  affected: readonly NormalisedBusinessMetrics[];
  comparableCount: number;
  nowIso: string;
  emitGroup: boolean;
}): Promise<{ signal: DetectedSignalCandidate; group: OcpSignalGroup | null }> {
  const fingerprint = await buildSignalFingerprint(
    opts.scopeTargetId,
    opts.signalCode,
    opts.scopeKind,
  );
  const evidenceHash = await computeEvidenceHash(opts.direction, opts.severity, opts.evidence);
  const confidence = round3(clamp(0.5 + Math.min(opts.comparableCount, 10) * 0.04, 0.5, 0.92));

  const signal: DetectedSignalCandidate = {
    orgId: opts.orgId,
    scopeKind: opts.scopeKind,
    scopeTargetId: opts.scopeTargetId,
    businessId: null,
    environmentId: null,
    clusterId: opts.clusterId,
    signalCode: opts.signalCode,
    fingerprint,
    evidenceHash,
    category: opts.category,
    direction: opts.direction,
    severity: opts.severity,
    commercialRelevance: clamp(Math.round(opts.commercialRelevance), 0, 100),
    confidence,
    urgency: clamp(Math.round(opts.urgency), 0, 100),
    estimatedImpact: clamp(Math.round(opts.estimatedImpact), 0, 100),
    humanEffortRequired: clamp(Math.round(opts.humanEffortRequired), 0, 100),
    title: opts.title.slice(0, 240),
    summary: opts.summary.slice(0, 2000),
    observationWindow: opts.observationWindow,
    evidence: opts.evidence,
    dataQuality: opts.dataQuality,
    investigationEligible: opts.direction === "negative" && opts.severity !== "info",
  };

  let group: OcpSignalGroup | null = null;
  if (opts.emitGroup && opts.affected.length >= 2) {
    const groupKey = `${opts.scopeKind}:${opts.scopeTargetId}:${opts.signalCode}`;
    const digest = (await sha256Hex(`${opts.orgId}|${groupKey}`)).slice(0, 24);
    const affectedBusinessIds = opts.affected.map((m) => m.snapshot.businessId).sort();
    const affectedBusinessNames = affectedBusinessIds.map(
      (id) =>
        opts.affected.find((m) => m.snapshot.businessId === id)?.snapshot.businessName ?? id,
    );
    const priorityBase =
      opts.severity === "critical" ? 90 : opts.severity === "high" ? 78 : opts.severity === "medium" ? 60 : 40;
    group = {
      id: `grp_${digest}`,
      orgId: opts.orgId,
      groupKey,
      title: opts.title.slice(0, 240),
      summary: opts.summary.slice(0, 2000),
      category: opts.category,
      severity: opts.severity,
      priorityScore: clamp(priorityBase + Math.min(10, (affectedBusinessIds.length - 1) * 2), 0, 100),
      affectedBusinessIds,
      affectedBusinessNames,
      signalIds: [fingerprint],
      memberCount: affectedBusinessIds.length,
      status: "new",
      firstSeenAt: opts.nowIso,
      lastSeenAt: opts.nowIso,
      updatedAt: opts.nowIso,
    };
  }

  return { signal, group };
}

export async function evaluatePortfolioAndClusters(
  input: EvaluatePortfolioInput,
): Promise<EvaluatePortfolioResult> {
  const allowedSet =
    input.allowedBusinessIds != null ? new Set(input.allowedBusinessIds) : null;

  // Strict single-org + RBAC scope enforcement
  const scopedSnapshots = input.snapshots.filter(
    (s) => s.orgId === input.orgId && (!allowedSet || allowedSet.has(s.businessId)),
  );
  const scopedClusters = input.clusters.filter((c) => c.orgId === input.orgId && c.enabled);

  const signals: DetectedSignalCandidate[] = [];
  const groups: OcpSignalGroup[] = [];
  const cohortSummaries: PortfolioCohortSummary[] = [];
  const nowIso = input.now.toISOString();

  const evaluateCohort = async (opts: {
    scopeKind: "cluster" | "portfolio";
    scopeTargetId: string;
    clusterId: string | null;
    name: string;
    members: readonly PortfolioBusinessSnapshot[];
    minCohort: number;
  }) => {
    const normalised = opts.members.map(normaliseSnapshot);
    const comparable = normalised.filter((m) => m.sessions >= COMPARABLE_MIN_SESSIONS);
    const convRates = comparable
      .map((m) => m.conversionRatePct)
      .filter((v): v is number => v !== null);
    const errRates = comparable
      .map((m) => m.errorRatePer100Sessions)
      .filter((v): v is number => v !== null);
    const totalConfirmedConversions = normalised.reduce((s, m) => s + m.confirmedConversions, 0);

    cohortSummaries.push({
      scopeKind: opts.scopeKind,
      scopeTargetId: opts.scopeTargetId,
      name: opts.name,
      businessCount: opts.members.length,
      comparableBusinessCount: comparable.length,
      avgConversionRatePct: mean(convRates),
      avgErrorRatePer100Sessions: mean(errRates),
      totalConfirmedConversions,
    });

    if (comparable.length < opts.minCohort) return;

    const refBundle = comparable[0]!.snapshot.bundle;
    const window: OcpSignalObservationWindow = {
      from: refBundle.period.from,
      to: refBundle.period.to,
      windowDays: refBundle.period.windowDays,
      baselineFrom: refBundle.previousPeriod?.from ?? null,
      baselineTo: refBundle.previousPeriod?.to ?? null,
      cadence: "portfolio_trend",
    };
    const dq = cohortDataQuality(window.windowDays, comparable.length, opts.minCohort);
    const makeEv = (metricKey: string, label: string, partial: Partial<OcpEvidenceRecord>): OcpEvidenceRecord => ({
      id: `ev_${opts.scopeTargetId}_${metricKey}`.slice(0, 160),
      kind: "statistical_relationship",
      metricKey,
      label,
      value: null,
      baselineValue: null,
      delta: null,
      deltaPct: null,
      unit: "pct",
      numerator: null,
      denominator: null,
      sampleSize: comparable.length,
      baselineSampleSize: null,
      aggregationKind: "rate",
      authority: "browser_observed",
      windowStart: window.from,
      windowEnd: window.to,
      ...partial,
    });

    // 1. Shared technical error spikes
    const highErrorMembers = comparable.filter(
      (m) => m.errorRatePer100Sessions !== null && m.errorRatePer100Sessions >= 5,
    );
    if (highErrorMembers.length >= 2 && highErrorMembers.length / comparable.length >= 0.5) {
      const avgErr = mean(highErrorMembers.map((m) => m.errorRatePer100Sessions!)) ?? 0;
      const { signal, group } = await buildCohortSignalAndGroup({
        orgId: input.orgId,
        scopeKind: opts.scopeKind,
        scopeTargetId: opts.scopeTargetId,
        clusterId: opts.clusterId,
        cohortName: opts.name,
        signalCode: "portfolio_shared_error_spike",
        category: "cross_business_pattern",
        direction: "negative",
        severity: avgErr >= 15 ? "critical" : "high",
        commercialRelevance: 82,
        urgency: avgErr >= 15 ? 90 : 75,
        estimatedImpact: 82,
        humanEffortRequired: 45,
        title: `${opts.name}: Shared error spike across ${highErrorMembers.length}/${comparable.length} businesses`,
        summary: `${highErrorMembers.length} of ${comparable.length} comparable businesses experienced >=5 client errors per 100 sessions (affected mean: ${avgErr}/100 sessions).`,
        observationWindow: window,
        evidence: [
          makeEv("cohort_error_spike_share", "Share of businesses with elevated client errors", {
            value: round1((highErrorMembers.length / comparable.length) * 100),
            baselineValue: 50,
            numerator: highErrorMembers.length,
            denominator: comparable.length,
            notes: `Mean error rate among affected businesses: ${avgErr} per 100 sessions.`,
          }),
        ],
        dataQuality: dq,
        affected: highErrorMembers,
        comparableCount: comparable.length,
        nowIso,
        emitGroup: true,
      });
      signals.push(signal);
      if (group) groups.push(group);
    }

    // 2. Recurring form friction
    const highAbandonMembers = comparable.filter(
      (m) => m.formAbandonRatePct !== null && m.formAbandonRatePct >= 50,
    );
    if (highAbandonMembers.length >= 2 && highAbandonMembers.length / comparable.length >= 0.5) {
      const avgAbandon = mean(highAbandonMembers.map((m) => m.formAbandonRatePct!)) ?? 0;
      const { signal, group } = await buildCohortSignalAndGroup({
        orgId: input.orgId,
        scopeKind: opts.scopeKind,
        scopeTargetId: opts.scopeTargetId,
        clusterId: opts.clusterId,
        cohortName: opts.name,
        signalCode: "cluster_recurring_form_friction",
        category: "cross_business_pattern",
        direction: "negative",
        severity: avgAbandon >= 70 ? "high" : "medium",
        commercialRelevance: 78,
        urgency: 65,
        estimatedImpact: 72,
        humanEffortRequired: 40,
        title: `${opts.name}: Recurring form friction across ${highAbandonMembers.length}/${comparable.length} businesses`,
        summary: `${highAbandonMembers.length} of ${comparable.length} comparable businesses recorded form abandon rates >=50% (affected mean: ${avgAbandon}%).`,
        observationWindow: window,
        evidence: [
          makeEv("cohort_form_friction_share", "Share of businesses with high form abandonment", {
            value: round1((highAbandonMembers.length / comparable.length) * 100),
            baselineValue: 50,
            numerator: highAbandonMembers.length,
            denominator: comparable.length,
            notes: `Mean form abandon rate among affected businesses: ${avgAbandon}%.`,
          }),
        ],
        dataQuality: dq,
        affected: highAbandonMembers,
        comparableCount: comparable.length,
        nowIso,
        emitGroup: true,
      });
      signals.push(signal);
      if (group) groups.push(group);
    }

    // 3. Recurring funnel weakness
    const weakFunnelMembers = comparable.filter(
      (m) => m.primaryFunnelConvPct !== null && m.primaryFunnelConvPct <= 2,
    );
    if (weakFunnelMembers.length >= 2 && weakFunnelMembers.length / comparable.length >= 0.5) {
      const avgFunnel = mean(weakFunnelMembers.map((m) => m.primaryFunnelConvPct!)) ?? 0;
      const { signal, group } = await buildCohortSignalAndGroup({
        orgId: input.orgId,
        scopeKind: opts.scopeKind,
        scopeTargetId: opts.scopeTargetId,
        clusterId: opts.clusterId,
        cohortName: opts.name,
        signalCode: "cluster_recurring_funnel_weakness",
        category: "cross_business_pattern",
        direction: "negative",
        severity: "medium",
        commercialRelevance: 76,
        urgency: 58,
        estimatedImpact: 70,
        humanEffortRequired: 50,
        title: `${opts.name}: Weak primary funnel conversion across ${weakFunnelMembers.length}/${comparable.length} businesses`,
        summary: `${weakFunnelMembers.length} of ${comparable.length} comparable businesses have primary funnel conversion rates <=2% (affected mean: ${avgFunnel}%).`,
        observationWindow: window,
        evidence: [
          makeEv("cohort_funnel_weakness_share", "Share of businesses with weak primary funnel", {
            value: round1((weakFunnelMembers.length / comparable.length) * 100),
            baselineValue: 50,
            numerator: weakFunnelMembers.length,
            denominator: comparable.length,
            notes: `Mean primary funnel conversion rate among affected businesses: ${avgFunnel}%.`,
          }),
        ],
        dataQuality: dq,
        affected: weakFunnelMembers,
        comparableCount: comparable.length,
        nowIso,
        emitGroup: true,
      });
      signals.push(signal);
      if (group) groups.push(group);
    }

    // 4. Portfolio/cluster traffic trend (positive or negative)
    const trafficDeltas = comparable
      .map((m) => m.sessionsDeltaPct)
      .filter((v): v is number => v !== null);
    if (trafficDeltas.length >= opts.minCohort) {
      const avgTrafficDelta = mean(trafficDeltas)!;
      if (Math.abs(avgTrafficDelta) >= 20) {
        const isPos = avgTrafficDelta > 0;
        const { signal } = await buildCohortSignalAndGroup({
          orgId: input.orgId,
          scopeKind: opts.scopeKind,
          scopeTargetId: opts.scopeTargetId,
          clusterId: opts.clusterId,
          cohortName: opts.name,
          signalCode: isPos ? "cohort_traffic_surge" : "cohort_traffic_decline",
          category: "cross_business_pattern",
          direction: isPos ? "positive" : "negative",
          severity: isPos ? "info" : avgTrafficDelta <= -35 ? "high" : "medium",
          commercialRelevance: 68,
          urgency: isPos ? 30 : 62,
          estimatedImpact: 66,
          humanEffortRequired: 35,
          title: `${opts.name}: Average session trend ${isPos ? "+" : ""}${avgTrafficDelta}% across ${trafficDeltas.length} businesses`,
          summary: `Across ${trafficDeltas.length} comparable businesses, sessions shifted by an average of ${isPos ? "+" : ""}${avgTrafficDelta}% vs the prior period.`,
          observationWindow: window,
          evidence: [
            makeEv("cohort_sessions_delta_pct", "Mean sessions period-over-period delta", {
              value: avgTrafficDelta,
              baselineValue: 0,
              delta: avgTrafficDelta,
              deltaPct: avgTrafficDelta,
              sampleSize: trafficDeltas.length,
            }),
          ],
          dataQuality: dq,
          affected: comparable,
          comparableCount: trafficDeltas.length,
          nowIso,
          emitGroup: false,
        });
        signals.push(signal);
      }
    }

    // 5. Portfolio/cluster confirmed conversion trend (positive or negative)
    const convDeltas = comparable
      .map((m) => m.confirmedLeadsDeltaPct)
      .filter((v): v is number => v !== null);
    if (convDeltas.length >= opts.minCohort) {
      const avgConvDelta = mean(convDeltas)!;
      if (Math.abs(avgConvDelta) >= 20) {
        const isPos = avgConvDelta > 0;
        const { signal } = await buildCohortSignalAndGroup({
          orgId: input.orgId,
          scopeKind: opts.scopeKind,
          scopeTargetId: opts.scopeTargetId,
          clusterId: opts.clusterId,
          cohortName: opts.name,
          signalCode: isPos ? "cohort_conversion_growth" : "cohort_conversion_decline",
          category: "cross_business_pattern",
          direction: isPos ? "positive" : "negative",
          severity: isPos ? "info" : avgConvDelta <= -35 ? "high" : "medium",
          commercialRelevance: 82,
          urgency: isPos ? 30 : 70,
          estimatedImpact: 78,
          humanEffortRequired: 40,
          title: `${opts.name}: Average confirmed conversion trend ${isPos ? "+" : ""}${avgConvDelta}%`,
          summary: `Across ${convDeltas.length} comparable businesses, host-confirmed conversions shifted by an average of ${isPos ? "+" : ""}${avgConvDelta}% vs the prior period.`,
          observationWindow: window,
          evidence: [
            makeEv("cohort_conversions_delta_pct", "Mean confirmed conversions period-over-period delta", {
              value: avgConvDelta,
              baselineValue: 0,
              delta: avgConvDelta,
              deltaPct: avgConvDelta,
              sampleSize: convDeltas.length,
              authority: "host_confirmed",
            }),
          ],
          dataQuality: dq,
          affected: comparable,
          comparableCount: convDeltas.length,
          nowIso,
          emitGroup: false,
        });
        signals.push(signal);
      }
    }
  };

  for (const cluster of scopedClusters) {
    const members = scopedSnapshots.filter((s) => matchesBusinessCluster(s, cluster));
    const minCohort =
      input.minCohortSize !== undefined ? input.minCohortSize : cluster.minCohortSize;
    await evaluateCohort({
      scopeKind: "cluster",
      scopeTargetId: cluster.id,
      clusterId: cluster.id,
      name: cluster.name,
      members,
      minCohort,
    });
  }

  await evaluateCohort({
    scopeKind: "portfolio",
    scopeTargetId: input.orgId,
    clusterId: null,
    name: "Portfolio",
    members: scopedSnapshots,
    minCohort: input.minCohortSize ?? 3,
  });

  return { signals, groups, cohortSummaries };
}
