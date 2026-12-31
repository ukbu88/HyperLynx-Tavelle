import {
  OcpExperimentCreateInputSchema,
  OcpExperimentRecordSchema,
  OcpExperimentStatsSchema,
  type OcpExperimentCreateInput,
  type OcpExperimentRecord,
  type OcpExperimentStats,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpExperimentExposureStorageRecord,
  type OcpExperimentStorageRecord,
  type OcpHostDeps,
} from "../adapters.js";
import { sha256Hex } from "../crypto.js";
import { evaluateExperimentStatistics } from "./stats.js";

const MS_PER_DAY = 86_400_000;

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getAllVariants(experiment: Pick<OcpExperimentRecord, "controlVariant" | "treatmentVariants">): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const variant of [experiment.controlVariant, ...experiment.treatmentVariants]) {
    if (!seen.has(variant)) {
      seen.add(variant);
      ordered.push(variant);
    }
  }
  return ordered;
}

export function hydrateExperimentRecord(
  row: OcpExperimentStorageRecord,
): OcpExperimentRecord {
  const treatmentVariants = safeParseJson<string[]>(row.treatmentVariantsJson, []);
  const allocation = safeParseJson<Record<string, number>>(row.allocationJson, {});
  const guardrailMetrics = safeParseJson<string[]>(row.guardrailMetricsJson, []);
  const baselineMetrics = safeParseJson<Record<string, number | null>>(
    row.baselineMetricsJson,
    {},
  );
  const rawStats = safeParseJson<unknown>(row.latestStatsJson, null);
  const latestStats = rawStats ? OcpExperimentStatsSchema.parse(rawStats) : null;

  return OcpExperimentRecordSchema.parse({
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    environmentId: row.environmentId,
    decisionId: row.decisionId,
    name: row.name,
    hypothesis: row.hypothesis,
    status: row.status,
    controlVariant: row.controlVariant,
    treatmentVariants,
    allocation,
    primaryMetric: row.primaryMetric,
    guardrailMetrics,
    minSamplePerVariant: row.minSamplePerVariant,
    minDurationDays: row.minDurationDays,
    evaluationWindowDays: row.evaluationWindowDays,
    alpha: row.alpha,
    baselineMetrics,
    latestStats,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export async function createExperiment(
  deps: OcpHostDeps,
  orgId: string,
  input: OcpExperimentCreateInput,
  opts?: { now?: Date },
): Promise<OcpExperimentRecord> {
  const parsed = OcpExperimentCreateInputSchema.parse(input);
  const variants = getAllVariants(parsed);
  if (variants.length < 2) {
    throw new Error("Experiment must define at least one control and one treatment variant.");
  }

  let totalWeight = 0;
  for (const variant of variants) {
    totalWeight += Math.max(0, parsed.allocation[variant] ?? 0);
  }
  if (totalWeight <= 0) {
    throw new Error("Experiment allocation weights must sum to a positive value.");
  }

  const now = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
  const id = (deps.ids ?? defaultOcpIdGenerator).newId();

  const row: OcpExperimentStorageRecord = {
    id,
    orgId,
    businessId: parsed.businessId,
    environmentId: parsed.environmentId,
    decisionId: parsed.decisionId,
    name: parsed.name,
    hypothesis: parsed.hypothesis,
    status: "draft",
    controlVariant: parsed.controlVariant,
    treatmentVariantsJson: JSON.stringify(parsed.treatmentVariants),
    allocationJson: JSON.stringify(parsed.allocation),
    primaryMetric: parsed.primaryMetric,
    guardrailMetricsJson: JSON.stringify(parsed.guardrailMetrics),
    minSamplePerVariant: parsed.minSamplePerVariant,
    minDurationDays: parsed.minDurationDays,
    evaluationWindowDays: parsed.evaluationWindowDays,
    alpha: parsed.alpha,
    baselineMetricsJson: JSON.stringify(parsed.baselineMetrics),
    latestStatsJson: null,
    startedAt: null,
    endedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await deps.storage.upsertExperiment(row);
  return hydrateExperimentRecord(row);
}

export async function startExperiment(
  deps: OcpHostDeps,
  orgId: string,
  experimentId: string,
  now?: Date,
): Promise<OcpExperimentRecord> {
  const row = await deps.storage.getExperimentById(orgId, experimentId);
  if (!row) {
    throw new Error(`Experiment not found: ${experimentId}`);
  }
  if (row.status === "invalid_srm" || row.status === "cancelled") {
    throw new Error(`Cannot start experiment in status "${row.status}": ${experimentId}`);
  }
  if (row.status === "completed") {
    throw new Error(`Cannot restart completed experiment: ${experimentId}`);
  }

  const ts = now ?? (deps.clock ?? defaultOcpClock).now();
  const updated: OcpExperimentStorageRecord = {
    ...row,
    status: "running",
    startedAt: row.startedAt ?? ts,
    updatedAt: ts,
  };
  await deps.storage.upsertExperiment(updated);
  return hydrateExperimentRecord(updated);
}

/**
 * Deterministic SHA-256 weighted bucketing ensuring the same
 * `(experiment.id, sessionKey)` always receives the same variant assignment.
 */
export async function assignExperimentVariant(
  experiment: OcpExperimentRecord,
  sessionKey: string,
): Promise<string> {
  const variants = getAllVariants(experiment);
  const digestHex = await sha256Hex(`${experiment.id}:${sessionKey}`);
  const bucketInt = Number.parseInt(digestHex.slice(0, 8), 16);
  const unit = bucketInt / 0x1_0000_0000;

  const weights = variants.map((v) => Math.max(0, experiment.allocation[v] ?? 0));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  if (totalWeight <= 0) {
    const idx = Math.min(variants.length - 1, Math.floor(unit * variants.length));
    return variants[idx]!;
  }

  const target = unit * totalWeight;
  let cumulative = 0;
  for (let i = 0; i < variants.length; i++) {
    cumulative += weights[i]!;
    if (target < cumulative) {
      return variants[i]!;
    }
  }
  return variants[variants.length - 1]!;
}

export async function recordExperimentExposure(
  deps: OcpHostDeps,
  orgId: string,
  experimentId: string,
  sessionKey: string,
  opts?: { variant?: string; converted?: boolean; now?: Date },
): Promise<OcpExperimentExposureStorageRecord> {
  const row = await deps.storage.getExperimentById(orgId, experimentId);
  if (!row) {
    throw new Error(`Experiment not found: ${experimentId}`);
  }
  const experiment = hydrateExperimentRecord(row);
  const allowedVariants = new Set(getAllVariants(experiment));

  let variant: string;
  if (opts?.variant) {
    if (!allowedVariants.has(opts.variant)) {
      throw new Error(
        `Invalid variant "${opts.variant}" for experiment ${experimentId}`,
      );
    }
    variant = opts.variant;
  } else {
    variant = await assignExperimentVariant(experiment, sessionKey);
  }

  const ts = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
  const converted = Boolean(opts?.converted);
  const record: OcpExperimentExposureStorageRecord = {
    id: (deps.ids ?? defaultOcpIdGenerator).newId(),
    orgId,
    experimentId,
    sessionKey,
    variant,
    converted,
    exposedAt: ts,
    convertedAt: converted ? ts : null,
  };
  await deps.storage.upsertExperimentExposure(record);
  return record;
}

export interface AnalyzeExperimentOptions {
  guardrailsBreached?: readonly string[];
  treatmentVariant?: string;
  tau?: number;
  now?: Date;
}

export async function analyzeExperiment(
  deps: OcpHostDeps,
  orgId: string,
  experimentId: string,
  opts?: AnalyzeExperimentOptions,
): Promise<{ experiment: OcpExperimentRecord; stats: OcpExperimentStats }> {
  const row = await deps.storage.getExperimentById(orgId, experimentId);
  if (!row) {
    throw new Error(`Experiment not found: ${experimentId}`);
  }
  const hydrated = hydrateExperimentRecord(row);
  const variants = getAllVariants(hydrated);
  const treatmentVariant = opts?.treatmentVariant ?? hydrated.treatmentVariants[0]!;
  if (!variants.includes(treatmentVariant)) {
    throw new Error(
      `Invalid treatment variant "${treatmentVariant}" for experiment ${experimentId}`,
    );
  }

  const exposures = await deps.storage.listExperimentExposures(orgId, experimentId);
  const exposureCounts: Record<string, number> = {};
  const conversionCounts: Record<string, number> = {};
  for (const variant of variants) {
    exposureCounts[variant] = 0;
    conversionCounts[variant] = 0;
  }
  for (const exp of exposures) {
    exposureCounts[exp.variant] = (exposureCounts[exp.variant] ?? 0) + 1;
    if (exp.converted) {
      conversionCounts[exp.variant] = (conversionCounts[exp.variant] ?? 0) + 1;
    }
  }

  const expectedWeights: Record<string, number> = {};
  for (const variant of variants) {
    expectedWeights[variant] = Math.max(0, hydrated.allocation[variant] ?? 0);
  }

  const now = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
  const elapsedDays = row.startedAt
    ? Math.max(0, (now.getTime() - row.startedAt.getTime()) / MS_PER_DAY)
    : 0;

  const rawStats = evaluateExperimentStatistics({
    controlExposures: exposureCounts[hydrated.controlVariant] ?? 0,
    controlConversions: conversionCounts[hydrated.controlVariant] ?? 0,
    treatmentExposures: exposureCounts[treatmentVariant] ?? 0,
    treatmentConversions: conversionCounts[treatmentVariant] ?? 0,
    observedCounts: exposureCounts,
    expectedWeights,
    elapsedDays,
    minSamplePerVariant: hydrated.minSamplePerVariant,
    minDurationDays: hydrated.minDurationDays,
    alpha: hydrated.alpha,
    guardrailsBreached: opts?.guardrailsBreached,
    tau: opts?.tau,
  });

  // Enforce running-minimum monotonic always-valid p-value across sequential peeks.
  const prevPValue = hydrated.latestStats?.alwaysValidPValue;
  const currPValue = rawStats.alwaysValidPValue;
  const stats: OcpExperimentStats =
    typeof prevPValue === "number" &&
    Number.isFinite(prevPValue) &&
    typeof currPValue === "number" &&
    Number.isFinite(currPValue)
      ? {
          ...rawStats,
          alwaysValidPValue: Math.min(prevPValue, currPValue),
        }
      : rawStats;

  const nextStatus =
    !stats.srmPassed && row.status !== "cancelled" ? "invalid_srm" : row.status;

  const updated: OcpExperimentStorageRecord = {
    ...row,
    status: nextStatus,
    latestStatsJson: JSON.stringify(stats),
    updatedAt: now,
  };
  await deps.storage.upsertExperiment(updated);

  return {
    experiment: hydrateExperimentRecord(updated),
    stats,
  };
}

export async function completeExperiment(
  deps: OcpHostDeps,
  orgId: string,
  experimentId: string,
  opts?: AnalyzeExperimentOptions,
): Promise<{ experiment: OcpExperimentRecord; stats: OcpExperimentStats }> {
  const now = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
  const { experiment, stats } = await analyzeExperiment(deps, orgId, experimentId, {
    ...opts,
    now,
  });
  const row = await deps.storage.getExperimentById(orgId, experimentId);
  if (!row) {
    throw new Error(`Experiment not found: ${experimentId}`);
  }
  const finalStatus = stats.srmPassed ? "completed" : "invalid_srm";
  const updated: OcpExperimentStorageRecord = {
    ...row,
    status: finalStatus,
    endedAt: row.endedAt ?? now,
    updatedAt: now,
  };
  await deps.storage.upsertExperiment(updated);
  return {
    experiment: hydrateExperimentRecord(updated),
    stats,
  };
}
