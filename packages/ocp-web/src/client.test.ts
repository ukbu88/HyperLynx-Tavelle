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
});
