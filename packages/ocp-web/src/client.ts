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
} from "./types.js";

function classifyIntentHref(
  href: string | null | undefined,
): "call_click" | "whatsapp_click" | "booking_click" | null {
  if (!href) return null;
  const trimmed = href.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.startsWith("tel:")) return "call_click";
  if (trimmed.includes("wa.me/") || trimmed.includes("api.whatsapp.com/")) {
    return "whatsapp_click";
  }
  if (trimmed === "/book" || trimmed.startsWith("/book?") || trimmed.startsWith("/book#")) {
    return "booking_click";
  }
  try {
    const u = new URL(href.trim(), "https://ocp.invalid");
    if (u.pathname === "/book") return "booking_click";
  } catch {
    return null;
  }
  return null;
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
  let currentPath = "/";
  let maxScrollPct = 0;
  let lastSectionId: string | null = null;
  const seenMilestones = new Set<number>();

  // Active-time section engagement state
  type SectionTimer = { visible: boolean; activeSince: number | null; accumulatedMs: number };
  const sectionTimers = new Map<string, SectionTimer>();
  let sectionObserver: IntersectionObserver | null = null;
  let rescanTimer: ReturnType<typeof setTimeout> | null = null;
  let lastInteractionAt = Date.now();
  let lastInteractionMarkAt = 0;
  let idleCheckTimer: ReturnType<typeof setInterval> | null = null;
  let windowFocused = true;

  // Core Web Vitals state (flushed once per pageview)
  let lcpValue: number | null = null;
  let clsValue = 0;
  let clsSeen = false;
  let inpValue: number | null = null;
  let ttfbSent = false;
  const vitalsObservers: PerformanceObserver[] = [];

  let onVisibility: (() => void) | null = null;
  let onFocus: (() => void) | null = null;
  let onBlur: (() => void) | null = null;
  let onActivity: (() => void) | null = null;
  let onPageHide: (() => void) | null = null;
  let onClick: ((ev: MouseEvent) => void) | null = null;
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
        ...(config.environment ? { environment: config.environment } : {}),
        sessionId: s.sessionId,
        deviceCategory,
        browserFamily,
        viewportBucket,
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
    }, 0);
  }

  function flushVitals(path: string) {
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
    if (!collectHealth || typeof PerformanceObserver === "undefined") return;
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
        flushAllSections({ path: currentPath });
        flushVitals(currentPath);
        disconnectSectionObserver();
      }
      currentPath = cleanPath;
      return;
    }

    if (started && currentPath !== cleanPath) {
      flushAllSections({ path: currentPath });
      flushVitals(currentPath);
    }

    currentPath = cleanPath;
    maxScrollPct = 0;
    lastSectionId = null;
    seenMilestones.clear();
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
    intent: "call_click" | "whatsapp_click" | "booking_click" | "contact_visit" | "form_start",
    opts?: { path?: string; label?: string | null; sectionId?: string | null },
  ) {
    const cleanPath = sanitizePath(opts?.path ?? currentPath);
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "conversion_intent",
      path: cleanPath,
      pageVersion: config.siteVersion,
      intent,
      label: opts?.label?.slice(0, 120) ?? null,
      sectionId: opts?.sectionId?.slice(0, 80) ?? null,
    });
  }

  function trackSectionEngagement(
    sectionId: string,
    activeViewMs: number,
    opts?: { path?: string; exitedAfter?: boolean },
  ) {
    const clean = sectionId.trim().slice(0, 80);
    if (!clean) return;
    lastSectionId = clean;
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "section_engagement",
      path: sanitizePath(opts?.path ?? currentPath),
      pageVersion: config.siteVersion,
      sectionId: clean,
      activeViewMs: Math.max(0, Math.min(3_600_000, Math.round(activeViewMs))),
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
    if (!enabled() || isExcludedPath(currentPath, excludePaths)) return;
    flushAllSections({ path: currentPath, markLastExit: true });
    flushVitals(currentPath);
    emit({
      eventId: makeId("evt"),
      occurredAt: new Date().toISOString(),
      type: "session_end",
      path: currentPath,
      pageVersion: config.siteVersion,
      maxScrollPct,
      lastSectionId,
    });
    transport.flush();
  }

  function start() {
    if (started || typeof window === "undefined" || typeof document === "undefined") return;
    started = true;
    windowFocused = typeof document.hasFocus !== "function" || document.hasFocus();
    lastInteractionAt = Date.now();
    if (clientApi) setActiveOcpClient(clientApi);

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

      const sectionEl = target.closest("[data-ocp-section]");
      const sectionId = sectionEl?.getAttribute("data-ocp-section") ?? null;
      const anchor = target.closest("a[href]");
      const intentTarget = target.closest("[data-ocp-intent]");
      const interactiveEl = target.closest("a, button, [role='button'], summary, [data-ocp-track]");

      if (anchor instanceof HTMLAnchorElement) {
        const intent = classifyIntentHref(anchor.getAttribute("href"));
        if (intent) {
          trackIntent(intent, {
            path: window.location.pathname,
            label: (anchor.textContent || "").trim().slice(0, 80) || null,
            sectionId,
          });
        }
      } else if (intentTarget) {
        const rawIntent = intentTarget.getAttribute("data-ocp-intent");
        if (
          rawIntent === "call_click" ||
          rawIntent === "whatsapp_click" ||
          rawIntent === "booking_click" ||
          rawIntent === "contact_visit" ||
          rawIntent === "form_start"
        ) {
          trackIntent(rawIntent, { sectionId });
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
        trackClick({
          path: window.location.pathname,
          sectionId,
          semanticTarget,
          label:
            interactiveEl && !(interactiveEl instanceof HTMLInputElement)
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
      startVitalsObservers();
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
    if (onScroll) window.removeEventListener("scroll", onScroll);
    if (onError) window.removeEventListener("error", onError);
    if (onRejection) window.removeEventListener("unhandledrejection", onRejection);
    if (idleCheckTimer !== null) {
      clearInterval(idleCheckTimer);
      idleCheckTimer = null;
    }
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
    return {
      ...(config.siteKey ? { websiteKey: config.siteKey } : {}),
      sessionId: s.sessionId,
      entryPath: s.entryPath,
      conversionPath: sanitizePath(conversionPath ?? currentPath),
      referrerHost: s.referrerHost,
      utm: s.utm,
      touchedContentSlugs: s.touchedContentSlugs,
    };
  }

  clientApi = {
    start,
    stop,
    isTrackingEnabled: enabled,
    setConsent: (granted: boolean) => {
      writeStoredConsent(granted);
      if (!granted) {
        disconnectSectionObserver();
        transport.clear();
      } else {
        scheduleSectionScan();
      }
    },
    optOut: () => {
      writeStoredConsent(false);
      disconnectSectionObserver();
      transport.clear();
    },
    optIn: () => {
      writeStoredConsent(true);
      scheduleSectionScan();
    },
    flush: () => transport.flush(),
    trackPageview,
    trackIntent,
    trackSectionEngagement,
    trackClick,
    trackWebVital,
    trackError,
    getAttributionSnapshot,
  };
  return clientApi;
}

export { readStoredConsent };
