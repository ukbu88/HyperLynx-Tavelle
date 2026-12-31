import { describe, expect, it, vi } from "vitest";
import { computeBlueprintCanonicalHash, diffBlueprints } from "./blueprints.js";
import { createInMemoryOutcomesAdapter, createMemoryOcpHost } from "./memory-storage.js";
import { signOcpPayload } from "./crypto.js";
import type { OcpSiteBlueprint } from "@hyperlynx/ocp-contracts";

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

  it("supports hash-first Blueprint negotiation, diffing, invalid hash rejection, Phase 04 rollups, isLate tracking, and business context", async () => {
    const { host, storage } = createMemoryOcpHost();
    const scope = { orgId: "org_p3", businessId: "biz_p3" };

    const created = await host.environments.create(scope, {
      appId: "bp-site",
      name: "Blueprint Site",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://bp.example.test",
      appVersion: "1.0.0",
      sdkVersion: "0.4.0",
      capabilities: [
        "observability.traffic",
        "observability.engagement",
        "observability.events",
        "context.blueprint",
      ],
    });
    const hsSecret = (await host.environments.rotateHandshakeSecret(scope, created.environment.id))!
      .handshakeSecret;

    const signHs = async (payload: Record<string, unknown>) => {
      const body = JSON.stringify(payload);
      const ts = new Date().toISOString();
      const sig = await signOcpPayload(ts, body, hsSecret);
      const headers = new Headers({
        authorization: `Bearer ${hsSecret}`,
        "x-tavelle-timestamp": ts,
        "x-tavelle-signature": sig,
        "x-tavelle-protocol-version": "2026-03",
        ...(typeof payload.nonce === "string" ? { "x-tavelle-nonce": payload.nonce } : {}),
      });
      return { body, headers };
    };

    const bpBaseV1: Omit<OcpSiteBlueprint, "contentHash"> = {
      schemaVersion: "1.0",
      appId: "bp-site",
      appVersion: "1.1.0",
      environment: "production",
      gitSha: "abc1234",
      generator: {
        name: "test-extractor",
        version: "0.4.0",
        framework: "nextjs",
        extractedAt: "2026-12-31T08:00:00.000Z",
        mode: "build_extract",
      },
      technical: { framework: "nextjs", router: "app" },
      pages: [
        {
          id: "home",
          path: "/",
          title: "Home",
          kind: "landing",
          headings: ["Welcome"],
          wordCount: 120,
          contentHash: "1".repeat(64),
          technicalMeta: {},
          sections: [
            {
              id: "hero",
              label: "Hero",
              order: 0,
              interactions: [
                {
                  id: "cta_book",
                  kind: "cta",
                  label: "Book now",
                  intent: "booking_click",
                  sectionId: "hero",
                },
              ],
            },
          ],
          interactions: [],
        },
      ],
      funnels: [
        {
          id: "main_lead",
          name: "Main Lead",
          primary: true,
          steps: [
            { id: "s1", label: "Landing", match: { kind: "page_view", value: "/" } },
            { id: "s2", label: "Book CTA", match: { kind: "cta_click", value: "cta_book" } },
          ],
        },
      ],
      offers: [{ id: "off_1", name: "Core Plan", kind: "plan" }],
      designConstraints: {},
      permittedChangeTargets: [
        { id: "hero_h1", kind: "headline", routePath: "/", sectionId: "hero", requiresHumanApproval: true },
      ],
      experiments: [],
    };
    const bpHashV1 = await computeBlueprintCanonicalHash(bpBaseV1);
    const bpV1: OcpSiteBlueprint = { ...bpBaseV1, contentHash: bpHashV1 };

    // Hash should be invariant to generator.extractedAt
    const bpHashV1AltTime = await computeBlueprintCanonicalHash({
      ...bpBaseV1,
      generator: { ...bpBaseV1.generator, extractedAt: "2027-01-01T00:00:00.000Z" },
    });
    expect(bpHashV1AltTime).toBe(bpHashV1);

    // 1. Hash-first handshake -> "needed"
    const pNeeded = {
      protocolVersion: "2026-03",
      appId: "bp-site",
      name: "Blueprint Site",
      kind: "website" as const,
      platform: "ocp" as const,
      environment: "production" as const,
      origin: "https://bp.example.test",
      appVersion: "1.1.0",
      sdkVersion: "0.4.0",
      gitSha: "abc1234",
      nonce: "nonce_bp_needed_1",
      capabilities: ["observability.traffic" as const, "context.blueprint" as const],
      blueprintHash: bpHashV1,
    };
    const reqNeeded = await signHs(pNeeded);
    const resNeeded = await host.handshake(reqNeeded.headers, reqNeeded.body, pNeeded);
    expect(resNeeded.ok).toBe(true);
    if (!resNeeded.ok) return;
    expect(resNeeded.response.blueprintStatus).toBe("needed");
    expect(resNeeded.response.blueprintId).toBeNull();
    expect(resNeeded.response.blueprintHash).toBe(bpHashV1);
    const deployIdV1 = resNeeded.response.deploymentId!;

    // 2. Retry with invalid hash -> 400
    const pBadHash = {
      ...pNeeded,
      nonce: "nonce_bp_bad_hash",
      blueprint: { ...bpV1, contentHash: "f".repeat(64) },
    };
    const reqBad = await signHs(pBadHash);
    const resBad = await host.handshake(reqBad.headers, reqBad.body, pBadHash);
    expect(resBad.ok).toBe(false);
    if (!resBad.ok) expect(resBad.status).toBe(400);

    // 3. Retry with valid full Blueprint -> "stored" and linked to existing deployment
    const pStore = {
      ...pNeeded,
      nonce: "nonce_bp_store_1",
      blueprint: bpV1,
    };
    const reqStore = await signHs(pStore);
    const resStore = await host.handshake(reqStore.headers, reqStore.body, pStore);
    expect(resStore.ok).toBe(true);
    if (!resStore.ok) return;
    expect(resStore.response.blueprintStatus).toBe("stored");
    expect(resStore.response.blueprintId).toBeTruthy();
    expect(resStore.response.blueprintHash).toBe(bpHashV1);
    expect(resStore.response.deploymentRecorded).toBe(false);

    const deploys = await storage.listDeployments(scope, 5);
    expect(deploys[0]?.id).toBe(deployIdV1);
    expect(deploys[0]?.blueprintId).toBe(resStore.response.blueprintId);
    expect(deploys[0]?.blueprintHash).toBe(bpHashV1);

    // 4. Subsequent hash-only handshake -> "unchanged"
    const pUnchanged = {
      ...pNeeded,
      nonce: "nonce_bp_unchanged_1",
    };
    const reqUnchanged = await signHs(pUnchanged);
    const resUnchanged = await host.handshake(reqUnchanged.headers, reqUnchanged.body, pUnchanged);
    expect(resUnchanged.ok).toBe(true);
    if (!resUnchanged.ok) return;
    expect(resUnchanged.response.blueprintStatus).toBe("unchanged");
    expect(resUnchanged.response.blueprintId).toBe(resStore.response.blueprintId);

    // 5. Diff v1 -> v2
    const bpBaseV2: Omit<OcpSiteBlueprint, "contentHash"> = {
      ...bpBaseV1,
      appVersion: "1.2.0",
      gitSha: "def5678",
      pages: [
        {
          ...bpBaseV1.pages[0]!,
          contentHash: "2".repeat(64),
          sections: [
            ...bpBaseV1.pages[0]!.sections,
            { id: "faq", label: "FAQ", order: 1, interactions: [] },
          ],
        },
        {
          id: "pricing",
          path: "/pricing",
          title: "Pricing",
          kind: "service",
          headings: ["Plans"],
          wordCount: 90,
          contentHash: "3".repeat(64),
          technicalMeta: {},
          sections: [],
          interactions: [{ id: "nav_home", kind: "nav", destinationPath: "/" }],
        },
      ],
    };
    const bpV2: OcpSiteBlueprint = {
      ...bpBaseV2,
      contentHash: await computeBlueprintCanonicalHash(bpBaseV2),
    };
    const diff = diffBlueprints(bpV1, bpV2);
    expect(diff.addedPages).toEqual(["/pricing"]);
    expect(diff.changedPages).toEqual(["/"]);
    expect(diff.addedSections).toEqual(["/#faq"]);
    expect(diff.addedInteractions).toEqual(["/pricing::nav_home"]);

    const envRow = (await storage.getEnvironmentById(scope, created.environment.id))!;
    const storedV2 = await host.blueprints.store(envRow, bpV2);
    expect(storedV2.ok).toBe(true);
    if (storedV2.ok) {
      const detail = await host.blueprints.get(scope, storedV2.record.id);
      expect(detail?.diffFromPrevious.fromHash).toBe(bpHashV1);
      expect(detail?.diffFromPrevious.addedPages).toEqual(["/pricing"]);
    }

    // 6. Ingest Phase 04 events + late event vs duplicate
    const lateTime = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const batch = host.validatePublicEventBatch({
      schemaVersion: "2026-04",
      siteKey: envRow.siteKey,
      siteVersion: "1.1.0",
      environment: "production",
      sessionId: "sess_phase4_001",
      deviceCategory: "mobile",
      viewportBucket: "sm",
      events: [
        { eventId: "evt_p4_pv_1", type: "pageview", path: "/", occurredAt: lateTime },
        { eventId: "evt_p4_sec_1", type: "section_engagement", path: "/", sectionId: "hero", activeViewMs: 1200 },
        { eventId: "evt_p4_imp_1", type: "cta_impression", path: "/", targetId: "cta_book", sectionId: "hero", intent: "booking_click" },
        { eventId: "evt_p4_clk_1", type: "interaction_click", path: "/", sectionId: "hero", semanticTarget: "cta_book", isInteractive: true },
        { eventId: "evt_p4_nav_1", type: "navigation_click", path: "/", destinationPath: "/pricing", navRegion: "header", label: "Pricing" },
        { eventId: "evt_p4_fs_1", type: "form_interaction", path: "/pricing", formId: "lead_form", action: "start" },
        { eventId: "evt_p4_fe_1", type: "form_interaction", path: "/pricing", formId: "lead_form", action: "validation_error", errorFields: ["email", "phone"] },
        { eventId: "evt_p4_fa_1", type: "form_interaction", path: "/pricing", formId: "lead_form", action: "abandon", lastFocusedField: "phone" },
        { eventId: "evt_p4_mp_1", type: "media_progress", path: "/", mediaId: "intro_vid", sectionId: "hero", milestone: "play" },
        { eventId: "evt_p4_mp_2", type: "media_progress", path: "/", mediaId: "intro_vid", sectionId: "hero", milestone: 50 },
      ],
    });
    expect(batch.ok).toBe(true);
    if (!batch.ok) return;

    const ing1 = await host.ingestEvents(envRow, batch.data, "bp.example.test", {
      authority: "browser_observed",
    });
    expect(ing1.accepted).toBe(10);
    expect(ing1.deduplicated).toBe(0);

    // Duplicate retry increments deduplicated, NOT lateCount
    const ingDup = await host.ingestEvents(envRow, batch.data, "bp.example.test", {
      authority: "browser_observed",
    });
    expect(ingDup.accepted).toBe(0);
    expect(ingDup.deduplicated).toBe(10);

    const rawSummary = await storage.listRawEventsSummary(scope, new Date(Date.now() - 86_400_000));
    expect(rawSummary).toEqual({ total: 10, lateCount: 1 });

    // Rollups verified
    const sinceDay = "2020-01-01";
    const ctas = await storage.listDailyCtaMetrics(scope, sinceDay);
    expect(ctas).toHaveLength(1);
    expect(ctas[0]?.impressions).toBe(1);
    expect(ctas[0]?.clicks).toBe(1);
    expect(ctas[0]?.intent).toBe("booking_click");

    const navs = await storage.listDailyNavigationMetrics(scope, sinceDay);
    expect(navs).toHaveLength(1);
    expect(navs[0]?.fromPath).toBe("/");
    expect(navs[0]?.toPath).toBe("/pricing");
    expect(navs[0]?.clicks).toBe(1);

    const forms = await storage.listDailyFormMetrics(scope, sinceDay);
    expect(forms).toHaveLength(1);
    expect(forms[0]?.starts).toBe(1);
    expect(forms[0]?.validationErrors).toBe(1);
    expect(forms[0]?.abandons).toBe(1);
    expect(JSON.parse(forms[0]!.lastFocusedFieldsJson)).toEqual({ phone: 1 });
    expect(JSON.parse(forms[0]!.errorFieldsJson)).toEqual({ email: 1, phone: 1 });

    const media = await storage.listDailyMediaMetrics(scope, sinceDay);
    expect(media).toHaveLength(1);
    expect(media[0]?.plays).toBe(1);
    expect(media[0]?.progress50).toBe(1);

    // Session summary + deployment linkage
    const sess = await storage.getSession(envRow.id, "sess_phase4_001");
    expect(sess?.deploymentId).toBe(deployIdV1);
    const sessSummary = JSON.parse(sess!.eventsSummaryJson!);
    expect(sessSummary.sections).toEqual(["hero"]);
    expect(sessSummary.ctaImpressions).toEqual(["cta_book"]);
    expect(sessSummary.ctaClicks).toEqual(["cta_book"]);
    expect(sessSummary.navDestinations).toEqual(["/pricing"]);
    expect(sessSummary.formStarts).toEqual(["lead_form"]);
    expect(sessSummary.mediaPlays).toEqual(["intro_vid"]);

    // 7. Business context upsert/get with business-wide default fallback
    await host.context.upsert(
      scope,
      {
        commercialObjectives: [{ title: "Increase booked demos", priority: "primary" }],
        targetAudiences: [],
        offerings: [],
        primaryConversions: ["demo_booked"],
        secondaryConversions: [],
        successMetrics: [],
        geographicMarkets: ["AU"],
        competitorReferences: [],
        brandPrinciples: [],
        messagingPrinciples: [],
      },
      { updatedBy: "user_1" },
    );
    const fallbackCtx = await host.context.get(scope, created.environment.id);
    expect(fallbackCtx?.commercialObjectives[0]?.title).toBe("Increase booked demos");
    expect(fallbackCtx?.updatedBy).toBe("user_1");
  });
});
