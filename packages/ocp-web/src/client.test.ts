import { describe, expect, it, vi } from "vitest";
import {
  createOcpClient,
  getActiveOcpClient,
  isExcludedPath,
  parseWhitelistedUtm,
  sanitizeErrorText,
  sanitizePath,
  setActiveOcpClient,
} from "./index.js";
import { resetInMemoryConsentForTests } from "./privacy.js";

describe("@hyperlynx/ocp-web SDK (framework-agnostic)", () => {
  it("sanitizes paths, whitelists UTMs, excludes private paths, and redacts errors", () => {
    expect(sanitizePath("/repair/ipods/?secret=123#top")).toBe("/repair/ipods");
    expect(isExcludedPath("/track/HUS-123")).toBe(true);
    expect(isExcludedPath("/portal?account=1")).toBe(true);
    expect(isExcludedPath("/api/health")).toBe(true);
    expect(isExcludedPath("/work/ipod-classic")).toBe(false);

    expect(parseWhitelistedUtm("?utm_source=google&utm_medium=cpc&email=a@b.com")).toEqual({
      source: "google",
      medium: "cpc",
    });

    const redacted = sanitizeErrorText(
      "Failed fetching https://example.com/reset?token=abc for user@example.com or 0404406644 using ocp_pub_123456",
    );
    expect(redacted).not.toContain("token=abc");
    expect(redacted).not.toContain("user@example.com");
    expect(redacted).not.toContain("0404406644");
    expect(redacted).not.toContain("ocp_pub_123456");
  });

  it("batches events, supports a non-Husky site (cheapgeek-demo), and fails silently when offline", async () => {
    const sentBodies: unknown[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      throw new Error("network offline");
    });

    const client = createOcpClient({
      endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
      siteKey: "ocp_site_cheapgeek",
      siteVersion: "2026.12.22",
      environment: "development",
      maxBatchSize: 2,
      fetchImpl: fetchMock as typeof fetch,
    });

    client.trackPageview("/laptop-repairs", {
      referrer: "https://chatgpt.com/c/123",
      search: "?utm_source=chatgpt&utm_medium=ai",
    });
    client.trackIntent("booking_click", { label: "Book now", sectionId: "hero" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const batch = sentBodies[0] as {
      siteKey: string;
      events: Array<{ type: string; eventId: string }>;
    };
    expect(batch.siteKey).toBe("ocp_site_cheapgeek");
    expect(batch.events.map((e) => e.type)).toEqual(["pageview", "conversion_intent"]);
    expect(batch.events[0]!.eventId).not.toBe(batch.events[1]!.eventId);

    // Explicit opt-in blocks events before consent
    const gatedFetch = vi.fn(async () => new Response("{}", { status: 202 }));
    const optInClient = createOcpClient({
      endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
      consentMode: "explicit_opt_in",
      fetchImpl: gatedFetch as typeof fetch,
    });
    optInClient.trackPageview("/");
    optInClient.flush();
    expect(gatedFetch).not.toHaveBeenCalled();

    // Private routes are excluded
    const excludedFetch = vi.fn(async () => new Response("{}", { status: 202 }));
    const excludedClient = createOcpClient({
      endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
      fetchImpl: excludedFetch as typeof fetch,
    });
    excludedClient.trackPageview("/track/HUS-999");
    excludedClient.flush();
    expect(excludedFetch).not.toHaveBeenCalled();
  });

  it("captures touched content slugs in attribution snapshot", () => {
    const client = createOcpClient({
      endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
      siteKey: "ocp_site_demo",
      fetchImpl: vi.fn(async () => new Response("{}", { status: 202 })) as typeof fetch,
    });
    client.trackPageview("/work/ipod-classic-7th-gen");
    client.trackPageview("/knowledge/battery-health");
    const snap = client.getAttributionSnapshot("/book");
    expect(snap?.touchedContentSlugs).toEqual(["ipod-classic-7th-gen", "battery-health"]);
    expect(snap?.conversionPath).toBe("/book");
  });

  it("supports active client singleton, optOut/optIn toggling, and hidden-tab section pause/flush", () => {
    vi.useFakeTimers();
    const sentBodies: Array<{ events: Array<{ type: string; sectionId?: string; activeViewMs?: number; exitedAfter?: boolean }> }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    const storage = new Map<string, string>();
    const listeners = new Map<string, Array<() => void>>();
    const addListener = (map: Map<string, Array<() => void>>, ev: string, fn: () => void) => {
      map.set(ev, [...(map.get(ev) ?? []), fn]);
    };
    const removeListener = (map: Map<string, Array<() => void>>, ev: string, fn: () => void) => {
      map.set(ev, (map.get(ev) ?? []).filter((f) => f !== fn));
    };
    const winListeners = new Map<string, Array<() => void>>();
    const mockSection = { getAttribute: (name: string) => (name === "data-ocp-section" ? "hero" : null) };
    type MockIoEntry = { target: typeof mockSection; isIntersecting: boolean; intersectionRatio: number };
    let ioCallback: ((entries: MockIoEntry[]) => void) | null = null;

    class MockIntersectionObserver {
      constructor(cb: (entries: MockIoEntry[]) => void) {
        ioCallback = cb;
      }
      observe() {}
      disconnect() {}
    }

    const fakeDoc = {
      visibilityState: "visible",
      referrer: "",
      hasFocus: () => true,
      documentElement: { scrollWidth: 1200, scrollHeight: 2000 },
      querySelectorAll: (sel: string) => (sel === "[data-ocp-section]" ? [mockSection] : []),
      addEventListener: (ev: string, fn: () => void) => addListener(listeners, ev, fn),
      removeEventListener: (ev: string, fn: () => void) => removeListener(listeners, ev, fn),
    };
    const fakeWin = {
      innerWidth: 1200,
      innerHeight: 800,
      scrollY: 0,
      location: { pathname: "/", search: "" },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
      },
      sessionStorage: {
        getItem: (k: string) => storage.get(`s:${k}`) ?? null,
        setItem: (k: string, v: string) => void storage.set(`s:${k}`, v),
      },
      addEventListener: (ev: string, fn: () => void) => addListener(winListeners, ev, fn),
      removeEventListener: (ev: string, fn: () => void) => removeListener(winListeners, ev, fn),
    };

    const prevWin = (globalThis as Record<string, unknown>).window;
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const prevIO = (globalThis as Record<string, unknown>).IntersectionObserver;
    (globalThis as Record<string, unknown>).window = fakeWin;
    (globalThis as Record<string, unknown>).document = fakeDoc;
    (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;

    try {
      const client = createOcpClient({
        endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
        siteKey: "ocp_site_cheapgeek",
        maxBatchSize: 20,
        fetchImpl: fetchMock as typeof fetch,
      });
      client.start();
      expect(getActiveOcpClient()).toBe(client);

      vi.advanceTimersByTime(10);
      const emitIo = ioCallback as ((entries: MockIoEntry[]) => void) | null;
      emitIo?.([{ target: mockSection, isIntersecting: true, intersectionRatio: 0.6 }]);
      vi.advanceTimersByTime(1000);

      // Going hidden pauses the section timer and flushes with exitedAfter: true
      fakeDoc.visibilityState = "hidden";
      for (const fn of listeners.get("visibilitychange") ?? []) fn();

      const sectionEvents = sentBodies.flatMap((b) => b.events).filter((e) => e.type === "section_engagement");
      expect(sectionEvents.length).toBe(1);
      expect(sectionEvents[0]?.sectionId).toBe("hero");
      expect(sectionEvents[0]?.exitedAfter).toBe(true);
      expect((sectionEvents[0]?.activeViewMs ?? 0)).toBeGreaterThanOrEqual(900);

      // Opt-out blocks subsequent events; opt-in re-enables
      client.optOut();
      expect(client.isTrackingEnabled()).toBe(false);
      const callsBefore = fetchMock.mock.calls.length;
      client.trackPageview("/blocked");
      client.flush();
      expect(fetchMock.mock.calls.length).toBe(callsBefore);

      client.optIn();
      expect(client.isTrackingEnabled()).toBe(true);

      client.stop();
      expect(getActiveOcpClient()).toBeNull();
    } finally {
      setActiveOcpClient(null);
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).document = prevDoc;
      (globalThis as Record<string, unknown>).IntersectionObserver = prevIO;
      vi.useRealTimers();
    }
  });

  it("emits only ai_agent_hit for automated browsers (webdriver=true)", () => {
    const sentBodies: Array<{ events: Array<{ type: string }> }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    const storage = new Map<string, string>();
    const docListeners = new Map<string, Array<() => void>>();
    const winListeners = new Map<string, Array<() => void>>();
    const fakeDoc = {
      visibilityState: "visible",
      referrer: "",
      hasFocus: () => true,
      documentElement: { scrollWidth: 1200, scrollHeight: 2000 },
      querySelectorAll: () => [],
      addEventListener: (ev: string, fn: () => void) => {
        docListeners.set(ev, [...(docListeners.get(ev) ?? []), fn]);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        docListeners.set(ev, (docListeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };
    const fakeWin = {
      innerWidth: 1200,
      innerHeight: 800,
      scrollY: 0,
      location: { pathname: "/", search: "" },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
      },
      sessionStorage: {
        getItem: (k: string) => storage.get(`s:${k}`) ?? null,
        setItem: (k: string, v: string) => void storage.set(`s:${k}`, v),
      },
      addEventListener: (ev: string, fn: () => void) => {
        winListeners.set(ev, [...(winListeners.get(ev) ?? []), fn]);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        winListeners.set(ev, (winListeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };

    const prevWin = (globalThis as Record<string, unknown>).window;
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    (globalThis as Record<string, unknown>).window = fakeWin;
    (globalThis as Record<string, unknown>).document = fakeDoc;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        userAgent: "Mozilla/5.0 HeadlessChrome/131.0",
        webdriver: true,
      },
    });

    try {
      const client = createOcpClient({
        endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
        maxBatchSize: 10,
        fetchImpl: fetchMock as typeof fetch,
      });
      client.start();
      client.trackPageview("/");
      fakeDoc.visibilityState = "hidden";
      for (const fn of docListeners.get("visibilitychange") ?? []) fn();
      client.flush();

      expect(docListeners.get("visibilitychange") ?? []).toHaveLength(0);
      expect(docListeners.get("click") ?? []).toHaveLength(0);
      const types = sentBodies.flatMap((b) => b.events.map((e) => e.type));
      expect(types).toEqual(["ai_agent_hit"]);
      client.stop();
    } finally {
      setActiveOcpClient(null);
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).document = prevDoc;
      if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
    }
  });

  it("deduplicates label-to-control clicks and marks form controls interactive with null labels", () => {
    vi.useFakeTimers();
    const sentBodies: Array<{
      events: Array<{
        type: string;
        isInteractive?: boolean;
        frustration?: boolean;
        label?: string | null;
        semanticTarget?: string | null;
      }>;
    }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    class MockElement {
      tagName: string;
      textContent: string;
      constructor(tagName: string, textContent = "") {
        this.tagName = tagName;
        this.textContent = textContent;
      }
      closest(_sel: string): MockElement | null {
        return null;
      }
    }
    class MockHTMLElement extends MockElement {}
    class MockInputElement extends MockHTMLElement {}
    class MockTextAreaElement extends MockHTMLElement {}
    class MockSelectElement extends MockHTMLElement {}
    class MockAnchorElement extends MockHTMLElement {}
    class MockLabelElement extends MockHTMLElement {
      control: MockElement | null;
      constructor(textContent: string, control: MockElement | null) {
        super("LABEL", textContent);
        this.control = control;
      }
    }

    const radioInput = new MockInputElement("INPUT", "Phone secret");
    const labelSpan = new MockHTMLElement("SPAN", "Phone");
    const choiceLabel = new MockLabelElement("Phone", radioInput);
    const textarea = new MockTextAreaElement("TEXTAREA", "User fault description");

    labelSpan.closest = (sel: string) => {
      if (sel === "label") return choiceLabel;
      if (sel.includes("label")) return choiceLabel;
      return null;
    };
    radioInput.closest = (sel: string) => {
      if (sel === "label") return choiceLabel;
      if (sel.includes("input")) return radioInput;
      return null;
    };
    textarea.closest = (sel: string) => {
      if (sel.includes("textarea")) return textarea;
      return null;
    };

    const storage = new Map<string, string>();
    const docListeners = new Map<string, Array<(ev: unknown) => void>>();
    const fakeDoc = {
      visibilityState: "visible",
      referrer: "",
      hasFocus: () => true,
      documentElement: { scrollWidth: 1200, scrollHeight: 2000 },
      querySelectorAll: () => [],
      addEventListener: (ev: string, fn: (ev: unknown) => void) => {
        docListeners.set(ev, [...(docListeners.get(ev) ?? []), fn]);
      },
      removeEventListener: (ev: string, fn: (ev: unknown) => void) => {
        docListeners.set(ev, (docListeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };
    const fakeWin = {
      innerWidth: 1200,
      innerHeight: 800,
      scrollY: 0,
      location: { pathname: "/book", search: "" },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
      },
      sessionStorage: {
        getItem: (k: string) => storage.get(`s:${k}`) ?? null,
        setItem: (k: string, v: string) => void storage.set(`s:${k}`, v),
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const globals = globalThis as Record<string, unknown>;
    const prev = {
      window: globals.window,
      document: globals.document,
      Element: globals.Element,
      HTMLElement: globals.HTMLElement,
      HTMLAnchorElement: globals.HTMLAnchorElement,
      HTMLLabelElement: globals.HTMLLabelElement,
      HTMLInputElement: globals.HTMLInputElement,
      HTMLTextAreaElement: globals.HTMLTextAreaElement,
      HTMLSelectElement: globals.HTMLSelectElement,
    };
    globals.window = fakeWin;
    globals.document = fakeDoc;
    globals.Element = MockElement;
    globals.HTMLElement = MockHTMLElement;
    globals.HTMLAnchorElement = MockAnchorElement;
    globals.HTMLLabelElement = MockLabelElement;
    globals.HTMLInputElement = MockInputElement;
    globals.HTMLTextAreaElement = MockTextAreaElement;
    globals.HTMLSelectElement = MockSelectElement;

    try {
      const client = createOcpClient({
        endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
        maxBatchSize: 20,
        fetchImpl: fetchMock as typeof fetch,
      });
      client.start();
      const emitClick = (target: MockElement, x = 100, y = 200) => {
        for (const fn of docListeners.get("click") ?? []) {
          fn({ target, clientX: x, clientY: y, pageX: x, pageY: y });
        }
      };

      // Clicking label text fires label click then immediate synthetic input click.
      emitClick(labelSpan, 100, 200);
      vi.advanceTimersByTime(2);
      emitClick(radioInput, 100, 200);

      // Clicking input and textarea directly must be interactive with null labels.
      vi.advanceTimersByTime(100);
      emitClick(radioInput, 180, 260);
      vi.advanceTimersByTime(100);
      emitClick(textarea, 240, 380);

      client.flush();
      const clicks = sentBodies.flatMap((b) => b.events).filter((e) => e.type === "interaction_click");
      expect(clicks).toHaveLength(3);
      expect(clicks[0]).toMatchObject({
        semanticTarget: "label",
        label: "Phone",
        isInteractive: true,
        frustration: false,
      });
      expect(clicks[1]).toMatchObject({
        semanticTarget: "input",
        label: null,
        isInteractive: true,
        frustration: false,
      });
      expect(clicks[2]).toMatchObject({
        semanticTarget: "textarea",
        label: null,
        isInteractive: true,
        frustration: false,
      });
      client.stop();
    } finally {
      setActiveOcpClient(null);
      Object.assign(globals, prev);
      vi.useRealTimers();
    }
  });

  it("includes deploymentId in batches and supports explicit Phase 04 telemetry methods with safe identifier filtering", () => {
    const sentBodies: Array<{
      deploymentId?: string;
      events: Array<Record<string, unknown>>;
    }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    const client = createOcpClient({
      endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
      siteKey: "ocp_site_demo",
      siteVersion: "2026.12.31",
      deploymentId: "dpl_abc123",
      maxBatchSize: 20,
      fetchImpl: fetchMock as typeof fetch,
    });

    client.trackCtaImpression("hero-cta", {
      sectionId: "hero",
      label: "Book now",
      intent: "booking_click",
    });
    client.trackNavigationClick("/pricing?ref=nav", {
      targetId: "nav-pricing",
      label: "Pricing",
      navRegion: "header",
    });
    client.trackFormStart("contact-form", {
      sectionId: "contact",
      fieldCount: 4,
      lastFocusedField: "email",
    });
    client.trackFormValidationError("contact-form", ["phone", "user@secret.com", "has spaces"], {
      lastFocusedField: "super secret password!",
    });
    client.trackFormAttempt("contact-form", {
      fieldCount: 4,
      lastFocusedField: "company_name",
    });
    client.trackFormAbandon("contact-form", {
      lastFocusedField: "company_name",
    });
    client.flush();

    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0]?.deploymentId).toBe("dpl_abc123");
    const events = sentBodies[0]?.events ?? [];
    expect(events.map((e) => e.type)).toEqual([
      "cta_impression",
      "navigation_click",
      "form_interaction",
      "form_interaction",
      "form_interaction",
      "form_interaction",
    ]);
    expect(events[0]).toMatchObject({
      type: "cta_impression",
      targetId: "hero-cta",
      sectionId: "hero",
      intent: "booking_click",
    });
    expect(events[1]).toMatchObject({
      type: "navigation_click",
      destinationPath: "/pricing",
      navRegion: "header",
    });
    expect(events[3]).toMatchObject({
      type: "form_interaction",
      formId: "contact-form",
      action: "validation_error",
      lastFocusedField: null,
      errorFields: ["phone"],
      errorCount: 1,
    });
    const raw = JSON.stringify(events);
    expect(raw).not.toContain("user@secret.com");
    expect(raw).not.toContain("super secret password");
    expect(raw).not.toContain("has spaces");
  });

  it("auto-instruments CTA impressions, nav clicks, form friction (zero values/passwords), and media milestones", () => {
    vi.useFakeTimers();
    const sentBodies: Array<{ events: Array<Record<string, unknown>> }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    class MockElement {
      tagName: string;
      textContent: string;
      attrs: Record<string, string>;
      listeners = new Map<string, Array<(ev: unknown) => void>>();
      value = "SHOULD_NEVER_BE_READ_SECRET_VALUE";
      currentTime = 0;
      duration = 100;
      constructor(tagName: string, attrs: Record<string, string> = {}, textContent = "") {
        this.tagName = tagName;
        this.attrs = attrs;
        this.textContent = textContent;
      }
      getAttribute(name: string): string | null {
        return name in this.attrs ? this.attrs[name]! : null;
      }
      hasAttribute(name: string): boolean {
        return name in this.attrs;
      }
      closest(_sel: string): MockElement | null {
        return null;
      }
      querySelectorAll(_sel: string): MockElement[] {
        return [];
      }
      addEventListener(ev: string, fn: (ev: unknown) => void) {
        this.listeners.set(ev, [...(this.listeners.get(ev) ?? []), fn]);
      }
      removeEventListener(ev: string, fn: (ev: unknown) => void) {
        this.listeners.set(ev, (this.listeners.get(ev) ?? []).filter((f) => f !== fn));
      }
      dispatch(ev: string) {
        for (const fn of this.listeners.get(ev) ?? []) fn({ target: this });
      }
    }
    class MockHTMLElement extends MockElement {}
    class MockAnchorElement extends MockHTMLElement {}

    const headerEl = new MockHTMLElement("HEADER");
    const navLink = new MockAnchorElement("A", { href: "/services?utm=x", "data-ocp-nav": "header" }, "Services");
    navLink.closest = (sel: string) => {
      if (sel === "a[href]") return navLink;
      if (sel === "header") return headerEl;
      if (sel === "[data-ocp-nav]") return navLink;
      return null;
    };

    const ctaEl = new MockHTMLElement("BUTTON", { "data-ocp-cta": "hero-book", "data-ocp-intent": "booking_click" }, "Book");
    const videoEl = new MockHTMLElement("VIDEO", { "data-ocp-media": "demo-vid" });

    const emailInput = new MockHTMLElement("INPUT", { name: "email", type: "email" });
    const passwordInput = new MockHTMLElement("INPUT", { name: "password", type: "password" });
    const formEl = new MockHTMLElement("FORM", { "data-ocp-form": "lead-form" });
    formEl.querySelectorAll = () => [emailInput, passwordInput];
    formEl.closest = (sel: string) => (sel === "form" ? formEl : null);
    emailInput.closest = (sel: string) => (sel === "form" ? formEl : null);
    passwordInput.closest = (sel: string) => (sel === "form" ? formEl : null);

    let ctaIoCallback: ((entries: Array<{ target: MockElement; isIntersecting: boolean; intersectionRatio: number }>) => void) | null = null;
    class MockIO {
      constructor(cb: (entries: Array<{ target: MockElement; isIntersecting: boolean; intersectionRatio: number }>) => void) {
        ctaIoCallback = cb;
      }
      observe() {}
      disconnect() {}
    }

    const storage = new Map<string, string>();
    const docListeners = new Map<string, Array<(ev: unknown) => void>>();
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const fakeDoc = {
      visibilityState: "visible",
      referrer: "",
      hasFocus: () => true,
      documentElement: { scrollWidth: 1200, scrollHeight: 2000 },
      querySelectorAll: (sel: string) => {
        if (sel === "[data-ocp-cta], [data-ocp-intent]") return [ctaEl];
        if (sel === "video[data-ocp-media], audio[data-ocp-media]") return [videoEl];
        return [];
      },
      addEventListener: (ev: string, fn: (ev: unknown) => void) => {
        docListeners.set(ev, [...(docListeners.get(ev) ?? []), fn]);
      },
      removeEventListener: (ev: string, fn: (ev: unknown) => void) => {
        docListeners.set(ev, (docListeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };
    const fakeWin = {
      innerWidth: 1200,
      innerHeight: 800,
      scrollY: 0,
      location: { pathname: "/", search: "", hostname: "example.com" },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
      },
      sessionStorage: {
        getItem: (k: string) => storage.get(`s:${k}`) ?? null,
        setItem: (k: string, v: string) => void storage.set(`s:${k}`, v),
      },
      addEventListener: (ev: string, fn: (ev: unknown) => void) => {
        winListeners.set(ev, [...(winListeners.get(ev) ?? []), fn]);
      },
      removeEventListener: (ev: string, fn: (ev: unknown) => void) => {
        winListeners.set(ev, (winListeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };

    const globals = globalThis as Record<string, unknown>;
    const prev = {
      window: globals.window,
      document: globals.document,
      Element: globals.Element,
      HTMLElement: globals.HTMLElement,
      HTMLAnchorElement: globals.HTMLAnchorElement,
      IntersectionObserver: globals.IntersectionObserver,
    };
    globals.window = fakeWin;
    globals.document = fakeDoc;
    globals.Element = MockElement;
    globals.HTMLElement = MockHTMLElement;
    globals.HTMLAnchorElement = MockAnchorElement;
    globals.IntersectionObserver = MockIO;

    try {
      const client = createOcpClient({
        endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
        maxBatchSize: 50,
        fetchImpl: fetchMock as typeof fetch,
      });
      client.start();
      vi.advanceTimersByTime(10);

      // CTA impression fires once when >= 50% visible
      const emitCta = ctaIoCallback as ((entries: Array<{ target: MockElement; isIntersecting: boolean; intersectionRatio: number }>) => void) | null;
      emitCta?.([{ target: ctaEl, isIntersecting: true, intersectionRatio: 0.6 }]);
      emitCta?.([{ target: ctaEl, isIntersecting: true, intersectionRatio: 0.8 }]);

      // Navigation click
      for (const fn of docListeners.get("click") ?? []) {
        fn({ target: navLink, clientX: 10, clientY: 10, pageX: 10, pageY: 10 });
      }

      // Form friction: password focus ignored, email focus starts, invalid emits error, pagehide abandons
      for (const fn of docListeners.get("focusin") ?? []) fn({ target: passwordInput });
      for (const fn of docListeners.get("focusin") ?? []) fn({ target: emailInput });
      for (const fn of docListeners.get("invalid") ?? []) fn({ target: emailInput });
      for (const fn of docListeners.get("invalid") ?? []) fn({ target: passwordInput });

      // Media milestones
      videoEl.dispatch("play");
      videoEl.currentTime = 30;
      videoEl.dispatch("timeupdate");
      videoEl.currentTime = 60;
      videoEl.dispatch("timeupdate");
      videoEl.currentTime = 80;
      videoEl.dispatch("timeupdate");
      videoEl.currentTime = 100;
      videoEl.dispatch("timeupdate");
      videoEl.dispatch("play"); // duplicate ignored

      // Pagehide triggers abandon (since form not submitted)
      for (const fn of winListeners.get("pagehide") ?? []) fn({});
      client.flush();

      const allEvents = sentBodies.flatMap((b) => b.events);
      const ctas = allEvents.filter((e) => e.type === "cta_impression");
      expect(ctas).toHaveLength(1);
      expect(ctas[0]).toMatchObject({ targetId: "hero-book", intent: "booking_click" });

      const navs = allEvents.filter((e) => e.type === "navigation_click");
      expect(navs).toHaveLength(1);
      expect(navs[0]).toMatchObject({ destinationPath: "/services", navRegion: "header" });

      const forms = allEvents.filter((e) => e.type === "form_interaction");
      expect(forms.map((f) => f.action)).toEqual([
        "start",
        "validation_error",
        "validation_error",
        "abandon",
      ]);
      expect(forms[0]).toMatchObject({ formId: "lead-form", lastFocusedField: "email", fieldCount: 2 });
      expect(forms[1]).toMatchObject({ formId: "lead-form", errorFields: ["email"] });
      // Password field invalid never leaks "password" into errorFields
      expect(forms[2]?.errorFields).toBeUndefined();
      expect(forms[3]).toMatchObject({ formId: "lead-form", action: "abandon", lastFocusedField: "email" });

      const media = allEvents.filter((e) => e.type === "media_progress");
      expect(media.map((m) => m.milestone)).toEqual(["play", 25, 50, 75, 100]);

      // Zero field values ever emitted
      expect(JSON.stringify(allEvents)).not.toContain("SHOULD_NEVER_BE_READ_SECRET_VALUE");

      client.stop();
      expect(videoEl.listeners.get("play")).toHaveLength(0);
    } finally {
      setActiveOcpClient(null);
      Object.assign(globals, prev);
      vi.useRealTimers();
    }
  });

  it("emits deferred pageview, activates vitals observers, and preserves scroll tracking on optIn() under explicit_opt_in without duplicates", () => {
    vi.useFakeTimers();
    resetInMemoryConsentForTests();
    const sentBodies: Array<{ events: Array<Record<string, unknown>> }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    const observedTypes: string[] = [];
    let observerDisconnectCount = 0;
    const observerInstances: MockPerformanceObserver[] = [];

    class MockPerformanceObserver {
      static supportedEntryTypes = ["largest-contentful-paint", "layout-shift", "event"];
      cb: (list: { getEntries: () => Array<Record<string, unknown>> }) => void;
      constructor(cb: (list: { getEntries: () => Array<Record<string, unknown>> }) => void) {
        this.cb = cb;
        observerInstances.push(this);
      }
      observe(opts: { type: string }) {
        observedTypes.push(opts.type);
      }
      disconnect() {
        observerDisconnectCount += 1;
      }
    }

    const storage = new Map<string, string>();
    const docListeners = new Map<string, Array<() => void>>();
    const winListeners = new Map<string, Array<() => void>>();
    const sectionNodes = [{ getAttribute: (name: string) => (name === "data-ocp-section" ? "hero" : null) }];
    let ioInstances = 0;
    class MockIO {
      constructor() {
        ioInstances += 1;
      }
      observe() {}
      disconnect() {}
    }

    const fakeDoc = {
      visibilityState: "visible",
      referrer: "https://google.com/search?q=test",
      hasFocus: () => true,
      documentElement: { scrollWidth: 1200, scrollHeight: 2000 },
      querySelectorAll: (sel: string) => (sel === "[data-ocp-section]" ? sectionNodes : []),
      addEventListener: (ev: string, fn: () => void) => {
        docListeners.set(ev, [...(docListeners.get(ev) ?? []), fn]);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        docListeners.set(ev, (docListeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };
    const fakeWin = {
      innerWidth: 1200,
      innerHeight: 800,
      scrollY: 0,
      location: { pathname: "/services", search: "?utm_source=search" },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
      },
      sessionStorage: {
        getItem: (k: string) => storage.get(`s:${k}`) ?? null,
        setItem: (k: string, v: string) => void storage.set(`s:${k}`, v),
      },
      addEventListener: (ev: string, fn: () => void) => {
        winListeners.set(ev, [...(winListeners.get(ev) ?? []), fn]);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        winListeners.set(ev, (winListeners.get(ev) ?? []).filter((f) => f !== fn));
      },
    };

    const globals = globalThis as Record<string, unknown>;
    const prev = {
      window: globals.window,
      document: globals.document,
      IntersectionObserver: globals.IntersectionObserver,
      PerformanceObserver: globals.PerformanceObserver,
    };
    globals.window = fakeWin;
    globals.document = fakeDoc;
    globals.IntersectionObserver = MockIO;
    globals.PerformanceObserver = MockPerformanceObserver;

    try {
      const client = createOcpClient({
        endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
        consentMode: "explicit_opt_in",
        collectEngagement: true,
        collectHealth: true,
        maxBatchSize: 20,
        fetchImpl: fetchMock as typeof fetch,
      });

      client.start();
      // Initial mount under explicit_opt_in is blocked
      client.trackPageview("/services");
      vi.advanceTimersByTime(10);
      client.flush();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(observerInstances).toHaveLength(0);
      expect(ioInstances).toBe(0);

      // Scroll while disabled does nothing
      fakeWin.scrollY = 400;
      for (const fn of winListeners.get("scroll") ?? []) fn();
      client.flush();
      expect(fetchMock).not.toHaveBeenCalled();

      // Transition disabled -> enabled via optIn()
      client.optIn();
      vi.advanceTimersByTime(10);
      expect(observerInstances).toHaveLength(3);
      expect(observedTypes).toEqual(["largest-contentful-paint", "layout-shift", "event"]);
      expect(ioInstances).toBe(1);

      // Repeated optIn() / setConsent(true) does not duplicate observers or pageviews
      client.optIn();
      client.setConsent(true);
      expect(observerInstances).toHaveLength(3);

      // Deliver a buffered LCP entry, trigger scroll milestone, and end session
      observerInstances[0]?.cb({ getEntries: () => [{ startTime: 1234 }] });
      fakeWin.scrollY = 600; // 600 / (2000 - 800) = 50%
      for (const fn of winListeners.get("scroll") ?? []) fn();
      fakeDoc.visibilityState = "hidden";
      for (const fn of docListeners.get("visibilitychange") ?? []) fn();
      client.flush();

      const allEvents = sentBodies.flatMap((b) => b.events);
      const pageviews = allEvents.filter((e) => e.type === "pageview");
      expect(pageviews).toHaveLength(1);
      expect(pageviews[0]).toMatchObject({
        type: "pageview",
        path: "/services",
        referrer: "https://google.com",
        utm: { source: "search" },
      });
      const vitals = allEvents.filter((e) => e.type === "web_vital");
      expect(vitals.some((v) => v.metric === "LCP" && v.value === 1234)).toBe(true);
      const scrolls = allEvents.filter((e) => e.type === "scroll_milestone");
      expect(scrolls.map((s) => s.depthPct)).toEqual([25, 50]);

      // Toggling off stops vitals; toggling back on on the same path restarts vitals without re-emitting pageview
      client.setConsent(false);
      expect(observerDisconnectCount).toBe(3);
      sentBodies.length = 0;
      client.setConsent(true);
      vi.advanceTimersByTime(10);
      expect(observerInstances).toHaveLength(6);
      client.flush();
      expect(sentBodies.flatMap((b) => b.events).filter((e) => e.type === "pageview")).toHaveLength(0);

      client.stop();
    } finally {
      resetInMemoryConsentForTests();
      setActiveOcpClient(null);
      Object.assign(globals, prev);
      vi.useRealTimers();
    }
  });
});
