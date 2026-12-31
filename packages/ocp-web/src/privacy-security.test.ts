import { afterEach, describe, expect, it, vi } from "vitest";
import { createOcpClient, isExcludedPath, sanitizeErrorText, sanitizePath } from "./index.js";

import { resetInMemoryConsentForTests } from "./privacy.js";

describe("@hyperlynx/ocp-web privacy & opt-out security regression", () => {
  afterEach(() => {
    resetInMemoryConsentForTests();
    vi.unstubAllGlobals();
  });

  it("excludes private paths, strips query strings, and honours GPC when globalPrivacyControl is true", async () => {
    expect(isExcludedPath("/api/internal")).toBe(true);
    expect(isExcludedPath("/track/HUS-001001")).toBe(true);
    expect(isExcludedPath("/portal/billing")).toBe(true);
    expect(isExcludedPath("/admin/users")).toBe(true);
    expect(sanitizePath("/work/ps5-hdmi?email=alice@example.test#section")).toBe("/work/ps5-hdmi");

    vi.stubGlobal("navigator", { globalPrivacyControl: true, userAgent: "TestAgent" });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
    const client = createOcpClient({
      endpoint: "https://ocp.example.test/api/ocp/v1/events/ocp_pub_synthetic_0001",
      consentMode: "notice_opt_out",
      respectGpc: true,
      fetchImpl: fetchMock as typeof fetch,
    });

    client.trackPageview("/repair/phones");
    client.flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops sending and clears queued events on optOut when localStorage works", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      location: { search: "", pathname: "/repair/laptops", href: "https://example.test/repair/laptops" },
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
    const client = createOcpClient({
      endpoint: "https://ocp.example.test/api/ocp/v1/events/ocp_pub_synthetic_0001",
      consentMode: "notice_opt_out",
      maxBatchSize: 20,
      fetchImpl: fetchMock as typeof fetch,
    });

    client.trackPageview("/repair/laptops");
    client.optOut();
    client.trackPageview("/repair/consoles");
    client.flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("HLX-PRIV-002: optOut disables tracking even when localStorage throws", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("SecurityError: storage blocked");
        },
        setItem: () => {
          throw new Error("SecurityError: storage blocked");
        },
        removeItem: () => {
          throw new Error("SecurityError: storage blocked");
        },
      },
    });

    const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
    const client = createOcpClient({
      endpoint: "https://ocp.example.test/api/ocp/v1/events/ocp_pub_synthetic_0001",
      consentMode: "notice_opt_out",
      fetchImpl: fetchMock as typeof fetch,
    });

    client.optOut();
    expect(client.isTrackingEnabled()).toBe(false);
  });

  it("HLX-PRIV-006: sanitizeErrorText redacts tvl_conn_* connector secrets and Bearer tokens", () => {
    const out = sanitizeErrorText("Failed auth: Bearer tvl_conn_AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(out).not.toContain("tvl_conn_AbCdEfGhIjKlMnOpQrStUvWxYz");
  });
});
