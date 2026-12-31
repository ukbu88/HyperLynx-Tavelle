import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HYPERLYNX_CAPABILITIES,
  HyperlynxAppManifestSchema,
  OCP_BLUEPRINT_SCHEMA_VERSION,
  OCP_CONTRACTS_PACKAGE_VERSION,
  OCP_EVENT_SCHEMA_VERSION,
  OCP_PROTOCOL_VERSION,
  OCP_PUBLISHING_PROTOCOL_VERSION,
  OcpAttributionSnapshotSchema,
  OcpBlueprintDiffSchema,
  OcpBlueprintSummarySchema,
  OcpBusinessContextInputSchema,
  OcpBusinessContextSchema,
  OcpEventBatchInputSchema,
  OcpHandshakeInputSchema,
  OcpHandshakeResponseSchema,
  OcpIntelligenceContextBundleSchema,
  OcpLegacyConnectorPublishPayloadSchema,
  OcpPublicEventBatchInputSchema,
  OcpPublishContentPayloadSchema,
  OcpSiteBlueprintSchema,
  canonicalJsonStringify,
  isReservedConversionCustomEventName,
  isSupportedEventSchemaVersion,
  isSupportedProtocolVersion,
  negotiateCapabilities,
  resolveIntentCategory,
} from "./index.js";

const fixturesDir = resolve(process.cwd(), "../../apps/api/test/fixtures/ocp");

const SAMPLE_HASH = "a".repeat(64);
const SAMPLE_HASH_B = "b".repeat(64);

function makeSampleBlueprint() {
  return {
    appId: "synthetic-saas",
    appVersion: "4.0.0",
    environment: "production" as const,
    gitSha: "0123456789abcdef",
    contentHash: SAMPLE_HASH,
    generator: {
      name: "@hyperlynx/ocp-blueprint-extractor",
      version: "0.4.0",
      framework: "nextjs",
      extractedAt: "2026-12-31T08:00:00.000Z",
      mode: "build_extract" as const,
    },
    technical: {
      framework: "nextjs",
      router: "app",
      sitemapPresent: true,
      robotsPresent: true,
      consentMode: "notice_opt_out" as const,
    },
    pages: [
      {
        id: "home",
        path: "/",
        title: "Home",
        kind: "landing" as const,
        headings: ["Build faster"],
        wordCount: 420,
        contentHash: SAMPLE_HASH_B,
        technicalMeta: {
          title: "Home",
          hasOpenGraph: true,
          renderingMode: "ssg" as const,
          robotsIndex: true,
        },
        sections: [
          {
            id: "hero",
            heading: "Build faster",
            order: 0,
            wordCount: 65,
            contentHash: SAMPLE_HASH_B,
            interactions: [
              {
                id: "hero-cta",
                kind: "cta" as const,
                label: "Book demo",
                intent: "demo_request",
                intentCategory: "demo_interest" as const,
                sectionId: "hero",
                destinationPath: "/demo",
              },
            ],
          },
        ],
        interactions: [
          {
            id: "contact-form",
            kind: "form" as const,
            sectionId: "contact",
            fieldNames: ["name", "work_email", "company-size"],
          },
        ],
      },
    ],
    funnels: [
      {
        id: "demo-funnel",
        name: "Demo Conversion",
        primary: true,
        steps: [
          {
            id: "visit",
            label: "Landing Page",
            match: { kind: "page_view" as const, value: "/" },
            authority: "browser_observed" as const,
          },
          {
            id: "confirmed",
            label: "Lead Confirmed",
            match: { kind: "conversion_confirmed" as const, value: "lead_created" },
            authority: "host_confirmed" as const,
          },
        ],
      },
    ],
    offers: [
      {
        id: "pro-plan",
        name: "Pro Plan",
        kind: "plan" as const,
        routePath: "/pricing",
        active: true,
      },
    ],
    designConstraints: {
      brandVoice: "Clear and technical",
      colorTokens: { primary: "#0f172a" },
      prohibitedClaims: ["Guaranteed #1 ranking"],
    },
    permittedChangeTargets: [
      {
        id: "hero-headline",
        kind: "headline" as const,
        routePath: "/",
        sectionId: "hero",
        maxLength: 80,
      },
    ],
    experiments: [
      {
        id: "hero_cta",
        name: "Hero CTA copy",
        status: "active" as const,
        variants: ["control", "variant_b"],
        primaryMetric: "demo_request_rate",
        routePaths: ["/"],
      },
    ],
  };
}

describe("@hyperlynx/ocp-contracts 0.4.0", () => {
  it("defines unique canonical capabilities including Phase 03/04 keys", () => {
    const keys = HYPERLYNX_CAPABILITIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("observability.traffic");
    expect(keys).toContain("observability.heatmaps");
    expect(keys).toContain("attribution.outcomes");
    expect(keys).toContain("publishing.content");
    expect(keys).toContain("publishing.repair_cases");
    expect(keys).toContain("context.blueprint");
    expect(keys).toContain("analytics.funnels");
    expect(keys).toContain("analytics.intelligence_read");
    expect(OCP_CONTRACTS_PACKAGE_VERSION).toBe("0.4.0");
    expect(OCP_BLUEPRINT_SCHEMA_VERSION).toBe("1.0");
  });

  it("handles protocol versioning and capability negotiation", () => {
    expect(OCP_PROTOCOL_VERSION).toBe("2026-03");
    expect(isSupportedProtocolVersion(OCP_PROTOCOL_VERSION)).toBe(true);
    expect(isSupportedProtocolVersion("2026-04")).toBe(true);
    expect(isSupportedProtocolVersion("2024-01")).toBe(false);
    expect(isSupportedEventSchemaVersion("2026-03")).toBe(true);
    expect(isSupportedEventSchemaVersion("2026-03.1")).toBe(true);
    expect(isSupportedEventSchemaVersion("2026-04")).toBe(true);
    expect(isSupportedEventSchemaVersion("2025-12")).toBe(false);

    const neg = negotiateCapabilities(
      ["observability.traffic", "future.blueprint", "observability.traffic"],
      ["observability.traffic", "observability.events"],
    );
    expect(neg.acknowledged).toEqual(["observability.traffic"]);
    expect(neg.unsupported).toEqual(["future.blueprint"]);
  });

  it("validates app manifests with site-declared intents and forward-compatible extensions", () => {
    const manifest = HyperlynxAppManifestSchema.parse({
      manifestVersion: "1",
      appId: "synthetic-saas",
      name: "Synthetic SaaS",
      platform: "ocp",
      kind: "web_app",
      appVersion: "3.1.0",
      protocolVersion: OCP_PROTOCOL_VERSION,
      sdk: { name: "@hyperlynx/ocp-web", version: "0.3.0" },
      capabilities: ["observability.traffic", "publishing.content"],
      intents: [{ id: "schedule_tour", category: "booking_intent", label: "Tour" }],
      extensions: { futureBlueprintVersion: "draft" },
    });
    expect(manifest.privacy.consentMode).toBe("notice_opt_out");
    expect(manifest.intents?.[0]?.category).toBe("booking_intent");
  });

  it("enforces public vs internal event authority split (HLX-SEC-010)", () => {
    // Public schema rejects conversion_confirmed.
    expect(
      OcpPublicEventBatchInputSchema.safeParse({
        schemaVersion: "2026-03",
        sessionId: "sess_public_1234",
        events: [
          {
            eventId: "evt_forged_1",
            type: "conversion_confirmed",
            path: "/thanks",
            kind: "booking_submitted",
          },
        ],
      }).success,
    ).toBe(false);

    // Internal schema accepts host_confirmed conversion_confirmed.
    expect(
      OcpEventBatchInputSchema.safeParse({
        schemaVersion: "2026-03",
        authority: "host_confirmed",
        sessionId: "sess_host_1234",
        events: [
          {
            eventId: "evt_real_1234",
            type: "conversion_confirmed",
            path: "/thanks",
            kind: "lead_created",
            authority: "host_confirmed",
          },
        ],
      }).success,
    ).toBe(true);

    // Reserved conversion names rejected in custom_event and conversion_intent.
    for (const bad of ["conversion_confirmed", "booking_confirmed", "lead_created", "conversion.won", "ocp.conversion.paid"]) {
      expect(isReservedConversionCustomEventName(bad)).toBe(true);
      expect(
        OcpPublicEventBatchInputSchema.safeParse({
          schemaVersion: "2026-03",
          sessionId: "sess_public_1234",
          events: [{ eventId: "evt_bad_name_1", type: "custom_event", path: "/", name: bad }],
        }).success,
      ).toBe(false);
    }

    // Benign custom_event and custom intent accepted.
    expect(
      OcpPublicEventBatchInputSchema.safeParse({
        schemaVersion: OCP_EVENT_SCHEMA_VERSION,
        sessionId: "sess_public_1234",
        events: [
          { eventId: "evt_good_ce_1", type: "custom_event", path: "/pricing", name: "tier_compared" },
          {
            eventId: "evt_good_ci_1",
            type: "conversion_intent",
            path: "/pricing",
            intent: "schedule_tour",
            intentCategory: "booking_intent",
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("resolves generic intent categories from declarations and built-ins", () => {
    expect(resolveIntentCategory("booking_click")).toBe("booking_intent");
    expect(resolveIntentCategory("demo_request")).toBe("demo_interest");
    expect(resolveIntentCategory("pricing_view")).toBe("product_interest");
    expect(resolveIntentCategory("form_submit_attempt")).toBe("form_interaction");
    expect(
      resolveIntentCategory("request_audit", [{ id: "request_audit", category: "demo_interest" }]),
    ).toBe("demo_interest");
    expect(resolveIntentCategory("unknown_custom_intent")).toBe("custom");
  });

  it("preserves experiments, appVersion, deploymentId, and honest nulls in attribution snapshots", () => {
    const full = OcpAttributionSnapshotSchema.parse({
      websiteKey: "ocp_site_1",
      sessionId: "sess_123456",
      entryPath: "/",
      conversionPath: null,
      utm: { source: "linkedin", medium: "" },
      experiments: { hero_cta: "variant_b" },
      appVersion: "2.4.0",
      deploymentId: "dep_xyz",
      touchedContentSlugs: ["case-1"],
    });
    expect(full.experiments).toEqual({ hero_cta: "variant_b" });
    expect(full.conversionPath).toBeUndefined();
    expect(full.utm?.medium).toBeUndefined();
    expect(full.appVersion).toBe("2.4.0");
    expect(full.deploymentId).toBe("dep_xyz");
  });

  it("validates compatibility fixtures for ocp-web@0.1.0, ocp-web@0.2.0, and publishing 2026-01", () => {
    const fx010 = JSON.parse(readFileSync(resolve(fixturesDir, "ocp-web-0.1.0-fixtures.json"), "utf8"));
    const fx020 = JSON.parse(readFileSync(resolve(fixturesDir, "ocp-web-0.2.0-fixtures.json"), "utf8"));
    const fxPub = JSON.parse(readFileSync(resolve(fixturesDir, "publishing-2026-01-fixtures.json"), "utf8"));

    expect(OcpHandshakeInputSchema.parse(fx010.handshake).sdkVersion).toBe("0.1.0");
    expect(OcpPublicEventBatchInputSchema.parse(fx010.batch).events).toHaveLength(2);
    expect(OcpHandshakeInputSchema.parse(fx020.handshake).sdkVersion).toBe("0.2.0");
    expect(OcpPublicEventBatchInputSchema.parse(fx020.batch).experiments).toEqual({ hero_cta: "variant_b" });
    expect(OcpLegacyConnectorPublishPayloadSchema.parse(fxPub.legacyPublish).protocolVersion).toBe(
      OCP_PUBLISHING_PROTOCOL_VERSION,
    );
    expect(OcpPublishContentPayloadSchema.parse(fxPub.canonicalPublish).contentType).toBe("case_study");
  });

  it("serializes canonical JSON deterministically without node imports", () => {
    const a = {
      z: 1,
      a: [1, undefined, { d: true, b: "x", ignored: undefined }, Number.NaN],
      m: { beta: 2, alpha: 3 },
      omitMe: undefined,
    };
    const b = {
      m: { alpha: 3, beta: 2 },
      a: [1, undefined, { b: "x", d: true }, Number.POSITIVE_INFINITY],
      z: 1,
    };
    expect(canonicalJsonStringify(a)).toBe(canonicalJsonStringify(b));
    expect(canonicalJsonStringify(a)).toBe(
      '{"a":[1,null,{"b":"x","d":true},null],"m":{"alpha":3,"beta":2},"z":1}',
    );
  });

  it("validates OcpSiteBlueprintSchema and enforces human approval and SHA-256 hashes", () => {
    const valid = OcpSiteBlueprintSchema.parse(makeSampleBlueprint());
    expect(valid.schemaVersion).toBe("1.0");
    expect(valid.permittedChangeTargets[0]?.requiresHumanApproval).toBe(true);

    // Invalid contentHash (not 64 hex chars).
    expect(
      OcpSiteBlueprintSchema.safeParse({ ...makeSampleBlueprint(), contentHash: "short-hash" })
        .success,
    ).toBe(false);

    // requiresHumanApproval cannot be false.
    const bpWithFalseApproval = makeSampleBlueprint();
    expect(
      OcpSiteBlueprintSchema.safeParse({
        ...bpWithFalseApproval,
        permittedChangeTargets: [
          {
            id: "hero-headline",
            kind: "headline",
            requiresHumanApproval: false,
          },
        ],
      }).success,
    ).toBe(false);

    // Invalid field name containing spaces or @.
    const bpWithBadField = makeSampleBlueprint();
    bpWithBadField.pages[0]!.interactions[0]!.fieldNames = ["user@example.com"];
    expect(OcpSiteBlueprintSchema.safeParse(bpWithBadField).success).toBe(false);

    // Summary & diff schemas accept compact representations.
    expect(
      OcpBlueprintSummarySchema.parse({
        contentHash: SAMPLE_HASH,
        appId: "synthetic-saas",
        appVersion: "4.0.0",
        extractedAt: "2026-12-31T08:00:00.000Z",
        pageCount: 1,
        sectionCount: 1,
        interactionCount: 2,
        funnelCount: 1,
        offerCount: 1,
        permittedTargetCount: 1,
        experimentCount: 1,
        routes: [{ path: "/", title: "Home", kind: "landing", sectionCount: 1, interactionCount: 2 }],
        funnels: [{ id: "demo-funnel", name: "Demo Conversion", stepCount: 2, primary: true }],
        offers: [{ id: "pro-plan", name: "Pro Plan", kind: "plan", routePath: "/pricing" }],
        permittedChangeTargets: [{ id: "hero-headline", kind: "headline", routePath: "/", sectionId: "hero" }],
      }).pageCount,
    ).toBe(1);

    expect(
      OcpBlueprintDiffSchema.parse({
        fromHash: null,
        toHash: SAMPLE_HASH,
        addedPages: ["/"],
        removedPages: [],
        changedPages: [],
        addedSections: ["/:hero"],
        removedSections: [],
        changedSections: [],
        addedInteractions: ["hero-cta"],
        removedInteractions: [],
        addedFunnels: ["demo-funnel"],
        removedFunnels: [],
        changedFunnels: [],
      }).addedPages,
    ).toEqual(["/"]);
  });

  it("supports handshake blueprint fields while remaining backwards-compatible", () => {
    const legacy = OcpHandshakeInputSchema.parse({
      appId: "legacy-site",
      name: "Legacy Site",
      origin: "https://legacy.example.com",
    });
    expect(legacy.protocolVersion).toBe("2026-03");
    expect(legacy.blueprint).toBeUndefined();
    expect(legacy.blueprintHash).toBeUndefined();

    const withBlueprint = OcpHandshakeInputSchema.parse({
      protocolVersion: "2026-04",
      appId: "synthetic-saas",
      name: "Synthetic SaaS",
      origin: "https://saas.example.com",
      capabilities: ["context.blueprint", "observability.traffic"],
      blueprintHash: SAMPLE_HASH,
      blueprint: makeSampleBlueprint(),
    });
    expect(withBlueprint.blueprintHash).toBe(SAMPLE_HASH);
    expect(withBlueprint.blueprint?.pages).toHaveLength(1);

    const res = OcpHandshakeResponseSchema.parse({
      ok: true,
      environmentId: "env_1",
      siteKey: "site_1",
      protocolVersion: "2026-04",
      acknowledgedCapabilities: ["context.blueprint"],
      ingestEnabled: true,
      blueprintStatus: "stored",
      blueprintId: "bp_1",
      blueprintHash: SAMPLE_HASH,
      serverTime: "2026-12-31T08:00:00.000Z",
    });
    expect(res.blueprintStatus).toBe("stored");
  });

  it("validates Phase 04 public events and rejects PII/field values in form_interaction", () => {
    const batch = OcpPublicEventBatchInputSchema.parse({
      schemaVersion: "2026-04",
      deploymentId: "dep_2026_04_a",
      sessionId: "sess_phase04_1234",
      events: [
        {
          eventId: "evt_imp_1234",
          type: "cta_impression",
          path: "/",
          targetId: "hero-cta",
          sectionId: "hero",
          label: "Book demo",
          intent: "demo_request",
        },
        {
          eventId: "evt_nav_1234",
          type: "navigation_click",
          path: "/",
          targetId: "nav-pricing",
          label: "Pricing",
          destinationPath: "/pricing",
          navRegion: "header",
        },
        {
          eventId: "evt_form_1234",
          type: "form_interaction",
          path: "/demo",
          formId: "demo_form",
          action: "validation_error",
          sectionId: "contact",
          lastFocusedField: "work_email",
          errorFields: ["work_email", "company-size"],
          errorCount: 2,
          fieldCount: 5,
        },
      ],
    });
    expect(batch.deploymentId).toBe("dep_2026_04_a");
    expect(batch.events).toHaveLength(3);

    // Reject PII, spaces, emails, quotes, equals, or long strings in lastFocusedField / errorFields.
    const unsafeValues = [
      "alice@example.com",
      "first name",
      "secret=123",
      'quote"field',
      "a".repeat(65),
    ];
    for (const bad of unsafeValues) {
      expect(
        OcpPublicEventBatchInputSchema.safeParse({
          schemaVersion: "2026-04",
          sessionId: "sess_phase04_1234",
          events: [
            {
              eventId: "evt_bad_f_1",
              type: "form_interaction",
              path: "/demo",
              formId: "demo_form",
              action: "abandon",
              lastFocusedField: bad,
            },
          ],
        }).success,
      ).toBe(false);

      expect(
        OcpPublicEventBatchInputSchema.safeParse({
          schemaVersion: "2026-04",
          sessionId: "sess_phase04_1234",
          events: [
            {
              eventId: "evt_bad_e_1",
              type: "form_interaction",
              path: "/demo",
              formId: "demo_form",
              action: "validation_error",
              errorFields: [bad],
            },
          ],
        }).success,
      ).toBe(false);
    }

    // conversion_confirmed remains rejected on public batch even under 2026-04.
    expect(
      OcpPublicEventBatchInputSchema.safeParse({
        schemaVersion: "2026-04",
        sessionId: "sess_phase04_1234",
        events: [
          {
            eventId: "evt_forged_04",
            type: "conversion_confirmed",
            path: "/thanks",
            kind: "lead_created",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("validates OcpBusinessContextSchema and OcpIntelligenceContextBundleSchema", () => {
    const ctxInput = OcpBusinessContextInputSchema.parse({
      commercialObjectives: [
        { title: "Increase qualified demo requests", priority: "primary", targetMetric: "demo_cvr" },
      ],
      targetAudiences: [{ name: "Ops leaders", painPoints: ["Slow reporting"] }],
      offerings: [{ name: "Platform Pilot", kind: "pilot", active: true }],
      primaryConversions: ["lead_created"],
      geographicMarkets: ["UK", "EU"],
      industry: "B2B SaaS",
      competitorReferences: [{ name: "ExampleCorp", url: "https://competitor.example.com" }],
      brandPrinciples: ["Evidence before hype"],
    });
    const ctx = OcpBusinessContextSchema.parse({
      ...ctxInput,
      updatedAt: "2026-12-31T08:00:00.000Z",
      updatedBy: "staff_1",
    });
    expect(ctx.updatedBy).toBe("staff_1");

    const dq = {
      sampleSize: 250,
      windowDays: 30,
      status: "sufficient" as const,
      instrumentedCapabilities: ["observability.traffic", "context.blueprint"],
      missingCapabilities: [],
      lateEventsCount: 1,
      duplicateEventsCount: 3,
    };

    const bundle = OcpIntelligenceContextBundleSchema.parse({
      schemaVersion: "2026-04",
      generatedAt: "2026-12-31T08:05:00.000Z",
      environmentId: "env_1",
      siteKey: "site_1",
      period: {
        from: "2026-12-01T00:00:00.000Z",
        to: "2026-12-31T00:00:00.000Z",
        windowDays: 30,
        sessions: 250,
        pageviews: 640,
        conversionIntents: 40,
        confirmedConversions: 12,
        avgActiveTimeMs: 42000,
        avgMaxScrollPct: 68,
        clientErrors: 2,
        lcpP75Ms: 1850,
        inpP75Ms: 110,
        clsP75: 0.04,
      },
      previousPeriod: null,
      deltas: { sessions: null },
      dataQuality: dq,
      funnels: [
        {
          id: "demo-funnel",
          name: "Demo Conversion",
          primary: true,
          source: "blueprint",
          steps: [
            {
              id: "visit",
              label: "Landing Page",
              matchKind: "page_view",
              matchValue: "/",
              authority: "browser_observed",
              sessions: 250,
              events: 320,
              conversionFromStartPct: 100,
              conversionFromPrevPct: null,
              dropOffFromPrev: 0,
              dropOffRatePct: null,
            },
            {
              id: "confirmed",
              label: "Lead Confirmed",
              matchKind: "conversion_confirmed",
              matchValue: "lead_created",
              authority: "host_confirmed",
              sessions: 12,
              events: 12,
              conversionFromStartPct: 4.8,
              conversionFromPrevPct: 4.8,
              dropOffFromPrev: 238,
              dropOffRatePct: 95.2,
            },
          ],
          overallConversionRatePct: 4.8,
          metricDefinitions: [
            {
              key: "overall_cvr",
              label: "Overall Conversion Rate",
              description: "Share of sessions reaching the final funnel step.",
              numerator: "final step sessions",
              denominator: "first step sessions",
              unit: "pct",
            },
          ],
          dataQuality: dq,
        },
      ],
      businessContext: ctx,
      revenueVisible: false,
    });
    expect(bundle.revenueVisible).toBe(false);
    expect(bundle.funnels[0]?.source).toBe("blueprint");
  });
});
