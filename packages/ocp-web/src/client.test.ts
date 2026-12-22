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
});
