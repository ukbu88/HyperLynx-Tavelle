import {
  OcpEvidenceRecordSchema,
  OcpInvestigationBlueprintContentSchema,
  OcpInvestigationRecordSchema,
  OcpSignalObservationWindowSchema,
  type OcpBlueprintSummary,
  type OcpBusinessContext,
  type OcpInvestigationBlueprintContent,
  type OcpInvestigationRecord,
  type OcpSignalRecord,
  type OcpSystem1Assessment,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpHostDeps,
  type OcpInvestigationStorageRecord,
} from "../adapters.js";

export interface PrepareInvestigationOptions {
  businessIds?: readonly string[];
  websiteIds?: readonly string[];
  blueprintSummary?: OcpBlueprintSummary | null;
  businessContext?: OcpBusinessContext | null;
  relatedFindingIds?: readonly string[];
  system1?: OcpSystem1Assessment | null;
  now?: Date;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function deriveDataLimitations(
  signal: OcpSignalRecord,
  blueprintSummary: OcpBlueprintSummary | null | undefined,
  system1: OcpSystem1Assessment | null | undefined,
): string[] {
  const limitations = new Set<string>();
  const dq = signal.dataQuality;

  if (dq.missingCapabilities.length > 0) {
    limitations.add(
      `Missing telemetry capabilities: ${dq.missingCapabilities.join(", ")}.`,
    );
  }
  if (dq.status === "low_sample") {
    limitations.add(
      `Low sample size (${dq.sampleSize} over ${dq.windowDays}d); statistical power is limited.`,
    );
  } else if (dq.status === "not_instrumented" || dq.status === "no_activity") {
    limitations.add(`Data quality status is "${dq.status}".`);
  }
  if (dq.duplicateEventsCount === null) {
    limitations.add("Duplicate event count is unavailable from current storage metrics.");
  }
  if (dq.cwvAggregationKind === "weighted_daily_mean") {
    limitations.add(
      "Core Web Vitals are aggregated as weighted daily means rather than raw measured percentiles.",
    );
  }
  if (!blueprintSummary) {
    limitations.add("Site Blueprint is not available for route/section grounding.");
  } else if (dq.blueprintCoverage && dq.blueprintCoverage.coverageLevel !== "complete") {
    limitations.add(
      `Blueprint coverage is "${dq.blueprintCoverage.coverageLevel}" (${dq.blueprintCoverage.pageCount} pages, ${dq.blueprintCoverage.sectionCount} sections).`,
    );
  }
  if (dq.metricPrecisionNotes) {
    for (const note of dq.metricPrecisionNotes) {
      if (note.trim()) limitations.add(note.trim());
    }
  }
  if (dq.note?.trim()) {
    limitations.add(dq.note.trim());
  }
  if (system1?.missingInformation) {
    for (const item of system1.missingInformation) {
      if (item.trim()) limitations.add(item.trim());
    }
  }

  return [...limitations];
}

function buildBlueprintContent(
  blueprintSummary: OcpBlueprintSummary | null | undefined,
  signal: OcpSignalRecord,
): OcpInvestigationBlueprintContent {
  if (!blueprintSummary) {
    return {
      routes: [],
      offers: [],
      permittedChangeTargetIds: [],
      blueprintHash: null,
      coverageLevel: signal.dataQuality.blueprintCoverage?.coverageLevel ?? "missing",
    };
  }
  return OcpInvestigationBlueprintContentSchema.parse({
    routes: blueprintSummary.routes.map((r) => r.path).slice(0, 50),
    offers: blueprintSummary.offers.map((o) => o.name).slice(0, 30),
    permittedChangeTargetIds: blueprintSummary.permittedChangeTargets
      .map((t) => t.id)
      .slice(0, 50),
    blueprintHash: blueprintSummary.contentHash ?? null,
    coverageLevel: signal.dataQuality.blueprintCoverage?.coverageLevel ?? null,
  });
}

function deriveExternalResearchTopics(
  signal: OcpSignalRecord,
  businessContext: OcpBusinessContext | null | undefined,
  externalResearchUseful: boolean,
): string[] {
  if (!externalResearchUseful) return [];
  const topics: string[] = [];
  const industry = businessContext?.industry?.trim();
  if (industry) {
    topics.push(`${industry} ${signal.category.replace(/_/g, " ")} benchmarks`);
  } else {
    topics.push(`Website ${signal.category.replace(/_/g, " ")} benchmarks`);
  }
  if (signal.category === "traffic_acquisition") {
    topics.push("Recent search engine ranking or paid acquisition market shifts");
  } else if (signal.category === "technical_performance") {
    topics.push("Core Web Vitals remediation patterns for observed metric");
  } else if (signal.category === "form_friction" || signal.category === "funnel_deterioration") {
    topics.push("Conversion funnel drop-off diagnostics for similar web journeys");
  }
  return topics;
}

export function hydrateInvestigationRecord(
  row: OcpInvestigationStorageRecord,
): OcpInvestigationRecord {
  const supportingMetrics = safeJsonParse<unknown[]>(row.supportingMetricsJson, [])
    .map((m) => OcpEvidenceRecordSchema.safeParse(m))
    .filter((r) => r.success)
    .map((r) => r.data);

  const observationPeriod = OcpSignalObservationWindowSchema.parse(
    safeJsonParse(row.observationPeriodJson, {
      from: row.createdAt.toISOString(),
      to: row.updatedAt.toISOString(),
      windowDays: 7,
      cadence: "periodic_operational",
    }),
  );

  const relevantBlueprintContent = OcpInvestigationBlueprintContentSchema.parse(
    safeJsonParse(row.relevantBlueprintContentJson, {
      routes: [],
      offers: [],
      permittedChangeTargetIds: [],
    }),
  );

  return OcpInvestigationRecordSchema.parse({
    id: row.id,
    orgId: row.orgId,
    triggeringSignalId: row.triggeringSignalId,
    groupId: row.groupId,
    status: row.status,
    priorityScore: row.priorityScore,
    title: row.title,
    summary: row.summary,
    affectedBusinessIds: safeJsonParse<string[]>(row.affectedBusinessIdsJson, []),
    affectedWebsiteIds: safeJsonParse<string[]>(row.affectedWebsiteIdsJson, []),
    supportingMetrics,
    observationPeriod,
    relevantBlueprintContent,
    relevantBusinessObjectives: safeJsonParse<string[]>(row.relevantBusinessObjectivesJson, []),
    dataLimitations: safeJsonParse<string[]>(row.dataLimitationsJson, []),
    relatedFindingIds: safeJsonParse<string[]>(row.relatedFindingIdsJson, []),
    suggestedQuestions: safeJsonParse<string[]>(row.suggestedQuestionsJson, []),
    externalResearchUseful: row.externalResearchUseful,
    externalResearchTopics: safeJsonParse<string[]>(row.externalResearchTopicsJson, []),
    recommendedSystem2Provider: row.recommendedSystem2Provider || "gemini",
    system1Classification: row.system1Classification,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/**
 * Prepares and persists a structured Phase 06-ready investigation record from a
 * triaged signal. Executes ZERO external Gemini or Tavily calls in Phase 05.
 */
export async function prepareInvestigationRecord(
  deps: OcpHostDeps,
  orgId: string,
  signal: OcpSignalRecord,
  opts: PrepareInvestigationOptions = {},
): Promise<OcpInvestigationRecord> {
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const now = opts.now ?? clock.now();

  const existing = await deps.storage.getInvestigationByTriggeringSignal(orgId, signal.id);
  const affectedBusinessIds =
    opts.businessIds && opts.businessIds.length > 0
      ? [...new Set(opts.businessIds)]
      : signal.businessId
        ? [signal.businessId]
        : [];
  const affectedWebsiteIds =
    opts.websiteIds && opts.websiteIds.length > 0
      ? [...new Set(opts.websiteIds)]
      : signal.environmentId
        ? [signal.environmentId]
        : [];

  const relevantBlueprintContent = buildBlueprintContent(opts.blueprintSummary, signal);
  const relevantBusinessObjectives = (opts.businessContext?.commercialObjectives ?? []).map((o) =>
    o.targetMetric ? `${o.title} (target: ${o.targetMetric})` : o.title,
  );
  const dataLimitations = deriveDataLimitations(signal, opts.blueprintSummary, opts.system1);
  const relatedFindingIds = [
    ...new Set([
      ...(opts.relatedFindingIds ?? []),
      ...(opts.system1?.relatedSignalIds ?? []),
    ]),
  ];
  const suggestedQuestions =
    opts.system1?.suggestedQuestions && opts.system1.suggestedQuestions.length > 0
      ? opts.system1.suggestedQuestions
      : [
          `What root cause explains "${signal.title}" during ${signal.observationWindow.from} to ${signal.observationWindow.to}?`,
          "Which Blueprint sections or permitted change targets are most relevant to address this finding?",
        ];
  const externalResearchUseful = Boolean(
    opts.system1?.externalResearchUseful ??
      (signal.category === "traffic_acquisition" ||
        (signal.category === "commercial_outcome" && signal.severity === "high")),
  );
  const externalResearchTopics = deriveExternalResearchTopics(
    signal,
    opts.businessContext,
    externalResearchUseful,
  );

  const storageRecord: OcpInvestigationStorageRecord = {
    id: existing?.id ?? ids.newId(),
    orgId,
    triggeringSignalId: signal.id,
    groupId: signal.groupId ?? existing?.groupId ?? null,
    status: existing?.status ?? "ready_for_system2",
    priorityScore: signal.priorityScore,
    title: signal.title,
    summary: opts.system1?.briefSummary ?? signal.summary,
    affectedBusinessIdsJson: JSON.stringify(affectedBusinessIds),
    affectedWebsiteIdsJson: JSON.stringify(affectedWebsiteIds),
    supportingMetricsJson: JSON.stringify(signal.evidence),
    observationPeriodJson: JSON.stringify(signal.observationWindow),
    relevantBlueprintContentJson: JSON.stringify(relevantBlueprintContent),
    relevantBusinessObjectivesJson: JSON.stringify(relevantBusinessObjectives),
    dataLimitationsJson: JSON.stringify(dataLimitations),
    relatedFindingIdsJson: JSON.stringify(relatedFindingIds),
    suggestedQuestionsJson: JSON.stringify(suggestedQuestions),
    externalResearchUseful,
    externalResearchTopicsJson: JSON.stringify(externalResearchTopics),
    recommendedSystem2Provider: "gemini",
    system1Classification: opts.system1?.classification ?? existing?.system1Classification ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  await deps.storage.upsertInvestigation(storageRecord);
  return hydrateInvestigationRecord(storageRecord);
}
