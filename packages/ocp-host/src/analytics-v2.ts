import type {
  OcpBlueprintCoverage,
  OcpBlueprintDiff,
  OcpBlueprintSummary,
  OcpCommercialFunnelReport,
  OcpCommercialStageSummary,
  OcpCwvAggregationKind,
  OcpDataQuality,
  OcpDataQualityStatus,
  OcpDeploymentComparison,
  OcpDeploymentComparisonItem,
  OcpExperimentComparison,
  OcpExperimentComparisonItem,
  OcpExperimentVariantMetrics,
  OcpFieldCountItem,
  OcpFormFrictionItem,
  OcpFormFrictionReport,
  OcpInteractionsReport,
  OcpMediaItemReport,
  OcpMediaReport,
  OcpMetricDefinition,
  OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  type OcpAuthPolicy,
  type OcpDailyPageMetricRecord,
  type OcpDeploymentRecord,
  type OcpEnvironmentRecord,
  type OcpHostDeps,
  type OcpLeadAttributionRecord,
  type OcpSessionRecord,
  type OcpTenantScope,
} from "./adapters.js";
import type { ObservabilityFilters } from "./analytics.js";
import { diffBlueprints, getLatestEnvironmentBlueprint, summarizeBlueprint } from "./blueprints.js";
import { sanitizeEventPath } from "./classify.js";

export const SAMPLE_SUFFICIENCY_THRESHOLD = 30;

export function dayString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function startDayIso(days: number, now: Date): string {
  return dayString(new Date(now.getTime() - (days - 1) * 86_400_000));
}

export function startDateMs(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function pct(numerator: number, denominator: number, clampMax?: number): number | null {
  if (!Number.isFinite(denominator) || denominator <= 0) return null;
  const raw = round1((numerator / denominator) * 100);
  if (clampMax !== undefined) {
    return Math.min(clampMax, Math.max(0, raw));
  }
  return Math.max(0, raw);
}

function clampScrollPct(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function computeAvgScrollPct(maxScrollSum: number, exits: number, pageviews = 0): number | null {
  const denom = exits > 0 ? exits : pageviews;
  return denom > 0 ? clampScrollPct(maxScrollSum / denom) : null;
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseStringArray(raw: string | null | undefined): string[] {
  const parsed = parseJson<unknown>(raw, []);
  return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
}

export function parseStringRecord(raw: string | null | undefined): Record<string, string> | null {
  const parsed = parseJson<unknown>(raw, null);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === "string") out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function parseCountMap(raw: string | null | undefined): Record<string, number> {
  const parsed = parseJson<unknown>(raw, null);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      out[k] = Math.floor(v);
    }
  }
  return out;
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches a sanitised URL path against a Blueprint or funnel pattern.
 * Supports:
 * - exact match (`/pricing`)
 * - prefix wildcard ending in `*` (`/articles/*`, `/services*`)
 * - dynamic segment tokens (`/blog/[slug]`, `/docs/[...path]`, `/docs/[[...path]]`)
 */
export function matchPathPattern(path: string, pattern: string): boolean {
  const cleanPath = sanitizeEventPath(path);
  const rawPattern = pattern.trim();
  if (!rawPattern) return false;
  if (rawPattern === "*") return true;

  if (rawPattern.endsWith("*")) {
    const prefix = rawPattern.slice(0, -1);
    const normalizedPrefix = prefix.startsWith("/") ? prefix : `/${prefix}`;
    if (normalizedPrefix.endsWith("/")) {
      return cleanPath === normalizedPrefix.slice(0, -1) || cleanPath.startsWith(normalizedPrefix);
    }
    return cleanPath.startsWith(normalizedPrefix);
  }

  const normalizedPattern = rawPattern.startsWith("/") ? rawPattern : `/${rawPattern}`;
  if (!normalizedPattern.includes("[")) {
    return cleanPath === sanitizeEventPath(normalizedPattern);
  }

  let regexSrc = "^";
  let i = 0;
  while (i < normalizedPattern.length) {
    if (normalizedPattern.startsWith("[[...", i)) {
      const end = normalizedPattern.indexOf("]]", i);
      if (end !== -1) {
        if (regexSrc.endsWith("/")) {
          regexSrc = regexSrc.slice(0, -1) + "(?:/.*)?";
        } else {
          regexSrc += ".*";
        }
        i = end + 2;
        continue;
      }
    }
    if (normalizedPattern.startsWith("[...", i)) {
      const end = normalizedPattern.indexOf("]", i);
      if (end !== -1) {
        regexSrc += ".+";
        i = end + 1;
        continue;
      }
    }
    if (normalizedPattern[i] === "[") {
      const end = normalizedPattern.indexOf("]", i);
      if (end !== -1) {
        regexSrc += "[^/]+";
        i = end + 1;
        continue;
      }
    }
    regexSrc += escapeRegexChar(normalizedPattern[i]!);
    i += 1;
  }
  regexSrc += "/?$";

  try {
    return new RegExp(regexSrc).test(cleanPath);
  } catch {
    return false;
  }
}

export function filterEnvironments(
  envRows: readonly OcpEnvironmentRecord[],
  filters: Pick<ObservabilityFilters, "environmentId">,
): OcpEnvironmentRecord[] {
  if (!filters.environmentId) return [...envRows];
  return envRows.filter((e) => e.id === filters.environmentId);
}

export function collectDeclaredCapabilities(envRows: readonly OcpEnvironmentRecord[]): string[] {
  const caps = new Set<string>();
  for (const env of envRows) {
    for (const cap of parseStringArray(env.capabilitiesJson)) {
      caps.add(cap);
    }
  }
  return [...caps].sort();
}

export function computeBlueprintCoverage(
  summary: OcpBlueprintSummary | null,
): OcpBlueprintCoverage {
  if (!summary) {
    return {
      pageCount: 0,
      sectionCount: 0,
      interactionCount: 0,
      funnelCount: 0,
      coverageLevel: "missing",
    };
  }
  const pageCount = Math.max(0, Math.floor(summary.pageCount));
  const sectionCount = Math.max(0, Math.floor(summary.sectionCount));
  const interactionCount = Math.max(0, Math.floor(summary.interactionCount));
  const funnelCount = Math.max(0, Math.floor(summary.funnelCount));

  let coverageLevel: OcpBlueprintCoverage["coverageLevel"];
  if (pageCount <= 1 || (sectionCount === 0 && interactionCount === 0)) {
    coverageLevel = "minimal";
  } else if ((pageCount >= 4 && sectionCount <= 2) || interactionCount < 2 || funnelCount === 0) {
    coverageLevel = "partial";
  } else {
    coverageLevel = "complete";
  }

  return {
    pageCount,
    sectionCount,
    interactionCount,
    funnelCount,
    coverageLevel,
  };
}

export function computeDataQuality(opts: {
  sampleSize: number;
  windowDays: number;
  instrumentedCapabilities: readonly string[];
  requiredCapabilities?: readonly string[];
  lateEventsCount?: number;
  duplicateEventsCount?: number | null;
  cwvAggregationKind?: OcpCwvAggregationKind;
  blueprintCoverage?: OcpBlueprintCoverage;
  freshnessAgeMinutes?: number | null;
  metricPrecisionNotes?: readonly string[];
  note?: string;
}): OcpDataQuality {
  const instrumentedSet = new Set(opts.instrumentedCapabilities);
  const required = opts.requiredCapabilities ?? [];
  const missingCapabilities = required.filter((cap) => !instrumentedSet.has(cap));
  const sampleSize = Math.max(0, Math.floor(opts.sampleSize));

  let status: OcpDataQualityStatus;
  if (missingCapabilities.length > 0 && sampleSize === 0) {
    status = "not_instrumented";
  } else if (sampleSize === 0) {
    status = "no_activity";
  } else if (sampleSize < SAMPLE_SUFFICIENCY_THRESHOLD) {
    status = "low_sample";
  } else {
    status = "sufficient";
  }

  let note = opts.note;
  if (!note) {
    if (status === "not_instrumented") {
      note = `Missing declared capability: ${missingCapabilities.join(", ")}.`;
    } else if (status === "no_activity") {
      note = `Instrumented, with zero recorded events in the last ${opts.windowDays} days.`;
    } else if (status === "low_sample") {
      note = `Low sample size (${sampleSize} < ${SAMPLE_SUFFICIENCY_THRESHOLD}); treat rates as directional.`;
    }
  }

  const duplicateEventsCount =
    opts.duplicateEventsCount === undefined || opts.duplicateEventsCount === null
      ? null
      : Math.max(0, Math.floor(opts.duplicateEventsCount));

  return {
    sampleSize,
    windowDays: opts.windowDays,
    status,
    instrumentedCapabilities: [...new Set(opts.instrumentedCapabilities)].sort(),
    missingCapabilities,
    lateEventsCount: Math.max(0, Math.floor(opts.lateEventsCount ?? 0)),
    duplicateEventsCount,
    ...(opts.cwvAggregationKind !== undefined
      ? { cwvAggregationKind: opts.cwvAggregationKind }
      : {}),
    ...(opts.blueprintCoverage !== undefined
      ? { blueprintCoverage: opts.blueprintCoverage }
      : {}),
    ...(opts.freshnessAgeMinutes !== undefined
      ? { freshnessAgeMinutes: opts.freshnessAgeMinutes }
      : {}),
    ...(opts.metricPrecisionNotes && opts.metricPrecisionNotes.length > 0
      ? { metricPrecisionNotes: [...opts.metricPrecisionNotes] }
      : {}),
    ...(note ? { note } : {}),
  };
}

function filterSessionRow(row: OcpSessionRecord, filters: ObservabilityFilters): boolean {
  if (filters.environmentId && row.environmentId !== filters.environmentId) return false;
  if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) return false;
  if (filters.channel && filters.channel !== "all" && row.sourceChannel !== filters.channel) return false;
  if (filters.campaign && row.utmCampaign !== filters.campaign) return false;
  if (filters.path) {
    const clean = sanitizeEventPath(filters.path);
    const seq = parseStringArray(row.pageSequenceJson);
    if (row.entryPath !== clean && row.exitPath !== clean && !seq.includes(clean)) return false;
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

function filterDailyPageRow(row: OcpDailyPageMetricRecord, filters: ObservabilityFilters): boolean {
  if (filters.environmentId && row.environmentId !== filters.environmentId) return false;
  if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) return false;
  if (filters.channel && filters.channel !== "all" && row.sourceChannel !== filters.channel) return false;
  if (filters.path && row.path !== sanitizeEventPath(filters.path)) return false;
  return true;
}

function mergeCounts(target: Map<string, number>, additions: Record<string, number>): void {
  for (const [key, count] of Object.entries(additions)) {
    target.set(key, (target.get(key) ?? 0) + count);
  }
}

function sortedFieldCounts(map: Map<string, number>, limit = 10): OcpFieldCountItem[] {
  return [...map.entries()]
    .map(([field, count]) => ({ field, count }))
    .sort((a, b) => b.count - a.count || a.field.localeCompare(b.field))
    .slice(0, limit);
}

function countConfirmedConversionsByPath(attrs: readonly OcpLeadAttributionRecord[]): Map<string, number> {
  const byPath = new Map<string, number>();
  for (const attr of attrs) {
    if (!attr.conversionPath) continue;
    const clean = sanitizeEventPath(attr.conversionPath);
    byPath.set(clean, (byPath.get(clean) ?? 0) + 1);
  }
  return byPath;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1] ?? 0;
  const b = sorted[mid] ?? 0;
  return round1((a + b) / 2);
}

/* ——— 1. Form Friction Report ——— */

export interface OcpFormFrictionItemExtended extends OcpFormFrictionItem {
  completionAttemptRatePct: number | null;
  validationErrorRatePct: number | null;
  lastFocusedFields: OcpFieldCountItem[];
  errorFields: OcpFieldCountItem[];
}

export interface OcpFormFrictionReportResult extends Omit<OcpFormFrictionReport, "items"> {
  rangeDays: number;
  items: OcpFormFrictionItemExtended[];
  totals: {
    starts: number;
    submitAttempts: number;
    validationErrors: number;
    abandons: number;
    confirmedConversions: number;
    completionAttemptRatePct: number | null;
    validationErrorRatePct: number | null;
    abandonRatePct: number | null;
  };
}

const FORM_FRICTION_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "completionAttemptRatePct",
    label: "Completion attempt rate",
    description: "Percentage of form starts that reached a submit attempt (browser_observed).",
    numerator: "submitAttempts",
    denominator: "starts",
    unit: "pct",
  },
  {
    key: "validationErrorRatePct",
    label: "Validation error rate",
    description: "Validation errors recorded relative to form starts.",
    numerator: "validationErrors",
    denominator: "starts",
    unit: "pct",
  },
  {
    key: "abandonRatePct",
    label: "Abandon rate",
    description: "Percentage of form starts abandoned before submission.",
    numerator: "abandons",
    denominator: "starts",
    unit: "pct",
  },
  {
    key: "startToConversionRatePct",
    label: "Host-confirmed conversion rate",
    description: "Host-confirmed lead attributions on the form path relative to form starts.",
    numerator: "confirmedConversions (host_confirmed)",
    denominator: "starts (browser_observed)",
    unit: "pct",
  },
];

export async function getFormFrictionReport(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
): Promise<OcpFormFrictionReportResult> {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, formRows, attrRows, rawSummary] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyFormMetrics(scope, sinceDay),
    deps.storage.listLeadAttributions(scope, sinceDate),
    deps.storage.listRawEventsSummary(scope, sinceDate),
  ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const capabilities = collectDeclaredCapabilities(targetEnvs);
  const confirmedByPath = countConfirmedConversionsByPath(
    attrRows.filter((a) => filterAttrRow(a, filters)),
  );

  const grouped = new Map<
    string,
    {
      formId: string;
      path: string;
      starts: number;
      submitAttempts: number;
      validationErrors: number;
      abandons: number;
      lastFocused: Map<string, number>;
      errors: Map<string, number>;
    }
  >();

  for (const row of formRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.path !== sanitizeEventPath(filters.path)) continue;

    const key = `${row.formId}::${row.path}`;
    const entry = grouped.get(key) ?? {
      formId: row.formId,
      path: row.path,
      starts: 0,
      submitAttempts: 0,
      validationErrors: 0,
      abandons: 0,
      lastFocused: new Map<string, number>(),
      errors: new Map<string, number>(),
    };
    entry.starts += row.starts;
    entry.submitAttempts += row.submitAttempts;
    entry.validationErrors += row.validationErrors;
    entry.abandons += row.abandons;
    mergeCounts(entry.lastFocused, parseCountMap(row.lastFocusedFieldsJson));
    mergeCounts(entry.errors, parseCountMap(row.errorFieldsJson));
    grouped.set(key, entry);
  }

  let totalStarts = 0;
  let totalSubmitAttempts = 0;
  let totalValidationErrors = 0;
  let totalAbandons = 0;
  let totalConfirmed = 0;

  const items: OcpFormFrictionItemExtended[] = [...grouped.values()]
    .map((entry) => {
      const confirmedConversions = confirmedByPath.get(sanitizeEventPath(entry.path)) ?? 0;
      const completionAttemptRatePct = pct(entry.submitAttempts, entry.starts, 100);
      const validationErrorRatePct = pct(entry.validationErrors, entry.starts, 100);
      const abandonRatePct = pct(entry.abandons, entry.starts, 100);
      const startToConversionRatePct = pct(confirmedConversions, entry.starts, 100);
      const topDropOffFields = sortedFieldCounts(entry.lastFocused, 10);
      const topErrorFields = sortedFieldCounts(entry.errors, 10);

      totalStarts += entry.starts;
      totalSubmitAttempts += entry.submitAttempts;
      totalValidationErrors += entry.validationErrors;
      totalAbandons += entry.abandons;
      totalConfirmed += confirmedConversions;

      return {
        formId: entry.formId,
        path: entry.path,
        starts: entry.starts,
        submitAttempts: entry.submitAttempts,
        validationErrors: entry.validationErrors,
        abandons: entry.abandons,
        confirmedConversions,
        startToSubmitRatePct: completionAttemptRatePct,
        startToConversionRatePct,
        abandonRatePct,
        avgErrorCount: entry.starts > 0 ? round3(entry.validationErrors / entry.starts) : null,
        topDropOffFields,
        topErrorFields,
        completionAttemptRatePct,
        validationErrorRatePct,
        lastFocusedFields: topDropOffFields,
        errorFields: topErrorFields,
      };
    })
    .sort((a, b) => b.starts - a.starts || b.abandons - a.abandons);

  const sampleSize = totalStarts + totalSubmitAttempts + totalValidationErrors + totalAbandons;

  return {
    rangeDays: filters.days,
    windowDays: filters.days,
    items,
    totals: {
      starts: totalStarts,
      submitAttempts: totalSubmitAttempts,
      validationErrors: totalValidationErrors,
      abandons: totalAbandons,
      confirmedConversions: totalConfirmed,
      completionAttemptRatePct: pct(totalSubmitAttempts, totalStarts, 100),
      validationErrorRatePct: pct(totalValidationErrors, totalStarts, 100),
      abandonRatePct: pct(totalAbandons, totalStarts, 100),
    },
    metricDefinitions: FORM_FRICTION_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.events"],
      lateEventsCount: rawSummary.lateCount,
    }),
  };
}

/* ——— 2. Interactions Report (CTAs + Navigation + Form Friction) ——— */

export interface OcpInteractionsReportResult extends OcpInteractionsReport {
  rangeDays: number;
  formFriction: OcpFormFrictionReportResult;
}

const INTERACTIONS_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "ctrPct",
    label: "CTA click-through rate",
    description: "Clicks divided by impressions for a declared CTA target.",
    numerator: "clicks",
    denominator: "impressions",
    unit: "pct",
  },
  {
    key: "navigationClicks",
    label: "Navigation clicks",
    description: "Recorded navigation clicks from source path to destination path.",
    numerator: "clicks",
    denominator: "1",
    unit: "count",
  },
];

export async function getInteractionsReport(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
): Promise<OcpInteractionsReportResult> {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, ctaRows, navRows, rawSummary, formFriction] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyCtaMetrics(scope, sinceDay),
    deps.storage.listDailyNavigationMetrics(scope, sinceDay),
    deps.storage.listRawEventsSummary(scope, sinceDate),
    getFormFrictionReport(deps, scope, filters),
  ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const capabilities = collectDeclaredCapabilities(targetEnvs);

  const ctaMap = new Map<
    string,
    {
      targetId: string;
      sectionId: string;
      intent: string;
      path: string;
      impressions: number;
      clicks: number;
    }
  >();

  for (const row of ctaRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.path !== sanitizeEventPath(filters.path)) continue;

    const key = `${row.targetId}::${row.sectionId}::${row.intent}::${row.path}`;
    const entry = ctaMap.get(key) ?? {
      targetId: row.targetId,
      sectionId: row.sectionId,
      intent: row.intent,
      path: row.path,
      impressions: 0,
      clicks: 0,
    };
    entry.impressions += row.impressions;
    entry.clicks += row.clicks;
    ctaMap.set(key, entry);
  }

  const navMap = new Map<
    string,
    { fromPath: string; toPath: string; navRegion: string; label: string; clicks: number }
  >();

  for (const row of navRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.fromPath !== sanitizeEventPath(filters.path)) continue;

    const key = `${row.fromPath}::${row.toPath}::${row.navRegion}::${row.label}`;
    const entry = navMap.get(key) ?? {
      fromPath: row.fromPath,
      toPath: row.toPath,
      navRegion: row.navRegion,
      label: row.label,
      clicks: 0,
    };
    entry.clicks += row.clicks;
    navMap.set(key, entry);
  }

  const ctas = [...ctaMap.values()]
    .map((c) => ({
      targetId: c.targetId,
      sectionId: c.sectionId || null,
      path: c.path,
      intent: c.intent || null,
      impressions: c.impressions,
      clicks: c.clicks,
      sessionsClicked: c.clicks,
      ctrPct: pct(c.clicks, c.impressions),
    }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

  const navigationFlows = [...navMap.values()]
    .map((n) => ({
      fromPath: n.fromPath,
      destinationPath: n.toPath,
      toPath: n.toPath,
      navRegion: n.navRegion || null,
      label: n.label || null,
      clicks: n.clicks,
      sessions: n.clicks,
    }))
    .sort((a, b) => b.clicks - a.clicks);

  const totalCtaEvents = ctas.reduce((s, c) => s + c.impressions + c.clicks, 0);
  const totalNavEvents = navigationFlows.reduce((s, n) => s + n.clicks, 0);
  const sampleSize = totalCtaEvents + totalNavEvents + formFriction.dataQuality.sampleSize;

  return {
    rangeDays: filters.days,
    windowDays: filters.days,
    ctas,
    navigationFlows,
    formFriction,
    metricDefinitions: INTERACTIONS_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.events"],
      lateEventsCount: rawSummary.lateCount,
    }),
  };
}

/* ——— 3. Media Report ——— */

export interface OcpMediaItemReportExtended extends OcpMediaItemReport {
  progress25: number;
  progress50: number;
  progress75: number;
  progress100: number;
}

export interface OcpMediaReportResult extends Omit<OcpMediaReport, "items"> {
  rangeDays: number;
  items: OcpMediaItemReportExtended[];
}

const MEDIA_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "completionRatePct",
    label: "Media completion rate",
    description: "Percentage of media plays reaching 100% progress.",
    numerator: "progress100",
    denominator: "plays",
    unit: "pct",
  },
];

export async function getMediaReport(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
): Promise<OcpMediaReportResult> {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, mediaRows, rawSummary] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyMediaMetrics(scope, sinceDay),
    deps.storage.listRawEventsSummary(scope, sinceDate),
  ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const capabilities = collectDeclaredCapabilities(targetEnvs);

  const grouped = new Map<
    string,
    {
      mediaId: string;
      sectionId: string;
      path: string;
      plays: number;
      progress25: number;
      progress50: number;
      progress75: number;
      progress100: number;
    }
  >();

  for (const row of mediaRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.path !== sanitizeEventPath(filters.path)) continue;

    const key = `${row.mediaId}::${row.sectionId}::${row.path}`;
    const entry = grouped.get(key) ?? {
      mediaId: row.mediaId,
      sectionId: row.sectionId,
      path: row.path,
      plays: 0,
      progress25: 0,
      progress50: 0,
      progress75: 0,
      progress100: 0,
    };
    entry.plays += row.plays;
    entry.progress25 += row.progress25;
    entry.progress50 += row.progress50;
    entry.progress75 += row.progress75;
    entry.progress100 += row.progress100;
    grouped.set(key, entry);
  }

  let totalPlays = 0;
  const items: OcpMediaItemReportExtended[] = [...grouped.values()]
    .map((m) => {
      totalPlays += m.plays;
      return {
        mediaId: m.mediaId,
        path: m.path,
        sectionId: m.sectionId || null,
        plays: m.plays,
        reached25: m.progress25,
        reached50: m.progress50,
        reached75: m.progress75,
        completions: m.progress100,
        progress25: m.progress25,
        progress50: m.progress50,
        progress75: m.progress75,
        progress100: m.progress100,
        completionRatePct: pct(m.progress100, m.plays, 100),
      };
    })
    .sort((a, b) => b.plays - a.plays || b.progress100 - a.progress100);

  return {
    rangeDays: filters.days,
    windowDays: filters.days,
    items,
    metricDefinitions: MEDIA_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize: totalPlays,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.events"],
      lateEventsCount: rawSummary.lateCount,
    }),
  };
}

/* ——— 4. Page & Section Report (Blueprint-merged) ——— */

export interface OcpPageReportRow {
  path: string;
  title: string | null;
  kind: string | null;
  inBlueprint: boolean;
  status: OcpDataQualityStatus;
  pageviews: number;
  sessions: number;
  entries: number;
  exits: number;
  avgScrollPct: number | null;
  exitRatePct: number | null;
  intentClicks: number;
  confirmedLeads: number;
  ctaImpressions: number;
  ctaClicks: number;
  jsErrors: number;
  failedRequests: number;
  avgLcpMs: number | null;
  avgInpMs: number | null;
  avgCls: number | null;
  sectionCount: number;
}

export interface OcpSectionReportRow {
  path: string;
  sectionId: string;
  label: string | null;
  heading: string | null;
  order: number | null;
  inBlueprint: boolean;
  status: OcpDataQualityStatus;
  impressions: number;
  views: number;
  avgActiveViewMs: number | null;
  exitsAfter: number;
  exitAfterCount: number;
  ctaImpressions: number;
  ctaClicks: number;
}

export interface OcpPageAndSectionReport {
  rangeDays: number;
  windowDays: number;
  blueprintHash: string | null;
  pages: OcpPageReportRow[];
  sections: OcpSectionReportRow[];
  metricDefinitions: OcpMetricDefinition[];
  dataQuality: OcpDataQuality;
}

const PAGE_SECTION_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "exitRatePct",
    label: "Exit rate",
    description: "Exits recorded on a path divided by total pageviews.",
    numerator: "exits",
    denominator: "pageviews",
    unit: "pct",
  },
  {
    key: "avgScrollPct",
    label: "Average max scroll depth",
    description: "Mean maximum scroll percentage across sessions exiting on the page.",
    numerator: "maxScrollSum",
    denominator: "exits",
    unit: "pct",
  },
  {
    key: "avgActiveViewMs",
    label: "Average section active view time",
    description: "Visibility-aware active view duration divided by section impressions.",
    numerator: "activeViewMsSum",
    denominator: "impressions",
    unit: "ms",
  },
];

function rowStatus(
  sampleSize: number,
  isInstrumented: boolean,
): OcpDataQualityStatus {
  if (!isInstrumented && sampleSize === 0) return "not_instrumented";
  if (sampleSize === 0) return "no_activity";
  if (sampleSize < SAMPLE_SUFFICIENCY_THRESHOLD) return "low_sample";
  return "sufficient";
}

export async function getPageAndSectionReport(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
): Promise<OcpPageAndSectionReport> {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, pageRows, sectionRows, ctaRows, attrRows, rawSummary] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listDailyPageMetrics(scope, sinceDay),
    deps.storage.listDailySectionMetrics(scope, sinceDay),
    deps.storage.listDailyCtaMetrics(scope, sinceDay),
    deps.storage.listLeadAttributions(scope, sinceDate),
    deps.storage.listRawEventsSummary(scope, sinceDate),
  ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const capabilities = collectDeclaredCapabilities(targetEnvs);
  const trafficInstrumented = capabilities.includes("observability.traffic");
  const engagementInstrumented = capabilities.includes("observability.engagement");

  const primaryEnv = targetEnvs[0] ?? null;
  const latestBp = primaryEnv ? await getLatestEnvironmentBlueprint(deps, primaryEnv.id) : null;
  const blueprint: OcpSiteBlueprint | null = latestBp?.blueprint ?? null;

  const pageMap = new Map<
    string,
    {
      path: string;
      title: string | null;
      kind: string | null;
      inBlueprint: boolean;
      sectionCount: number;
      pageviews: number;
      sessions: number;
      entries: number;
      exits: number;
      maxScrollSum: number;
      intentClicks: number;
      confirmedLeads: number;
      ctaImpressions: number;
      ctaClicks: number;
      jsErrors: number;
      failedRequests: number;
      lcpSumMs: number;
      lcpCount: number;
      inpSumMs: number;
      inpCount: number;
      clsSumMilli: number;
      clsCount: number;
    }
  >();

  const ensurePage = (rawPath: string) => {
    const clean = sanitizeEventPath(rawPath);
    let entry = pageMap.get(clean);
    if (!entry) {
      entry = {
        path: clean,
        title: null,
        kind: null,
        inBlueprint: false,
        sectionCount: 0,
        pageviews: 0,
        sessions: 0,
        entries: 0,
        exits: 0,
        maxScrollSum: 0,
        intentClicks: 0,
        confirmedLeads: 0,
        ctaImpressions: 0,
        ctaClicks: 0,
        jsErrors: 0,
        failedRequests: 0,
        lcpSumMs: 0,
        lcpCount: 0,
        inpSumMs: 0,
        inpCount: 0,
        clsSumMilli: 0,
        clsCount: 0,
      };
      pageMap.set(clean, entry);
    }
    return entry;
  };

  const sectionMap = new Map<
    string,
    {
      path: string;
      sectionId: string;
      label: string | null;
      heading: string | null;
      order: number | null;
      inBlueprint: boolean;
      impressions: number;
      activeViewMsSum: number;
      exitsAfter: number;
      ctaImpressions: number;
      ctaClicks: number;
    }
  >();

  const ensureSection = (rawPath: string, sectionId: string) => {
    const clean = sanitizeEventPath(rawPath);
    const key = `${clean}#${sectionId}`;
    let entry = sectionMap.get(key);
    if (!entry) {
      entry = {
        path: clean,
        sectionId,
        label: null,
        heading: null,
        order: null,
        inBlueprint: false,
        impressions: 0,
        activeViewMsSum: 0,
        exitsAfter: 0,
        ctaImpressions: 0,
        ctaClicks: 0,
      };
      sectionMap.set(key, entry);
    }
    return entry;
  };

  if (blueprint) {
    for (const bpPage of blueprint.pages) {
      if (filters.path && sanitizeEventPath(bpPage.path) !== sanitizeEventPath(filters.path)) continue;
      const p = ensurePage(bpPage.path);
      p.inBlueprint = true;
      p.title = bpPage.title ?? p.title;
      p.kind = bpPage.kind ?? p.kind;
      p.sectionCount = bpPage.sections.length;

      for (const bpSec of bpPage.sections) {
        const s = ensureSection(bpPage.path, bpSec.id);
        s.inBlueprint = true;
        s.label = bpSec.label ?? s.label;
        s.heading = bpSec.heading ?? s.heading;
        s.order = bpSec.order;
      }
    }
  }

  for (const row of pageRows) {
    if (!filterDailyPageRow(row, filters)) continue;
    const p = ensurePage(row.path);
    p.pageviews += row.pageviews;
    p.sessions += row.sessions;
    p.entries += row.entries;
    p.exits += row.exits;
    p.maxScrollSum += row.maxScrollSum;
    p.intentClicks += row.callClicks + row.whatsappClicks + row.bookingClicks + row.formStarts;
    p.jsErrors += row.jsErrors;
    p.failedRequests += row.failedRequests;
    p.lcpSumMs += row.lcpSumMs;
    p.lcpCount += row.lcpCount;
    p.inpSumMs += row.inpSumMs;
    p.inpCount += row.inpCount;
    p.clsSumMilli += row.clsSumMilli;
    p.clsCount += row.clsCount;
  }

  for (const attr of attrRows) {
    if (!filterAttrRow(attr, filters)) continue;
    const pathToCredit = attr.conversionPath || attr.entryPath;
    if (!pathToCredit) continue;
    const clean = sanitizeEventPath(pathToCredit);
    if (filters.path && clean !== sanitizeEventPath(filters.path)) continue;
    ensurePage(clean).confirmedLeads += 1;
  }

  for (const row of sectionRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.path !== sanitizeEventPath(filters.path)) continue;
    const s = ensureSection(row.path, row.sectionId);
    s.impressions += row.impressions;
    s.activeViewMsSum += row.activeViewMsSum;
    s.exitsAfter += row.exitsAfter;
    s.ctaClicks += row.ctaClicks;
  }

  for (const row of ctaRows) {
    if (filters.environmentId && row.environmentId !== filters.environmentId) continue;
    if (filters.device && filters.device !== "all" && row.deviceCategory !== filters.device) continue;
    if (filters.path && row.path !== sanitizeEventPath(filters.path)) continue;
    const p = ensurePage(row.path);
    p.ctaImpressions += row.impressions;
    p.ctaClicks += row.clicks;
    if (row.sectionId) {
      const s = ensureSection(row.path, row.sectionId);
      s.ctaImpressions += row.impressions;
      s.ctaClicks += row.clicks;
    }
  }

  const pages: OcpPageReportRow[] = [...pageMap.values()]
    .map((p) => {
      const sample = Math.max(p.sessions, p.pageviews);
      return {
        path: p.path,
        title: p.title,
        kind: p.kind,
        inBlueprint: p.inBlueprint,
        status: rowStatus(sample, trafficInstrumented),
        pageviews: p.pageviews,
        sessions: p.sessions,
        entries: p.entries,
        exits: p.exits,
        avgScrollPct: computeAvgScrollPct(p.maxScrollSum, p.exits, p.pageviews),
        exitRatePct: pct(p.exits, p.pageviews, 100),
        intentClicks: p.intentClicks,
        confirmedLeads: p.confirmedLeads,
        ctaImpressions: p.ctaImpressions,
        ctaClicks: p.ctaClicks,
        jsErrors: p.jsErrors,
        failedRequests: p.failedRequests,
        avgLcpMs: p.lcpCount > 0 ? Math.round(p.lcpSumMs / p.lcpCount) : null,
        avgInpMs: p.inpCount > 0 ? Math.round(p.inpSumMs / p.inpCount) : null,
        avgCls: p.clsCount > 0 ? round3(p.clsSumMilli / p.clsCount / 1000) : null,
        sectionCount: p.sectionCount,
      };
    })
    .sort((a, b) => b.pageviews - a.pageviews || a.path.localeCompare(b.path));

  const sections: OcpSectionReportRow[] = [...sectionMap.values()]
    .map((s) => ({
      path: s.path,
      sectionId: s.sectionId,
      label: s.label,
      heading: s.heading,
      order: s.order,
      inBlueprint: s.inBlueprint,
      status: rowStatus(s.impressions, engagementInstrumented),
      impressions: s.impressions,
      views: s.impressions,
      avgActiveViewMs: s.impressions > 0 ? Math.round(s.activeViewMsSum / s.impressions) : null,
      exitsAfter: s.exitsAfter,
      exitAfterCount: s.exitsAfter,
      ctaImpressions: s.ctaImpressions,
      ctaClicks: s.ctaClicks,
    }))
    .sort(
      (a, b) =>
        b.impressions - a.impressions ||
        a.path.localeCompare(b.path) ||
        (a.order ?? 999) - (b.order ?? 999),
    );

  const totalPageviews = pages.reduce((sum, p) => sum + p.pageviews, 0);

  return {
    rangeDays: filters.days,
    windowDays: filters.days,
    blueprintHash: latestBp?.record.contentHash ?? null,
    pages,
    sections,
    metricDefinitions: PAGE_SECTION_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize: totalPageviews,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.traffic", "observability.engagement"],
      lateEventsCount: rawSummary.lateCount,
    }),
  };
}

/* ——— 5. Deployment Comparisons ——— */

export interface OcpDeploymentComparisonItemExtended extends OcpDeploymentComparisonItem {
  environmentId: string;
  source: string;
  sampleSize: number;
  jsErrors: number;
  failedRequests: number;
  avgLcpMs: number | null;
  avgInpMs: number | null;
  avgCls: number | null;
  blueprintSummary: OcpBlueprintSummary | null;
  diffFromPrevious: OcpBlueprintDiff | null;
  metricsAttribution: "deployment_id_and_version" | "date_window_estimate";
}

export interface OcpDeploymentComparisonResult extends Omit<OcpDeploymentComparison, "deployments"> {
  rangeDays: number;
  deployments: OcpDeploymentComparisonItemExtended[];
}

const DEPLOYMENT_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "conversionRatePct",
    label: "Deployment conversion rate",
    description: "Host-confirmed lead attributions linked to deployment divided by sessions on that deployment.",
    numerator: "confirmedConversions (host_confirmed)",
    denominator: "sessions",
    unit: "pct",
  },
];

export async function getDeploymentComparisons(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
): Promise<OcpDeploymentComparisonResult> {
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDay = startDayIso(filters.days, now);
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, deployRows, sessionRows, pageRows, attrRows, rawSummary, bpRecords] =
    await Promise.all([
      deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
      deps.storage.listDeployments(scope, 30),
      deps.storage.listSessions(scope, sinceDate),
      deps.storage.listDailyPageMetrics(scope, sinceDay),
      deps.storage.listLeadAttributions(scope, sinceDate),
      deps.storage.listRawEventsSummary(scope, sinceDate),
      deps.storage.listBlueprints(scope, {
        ...(filters.environmentId ? { environmentId: filters.environmentId } : {}),
        limit: 50,
      }),
    ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const capabilities = collectDeclaredCapabilities(targetEnvs);
  const filteredDeploys = deployRows
    .filter((d) => !filters.environmentId || d.environmentId === filters.environmentId)
    .sort((a, b) => b.deployedAt.getTime() - a.deployedAt.getTime());

  const sessions = sessionRows.filter((s) => filterSessionRow(s, filters));
  const attrs = attrRows.filter((a) => filterAttrRow(a, filters));
  const pages = pageRows.filter((p) => filterDailyPageRow(p, filters));

  const bpById = new Map(bpRecords.map((bp) => [bp.id, bp]));
  const bpByHash = new Map(bpRecords.map((bp) => [`${bp.environmentId}::${bp.contentHash}`, bp]));

  const findBlueprintForDeployment = (dep: OcpDeploymentRecord) => {
    if (dep.blueprintId && bpById.has(dep.blueprintId)) return bpById.get(dep.blueprintId)!;
    if (dep.blueprintHash) {
      const match = bpByHash.get(`${dep.environmentId}::${dep.blueprintHash}`);
      if (match) return match;
    }
    return null;
  };

  // Precompute active time windows per deployment (same environment) for vitals/error rollups
  const deploysByEnv = new Map<string, OcpDeploymentRecord[]>();
  for (const dep of filteredDeploys) {
    const list = deploysByEnv.get(dep.environmentId) ?? [];
    list.push(dep);
    deploysByEnv.set(dep.environmentId, list);
  }

  const items: OcpDeploymentComparisonItemExtended[] = filteredDeploys.map((dep, idx) => {
    const envDeploys = deploysByEnv.get(dep.environmentId) ?? [];
    const envIdx = envDeploys.findIndex((d) => d.id === dep.id);
    const newerDep = envIdx > 0 ? envDeploys[envIdx - 1] ?? null : null;
    const prevDep = envIdx >= 0 && envIdx + 1 < envDeploys.length ? envDeploys[envIdx + 1] ?? null : null;

    const depSessions = sessions.filter(
      (s) =>
        s.environmentId === dep.environmentId &&
        (s.deploymentId === dep.id || (!s.deploymentId && s.appVersion === dep.appVersion)),
    );
    const depAttrs = attrs.filter(
      (a) =>
        a.environmentId === dep.environmentId &&
        (a.deploymentId === dep.id || (!a.deploymentId && a.appVersion === dep.appVersion)),
    );

    const startDay = dayString(dep.deployedAt);
    const endDay = newerDep ? dayString(newerDep.deployedAt) : dayString(now);
    const windowPageRows = pages.filter(
      (p) => p.environmentId === dep.environmentId && p.day >= startDay && p.day <= endDay,
    );

    let lcpSumMs = 0;
    let lcpCount = 0;
    let inpSumMs = 0;
    let inpCount = 0;
    let clsSumMilli = 0;
    let clsCount = 0;
    let jsErrors = 0;
    let failedRequests = 0;
    for (const p of windowPageRows) {
      lcpSumMs += p.lcpSumMs;
      lcpCount += p.lcpCount;
      inpSumMs += p.inpSumMs;
      inpCount += p.inpCount;
      clsSumMilli += p.clsSumMilli;
      clsCount += p.clsCount;
      jsErrors += p.jsErrors;
      failedRequests += p.failedRequests;
    }

    const sessionPageviews = depSessions.reduce((sum, s) => sum + s.pageCount, 0);
    const conversionIntents = depSessions.reduce((sum, s) => sum + s.intentCount, 0);
    const confirmedConversions = depAttrs.length;
    const avgActiveTimeMs =
      depSessions.length > 0
        ? Math.round(depSessions.reduce((sum, s) => sum + s.activeTimeMs, 0) / depSessions.length)
        : null;
    const avgMaxScrollPct =
      depSessions.length > 0
        ? clampScrollPct(
            depSessions.reduce((sum, s) => sum + s.maxScrollPct, 0) / depSessions.length,
          )
        : null;

    const avgLcpMs = lcpCount > 0 ? Math.round(lcpSumMs / lcpCount) : null;
    const avgInpMs = inpCount > 0 ? Math.round(inpSumMs / inpCount) : null;
    const avgCls = clsCount > 0 ? round3(clsSumMilli / clsCount / 1000) : null;
    const cwvAggregation: OcpCwvAggregationKind =
      lcpCount > 0 || inpCount > 0 || clsCount > 0 ? "weighted_daily_mean" : "unavailable";

    const bpRec = findBlueprintForDeployment(dep);
    const bpObj = bpRec ? parseJson<OcpSiteBlueprint | null>(bpRec.blueprintJson, null) : null;
    const bpSummary = bpRec
      ? parseJson<OcpBlueprintSummary | null>(bpRec.summaryJson, null) ??
        (bpObj ? summarizeBlueprint(bpObj, { id: bpRec.id }) : null)
      : null;

    const prevBpRec = prevDep ? findBlueprintForDeployment(prevDep) : null;
    const prevBpObj = prevBpRec ? parseJson<OcpSiteBlueprint | null>(prevBpRec.blueprintJson, null) : null;
    const diffFromPrevious = bpObj ? diffBlueprints(prevBpObj, bpObj) : null;

    const lastSeenAt =
      depSessions.length > 0
        ? new Date(Math.max(...depSessions.map((s) => s.lastSeenAt.getTime()))).toISOString()
        : (newerDep?.deployedAt.toISOString() ?? dep.deployedAt.toISOString());

    const usedExactId = depSessions.some((s) => s.deploymentId === dep.id);
    const metricsAttribution =
      usedExactId || idx >= 0 ? "deployment_id_and_version" : "date_window_estimate";

    return {
      deploymentId: dep.id,
      environmentId: dep.environmentId,
      appVersion: dep.appVersion,
      gitSha: dep.gitSha,
      source: dep.source,
      firstSeenAt: dep.deployedAt.toISOString(),
      lastSeenAt,
      sessions: depSessions.length,
      sampleSize: depSessions.length,
      pageviews: sessionPageviews,
      conversionIntents,
      confirmedConversions,
      conversionRatePct: pct(confirmedConversions, depSessions.length, 100),
      avgActiveTimeMs,
      avgMaxScrollPct,
      clientErrors: jsErrors + failedRequests,
      jsErrors,
      failedRequests,
      lcpP75Ms: null,
      inpP75Ms: null,
      clsP75: null,
      lcpAvgMs: avgLcpMs,
      inpAvgMs: avgInpMs,
      clsAvg: avgCls,
      cwvAggregation,
      avgLcpMs,
      avgInpMs,
      avgCls,
      blueprintHash: dep.blueprintHash ?? bpRec?.contentHash ?? null,
      blueprintSummary: bpSummary,
      diffFromPrevious,
      metricsAttribution,
    };
  });

  const delta: Record<string, number | null> = {};
  if (items.length >= 2) {
    const latest = items[0]!;
    const prev = items[1]!;
    delta.sessionsDelta = latest.sessions - prev.sessions;
    delta.conversionRatePts =
      latest.conversionRatePct !== null && prev.conversionRatePct !== null
        ? round1(latest.conversionRatePct - prev.conversionRatePct)
        : null;
    delta.clientErrorsDelta = latest.clientErrors - prev.clientErrors;
    delta.lcpMsDelta =
      latest.avgLcpMs !== null && prev.avgLcpMs !== null ? latest.avgLcpMs - prev.avgLcpMs : null;
  }

  const totalSessions = items.reduce((sum, d) => sum + d.sessions, 0);
  const anyCwv = items.some((d) => d.cwvAggregation === "weighted_daily_mean");
  const cwvAggregationKind: OcpCwvAggregationKind = anyCwv ? "weighted_daily_mean" : "unavailable";
  const precisionNotes: string[] = [
    "Duplicate event drop counts are not persisted in daily rollups.",
  ];
  if (anyCwv) {
    precisionNotes.push(
      "Core Web Vitals are weighted daily means derived from daily sum/count rollups, not measured p75 percentiles.",
    );
  }

  return {
    rangeDays: filters.days,
    windowDays: filters.days,
    deployments: items,
    delta,
    metricDefinitions: DEPLOYMENT_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize: totalSessions,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.traffic"],
      lateEventsCount: rawSummary.lateCount,
      duplicateEventsCount: null,
      cwvAggregationKind,
      metricPrecisionNotes: precisionNotes,
    }),
  };
}

/* ——— 6. Experiment Comparisons ——— */

export type OcpExperimentSampleStatus = "insufficient" | "low_sample" | "sufficient";

export interface OcpExperimentVariantMetricsExtended extends OcpExperimentVariantMetrics {
  confirmedLeads: number;
  wonDeals: number;
  attributedRevenueCents: number | null;
  sampleStatus: OcpExperimentSampleStatus;
}

export interface OcpExperimentComparisonItemExtended
  extends Omit<OcpExperimentComparisonItem, "variants"> {
  experimentKey: string;
  variants: OcpExperimentVariantMetricsExtended[];
}

export interface OcpExperimentComparisonResult
  extends Omit<OcpExperimentComparison, "experiments"> {
  rangeDays: number;
  revenueVisible: boolean;
  experiments: OcpExperimentComparisonItemExtended[];
}

const EXPERIMENT_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "conversionRatePct",
    label: "Variant conversion rate",
    description: "Host-confirmed leads divided by sessions tagged with the experiment variant.",
    numerator: "confirmedLeads (host_confirmed)",
    denominator: "sessions",
    unit: "pct",
  },
];

function variantSampleStatus(sessions: number): OcpExperimentSampleStatus {
  if (sessions <= 0) return "insufficient";
  if (sessions < SAMPLE_SUFFICIENCY_THRESHOLD) return "low_sample";
  return "sufficient";
}

export async function getExperimentComparisons(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
  policy: Pick<OcpAuthPolicy, "canReadFinance"> = {},
): Promise<OcpExperimentComparisonResult> {
  const canSeeFinance = Boolean(policy.canReadFinance);
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDate = startDateMs(filters.days, now);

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
  const outcomesMap = deps.outcomes ? await deps.outcomes.getOutcomes(scope, attrs) : new Map();

  const primaryEnv = targetEnvs[0] ?? null;
  const latestBp = primaryEnv ? await getLatestEnvironmentBlueprint(deps, primaryEnv.id) : null;
  const declaredExperiments = latestBp?.blueprint.experiments ?? [];

  type VariantBucket = {
    variant: string;
    sessions: number;
    pageviews: number;
    conversionIntents: number;
    confirmedLeads: number;
    wonDeals: number;
    revenueCents: number;
    activeTimeSum: number;
    maxScrollSum: number;
  };
  type ExpBucket = {
    experimentId: string;
    name: string | null;
    status: "draft" | "active" | "paused" | "completed" | "observed_only";
    primaryMetric: string | null;
    variants: Map<string, VariantBucket>;
  };

  const expMap = new Map<string, ExpBucket>();
  const ensureExp = (key: string): ExpBucket => {
    let e = expMap.get(key);
    if (!e) {
      e = {
        experimentId: key,
        name: null,
        status: "observed_only",
        primaryMetric: null,
        variants: new Map<string, VariantBucket>(),
      };
      expMap.set(key, e);
    }
    return e;
  };
  const ensureVariant = (exp: ExpBucket, variant: string): VariantBucket => {
    let v = exp.variants.get(variant);
    if (!v) {
      v = {
        variant,
        sessions: 0,
        pageviews: 0,
        conversionIntents: 0,
        confirmedLeads: 0,
        wonDeals: 0,
        revenueCents: 0,
        activeTimeSum: 0,
        maxScrollSum: 0,
      };
      exp.variants.set(variant, v);
    }
    return v;
  };

  for (const bpExp of declaredExperiments) {
    const exp = ensureExp(bpExp.id);
    exp.name = bpExp.name;
    exp.status = bpExp.status ?? "active";
    exp.primaryMetric = bpExp.primaryMetric ?? null;
    for (const variant of bpExp.variants) {
      ensureVariant(exp, variant);
    }
  }

  for (const s of sessions) {
    const record = parseStringRecord(s.experimentsJson);
    if (!record) continue;
    for (const [expKey, variant] of Object.entries(record)) {
      const exp = ensureExp(expKey);
      const v = ensureVariant(exp, variant);
      v.sessions += 1;
      v.pageviews += s.pageCount;
      v.conversionIntents += s.intentCount;
      v.activeTimeSum += s.activeTimeMs;
      v.maxScrollSum += s.maxScrollPct;
    }
  }

  for (const a of attrs) {
    const record = parseStringRecord(a.experimentsJson);
    if (!record) continue;
    const outcome = outcomesMap.get(a.id);
    const isWon = outcome?.wonCustomer === true || outcome?.status === "won";
    const rev = isWon ? (outcome?.valueCents ?? 0) : 0;
    for (const [expKey, variant] of Object.entries(record)) {
      const exp = ensureExp(expKey);
      const v = ensureVariant(exp, variant);
      v.confirmedLeads += 1;
      if (isWon) {
        v.wonDeals += 1;
        v.revenueCents += rev;
      }
    }
  }

  let totalTaggedSessions = 0;
  const experiments: OcpExperimentComparisonItemExtended[] = [...expMap.values()]
    .map((exp) => {
      const variants: OcpExperimentVariantMetricsExtended[] = [...exp.variants.values()]
        .map((v) => {
          totalTaggedSessions += v.sessions;
          return {
            variant: v.variant,
            sessions: v.sessions,
            pageviews: v.pageviews,
            conversionIntents: v.conversionIntents,
            confirmedConversions: v.confirmedLeads,
            confirmedLeads: v.confirmedLeads,
            conversionRatePct: pct(v.confirmedLeads, v.sessions, 100),
            wonDeals: v.wonDeals,
            attributedRevenueCents: canSeeFinance ? v.revenueCents : null,
            avgActiveTimeMs: v.sessions > 0 ? Math.round(v.activeTimeSum / v.sessions) : null,
            avgMaxScrollPct:
              v.sessions > 0 ? clampScrollPct(v.maxScrollSum / v.sessions) : null,
            sampleStatus: variantSampleStatus(v.sessions),
          };
        })
        .sort((a, b) => b.sessions - a.sessions || a.variant.localeCompare(b.variant));

      const sufficientVariants = variants.filter((v) => v.sampleStatus === "sufficient").length;
      const sampleSufficient = sufficientVariants >= 2 || (variants.length === 1 && sufficientVariants === 1);

      return {
        experimentId: exp.experimentId,
        experimentKey: exp.experimentId,
        name: exp.name,
        status: exp.status,
        primaryMetric: exp.primaryMetric,
        variants,
        sampleSufficient,
      };
    })
    .sort((a, b) => {
      const aSessions = a.variants.reduce((s, v) => s + v.sessions, 0);
      const bSessions = b.variants.reduce((s, v) => s + v.sessions, 0);
      return bSessions - aSessions || a.experimentId.localeCompare(b.experimentId);
    });

  return {
    rangeDays: filters.days,
    windowDays: filters.days,
    revenueVisible: canSeeFinance,
    experiments,
    metricDefinitions: EXPERIMENT_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize: totalTaggedSessions,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["observability.events"],
      lateEventsCount: rawSummary.lateCount,
    }),
  };
}

/* ——— 7. Commercial Funnel Report (Host-Confirmed Outcomes) ——— */

export interface OcpCommercialFunnelReportResult extends OcpCommercialFunnelReport {
  rangeDays: number;
  enquiries: number;
  qualified: number;
  opportunities: number;
  confirmedBookings: number;
  wonCustomers: number;
  totalRevenueCents: number | null;
  unknownAttributionCount: number;
  medianResponseMinutes: number | null;
  pipelineStages: Array<{ pipelineName: string; stageName: string; count: number }>;
  byChannel: Array<{
    channel: string;
    enquiries: number;
    wonCustomers: number;
    revenueCents: number | null;
  }>;
  byCampaign: Array<{
    campaign: string;
    utmSource: string | null;
    utmMedium: string | null;
    enquiries: number;
    wonCustomers: number;
    revenueCents: number | null;
  }>;
  byEntryPath: Array<{
    path: string;
    enquiries: number;
    wonCustomers: number;
  }>;
  recentAttributions: Array<{
    id: string;
    sourceChannel: string;
    entryPath: string | null;
    conversionPath: string | null;
    utmCampaign: string | null;
    sessionKey: string | null;
    submittedAt: string;
    opportunityId: string | null;
    pipelineName: string | null;
    stageName: string | null;
    qualified: boolean;
    confirmedBooking: boolean;
    wonCustomer: boolean;
    status: "open" | "won" | "lost" | null;
    responseMinutes: number | null;
    valueCents: number | null;
  }>;
}

const COMMERCIAL_DEFINITIONS: OcpMetricDefinition[] = [
  {
    key: "enquiries",
    label: "Host-confirmed enquiries",
    description: "Total host-confirmed lead attributions recorded within the window.",
    numerator: "leadAttributions",
    denominator: "1",
    unit: "count",
  },
  {
    key: "wonCustomers",
    label: "Won customers",
    description: "Attributed enquiries marked wonCustomer=true or status='won' by the host outcomes adapter.",
    numerator: "wonCustomers",
    denominator: "1",
    unit: "count",
  },
  {
    key: "unknownAttributionCount",
    label: "Unknown attributions",
    description: "Host-confirmed attributions with missing/unknown channel or missing sessionKey.",
    numerator: "unknownAttributions",
    denominator: "1",
    unit: "count",
  },
];

export async function getCommercialFunnelReport(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  filters: ObservabilityFilters,
  policy: Pick<OcpAuthPolicy, "canReadFinance"> = {},
): Promise<OcpCommercialFunnelReportResult> {
  const canSeeFinance = Boolean(policy.canReadFinance);
  const now = (deps.clock ?? defaultOcpClock).now();
  const sinceDate = startDateMs(filters.days, now);

  const [envRows, attrRows, rawSummary] = await Promise.all([
    deps.storage.listEnvironments({ scope: "business", orgId: scope.orgId, businessId: scope.businessId }),
    deps.storage.listLeadAttributions(scope, sinceDate),
    deps.storage.listRawEventsSummary(scope, sinceDate),
  ]);

  const targetEnvs = filterEnvironments(envRows, filters);
  const capabilities = collectDeclaredCapabilities(targetEnvs);
  const attrs = attrRows.filter((a) => filterAttrRow(a, filters));
  const outcomesMap = deps.outcomes ? await deps.outcomes.getOutcomes(scope, attrs) : new Map();

  let enquiries = 0;
  let qualified = 0;
  let opportunitiesCount = 0;
  let confirmedBookings = 0;
  let wonCustomers = 0;
  let totalRevenue = 0;
  let unknownAttributionCount = 0;
  const responseMinutesList: number[] = [];

  const pipelineStageMap = new Map<string, { pipelineName: string; stageName: string; count: number }>();
  const byChannelMap = new Map<string, { channel: string; enquiries: number; wonCustomers: number; revenueCents: number }>();
  const byCampaignMap = new Map<
    string,
    { campaign: string; utmSource: string | null; utmMedium: string | null; enquiries: number; wonCustomers: number; revenueCents: number }
  >();
  const byEntryPathMap = new Map<string, { path: string; enquiries: number; wonCustomers: number }>();

  const recentAttributions: OcpCommercialFunnelReportResult["recentAttributions"] = [];

  for (const attr of attrs) {
    enquiries += 1;
    const outcome = outcomesMap.get(attr.id);
    const isQualified = outcome?.qualified === true;
    const opportunityId = outcome?.opportunityId ?? attr.opportunityId ?? null;
    const hasOpportunity = Boolean(opportunityId);
    const isConfirmedBooking = outcome?.confirmedBooking === true;
    const isWon = outcome?.wonCustomer === true || outcome?.status === "won";
    const rev = isWon ? (outcome?.valueCents ?? 0) : 0;

    if (isQualified) qualified += 1;
    if (hasOpportunity) {
      opportunitiesCount += 1;
      const pName = outcome?.pipelineName?.trim() || "Unspecified pipeline";
      const sName = outcome?.stageName?.trim() || "Unspecified stage";
      const psKey = `${pName}::${sName}`;
      const ps = pipelineStageMap.get(psKey) ?? { pipelineName: pName, stageName: sName, count: 0 };
      ps.count += 1;
      pipelineStageMap.set(psKey, ps);
    }
    if (isConfirmedBooking) confirmedBookings += 1;
    if (isWon) {
      wonCustomers += 1;
      totalRevenue += rev;
    }

    const channel = attr.sourceChannel?.trim() || "unknown";
    if (channel === "unknown" || !attr.sessionKey?.trim()) {
      unknownAttributionCount += 1;
    }

    if (outcome?.responseMinutes !== null && outcome?.responseMinutes !== undefined) {
      responseMinutesList.push(outcome.responseMinutes);
    }

    const ch = byChannelMap.get(channel) ?? { channel, enquiries: 0, wonCustomers: 0, revenueCents: 0 };
    ch.enquiries += 1;
    if (isWon) {
      ch.wonCustomers += 1;
      ch.revenueCents += rev;
    }
    byChannelMap.set(channel, ch);

    if (attr.utmCampaign?.trim()) {
      const cKey = `${attr.utmSource ?? ""}|${attr.utmMedium ?? ""}|${attr.utmCampaign}`;
      const camp = byCampaignMap.get(cKey) ?? {
        campaign: attr.utmCampaign,
        utmSource: attr.utmSource,
        utmMedium: attr.utmMedium,
        enquiries: 0,
        wonCustomers: 0,
        revenueCents: 0,
      };
      camp.enquiries += 1;
      if (isWon) {
        camp.wonCustomers += 1;
        camp.revenueCents += rev;
      }
      byCampaignMap.set(cKey, camp);
    }

    if (attr.entryPath?.trim()) {
      const epPath = sanitizeEventPath(attr.entryPath);
      const ep = byEntryPathMap.get(epPath) ?? { path: epPath, enquiries: 0, wonCustomers: 0 };
      ep.enquiries += 1;
      if (isWon) ep.wonCustomers += 1;
      byEntryPathMap.set(epPath, ep);
    }

    if (recentAttributions.length < 30) {
      recentAttributions.push({
        id: attr.id,
        sourceChannel: channel,
        entryPath: attr.entryPath,
        conversionPath: attr.conversionPath,
        utmCampaign: attr.utmCampaign,
        sessionKey: attr.sessionKey,
        submittedAt: attr.submittedAt.toISOString(),
        opportunityId,
        pipelineName: outcome?.pipelineName ?? null,
        stageName: outcome?.stageName ?? null,
        qualified: isQualified,
        confirmedBooking: isConfirmedBooking,
        wonCustomer: isWon,
        status: outcome?.status ?? null,
        responseMinutes: outcome?.responseMinutes ?? null,
        valueCents: canSeeFinance ? (outcome?.valueCents ?? null) : null,
      });
    }
  }

  const medianResponseMinutes = median(responseMinutesList);
  const stages: OcpCommercialStageSummary[] = [
    {
      stage: "enquiries",
      label: "Enquiries (host-confirmed)",
      count: enquiries,
      conversionFromStartPct: enquiries > 0 ? 100 : null,
      conversionFromPrevPct: null,
      medianHoursToStage:
        medianResponseMinutes !== null ? round1(medianResponseMinutes / 60) : null,
    },
    {
      stage: "qualified",
      label: "Qualified",
      count: qualified,
      conversionFromStartPct: pct(qualified, enquiries, 100),
      conversionFromPrevPct: pct(qualified, enquiries, 100),
      medianHoursToStage: null,
    },
    {
      stage: "opportunities",
      label: "Opportunities",
      count: opportunitiesCount,
      conversionFromStartPct: pct(opportunitiesCount, enquiries, 100),
      conversionFromPrevPct: pct(opportunitiesCount, qualified > 0 ? qualified : enquiries, 100),
      medianHoursToStage: null,
    },
    {
      stage: "confirmed_bookings",
      label: "Confirmed bookings",
      count: confirmedBookings,
      conversionFromStartPct: pct(confirmedBookings, enquiries, 100),
      conversionFromPrevPct: pct(
        confirmedBookings,
        opportunitiesCount > 0 ? opportunitiesCount : enquiries,
        100,
      ),
      medianHoursToStage: null,
    },
    {
      stage: "won_customers",
      label: "Won customers",
      count: wonCustomers,
      conversionFromStartPct: pct(wonCustomers, enquiries, 100),
      conversionFromPrevPct: pct(
        wonCustomers,
        confirmedBookings > 0
          ? confirmedBookings
          : opportunitiesCount > 0
            ? opportunitiesCount
            : enquiries,
        100,
      ),
      medianHoursToStage: null,
    },
  ];

  const totalRevenueCents = canSeeFinance ? totalRevenue : null;

  return {
    rangeDays: filters.days,
    windowDays: filters.days,
    stages,
    attributedLeads: enquiries,
    wonCount: wonCustomers,
    wonRevenueCents: totalRevenueCents,
    totalRevenueCents,
    revenueVisible: canSeeFinance,
    enquiries,
    qualified,
    opportunities: opportunitiesCount,
    confirmedBookings,
    wonCustomers,
    unknownAttributionCount,
    medianResponseMinutes,
    pipelineStages: [...pipelineStageMap.values()].sort((a, b) => b.count - a.count),
    byChannel: [...byChannelMap.values()]
      .map((c) => ({
        channel: c.channel,
        enquiries: c.enquiries,
        wonCustomers: c.wonCustomers,
        revenueCents: canSeeFinance ? c.revenueCents : null,
      }))
      .sort((a, b) => b.enquiries - a.enquiries),
    byCampaign: [...byCampaignMap.values()]
      .map((c) => ({
        campaign: c.campaign,
        utmSource: c.utmSource,
        utmMedium: c.utmMedium,
        enquiries: c.enquiries,
        wonCustomers: c.wonCustomers,
        revenueCents: canSeeFinance ? c.revenueCents : null,
      }))
      .sort((a, b) => b.enquiries - a.enquiries)
      .slice(0, 20),
    byEntryPath: [...byEntryPathMap.values()].sort((a, b) => b.enquiries - a.enquiries).slice(0, 20),
    recentAttributions,
    metricDefinitions: COMMERCIAL_DEFINITIONS,
    dataQuality: computeDataQuality({
      sampleSize: enquiries,
      windowDays: filters.days,
      instrumentedCapabilities: capabilities,
      requiredCapabilities: ["attribution.outcomes"],
      lateEventsCount: rawSummary.lateCount,
    }),
  };
}
