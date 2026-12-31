import type {
  OcpExternalResearchQuery,
  OcpResearchEvidenceItem,
  OcpSystem2Request,
} from "@hyperlynx/ocp-contracts";

/**
 * Phase 06 provider-independent interfaces (types only).
 * Zero runtime execution, network calls, or provider SDK imports exist in Phase 05.
 */

export interface OcpExternalResearchProvider {
  readonly name: "tavily" | string;
  search(query: OcpExternalResearchQuery): Promise<OcpResearchEvidenceItem[]>;
}

export interface OcpSystem2RootCauseHypothesis {
  hypothesis: string;
  likelihood: "high" | "medium" | "low";
  supportingEvidenceIds: string[];
  disconfirmingFactors?: string[];
}

export interface OcpSystem2RecommendedAction {
  id: string;
  title: string;
  description: string;
  targetPath?: string | null;
  targetSectionId?: string | null;
  permittedChangeTargetId?: string | null;
  expectedImpact: "high" | "medium" | "low";
  effort: "high" | "medium" | "low";
  requiresHumanApproval: true;
}

export interface OcpSystem2InvestigationResult {
  investigationId: string;
  provider: "gemini" | string;
  model: string;
  epistemicKind: "model_interpretation";
  rootCauseHypotheses: OcpSystem2RootCauseHypothesis[];
  recommendedActions: OcpSystem2RecommendedAction[];
  confidence: number;
  dataLimitations: string[];
  citations: string[];
  createdAt: string;
}

export interface OcpSystem2Provider {
  readonly name: "gemini" | string;
  investigate(req: OcpSystem2Request): Promise<OcpSystem2InvestigationResult>;
}
