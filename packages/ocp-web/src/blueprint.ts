import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import type { OcpConsentMode, OcpDeploymentEnv, OcpIntentCategory } from "./types.js";
import { OCP_SDK_VERSION } from "./types.js";

export const OCP_BLUEPRINT_SCHEMA_VERSION = "1.0" as const;

const SAFE_FIELD_NAME_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const PAGE_EXTENSIONS = new Set([".tsx", ".ts", ".jsx", ".js", ".mdx"]);
const RESOLVABLE_EXTS = ["", ".tsx", ".ts", ".jsx", ".js", ".mdx", "/index.tsx", "/index.ts", "/index.jsx", "/index.js"];

export type OcpBlueprintInteractionKind = "cta" | "link" | "form" | "media" | "nav" | "intent";

export interface OcpBlueprintInteraction {
  id: string;
  kind: OcpBlueprintInteractionKind;
  label?: string;
  target?: string;
  intent?: string;
  intentCategory?: OcpIntentCategory;
  sectionId?: string;
  destinationPath?: string;
  fieldNames?: string[];
}

export interface OcpBlueprintSection {
  id: string;
  label?: string;
  heading?: string;
  order: number;
  summary?: string;
  wordCount?: number;
  contentHash?: string;
  interactions: OcpBlueprintInteraction[];
}

export type OcpBlueprintRenderingMode = "ssg" | "isr" | "ssr" | "ppr" | "client" | "unknown";

export interface OcpBlueprintPageTechnicalMeta {
  title?: string;
  description?: string;
  canonicalPath?: string;
  hasOpenGraph?: boolean;
  hasStructuredData?: boolean;
  renderingMode?: OcpBlueprintRenderingMode;
  isDynamic?: boolean;
  revalidateSeconds?: number | null;
  robotsIndex?: boolean;
}

export type OcpBlueprintPageKind =
  | "landing"
  | "product"
  | "service"
  | "content"
  | "conversion"
  | "legal"
  | "collection"
  | "other";

export interface OcpBlueprintPage {
  id: string;
  path: string;
  title?: string;
  routePattern?: string;
  kind?: OcpBlueprintPageKind;
  headings: string[];
  wordCount: number;
  contentHash: string;
  technicalMeta: OcpBlueprintPageTechnicalMeta;
  sections: OcpBlueprintSection[];
  interactions: OcpBlueprintInteraction[];
  filePath?: string;
}

export type OcpFunnelStepMatchKind =
  | "page_view"
  | "section_view"
  | "cta_click"
  | "cta_impression"
  | "intent"
  | "form_start"
  | "form_submit_attempt"
  | "conversion_confirmed"
  | "navigation_click"
  | "custom_event";

export interface OcpFunnelStepMatch {
  kind: OcpFunnelStepMatchKind;
  value: string;
}

export interface OcpFunnelStep {
  id: string;
  label: string;
  match: OcpFunnelStepMatch;
  authority?: "browser_observed" | "server_observed" | "host_confirmed";
}

export interface OcpFunnelDefinition {
  id: string;
  name: string;
  description?: string;
  primary?: boolean;
  steps: OcpFunnelStep[];
}

export type OcpOfferKind = "product" | "service" | "package" | "plan" | "pilot" | "other";

export interface OcpOfferSummary {
  id: string;
  name: string;
  kind: OcpOfferKind;
  summary?: string;
  routePath?: string;
  priceHint?: string;
  audience?: string;
  active?: boolean;
}

export interface OcpDesignConstraints {
  brandVoice?: string;
  tone?: string;
  colorTokens?: Record<string, string>;
  typographyNotes?: string;
  layoutRules?: string[];
  prohibitedClaims?: string[];
  accessibilityNotes?: string[];
}

export type OcpPermittedChangeTargetKind =
  | "headline"
  | "copy"
  | "cta_label"
  | "cta_href"
  | "meta"
  | "section_order"
  | "faq"
  | "media"
  | "experiment_slot"
  | "other";

export interface OcpPermittedChangeTarget {
  id: string;
  kind: OcpPermittedChangeTargetKind;
  routePath?: string;
  sectionId?: string;
  description?: string;
  maxLength?: number;
  requiresHumanApproval: true;
}

export type OcpExperimentStatus = "draft" | "active" | "paused" | "completed";

export interface OcpExperimentDefinition {
  id: string;
  name: string;
  hypothesis?: string;
  status?: OcpExperimentStatus;
  variants: string[];
  primaryMetric?: string;
  routePaths?: string[];
}

export type OcpBlueprintGeneratorMode = "build_extract" | "config_only" | "hybrid" | "programmatic";

export interface OcpBlueprintGenerator {
  name: string;
  version: string;
  framework?: string;
  extractedAt: string;
  mode: OcpBlueprintGeneratorMode;
}

export interface OcpBlueprintTechnical {
  framework?: string;
  router?: string;
  renderingDefaults?: string;
  locale?: string;
  sitemapPresent?: boolean;
  robotsPresent?: boolean;
  analyticsProviders?: string[];
  consentMode?: OcpConsentMode;
}

export interface OcpSiteBlueprint {
  schemaVersion: typeof OCP_BLUEPRINT_SCHEMA_VERSION;
  appId: string;
  appVersion: string;
  environment?: OcpDeploymentEnv;
  gitSha?: string | null;
  contentHash: string;
  generator: OcpBlueprintGenerator;
  technical: OcpBlueprintTechnical;
  pages: OcpBlueprintPage[];
  funnels: OcpFunnelDefinition[];
  offers: OcpOfferSummary[];
  designConstraints: OcpDesignConstraints;
  permittedChangeTargets: OcpPermittedChangeTarget[];
  experiments: OcpExperimentDefinition[];
}

export interface OcpBlueprintSectionInput {
  id: string;
  label?: string;
  heading?: string;
  order?: number;
  summary?: string;
  wordCount?: number;
  interactions?: OcpBlueprintInteraction[];
}

export interface OcpBlueprintPageInput {
  id?: string;
  path: string;
  title?: string;
  routePattern?: string;
  kind?: OcpBlueprintPageKind;
  headings?: string[];
  wordCount?: number;
  technicalMeta?: OcpBlueprintPageTechnicalMeta;
  sections?: OcpBlueprintSectionInput[];
  interactions?: OcpBlueprintInteraction[];
  filePath?: string;
}

export interface OcpBlueprintPageOverride {
  path?: string;
  routePattern?: string;
  title?: string;
  kind?: OcpBlueprintPageKind;
  technicalMeta?: Partial<OcpBlueprintPageTechnicalMeta>;
  sections?: OcpBlueprintSectionInput[];
  interactions?: OcpBlueprintInteraction[];
}

export interface OcpBlueprintConfig {
  appId?: string;
  appVersion?: string;
  technical?: Partial<OcpBlueprintTechnical>;
  pages?: OcpBlueprintPageOverride[];
  funnels?: OcpFunnelDefinition[];
  offers?: OcpOfferSummary[];
  designConstraints?: OcpDesignConstraints;
  permittedChangeTargets?: Array<Omit<OcpPermittedChangeTarget, "requiresHumanApproval"> & { requiresHumanApproval?: boolean }>;
  experiments?: OcpExperimentDefinition[];
}

export interface CreateSiteBlueprintInput {
  appId: string;
  appVersion: string;
  environment?: OcpDeploymentEnv;
  gitSha?: string | null;
  generator?: Partial<OcpBlueprintGenerator>;
  technical?: OcpBlueprintTechnical;
  pages?: OcpBlueprintPageInput[];
  funnels?: OcpFunnelDefinition[];
  offers?: OcpOfferSummary[];
  designConstraints?: OcpDesignConstraints;
  permittedChangeTargets?: Array<Omit<OcpPermittedChangeTarget, "requiresHumanApproval"> & { requiresHumanApproval?: boolean }>;
  experiments?: OcpExperimentDefinition[];
}

export interface ExtractNextAppBlueprintOptions {
  rootDir: string;
  appDir?: string; // defaults to checking src/app then app
  configPath?: string; // defaults to ocp.blueprint.config.json in rootDir
  config?: Partial<OcpBlueprintConfig>;
  manifestPath?: string; // defaults to hyperlynx.manifest.json in rootDir
  appId?: string;
  appVersion?: string;
  environment?: OcpDeploymentEnv;
  gitSha?: string | null;
  outputPath?: string; // optional JSON write path (creates parent dir)
}

/**
 * Pure JavaScript deterministic JSON serializer.
 * - Sorts object keys recursively in lexicographical order.
 * - Omits `undefined`, `function`, and `symbol` object properties.
 * - Converts `undefined`, `function`, `symbol`, and non-finite numbers in arrays to `null`.
 * - Invokes `.toJSON()` on objects that define it (e.g. `Date`).
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null) return "null";

  const valueType = typeof value;
  if (valueType === "boolean" || valueType === "string") {
    return JSON.stringify(value);
  }
  if (valueType === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : "null";
  }
  if (valueType === "undefined" || valueType === "function" || valueType === "symbol") {
    return "null";
  }

  if (typeof (value as { toJSON?: unknown }).toJSON === "function") {
    const jsonValue = (value as { toJSON: () => unknown }).toJSON();
    if (jsonValue !== value) {
      return canonicalJsonStringify(jsonValue);
    }
  }

  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let i = 0; i < value.length; i++) {
      parts.push(canonicalJsonStringify(value[i]));
    }
    return `[${parts.join(",")}]`;
  }

  if (valueType === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const key of keys) {
      const propValue = record[key];
      const propType = typeof propValue;
      if (propType === "undefined" || propType === "function" || propType === "symbol") {
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${canonicalJsonStringify(propValue)}`);
    }
    return `{${parts.join(",")}}`;
  }

  return "null";
}

function sha256Hex(canonical: string): string {
  return createHash("sha256").update(canonical).digest("hex");
}

function stripVolatileBlueprintFields(input: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...input };
  delete copy.contentHash;
  if (copy.generator && typeof copy.generator === "object" && !Array.isArray(copy.generator)) {
    const genCopy = { ...(copy.generator as Record<string, unknown>) };
    delete genCopy.extractedAt;
    copy.generator = genCopy;
  }
  return copy;
}

/**
 * Computes a deterministic SHA-256 hex digest over a canonicalized blueprint object.
 * Excludes `contentHash` itself and `generator.extractedAt` so unchanged builds
 * produce identical hashes across runs.
 */
export function computeBlueprintHash(blueprintWithoutHash: Record<string, unknown>): string {
  return sha256Hex(canonicalJsonStringify(stripVolatileBlueprintFields(blueprintWithoutHash)));
}

function normalizeRoutePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const withoutTrailing = withLeading.length > 1 ? withLeading.replace(/\/+$/, "") : withLeading;
  return withoutTrailing || "/";
}

function makePageId(routePath: string): string {
  if (routePath === "/") return "home";
  return routePath
    .replace(/^\/+/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 160) || "page";
}

function sanitizeIdentifierList(values: string[] | undefined): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const out = new Set<string>();
  for (const raw of values) {
    const trimmed = raw.trim();
    if (SAFE_FIELD_NAME_RE.test(trimmed)) {
      out.add(trimmed);
      if (out.size >= 40) break;
    }
  }
  return out.size > 0 ? [...out].sort() : undefined;
}

function normalizeInteraction(input: OcpBlueprintInteraction): OcpBlueprintInteraction {
  const fieldNames = sanitizeIdentifierList(input.fieldNames);
  const out: OcpBlueprintInteraction = {
    id: input.id.trim().slice(0, 120),
    kind: input.kind,
  };
  if (input.label?.trim()) out.label = input.label.trim().slice(0, 160);
  if (input.target?.trim()) out.target = input.target.trim().slice(0, 300);
  if (input.intent?.trim()) out.intent = input.intent.trim().slice(0, 64);
  if (input.intentCategory) out.intentCategory = input.intentCategory;
  if (input.sectionId?.trim()) out.sectionId = input.sectionId.trim().slice(0, 80);
  if (input.destinationPath?.trim()) out.destinationPath = input.destinationPath.trim().slice(0, 500);
  if (fieldNames) out.fieldNames = fieldNames;
  return out;
}

function sortInteractions(items: OcpBlueprintInteraction[]): OcpBlueprintInteraction[] {
  return [...items].sort((a, b) => {
    const kCmp = a.kind.localeCompare(b.kind);
    if (kCmp !== 0) return kCmp;
    return a.id.localeCompare(b.id);
  });
}

function normalizeSection(input: OcpBlueprintSectionInput, fallbackOrder: number): OcpBlueprintSection {
  const interactions = sortInteractions((input.interactions ?? []).map(normalizeInteraction));
  const base: Omit<OcpBlueprintSection, "contentHash"> = {
    id: input.id.trim().slice(0, 80),
    ...(input.label?.trim() ? { label: input.label.trim().slice(0, 160) } : {}),
    ...(input.heading?.trim() ? { heading: input.heading.trim().slice(0, 240) } : {}),
    order: typeof input.order === "number" && Number.isFinite(input.order) && input.order >= 0 ? Math.round(input.order) : fallbackOrder,
    ...(input.summary?.trim() ? { summary: input.summary.trim().slice(0, 600) } : {}),
    ...(typeof input.wordCount === "number" && Number.isFinite(input.wordCount) && input.wordCount >= 0
      ? { wordCount: Math.round(input.wordCount) }
      : {}),
    interactions,
  };
  const contentHash = sha256Hex(canonicalJsonStringify(base));
  return { ...base, contentHash };
}

function normalizePage(input: OcpBlueprintPageInput): OcpBlueprintPage {
  const routePath = normalizeRoutePath(input.path);
  const id = (input.id?.trim() || makePageId(routePath)).slice(0, 160);
  const sections = (input.sections ?? [])
    .map((sec, idx) => normalizeSection(sec, idx))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const interactions = sortInteractions((input.interactions ?? []).map(normalizeInteraction));
  const headings = (input.headings ?? [])
    .map((h) => h.trim().slice(0, 240))
    .filter(Boolean);
  const technicalMeta: OcpBlueprintPageTechnicalMeta = { ...(input.technicalMeta ?? {}) };
  if (technicalMeta.title !== undefined) {
    technicalMeta.title = technicalMeta.title.trim().slice(0, 240) || undefined;
  }
  if (technicalMeta.description !== undefined) {
    technicalMeta.description = technicalMeta.description.trim().slice(0, 500) || undefined;
  }
  const title = (input.title?.trim() || technicalMeta.title)?.slice(0, 240);

  const base: Omit<OcpBlueprintPage, "contentHash"> = {
    id,
    path: routePath,
    ...(title ? { title } : {}),
    ...(input.routePattern?.trim() ? { routePattern: normalizeRoutePath(input.routePattern) } : {}),
    ...(input.kind ? { kind: input.kind } : {}),
    headings,
    wordCount:
      typeof input.wordCount === "number" && Number.isFinite(input.wordCount) && input.wordCount >= 0
        ? Math.round(input.wordCount)
        : 0,
    technicalMeta,
    sections,
    interactions,
    ...(input.filePath?.trim() ? { filePath: input.filePath.trim().replace(/\\/g, "/").slice(0, 300) } : {}),
  };
  const contentHash = sha256Hex(canonicalJsonStringify(base));
  return { ...base, contentHash };
}

function normalizeAppId(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  if (clean.length < 2) return "ocp-site";
  return clean;
}

/**
 * Framework-independent programmatic Site Blueprint builder (Astro, SvelteKit,
 * custom frameworks, synthetic test fixtures, etc.).
 * Computes deterministic SHA-256 content hashes on sections, pages, and the
 * overall blueprint (excluding `contentHash` and `generator.extractedAt`).
 * Always forces `requiresHumanApproval: true` on `permittedChangeTargets`.
 */
export function createSiteBlueprint(input: CreateSiteBlueprintInput): OcpSiteBlueprint {
  const pages = (input.pages ?? [])
    .map(normalizePage)
    .sort((a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id));

  const permittedChangeTargets: OcpPermittedChangeTarget[] = (input.permittedChangeTargets ?? []).map(
    (target) => ({
      ...target,
      requiresHumanApproval: true as const,
    }),
  );

  const generator: OcpBlueprintGenerator = {
    name: input.generator?.name?.trim() || "@hyperlynx/ocp-web",
    version: input.generator?.version?.trim() || OCP_SDK_VERSION,
    ...(input.generator?.framework?.trim() ? { framework: input.generator.framework.trim() } : {}),
    extractedAt: input.generator?.extractedAt?.trim() || new Date().toISOString(),
    mode: input.generator?.mode ?? "programmatic",
  };

  const withoutHash: Omit<OcpSiteBlueprint, "contentHash"> = {
    schemaVersion: OCP_BLUEPRINT_SCHEMA_VERSION,
    appId: normalizeAppId(input.appId),
    appVersion: input.appVersion.trim().slice(0, 40) || "0.1.0",
    ...(input.environment ? { environment: input.environment } : {}),
    ...(input.gitSha !== undefined ? { gitSha: input.gitSha } : {}),
    generator,
    technical: { ...(input.technical ?? {}) },
    pages,
    funnels: [...(input.funnels ?? [])],
    offers: [...(input.offers ?? [])],
    designConstraints: { ...(input.designConstraints ?? {}) },
    permittedChangeTargets,
    experiments: [...(input.experiments ?? [])],
  };

  const contentHash = computeBlueprintHash(withoutHash as unknown as Record<string, unknown>);
  return {
    ...withoutHash,
    contentHash,
  };
}

// ---------------------------------------------------------------------------
// Next.js App Router static blueprint extraction (Node-only, best-effort)
// ---------------------------------------------------------------------------

async function existsAsDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function existsAsFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

async function readJsonIfExists(p: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await readFile(p, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function findPageFiles(dir: string, rootAppDir: string): Promise<string[]> {
  const results: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const name = entry.name;
    if (entry.isDirectory()) {
      if (
        name === "api" ||
        name === "node_modules" ||
        name === ".next" ||
        name.startsWith("_")
      ) {
        continue;
      }
      results.push(...(await findPageFiles(join(dir, name), rootAppDir)));
    } else if (entry.isFile()) {
      const ext = extname(name);
      const base = name.slice(0, name.length - ext.length);
      if (base === "page" && PAGE_EXTENSIONS.has(ext)) {
        results.push(join(dir, name));
      }
    }
  }
  return results;
}

function routeSegmentsFromPageFile(appDir: string, pageFile: string): {
  path: string;
  routePattern: string;
  isDynamic: boolean;
} {
  const relDir = relative(appDir, dirname(pageFile));
  if (!relDir || relDir === ".") {
    return { path: "/", routePattern: "/", isDynamic: false };
  }
  const rawSegments = relDir.split(sep).filter(Boolean);
  const kept: string[] = [];
  let isDynamic = false;
  for (const seg of rawSegments) {
    // Strip App Router route groups like (marketing)
    if (/^\([^)]+\)$/.test(seg)) continue;
    // Strip parallel route slots like @modal
    if (seg.startsWith("@")) continue;
    if (seg.includes("[") && seg.includes("]")) {
      isDynamic = true;
    }
    kept.push(seg);
  }
  const routePath = kept.length === 0 ? "/" : `/${kept.join("/")}`;
  return { path: routePath, routePattern: routePath, isDynamic };
}

function inferPageKind(routePath: string): OcpBlueprintPageKind {
  const lower = routePath.toLowerCase();
  if (lower === "/") return "landing";
  if (/^\/(privacy|terms|legal|cookies|disclaimer)/.test(lower)) return "legal";
  if (/^\/(book|contact|enquire|quote|demo|checkout|apply|get-started)/.test(lower)) {
    return "conversion";
  }
  if (/^\/(pricing|services|service|repairs|repair)/.test(lower)) return "service";
  if (/^\/(products|product|plans)/.test(lower)) return "product";
  if (/^\/(blog|knowledge|guides|articles|docs|work|case-studies)/.test(lower)) {
    return lower.includes("[") ? "content" : "collection";
  }
  return "other";
}

function detectRenderingMode(
  source: string,
  isDynamic: boolean,
): { mode: OcpBlueprintRenderingMode; revalidateSeconds: number | null } {
  const hasGenerateStaticParams =
    /export\s+(?:async\s+)?function\s+generateStaticParams\b|export\s+const\s+generateStaticParams\b/.test(
      source,
    );
  const revalidateMatch = source.match(/export\s+const\s+revalidate\s*=\s*(\d+|false)\b/);
  const dynamicMatch = source.match(/export\s+const\s+dynamic\s*=\s*["']([^"']+)["']/);
  const strippedLeading = source.replace(/^(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)*/, "");
  const isUseClient = /^["']use client["']/.test(strippedLeading);

  if (revalidateMatch) {
    if (revalidateMatch[1] === "false") {
      return { mode: "ssg", revalidateSeconds: null };
    }
    const seconds = Number.parseInt(revalidateMatch[1]!, 10);
    if (Number.isFinite(seconds) && seconds > 0) {
      return { mode: "isr", revalidateSeconds: seconds };
    }
    if (seconds === 0) {
      return { mode: "ssr", revalidateSeconds: 0 };
    }
  }
  if (dynamicMatch?.[1] === "force-dynamic") {
    return { mode: "ssr", revalidateSeconds: null };
  }
  if (dynamicMatch?.[1] === "force-static") {
    return { mode: "ssg", revalidateSeconds: null };
  }
  if (hasGenerateStaticParams) {
    return { mode: "ssg", revalidateSeconds: null };
  }
  if (isUseClient) {
    return { mode: "client", revalidateSeconds: null };
  }
  return { mode: isDynamic ? "ssr" : "ssg", revalidateSeconds: null };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTagsAndExpressions(fragment: string): string {
  return decodeHtmlEntities(
    fragment
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\{[^{}]*\}/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function extractStringProp(tagAttrs: string, attrName: string): string | undefined {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*["'\`]([^"'\`]*?)["'\`]\\s*\\})`);
  const m = tagAttrs.match(re);
  const val = m?.[1] ?? m?.[2] ?? m?.[3];
  return val?.trim() || undefined;
}

function extractMetadata(source: string): {
  title?: string;
  description?: string;
  canonicalPath?: string;
  hasOpenGraph?: boolean;
  hasStructuredData?: boolean;
  robotsIndex?: boolean;
} {
  const out: {
    title?: string;
    description?: string;
    canonicalPath?: string;
    hasOpenGraph?: boolean;
    hasStructuredData?: boolean;
    robotsIndex?: boolean;
  } = {};

  // Locate metadata object or generateMetadata return block
  const metaMatch = source.match(
    /(?:export\s+const\s+metadata(?:\s*:[^=]+)?\s*=\s*\{([\s\S]*?)\n\s*\}|export\s+(?:async\s+)?function\s+generateMetadata\b[\s\S]*?return\s*\{([\s\S]*?)\n\s*\})/,
  );
  const metaBlock = metaMatch?.[1] ?? metaMatch?.[2] ?? source;

  // Title: either title: "..." or title: { default: "..." }
  const titleObjMatch = metaBlock.match(/\btitle\s*:\s*\{[^}]*\bdefault\s*:\s*["'`]([^"'`]+)["'`]/);
  const titleStrMatch = metaBlock.match(/\btitle\s*:\s*["'`]([^"'`]+)["'`]/);
  const title = (titleObjMatch?.[1] ?? titleStrMatch?.[1])?.trim();
  if (title) out.title = title.slice(0, 240);

  const descMatch = metaBlock.match(/\bdescription\s*:\s*["'`]([^"'`]+)["'`]/);
  if (descMatch?.[1]?.trim()) out.description = descMatch[1].trim().slice(0, 500);

  const canonMatch = metaBlock.match(/\bcanonical\s*:\s*["'`]([^"'`]+)["'`]/);
  if (canonMatch?.[1]?.trim()) out.canonicalPath = canonMatch[1].trim().slice(0, 500);

  if (/\bopenGraph\s*:/.test(metaBlock)) out.hasOpenGraph = true;
  if (/application\/ld\+json/.test(source)) out.hasStructuredData = true;
  if (/\brobots\s*:\s*\{[^}]*\bindex\s*:\s*false\b/.test(metaBlock)) out.robotsIndex = false;

  return out;
}

function extractHeadings(source: string): string[] {
  const headings: string[] = [];
  const re = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const text = stripTagsAndExpressions(m[2] ?? "");
    if (text && !headings.includes(text)) {
      headings.push(text.slice(0, 240));
    }
  }
  return headings;
}

function estimateWordCount(source: string): number {
  // Strip imports, exports of metadata, comments, and keep JSX region conservatively
  let cleaned = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*import\b[^;\n]*;?\s*$/gm, " ")
    .replace(/\/\/[^\r\n]*/g, " ");

  // Extract visible text nodes strictly between > and <
  const matches = cleaned.match(/>([^<>{}]+)</g) ?? [];
  let words = 0;
  for (const chunk of matches) {
    const inner = decodeHtmlEntities(chunk.slice(1, -1))
      .replace(/[^\p{L}\p{N}'-]+/gu, " ")
      .trim();
    if (!inner) continue;
    // Ignore pure code-like fragments (e.g. "=>", "const")
    if (/^(?:const|let|var|return|export|function|import|null|undefined|true|false)$/.test(inner)) {
      continue;
    }
    words += inner.split(/\s+/).filter((w) => w.length > 0).length;
  }
  return words;
}

function extractFieldNamesFromSnippet(snippet: string): string[] {
  const names = new Set<string>();
  // Only match attribute identifier names, NEVER values!
  const attrRe = /<(?:input|textarea|select)\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(snippet)) !== null) {
    const attrs = m[1] ?? "";
    // Skip hidden/password attributes from field name listing? Keep non-value identifier safely if valid.
    const ocpField = extractStringProp(attrs, "data-ocp-field");
    const nameAttr = extractStringProp(attrs, "name");
    const candidate = ocpField ?? nameAttr;
    if (candidate && SAFE_FIELD_NAME_RE.test(candidate)) {
      names.add(candidate);
    }
  }
  // Also allow standalone data-ocp-field attributes on custom components
  const standaloneRe = /\bdata-ocp-field\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  while ((m = standaloneRe.exec(snippet)) !== null) {
    const candidate = (m[1] ?? m[2] ?? "").trim();
    if (candidate && SAFE_FIELD_NAME_RE.test(candidate)) {
      names.add(candidate);
    }
  }
  return [...names].sort().slice(0, 40);
}

interface ExtractedSourceFacts {
  headings: string[];
  wordCount: number;
  hasStructuredData: boolean;
  sections: OcpBlueprintSectionInput[];
  interactions: OcpBlueprintInteraction[];
}

function findEnclosingSectionId(source: string, index: number): string | undefined {
  const before = source.slice(0, index);
  const re = /\bdata-ocp-section\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let last: string | undefined;
  let m: RegExpExecArray | null;
  while ((m = re.exec(before)) !== null) {
    const val = (m[1] ?? m[2] ?? "").trim();
    if (val) last = val.slice(0, 80);
  }
  return last;
}

function extractFactsFromSource(source: string): ExtractedSourceFacts {
  const headings = extractHeadings(source);
  const wordCount = estimateWordCount(source);
  const hasStructuredData = /application\/ld\+json/.test(source);

  const sectionMap = new Map<string, OcpBlueprintSectionInput>();
  const interactions: OcpBlueprintInteraction[] = [];
  const seenInteractionKeys = new Set<string>();

  const addInteraction = (interaction: OcpBlueprintInteraction) => {
    const key = `${interaction.kind}:${interaction.id}:${interaction.sectionId ?? ""}`;
    if (seenInteractionKeys.has(key)) return;
    seenInteractionKeys.add(key);
    interactions.push(interaction);
    if (interaction.sectionId) {
      const sec = sectionMap.get(interaction.sectionId);
      if (sec) {
        sec.interactions = [...(sec.interactions ?? []), interaction];
      }
    }
  };

  // Extract sections declared with data-ocp-section
  const secTagRe = /<[a-zA-Z0-9_.-]+\b([^>]*\bdata-ocp-section\s*=[^>]*)>/g;
  let m: RegExpExecArray | null;
  let orderIdx = 0;
  while ((m = secTagRe.exec(source)) !== null) {
    const attrs = m[1] ?? "";
    const id = extractStringProp(attrs, "data-ocp-section");
    if (!id) continue;
    const cleanId = id.slice(0, 80);
    if (!sectionMap.has(cleanId)) {
      const label = extractStringProp(attrs, "data-ocp-label") ?? extractStringProp(attrs, "aria-label");
      sectionMap.set(cleanId, {
        id: cleanId,
        ...(label ? { label: label.slice(0, 160) } : {}),
        order: orderIdx++,
        interactions: [],
      });
    }
  }

  // Extract opening tags containing declarative data-ocp-* markers
  const tagRe = /<([a-zA-Z0-9_.-]+)\b([^>]*\bdata-ocp-(?:cta|intent|target|form|media|nav)\s*=[^>]*)>/g;
  while ((m = tagRe.exec(source)) !== null) {
    const attrs = m[2] ?? "";
    const pos = m.index;
    const sectionId = findEnclosingSectionId(source, pos);
    const label = extractStringProp(attrs, "data-ocp-label") ?? extractStringProp(attrs, "aria-label");
    const href = extractStringProp(attrs, "href");

    const ctaId = extractStringProp(attrs, "data-ocp-cta");
    if (ctaId) {
      addInteraction({
        id: ctaId,
        kind: "cta",
        ...(label ? { label } : {}),
        ...(href ? { destinationPath: href } : {}),
        ...(extractStringProp(attrs, "data-ocp-intent")
          ? { intent: extractStringProp(attrs, "data-ocp-intent") }
          : {}),
        ...(sectionId ? { sectionId } : {}),
      });
    }

    const intentVal = extractStringProp(attrs, "data-ocp-intent");
    if (intentVal && !ctaId) {
      addInteraction({
        id: extractStringProp(attrs, "data-ocp-target") ?? intentVal,
        kind: "intent",
        intent: intentVal,
        ...(label ? { label } : {}),
        ...(href ? { destinationPath: href } : {}),
        ...(sectionId ? { sectionId } : {}),
      });
    }

    const targetVal = extractStringProp(attrs, "data-ocp-target");
    if (targetVal && !ctaId && !intentVal) {
      addInteraction({
        id: targetVal,
        kind: "cta",
        target: targetVal,
        ...(label ? { label } : {}),
        ...(sectionId ? { sectionId } : {}),
      });
    }

    const mediaId = extractStringProp(attrs, "data-ocp-media");
    if (mediaId) {
      addInteraction({
        id: mediaId,
        kind: "media",
        ...(label ? { label } : {}),
        ...(sectionId ? { sectionId } : {}),
      });
    }

    const navId = extractStringProp(attrs, "data-ocp-nav");
    if (navId) {
      addInteraction({
        id: navId,
        kind: "nav",
        ...(label ? { label } : {}),
        ...(href ? { destinationPath: href } : {}),
        ...(sectionId ? { sectionId } : {}),
      });
    }
  }

  // Extract <form ...> blocks for data-ocp-form + fieldNames (NEVER values)
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  while ((m = formRe.exec(source)) !== null) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    const formId =
      extractStringProp(attrs, "data-ocp-form") ??
      extractStringProp(attrs, "id") ??
      extractStringProp(attrs, "name");
    if (!formId || !SAFE_FIELD_NAME_RE.test(formId)) continue;
    const sectionId = findEnclosingSectionId(source, m.index);
    const fieldNames = extractFieldNamesFromSnippet(body);
    addInteraction({
      id: formId,
      kind: "form",
      ...(sectionId ? { sectionId } : {}),
      ...(fieldNames.length > 0 ? { fieldNames } : {}),
    });
  }

  // Also capture self-closing or unmatched <form data-ocp-form="..."> markers not already seen
  const formMarkerRe = /<form\b([^>]*\bdata-ocp-form\s*=[^>]*)>/gi;
  while ((m = formMarkerRe.exec(source)) !== null) {
    const attrs = m[1] ?? "";
    const formId = extractStringProp(attrs, "data-ocp-form");
    if (!formId || !SAFE_FIELD_NAME_RE.test(formId)) continue;
    const sectionId = findEnclosingSectionId(source, m.index);
    addInteraction({
      id: formId,
      kind: "form",
      ...(sectionId ? { sectionId } : {}),
    });
  }

  return {
    headings,
    wordCount,
    hasStructuredData,
    sections: [...sectionMap.values()],
    interactions,
  };
}

function isWithinRoot(candidate: string, rootDir: string): boolean {
  const normRoot = resolve(rootDir);
  const normCandidate = resolve(candidate);
  return normCandidate === normRoot || normCandidate.startsWith(normRoot + sep);
}

async function resolveShallowImports(
  pageFile: string,
  source: string,
  rootDir: string,
): Promise<string[]> {
  const importRe = /^\s*import\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']/gm;
  const srcDir = resolve(rootDir, "src");
  const resolvedFiles = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(source)) !== null) {
    const specifier = m[1]?.trim();
    if (!specifier) continue;
    let baseCandidate: string | null = null;
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      baseCandidate = resolve(dirname(pageFile), specifier);
    } else if (specifier.startsWith("@/")) {
      const sub = specifier.slice(2);
      const srcCandidate = resolve(srcDir, sub);
      const rootCandidate = resolve(rootDir, sub);
      baseCandidate = (await existsAsDir(srcDir)) ? srcCandidate : rootCandidate;
    } else {
      continue;
    }
    if (!baseCandidate || !isWithinRoot(baseCandidate, rootDir)) continue;
    for (const suffix of RESOLVABLE_EXTS) {
      const target = `${baseCandidate}${suffix}`;
      if (!isWithinRoot(target, rootDir)) continue;
      if (await existsAsFile(target)) {
        const ext = extname(target);
        if (PAGE_EXTENSIONS.has(ext)) {
          resolvedFiles.add(target);
        }
        break;
      }
    }
    if (resolvedFiles.size >= 12) break;
  }

  const contents: string[] = [];
  for (const file of resolvedFiles) {
    try {
      contents.push(await readFile(file, "utf8"));
    } catch {
      // Best-effort only: ignore unreadable imports.
    }
  }
  return contents;
}

async function detectAssetPresence(
  candidates: string[],
): Promise<boolean> {
  for (const candidate of candidates) {
    if (await existsAsFile(candidate)) return true;
  }
  return false;
}

function mergePageWithOverride(
  page: OcpBlueprintPageInput,
  override: OcpBlueprintPageOverride,
): OcpBlueprintPageInput {
  return {
    ...page,
    ...(override.title !== undefined ? { title: override.title } : {}),
    ...(override.kind !== undefined ? { kind: override.kind } : {}),
    technicalMeta: {
      ...(page.technicalMeta ?? {}),
      ...(override.technicalMeta ?? {}),
    },
    ...(override.sections ? { sections: override.sections } : {}),
    ...(override.interactions ? { interactions: override.interactions } : {}),
  };
}

/**
 * Extracts a deterministic, privacy-safe Site Blueprint from a Next.js App Router
 * codebase, merging optional `ocp.blueprint.config.json` and `hyperlynx.manifest.json`.
 */
export async function extractNextAppBlueprint(
  opts: ExtractNextAppBlueprintOptions,
): Promise<OcpSiteBlueprint> {
  const rootDir = resolve(opts.rootDir);

  let appDir = opts.appDir ? resolve(opts.appDir) : "";
  if (!appDir) {
    const srcApp = resolve(rootDir, "src/app");
    const rootApp = resolve(rootDir, "app");
    if (await existsAsDir(srcApp)) {
      appDir = srcApp;
    } else if (await existsAsDir(rootApp)) {
      appDir = rootApp;
    } else {
      appDir = srcApp;
    }
  }

  const manifestPath = opts.manifestPath
    ? resolve(opts.manifestPath)
    : resolve(rootDir, "hyperlynx.manifest.json");
  const manifest = await readJsonIfExists(manifestPath);

  const configPath = opts.configPath
    ? resolve(opts.configPath)
    : resolve(rootDir, "ocp.blueprint.config.json");
  const fileConfig = (await readJsonIfExists(configPath)) as Partial<OcpBlueprintConfig> | null;
  const mergedConfig: Partial<OcpBlueprintConfig> = {
    ...(fileConfig ?? {}),
    ...(opts.config ?? {}),
    technical: {
      ...(fileConfig?.technical ?? {}),
      ...(opts.config?.technical ?? {}),
    },
    designConstraints: {
      ...(fileConfig?.designConstraints ?? {}),
      ...(opts.config?.designConstraints ?? {}),
    },
  };

  const hasConfigData = Boolean(fileConfig || opts.config);
  const pageFiles = await findPageFiles(appDir, appDir);
  const pages: OcpBlueprintPageInput[] = [];

  for (const pageFile of pageFiles) {
    let source = "";
    try {
      source = await readFile(pageFile, "utf8");
    } catch {
      continue;
    }
    const { path: routePath, routePattern, isDynamic } = routeSegmentsFromPageFile(appDir, pageFile);
    const rendering = detectRenderingMode(source, isDynamic);
    const meta = extractMetadata(source);
    const pageFacts = extractFactsFromSource(source);

    // Best-effort 1-level shallow local component import scanning
    const importedSources = await resolveShallowImports(pageFile, source, rootDir);
    const mergedHeadings = [...pageFacts.headings];
    const mergedSections = [...pageFacts.sections];
    const seenSectionIds = new Set(mergedSections.map((s) => s.id));
    const mergedInteractions = [...pageFacts.interactions];
    const seenInteractionKeys = new Set(
      mergedInteractions.map((i) => `${i.kind}:${i.id}:${i.sectionId ?? ""}`),
    );
    let totalWords = pageFacts.wordCount;
    let hasStructuredData = Boolean(meta.hasStructuredData || pageFacts.hasStructuredData);

    for (const impSrc of importedSources) {
      const impFacts = extractFactsFromSource(impSrc);
      totalWords += impFacts.wordCount;
      if (impFacts.hasStructuredData) hasStructuredData = true;
      for (const h of impFacts.headings) {
        if (!mergedHeadings.includes(h)) mergedHeadings.push(h);
      }
      for (const sec of impFacts.sections) {
        if (!seenSectionIds.has(sec.id)) {
          seenSectionIds.add(sec.id);
          mergedSections.push({ ...sec, order: mergedSections.length });
        }
      }
      for (const inter of impFacts.interactions) {
        const key = `${inter.kind}:${inter.id}:${inter.sectionId ?? ""}`;
        if (!seenInteractionKeys.has(key)) {
          seenInteractionKeys.add(key);
          mergedInteractions.push(inter);
          if (inter.sectionId) {
            const existingSec = mergedSections.find((s) => s.id === inter.sectionId);
            if (existingSec) {
              existingSec.interactions = [...(existingSec.interactions ?? []), inter];
            }
          }
        }
      }
    }

    const relFilePath = relative(rootDir, pageFile).replace(/\\/g, "/");
    pages.push({
      id: makePageId(routePath),
      path: routePath,
      routePattern,
      ...(meta.title ? { title: meta.title } : {}),
      kind: inferPageKind(routePath),
      headings: mergedHeadings,
      wordCount: totalWords,
      technicalMeta: {
        ...(meta.title ? { title: meta.title } : {}),
        ...(meta.description ? { description: meta.description } : {}),
        ...(meta.canonicalPath ? { canonicalPath: meta.canonicalPath } : {}),
        ...(meta.hasOpenGraph ? { hasOpenGraph: true } : {}),
        ...(hasStructuredData ? { hasStructuredData: true } : {}),
        renderingMode: rendering.mode,
        isDynamic,
        ...(rendering.revalidateSeconds !== null
          ? { revalidateSeconds: rendering.revalidateSeconds }
          : {}),
        ...(meta.robotsIndex !== undefined ? { robotsIndex: meta.robotsIndex } : {}),
      },
      sections: mergedSections,
      interactions: mergedInteractions,
      filePath: relFilePath,
    });
  }

  // Merge page overrides from config
  const overrides = mergedConfig.pages ?? [];
  for (const override of overrides) {
    const matchPath = override.path ? normalizeRoutePath(override.path) : undefined;
    const matchPattern = override.routePattern
      ? normalizeRoutePath(override.routePattern)
      : undefined;
    const idx = pages.findIndex(
      (p) =>
        (matchPath && p.path === matchPath) ||
        (matchPattern && p.routePattern === matchPattern),
    );
    if (idx >= 0) {
      pages[idx] = mergePageWithOverride(pages[idx]!, override);
    } else if (matchPath) {
      pages.push({
        id: makePageId(matchPath),
        path: matchPath,
        ...(matchPattern ? { routePattern: matchPattern } : {}),
        ...(override.title ? { title: override.title } : {}),
        ...(override.kind ? { kind: override.kind } : {}),
        technicalMeta: { ...(override.technicalMeta ?? {}) },
        sections: override.sections ?? [],
        interactions: override.interactions ?? [],
      });
    }
  }

  const publicDir = resolve(rootDir, "public");
  const sitemapPresent = await detectAssetPresence([
    join(appDir, "sitemap.ts"),
    join(appDir, "sitemap.js"),
    join(appDir, "sitemap.xml"),
    join(publicDir, "sitemap.xml"),
  ]);
  const robotsPresent = await detectAssetPresence([
    join(appDir, "robots.ts"),
    join(appDir, "robots.js"),
    join(appDir, "robots.txt"),
    join(publicDir, "robots.txt"),
  ]);

  const manifestPrivacy =
    manifest?.privacy && typeof manifest.privacy === "object"
      ? (manifest.privacy as Record<string, unknown>)
      : null;
  const manifestConsent =
    manifestPrivacy?.consentMode === "explicit_opt_in" ||
    manifestPrivacy?.consentMode === "notice_opt_out"
      ? manifestPrivacy.consentMode
      : undefined;

  const appId =
    opts.appId?.trim() ||
    mergedConfig.appId?.trim() ||
    (typeof manifest?.appId === "string" ? manifest.appId.trim() : "") ||
    "ocp-site";

  const appVersion =
    opts.appVersion?.trim() ||
    mergedConfig.appVersion?.trim() ||
    (typeof manifest?.appVersion === "string" ? manifest.appVersion.trim() : "") ||
    "0.1.0";

  const blueprint = createSiteBlueprint({
    appId,
    appVersion,
    environment: opts.environment,
    gitSha: opts.gitSha,
    generator: {
      name: "@hyperlynx/ocp-web",
      version: OCP_SDK_VERSION,
      framework: "nextjs",
      mode: hasConfigData ? "hybrid" : "build_extract",
      extractedAt: new Date().toISOString(),
    },
    technical: {
      framework: "nextjs",
      router: "app-router",
      sitemapPresent,
      robotsPresent,
      ...(manifestConsent ? { consentMode: manifestConsent } : {}),
      ...(mergedConfig.technical ?? {}),
    },
    pages,
    funnels: mergedConfig.funnels,
    offers: mergedConfig.offers,
    designConstraints: mergedConfig.designConstraints,
    permittedChangeTargets: mergedConfig.permittedChangeTargets,
    experiments: mergedConfig.experiments,
  });

  if (opts.outputPath?.trim()) {
    const outPath = resolve(opts.outputPath);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(blueprint, null, 2)}\n`, "utf8");
  }

  return blueprint;
}
