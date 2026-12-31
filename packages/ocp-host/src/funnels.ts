import {
  DEFAULT_JOURNEY_ROUTE_CONFIG,
  defaultOcpClock,
  type OcpHostDeps,
  type OcpLeadAttributionRecord,
  type OcpSessionRecord,
  type OcpTenantScope,
} from "./adapters.js";
import type {
  OcpDataQuality,
  OcpFunnelDefinition,
  OcpFunnelReport,
  OcpFunnelSource,
  OcpFunnelStep,
  OcpFunnelStepResult,
  OcpMetricDefinition,
} from "@hyperlynx/ocp-contracts";
import type { ObservabilityFilters } from "./analytics.js";
import {
  collectDeclaredCapabilities,
  computeDataQuality,
  filterEnvironments,
  matchPathPattern,
  parseJson,
  parseStringArray,
  pct,
  startDateMs,
} from "./analytics-v2.js";
import { getLatestEnvironmentBlueprint } from "./blueprints.js";
import { sanitizeEventPath } from "./classify.js";

export interface SessionEventsSummary {
  sections: string[];
  ctaImpressions: string[];
  ctaClicks: string[];
  navDestinations: string[];
  intents: string[];
  formStarts: string[];
  formAttempts: string[];
  mediaPlays: string[];
  customEvents: string[];
}

export function parseSessionEventsSummary(raw: string | null | undefined): SessionEventsSummary {
  const empty: SessionEventsSummary = {
    sections: [],
    ctaImpressions: [],
    ctaClicks: [],
    navDestinations: [],
    intents: [],
    formStarts: [],
    formAttempts: [],
    mediaPlays: [],
    customEvents: [],
  };
  if (!raw) return empty;
  const parsed = parseJson<Partial<Record<keyof SessionEventsSummary, unknown>> | null>(raw, null);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
  const toStrings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    sections: toStrings(parsed.sections),
    ctaImpressions: toStrings(parsed.ctaImpressions),
    ctaClicks: toStrings(parsed.ctaClicks),
    navDestinations: toStrings(parsed.navDestinations),
    intents: toStrings(parsed.intents),
    formStarts: toStrings(parsed.formStarts),
    formAttempts: toStrings(parsed.formAttempts),
    mediaPlays: toStrings(parsed.mediaPlays),
    customEvents: toStrings(parsed.customEvents),
  };
}

function buildEffectivePageSequence(session: OcpSessionRecord): string[] {
  const rawSeq = parseStringArray(session.pageSequenceJson).map(sanitizeEventPath);
  const entry = sanitizeEventPath(session.entryPath);
  const exit = sanitizeEventPath(session.exitPath);
  const seq = [...rawSeq];
  if (seq.length === 0) {
    seq.push(entry);
  } else if (seq[0] !== entry) {
    seq.unshift(entry);
  }
  if (seq[seq.length - 1] !== exit) {
    seq.push(exit);
  }
  return seq;
}

function matchesStringToken(items: readonly string[], target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return false;
  if (trimmed === "*") return items.length > 0;
  if (trimmed.endsWith("*")) {
    const prefix = trimmed.slice(0, -1);
    return items.some((item) => item.startsWith(prefix));
  }
  return items.includes(trimmed);
}

function matchesAttributionForStep(
  attr: OcpLeadAttributionRecord,
  matchValue: string,
): boolean {
  const target = matchValue.trim();
  if (
    !target ||
    target === "*" ||
    target === "any" ||
    target === "lead" ||
    target === "conversion_confirmed"
  ) {
    return true;
  }
  if (target.startsWith("/")) {
    if (!attr.conversionPath) return false;
    return matchPathPattern(attr.conversionPath, target);
  }
  if (attr.conversionPath && matchPathPattern(attr.conversionPath, target)) {
    return true;
  }
  return attr.sourceChannel === target;
}

function filterSessionRow(row: OcpSessionRecord, filters: ObservabilityFilters): boolean {
  if (filters.environmentId && row.environmentId !== filters.environmentId) return false;
  if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) return false;
  if (filters.channel && filters.channel !== "all" && row.sourceChannel !== filters.channel) return false;
  if (filters.campaign && row.utmCampaign !== filters.campaign) return false;
  if (filters.path) {
    const clean = sanitizeEventPath(filters.path);
    const seq = buildEffectivePageSequence(row);
    if (!seq.includes(clean)) return false;
  }
  return true;
}

function filterAttrRow(row: OcpLeadAttributionRecord, filters: ObservabilityFilters): boolean {
  if (filters.environmentId && row.environmentId !== filters.environmentId) return false;
  if (filters.channel && filters.channel !== "all" && row.sourceChannel !== filters.channel) return false;
  if (filters.campaign && row.utmCampaign !== filters.campaign) return false;
  if (filters.path) {
    const clean = sanitizeEventPath(filters.path);
    if (row.entryPath !== clean && row.conversionPath !== clean) return false;
  }
  return true;
}

const GENERIC_FALLBACK_FUNNEL: OcpFunnelDefinition = {
  id: "generic_conversion",
  name: "Primary Conversion Funnel",
  description:
    "Neutral fallback funnel evaluated when neither custom funnels nor a Blueprint funnel are configured.",
  primary: true,
  steps: [
    {
      id: "landing",
      label: "Landing Session",
      match: { kind: "page_view", value: "*" },
      authority: "browser_observed",
    },
    {
      id: "engaged_intent",
      label: "Engaged / Key Intent",
      match: { kind: "intent", value: "*" },
      authority: "browser_observed",
    },
    {
      id: "form_or_conversion_route",
      label: "Form Start or Conversion Route",
      match: { kind: "form_start", value: "*" },
      authority: "browser_observed",
    },
    {
      id: "confirmed_conversion",
      label: "Host-Confirmed Conversion",
      match: { kind: "conversion_confirmed", value: "*" },
      authority: "host_confirmed",
    },
  ],
};

const FUNNEL_METRIC_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "conversionFromStartPct",
    label: "Step conversion from start",
    description: "Percentage of sessions entering step 1 that progressed sequentially through this step.",
    numerator: "stepSessions",
    denominator: "firstStepSessions",
    unit: "pct",
  },
  {
    key: "conversionFromPrevPct",
    label: "Step conversion from previous",
    description: "Percentage of sessions at the previous step that progressed to this step.",
    numerator: "stepSessions",
    denominator: "prevStepSessions",
    unit: "pct",
  },
  {
    key: "dropOffRatePct",
    label: "Step drop-off rate",
    description: "Percentage of sessions from the previous step that did not progress to this step.",
    numerator: "prevStepSessions - stepSessions",
    denominator: "prevStepSessions",
    unit: "pct",
  },
];

interface EvaluatedSession {
  session: OcpSessionRecord;
  pages: string[];
  summary: SessionEventsSummary;
  pageCursor: number;
}

function evaluateStepForSession(
  ev: EvaluatedSession,
  step: OcpFunnelStep,
  source: OcpFunnelSource,
  attrsBySession: Map<string, OcpLeadAttributionRecord[]>,
  conversionPaths: readonly string[],
): { matched: boolean; eventCount: number; nextPageCursor: number } {
  const { kind, value } = step.match;

  // Special neutral fallback step: "Form Start or Conversion Route"
  if (source === "fallback" && step.id === "form_or_conversion_route") {
    const formMatched = ev.summary.formStarts.length > 0;
    const routeMatched = ev.pages.some((p) =>
      conversionPaths.some((cp) => matchPathPattern(p, cp) || matchPathPattern(p, `${cp}/*`)),
    );
    const matched = formMatched || routeMatched;
    return {
      matched,
      eventCount: matched ? Math.max(ev.summary.formStarts.length, 1) : 0,
      nextPageCursor: ev.pageCursor,
    };
  }

  switch (kind) {
    case "page_view": {
      if (value.trim() === "*") {
        return { matched: ev.pages.length > 0, eventCount: ev.pages.length, nextPageCursor: ev.pageCursor };
      }
      for (let i = ev.pageCursor; i < ev.pages.length; i++) {
        if (matchPathPattern(ev.pages[i]!, value)) {
          return { matched: true, eventCount: 1, nextPageCursor: i };
        }
      }
      return { matched: false, eventCount: 0, nextPageCursor: ev.pageCursor };
    }
    case "section_view": {
      const matched = matchesStringToken(ev.summary.sections, value);
      return {
        matched,
        eventCount: matched ? (value.trim() === "*" ? ev.summary.sections.length : 1) : 0,
        nextPageCursor: ev.pageCursor,
      };
    }
    case "cta_impression": {
      const matched = matchesStringToken(ev.summary.ctaImpressions, value);
      return {
        matched,
        eventCount: matched ? (value.trim() === "*" ? ev.summary.ctaImpressions.length : 1) : 0,
        nextPageCursor: ev.pageCursor,
      };
    }
    case "cta_click": {
      const matched = matchesStringToken(ev.summary.ctaClicks, value);
      return {
        matched,
        eventCount: matched ? (value.trim() === "*" ? ev.summary.ctaClicks.length : 1) : 0,
        nextPageCursor: ev.pageCursor,
      };
    }
    case "navigation_click": {
      const target = value.trim();
      const hits =
        target === "*"
          ? ev.summary.navDestinations
          : ev.summary.navDestinations.filter((dest) => matchPathPattern(dest, target));
      return { matched: hits.length > 0, eventCount: hits.length, nextPageCursor: ev.pageCursor };
    }
    case "intent": {
      const matched =
        matchesStringToken(ev.summary.intents, value) ||
        (value.trim() === "*" && ev.session.intentCount > 0);
      return {
        matched,
        eventCount: matched ? Math.max(ev.summary.intents.length, ev.session.intentCount, 1) : 0,
        nextPageCursor: ev.pageCursor,
      };
    }
    case "form_start": {
      const matched = matchesStringToken(ev.summary.formStarts, value);
      return {
        matched,
        eventCount: matched ? (value.trim() === "*" ? ev.summary.formStarts.length : 1) : 0,
        nextPageCursor: ev.pageCursor,
      };
    }
    case "form_submit_attempt": {
      const matched = matchesStringToken(ev.summary.formAttempts, value);
      return {
        matched,
        eventCount: matched ? (value.trim() === "*" ? ev.summary.formAttempts.length : 1) : 0,
        nextPageCursor: ev.pageCursor,
      };
    }
    case "custom_event": {
      const matched = matchesStringToken(ev.summary.customEvents, value);
      return {
        matched,
        eventCount: matched ? (value.trim() === "*" ? ev.summary.customEvents.length : 1) : 0,
        nextPageCursor: ev.pageCursor,
      };
    }
    case "conversion_confirmed": {
      // Strictly host-confirmed: ONLY consult leadAttributions, NEVER browser-emitted events!
      const sessionAttrs = attrsBySession.get(ev.session.sessionKey) ?? [];
      const matchingAttrs = sessionAttrs.filter((a) => matchesAttributionForStep(a, value));
      return {
        matched: matchingAttrs.length > 0,
        eventCount: matchingAttrs.length,
        nextPageCursor: ev.pageCursor,
      };
    }
  }
}

function evaluateFunnel(
  def: OcpFunnelDefinition,
  source: OcpFunnelSource,
  sessions: readonly OcpSessionRecord[],
  attrs: readonly OcpLeadAttributionRecord[],
  windowDays: number,
  capabilities: readonly string[],
  lateEventsCount: number,
  conversionPaths: readonly string[],
): OcpFunnelReport {
  const attrsBySession = new Map<string, OcpLeadAttributionRecord[]>();
  for (const attr of attrs) {
    if (!attr.sessionKey?.trim()) continue;
    const list = attrsBySession.get(attr.sessionKey) ?? [];
    list.push(attr);
    attrsBySession.set(attr.sessionKey, list);
  }

  let activeCohort: EvaluatedSession[] = sessions.map((session) => ({
    session,
    pages: buildEffectivePageSequence(session),
    summary: parseSessionEventsSummary(session.eventsSummaryJson),
    pageCursor: 0,
  }));

  const stepResults: OcpFunnelStepResult[] = [];
  let firstStepSessions = 0;
  let prevStepSessions: number | null = null;

  for (let idx = 0; idx < def.steps.length; idx++) {
    const step = def.steps[idx]!;
    const nextCohort: EvaluatedSession[] = [];
    let stepEvents = 0;

    for (const ev of activeCohort) {
      const outcome = evaluateStepForSession(ev, step, source, attrsBySession, conversionPaths);
      if (outcome.matched) {
        nextCohort.push({ ...ev, pageCursor: outcome.nextPageCursor });
        stepEvents += outcome.eventCount;
      }
    }

    // For host-confirmed conversion steps, surface total matching host-confirmed
    // attributions in the window in `events` so unlinked attributions stay visible
    // without inflating ordered session progression counts.
    if (step.match.kind === "conversion_confirmed") {
      const allMatchingAttrs = attrs.filter((a) => matchesAttributionForStep(a, step.match.value));
      stepEvents = Math.max(stepEvents, allMatchingAttrs.length);
    }

    const stepSessions = nextCohort.length;
    if (idx === 0) {
      firstStepSessions = stepSessions;
    }

    const conversionFromStartPct =
      firstStepSessions > 0 ? (pct(stepSessions, firstStepSessions, 100) ?? 0) : 0;
    const conversionFromPrevPct =
      prevStepSessions !== null ? pct(stepSessions, prevStepSessions, 100) : null;
    const dropOffFromPrev =
      prevStepSessions !== null ? Math.max(0, prevStepSessions - stepSessions) : 0;
    const dropOffRatePct =
      prevStepSessions !== null && prevStepSessions > 0
        ? (pct(dropOffFromPrev, prevStepSessions, 100) ?? 0)
        : prevStepSessions === 0
          ? 0
          : null;

    stepResults.push({
      id: step.id,
      label: step.label,
      matchKind: step.match.kind,
      matchValue: step.match.value,
      authority:
        step.match.kind === "conversion_confirmed"
          ? "host_confirmed"
          : (step.authority ?? "browser_observed"),
      sessions: stepSessions,
      events: stepEvents,
      conversionFromStartPct,
      conversionFromPrevPct,
      dropOffFromPrev,
      dropOffRatePct,
    });

    activeCohort = nextCohort;
    prevStepSessions = stepSessions;
  }

  const lastStepSessions = stepResults[stepResults.length - 1]?.sessions ?? 0;
  const overallConversionRatePct =
    firstStepSessions > 0 ? (pct(lastStepSessions, firstStepSessions, 100) ?? 0) : 0;

  return {
    id: def.id,
    name: def.name,
    ...(def.description ? { description: def.description } : {}),
    ...(def.primary !== undefined ? { primary: def.primary } : {}),
    source,
    steps: stepResults,
    overallConversionRatePct,
    metricDefinitions: FUNNEL_METRIC_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize: firstStepSessions,
      windowDays,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.traffic"],
      lateEventsCount,
    }),
  };
}

export interface OcpConfigurableFunnelsResult {
  rangeDays: number;
  environments: Array<{
    id: string;
    name: string;
    appId: string;
    environment: string;
    siteKey: string;
  }>;
  funnels: OcpFunnelReport[];
  dataQuality: OcpDataQuality;
}

/**
 * Evaluates configurable funnels driven by (in priority order):
 * 1. `opts.customFunnels` (source: `"configured"`)
 * 2. Latest Site Blueprint `funnels` (source: `"blueprint"`)
 * 3. Neutral generic fallback funnel (source: `"fallback"`)
 *
 * `conversion_confirmed` steps are strictly host-authoritative (`leadAttributions` only).
 */
export async function getConfigurableFunnels(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
  opts?: { customFunnels?: OcpFunnelDefinition[] },
): Promise<OcpConfigurableFunnelsResult> {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDate = startDateMs(filters.days, now);
  const conversionPaths =
    deps.journeyRoutes?.conversionPaths ?? DEFAULT_JOURNEY_ROUTE_CONFIG.conversionPaths;

  const [envRows, sessionRows, attrRows, rawSummary] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listSessions(scope, sinceDate),
    deps.storage.listLeadAttributions(scope, sinceDate),
    deps.storage.listRawEventsSummary(scope, sinceDate),
  ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const capabilities = collectDeclaredCapabilities(targetEnvs);
  const sessions = sessionRows.filter((s) => filterSessionRow(s, filters));
  const attrs = attrRows.filter((a) => filterAttrRow(a, filters));

  const primaryEnv = targetEnvs[0] ?? null;
  const latestBp = primaryEnv ? await getLatestEnvironmentBlueprint(deps, primaryEnv.id) : null;

  let definitions: OcpFunnelDefinition[];
  let source: OcpFunnelSource;
  if (opts?.customFunnels && opts.customFunnels.length > 0) {
    definitions = opts.customFunnels;
    source = "configured";
  } else if (latestBp?.blueprint.funnels && latestBp.blueprint.funnels.length > 0) {
    definitions = latestBp.blueprint.funnels;
    source = "blueprint";
  } else {
    definitions = [GENERIC_FALLBACK_FUNNEL];
    source = "fallback";
  }

  const funnels = definitions.map((def) =>
    evaluateFunnel(
      def,
      source,
      sessions,
      attrs,
      filters.days,
      capabilities,
      rawSummary.lateCount,
      conversionPaths,
    ),
  );

  return {
    rangeDays: filters.days,
    environments: targetEnvs.map((e) => ({
      id: e.id,
      name: e.name,
      appId: e.appId,
      environment: e.environment,
      siteKey: e.siteKey,
    })),
    funnels,
    dataQuality: computeDataQuality({
      sampleSize: sessions.length,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.traffic"],
      lateEventsCount: rawSummary.lateCount,
    }),
  };
}
