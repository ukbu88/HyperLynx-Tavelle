import type {
  OcpBusinessKnowledgeRecord,
  OcpCausalStrength,
  OcpDecisionActionInput,
  OcpDecisionAuditEntry,
  OcpDecisionCreateInput,
  OcpDecisionRecord,
  OcpDecisionStatus,
  OcpEvaluationMethodology,
  OcpEvaluationVerdict,
  OcpExecutionMode,
  OcpExecutionReceipt,
  OcpExperimentCreateInput,
  OcpExperimentRecord,
  OcpExperimentStats,
  OcpExperimentStatus,
  OcpGovernedActionType,
  OcpKnowledgeEpistemicStatus,
  OcpKnowledgeScope,
  OcpOutcomeEvaluation,
  OcpPreflightCheck,
  OcpProviderMode,
  OcpProviderPolicy,
  OcpResearchRecord,
  OcpResearchSourceItem,
  OcpResearchTaint,
  OcpResearchTopic,
  OcpRollbackPolicy,
  OcpSystem2OutcomeKind,
  OcpSystem2Recommendation,
  OcpSystem2Result,
} from "@hyperlynx/ocp-contracts";
import { api } from "./core";

export type {
  OcpBusinessKnowledgeRecord,
  OcpCausalStrength,
  OcpDecisionActionInput,
  OcpDecisionAuditEntry,
  OcpDecisionCreateInput,
  OcpDecisionRecord,
  OcpDecisionStatus,
  OcpEvaluationMethodology,
  OcpEvaluationVerdict,
  OcpExecutionMode,
  OcpExecutionReceipt,
  OcpExperimentCreateInput,
  OcpExperimentRecord,
  OcpExperimentStats,
  OcpExperimentStatus,
  OcpGovernedActionType,
  OcpKnowledgeEpistemicStatus,
  OcpKnowledgeScope,
  OcpOutcomeEvaluation,
  OcpPreflightCheck,
  OcpProviderMode,
  OcpProviderPolicy,
  OcpResearchRecord,
  OcpResearchSourceItem,
  OcpResearchTaint,
  OcpResearchTopic,
  OcpRollbackPolicy,
  OcpSystem2OutcomeKind,
  OcpSystem2Recommendation,
  OcpSystem2Result,
};

/* ——— Phase 06: External Research & System 2 ——— */

export type RunResearchInput = {
  query: string;
  topic?: OcpResearchTopic;
  searchDepth?: "basic" | "advanced";
  maxResults?: number;
  days?: number;
};

export type RunResearchResponse = {
  ok: boolean;
  skipped: boolean;
  reason?: string;
  error?: string;
  record: OcpResearchRecord | null;
};

export type RunSystem2Response = {
  ok: true;
  result: OcpSystem2Result;
  source: "cache" | "model" | "fallback" | "budget_blocked";
  run: Record<string, unknown>;
  error?: string;
};

export function runInvestigationResearch(investigationId: string, body: RunResearchInput) {
  return api<RunResearchResponse>(
    `/api/ocp/v1/investigations/${encodeURIComponent(investigationId)}/research`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export function runInvestigationSystem2(investigationId: string, body: { force?: boolean } = {}) {
  return api<RunSystem2Response>(
    `/api/ocp/v1/investigations/${encodeURIComponent(investigationId)}/reason`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export function getResearchRecords(params?: { investigationId?: string; limit?: number }) {
  const sp = new URLSearchParams();
  if (params?.investigationId) sp.set("investigationId", params.investigationId);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ records: OcpResearchRecord[] }>(`/api/ocp/v1/research${qs ? `?${qs}` : ""}`);
}

export function getSystem2Runs(params?: { investigationId?: string; limit?: number }) {
  const sp = new URLSearchParams();
  if (params?.investigationId) sp.set("investigationId", params.investigationId);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ runs: OcpSystem2Result[] }>(`/api/ocp/v1/system2-runs${qs ? `?${qs}` : ""}`);
}

/* ——— Phase 07: Decisions & Governed Execution ——— */

export function getDecisions(params?: {
  businessId?: string;
  status?: OcpDecisionStatus;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.businessId) sp.set("businessId", params.businessId);
  if (params?.status) sp.set("status", params.status);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ decisions: OcpDecisionRecord[] }>(`/api/ocp/v1/decisions${qs ? `?${qs}` : ""}`);
}

export function createDecision(body: OcpDecisionCreateInput) {
  return api<{ ok: true; decision: OcpDecisionRecord }>("/api/ocp/v1/decisions", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getDecisionDetail(id: string) {
  return api<{ decision: OcpDecisionRecord; executions: OcpExecutionReceipt[] }>(
    `/api/ocp/v1/decisions/${encodeURIComponent(id)}`,
  );
}

export function patchDecision(id: string, body: Record<string, unknown>) {
  return api<{ ok: true; decision: OcpDecisionRecord }>(
    `/api/ocp/v1/decisions/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
  );
}

export function performDecisionAction(id: string, body: OcpDecisionActionInput) {
  return api<{ ok: true; decision: OcpDecisionRecord }>(
    `/api/ocp/v1/decisions/${encodeURIComponent(id)}/action`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export function executeDecision(
  id: string,
  body: { idempotencyKey: string; mode: "dry_run" | "simulated" },
) {
  return api<{
    ok: boolean;
    receipt: OcpExecutionReceipt;
    decision: OcpDecisionRecord;
    replayed: boolean;
    blockedReason?: string;
  }>(`/api/ocp/v1/decisions/${encodeURIComponent(id)}/execute`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function rollbackDecisionExecution(
  id: string,
  body: { executionId: string; reason: string },
) {
  return api<{
    ok: true;
    receipt: OcpExecutionReceipt;
    decision: OcpDecisionRecord;
    resultSummary?: string;
  }>(`/api/ocp/v1/decisions/${encodeURIComponent(id)}/rollback`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/* ——— Phase 08: Experiments, Evaluations & Business Knowledge ——— */

export function getExperiments(params?: {
  businessId?: string;
  status?: OcpExperimentStatus;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.businessId) sp.set("businessId", params.businessId);
  if (params?.status) sp.set("status", params.status);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ experiments: OcpExperimentRecord[] }>(`/api/ocp/v1/experiments${qs ? `?${qs}` : ""}`);
}

export function createExperiment(body: OcpExperimentCreateInput) {
  return api<{ ok: true; experiment: OcpExperimentRecord }>("/api/ocp/v1/experiments", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getExperiment(id: string) {
  return api<{ experiment: OcpExperimentRecord }>(
    `/api/ocp/v1/experiments/${encodeURIComponent(id)}`,
  );
}

export function analyzeExperiment(id: string, body: { guardrailsBreached?: string[] } = {}) {
  return api<{ ok: true; experiment: OcpExperimentRecord; stats: OcpExperimentStats }>(
    `/api/ocp/v1/experiments/${encodeURIComponent(id)}/analyze`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export type CreateEvaluationInput = {
  decisionId: string;
  businessId: string;
  experimentId?: string | null;
  windowDays: 7 | 14 | 30;
  beforeMetrics: Record<string, number | null>;
  afterMetrics: Record<string, number | null>;
  primaryMetricKey?: string;
  trafficMixChanged?: boolean;
  seasonalityNote?: string;
  delayedOutcomesPending?: boolean;
};

export function getEvaluations(params?: {
  decisionId?: string;
  businessId?: string;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.decisionId) sp.set("decisionId", params.decisionId);
  if (params?.businessId) sp.set("businessId", params.businessId);
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ evaluations: OcpOutcomeEvaluation[] }>(
    `/api/ocp/v1/evaluations${qs ? `?${qs}` : ""}`,
  );
}

export function createEvaluation(body: CreateEvaluationInput) {
  return api<{ ok: true; evaluation: OcpOutcomeEvaluation }>("/api/ocp/v1/evaluations", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type CreateKnowledgeInput = {
  businessId?: string | null;
  scope: OcpKnowledgeScope;
  epistemicStatus?: OcpKnowledgeEpistemicStatus;
  title: string;
  summary: string;
  hypothesis?: string | null;
  decisionId?: string | null;
  evaluationId?: string | null;
  evidenceQuality?: string;
  limitations?: string[];
  applicableIndustry?: string | null;
  applicableWorkflow?: string | null;
};

export function getKnowledge(params?: {
  businessId?: string;
  industry?: string;
  workflow?: string;
  includePortfolio?: boolean;
  includeSuperseded?: boolean;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.businessId) sp.set("businessId", params.businessId);
  if (params?.industry) sp.set("industry", params.industry);
  if (params?.workflow) sp.set("workflow", params.workflow);
  if (params?.includePortfolio !== undefined) {
    sp.set("includePortfolio", String(params.includePortfolio));
  }
  if (params?.includeSuperseded !== undefined) {
    sp.set("includeSuperseded", String(params.includeSuperseded));
  }
  if (params?.limit) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return api<{ knowledge: OcpBusinessKnowledgeRecord[] }>(
    `/api/ocp/v1/knowledge${qs ? `?${qs}` : ""}`,
  );
}

export function createKnowledge(body: CreateKnowledgeInput) {
  return api<{ ok: true; entry: OcpBusinessKnowledgeRecord }>("/api/ocp/v1/knowledge", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function supersedeKnowledge(id: string, body: CreateKnowledgeInput) {
  return api<{
    ok: true;
    superseded: OcpBusinessKnowledgeRecord;
    replacement: OcpBusinessKnowledgeRecord;
  }>(`/api/ocp/v1/knowledge/${encodeURIComponent(id)}/supersede`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/* ——— Strictly Non-Secret Provider Configuration ——— */

export type ProviderStatusEntry = {
  provider: "jev" | "tavily" | "gemini";
  role: string;
  configured: boolean;
  defaultModel: string;
  policy: OcpProviderPolicy | null;
};

export type ProvidersConfigResponse = {
  liveExecutionAllowed: boolean;
  providers: ProviderStatusEntry[];
};

export function getProvidersConfig() {
  return api<ProvidersConfigResponse>("/api/ocp/v1/providers/config");
}

export function saveProviderPolicy(policy: OcpProviderPolicy) {
  // Explicitly pick only non-secret fields so secrets can never be sent.
  const payload: OcpProviderPolicy = {
    provider: policy.provider,
    mode: policy.mode,
    model: policy.model,
    dailyCallLimit: policy.dailyCallLimit,
    dailyTokenLimit: policy.dailyTokenLimit,
    dailyCostMicroUsdLimit: policy.dailyCostMicroUsdLimit,
    timeoutMs: policy.timeoutMs,
    cacheTtlMinutes: policy.cacheTtlMinutes,
  };
  return api<{ ok: true; policy: OcpProviderPolicy }>("/api/ocp/v1/providers/config", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}
