import { describe, expect, it, vi } from "vitest";
import { sendOcpLead } from "./leads.js";

describe("@hyperlynx/ocp-web/leads", () => {
  it("sanitises attribution and retries transient 503/network errors cleanly", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response("temporarily unavailable", { status: 503 });
      })
      .mockImplementationOnce(async (_url: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({
            ok: true,
            customerId: "cust_1",
            opportunityId: "opp_1",
            duplicate: true,
            attributionRecorded: true,
          }),
          { status: 200 },
        );
      });

    const res = await sendOcpLead({
      webhookUrl: "https://host.example.test/api/inbound/leads/token_123",
      retryDelayMs: 0,
      maxAttempts: 2,
      payload: {
        name: "Acme Corp",
        email: "ops@acme.test",
        externalId: "HLX-123",
        referrer: "https://example.org/ref\nline",
        ocpAttribution: {
          sessionId: "sess_abc123",
          entryPath: "/",
          experiments: { cta: "b" },
          appVersion: "2.0.0",
          touchedContentSlugs: ["case-1", ""],
        },
      },
      fetchImpl: fetchMock as typeof fetch,
    });

    expect(res).toEqual({
      ok: true,
      customerId: "cust_1",
      opportunityId: "opp_1",
      duplicate: true,
      attributionRecorded: true,
      attempts: 2,
    });
    expect(bodies[0]?.referrer).toBe("https://example.org/refline");
    expect(bodies[0]?.ocpAttribution).toEqual({
      sessionId: "sess_abc123",
      entryPath: "/",
      experiments: { cta: "b" },
      appVersion: "2.0.0",
      touchedContentSlugs: ["case-1"],
    });
  });

  it("does not retry non-transient 400 errors", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, message: "Invalid email" }), { status: 400 }),
    );
    const res = await sendOcpLead({
      webhookUrl: "https://host.example.test/api/inbound/leads/token_123",
      maxAttempts: 3,
      retryDelayMs: 0,
      payload: { name: "Bad", email: "nope" },
      fetchImpl: fetchMock as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(res.attempts).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
