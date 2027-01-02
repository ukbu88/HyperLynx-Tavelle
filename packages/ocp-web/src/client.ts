import { detectBrowserAiAgent } from "./agents.js";
import {
  detectDeviceAndViewport,
  getOrCreateSession,
  isExcludedPath,
  isTrackingAllowed,
  makeId,
  parseWhitelistedUtm,
  readStoredConsent,
  sanitizeErrorText,
  sanitizePath,
  sanitizeReferrer,
  saveSessionState,
  writeStoredConsent,
  type StoredSessionState,
} from "./privacy.js";
import { createBatchTransport } from "./transport.js";
import {
  OCP_EVENT_SCHEMA_VERSION,
  type OcpAttributionSnapshot,
  type OcpClient,
  type OcpClientConfig,
  type OcpEventItem,
  type OcpEventPropValue,
  type OcpFormInteractionAction,
  type OcpIntentCategory,
  type OcpIntentKind,
  type OcpNavRegion,
} from "./types.js";

const RESERVED_CONVERSION_NAMES = new Set([
  "conversion_confirmed",
  "confirmed_conversion",
  "confirmed_booking",
  "booking_confirmed",
  "booking_submitted",
  "enquiry_confirmed",
  "enquiry_submitted",
  "lead_confirmed",
  "lead_created",
  "deal_won",
  "revenue_recorded",
  "payment_confirmed",
  "payment_received",
  "order_completed",
  "invoice_paid",
]);

function isReservedConversionName(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n) return false;
  return (
    RESERVED_CONVERSION_NAMES.has(n) ||
    n.startsWith("ocp.conversion.") ||
    n.startsWith("ocp_conversion_") ||
    n.startsWith("conversion.") ||
    n.startsWith("conversion_confirmed")
  );
}

const VALID_INTENT_CATEGORIES = new Set<string>([
  "cta_interaction",
  "form_interaction",
  "contact_intent",
  "media_engagement",
  "product_interest",
  "booking_intent",
  "demo_interest",
  "conversion_event",
  "navigation_intent",
  "custom",
]);

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function classifyIntentHref(href: string | null | undefined): OcpIntentKind | null {
  if (!href) return null;
  const trimmed = href.trim();
  const lower = trimmed.toLowerCase();
  if (!lower) return null;
  if (lower.startsWith("tel:")) return "call_click";
  if (lower.startsWith("mailto:")) return "email_click";
  if (lower.includes("wa.me/") || lower.includes("api.whatsapp.com/")) {
    return "whatsapp_click";
  }
  if (lower === "/book" || lower.startsWith("/book?") || lower.startsWith("/book#")) {
    return "booking_click";
  }
  if (lower === "/contact" || lower.startsWith("/contact?") || lower.startsWith("/contact#")) {
    return "contact_visit";
  }
  try {
    const u = new URL(trimmed, "https://ocp.invalid");
    if (u.pathname === "/book") return "booking_click";
    if (u.pathname === "/contact") return "contact_visit";
    if (
      typeof window !== "undefined" &&
      (u.protocol === "https:" || u.protocol === "http:") &&
      u.hostname !== "ocp.invalid" &&
      normalizeHost(u.hostname) !== normalizeHost(window.location.hostname)
    ) {
      return "outbound_click";
    }
  } catch {
    return null;
  }
  return null;
}

const SAFE_IDENTIFIER_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const VALID_NAV_REGIONS = new Set<string>([
  "header",
  "footer",
  "sidebar",
  "inline",
  "breadcrumb",
  "mobile",
]);

function sanitizeSafeIdentifier(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!SAFE_IDENTIFIER_RE.test(trimmed)) return null;
  return trimmed;
}

function isSensitiveFormField(el: Element): boolean {
  const getAttr = (name: string): string =>
    typeof el.getAttribute === "function" ? (el.getAttribute(name) ?? "") : "";
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "INPUT") {
    const type = getAttr("type").trim().toLowerCase();
    if (type === "password" || type === "hidden") return true;
  }
  if (typeof el.hasAttribute === "function" && el.hasAttribute("data-ocp-sensitive")) {
    return true;
  }
  const autocomplete = getAttr("autocomplete").trim().toLowerCase();
  if (autocomplete.includes("cc-") || autocomplete === "one-time-code") {
    return true;
  }
  return false;
}

function extractSafeFieldId(el: Element): string | null {
  if (isSensitiveFormField(el)) return null;
  if (typeof el.getAttribute !== "function") return null;
  const candidates = [
    el.getAttribute("data-ocp-field"),
    el.getAttribute("name"),
    el.getAttribute("id"),
  ];
  for (const cand of candidates) {
    const clean = sanitizeSafeIdentifier(cand);
    if (clean) return clean;
  }
  return null;
}

function resolveTrackedForm(target: Element): { form: Element; formId: string } | null {
  if (typeof target.closest !== "function") return null;
  const form = target.closest("form");
  if (!form || typeof form.getAttribute !== "function") return null;
  const rawId =
    form.getAttribute("data-ocp-form") ??
    form.getAttribute("id") ??
    form.getAttribute("name");
  const formId = sanitizeSafeIdentifier(rawId);
  if (!formId) return null;
  return { form, formId };
}

function countFormFields(form: Element): number | undefined {
  if (typeof form.querySelectorAll !== "function") return undefined;
  try {
    const fields = form.querySelectorAll("input, select, textarea");
    let count = 0;
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (!f) continue;
      const type =
        typeof f.getAttribute === "function" ? (f.getAttribute("type") ?? "").toLowerCase() : "";
      if (type === "hidden") continue;
      count += 1;
    }
    return count;
  } catch {
    return undefined;
  }
}

function extractDestinationPath(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("tel:") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("javascript:") ||
    lower.startsWith("data:")
  ) {
    return null;
  }
  try {
    const u = new URL(trimmed, "https://ocp.invalid");
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return sanitizePath(u.pathname);
  } catch {
    return null;
  }
}

function inferNavRegion(anchor: Element): OcpNavRegion | null {
  if (typeof anchor.closest !== "function") return null;
  const ocpNavEl = anchor.closest("[data-ocp-nav]");
  const headerEl = anchor.closest("header");
  const footerEl = anchor.closest("footer");
  const navEl = anchor.closest("nav");
  if (!ocpNavEl && !headerEl && !footerEl && !navEl) return null;

  if (ocpNavEl && typeof ocpNavEl.getAttribute === "function") {
    const explicit = ocpNavEl.getAttribute("data-ocp-nav")?.trim().toLowerCase() ?? "";
    if (VALID_NAV_REGIONS.has(explicit)) return explicit as OcpNavRegion;
  }
  if (footerEl) return "footer";
  if (anchor.closest("aside")) return "sidebar";
  if (navEl && typeof navEl.getAttribute === "function") {
    const ariaLabel = (navEl.getAttribute("aria-label") ?? "").toLowerCase();
    if (ariaLabel.includes("breadcrumb")) return "breadcrumb";
  }
  if (headerEl) return "header";
  if (navEl) return anchor.closest("main") ? "inline" : "header";
  return "inline";
}

function sanitizeEventName(raw: string): string | null {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 64);
  if (clean.length < 2 || !/^[a-z0-9]/.test(clean)) return null;
  return clean;
}

function sanitizeEventProps(
  props: Record<string, OcpEventPropValue> | undefined,
): Record<string, OcpEventPropValue> | undefined {
  if (!props) return undefined;
  const out: Record<string, OcpEventPropValue> = {};
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(props)) {
    if (count >= 12) break;
    const key = rawKey.trim().replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 40);
    if (!key) continue;
    if (typeof rawVal === "string") {
      out[key] = sanitizeErrorText(rawVal).slice(0, 80);
      count += 1;
    } else if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      out[key] = rawVal;
      count += 1;
    } else if (typeof rawVal === "boolean") {
      out[key] = rawVal;
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function vitalRating(
  metric: "LCP" | "INP" | "CLS" | "TTFB",
  value: number,
): "good" | "needs-improvement" | "poor" {
  switch (metric) {
    case "LCP":
      return value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
    case "INP":
      return value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
    case "CLS":
      return value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
    case "TTFB":
      return value <= 800 ? "good" : value <= 1800 ? "needs-improvement" : "poor";
  }
}

const ACTIVE_CLIENT_KEY = "__HYPERLYNX_OCP_CLIENT__";
const IDLE_TIMEOUT_MS = 30_000;
const INTERACTION_THROTTLE_MS = 2_000;
const MIN_SECTION_VIEW_MS = 250;

type GlobalWithOcp = typeof globalThis & {
  [ACTIVE_CLIENT_KEY]?: OcpClient | null;
};

/** Retrieve the currently active OCP client on this page, if any. */
export function getActiveOcpClient(): OcpClient | null {
  return (globalThis as GlobalWithOcp)[ACTIVE_CLIENT_KEY] ?? null;
}

/** Explicitly register or clear the active OCP client instance. */
export function setActiveOcpClient(client: OcpClient | null): void {
  (globalThis as GlobalWithOcp)[ACTIVE_CLIENT_KEY] = client;
}

/**
 * Create a lightweight, framework-agnostic HyperLynx OCP website client.
 * Completely cookieless (sessionStorage per site only), fail-silent, and
 * respects Global Privacy Control + user opt-out/opt-in preferences.
 */
export function createOcpClient(config: OcpClientConfig): OcpClient {
  const consentMode = config.consentMode ?? "notice_opt_out";
  const respectGpc = config.respectGpc ?? true;
  const excludePaths = config.excludePaths ?? [];
  const contentPrefixes = config.contentPathPrefixes ?? ["/work/", "/knowledge/", "/blog/"];
  const collectEngagement = config.collectEngagement !== false;
  const collectHealth = config.collectHealth ?? true;
  const collectHeatmaps = config.collectHeatmaps ?? true;
  const maxBatchSize = Math.max(1, Math.min(50, config.maxBatchSize ?? 15));
  const maxQueueSize = Math.max(maxBatchSize, Math.min(200, config.maxQueueSize ?? 50));
  const flushIntervalMs = Math.max(500, config.flushIntervalMs ?? 5000);

  let session: StoredSessionState | null = null;
  let started = false;
  let isAutomatedBrowser = false;
  let pageviewTracked = false;
  let lastTrackedPath: string | null = null;
  let lastLabelControlClick: { control: Element; at: number } | null = null;
  let currentPath = "/";
  let maxScrollPct = 0;
  let lastSectionId: string | null = null;
  let sessionActiveMs = 0;
  const seenMilestones = new Set<number>();

  // Active-time section engagement state
  type SectionTimer = { visible: boolean; activeSince: number | null; accumulatedMs: number };
  const sectionTimers = new Map<string, SectionTimer>();
  let sectionObserver: IntersectionObserver | null = null;
  let ctaObserver: IntersectionObserver | null = null;
  const seenCtaImpressions = new Set<string>();
  let rescanTimer: ReturnType<typeof setTimeout> | null = null;
  let lastInteractionAt = Date.now();
  let lastInteractionMarkAt = 0;
  let idleCheckTimer: ReturnType<typeof setInterval> | null = null;
  let windowFocused = true;

  // Form friction state (NEVER stores field values!)
  type FormState = {
    formId: string;
    sectionId: string | null;
    started: boolean;
    submitted: boolean;
    lastFocusedField: string | null;
    fieldCount?: number;
    errorDebounce: Map<string, number>;
  };
  const formStates = new Map<string, FormState>();

  // Media milestone auto-instrumentation state
  const seenMediaMilestones = new Map<string, Set<string | number>>();
  const mediaBindings: Array<{
    el: Element;
    onPlay: () => void;
    onTimeUpdate: () => void;
    onEnded: () => void;
  }> = [];

  // Core Web Vitals state (flushed once per pageview)
  let lcpValue: number | null = null;
  let clsValue = 0;
  let clsSeen = false;
  let inpValue: number | null = null;
  let ttfbSent = false;
  let vitalsStarted = false;
  const vitalsObservers: PerformanceObserver[] = [];

  let onVisibility: (() => void) | null = null;
  let onFocus: (() => void) | null = null;
  let onBlur: (() => void) | null = null;
  let onActivity: (() => void) | null = null;
  let onPageHide: (() => void) | null = null;
  let onClick: ((ev: MouseEvent) => void) | null = null;
  let onFocusIn: ((ev: Event) => void) | null = null;
  let onInvalid: ((ev: Event) => void) | null = null;
  let onSubmit: ((ev: Event) => void) | null = null;
  let onScroll: (() => void) | null = null;
  let onError: ((ev: ErrorEvent) => void) | null = null;
  let onRejection: ((ev: PromiseRejectionEvent) => void) | null = null;

  const recentClicks: Array<{ x: number; y: number; at: number }> = [];

  let clientApi: OcpClient | null = null;

  const transport = createBatchTransport({
    endpoint: config.endpoint,
    flushIntervalMs,
    maxBatchSize,
    maxQueueSize,
    fetchImpl: config.fetchImpl,
    buildBatch: (events) => {
      const { deviceCategory, viewportBucket, browserFamily } = detectDeviceAndViewport();
      const s = ensureSession(currentPath);
      return {
        schemaVersion: OCP_EVENT_SCHEMA_VERSION,
        ...(config.siteKey ? { siteKey: config.siteKey } : {}),
        ...(config.siteVersion ? { siteVersion: config.siteVersion } : {}),
        ...(config.deploymentId ? { deploymentId: config.deploymentId } : {}),
        ...(config.environment ? { environment: config.environment } : {}),
        sessionId: s.sessionId,
        deviceCategory,
        browserFamily,
        viewportBucket,
        ...(config.experiments && Object.keys(config.experiments).length > 0
          ? { experiments: config.experiments }
          : {}),
        sentAt: new Date().toISOString(),
        events,
      };
    },
  });

  function enabled(): boolean {
    if (!config.endpoint?.trim()) return false;
    return isTrackingAllowed(consentMode, respectGpc);
  }

  function ensureSession(
    initialPath: string,
    opts?: { referrerHost?: string; utm?: ReturnType<typeof parseWhitelistedUtm> },
  ): StoredSessionState {
    if (typeof window !== "undefined") {
      session = getOrCreateSession(initialPath, opts);
      return session;
    }
    if (!session) {
      session = {
        sessionId: makeId("sess"),
        entryPath: sanitizePath(initialPath),
        referrerHost: opts?.referrerHost,
        utm: opts?.utm,
        touchedContentSlugs: [],
        lastSeenAt: Date.now(),
      };
    }
    return session;
  }

  function recordContentTouch(path: string) {
    if (!session) return;
    const matchPrefix = contentPrefixes.find((p) => path.startsWith(p));
    if (!matchPrefix) return;
    const slug = path.slice(matchPrefix.length).split("/")[0]?.trim();
    if (!slug) return;
    if (!session.touchedContentSlugs.includes(slug)) {
      session.touchedContentSlugs = [...session.touchedContentSlugs, slug].slice(0, 10);
      saveSessionState(session);
    }
  }

  function emit(event: OcpEventItem) {
    if (!enabled()) return;
    if (isExcludedPath(event.path, excludePaths)) return;
    transport.enqueue(event);
  }

  function isUserActiveNow(now = Date.now()): boolean {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return false;
    if (!windowFocused) return false;
    if (now - lastInteractionAt > IDLE_TIMEOUT_MS) return false;
    return true;
  }

  function pauseAllSections(now = Date.now()) {
    for (const timer of sectionTimers.values()) {
      if (timer.activeSince !== null) {
        timer.accumulatedMs += Math.max(0, now - timer.activeSince);
        timer.activeSince = null;
      }
    }
  }

  function resumeVisibleSections(now = Date.now()) {
    if (!isUserActiveNow(now)) return;
    for (const timer of sectionTimers.values()) {
      if (timer.visible && timer.activeSince === null) {
        timer.activeSince = now;
      }
    }
  }

  function flushSection(sectionId: string, opts?: { path?: string; exitedAfter?: boolean }) {
    const timer = sectionTimers.get(sectionId);
    if (!timer) return;
    const now = Date.now();
    if (timer.activeSince !== null) {
      timer.accumulatedMs += Math.max(0, now - timer.activeSince);
      timer.activeSince = timer.visible && isUserActiveNow(now) ? now : null;
    }
    const ms = Math.round(timer.accumulatedMs);
    timer.accumulatedMs = 0;
    if (ms >= MIN_SECTION_VIEW_MS) {
      lastSectionId = sectionId;
      trackSectionEngagement(sectionId, ms, {
        path: opts?.path ?? currentPath,
        exitedAfter: opts?.exitedAfter,
      });
    }
  }

  function flushAllSections(opts?: { path?: string; markLastExit?: boolean }) {
    const now = Date.now();
    pauseAllSections(now);
    const pending: Array<{ id: string; ms: number; visible: boolean }> = [];
    for (const [id, timer] of sectionTimers.entries()) {
      const ms = Math.round(timer.accumulatedMs);
      timer.accumulatedMs = 0;
      if (ms >= MIN_SECTION_VIEW_MS) {
        pending.push({ id, ms, visible: timer.visible });
      }
    }
    if (pending.length === 0) return;
    let exitTargetId: string | null = null;
    if (opts?.markLastExit) {
      const visibleOnes = pending.filter((p) => p.visible);
      exitTargetId = (visibleOnes[visibleOnes.length - 1] ?? pending[pending.length - 1])?.id ?? null;
    }
    for (const item of pending) {
      const isExit = opts?.markLastExit === true && item.id === exitTargetId;
      lastSectionId = item.id;
      trackSectionEngagement(item.id, item.ms, {
        path: opts?.path ?? currentPath,
        exitedAfter: isExit || undefined,
      });
    }
  }

  function disconnectCtaObserver() {
    if (ctaObserver) {
      ctaObserver.disconnect();
      ctaObserver = null;
    }
  }

  function disconnectMediaListeners() {
    while (mediaBindings.length > 0) {
      const b = mediaBindings.pop();
      if (!b) continue;
      if (typeof b.el.removeEventListener === "function") {
        b.el.removeEventListener("play", b.onPlay);
        b.el.removeEventListener("timeupdate", b.onTimeUpdate);
        b.el.removeEventListener("ended", b.onEnded);
      }
    }
  }

  function rescanCtas() {
    if (!collectEngagement || !started || isAutomatedBrowser || typeof document === "undefined") return;
    if (typeof IntersectionObserver === "undefined") return;
    disconnectCtaObserver();
    if (!enabled() || isExcludedPath(currentPath, excludePaths)) return;
    const nodes = document.querySelectorAll("[data-ocp-cta], [data-ocp-intent]");
    if (!nodes || nodes.length === 0) return;
    ctaObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
          const el = entry.target;
          if (typeof el.getAttribute !== "function") continue;
          const targetId = (
            el.getAttribute("data-ocp-cta") ??
            el.getAttribute("data-ocp-target") ??
            el.getAttribute("data-ocp-intent") ??
            ""
          ).trim().slice(0, 120);
          if (!targetId || seenCtaImpressions.has(targetId)) continue;
          seenCtaImpressions.add(targetId);
          const sectionId =
            typeof el.closest === "function"
              ? el.closest("[data-ocp-section]")?.getAttribute("data-ocp-section") ?? null
              : null;
          const label =
            el.getAttribute("data-ocp-label") ??
            el.getAttribute("data-ocp-track") ??
            ((el.textContent || "").trim().slice(0, 80) || null);
          const intent = el.getAttribute("data-ocp-intent")?.trim().slice(0, 64) ?? null;
          trackCtaImpression(targetId, {
            path: currentPath,
            sectionId,
            label,
            intent,
          });
        }
      },
      { threshold: [0, 0.5] },
    );
    nodes.forEach((node) => ctaObserver?.observe(node));
  }

  function recordMediaMilestone(
    mediaId: string,
    milestone: "play" | 25 | 50 | 75 | 100,
    sectionId: string | null,
  ) {
    let seen = seenMediaMilestones.get(mediaId);
    if (!seen) {
      seen = new Set<string | number>();
      seenMediaMilestones.set(mediaId, seen);
    }
    if (seen.has(milestone)) return;
    seen.add(milestone);
    trackMedia(mediaId, milestone, { path: currentPath, sectionId });
  }

  function rescanMedia() {
    if (!collectEngagement || !started || isAutomatedBrowser || typeof document === "undefined") return;
    disconnectMediaListeners();
    if (!enabled() || isExcludedPath(currentPath, excludePaths)) return;
    const nodes = document.querySelectorAll("video[data-ocp-media], audio[data-ocp-media]");
    if (!nodes || nodes.length === 0) return;
    nodes.forEach((el) => {
      if (typeof el.getAttribute !== "function" || typeof el.addEventListener !== "function") return;
      const mediaId = el.getAttribute("data-ocp-media")?.trim().slice(0, 80);
      if (!mediaId) return;
      const sectionId =
        typeof el.closest === "function"
          ? el.closest("[data-ocp-section]")?.getAttribute("data-ocp-section") ?? null
          : null;
      const onPlay = () => {
        if (!enabled()) return;
        recordMediaMilestone(mediaId, "play", sectionId);
      };
      const onTimeUpdate = () => {
        if (!enabled()) return;
        const mediaEl = el as { currentTime?: number; duration?: number };
        const duration = mediaEl.duration;
        const currentTime = mediaEl.currentTime;
        if (
          typeof duration !== "number" ||
          !Number.isFinite(duration) ||
          duration <= 0 ||
          typeof currentTime !== "number" ||
          !Number.isFinite(currentTime)
        ) {
          return;
        }
        const pct = (currentTime / duration) * 100;
        for (const m of [25, 50, 75, 100] as const) {
          if (pct >= m) {
            recordMediaMilestone(mediaId, m, sectionId);
          }
        }
      };
      const onEnded = () => {
        if (!enabled()) return;
        recordMediaMilestone(mediaId, 100, sectionId);
      };
      el.addEventListener("play", onPlay);
      el.addEventListener("timeupdate", onTimeUpdate);
      el.addEventListener("ended", onEnded);
      mediaBindings.push({ el, onPlay, onTimeUpdate, onEnded });
    });
  }

  function flushAbandonedForms(path: string) {
    if (isAutomatedBrowser) return;
    for (const state of formStates.values()) {
      if (state.started && !state.submitted) {
        trackFormAbandon(state.formId, {
          path,
          sectionId: state.sectionId,
          fieldCount: state.fieldCount,
          lastFocusedField: state.lastFocusedField,
        });
      }
    }
    formStates.clear();
  }

  function disconnectSectionObserver() {
    if (rescanTimer !== null) {
      clearTimeout(rescanTimer);
      rescanTimer = null;
    }
    if (sectionObserver) {
      sectionObserver.disconnect();
      sectionObserver = null;
    }
    sectionTimers.clear();
    disconnectCtaObserver();
    disconnectMediaListeners();
  }

  function rescanSections() {
    if (!collectEngagement || !started || typeof document === "undefined") return;
    if (typeof IntersectionObserver === "undefined") return;
    disconnectSectionObserver();
    if (!enabled() || isExcludedPath(currentPath, excludePaths)) return;
    const nodes = document.querySelectorAll("[data-ocp-section]");
    if (nodes.length === 0) return;
    sectionObserver = new IntersectionObserver(
      (entries) => {
        const now = Date.now();
        for (const entry of entries) {
          const sectionId = entry.target.getAttribute("data-ocp-section")?.trim();
          if (!sectionId) continue;
          let timer = sectionTimers.get(sectionId);
          if (!timer) {
            timer = { visible: false, activeSince: null, accumulatedMs: 0 };
            sectionTimers.set(sectionId, timer);
          }
          if (entry.isIntersecting && entry.intersectionRatio >= 0.3) {
            timer.visible = true;
            lastSectionId = sectionId;
            if (isUserActiveNow(now) && timer.activeSince === null) {
              timer.activeSince = now;
            }
          } else if (timer.visible) {
            timer.visible = false;
            flushSection(sectionId, { path: currentPath });
          }
        }
      },
      { threshold: [0, 0.3] },
    );
    nodes.forEach((node) => sectionObserver?.observe(node));
  }

  function scheduleSectionScan() {
    if (!collectEngagement || !started || typeof window === "undefined") return;
    if (rescanTimer !== null) clearTimeout(rescanTimer);
    rescanTimer = setTimeout(() => {
      rescanTimer = null;
      rescanSections();
      rescanCtas();
      rescanMedia();
    }, 0);
  }

  function flushVitals(path: string) {
    if (isAutomatedBrowser) return;
    if (!collectHealth || !enabled() || isExcludedPath(path, excludePaths)) return;
    if (!ttfbSent && typeof performance !== "undefined" && typeof performance.getEntriesByType === "function") {
      try {
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        if (nav && Number.isFinite(nav.responseStart) && nav.responseStart > 0) {
          ttfbSent = true;
          trackWebVital("TTFB", Math.round(nav.responseStart), path);
        }
      } catch {
        // Ignore unsupported navigation timing.
      }
    }
    if (lcpValue !== null) {
      trackWebVital("LCP", Math.round(lcpValue), path);
      lcpValue = null;
    }
    if (clsSeen) {
      trackWebVital("CLS", Number(clsValue.toFixed(4)), path);
      clsValue = 0;
      clsSeen = false;
    }
    if (inpValue !== null) {
      trackWebVital("INP", Math.round(inpValue), path);
      inpValue = null;
    }
  }

  function startVitalsObservers() {
    if (!collectHealth || vitalsStarted || typeof PerformanceObserver === "undefined") return;
    vitalsStarted = true;
    const supported =
      (PerformanceObserver as unknown as { supportedEntryTypes?: readonly string[] }).supportedEntryTypes ?? [];
    try {
      if (supported.includes("largest-contentful-paint")) {
        const po = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last && Number.isFinite(last.startTime)) {
            lcpValue = last.startTime;
          }
        });
        po.observe({ type: "largest-contentful-paint", buffered: true });
        vitalsObservers.push(po);
      }
    } catch {
      // Fail silently on unsupported browsers.
    }
    try {
      if (supported.includes("layout-shift")) {
        const po = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<PerformanceEntry & { value?: number; hadRecentInput?: boolean }>) {
            if (!entry.hadRecentInput && typeof entry.value === "number") {
              clsValue += entry.value;
              clsSeen = true;
            }
          }
        });
        po.observe({ type: "layout-shift", buffered: true });
        vitalsObservers.push(po);
      }
    } catch {
      // Fail silently.
    }
    try {
      if (supported.includes("event")) {
        const po = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (typeof entry.duration === "number" && (inpValue === null || entry.duration > inpValue)) {
              inpValue = entry.duration;
            }
          }
        });
        po.observe({ type: "event", buffered: true, durationThreshold: 40 } as PerformanceObserverInit);
        vitalsObservers.push(po);
      }
    } catch {
      // Fail silently.
    }
  }

  function stopVitalsObservers() {
    vitalsStarted = false;
    while (vitalsObservers.length > 0) {
      try {
        vitalsObservers.pop()?.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
  }

  function trackPageview(
    path?: string,
    opts?: { referrer?: string | null; title?: string; search?: string },
  ) {
    if (!enabled()) return;
    const rawPath = path ?? (typeof window !== "undefined" ? window.location.pathname : "/");
    const cleanPath = sanitizePath(rawPath);
    if (isExcludedPath(cleanPath, excludePaths)) {
      if (currentPath !== cleanPath) {
        flushAbandonedForms(currentPath);
        flushAllSections({ path: currentPath });
        flushVitals(currentPath);
        disconnectSectionObserver();
      }
      currentPath = cleanPath;
      return;
    }

    if (started && currentPath !== cleanPath) {
      flushAbandonedForms(currentPath);
      flushAllSections({ path: currentPath });
      flushVitals(currentPath);
    }

    currentPath = cleanPath;
    maxScrollPct = 0;
    lastSectionId = null;
    seenMilestones.clear();
    seenCtaImpressions.clear();
    seenMediaMilestones.clear();
    lcpValue = null;
    clsValue = 0;
    clsSeen = false;
    inpValue = null;
    lastInteractionAt = Date.now();

    const search =
      opts?.search ?? (typeof window !== "undefined" ? window.location.search : "");
    const utm = parseWhitelistedUtm(search);
    const refSanitized = sanitizeReferrer(
      opts?.referrer !== undefined
        ? opts.referrer
        : typeof document !== "undefined"
          ? document.referrer
          : null,
    );
    let referrerHost: string | undefined;
    if (refSanitized && refSanitized !== "opaque") {
      try {
        referrerHost = new URL(refSanitized).hostname;
      } catch {
        referrerHost = "unknown";
      }
    } else if (refSanitized === "opaque") {
      referrerHost = "unknown";
    }

    ensureSession(cleanPath, { referrerHost, utm });
    recordContentTouch(cleanPath);

    const browserAgent = detectBrowserAiAgent();
    if (browserAgent) {
      isAutomatedBrowser = true;
      emit({
        eventId: makeId("aevt"),
        occurredAt: new Date().toISOString(),
        type: "ai_agent_hit",
        path: cleanPath,
        pageVersion: config.siteVersion,
        agentName: browserAgent.agentName,
        agentOperator: browserAgent.agentOperator,
        agentClass: browserAgent.agentClass,
        detectionMethod: browserAgent.detectionMethod,
        confidence: browserAgent.confidence,
        httpMethod: "GET",
        signatureAgent: browserAgent.signatureAgent,
        userAgentSnippet: browserAgent.userAgentSnippet,
        isJsRuntime: true,
      });
      return;
    }

    pageviewTracked = true;
    lastTrackedPath = cleanPath;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "pageview",
      path: cleanPath,
      pageVersion: config.siteVersion,
      referrer: refSanitized,
      utm,
      title: opts?.title?.slice(0, 160),
    });

    if (cleanPath === "/contact" || cleanPath.startsWith("/contact/")) {
      emit({
        eventId: makeId("evt"),
        occurredAt: new Date().toISOString(),
        type: "conversion_intent",
        path: cleanPath,
        pageVersion: config.siteVersion,
        intent: "contact_visit",
      });
    }

    scheduleSectionScan();
  }

  function trackIntent(
    intent: OcpIntentKind,
    opts?: {
      path?: string;
      intentCategory?: OcpIntentCategory;
      label?: string | null;
      sectionId?: string | null;
    },
  ) {
    const cleanIntent = sanitizeEventName(String(intent));
    if (!cleanIntent || isReservedConversionName(cleanIntent)) return;
    const cleanPath = sanitizePath(opts?.path ?? currentPath);
    const intentCategory =
      opts?.intentCategory && VALID_INTENT_CATEGORIES.has(opts.intentCategory)
        ? opts.intentCategory
        : undefined;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "conversion_intent",
      path: cleanPath,
      pageVersion: config.siteVersion,
      intent: cleanIntent,
      ...(intentCategory ? { intentCategory } : {}),
      label: opts?.label ? sanitizeErrorText(opts.label).slice(0, 120) : null,
      sectionId: opts?.sectionId?.slice(0, 80) ?? null,
    });
  }

  function trackEvent(
    name: string,
    props?: Record<string, OcpEventPropValue>,
    opts?: { path?: string; category?: string; sectionId?: string | null; value?: number },
  ) {
    const cleanName = sanitizeEventName(name);
    if (!cleanName || isReservedConversionName(cleanName)) return;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "custom_event",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      name: cleanName,
      category: opts?.category ? sanitizeErrorText(opts.category).slice(0, 40) : undefined,
      sectionId: opts?.sectionId?.slice(0, 80) ?? null,
      value: opts?.value !== undefined && Number.isFinite(opts.value) ? opts.value : undefined,
      props: sanitizeEventProps(props),
    });
  }

  function trackMedia(
    mediaId: string,
    milestone: "play" | 25 | 50 | 75 | 100,
    opts?: { path?: string; sectionId?: string | null },
  ) {
    const cleanMediaId = mediaId.trim().slice(0, 80);
    if (!cleanMediaId) return;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "media_progress",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      mediaId: cleanMediaId,
      milestone,
      sectionId: opts?.sectionId?.slice(0, 80) ?? null,
    });
  }

  function trackCtaImpression(
    targetId: string,
    opts?: {
      path?: string;
      sectionId?: string | null;
      label?: string | null;
      intent?: string | null;
    },
  ) {
    const cleanTargetId = targetId.trim().slice(0, 120);
    if (!cleanTargetId) return;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "cta_impression",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      targetId: cleanTargetId,
      sectionId: opts?.sectionId?.slice(0, 80) ?? null,
      label: opts?.label ? sanitizeErrorText(opts.label).slice(0, 120) : null,
      intent: opts?.intent ? sanitizeEventName(opts.intent) : null,
    });
  }

  function trackNavigationClick(
    destinationPath: string,
    opts?: {
      path?: string;
      targetId?: string | null;
      label?: string | null;
      navRegion?: OcpNavRegion;
    },
  ) {
    const cleanDest = sanitizePath(destinationPath);
    if (!cleanDest) return;
    const navRegion =
      opts?.navRegion && VALID_NAV_REGIONS.has(opts.navRegion) ? opts.navRegion : undefined;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "navigation_click",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      targetId: opts?.targetId ? opts.targetId.trim().slice(0, 120) : null,
      label: opts?.label ? sanitizeErrorText(opts.label).slice(0, 120) : null,
      destinationPath: cleanDest,
      ...(navRegion ? { navRegion } : {}),
    });
  }

  function emitFormInteraction(
    action: OcpFormInteractionAction,
    formId: string,
    opts?: {
      path?: string;
      sectionId?: string | null;
      lastFocusedField?: string | null;
      errorFields?: string[];
      errorCount?: number;
      fieldCount?: number;
    },
  ) {
    const cleanFormId = sanitizeSafeIdentifier(formId);
    if (!cleanFormId) return;
    const cleanLastFocused = sanitizeSafeIdentifier(opts?.lastFocusedField ?? null);
    let cleanErrorFields: string[] | undefined;
    if (Array.isArray(opts?.errorFields) && opts.errorFields.length > 0) {
      const unique = new Set<string>();
      for (const raw of opts.errorFields) {
        const clean = sanitizeSafeIdentifier(raw);
        if (clean) unique.add(clean);
        if (unique.size >= 10) break;
      }
      if (unique.size > 0) cleanErrorFields = [...unique];
    }
    const cleanErrorCount =
      typeof opts?.errorCount === "number" && Number.isFinite(opts.errorCount) && opts.errorCount >= 0
        ? Math.min(100, Math.round(opts.errorCount))
        : cleanErrorFields?.length;
    const cleanFieldCount =
      typeof opts?.fieldCount === "number" && Number.isFinite(opts.fieldCount) && opts.fieldCount >= 0
        ? Math.min(200, Math.round(opts.fieldCount))
        : undefined;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "form_interaction",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      formId: cleanFormId,
      action,
      sectionId: opts?.sectionId?.slice(0, 80) ?? null,
      lastFocusedField: cleanLastFocused,
      ...(cleanErrorFields ? { errorFields: cleanErrorFields } : {}),
      ...(cleanErrorCount !== undefined ? { errorCount: cleanErrorCount } : {}),
      ...(cleanFieldCount !== undefined ? { fieldCount: cleanFieldCount } : {}),
    });
  }

  function trackFormStart(
    formId: string,
    opts?: { path?: string; sectionId?: string | null; fieldCount?: number; lastFocusedField?: string | null },
  ) {
    emitFormInteraction("start", formId, opts);
  }

  function trackFormAttempt(
    formId: string,
    opts?: { path?: string; sectionId?: string | null; fieldCount?: number; lastFocusedField?: string | null },
  ) {
    emitFormInteraction("submit_attempt", formId, opts);
  }

  function trackFormValidationError(
    formId: string,
    errorFields?: string[],
    opts?: {
      path?: string;
      sectionId?: string | null;
      errorCount?: number;
      fieldCount?: number;
      lastFocusedField?: string | null;
    },
  ) {
    emitFormInteraction("validation_error", formId, {
      ...opts,
      errorFields,
    });
  }

  function trackFormAbandon(
    formId: string,
    opts?: { path?: string; sectionId?: string | null; fieldCount?: number; lastFocusedField?: string | null },
  ) {
    emitFormInteraction("abandon", formId, opts);
  }

  function trackSectionEngagement(
    sectionId: string,
    activeViewMs: number,
    opts?: { path?: string; exitedAfter?: boolean },
  ) {
    const clean = sectionId.trim().slice(0, 80);
    if (!clean) return;
    const clampedMs = Math.max(0, Math.min(3_600_000, Math.round(activeViewMs)));
    sessionActiveMs = Math.min(86_400_000, sessionActiveMs + clampedMs);
    lastSectionId = clean;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "section_engagement",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      sectionId: clean,
      activeViewMs: clampedMs,
      exitedAfter: opts?.exitedAfter,
    });
  }

  function trackClick(input: {
    path?: string;
    sectionId?: string | null;
    semanticTarget?: string | null;
    label?: string | null;
    gridX?: number;
    gridY?: number;
    isInteractive?: boolean;
    frustration?: boolean;
  }) {
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "interaction_click",
      path: sanitizePath(input.path ?? currentPath),
      pageVersion: config.siteVersion,
      sectionId: input.sectionId?.slice(0, 80) ?? null,
      semanticTarget: input.semanticTarget?.slice(0, 120) ?? null,
      label: input.label?.slice(0, 120) ?? null,
      gridX: input.gridX !== undefined ? Math.max(0, Math.min(49, Math.round(input.gridX))) : undefined,
      gridY: input.gridY !== undefined ? Math.max(0, Math.min(99, Math.round(input.gridY))) : undefined,
      isInteractive: input.isInteractive ?? true,
      frustration: input.frustration ?? false,
    });
  }

  function trackWebVital(metric: "LCP" | "INP" | "CLS" | "TTFB", value: number, path?: string) {
    if (!Number.isFinite(value) || value < 0) return;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "web_vital",
      path: sanitizePath(path ?? currentPath),
      pageVersion: config.siteVersion,
      metric,
      value,
      rating: vitalRating(metric, value),
    });
  }

  function trackError(
    errorKind: "js_error" | "unhandled_rejection" | "failed_request" | "nav_error",
    message?: string,
    opts?: { path?: string; statusCode?: number },
  ) {
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "client_error",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      errorKind,
      message: sanitizeErrorText(message),
      statusCode: opts?.statusCode,
    });
  }

  function emitSessionEnd() {
    if (isAutomatedBrowser) return;
    if (!enabled() || isExcludedPath(currentPath, excludePaths)) return;
    flushAbandonedForms(currentPath);
    flushAllSections({ path: currentPath, markLastExit: true });
    if (pageviewTracked) {
      flushVitals(currentPath);
      emit({
        eventId: makeId("evt"),
        occurredAt: new Date().toISOString(),
        type: "session_end",
        path: currentPath,
        pageVersion: config.siteVersion,
        maxScrollPct,
        lastSectionId,
        activeTimeMs: sessionActiveMs,
      });
    }
    transport.flush();
  }

  function start() {
    if (started || typeof window === "undefined" || typeof document === "undefined") return;
    started = true;
    windowFocused = typeof document.hasFocus !== "function" || document.hasFocus();
    lastInteractionAt = Date.now();
    if (clientApi) setActiveOcpClient(clientApi);
    isAutomatedBrowser = Boolean(detectBrowserAiAgent());
    if (isAutomatedBrowser) return;

    onVisibility = () => {
      if (document.visibilityState === "hidden") {
        pauseAllSections();
        emitSessionEnd();
      } else {
        lastInteractionAt = Date.now();
        resumeVisibleSections();
      }
    };
    onFocus = () => {
      windowFocused = true;
      lastInteractionAt = Date.now();
      resumeVisibleSections();
    };
    onBlur = () => {
      windowFocused = false;
      pauseAllSections();
    };
    onActivity = () => {
      const now = Date.now();
      if (now - lastInteractionMarkAt < INTERACTION_THROTTLE_MS) return;
      lastInteractionMarkAt = now;
      lastInteractionAt = now;
      resumeVisibleSections(now);
    };
    onPageHide = () => emitSessionEnd();

    onClick = (ev: MouseEvent) => {
      if (!enabled()) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-ocp-ignore]")) return;

      const nowMs = Date.now();
      if (
        lastLabelControlClick &&
        target === lastLabelControlClick.control &&
        nowMs - lastLabelControlClick.at < 50
      ) {
        lastLabelControlClick = null;
        return;
      }
      const labelEl = target.closest("label");
      if (
        typeof HTMLLabelElement !== "undefined" &&
        labelEl instanceof HTMLLabelElement &&
        labelEl.control &&
        target !== labelEl.control
      ) {
        lastLabelControlClick = { control: labelEl.control, at: nowMs };
      }

      const sectionEl = target.closest("[data-ocp-section]");
      const sectionId = sectionEl?.getAttribute("data-ocp-section") ?? null;
      const anchor = target.closest("a[href]");
      const intentTarget = target.closest("[data-ocp-intent]");
      const eventTarget = target.closest("[data-ocp-event]");
      const interactiveEl = target.closest(
        "a, button, input, select, textarea, label, [role='button'], [role='checkbox'], [role='radio'], [role='switch'], [role='tab'], summary, [data-ocp-track]",
      );

      let emittedIntent = false;
      if (intentTarget) {
        const rawIntent = sanitizeEventName(intentTarget.getAttribute("data-ocp-intent") ?? "");
        const rawCat = intentTarget.getAttribute("data-ocp-intent-category")?.trim() ?? "";
        const intentCategory = VALID_INTENT_CATEGORIES.has(rawCat)
          ? (rawCat as OcpIntentCategory)
          : undefined;
        if (rawIntent && !isReservedConversionName(rawIntent)) {
          emittedIntent = true;
          trackIntent(rawIntent, {
            path: window.location.pathname,
            intentCategory,
            label:
              intentTarget.getAttribute("data-ocp-track") ??
              ((intentTarget.textContent || "").trim().slice(0, 80) || null),
            sectionId,
          });
        }
      }
      if (!emittedIntent && anchor instanceof HTMLAnchorElement) {
        const intent = classifyIntentHref(anchor.getAttribute("href"));
        if (intent) {
          trackIntent(intent, {
            path: window.location.pathname,
            label: (anchor.textContent || "").trim().slice(0, 80) || null,
            sectionId,
          });
        }
      }
      if (anchor && typeof anchor.getAttribute === "function") {
        const navRegion = inferNavRegion(anchor);
        if (navRegion) {
          const destPath = extractDestinationPath(anchor.getAttribute("href"));
          if (destPath) {
            const targetId =
              anchor.getAttribute("data-ocp-cta") ??
              anchor.getAttribute("data-ocp-target") ??
              anchor.getAttribute("data-ocp-nav") ??
              null;
            trackNavigationClick(destPath, {
              path: window.location.pathname,
              targetId,
              label:
                anchor.getAttribute("data-ocp-label") ??
                ((anchor.textContent || "").trim().slice(0, 80) || null),
              navRegion,
            });
          }
        }
      }
      if (eventTarget) {
        const rawEvent = eventTarget.getAttribute("data-ocp-event");
        if (rawEvent) {
          trackEvent(
            rawEvent,
            undefined,
            {
              path: window.location.pathname,
              category: eventTarget.getAttribute("data-ocp-category") ?? undefined,
              sectionId,
            },
          );
        }
      }

      if (collectHeatmaps) {
        const now = Date.now();
        while (recentClicks.length > 0 && now - recentClicks[0]!.at > 1500) {
          recentClicks.shift();
        }
        const nearCount = recentClicks.filter(
          (c) => Math.hypot(c.x - ev.clientX, c.y - ev.clientY) <= 24,
        ).length;
        recentClicks.push({ x: ev.clientX, y: ev.clientY, at: now });
        const docW = Math.max(1, document.documentElement.scrollWidth || window.innerWidth);
        const docH = Math.max(1, document.documentElement.scrollHeight || window.innerHeight);
        const gridX = Math.floor((ev.pageX / docW) * 50);
        const gridY = Math.floor((ev.pageY / docH) * 100);
        const semanticTarget =
          target.closest("[data-ocp-track]")?.getAttribute("data-ocp-track") ??
          (interactiveEl instanceof HTMLElement ? interactiveEl.tagName.toLowerCase() : "non-interactive");
        const isFormField =
          (typeof HTMLInputElement !== "undefined" && interactiveEl instanceof HTMLInputElement) ||
          (typeof HTMLTextAreaElement !== "undefined" && interactiveEl instanceof HTMLTextAreaElement) ||
          (typeof HTMLSelectElement !== "undefined" && interactiveEl instanceof HTMLSelectElement);
        trackClick({
          path: window.location.pathname,
          sectionId,
          semanticTarget,
          label:
            interactiveEl && !isFormField
              ? (interactiveEl.textContent || "").trim().slice(0, 80) || null
              : null,
          gridX,
          gridY,
          isInteractive: Boolean(interactiveEl),
          frustration: nearCount >= 2,
        });
      }
    };

    if (collectEngagement) {
      onScroll = () => {
        if (!enabled()) return;
        const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const pct = Math.max(0, Math.min(100, Math.round((window.scrollY / docH) * 100)));
        if (pct > maxScrollPct) maxScrollPct = pct;
        for (const m of [25, 50, 75, 100] as const) {
          if (pct >= m && !seenMilestones.has(m)) {
            seenMilestones.add(m);
            emit({
              eventId: makeId("evt"),
              occurredAt: new Date().toISOString(),
              type: "scroll_milestone",
              path: sanitizePath(window.location.pathname),
              pageVersion: config.siteVersion,
              depthPct: m,
            });
          }
        }
      };
      window.addEventListener("scroll", onScroll, { passive: true });
      idleCheckTimer = setInterval(() => {
        if (Date.now() - lastInteractionAt > IDLE_TIMEOUT_MS) {
          pauseAllSections();
        }
      }, 5_000);
      scheduleSectionScan();
    }

    if (collectHealth) {
      onError = (ev: ErrorEvent) => {
        trackError("js_error", ev.message, { path: window.location.pathname });
      };
      onRejection = (ev: PromiseRejectionEvent) => {
        const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason ?? "");
        trackError("unhandled_rejection", msg, { path: window.location.pathname });
      };
      window.addEventListener("error", onError);
      window.addEventListener("unhandledrejection", onRejection);
      if (enabled()) {
        startVitalsObservers();
      }
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    window.addEventListener("scroll", onActivity, { passive: true });
    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity, { passive: true });
    window.addEventListener("mousemove", onActivity, { passive: true });
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("click", onClick, { passive: true });

    // Form friction auto-instrumentation (strictly zero field values read!)
    const getOrCreateFormState = (form: Element, formId: string): FormState => {
      let state = formStates.get(formId);
      if (!state) {
        const sectionId =
          typeof form.closest === "function"
            ? form.closest("[data-ocp-section]")?.getAttribute("data-ocp-section") ?? null
            : null;
        state = {
          formId,
          sectionId,
          started: false,
          submitted: false,
          lastFocusedField: null,
          fieldCount: countFormFields(form),
          errorDebounce: new Map<string, number>(),
        };
        formStates.set(formId, state);
      }
      return state;
    };

    onFocusIn = (ev: Event) => {
      if (!enabled() || isExcludedPath(window.location.pathname, excludePaths)) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const tracked = resolveTrackedForm(target);
      if (!tracked) return;
      // Skip non-eligible fields (password, hidden, sensitive, cc-*, one-time-code)
      if (isSensitiveFormField(target)) return;
      const state = getOrCreateFormState(tracked.form, tracked.formId);
      const fieldId = extractSafeFieldId(target);
      if (fieldId) state.lastFocusedField = fieldId;
      if (!state.started) {
        state.started = true;
        trackFormStart(state.formId, {
          path: window.location.pathname,
          sectionId: state.sectionId,
          fieldCount: state.fieldCount,
          lastFocusedField: state.lastFocusedField,
        });
      }
    };

    onInvalid = (ev: Event) => {
      if (!enabled() || isExcludedPath(window.location.pathname, excludePaths)) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const tracked = resolveTrackedForm(target);
      if (!tracked) return;
      const state = getOrCreateFormState(tracked.form, tracked.formId);
      const fieldId = extractSafeFieldId(target);
      const debounceKey = fieldId ?? "__invalid__";
      const now = Date.now();
      const lastAt = state.errorDebounce.get(debounceKey) ?? 0;
      if (now - lastAt < 500) return;
      state.errorDebounce.set(debounceKey, now);
      trackFormValidationError(state.formId, fieldId ? [fieldId] : undefined, {
        path: window.location.pathname,
        sectionId: state.sectionId,
        errorCount: 1,
        fieldCount: state.fieldCount,
        lastFocusedField: state.lastFocusedField,
      });
    };

    onSubmit = (ev: Event) => {
      if (!enabled() || isExcludedPath(window.location.pathname, excludePaths)) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const tracked = resolveTrackedForm(target);
      if (!tracked) return;
      const state = getOrCreateFormState(tracked.form, tracked.formId);
      state.submitted = true;
      trackFormAttempt(state.formId, {
        path: window.location.pathname,
        sectionId: state.sectionId,
        fieldCount: state.fieldCount,
        lastFocusedField: state.lastFocusedField,
      });
    };

    document.addEventListener("focusin", onFocusIn, { passive: true });
    document.addEventListener("invalid", onInvalid, { capture: true, passive: true });
    document.addEventListener("submit", onSubmit, { passive: true });
  }

  function stop() {
    if (!started || typeof window === "undefined" || typeof document === "undefined") return;
    started = false;
    if (onVisibility) document.removeEventListener("visibilitychange", onVisibility);
    if (onFocus) window.removeEventListener("focus", onFocus);
    if (onBlur) window.removeEventListener("blur", onBlur);
    if (onActivity) {
      window.removeEventListener("scroll", onActivity);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("mousemove", onActivity);
    }
    if (onPageHide) window.removeEventListener("pagehide", onPageHide);
    if (onClick) document.removeEventListener("click", onClick);
    if (onFocusIn) document.removeEventListener("focusin", onFocusIn);
    if (onInvalid) document.removeEventListener("invalid", onInvalid, true);
    if (onSubmit) document.removeEventListener("submit", onSubmit);
    if (onScroll) window.removeEventListener("scroll", onScroll);
    if (onError) window.removeEventListener("error", onError);
    if (onRejection) window.removeEventListener("unhandledrejection", onRejection);
    if (idleCheckTimer !== null) {
      clearInterval(idleCheckTimer);
      idleCheckTimer = null;
    }
    formStates.clear();
    seenCtaImpressions.clear();
    seenMediaMilestones.clear();
    disconnectSectionObserver();
    stopVitalsObservers();
    if (clientApi && getActiveOcpClient() === clientApi) {
      setActiveOcpClient(null);
    }
    transport.dispose();
  }

  function getAttributionSnapshot(conversionPath?: string): OcpAttributionSnapshot | null {
    if (!enabled()) return null;
    const s = ensureSession(currentPath);
    const appVersion =
      config.siteVersion && config.siteVersion !== "local" ? config.siteVersion : undefined;
    return {
      ...(config.siteKey ? { websiteKey: config.siteKey } : {}),
      sessionId: s.sessionId,
      entryPath: s.entryPath,
      conversionPath: sanitizePath(conversionPath ?? currentPath),
      referrerHost: s.referrerHost,
      utm: s.utm,
      ...(config.experiments && Object.keys(config.experiments).length > 0
        ? { experiments: config.experiments }
        : {}),
      ...(appVersion ? { appVersion } : {}),
      ...(config.deploymentId ? { deploymentId: config.deploymentId } : {}),
      touchedContentSlugs: s.touchedContentSlugs,
    };
  }

  function revokeConsent() {
    writeStoredConsent(false);
    disconnectSectionObserver();
    stopVitalsObservers();
    transport.clear();
  }

  function grantConsent() {
    const wasEnabled = enabled();
    writeStoredConsent(true);
    if (!enabled()) return;
    if (!wasEnabled && started && !isAutomatedBrowser && typeof window !== "undefined") {
      if (collectHealth) startVitalsObservers();
      const winPath = sanitizePath(window.location.pathname);
      if (!pageviewTracked || lastTrackedPath !== winPath) {
        trackPageview(window.location.pathname);
        return;
      }
    }
    scheduleSectionScan();
  }

  clientApi = {
    start,
    stop,
    isTrackingEnabled: enabled,
    setConsent: (granted: boolean) => {
      if (!granted) {
        revokeConsent();
      } else {
        grantConsent();
      }
    },
    optOut: revokeConsent,
    optIn: grantConsent,
    flush: () => transport.flush(),
    trackPageview,
    trackIntent,
    trackEvent,
    trackMedia,
    trackCtaImpression,
    trackNavigationClick,
    trackFormStart,
    trackFormAttempt,
    trackFormValidationError,
    trackFormAbandon,
    trackSectionEngagement,
    trackClick,
    trackWebVital,
    trackError,
    getAttributionSnapshot,
  };
  return clientApi;
}

export { readStoredConsent };
