import type {
  OcpAggregationKind,
  OcpAttentionDigest,
  OcpBusinessCluster,
  OcpBusinessClusterCriteria,
  OcpBusinessClusterInput,
  OcpDataQuality,
  OcpEvidenceKind,
  OcpEvidenceRecord,
  OcpInferenceBudgetConfig,
  OcpInferenceUsageSummary,
  OcpInvestigationBlueprintContent,
  OcpInvestigationRecord,
  OcpInvestigationStatus,
  OcpMonitoringCadence,
  OcpMonitoringCadenceConfig,
  OcpMonitoringConfig,
  OcpMonitoringConfigInput,
  OcpMonitoringJob,
  OcpMonitoringJobStatus,
  OcpNotificationPolicy,
  OcpSignalActionInput,
  OcpSignalActionKind,
  OcpSignalCategory,
  OcpSignalDirection,
  OcpSignalGroup,
  OcpSignalLifecycleStatus,
  OcpSignalObservationWindow,
  OcpSignalRecord,
  OcpSignalScopeKind,
  OcpSignalSeverity,
  OcpSystem1Assessment,
  OcpSystem1Classification,
} from "@hyperlynx/ocp-contracts";
import { api } from "./core";

export type {
  OcpAggregationKind,
  OcpAttentionDigest,
  OcpBusinessCluster,
  OcpBusinessClusterCriteria,
  OcpBusinessClusterInput,
  OcpDataQuality,
  OcpEvidenceKind,
  OcpEvidenceRecord,
  OcpInferenceBudgetConfig,
  OcpInferenceUsageSummary,
  OcpInvestigationBlueprintContent,
  OcpInvestigationRecord,
  OcpInvestigationStatus,
  OcpMonitoringCadence,
  OcpMonitoringCadenceConfig,
  OcpMonitoringConfig,
  OcpMonitoringConfigInput,
  OcpMonitoringJob,
  OcpMonitoringJobStatus,
  OcpNotificationPolicy,
  OcpSignalActionInput,
  OcpSignalActionKind,
  OcpSignalCategory,
  OcpSignalDirection,
  OcpSignalGroup,
  OcpSignalLifecycleStatus,
  OcpSignalObservationWindow,
  OcpSignalRecord,
  OcpSignalScopeKind,
  OcpSignalSeverity,
  OcpSystem1Assessment,
  OcpSystem1Classification,
};

export type CommandCentreBusinessStatus = "normal" | "attention" | "investigation" | "urgent";

export type CommandCentreBusinessRow = {
  id: string;
  name: string;
  status: CommandCentreBusinessStatus;
  openSignalsCount: number;
  highestSeverity: OcpSignalSeverity | null;
  topSignalTitle: string | null;
};

export type CommandCentreSummary = {
  totalBusinesses: number;
  operatingNormallyCount: number;
  requiringInvestigationCount: number;
  urgentCount: number;
  openSignalsCount: number;
  groupedIssueCount: number;
  queuedInvestigationsCount: number;
};

export type CommandCentreSnapshot = {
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
};

export type MonitoringUsageTotals = {
  modelCalls: number;
  cacheHits: number;
  deterministicSkips: number;
  fallbackCalls: number;
  budgetBlockedCalls: number;
  tokensUsed: number;
  estimatedCostMicroUsd: number;
};

export type MonitoringUsageResponse = {
  orgId: string;
  sinceDay: string;
  days: number;
  budget: OcpInferenceBudgetConfig;
  totals: MonitoringUsageTotals;
  usage: OcpInferenceUsageSummary[];
};

export type RunMonitoringSweepInput = {
  scopeKind?: OcpSignalScopeKind;
  scopeTargetId?: string;
  clusterId?: string;
  businessIds?: string[];
  cadence?: OcpMonitoringCadence;
  windowDays?: 7 | 30 | 90;
  force?: boolean;
};

export type RunMonitoringSweepResult = {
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
};

export function getCommandCentre() {
  return api<CommandCentreSnapshot>("/api/ocp/v1/command-centre");
}

export function getSignalGroups(params?: { status?: OcpSignalLifecycleStatus; limit?: number }) {
  const sp = new URLSearchParams();
  if (params?.status) sp.set("status", params.status);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ groups: OcpSignalGroup[] }>(`/api/ocp/v1/signals/groups${qs ? `?${qs}` : ""}`);
}

export function getSignals(params?: {
  status?: OcpSignalLifecycleStatus;
  category?: OcpSignalCategory;
  severity?: OcpSignalSeverity;
  businessId?: string;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.status) sp.set("status", params.status);
  if (params?.category) sp.set("category", params.category);
  if (params?.severity) sp.set("severity", params.severity);
  if (params?.businessId) sp.set("businessId", params.businessId);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ signals: OcpSignalRecord[] }>(`/api/ocp/v1/signals${qs ? `?${qs}` : ""}`);
}

export function getSignal(id: string) {
  return api<{ signal: OcpSignalRecord }>(`/api/ocp/v1/signals/${encodeURIComponent(id)}`);
}

export function performSignalAction(id: string, body: OcpSignalActionInput) {
  return api<{ ok: true; signal: OcpSignalRecord }>(
    `/api/ocp/v1/signals/${encodeURIComponent(id)}/action`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export function getInvestigations(params?: { status?: OcpInvestigationStatus; limit?: number }) {
  const sp = new URLSearchParams();
  if (params?.status) sp.set("status", params.status);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ investigations: OcpInvestigationRecord[] }>(
    `/api/ocp/v1/investigations${qs ? `?${qs}` : ""}`,
  );
}

export function getInvestigation(id: string) {
  return api<{ investigation: OcpInvestigationRecord }>(
    `/api/ocp/v1/investigations/${encodeURIComponent(id)}`,
  );
}

export function updateInvestigationStatus(id: string, status: OcpInvestigationStatus) {
  return api<{ ok: true; investigation: OcpInvestigationRecord }>(
    `/api/ocp/v1/investigations/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ status }),
    },
  );
}

export function getMonitoringClusters() {
  return api<{ clusters: OcpBusinessCluster[] }>("/api/ocp/v1/monitoring/clusters");
}

export function saveMonitoringCluster(body: OcpBusinessClusterInput & { id?: string }) {
  return api<{ ok: true; cluster: OcpBusinessCluster }>("/api/ocp/v1/monitoring/clusters", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function deleteMonitoringCluster(id: string) {
  return api<{ ok: true }>(`/api/ocp/v1/monitoring/clusters/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function getMonitoringConfig(params?: {
  scopeKind?: OcpSignalScopeKind;
  scopeTargetId?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.scopeKind) sp.set("scopeKind", params.scopeKind);
  if (params?.scopeTargetId) sp.set("scopeTargetId", params.scopeTargetId);
  const qs = sp.toString();
  return api<{ config: OcpMonitoringConfig }>(
    `/api/ocp/v1/monitoring/config${qs ? `?${qs}` : ""}`,
  );
}

export function saveMonitoringConfig(body: OcpMonitoringConfigInput) {
  return api<{ ok: true; config: OcpMonitoringConfig }>("/api/ocp/v1/monitoring/config", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function getMonitoringJobs(limit = 50) {
  return api<{ jobs: OcpMonitoringJob[] }>(
    `/api/ocp/v1/monitoring/jobs?limit=${encodeURIComponent(String(limit))}`,
  );
}

export function getMonitoringUsage(days = 7) {
  return api<MonitoringUsageResponse>(
    `/api/ocp/v1/monitoring/usage?days=${encodeURIComponent(String(days))}`,
  );
}

export function getMonitoringDigest(kind: "daily" | "weekly") {
  return api<{ digest: OcpAttentionDigest }>(`/api/ocp/v1/monitoring/digest?kind=${kind}`);
}

export function runMonitoringSweep(body: RunMonitoringSweepInput = {}) {
  return api<RunMonitoringSweepResult>("/api/ocp/v1/monitoring/run", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
