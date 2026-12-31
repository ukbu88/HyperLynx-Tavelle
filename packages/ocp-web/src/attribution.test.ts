import { describe, expect, it, vi } from "vitest";
import { sanitizeOcpAttribution, sanitizeOcpReferrer } from "./attribution.js";
import { createOcpClient } from "./client.js";

describe("OCP attribution sanitiser & v0.2 structured events", () => {
  it("sanitises valid attribution with experiments and drops invalid fields", () => {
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
      touchedContentSlugs: ["/products/nexrail"],
    });
  });

  it("emits scrubbed custom_event, media_progress, and experiments on batches", () => {
    const sent: Array<{ experiments?: Record<string, string>; events: Array<Record<string, unknown>> }> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 202 });
    });

    const client = createOcpClient({
      endpoint: "https://ocp.example.com/api/ocp/v1/events/ocp_pub_demo",
      experiments: { headline: "workflow" },
      maxBatchSize: 10,
      fetchImpl: fetchMock as typeof fetch,
    });
    client.trackEvent(
      "Enquiry Submitted!",
      { topic: "tap", email: "alice@example.com", count: 1 },
      { category: "conversion", value: 1 },
    );
    client.trackMedia("nexrail-story", 50, { sectionId: "direction" });
    client.flush();

    expect(sent).toHaveLength(1);
    expect(sent[0]?.experiments).toEqual({ headline: "workflow" });
    expect(sent[0]?.events[0]).toMatchObject({
      type: "custom_event",
      name: "enquiry_submitted",
      category: "conversion",
      value: 1,
      props: { topic: "tap", email: "[redacted-email]", count: 1 },
    });
    expect(sent[0]?.events[1]).toMatchObject({
      type: "media_progress",
      mediaId: "nexrail-story",
      milestone: 50,
      sectionId: "direction",
    });
  });
});
