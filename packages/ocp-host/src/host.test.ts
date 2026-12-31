import { describe, expect, it, vi } from "vitest";
import { createInMemoryOutcomesAdapter, createMemoryOcpHost } from "./memory-storage.js";
import { signOcpPayload } from "./crypto.js";

describe("@hyperlynx/ocp-host (storage- & framework-independent)", () => {
  it("runs full handshake, replay defense, ingestion, authority, attribution, retry healing, outcomes, and pruning", async () => {
    const outcomes = createInMemoryOutcomesAdapter();
    const { host, storage } = createMemoryOcpHost({ outcomes });
    storage.addBusinessLabel("biz_a", "Biz Alpha");
    storage.addBusinessLabel("biz_b", "Biz Beta");

    const scopeA = { orgId: "org_1", businessId: "biz_a" };
    const scopeB = { orgId: "org_1", businessId: "biz_b" };

    const createdA = await host.environments.create(scopeA, {
      appId: "alpha-site",
      name: "Alpha Site",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://alpha.example.test",
      appVersion: "1.0.0",
      sdkVersion: "0.3.0",
      capabilities: ["observability.traffic", "observability.events"],
    });
    await host.environments.create(scopeB, {
      appId: "beta-site",
      name: "Beta Site",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://beta.example.test",
      appVersion: "1.0.0",
      sdkVersion: "0.3.0",
      capabilities: ["observability.traffic"],
    });

    const hsSecret = (await host.environments.rotateHandshakeSecret(scopeA, createdA.environment.id))!
      .handshakeSecret;

    const payload = {
      protocolVersion: "2026-03",
      appId: "alpha-site",
      name: "Alpha Site",
      kind: "website" as const,
      platform: "ocp" as const,
      environment: "production" as const,
      origin: "https://alpha.example.test",
      appVersion: "2.0.0",
      sdkVersion: "0.3.0",
      nonce: "nonce_host_test_1",
      capabilities: ["observability.traffic" as const, "observability.events" as const],
      intents: [{ id: "request_pilot", category: "demo_interest" as const }],
    };
    const body = JSON.stringify(payload);
    const ts = new Date().toISOString();
    const sig = await signOcpPayload(ts, body, hsSecret);
    const headers = new Headers({
      authorization: `Bearer ${hsSecret}`,
      "x-tavelle-timestamp": ts,
      "x-tavelle-signature": sig,
      "x-tavelle-protocol-version": "2026-03",
      "x-tavelle-nonce": payload.nonce,
    });

    const hs1 = await host.handshake(headers, body, payload);
    expect(hs1.ok).toBe(true);
    if (!hs1.ok) return;
    expect(hs1.response.deploymentRecorded).toBe(true);

    // Exact replay -> 409
    const hsReplay = await host.handshake(headers, body, payload);
    expect(hsReplay.ok).toBe(false);
    if (!hsReplay.ok) expect(hsReplay.status).toBe(409);

    // Registry respects allowedBusinessIds RBAC
    const restricted = await host.registry.snapshot({
      scope: "org",
      orgId: "org_1",
      allowedBusinessIds: ["biz_a"],
    });
    expect(restricted.environments.map((e) => e.businessId)).toEqual(["biz_a"]);

    // Public validation blocks conversion_confirmed (HLX-SEC-010)
    const bad = host.validatePublicEventBatch({
      schemaVersion: "2026-03",
      sessionId: "sess_forger_1",
      events: [{ eventId: "evt_forged_1", type: "conversion_confirmed", path: "/", kind: "lead_created" }],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.body.error).toBe("unauthorised_event_type");

    // Ingest valid telemetry with experiments and declared intent
    const envRow = (await storage.getEnvironmentById(scopeA, createdA.environment.id))!;
    const goodBatch = host.validatePublicEventBatch({
      schemaVersion: "2026-03",
      siteKey: envRow.siteKey,
      siteVersion: "2.0.0",
      environment: "production",
      sessionId: "sess_alpha_001",
      deviceCategory: "desktop",
      viewportBucket: "lg",
      experiments: { pricing: "annual" },
      events: [
        { eventId: "evt_a_pv_1", type: "pageview", path: "/solutions/ops" },
        { eventId: "evt_a_ci_1", type: "conversion_intent", path: "/solutions/ops", intent: "request_pilot" },
      ],
    });
    expect(goodBatch.ok).toBe(true);
    if (!goodBatch.ok) return;
    const ing = await host.ingestEvents(envRow, goodBatch.data, "alpha.example.test", {
      authority: "browser_observed",
    });
    expect(ing.accepted).toBe(2);

    // Attribution + retry idempotency
    const attr1 = await host.recordAttribution({
      orgId: "org_1",
      businessId: "biz_a",
      clientId: "cust_1",
      opportunityId: "opp_1",
      externalReference: "REF-100",
      conversionKind: "lead_created",
      ocpAttribution: {
        websiteKey: envRow.siteKey,
        sessionId: "sess_alpha_001",
        entryPath: "/solutions/ops",
        experiments: { pricing: "annual" },
        touchedContentSlugs: ["ops-guide"],
      },
    });
    expect(attr1.recorded).toBe(true);
    const attrRetry = await host.recordAttribution({
      orgId: "org_1",
      businessId: "biz_a",
      clientId: "cust_1",
      opportunityId: "opp_1",
      externalReference: "REF-100",
    });
    expect(attrRetry.recorded).toBe(false);
    expect(attrRetry.id).toBe(attr1.id);

    // Attach commercial outcome via adapter
    outcomes.setOutcomeByOpportunity("opp_1", {
      status: "won",
      valueCents: 250_000,
      responseMinutes: 14,
    });
    const summary = await host.analytics.attribution(
      scopeA,
      { days: 30 },
      { canReadFinance: true },
    );
    expect(summary.totals.wonDeals).toBe(1);
    expect(summary.totals.attributedRevenueCents).toBe(250_000);
    expect(summary.byExperiment).toEqual([
      { experiment: "pricing", variant: "annual", leads: 1, wonDeals: 1, attributedRevenueCents: 250_000 },
    ]);
    expect(summary.recentAttributions[0]?.conversionPath).toBeNull();

    // Generic intent aggregation
    const overview = await host.analytics.overview(scopeA, { days: 30 });
    expect(overview.intentsByCategory.some((c) => c.category === "demo_interest" && c.count === 1)).toBe(true);

    // Publishing dispatch retries 503 then succeeds
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, status: "published", externalId: "ext_1" }), { status: 200 }),
      );
    const pub = await host.publishing.dispatch({
      endpointUrl: "https://alpha.example.test/api/ocp/publish",
      secret: "secret_1234",
      idempotencyKey: "idem_1",
      rawBody: "{}",
      retryDelayMs: 0,
      fetchImpl: fetchMock as typeof fetch,
    });
    expect(pub.ok).toBe(true);
    expect(pub.attempts).toBe(2);

    // Replay pruning
    const futurePruned = await host.maintenance.pruneExpiredHandshakeReplays(
      new Date(Date.now() + 60 * 60 * 1000),
    );
    expect(futurePruned).toBeGreaterThanOrEqual(2);
  });
});
