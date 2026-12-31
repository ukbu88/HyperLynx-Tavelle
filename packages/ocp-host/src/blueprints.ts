import {
  OcpBusinessContextInputSchema,
  OcpBusinessContextSchema,
  OcpSiteBlueprintSchema,
  canonicalJsonStringify,
  type OcpBlueprintDiff,
  type OcpBlueprintSummary,
  type OcpBusinessContext,
  type OcpBusinessContextInput,
  type OcpSiteBlueprint,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpBlueprintRecord,
  type OcpEnvironmentRecord,
  type OcpHostDeps,
  type OcpTenantScope,
} from "./adapters.js";
import { sha256Hex } from "./crypto.js";

function stripVolatileBlueprintFields(input: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "contentHash") continue;
    if (key === "generator" && value && typeof value === "object" && !Array.isArray(value)) {
      const genCopy: Record<string, unknown> = {};
      for (const [gk, gv] of Object.entries(value as Record<string, unknown>)) {
        if (gk === "extractedAt") continue;
        genCopy[gk] = gv;
      }
      copy.generator = genCopy;
      continue;
    }
    copy[key] = value;
  }
  return copy;
}

/**
 * Computes the deterministic SHA-256 canonical hash of a Site Blueprint,
 * excluding `contentHash` and volatile `generator.extractedAt`.
 * Pure Web Crypto (zero `node:*` imports).
 */
export async function computeBlueprintCanonicalHash(
  blueprintWithoutHash: Omit<OcpSiteBlueprint, "contentHash"> & { contentHash?: string },
): Promise<string> {
  const sanitized = stripVolatileBlueprintFields(
    blueprintWithoutHash as unknown as Record<string, unknown>,
  );
  return sha256Hex(canonicalJsonStringify(sanitized));
}

function countBlueprintEntities(blueprint: OcpSiteBlueprint) {
  let sectionCount = 0;
  let interactionCount = 0;
  for (const page of blueprint.pages) {
    sectionCount += page.sections.length;
    interactionCount += page.interactions.length;
    for (const section of page.sections) {
      interactionCount += section.interactions.length;
    }
  }
  return {
    pageCount: blueprint.pages.length,
    sectionCount,
    interactionCount,
    funnelCount: blueprint.funnels.length,
  };
}

/** Produces a compact, deterministic `OcpBlueprintSummary` for lists and intelligence bundles. */
export function summarizeBlueprint(
  blueprint: OcpSiteBlueprint,
  meta?: { id?: string },
): OcpBlueprintSummary {
  const counts = countBlueprintEntities(blueprint);
  return {
    ...(meta?.id ? { id: meta.id } : {}),
    contentHash: blueprint.contentHash,
    appId: blueprint.appId,
    appVersion: blueprint.appVersion,
    gitSha: blueprint.gitSha ?? null,
    extractedAt: blueprint.generator.extractedAt,
    pageCount: counts.pageCount,
    sectionCount: counts.sectionCount,
    interactionCount: counts.interactionCount,
    funnelCount: counts.funnelCount,
    offerCount: blueprint.offers.length,
    permittedTargetCount: blueprint.permittedChangeTargets.length,
    experimentCount: blueprint.experiments.length,
    routes: blueprint.pages.map((p) => {
      let pageInteractions = p.interactions.length;
      for (const s of p.sections) pageInteractions += s.interactions.length;
      return {
        path: p.path,
        ...(p.title !== undefined ? { title: p.title } : {}),
        ...(p.kind !== undefined ? { kind: p.kind } : {}),
        sectionCount: p.sections.length,
        interactionCount: pageInteractions,
      };
    }),
    funnels: blueprint.funnels.map((f) => ({
      id: f.id,
      name: f.name,
      stepCount: f.steps.length,
      ...(f.primary !== undefined ? { primary: f.primary } : {}),
    })),
    offers: blueprint.offers.map((o) => ({
      id: o.id,
      name: o.name,
      kind: o.kind,
      ...(o.routePath !== undefined ? { routePath: o.routePath } : {}),
    })),
    permittedChangeTargets: blueprint.permittedChangeTargets.map((t) => ({
      id: t.id,
      kind: t.kind,
      ...(t.routePath !== undefined ? { routePath: t.routePath } : {}),
      ...(t.sectionId !== undefined ? { sectionId: t.sectionId } : {}),
    })),
  };
}

function sortedUnique(items: Iterable<string>): string[] {
  return [...new Set(items)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function collectBlueprintMaps(bp: OcpSiteBlueprint) {
  const pages = new Map<string, string>();
  const sections = new Map<string, string>();
  const interactions = new Set<string>();
  const funnels = new Map<string, string>();

  for (const page of bp.pages) {
    pages.set(page.path, page.contentHash.toLowerCase());
    for (const inter of page.interactions) {
      interactions.add(`${page.path}::${inter.id}`);
    }
    for (const sec of page.sections) {
      const secKey = `${page.path}#${sec.id}`;
      const secDigest = sec.contentHash
        ? sec.contentHash.toLowerCase()
        : canonicalJsonStringify({
            label: sec.label,
            heading: sec.heading,
            order: sec.order,
            summary: sec.summary,
            wordCount: sec.wordCount,
            interactions: sec.interactions.map((i) => i.id).sort(),
          });
      sections.set(secKey, secDigest);
      for (const inter of sec.interactions) {
        interactions.add(`${secKey}::${inter.id}`);
      }
    }
  }

  for (const funnel of bp.funnels) {
    funnels.set(
      funnel.id,
      canonicalJsonStringify({
        name: funnel.name,
        description: funnel.description,
        primary: funnel.primary,
        steps: funnel.steps,
      }),
    );
  }

  return { pages, sections, interactions, funnels };
}

/** Deterministically diffs two Site Blueprints across pages, sections, interactions, and funnels. */
export function diffBlueprints(
  prev: OcpSiteBlueprint | null,
  next: OcpSiteBlueprint,
): OcpBlueprintDiff {
  const nextMaps = collectBlueprintMaps(next);
  if (!prev) {
    return {
      fromHash: null,
      toHash: next.contentHash,
      addedPages: sortedUnique(nextMaps.pages.keys()),
      removedPages: [],
      changedPages: [],
      addedSections: sortedUnique(nextMaps.sections.keys()),
      removedSections: [],
      changedSections: [],
      addedInteractions: sortedUnique(nextMaps.interactions),
      removedInteractions: [],
      addedFunnels: sortedUnique(nextMaps.funnels.keys()),
      removedFunnels: [],
      changedFunnels: [],
    };
  }

  const prevMaps = collectBlueprintMaps(prev);

  const addedPages: string[] = [];
  const removedPages: string[] = [];
  const changedPages: string[] = [];
  for (const [k, hash] of nextMaps.pages) {
    if (!prevMaps.pages.has(k)) addedPages.push(k);
    else if (prevMaps.pages.get(k) !== hash) changedPages.push(k);
  }
  for (const k of prevMaps.pages.keys()) {
    if (!nextMaps.pages.has(k)) removedPages.push(k);
  }

  const addedSections: string[] = [];
  const removedSections: string[] = [];
  const changedSections: string[] = [];
  for (const [k, digest] of nextMaps.sections) {
    if (!prevMaps.sections.has(k)) addedSections.push(k);
    else if (prevMaps.sections.get(k) !== digest) changedSections.push(k);
  }
  for (const k of prevMaps.sections.keys()) {
    if (!nextMaps.sections.has(k)) removedSections.push(k);
  }

  const addedInteractions: string[] = [];
  const removedInteractions: string[] = [];
  for (const k of nextMaps.interactions) {
    if (!prevMaps.interactions.has(k)) addedInteractions.push(k);
  }
  for (const k of prevMaps.interactions) {
    if (!nextMaps.interactions.has(k)) removedInteractions.push(k);
  }

  const addedFunnels: string[] = [];
  const removedFunnels: string[] = [];
  const changedFunnels: string[] = [];
  for (const [k, digest] of nextMaps.funnels) {
    if (!prevMaps.funnels.has(k)) addedFunnels.push(k);
    else if (prevMaps.funnels.get(k) !== digest) changedFunnels.push(k);
  }
  for (const k of prevMaps.funnels.keys()) {
    if (!nextMaps.funnels.has(k)) removedFunnels.push(k);
  }

  return {
    fromHash: prev.contentHash,
    toHash: next.contentHash,
    addedPages: sortedUnique(addedPages),
    removedPages: sortedUnique(removedPages),
    changedPages: sortedUnique(changedPages),
    addedSections: sortedUnique(addedSections),
    removedSections: sortedUnique(removedSections),
    changedSections: sortedUnique(changedSections),
    addedInteractions: sortedUnique(addedInteractions),
    removedInteractions: sortedUnique(removedInteractions),
    addedFunnels: sortedUnique(addedFunnels),
    removedFunnels: sortedUnique(removedFunnels),
    changedFunnels: sortedUnique(changedFunnels),
  };
}

export type VerifyAndStoreBlueprintResult =
  | { ok: true; status: "stored" | "unchanged"; record: OcpBlueprintRecord; summary: OcpBlueprintSummary }
  | { ok: false; error: "invalid_blueprint" | "blueprint_hash_mismatch"; message: string };

/**
 * Validates a Site Blueprint against `OcpSiteBlueprintSchema`, verifies its SHA-256
 * `contentHash` (excluding `contentHash` and `generator.extractedAt`), deduplicates
 * per `(environmentId, contentHash)`, and persists it if new.
 */
export async function verifyAndStoreBlueprint(
  deps: OcpHostDeps,
  envRow: Pick<OcpEnvironmentRecord, "id" | "orgId" | "businessId">,
  rawBlueprint: unknown,
  opts?: { appVersion?: string; gitSha?: string | null },
): Promise<VerifyAndStoreBlueprintResult> {
  const parsed = OcpSiteBlueprintSchema.safeParse(rawBlueprint);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid_blueprint",
      message: parsed.error.issues[0]?.message ?? "Invalid Site Blueprint payload.",
    };
  }

  const blueprint = parsed.data;
  const expectedHash = await computeBlueprintCanonicalHash(blueprint);
  const declaredHash = blueprint.contentHash.toLowerCase();
  if (expectedHash.toLowerCase() !== declaredHash) {
    return {
      ok: false,
      error: "blueprint_hash_mismatch",
      message: `Blueprint contentHash mismatch (declared ${declaredHash.slice(0, 12)}…, computed ${expectedHash.slice(0, 12)}…).`,
    };
  }

  const existing = await deps.storage.getBlueprintByHash(envRow.id, declaredHash);
  if (existing) {
    const summary = parseJson<OcpBlueprintSummary | null>(existing.summaryJson, null) ??
      summarizeBlueprint(blueprint, { id: existing.id });
    return { ok: true, status: "unchanged", record: existing, summary };
  }

  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const id = ids.newId();
  const normalizedBlueprint: OcpSiteBlueprint = { ...blueprint, contentHash: declaredHash };
  const summary = summarizeBlueprint(normalizedBlueprint, { id });
  const counts = countBlueprintEntities(normalizedBlueprint);
  const record: OcpBlueprintRecord = {
    id,
    orgId: envRow.orgId,
    businessId: envRow.businessId,
    environmentId: envRow.id,
    appId: normalizedBlueprint.appId,
    appVersion: opts?.appVersion ?? normalizedBlueprint.appVersion,
    gitSha: opts?.gitSha ?? normalizedBlueprint.gitSha ?? null,
    schemaVersion: normalizedBlueprint.schemaVersion,
    contentHash: declaredHash,
    blueprintJson: JSON.stringify(normalizedBlueprint),
    summaryJson: JSON.stringify(summary),
    pageCount: counts.pageCount,
    sectionCount: counts.sectionCount,
    interactionCount: counts.interactionCount,
    funnelCount: counts.funnelCount,
    createdAt: clock.now(),
  };

  await deps.storage.insertBlueprint(record);
  return { ok: true, status: "stored", record, summary };
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface OcpBlueprintListItem {
  id: string;
  environmentId: string;
  appId: string;
  appVersion: string;
  gitSha: string | null;
  schemaVersion: string;
  contentHash: string;
  pageCount: number;
  sectionCount: number;
  interactionCount: number;
  funnelCount: number;
  createdAt: string;
  summary: OcpBlueprintSummary;
}

export interface OcpBlueprintDetail {
  id: string;
  environmentId: string;
  appId: string;
  appVersion: string;
  gitSha: string | null;
  schemaVersion: string;
  contentHash: string;
  createdAt: string;
  summary: OcpBlueprintSummary;
  blueprint: OcpSiteBlueprint;
  diffFromPrevious: OcpBlueprintDiff;
}

function toListItem(record: OcpBlueprintRecord): OcpBlueprintListItem | null {
  const summary = parseJson<OcpBlueprintSummary | null>(record.summaryJson, null);
  if (!summary) return null;
  return {
    id: record.id,
    environmentId: record.environmentId,
    appId: record.appId,
    appVersion: record.appVersion,
    gitSha: record.gitSha,
    schemaVersion: record.schemaVersion,
    contentHash: record.contentHash,
    pageCount: record.pageCount,
    sectionCount: record.sectionCount,
    interactionCount: record.interactionCount,
    funnelCount: record.funnelCount,
    createdAt: record.createdAt.toISOString(),
    summary,
  };
}

export async function listEnvironmentBlueprints(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  opts?: { environmentId?: string; limit?: number },
): Promise<OcpBlueprintListItem[]> {
  const rows = await deps.storage.listBlueprints(scope, {
    ...(opts?.environmentId ? { environmentId: opts.environmentId } : {}),
    limit: opts?.limit ?? 50,
  });
  return rows.map(toListItem).filter((item): item is OcpBlueprintListItem => item !== null);
}

export async function getLatestEnvironmentBlueprint(
  deps: OcpHostDeps,
  environmentId: string,
): Promise<{ record: OcpBlueprintRecord; blueprint: OcpSiteBlueprint; summary: OcpBlueprintSummary } | null> {
  const record = await deps.storage.getLatestBlueprint(environmentId);
  if (!record) return null;
  const blueprint = parseJson<OcpSiteBlueprint | null>(record.blueprintJson, null);
  if (!blueprint) return null;
  const summary =
    parseJson<OcpBlueprintSummary | null>(record.summaryJson, null) ??
    summarizeBlueprint(blueprint, { id: record.id });
  return { record, blueprint, summary };
}

export async function getBlueprintDetail(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  blueprintId: string,
): Promise<OcpBlueprintDetail | null> {
  const record = await deps.storage.getBlueprintById(scope, blueprintId);
  if (!record) return null;
  const blueprint = parseJson<OcpSiteBlueprint | null>(record.blueprintJson, null);
  if (!blueprint) return null;
  const summary =
    parseJson<OcpBlueprintSummary | null>(record.summaryJson, null) ??
    summarizeBlueprint(blueprint, { id: record.id });

  const envHistory = await deps.storage.listBlueprints(scope, {
    environmentId: record.environmentId,
    limit: 50,
  });
  const currentIdx = envHistory.findIndex((r) => r.id === record.id);
  const prevRecord = currentIdx >= 0 ? envHistory[currentIdx + 1] ?? null : null;
  const prevBlueprint = prevRecord
    ? parseJson<OcpSiteBlueprint | null>(prevRecord.blueprintJson, null)
    : null;

  return {
    id: record.id,
    environmentId: record.environmentId,
    appId: record.appId,
    appVersion: record.appVersion,
    gitSha: record.gitSha,
    schemaVersion: record.schemaVersion,
    contentHash: record.contentHash,
    createdAt: record.createdAt.toISOString(),
    summary,
    blueprint,
    diffFromPrevious: diffBlueprints(prevBlueprint, blueprint),
  };
}

/**
 * Fetches structured business context for an environment, falling back to
 * the business-wide default context (`environmentId = ""`) when not overridden.
 */
export async function getBusinessContext(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  environmentId?: string | null,
): Promise<OcpBusinessContext | null> {
  const envKey = environmentId?.trim() ?? "";
  let record = await deps.storage.getBusinessContext(scope, envKey);
  if (!record && envKey !== "") {
    record = await deps.storage.getBusinessContext(scope, "");
  }
  if (!record) return null;
  const parsedJson = parseJson<Record<string, unknown> | null>(record.contextJson, null);
  if (!parsedJson) return null;
  const validated = OcpBusinessContextSchema.safeParse({
    ...parsedJson,
    updatedAt: record.updatedAt.toISOString(),
    ...(record.updatedBy ? { updatedBy: record.updatedBy } : {}),
  });
  return validated.success ? validated.data : null;
}

/** Validates and upserts structured business context for an environment or business default (`""`). */
export async function upsertBusinessContext(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  input: OcpBusinessContextInput,
  opts?: { environmentId?: string | null; updatedBy?: string | null },
): Promise<OcpBusinessContext> {
  const parsed = OcpBusinessContextInputSchema.parse(input);
  const envKey = opts?.environmentId?.trim() ?? "";
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const now = clock.now();
  const existing = await deps.storage.getBusinessContext(scope, envKey);

  const record = {
    id: existing?.id ?? ids.newId(),
    orgId: scope.orgId,
    businessId: scope.businessId,
    environmentId: envKey,
    contextJson: JSON.stringify(parsed),
    updatedBy: opts?.updatedBy ?? existing?.updatedBy ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  await deps.storage.upsertBusinessContext(record);
  return OcpBusinessContextSchema.parse({
    ...parsed,
    updatedAt: now.toISOString(),
    ...(record.updatedBy ? { updatedBy: record.updatedBy } : {}),
  });
}
