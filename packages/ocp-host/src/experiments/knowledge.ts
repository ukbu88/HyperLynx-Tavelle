import {
  OcpBusinessKnowledgeRecordSchema,
  OcpKnowledgeEpistemicStatusSchema,
  OcpKnowledgeScopeSchema,
  type OcpBusinessKnowledgeRecord,
  type OcpKnowledgeEpistemicStatus,
  type OcpKnowledgeScope,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpBusinessKnowledgeStorageRecord,
  type OcpHostDeps,
} from "../adapters.js";

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?<!\w)(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-]?)\d{3,4}[\s.-]?\d{3,4}(?!\w)/g;
const URL_QUERY_RE = /((?:https?:\/\/)?[^\s/?#]+\/[^\s?#]*|https?:\/\/[^\s?#]+)\?[^\s#)]+(#[^\s#)]+)?/gi;

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strip confidential identifiers (emails, phone numbers, URL query parameters,
 * and optional business/customer forbidden terms) prior to persisting
 * `portfolio_anonymized` institutional learnings.
 */
export function stripConfidentialIdentifiers(
  text: string,
  forbiddenTerms?: readonly string[],
): string {
  let sanitized = text;
  sanitized = sanitized.replace(EMAIL_RE, "[redacted-email]");
  sanitized = sanitized.replace(URL_QUERY_RE, "$1?[redacted]");
  sanitized = sanitized.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, "");
    return digits.length >= 7 ? "[redacted-phone]" : match;
  });

  if (forbiddenTerms && forbiddenTerms.length > 0) {
    const sorted = [...forbiddenTerms]
      .map((term) => term.trim())
      .filter((term) => term.length >= 2)
      .sort((a, b) => b.length - a.length);
    for (const term of sorted) {
      const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, "gi");
      sanitized = sanitized.replace(re, "[redacted]");
    }
  }

  return sanitized.replace(/[ \t]{2,}/g, " ").trim();
}

export function hydrateKnowledgeRecord(
  row: OcpBusinessKnowledgeStorageRecord,
): OcpBusinessKnowledgeRecord {
  return OcpBusinessKnowledgeRecordSchema.parse({
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    scope: row.scope,
    epistemicStatus: row.epistemicStatus,
    title: row.title,
    summary: row.summary,
    hypothesis: row.hypothesis,
    decisionId: row.decisionId,
    evaluationId: row.evaluationId,
    evidenceQuality: row.evidenceQuality,
    limitations: safeParseJson<string[]>(row.limitationsJson, []),
    applicableIndustry: row.applicableIndustry,
    applicableWorkflow: row.applicableWorkflow,
    supersededByKnowledgeId: row.supersededByKnowledgeId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export interface RecordBusinessKnowledgeInput {
  businessId?: string | null;
  scope: OcpKnowledgeScope;
  epistemicStatus: OcpKnowledgeEpistemicStatus;
  title: string;
  summary: string;
  hypothesis?: string | null;
  decisionId?: string | null;
  evaluationId?: string | null;
  evidenceQuality: string;
  limitations?: readonly string[];
  applicableIndustry?: string | null;
  applicableWorkflow?: string | null;
  forbiddenTerms?: readonly string[];
}

export async function recordBusinessKnowledge(
  deps: OcpHostDeps,
  orgId: string,
  input: RecordBusinessKnowledgeInput,
  opts?: { now?: Date },
): Promise<OcpBusinessKnowledgeRecord> {
  const scope = OcpKnowledgeScopeSchema.parse(input.scope);
  const epistemicStatus = OcpKnowledgeEpistemicStatusSchema.parse(
    input.epistemicStatus,
  );
  const now = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
  const id = (deps.ids ?? defaultOcpIdGenerator).newId();

  let businessId: string | null;
  let title: string;
  let summary: string;
  let hypothesis: string | null;
  let limitations: string[];

  if (scope === "portfolio_anonymized") {
    businessId = null;
    title = stripConfidentialIdentifiers(input.title, input.forbiddenTerms);
    summary = stripConfidentialIdentifiers(input.summary, input.forbiddenTerms);
    hypothesis = input.hypothesis
      ? stripConfidentialIdentifiers(input.hypothesis, input.forbiddenTerms)
      : null;
    limitations = (input.limitations ?? []).map((item) =>
      stripConfidentialIdentifiers(item, input.forbiddenTerms),
    );
  } else {
    if (!input.businessId || input.businessId.trim().length === 0) {
      throw new Error('businessId is required when knowledge scope is "business".');
    }
    businessId = input.businessId.trim();
    title = input.title.trim();
    summary = input.summary.trim();
    hypothesis = input.hypothesis?.trim() || null;
    limitations = [...(input.limitations ?? [])].map((l) => l.trim()).filter(Boolean);
  }

  const row: OcpBusinessKnowledgeStorageRecord = {
    id,
    orgId,
    businessId,
    scope,
    epistemicStatus,
    title,
    summary,
    hypothesis,
    decisionId: input.decisionId ?? null,
    evaluationId: input.evaluationId ?? null,
    evidenceQuality: input.evidenceQuality.trim(),
    limitationsJson: JSON.stringify(limitations),
    applicableIndustry: input.applicableIndustry?.trim() || null,
    applicableWorkflow: input.applicableWorkflow?.trim() || null,
    supersededByKnowledgeId: null,
    createdAt: now,
    updatedAt: now,
  };

  await deps.storage.upsertBusinessKnowledge(row);
  return hydrateKnowledgeRecord(row);
}

/**
 * Supersede an existing knowledge entry with a newer learning, marking the old
 * entry `"superseded"` and linking it via `supersededByKnowledgeId`.
 */
export async function supersedeBusinessKnowledge(
  deps: OcpHostDeps,
  orgId: string,
  oldId: string,
  replacementInput: RecordBusinessKnowledgeInput,
  opts?: { now?: Date },
): Promise<{
  superseded: OcpBusinessKnowledgeRecord;
  replacement: OcpBusinessKnowledgeRecord;
}> {
  const existing = await deps.storage.getBusinessKnowledgeById(orgId, oldId);
  if (!existing) {
    throw new Error(`Business knowledge record not found: ${oldId}`);
  }
  const now = opts?.now ?? (deps.clock ?? defaultOcpClock).now();
  const replacement = await recordBusinessKnowledge(deps, orgId, replacementInput, {
    now,
  });

  const updatedOld: OcpBusinessKnowledgeStorageRecord = {
    ...existing,
    epistemicStatus: "superseded",
    supersededByKnowledgeId: replacement.id,
    updatedAt: now,
  };
  await deps.storage.upsertBusinessKnowledge(updatedOld);

  return {
    superseded: hydrateKnowledgeRecord(updatedOld),
    replacement,
  };
}

export interface QueryRelevantKnowledgeOptions {
  businessId: string;
  industry?: string;
  workflow?: string;
  includePortfolioAnonymized?: boolean;
  includeSuperseded?: boolean;
  limit?: number;
}

const EPISTEMIC_RANK: Record<OcpKnowledgeEpistemicStatus, number> = {
  verified_learning: 3,
  tentative_learning: 2,
  failed_assumption: 1,
  superseded: 0,
};

function matchesFacet(
  recordValue: string | null,
  queryValue: string | undefined,
): boolean {
  if (!queryValue || !recordValue) return true;
  return recordValue.trim().toLowerCase() === queryValue.trim().toLowerCase();
}

/**
 * Query relevant institutional knowledge with strict cross-business
 * confidentiality isolation:
 * - Never returns another business's `scope === "business"` records.
 * - Returns `scope === "portfolio_anonymized"` records only when
 *   `includePortfolioAnonymized` is explicitly true.
 */
export async function queryRelevantKnowledge(
  deps: OcpHostDeps,
  orgId: string,
  opts: QueryRelevantKnowledgeOptions,
): Promise<OcpBusinessKnowledgeRecord[]> {
  const includePortfolio = Boolean(opts.includePortfolioAnonymized);
  const includeSuperseded = Boolean(opts.includeSuperseded);
  const limit = opts.limit ?? 50;

  const rows = await deps.storage.listBusinessKnowledge(orgId, {
    businessId: opts.businessId,
    includePortfolioAnonymized: includePortfolio,
    limit: Math.max(limit, 200),
  });

  const filtered = rows.filter((row) => {
    if (row.orgId !== orgId) return false;
    // Hard confidentiality boundary enforced independently of storage adapter.
    if (row.scope === "business") {
      if (row.businessId !== opts.businessId) return false;
    } else if (row.scope === "portfolio_anonymized") {
      if (!includePortfolio) return false;
    } else {
      return false;
    }

    if (!includeSuperseded && row.epistemicStatus === "superseded") {
      return false;
    }
    if (!matchesFacet(row.applicableIndustry, opts.industry)) {
      return false;
    }
    if (!matchesFacet(row.applicableWorkflow, opts.workflow)) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const aIndustryMatch =
      opts.industry && a.applicableIndustry?.toLowerCase() === opts.industry.toLowerCase()
        ? 1
        : 0;
    const bIndustryMatch =
      opts.industry && b.applicableIndustry?.toLowerCase() === opts.industry.toLowerCase()
        ? 1
        : 0;
    if (aIndustryMatch !== bIndustryMatch) return bIndustryMatch - aIndustryMatch;

    const aWorkflowMatch =
      opts.workflow && a.applicableWorkflow?.toLowerCase() === opts.workflow.toLowerCase()
        ? 1
        : 0;
    const bWorkflowMatch =
      opts.workflow && b.applicableWorkflow?.toLowerCase() === opts.workflow.toLowerCase()
        ? 1
        : 0;
    if (aWorkflowMatch !== bWorkflowMatch) return bWorkflowMatch - aWorkflowMatch;

    const aScope = a.scope === "business" ? 1 : 0;
    const bScope = b.scope === "business" ? 1 : 0;
    if (aScope !== bScope) return bScope - aScope;

    const aRank = EPISTEMIC_RANK[a.epistemicStatus];
    const bRank = EPISTEMIC_RANK[b.epistemicStatus];
    if (aRank !== bRank) return bRank - aRank;

    return b.updatedAt.getTime() - a.updatedAt.getTime();
  });

  return filtered.slice(0, limit).map(hydrateKnowledgeRecord);
}
