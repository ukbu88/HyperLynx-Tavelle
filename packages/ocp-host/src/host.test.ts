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

  it("auto-resolves stale instrumentation signals on healthy handshake and Blueprint upload", async () => {
    const fixedNow = new Date("2027-01-02T03:00:00.000Z");
    const earlier = new Date("2027-01-01T00:00:00.000Z");
    const { host, storage } = createMemoryOcpHost({
      clock: { now: () => fixedNow },
    });
    const scope = { orgId: "org_sig", businessId: "biz_sig" };

    const envA = await host.environments.create(scope, {
      appId: "sig-site-a",
      name: "Sig Site A",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://siga.example.test",
      appVersion: "1.0.0",
      sdkVersion: "0.7.0",
      capabilities: ["observability.traffic"],
    });
    const envB = await host.environments.create(scope, {
      appId: "sig-site-b",
      name: "Sig Site B",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://sigb.example.test",
      appVersion: "1.0.0",
      sdkVersion: "0.7.0",
      capabilities: ["observability.traffic"],
    });

    const hsSecret = (await host.environments.rotateHandshakeSecret(scope, envA.environment.id))!
      .handshakeSecret;

    const makeSignal = (overrides: {
      id: string;
      businessId: string;
      environmentId: string | null;
      signalCode: string;
      status: "new" | "ongoing" | "acknowledged" | "snoozed";
    }) => ({
      id: overrides.id,
      orgId: scope.orgId,
      scopeKind: "business" as const,
      scopeTargetId: overrides.businessId,
      businessId: overrides.businessId,
      environmentId: overrides.environmentId,
      clusterId: null,
      signalCode: overrides.signalCode,
      fingerprint: `fp_${overrides.id}`,
      evidenceHash: `ev_${overrides.id}`,
      category: "instrumentation_gap" as const,
      direction: "data_quality" as const,
      severity: "medium" as const,
      status: overrides.status,
      priorityScore: 40,
      commercialRelevance: 40,
      confidence: 0.9,
      urgency: 30,
      estimatedImpact: 40,
      humanEffortRequired: 35,
      title: `Signal ${overrides.id}`,
      summary: "Synthetic instrumentation gap",
      observationWindowJson: JSON.stringify({
        from: earlier.toISOString(),
        to: fixedNow.toISOString(),
        windowDays: 30,
        cadence: "statistical_performance",
      }),
      evidenceJson: "[]",
      dataQualityJson: JSON.stringify({ sampleSize: 0, windowDays: 30, status: "not_instrumented" }),
      groupId: null,
      isNewIssue: overrides.status === "new",
      investigationEligible: false,
      system1SummaryJson: null,
      dismissalReason: null,
      suppressionReason: null,
      snoozedUntil: overrides.status === "snoozed" ? new Date(fixedNow.getTime() + 86_400_000) : null,
      occurrenceCount: 1,
      materialChangeCount: 0,
      firstSeenAt: earlier,
      lastSeenAt: earlier,
      resolvedAt: null,
      updatedAt: earlier,
    });

    await storage.upsertSignal(
      makeSignal({
        id: "sig_cap_env_a",
        businessId: scope.businessId,
        environmentId: envA.environment.id,
        signalCode: "instrumentation_missing_capabilities",
        status: "ongoing",
      }),
    );
    await storage.upsertSignal(
      makeSignal({
        id: "sig_cap_legacy",
        businessId: scope.businessId,
        environmentId: null,
        signalCode: "instrumentation_missing_capabilities",
        status: "acknowledged",
      }),
    );
    await storage.upsertSignal(
      makeSignal({
        id: "sig_cap_env_b",
        businessId: scope.businessId,
        environmentId: envB.environment.id,
        signalCode: "instrumentation_missing_capabilities",
        status: "new",
      }),
    );
    await storage.upsertSignal(
      makeSignal({
        id: "sig_cap_other_biz",
        businessId: "biz_other",
        environmentId: null,
        signalCode: "instrumentation_missing_capabilities",
        status: "new",
      }),
    );
    await storage.upsertSignal(
      makeSignal({
        id: "sig_bp_env_a",
        businessId: scope.businessId,
        environmentId: envA.environment.id,
        signalCode: "instrumentation_blueprint_coverage_gap",
        status: "new",
      }),
    );
    await storage.upsertSignal(
      makeSignal({
        id: "sig_bp_legacy",
        businessId: scope.businessId,
        environmentId: null,
        signalCode: "instrumentation_blueprint_coverage_gap",
        status: "ongoing",
      }),
    );

    const signHs = async (payload: Record<string, unknown>) => {
      const body = JSON.stringify(payload);
      const ts = fixedNow.toISOString();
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

    // 1. Partial capabilities handshake -> does NOT resolve missing_capabilities or blueprint gap
    const partialPayload = {
      protocolVersion: "2026-03",
      appId: "sig-site-a",
      name: "Sig Site A",
      kind: "website" as const,
      platform: "ocp" as const,
      environment: "production" as const,
      origin: "https://siga.example.test",
      appVersion: "1.1.0",
      sdkVersion: "0.7.0",
      nonce: "nonce_sig_partial_1",
      capabilities: ["observability.traffic" as const, "observability.events" as const],
    };
    const partialReq = await signHs(partialPayload);
    const partialRes = await host.handshake(partialReq.headers, partialReq.body, partialPayload);
    expect(partialRes.ok).toBe(true);
    expect((await storage.getSignalById(scope.orgId, "sig_cap_env_a"))?.status).toBe("ongoing");
    expect((await storage.getSignalById(scope.orgId, "sig_cap_legacy"))?.status).toBe("acknowledged");
    expect((await storage.getSignalById(scope.orgId, "sig_bp_env_a"))?.status).toBe("new");

    // 2. Full core capabilities handshake (without Blueprint) -> resolves missing_capabilities only
    const healthyPayload = {
      ...partialPayload,
      appVersion: "1.2.0",
      nonce: "nonce_sig_healthy_1",
      capabilities: [
        "observability.traffic" as const,
        "observability.engagement" as const,
        "observability.events" as const,
      ],
    };
    const healthyReq = await signHs(healthyPayload);
    const healthyRes = await host.handshake(healthyReq.headers, healthyReq.body, healthyPayload);
    expect(healthyRes.ok).toBe(true);

    const resolvedEnvA = await storage.getSignalById(scope.orgId, "sig_cap_env_a");
    expect(resolvedEnvA?.status).toBe("resolved");
    expect(resolvedEnvA?.resolvedAt?.toISOString()).toBe(fixedNow.toISOString());
    expect(resolvedEnvA?.updatedAt.toISOString()).toBe(fixedNow.toISOString());

    const resolvedLegacy = await storage.getSignalById(scope.orgId, "sig_cap_legacy");
    expect(resolvedLegacy?.status).toBe("resolved");
    expect(resolvedLegacy?.resolvedAt?.toISOString()).toBe(fixedNow.toISOString());
    expect(resolvedLegacy?.updatedAt.toISOString()).toBe(fixedNow.toISOString());

    // Other env, other business, and blueprint gap remain untouched
    expect((await storage.getSignalById(scope.orgId, "sig_cap_env_b"))?.status).toBe("new");
    expect((await storage.getSignalById(scope.orgId, "sig_cap_other_biz"))?.status).toBe("new");
    expect((await storage.getSignalById(scope.orgId, "sig_bp_env_a"))?.status).toBe("new");
    expect((await storage.getSignalById(scope.orgId, "sig_bp_legacy"))?.status).toBe("ongoing");

    // 3. Handshake with valid Blueprint -> resolves instrumentation_blueprint_coverage_gap
    const bpBase: Omit<OcpSiteBlueprint, "contentHash"> = {
      schemaVersion: "1.0",
      appId: "sig-site-a",
      appVersion: "1.3.0",
      environment: "production",
      generator: {
        name: "test-extractor",
        version: "0.7.0",
        framework: "nextjs",
        extractedAt: fixedNow.toISOString(),
        mode: "build_extract",
      },
      technical: { framework: "nextjs", router: "app" },
      pages: [
        {
          id: "home",
          path: "/",
          title: "Home",
          kind: "landing",
          headings: ["Home"],
          wordCount: 80,
          contentHash: "a".repeat(64),
          technicalMeta: {},
          sections: [{ id: "hero", label: "Hero", order: 0, interactions: [] }],
          interactions: [],
        },
      ],
      funnels: [],
      offers: [],
      designConstraints: {},
      permittedChangeTargets: [],
      experiments: [],
    };
    const bp: OcpSiteBlueprint = {
      ...bpBase,
      contentHash: await computeBlueprintCanonicalHash(bpBase),
    };
    const bpPayload = {
      ...healthyPayload,
      appVersion: "1.3.0",
      nonce: "nonce_sig_bp_1",
      capabilities: [
        "observability.traffic" as const,
        "observability.engagement" as const,
        "observability.events" as const,
        "context.blueprint" as const,
      ],
      blueprint: bp,
    };
    const bpReq = await signHs(bpPayload);
    const bpRes = await host.handshake(bpReq.headers, bpReq.body, bpPayload);
    expect(bpRes.ok).toBe(true);
    if (!bpRes.ok) return;
    expect(bpRes.response.blueprintStatus).toBe("stored");

    const resolvedBp = await storage.getSignalById(scope.orgId, "sig_bp_env_a");
    expect(resolvedBp?.status).toBe("resolved");
    expect(resolvedBp?.resolvedAt?.toISOString()).toBe(fixedNow.toISOString());
    expect(resolvedBp?.updatedAt.toISOString()).toBe(fixedNow.toISOString());

    const resolvedBpLegacy = await storage.getSignalById(scope.orgId, "sig_bp_legacy");
    expect(resolvedBpLegacy?.status).toBe("resolved");
    expect(resolvedBpLegacy?.resolvedAt?.toISOString()).toBe(fixedNow.toISOString());
    expect(resolvedBpLegacy?.updatedAt.toISOString()).toBe(fixedNow.toISOString());
  });

  it("captures privacy-safe edgeGeo on sessions and daily geo rollups without storing IPs", async () => {
    const { host, storage } = createMemoryOcpHost();
    const scope = { orgId: "org_geo", businessId: "biz_geo" };
    const { environment } = await host.environments.create(scope, {
      appId: "geo-site",
      name: "Geo Site",
      kind: "website",
      platform: "ocp",
      environment: "production",
      origin: "https://geo.example.test",
      appVersion: "1.0.0",
      sdkVersion: "0.7.0",
      capabilities: ["observability.traffic", "observability.events"],
    });
    const envRow = await storage.getEnvironmentById(scope, environment.id);
    expect(envRow).not.toBeNull();

    const now = new Date("2027-01-02T01:00:00.000Z");
    const res = await host.ingestEvents(
      envRow!,
      {
        schemaVersion: "1.0",
        sessionId: "sess_geo_1",
        siteVersion: "1.0.0",
        deviceCategory: "mobile",
        viewportBucket: "sm",
        environment: "production",
        events: [
          {
            eventId: "evt_geo_pv_1",
            type: "pageview",
            path: "/",
            occurredAt: now.toISOString(),
          },
          {
            eventId: "evt_geo_pv_2",
            type: "pageview",
            path: "/book",
            occurredAt: now.toISOString(),
          },
          {
            eventId: "evt_geo_int_1",
            type: "conversion_intent",
            path: "/book",
            intent: "booking_click",
            occurredAt: now.toISOString(),
          },
        ],
      },
      "geo.example.test",
      {
        authority: "browser_observed",
        edgeGeo: {
          countryCode: "au",
          regionCode: "qld",
          regionName: "Queensland",
          city: "Brisbane",
          postalCode: "4152",
        },
      },
    );

    expect(res.accepted).toBe(3);
    const sess = await storage.getSession(environment.id, "sess_geo_1");
    expect(sess?.countryCode).toBe("AU");
    expect(sess?.regionCode).toBe("QLD");
    expect(sess?.regionName).toBe("Queensland");
    expect(sess?.city).toBe("Brisbane");
    expect(sess?.postalCode).toBe("4152");

    const geoRows = await storage.listDailyGeoMetrics!(scope, { sinceDay: "2027-01-01" });
    expect(geoRows).toHaveLength(1);
    expect(geoRows[0]).toMatchObject({
      countryCode: "AU",
      regionCode: "QLD",
      regionName: "Queensland",
      city: "Brisbane",
      postalCode: "4152",
      sessions: 1,
      pageviews: 2,
      intentClicks: 1,
      conversions: 0,
    });
  });
});
