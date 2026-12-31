import { eq } from "drizzle-orm";
import { ocpEnvironments, type TavelleDb } from "@tavelle/db";
import type {
  OcpBusinessClusterInput,
  OcpInvestigationStatus,
  OcpMonitoringCadence,
  OcpMonitoringConfigInput,
  OcpSignalActionInput,
  OcpSignalCategory,
  OcpSignalLifecycleStatus,
  OcpSignalScopeKind,
  OcpSignalSeverity,
} from "@hyperlynx/ocp-contracts";
import type {
  CommandCentreSnapshot,
  MonitoringBusinessProfile,
  RunMonitoringSweepResult,
} from "@hyperlynx/ocp-host";
import type { Env } from "../../env.js";
import {
  listAllowedBusinessesForUser,
  listBusinessesForOrg,
} from "../../modules/businesses/service.js";
import { createTavelleOcpHost } from "../adapter/d1-storage.js";

export interface ScopedOrgBusinesses {
  businessLabels: Array<{ id: string; name: string }>;
  businessProfiles: Record<string, MonitoringBusinessProfile>;
  allowedBusinessIds: string[] | null;
  allowedBusinessIdList: string[];
  isRestricted: boolean;
}

export async function resolveScopedOrgBusinesses(
  db: TavelleDb,
  orgId: string,
  membershipId: string | undefined,
  role: string,
): Promise<ScopedOrgBusinesses> {
  const [allBusinesses, allowedBusinesses] = await Promise.all([
    listBusinessesForOrg(db, orgId),
    listAllowedBusinessesForUser(db, orgId, membershipId, role),
  ]);
  const isRestricted = allowedBusinesses.length < allBusinesses.length;
  const businessLabels = allowedBusinesses.map((b) => ({ id: b.id, name: b.name }));
  const businessProfiles: Record<string, MonitoringBusinessProfile> = {};
  for (const b of allowedBusinesses) {
    businessProfiles[b.id] = {
      name: b.name,
      ...(b.kind ? { businessModel: b.kind } : {}),
    };
  }
  const allowedBusinessIdList = allowedBusinesses.map((b) => b.id);
  return {
    businessLabels,
    businessProfiles,
    allowedBusinessIds: isRestricted ? allowedBusinessIdList : null,
    allowedBusinessIdList,
    isRestricted,
  };
}

function isSignalAllowed(
  businessId: string | null,
  allowedSet: Set<string> | null,
): boolean {
  if (!allowedSet) return true;
  return Boolean(businessId && allowedSet.has(businessId));
}

function areAllBusinessesAllowed(
  businessIds: readonly string[],
  allowedSet: Set<string> | null,
): boolean {
  if (!allowedSet) return true;
  return businessIds.length > 0 && businessIds.every((id) => allowedSet.has(id));
}

export async function getCommandCentre(
  db: TavelleDb,
  env: Env,
  opts: {
    orgId: string;
    allowedBusinessIds: readonly string[] | null;
    canReadFinance: boolean;
    businessLabels: Array<{ id: string; name: string }>;
  },
): Promise<CommandCentreSnapshot> {
  return createTavelleOcpHost(db, env).monitoring.commandCentre(opts);
}

export async function listScopedSignals(
  db: TavelleDb,
  orgId: string,
  opts: {
    allowedBusinessIds: readonly string[] | null;
    status?: OcpSignalLifecycleStatus;
    category?: OcpSignalCategory;
    severity?: OcpSignalSeverity;
    businessId?: string;
    limit?: number;
  },
) {
  const allowedSet = opts.allowedBusinessIds ? new Set(opts.allowedBusinessIds) : null;
  if (opts.businessId && allowedSet && !allowedSet.has(opts.businessId)) {
    return { forbidden: true as const, signals: [] };
  }
  const rows = await createTavelleOcpHost(db).signals.list(orgId, {
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.category ? { category: opts.category } : {}),
    ...(opts.severity ? { severity: opts.severity } : {}),
    ...(opts.businessId ? { businessId: opts.businessId } : {}),
    limit: opts.limit ?? 200,
  });
  const signals = rows.filter((s) => isSignalAllowed(s.businessId, allowedSet));
  return { forbidden: false as const, signals };
}

export async function getScopedSignal(
  db: TavelleDb,
  orgId: string,
  signalId: string,
  allowedBusinessIds: readonly string[] | null,
) {
  const signal = await createTavelleOcpHost(db).signals.get(orgId, signalId);
  if (!signal) return null;
  const allowedSet = allowedBusinessIds ? new Set(allowedBusinessIds) : null;
  if (!isSignalAllowed(signal.businessId, allowedSet)) return null;
  return signal;
}

export async function performSignalAction(
  db: TavelleDb,
  orgId: string,
  signalId: string,
  input: OcpSignalActionInput,
  allowedBusinessIds: readonly string[] | null,
) {
  const existing = await getScopedSignal(db, orgId, signalId, allowedBusinessIds);
  if (!existing) return null;
  return createTavelleOcpHost(db).signals.action(orgId, signalId, input);
}

export async function listScopedSignalGroups(
  db: TavelleDb,
  orgId: string,
  opts: {
    allowedBusinessIds: readonly string[] | null;
    status?: OcpSignalLifecycleStatus;
    limit?: number;
  },
) {
  const allowedSet = opts.allowedBusinessIds ? new Set(opts.allowedBusinessIds) : null;
  const rows = await createTavelleOcpHost(db).signals.groups(orgId, {
    ...(opts.status ? { status: opts.status } : {}),
    limit: opts.limit ?? 100,
  });
  return rows.filter((g) => areAllBusinessesAllowed(g.affectedBusinessIds, allowedSet));
}

export async function listScopedInvestigations(
  db: TavelleDb,
  orgId: string,
  opts: {
    allowedBusinessIds: readonly string[] | null;
    status?: OcpInvestigationStatus;
    limit?: number;
  },
) {
  const allowedSet = opts.allowedBusinessIds ? new Set(opts.allowedBusinessIds) : null;
  const rows = await createTavelleOcpHost(db).investigations.list(orgId, {
    ...(opts.status ? { status: opts.status } : {}),
    limit: opts.limit ?? 100,
  });
  return rows.filter((inv) => areAllBusinessesAllowed(inv.affectedBusinessIds, allowedSet));
}

export async function getScopedInvestigation(
  db: TavelleDb,
  orgId: string,
  id: string,
  allowedBusinessIds: readonly string[] | null,
) {
  const inv = await createTavelleOcpHost(db).investigations.get(orgId, id);
  if (!inv) return null;
  const allowedSet = allowedBusinessIds ? new Set(allowedBusinessIds) : null;
  if (!areAllBusinessesAllowed(inv.affectedBusinessIds, allowedSet)) return null;
  return inv;
}

export async function patchInvestigationStatus(
  db: TavelleDb,
  orgId: string,
  id: string,
  status: OcpInvestigationStatus,
  allowedBusinessIds: readonly string[] | null,
) {
  const existing = await getScopedInvestigation(db, orgId, id, allowedBusinessIds);
  if (!existing) return null;
  return createTavelleOcpHost(db).investigations.updateStatus(orgId, id, status);
}

export async function listScopedClusters(
  db: TavelleDb,
  orgId: string,
  allowedBusinessIds: readonly string[] | null,
) {
  const allowedSet = allowedBusinessIds ? new Set(allowedBusinessIds) : null;
  const rows = await createTavelleOcpHost(db).monitoring.listClusters(orgId);
  return rows.filter((c) => {
    if (!allowedSet) return true;
    const ids = c.criteria.businessIds;
    if (!ids || ids.length === 0) return true;
    return ids.every((id) => allowedSet.has(id));
  });
}

export async function upsertOrgCluster(
  db: TavelleDb,
  orgId: string,
  input: OcpBusinessClusterInput,
  id?: string,
) {
  return createTavelleOcpHost(db).monitoring.upsertCluster(orgId, input, id ? { id } : undefined);
}

export async function deleteOrgCluster(db: TavelleDb, orgId: string, clusterId: string) {
  return createTavelleOcpHost(db).monitoring.deleteCluster(orgId, clusterId);
}

export async function getOrgMonitoringConfig(
  db: TavelleDb,
  orgId: string,
  scopeKind: OcpSignalScopeKind = "portfolio",
  scopeTargetId?: string,
) {
  return createTavelleOcpHost(db).monitoring.getConfig(orgId, scopeKind, scopeTargetId);
}

export async function upsertOrgMonitoringConfig(
  db: TavelleDb,
  orgId: string,
  input: OcpMonitoringConfigInput,
  updatedBy?: string | null,
) {
  return createTavelleOcpHost(db).monitoring.upsertConfig(orgId, input, { updatedBy });
}

export async function listScopedMonitoringJobs(
  db: TavelleDb,
  orgId: string,
  opts: { allowedBusinessIds: readonly string[] | null; limit?: number },
) {
  const allowedSet = opts.allowedBusinessIds ? new Set(opts.allowedBusinessIds) : null;
  const rows = await createTavelleOcpHost(db).monitoring.listJobs(orgId, {
    limit: opts.limit ?? 50,
  });
  return rows.filter((j) => {
    if (!allowedSet) return true;
    return j.scopeKind === "business" && allowedSet.has(j.scopeTargetId);
  });
}

export async function getScopedMonitoringUsage(
  db: TavelleDb,
  orgId: string,
  opts: { allowedBusinessIds: readonly string[] | null; days: number },
) {
  const host = createTavelleOcpHost(db);
  const sinceDate = new Date(Date.now() - Math.max(1, opts.days - 1) * 86_400_000);
  const sinceDay = sinceDate.toISOString().slice(0, 10);
  const allowedSet = opts.allowedBusinessIds ? new Set(opts.allowedBusinessIds) : null;

  const [rawRows, config] = await Promise.all([
    host.monitoring.listUsage(orgId, { sinceDay }),
    host.monitoring.getConfig(orgId, "portfolio", orgId),
  ]);

  const rows = rawRows.filter((r) => {
    if (!allowedSet) return true;
    return r.businessId ? allowedSet.has(r.businessId) : false;
  });

  const totals = {
    modelCalls: 0,
    cacheHits: 0,
    deterministicSkips: 0,
    fallbackCalls: 0,
    budgetBlockedCalls: 0,
    tokensUsed: 0,
    estimatedCostMicroUsd: 0,
  };
  for (const r of rows) {
    totals.modelCalls += r.modelCalls;
    totals.cacheHits += r.cacheHits;
    totals.deterministicSkips += r.deterministicSkips;
    totals.fallbackCalls += r.fallbackCalls;
    totals.budgetBlockedCalls += r.budgetBlockedCalls;
    totals.tokensUsed += r.tokensUsed;
    totals.estimatedCostMicroUsd += r.estimatedCostMicroUsd;
  }

  return {
    orgId,
    sinceDay,
    days: opts.days,
    budget: config.budget,
    totals,
    usage: rows.map((r) => ({
      orgId: r.orgId,
      day: r.day,
      businessId: r.businessId || null,
      modelCalls: r.modelCalls,
      cacheHits: r.cacheHits,
      deterministicSkips: r.deterministicSkips,
      fallbackCalls: r.fallbackCalls,
      budgetBlockedCalls: r.budgetBlockedCalls,
      tokensUsed: r.tokensUsed,
      estimatedCostMicroUsd: r.estimatedCostMicroUsd,
      dailyModelCallLimit: config.budget.dailyModelCallLimit,
      dailyTokenLimit: config.budget.dailyTokenLimit,
      dailyCostMicroUsdLimit: config.budget.dailyCostMicroUsdLimit,
    })),
  };
}

export async function getScopedDigest(
  db: TavelleDb,
  orgId: string,
  opts: {
    kind: "daily" | "weekly";
    allowedBusinessIds: readonly string[] | null;
    totalBusinesses: number;
  },
) {
  return createTavelleOcpHost(db).monitoring.digest(orgId, opts);
}

export async function runManualMonitoringSweep(
  db: TavelleDb,
  env: Env,
  opts: {
    orgId: string;
    scopeKind?: OcpSignalScopeKind;
    scopeTargetId?: string;
    clusterId?: string;
    businessIds?: string[];
    businessProfiles: Record<string, MonitoringBusinessProfile>;
    allowedBusinessIds: readonly string[] | null;
    allowedBusinessIdList: string[];
    cadence?: OcpMonitoringCadence;
    windowDays?: 7 | 30 | 90;
    force?: boolean;
    canReadFinance: boolean;
  },
): Promise<RunMonitoringSweepResult> {
  const host = createTavelleOcpHost(db, env);
  const config = await host.monitoring.getConfig(opts.orgId, "portfolio", opts.orgId);
  const targetBusinesses =
    opts.businessIds && opts.businessIds.length > 0
      ? opts.businessIds
      : opts.allowedBusinessIdList;
  const scopeKind: OcpSignalScopeKind =
    opts.scopeKind ?? (opts.clusterId ? "cluster" : "portfolio");
  const cadence: OcpMonitoringCadence = opts.cadence ?? "statistical_performance";

  return host.monitoring.runSweep({
    orgId: opts.orgId,
    scopeKind,
    ...(opts.scopeTargetId ? { scopeTargetId: opts.scopeTargetId } : {}),
    ...(opts.clusterId ? { clusterId: opts.clusterId } : {}),
    businessIds: targetBusinesses,
    businessProfiles: opts.businessProfiles,
    allowedBusinessIds: opts.allowedBusinessIds,
    cadence,
    ...(opts.windowDays ? { windowDays: opts.windowDays } : {}),
    force: opts.force ?? false,
    canReadFinance: opts.canReadFinance,
    budget: config.budget,
    notificationPolicy: config.notificationPolicy,
  });
}

/**
 * Scheduled Cloudflare Cron runner for HyperLynx OCP Phase 05 monitoring.
 * Runs budgeted, deduplicated sweeps for active organisations with active OCP
 * environments. Never throws so sibling scheduled tasks continue cleanly.
 */
export async function processOcpMonitoringCron(env: Env, db: TavelleDb): Promise<void> {
  try {
    const activeEnvRows = await db
      .select({ orgId: ocpEnvironments.orgId })
      .from(ocpEnvironments)
      .where(eq(ocpEnvironments.status, "active"))
      .all();

    const orgIds = [...new Set(activeEnvRows.map((r) => r.orgId))];
    if (orgIds.length === 0) return;

    const host = createTavelleOcpHost(db, env);

    for (const orgId of orgIds) {
      try {
        const orgBusinesses = await listBusinessesForOrg(db, orgId);
        if (orgBusinesses.length === 0) continue;

        const config = await host.monitoring.getConfig(orgId, "portfolio", orgId);
        if (!config.enabled) continue;

        const businessProfiles: Record<string, MonitoringBusinessProfile> = {};
        for (const b of orgBusinesses) {
          businessProfiles[b.id] = {
            name: b.name,
            ...(b.kind ? { businessModel: b.kind } : {}),
          };
        }
        const businessIds = orgBusinesses.map((b) => b.id);

        for (const cadenceCfg of config.cadences) {
          if (!cadenceCfg.enabled) continue;
          await host.monitoring.runSweep({
            orgId,
            scopeKind: "portfolio",
            businessIds,
            businessProfiles,
            allowedBusinessIds: null,
            cadence: cadenceCfg.cadence,
            windowDays: cadenceCfg.windowDays,
            canReadFinance: false,
            budget: config.budget,
            notificationPolicy: config.notificationPolicy,
            thresholds: {
              minSampleSize: cadenceCfg.minSampleSize,
              effectSizePct: cadenceCfg.effectSizePct,
              maxFreshnessMinutes: cadenceCfg.maxFreshnessMinutes,
            },
          });
        }
      } catch (orgErr) {
        console.error("ocp_monitoring_cron_org_error", orgId, orgErr);
      }
    }
  } catch (err) {
    console.error("ocp_monitoring_cron_error", err);
  }
}
