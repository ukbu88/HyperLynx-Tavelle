import { describe, expect, it, vi } from "vitest";
import { sanitizeOcpAttribution, sanitizeOcpReferrer } from "./attribution.js";
import { createOcpClient } from "./client.js";
import { sendOcpHandshake, sendOcpHandshakeFromManifest } from "./handshake.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("OCP attribution sanitiser & v0.3 structured events", () => {
  it("sanitises valid attribution with experiments and release metadata and drops invalid fields", () => {
    expect(sanitizeOcpReferrer("https://example.org/ref\nline")).toBe("https://example.org/refline");
    expect(sanitizeOcpReferrer("   ")).toBeUndefined();
    expect(sanitizeOcpAttribution({ sessionId: "x" })).toBeUndefined();
    expect(
      sanitizeOcpAttribution({
        websiteKey: "ocp_site_123",
        sessionId: "sess_abcdef",
        entryPath: "/",
        conversionPath: "/contact",
        referrerHost: "linkedin.com",
        utm: { source: "linkedin", medium: "post", injected: "nope" },
        experiments: { hero_copy: "v2", bad: "  " },
        appVersion: "2.4.0",
        deploymentId: "dep_abc123",
        touchedContentSlugs: ["/products/nexrail", ""],
      }),
    ).toEqual({
      websiteKey: "ocp_site_123",
      sessionId: "sess_abcdef",
      entryPath: "/",
      conversionPath: "/contact",
      referrerHost: "linkedin.com",
      utm: { source: "linkedin", medium: "post" },
      experiments: { hero_copy: "v2" },
      appVersion: "2.4.0",
      deploymentId: "dep_abc123",
      touchedContentSlugs: ["/products/nexrail"],
    });
  });

  it("emits scrubbed custom_event, custom intents, media_progress, and blocks reserved conversion names", () => {
    const sent: Array<{
      experiments?: Record<string, string>;
      events: Array<Record<string, unknown>>;
    }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    const client = createOcpClient({
      endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
      siteVersion: "2.4.0",
      experiments: { headline: "workflow" },
      maxBatchSize: 10,
      fetchImpl: fetchMock as typeof fetch,
    });
    // Reserved conversion event names must be dropped client-side (HLX-SEC-010).
    client.trackEvent("Enquiry Submitted!", { topic: "tap" });
    client.trackIntent("booking_confirmed");

    client.trackEvent(
      "Topic Selected!",
      { topic: "tap", email: "alice@example.com", count: 1 },
      { category: "engagement", value: 1 },
    );
    client.trackIntent("pricing_estimator_open", {
      intentCategory: "product_interest",
      sectionId: "pricing",
      label: "Estimate ROI",
    });
    client.trackMedia("nexrail-story", 50, { sectionId: "direction" });
    client.flush();

    expect(sent).toHaveLength(1);
    expect(sent[0]?.experiments).toEqual({ headline: "workflow" });
    expect(sent[0]?.events).toHaveLength(3);
    expect(sent[0]?.events[0]).toMatchObject({
      type: "custom_event",
      name: "topic_selected",
      category: "engagement",
      value: 1,
      props: { topic: "tap", email: "[redacted-email]", count: 1 },
    });
    expect(sent[0]?.events[1]).toMatchObject({
      type: "conversion_intent",
      intent: "pricing_estimator_open",
      intentCategory: "product_interest",
      sectionId: "pricing",
    });
    expect(sent[0]?.events[2]).toMatchObject({
      type: "media_progress",
      mediaId: "nexrail-story",
      milestone: 50,
      sectionId: "direction",
    });

    const snap = client.getAttributionSnapshot("/contact");
    expect(snap?.appVersion).toBe("2.4.0");
    expect(snap?.experiments).toEqual({ headline: "workflow" });
  });

  it("includes cryptographic nonce in handshake and requires explicit origin for manifest handshake", async () => {
    let capturedHeaders: Headers | undefined;
    let capturedBody: Record<string, unknown> | undefined;
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedHeaders = new Headers(init?.headers);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          ok: true,
          environmentId: "env_1",
          siteKey: "ocp_site_1",
          ingestEnabled: true,
          deploymentId: "dep_1",
          deploymentRecorded: true,
        }),
        { status: 200 },
      );
    });

    const res = await sendOcpHandshake({
      handshakeUrl: "https://host.example.test/api/ocp/v1/handshake",
      connectorSecret: "ocp_hs_test_secret_1234567890",
      payload: {
        appId: "synthetic-b2b",
        name: "Synthetic B2B",
        environment: "production",
        origin: "https://b2b.example.test",
        appVersion: "1.0.0",
        capabilities: ["observability.traffic"],
      },
      fetchImpl: fetchMock as typeof fetch,
    });
    expect(res.ok).toBe(true);
    const headerNonce = capturedHeaders?.get("x-tavelle-nonce");
    expect(headerNonce).toMatch(/^[a-f0-9]{32}$/);
    expect(capturedBody?.nonce).toBe(headerNonce);
    expect(capturedBody?.sdkVersion).toBe("0.3.0");

    const dir = await mkdtemp(join(tmpdir(), "ocp-manifest-test-"));
    try {
      const manifestPath = join(dir, "hyperlynx.manifest.json");
      await writeFile(
        manifestPath,
        JSON.stringify({
          manifestVersion: "1",
          appId: "no-origin-site",
          name: "No Origin Site",
          appVersion: "1.0.0",
          capabilities: ["observability.traffic"],
        }),
      );
      const missingOrigin = await sendOcpHandshakeFromManifest({
        manifestPath,
        handshakeUrl: "https://host.example.test/api/ocp/v1/handshake",
        connectorSecret: "ocp_hs_test_secret_1234567890",
        fetchImpl: fetchMock as typeof fetch,
      });
      expect(missingOrigin.ok).toBe(false);
      if (!missingOrigin.ok) {
        expect(missingOrigin.error).toContain("origin");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
