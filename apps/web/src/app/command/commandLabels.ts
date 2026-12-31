import type {
  CommandCentreBusinessStatus,
  OcpAggregationKind,
  OcpCausalStrength,
  OcpDecisionStatus,
  OcpEvaluationMethodology,
  OcpEvaluationVerdict,
  OcpEvidenceKind,
  OcpExecutionMode,
  OcpExperimentStatus,
  OcpGovernedActionType,
  OcpInvestigationStatus,
  OcpKnowledgeEpistemicStatus,
  OcpKnowledgeScope,
  OcpMonitoringCadence,
  OcpMonitoringJobStatus,
  OcpProviderMode,
  OcpSignalCategory,
  OcpSignalDirection,
  OcpSignalLifecycleStatus,
  OcpSignalSeverity,
  OcpSystem1Assessment,
  OcpSystem1Classification,
  OcpSystem2OutcomeKind,
} from "../../lib/api";

export const BUSINESS_STATUS_LABELS: Record<CommandCentreBusinessStatus, string> = {
  normal: "Operating normally",
  attention: "Attention",
  investigation: "Investigating",
  urgent: "Urgent",
};

export const SEVERITY_LABELS: Record<OcpSignalSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

export const LIFECYCLE_LABELS: Record<OcpSignalLifecycleStatus, string> = {
  new: "New",
  ongoing: "Ongoing",
  acknowledged: "Acknowledged",
  investigating: "Investigating",
  snoozed: "Snoozed",
  suppressed: "Suppressed",
  dismissed: "Dismissed",
  resolved: "Resolved",
  reopened: "Reopened",
};

export const CATEGORY_LABELS: Record<OcpSignalCategory, string> = {
  reliability: "Reliability",
  technical_performance: "Technical performance",
  funnel_deterioration: "Funnel deterioration",
  form_friction: "Form friction",
  interaction_anomaly: "Interaction anomaly",
  traffic_acquisition: "Traffic acquisition",
  content_opportunity: "Content opportunity",
  lead_quality: "Lead quality",
  commercial_outcome: "Commercial outcome",
  deployment_regression: "Deployment regression",
  experiment_performance: "Experiment performance",
  instrumentation_gap: "Instrumentation gap",
  cross_business_pattern: "Cross-business pattern",
};

export const DIRECTION_LABELS: Record<OcpSignalDirection, string> = {
  negative: "Risk / drop",
  positive: "Positive trend",
  neutral: "Observation",
  data_quality: "Data quality",
};

export const EPISTEMIC_LABELS: Record<OcpEvidenceKind, string> = {
  verified_observation: "Verified Observation",
  statistical_relationship: "Statistical Relationship",
  hypothesis: "Hypothesis",
  model_interpretation: "Model Interpretation (Jev / Rule-based)",
};

export const AGGREGATION_LABELS: Record<OcpAggregationKind, string> = {
  exact_count: "exact_count",
  rate: "rate",
  weighted_daily_mean: "weighted_daily_mean",
  measured_percentile: "measured_percentile",
  median: "median",
  unavailable: "unavailable",
};

export const SYSTEM1_CLASS_LABELS: Record<OcpSystem1Classification, string> = {
  urgent_incident: "Urgent incident",
  commercial_risk: "Commercial risk",
  growth_opportunity: "Growth opportunity",
  instrumentation_issue: "Instrumentation issue",
  benign_variance: "Benign variance",
  insufficient_evidence: "Insufficient evidence",
};

export const INVESTIGATION_STATUS_LABELS: Record<OcpInvestigationStatus, string> = {
  queued: "Queued",
  ready_for_system2: "Ready for System 2",
  in_review: "In review",
  completed: "Completed",
  dismissed: "Dismissed",
};

export const CADENCE_LABELS: Record<OcpMonitoringCadence, string> = {
  realtime_reliability: "Real-time reliability",
  periodic_operational: "Periodic operational",
  statistical_performance: "Statistical performance",
  commercial_outcome: "Commercial outcome",
  portfolio_trend: "Portfolio trend",
};

export const JOB_STATUS_LABELS: Record<OcpMonitoringJobStatus, string> = {
  pending: "Pending",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  retrying: "Retrying",
  skipped_duplicate: "Skipped (deduped)",
};

export const SYSTEM2_OUTCOME_LABELS: Record<OcpSystem2OutcomeKind, string> = {
  recommend_improvement: "Recommend improvement",
  recommend_experiment: "Recommend experiment",
  request_more_evidence: "Request more evidence",
  continue_monitoring: "Continue monitoring",
  escalate_operational: "Escalate operational",
  no_action_required: "No action required",
};

export const DECISION_STATUS_LABELS: Record<OcpDecisionStatus, string> = {
  draft: "Draft",
  awaiting_review: "Awaiting review",
  approved: "Approved",
  dismissed: "Dismissed",
  deferred: "Deferred",
  superseded: "Superseded",
  scheduled: "Scheduled",
  executing: "Executing",
  completed: "Completed",
  failed: "Failed",
  rolled_back: "Rolled back",
  under_evaluation: "Under evaluation",
};

export const ALL_DECISION_STATUSES: readonly OcpDecisionStatus[] = [
  "awaiting_review",
  "draft",
  "approved",
  "scheduled",
  "executing",
  "completed",
  "under_evaluation",
  "deferred",
  "dismissed",
  "superseded",
  "failed",
  "rolled_back",
];

export const ACTION_TYPE_LABELS: Record<OcpGovernedActionType, string> = {
  content_change_proposal: "Content change",
  cta_update: "CTA update",
  website_config_change: "Website config",
  feature_flag_adjustment: "Feature flag",
  experiment_variation: "Experiment variation",
  repo_change_request: "Repo change request",
  custom_adapter: "Custom adapter",
};

export const EXECUTION_MODE_LABELS: Record<OcpExecutionMode, string> = {
  dry_run: "Dry-run",
  simulated: "Simulated",
  live_disabled: "Live (disabled)",
};

export const EXPERIMENT_STATUS_LABELS: Record<OcpExperimentStatus, string> = {
  draft: "Draft",
  running: "Running",
  paused: "Paused",
  completed: "Completed",
  invalid_srm: "Invalid (SRM)",
  cancelled: "Cancelled",
};

export const EVALUATION_VERDICT_LABELS: Record<OcpEvaluationVerdict, string> = {
  successful: "Successful",
  unsuccessful: "Unsuccessful",
  inconclusive: "Inconclusive",
  insufficient_evidence: "Insufficient evidence",
  srm_invalid: "SRM invalid",
};

export const CAUSAL_STRENGTH_LABELS: Record<OcpCausalStrength, string> = {
  causal_randomized: "Causal (Randomized)",
  quasi_experimental: "Quasi-experimental",
  observational_correlational: "Observational (Before/After)",
};

export const METHODOLOGY_LABELS: Record<OcpEvaluationMethodology, string> = {
  controlled_experiment: "Controlled experiment",
  observational_before_after: "Observational before/after",
  difference_in_differences: "Difference-in-differences",
};

export const KNOWLEDGE_STATUS_LABELS: Record<OcpKnowledgeEpistemicStatus, string> = {
  verified_learning: "Verified learning",
  tentative_learning: "Tentative learning",
  failed_assumption: "Failed assumption",
  superseded: "Superseded",
};

export const KNOWLEDGE_SCOPE_LABELS: Record<OcpKnowledgeScope, string> = {
  business: "Business",
  portfolio_anonymized: "Portfolio (anonymized)",
};

export const PROVIDER_MODE_LABELS: Record<OcpProviderMode, string> = {
  mock: "Mock / deterministic",
  live: "Live API",
  disabled: "Disabled",
};

const DETERMINISTIC_PREFIX_RE = /^\s*\[Deterministic\s+(?:fallback|triage)\]\s*/i;

export function stripDeterministicPrefix(text: string | null | undefined): {
  text: string;
  isRuleBased: boolean;
} {
  if (!text) return { text: "", isRuleBased: false };
  if (DETERMINISTIC_PREFIX_RE.test(text)) {
    return { text: text.replace(DETERMINISTIC_PREFIX_RE, ""), isRuleBased: true };
  }
  return { text, isRuleBased: false };
}

export const BLUEPRINT_COVERAGE_GAP_CODE = "instrumentation_blueprint_coverage_gap";

export function isBlueprintCoverageGap(signal: { signalCode?: string | null }): boolean {
  return signal.signalCode === BLUEPRINT_COVERAGE_GAP_CODE;
}

export function shortHash(hash: string | null | undefined, length = 8): string {
  if (!hash) return "—";
  return hash.slice(0, length);
}

export function fmtPValue(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return "—";
  if (p < 0.001) return "< 0.001";
  return p.toFixed(3);
}

export function fmtSignedPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(2).replace(/\.00$/, "")}%`;
}

export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function fmtUsdFromMicro(microUsd: number | null | undefined): string {
  if (microUsd === null || microUsd === undefined || !Number.isFinite(microUsd)) return "$0.00";
  const usd = microUsd / 1_000_000;
  if (usd > 0 && usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export function fmtMetricValue(value: number | null | undefined, unit?: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const rounded = Math.abs(value) >= 100 ? Math.round(value).toLocaleString() : value.toFixed(2).replace(/\.00$/, "");
  if (!unit) return rounded;
  if (unit === "pct" || unit === "%") return `${rounded}%`;
  if (unit === "ms") return `${Math.round(value).toLocaleString()} ms`;
  if (unit === "count") return Math.round(value).toLocaleString();
  if (unit === "ratio") return value.toFixed(3);
  if (unit === "cents") return `$${(value / 100).toFixed(2)}`;
  return `${rounded} ${unit}`;
}

export function fmtDelta(delta: number | null, deltaPct: number | null, unit?: string): string {
  if (delta === null && deltaPct === null) return "—";
  const parts: string[] = [];
  if (delta !== null && Number.isFinite(delta)) {
    const sign = delta > 0 ? "+" : "";
    parts.push(`${sign}${fmtMetricValue(delta, unit)}`);
  }
  if (deltaPct !== null && Number.isFinite(deltaPct)) {
    const sign = deltaPct > 0 ? "+" : "";
    const pct = `${sign}${deltaPct.toFixed(1).replace(/\.0$/, "")}%`;
    parts.push(parts.length > 0 ? `(${pct})` : pct);
  }
  return parts.join(" ");
}

export function parseSystem1Summary(
  raw: Record<string, unknown> | null | undefined,
): Partial<OcpSystem1Assessment> | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const hasAny =
    typeof obj.classification === "string" ||
    typeof obj.briefSummary === "string" ||
    typeof obj.commercialRelevanceScore === "number";
  if (!hasAny) return null;
  return {
    provider: typeof obj.provider === "string" ? obj.provider : undefined,
    model: typeof obj.model === "string" ? obj.model : undefined,
    classification:
      typeof obj.classification === "string"
        ? (obj.classification as OcpSystem1Classification)
        : undefined,
    commercialRelevanceScore:
      typeof obj.commercialRelevanceScore === "number" ? obj.commercialRelevanceScore : undefined,
    commercialRelevanceRationale:
      typeof obj.commercialRelevanceRationale === "string"
        ? obj.commercialRelevanceRationale
        : undefined,
    missingInformation: Array.isArray(obj.missingInformation)
      ? obj.missingInformation.filter((x): x is string => typeof x === "string")
      : [],
    recommendedPriorityAdjustment:
      typeof obj.recommendedPriorityAdjustment === "number"
        ? obj.recommendedPriorityAdjustment
        : undefined,
    escalateToSystem2:
      typeof obj.escalateToSystem2 === "boolean" ? obj.escalateToSystem2 : undefined,
    escalationReason:
      typeof obj.escalationReason === "string" ? obj.escalationReason : undefined,
    suggestedQuestions: Array.isArray(obj.suggestedQuestions)
      ? obj.suggestedQuestions.filter((x): x is string => typeof x === "string")
      : [],
    externalResearchUseful:
      typeof obj.externalResearchUseful === "boolean" ? obj.externalResearchUseful : undefined,
    externalResearchReason:
      typeof obj.externalResearchReason === "string" ? obj.externalResearchReason : undefined,
    briefSummary: typeof obj.briefSummary === "string" ? obj.briefSummary : undefined,
    tokensUsed: typeof obj.tokensUsed === "number" ? obj.tokensUsed : undefined,
    estimatedCostMicroUsd:
      typeof obj.estimatedCostMicroUsd === "number" ? obj.estimatedCostMicroUsd : undefined,
    cached: typeof obj.cached === "boolean" ? obj.cached : undefined,
    assessedAt: typeof obj.assessedAt === "string" ? obj.assessedAt : undefined,
  };
}
