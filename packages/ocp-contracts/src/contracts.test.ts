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
  OcpAttentionDigestSchema,
  OcpAttributionSnapshotSchema,
  OcpBlueprintCoverageSchema,
  OcpBlueprintDiffSchema,
  OcpBlueprintSummarySchema,
  OcpBusinessClusterInputSchema,
  OcpBusinessClusterSchema,
  OcpBusinessContextInputSchema,
  OcpBusinessContextSchema,
  OcpBlueprintExperimentStatusSchema,
  OcpBusinessKnowledgeRecordSchema,
  OcpCwvAggregationKindSchema,
  OcpDataQualitySchema,
  OcpDecisionActionInputSchema,
  OcpDecisionCreateInputSchema,
  OcpDecisionRecordSchema,
  OcpDecisionStatusSchema,
  OcpEventBatchInputSchema,
  OcpEvidenceRecordSchema,
  OcpExecutionReceiptSchema,
  OcpExperimentCreateInputSchema,
  OcpExperimentRecordSchema,
  OcpExperimentStatusSchema,
  OcpExternalResearchQuerySchema,
  OcpHandshakeInputSchema,
  OcpHandshakeResponseSchema,
  OcpIntelligenceContextBundleSchema,
  OcpInvestigationRecordSchema,
  OcpLegacyConnectorPublishPayloadSchema,
  OcpMonitoringConfigSchema,
  OcpOutcomeEvaluationSchema,
  OcpProviderPolicySchema,
  OcpPublicEventBatchInputSchema,
  OcpPublishContentPayloadSchema,
  OcpResearchBudgetConfigSchema,
  OcpResearchRecordSchema,
  OcpResearchSourceItemSchema,
  OcpSignalActionInputSchema,
  OcpSignalRecordSchema,
  OcpSimulationMetricsSchema,
  OcpSiteBlueprintSchema,
  OcpSystem1AssessmentSchema,
  OcpSystem2RequestSchema,
  OcpSystem2ResultSchema,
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

describe("@hyperlynx/ocp-contracts 0.7.0", () => {
  it("defines unique canonical capabilities including Phase 03/04/05/06/07/08 keys", () => {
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
    expect(keys).toContain("intelligence.system1");
    expect(keys).toContain("intelligence.portfolio");
    expect(keys).toContain("intelligence.attention");
    expect(keys).toContain("research.external");
    expect(keys).toContain("intelligence.system2");
    expect(keys).toContain("decisions.governance");
    expect(keys).toContain("experiments.managed");
    expect(keys).toContain("learning.memory");
    for (const key of [
      "research.external",
      "intelligence.system2",
      "decisions.governance",
      "experiments.managed",
      "learning.memory",
    ] as const) {
      const def = HYPERLYNX_CAPABILITIES.find((c) => c.key === key);
      expect(def?.schemaVersion).toBe("2026-06");
      expect(def?.status).toBe("active");
    }
    expect(OCP_CONTRACTS_PACKAGE_VERSION).toBe("0.7.0");
    expect(OCP_BLUEPRINT_SCHEMA_VERSION).toBe("1.0");
  });

  it("handles protocol versioning and capability negotiation", () => {
    expect(OCP_PROTOCOL_VERSION).toBe("2026-03");
    expect(isSupportedProtocolVersion(OCP_PROTOCOL_VERSION)).toBe(true);
    expect(isSupportedProtocolVersion("2026-04")).toBe(true);
    expect(isSupportedProtocolVersion("2026-05")).toBe(true);
    expect(isSupportedProtocolVersion("2026-06")).toBe(true);
    expect(isSupportedProtocolVersion("2024-01")).toBe(false);
    expect(isSupportedEventSchemaVersion("2026-03")).toBe(true);
    expect(isSupportedEventSchemaVersion("2026-03.1")).toBe(true);
    expect(isSupportedEventSchemaVersion("2026-04")).toBe(true);
    expect(isSupportedEventSchemaVersion("2026-05")).toBe(true);
    expect(isSupportedEventSchemaVersion("2026-06")).toBe(true);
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
    for (const bad of [
      "conversion_confirmed",
      "booking_confirmed",
      "lead_created",
      "conversion.won",
      "ocp.conversion.paid",
      "payment_received",
      "order_completed",
      "invoice_paid",
    ]) {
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

  it("supports Phase 04 metric honesty upgrades (nullable duplicateEventsCount, CWV aggregation, blueprint coverage)", () => {
    expect(OcpCwvAggregationKindSchema.parse("weighted_daily_mean")).toBe("weighted_daily_mean");
    expect(OcpCwvAggregationKindSchema.parse("measured_percentile")).toBe("measured_percentile");
    expect(OcpCwvAggregationKindSchema.parse("unavailable")).toBe("unavailable");

    const coverage = OcpBlueprintCoverageSchema.parse({
      pageCount: 12,
      sectionCount: 48,
      interactionCount: 30,
      funnelCount: 2,
      coverageLevel: "complete",
    });
    expect(coverage.coverageLevel).toBe("complete");

    const dqNull = OcpDataQualitySchema.parse({
      sampleSize: 120,
      windowDays: 30,
      status: "sufficient",
      duplicateEventsCount: null,
      cwvAggregationKind: "weighted_daily_mean",
      blueprintCoverage: coverage,
      freshnessAgeMinutes: 45.5,
      metricPrecisionNotes: ["CWV values reflect weighted daily means rather than measured p75."],
    });
    expect(dqNull.duplicateEventsCount).toBeNull();
    expect(dqNull.cwvAggregationKind).toBe("weighted_daily_mean");
    expect(dqNull.blueprintCoverage?.pageCount).toBe(12);

    const dqDefault = OcpDataQualitySchema.parse({
      sampleSize: 10,
      windowDays: 7,
      status: "low_sample",
    });
    expect(dqDefault.duplicateEventsCount).toBeNull();

    const bundle = OcpIntelligenceContextBundleSchema.parse({
      schemaVersion: "2026-05",
      generatedAt: "2026-12-31T09:00:00.000Z",
      period: {
        from: "2026-12-01T00:00:00.000Z",
        to: "2026-12-31T00:00:00.000Z",
        windowDays: 30,
        sessions: 120,
        pageviews: 300,
        conversionIntents: 15,
        confirmedConversions: 4,
        avgActiveTimeMs: 31000,
        avgMaxScrollPct: 62,
        clientErrors: 1,
        lcpP75Ms: null,
        inpP75Ms: null,
        clsP75: null,
        lcpAvgMs: 2150,
        inpAvgMs: 135,
        clsAvg: 0.06,
        cwvAggregation: "weighted_daily_mean",
      },
      dataQuality: dqNull,
      deployments: [
        {
          deploymentId: "dep_1",
          firstSeenAt: "2026-12-15T00:00:00.000Z",
          lastSeenAt: "2026-12-31T00:00:00.000Z",
          sessions: 60,
          pageviews: 150,
          conversionIntents: 8,
          confirmedConversions: 2,
          conversionRatePct: 3.33,
          avgActiveTimeMs: 30000,
          avgMaxScrollPct: 60,
          clientErrors: 0,
          lcpP75Ms: null,
          inpP75Ms: null,
          clsP75: null,
          lcpAvgMs: 2050,
          inpAvgMs: 120,
          clsAvg: 0.05,
          cwvAggregation: "weighted_daily_mean",
        },
      ],
    });
    expect(bundle.period.lcpP75Ms).toBeNull();
    expect(bundle.period.lcpAvgMs).toBe(2150);
    expect(bundle.deployments[0]?.cwvAggregation).toBe("weighted_daily_mean");
  });

  it("validates Phase 05 signals, evidence records, and dismiss action reason refinement", () => {
    const evidence = OcpEvidenceRecordSchema.parse({
      id: "ev_1",
      kind: "verified_observation",
      metricKey: "funnel.demo.overall_cvr",
      label: "Demo funnel conversion rate",
      value: 2.1,
      baselineValue: 4.5,
      delta: -2.4,
      deltaPct: -53.3,
      unit: "pct",
      numerator: 5,
      denominator: 238,
      sampleSize: 238,
      baselineSampleSize: 260,
      aggregationKind: "rate",
      authority: "host_confirmed",
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-31T00:00:00.000Z",
    });

    const signal = OcpSignalRecordSchema.parse({
      id: "sig_1",
      orgId: "org_1",
      scopeKind: "website",
      scopeTargetId: "env_1",
      businessId: "biz_1",
      environmentId: "env_1",
      clusterId: null,
      signalCode: "funnel_cvr_drop",
      fingerprint: "org_1:env_1:funnel_cvr_drop:demo",
      evidenceHash: SAMPLE_HASH,
      category: "funnel_deterioration",
      direction: "negative",
      severity: "high",
      status: "new",
      priorityScore: 82,
      commercialRelevance: 90,
      confidence: 0.88,
      urgency: 75,
      estimatedImpact: 85,
      humanEffortRequired: 35,
      title: "Demo conversion dropped 53% vs baseline",
      summary: "Confirmed demo leads dropped from 4.5% to 2.1% over 30 days.",
      observationWindow: {
        from: "2026-12-01T00:00:00.000Z",
        to: "2026-12-31T00:00:00.000Z",
        windowDays: 30,
        baselineFrom: "2026-11-01T00:00:00.000Z",
        baselineTo: "2026-11-30T23:59:59.000Z",
        cadence: "statistical_performance",
      },
      evidence: [evidence],
      dataQuality: {
        sampleSize: 238,
        windowDays: 30,
        status: "sufficient",
        duplicateEventsCount: null,
      },
      groupId: null,
      isNewIssue: true,
      investigationEligible: true,
      system1Summary: { classification: "commercial_risk" },
      occurrenceCount: 1,
      materialChangeCount: 0,
      firstSeenAt: "2026-12-31T09:00:00.000Z",
      lastSeenAt: "2026-12-31T09:00:00.000Z",
      updatedAt: "2026-12-31T09:00:00.000Z",
    });
    expect(signal.status).toBe("new");
    expect(signal.system1Summary).toEqual({ classification: "commercial_risk" });

    // dismiss rejects missing, empty, whitespace-only, or short reason (< 3 chars).
    expect(OcpSignalActionInputSchema.safeParse({ action: "dismiss" }).success).toBe(false);
    expect(OcpSignalActionInputSchema.safeParse({ action: "dismiss", reason: "" }).success).toBe(false);
    expect(OcpSignalActionInputSchema.safeParse({ action: "dismiss", reason: "  ab  " }).success).toBe(false);
    expect(
      OcpSignalActionInputSchema.safeParse({ action: "dismiss", reason: "Known holiday dip" }).success,
    ).toBe(true);
    expect(OcpSignalActionInputSchema.safeParse({ action: "acknowledge" }).success).toBe(true);
    expect(
      OcpSignalActionInputSchema.safeParse({ action: "snooze", snoozeUntil: "2027-01-07T00:00:00.000Z" })
        .success,
    ).toBe(true);
  });

  it("validates System 1 assessments, epistemic constraints, priority adjustment bounds, and Phase 06 stubs", () => {
    const assessment = OcpSystem1AssessmentSchema.parse({
      provider: "jev",
      model: "jev-lite-v1",
      classification: "commercial_risk",
      commercialRelevanceScore: 88,
      commercialRelevanceRationale: "Primary demo funnel conversion declined with sufficient host-confirmed sample.",
      missingInformation: ["Recent paid campaign mix changes"],
      recommendedPriorityAdjustment: 10,
      relatedSignalIds: ["sig_2"],
      escalateToSystem2: true,
      escalationReason: "Material commercial drop warrants deeper root-cause analysis.",
      suggestedQuestions: ["Did form validation errors rise after the latest deployment?"],
      externalResearchUseful: false,
      briefSummary: "High-relevance commercial drop in the demo funnel.",
      tokensUsed: 640,
      estimatedCostMicroUsd: 320,
      cached: false,
      assessedAt: "2026-12-31T09:05:00.000Z",
    });
    expect(assessment.epistemicKind).toBe("model_interpretation");

    // epistemicKind cannot be spoofed as verified_observation.
    expect(
      OcpSystem1AssessmentSchema.safeParse({
        ...assessment,
        epistemicKind: "verified_observation",
      }).success,
    ).toBe(false);

    // recommendedPriorityAdjustment clamped to [-25, 25].
    expect(
      OcpSystem1AssessmentSchema.safeParse({
        ...assessment,
        recommendedPriorityAdjustment: 26,
      }).success,
    ).toBe(false);
    expect(
      OcpSystem1AssessmentSchema.safeParse({
        ...assessment,
        recommendedPriorityAdjustment: -26,
      }).success,
    ).toBe(false);

    const investigation = OcpInvestigationRecordSchema.parse({
      id: "inv_1",
      orgId: "org_1",
      triggeringSignalId: "sig_1",
      groupId: null,
      status: "ready_for_system2",
      priorityScore: 92,
      title: "Investigate demo conversion drop",
      summary: "Confirm whether deployment changes introduced form friction.",
      affectedBusinessIds: ["biz_1"],
      affectedWebsiteIds: ["env_1"],
      supportingMetrics: [],
      observationPeriod: {
        from: "2026-12-01T00:00:00.000Z",
        to: "2026-12-31T00:00:00.000Z",
        windowDays: 30,
        cadence: "statistical_performance",
      },
      relevantBlueprintContent: {
        routes: ["/", "/demo"],
        offers: ["pro-plan"],
        permittedChangeTargetIds: ["hero-headline"],
        blueprintHash: SAMPLE_HASH,
        coverageLevel: "complete",
      },
      relevantBusinessObjectives: ["Increase qualified demo requests"],
      dataLimitations: ["CWV uses weighted daily means"],
      relatedFindingIds: ["sig_2"],
      suggestedQuestions: ["Which form field shows the highest error spike?"],
      externalResearchUseful: true,
      externalResearchTopics: ["B2B SaaS demo form benchmarks"],
      system1Classification: "commercial_risk",
      createdAt: "2026-12-31T09:06:00.000Z",
      updatedAt: "2026-12-31T09:06:00.000Z",
    });
    expect(investigation.recommendedSystem2Provider).toBe("gemini");

    const sys2 = OcpSystem2RequestSchema.parse({
      investigationId: investigation.id,
      investigation,
      businessContext: null,
      blueprintSummary: null,
      researchEvidence: [
        {
          sourceUrl: "https://example.com/report",
          title: "Benchmark Report",
          snippet: "Median demo conversion ranges between 2% and 5%.",
          fetchedAt: "2026-12-31T09:07:00.000Z",
        },
      ],
    });
    expect(sys2.provider).toBe("gemini");

    const research = OcpExternalResearchQuerySchema.parse({
      query: "B2B SaaS demo conversion benchmark",
      topic: "conversion_rate",
    });
    expect(research.provider).toBe("tavily");
    expect(research.maxResults).toBe(5);
    expect(research.maxAgeHours).toBe(168);
  });

  it("validates business clusters, monitoring config, and attention digests", () => {
    const clusterInput = OcpBusinessClusterInputSchema.parse({
      name: "UK SaaS Cohort",
      slug: "uk-saas-cohort",
      criteria: {
        industries: ["B2B SaaS"],
        geographicMarkets: ["UK"],
      },
    });
    expect(clusterInput.minCohortSize).toBe(3);
    expect(clusterInput.enabled).toBe(true);

    const cluster = OcpBusinessClusterSchema.parse({
      ...clusterInput,
      id: "clu_1",
      orgId: "org_1",
      createdAt: "2026-12-31T09:00:00.000Z",
      updatedAt: "2026-12-31T09:00:00.000Z",
    });
    expect(cluster.slug).toBe("uk-saas-cohort");

    const config = OcpMonitoringConfigSchema.parse({
      scopeKind: "portfolio",
      scopeTargetId: "org_1",
      cadences: [
        {
          cadence: "realtime_reliability",
          intervalMinutes: 15,
          windowDays: 7,
        },
      ],
      notificationPolicy: {},
      budget: {},
    });
    expect(config.enabled).toBe(true);
    expect(config.cadences[0]?.minSampleSize).toBe(30);
    expect(config.notificationPolicy.urgentSeverityThreshold).toBe("high");
    expect(config.notificationPolicy.maxAlertsPerDay).toBe(10);
    expect(config.budget.dailyModelCallLimit).toBe(25);
    expect(config.budget.cacheTtlMinutes).toBe(360);

    const digest = OcpAttentionDigestSchema.parse({
      kind: "daily",
      orgId: "org_1",
      generatedAt: "2026-12-31T09:10:00.000Z",
      periodFrom: "2026-12-30T09:00:00.000Z",
      periodTo: "2026-12-31T09:00:00.000Z",
      totalBusinesses: 12,
      operatingNormallyCount: 9,
      requiringInvestigationCount: 2,
      urgentCount: 1,
      groupedIssueCount: 1,
      newSignalsCount: 3,
      ongoingSignalsCount: 2,
      resolvedSignalsCount: 1,
      topFindings: [
        {
          id: "sig_1",
          title: "Demo conversion dropped 53% vs baseline",
          severity: "high",
          priorityScore: 82,
          businessId: "biz_1",
          status: "new",
        },
      ],
      topGroups: [
        {
          id: "grp_1",
          title: "Shared mobile LCP regression",
          memberCount: 3,
          severity: "medium",
          priorityScore: 65,
        },
      ],
      dataQualityNotes: ["1 business has low sample size."],
      summaryText: "1 urgent issue and 2 businesses require investigation.",
    });
    expect(digest.kind).toBe("daily");
    expect(digest.topFindings).toHaveLength(1);
  });

  it("validates Phase 06 research taint enforcement and strictly non-secret provider policy", () => {
    const source = OcpResearchSourceItemSchema.parse({
      id: "src_1",
      url: "https://example.org/benchmark",
      domain: "example.org",
      title: "Demo Funnel Benchmark",
      snippet: "Median B2B SaaS demo form completion sits around 4%.",
      score: 0.87,
      sourceQualityScore: 0.82,
      retrievedAt: "2026-12-31T10:00:00.000Z",
      injectionFlags: [],
    });
    expect(source.taint).toBe("untrusted_external");
    expect(source.riskPenalty).toBe(0);

    // External research taint can never be upgraded to a trusted source.
    expect(
      OcpResearchSourceItemSchema.safeParse({
        ...source,
        taint: "trusted_internal",
      }).success,
    ).toBe(false);

    const record = OcpResearchRecordSchema.parse({
      id: "res_1",
      orgId: "org_1",
      businessId: "biz_1",
      investigationId: "inv_1",
      provider: "tavily",
      queryHash: SAMPLE_HASH,
      sanitizedQuery: "b2b saas demo conversion benchmark",
      topic: "general",
      searchDepth: "basic",
      sources: [source],
      cacheHit: false,
      latencyMs: 420,
      estimatedCostMicroUsd: 5000,
      expiresAt: "2027-01-03T10:00:00.000Z",
      createdAt: "2026-12-31T10:00:00.000Z",
    });
    expect(record.sources[0]?.taint).toBe("untrusted_external");

    const budget = OcpResearchBudgetConfigSchema.parse({});
    expect(budget.dailyRequestLimit).toBe(20);
    expect(budget.dailyCostMicroUsdLimit).toBe(200000);
    expect(budget.cacheTtlHours).toBe(72);
    expect(budget.maxResultsPerQuery).toBe(5);

    // Provider policy contains no secret fields and rejects extra apiKey.
    expect("apiKey" in OcpProviderPolicySchema.shape).toBe(false);
    const policy = OcpProviderPolicySchema.parse({
      provider: "gemini",
      mode: "mock",
      model: "gemini-2.5-pro",
      dailyCallLimit: 50,
      dailyTokenLimit: 500000,
      dailyCostMicroUsdLimit: 1000000,
      timeoutMs: 30000,
      cacheTtlMinutes: 360,
    });
    expect(policy.provider).toBe("gemini");
    expect(policy.mode).toBe("mock");
    expect(
      OcpProviderPolicySchema.safeParse({
        ...policy,
        apiKey: "sk-must-be-rejected",
      }).success,
    ).toBe(false);
    expect(
      OcpProviderPolicySchema.safeParse({
        ...policy,
        timeoutMs: 500,
      }).success,
    ).toBe(false);
  });

  it("validates System 2 result epistemicKind and requiresHumanApproval enforcement", () => {
    const validResult = OcpSystem2ResultSchema.parse({
      id: "s2_1",
      investigationId: "inv_1",
      orgId: "org_1",
      provider: "gemini",
      model: "gemini-2.5-pro",
      outcomeKind: "recommend_experiment",
      summary: "Form friction on mobile correlates with drop-off; test simplified form.",
      evidenceCitations: ["ev_1", "src_1"],
      hypotheses: ["Multi-step phone field triggers abandonment on mobile."],
      uncertaintyNotes: ["Cannot rule out seasonal paid traffic mix shift."],
      dataLimitations: ["CWV uses weighted daily means."],
      recommendations: [
        {
          id: "rec_1",
          title: "Test optional phone field on demo form",
          description: "Run an A/B test making the phone number optional.",
          hypothesis: "Reducing required fields increases confirmed demo leads.",
          actionType: "experiment_variation",
          proposedChangeTargetId: "demo-form",
          proposedPayload: { phoneRequired: false },
          expectedBenefit: "Higher form completion rate on mobile devices.",
          uncertainty: "Moderate risk of lower phone reachability for sales.",
          potentialDrawbacks: ["Fewer direct phone numbers collected."],
          successMetrics: ["funnel.demo.overall_cvr"],
          guardrailMetrics: ["sales.qualified_rate"],
          rollbackStrategy: "Revert phoneRequired flag to true.",
          evidenceCitations: ["ev_1"],
        },
      ],
      researchUsed: true,
      researchRecordIds: ["res_1"],
      tokensIn: 1800,
      tokensOut: 620,
      estimatedCostMicroUsd: 12500,
      latencyMs: 2450,
      cached: false,
      createdAt: "2026-12-31T10:05:00.000Z",
    });
    expect(validResult.epistemicKind).toBe("model_interpretation");
    expect(validResult.recommendations[0]?.requiresHumanApproval).toBe(true);

    // Reject spoofed epistemicKind.
    expect(
      OcpSystem2ResultSchema.safeParse({
        ...validResult,
        epistemicKind: "verified_observation",
      }).success,
    ).toBe(false);

    // Reject bypassing human approval.
    expect(
      OcpSystem2ResultSchema.safeParse({
        ...validResult,
        recommendations: [
          {
            ...validResult.recommendations[0]!,
            requiresHumanApproval: false,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("validates Phase 07 decision record 12 states, dismiss refinement, and execution receipts", () => {
    const expectedStatuses = [
      "draft",
      "awaiting_review",
      "approved",
      "dismissed",
      "deferred",
      "superseded",
      "scheduled",
      "executing",
      "completed",
      "failed",
      "rolled_back",
      "under_evaluation",
    ];
    expect(OcpDecisionStatusSchema.options).toEqual(expectedStatuses);

    const createInput = OcpDecisionCreateInputSchema.parse({
      businessId: "biz_1",
      environmentId: "env_1",
      investigationId: "inv_1",
      system2RunId: "s2_1",
      title: "Make phone optional on demo form",
      summary: "Controlled experiment removing mandatory phone validation.",
      actionType: "experiment_variation",
      targetId: "demo-form",
      proposedPayload: { phoneRequired: false },
      executionScope: "env_1:demo-form",
      requiredPermissions: ["decisions:approve"],
      evidenceCitations: ["ev_1"],
      hypothesis: "Removing mandatory phone field improves mobile completion.",
      expectedBenefit: "+10% to +20% relative lift in demo requests.",
      uncertainty: "Possible drop in outbound call connect rate.",
      potentialDrawbacks: ["Lower phone coverage."],
      baselineMetrics: { demo_cvr: 2.1, qualified_rate: null },
      successMetrics: ["demo_cvr"],
      guardrailMetrics: ["qualified_rate"],
      rollbackPolicy: {
        strategy: "Revert experiment flag to control.",
      },
      scheduledFor: null,
    });
    expect(createInput.rollbackPolicy.autoRollbackEnabled).toBe(false);
    expect(createInput.rollbackPolicy.maxErrorRateIncreasePct).toBeNull();

    for (const status of expectedStatuses) {
      const parsed = OcpDecisionRecordSchema.parse({
        ...createInput,
        id: "dec_1",
        orgId: "org_1",
        status,
        actionRevisionHash: SAMPLE_HASH,
        approvedRevisionHash: status === "approved" ? SAMPLE_HASH : null,
        approvedBy: status === "approved" ? "staff_1" : null,
        approvedAt: status === "approved" ? "2026-12-31T10:15:00.000Z" : null,
        approvalExpiresAt: null,
        supersededByDecisionId: null,
        auditLog: [
          {
            at: "2026-12-31T10:10:00.000Z",
            actorId: "staff_1",
            actorKind: "human",
            action: "create",
            fromStatus: null,
            toStatus: "draft",
          },
        ],
        createdAt: "2026-12-31T10:10:00.000Z",
        updatedAt: "2026-12-31T10:15:00.000Z",
      });
      expect(parsed.status).toBe(status);
    }

    // dismiss requires non-empty reason with trimmed length >= 3.
    expect(OcpDecisionActionInputSchema.safeParse({ action: "dismiss" }).success).toBe(false);
    expect(OcpDecisionActionInputSchema.safeParse({ action: "dismiss", reason: "" }).success).toBe(false);
    expect(OcpDecisionActionInputSchema.safeParse({ action: "dismiss", reason: "  no  " }).success).toBe(false);
    expect(
      OcpDecisionActionInputSchema.safeParse({ action: "dismiss", reason: "Conflicts with Q1 plan" })
        .success,
    ).toBe(true);
    expect(
      OcpDecisionActionInputSchema.safeParse({ action: "approve", approvalTtlHours: 72 }).success,
    ).toBe(true);

    const receipt = OcpExecutionReceiptSchema.parse({
      id: "rcpt_1",
      orgId: "org_1",
      decisionId: "dec_1",
      actionRevisionHash: SAMPLE_HASH,
      idempotencyKey: "dec_1:rev_1:simulated",
      actionType: "experiment_variation",
      adapterName: "simulated_experiment_adapter",
      executionMode: "simulated",
      status: "completed",
      preflightChecks: [
        { name: "revision_hash_match", passed: true, detail: "Matches approved hash." },
      ],
      resultSummary: "Simulated experiment variation applied.",
      rollbackSnapshot: { phoneRequired: true },
      errorMessage: null,
      executedBy: "staff_1",
      executedAt: "2026-12-31T10:20:00.000Z",
      rolledBackAt: null,
      rollbackReason: null,
    });
    expect(receipt.executionMode).toBe("simulated");
  });

  it("validates Phase 08 experiments, evaluations, learning memory, and simulation metrics", () => {
    // Barrel exports Phase 08 status enum while preserving blueprint status enum under alias.
    expect(OcpExperimentStatusSchema.options).toEqual([
      "draft",
      "running",
      "paused",
      "completed",
      "invalid_srm",
      "cancelled",
    ]);
    expect(OcpBlueprintExperimentStatusSchema.options).toEqual([
      "draft",
      "active",
      "paused",
      "completed",
    ]);

    const expInput = OcpExperimentCreateInputSchema.parse({
      businessId: "biz_1",
      environmentId: "env_1",
      decisionId: "dec_1",
      name: "Optional Phone Field Test",
      hypothesis: "Optional phone field lifts demo conversions.",
      treatmentVariants: ["optional_phone"],
      allocation: { control: 50, optional_phone: 50 },
      primaryMetric: "demo_cvr",
      guardrailMetrics: ["qualified_rate"],
      baselineMetrics: { demo_cvr: 2.1 },
    });
    expect(expInput.controlVariant).toBe("control");
    expect(expInput.minSamplePerVariant).toBe(100);
    expect(expInput.minDurationDays).toBe(7);
    expect(expInput.evaluationWindowDays).toBe(14);
    expect(expInput.alpha).toBe(0.05);

    const exp = OcpExperimentRecordSchema.parse({
      ...expInput,
      id: "exp_1",
      orgId: "org_1",
      status: "running",
      latestStats: {
        srmChiSquared: 0.42,
        srmPValue: 0.51,
        srmPassed: true,
        msprtLambda: 8.4,
        alwaysValidPValue: 0.03,
        controlRatePct: 2.1,
        treatmentRatePct: 3.4,
        relativeLiftPct: 61.9,
        ciLowPct: 5.2,
        ciHighPct: 118.6,
        controlExposures: 520,
        controlConversions: 11,
        treatmentExposures: 505,
        treatmentConversions: 17,
        sampleSufficient: true,
        durationSufficient: true,
        guardrailsBreached: [],
        verdict: "successful",
      },
      startedAt: "2026-12-17T00:00:00.000Z",
      endedAt: null,
      createdAt: "2026-12-16T00:00:00.000Z",
      updatedAt: "2026-12-31T00:00:00.000Z",
    });
    expect(exp.latestStats?.srmPassed).toBe(true);

    const evaluation = OcpOutcomeEvaluationSchema.parse({
      id: "eval_1",
      orgId: "org_1",
      businessId: "biz_1",
      decisionId: "dec_1",
      experimentId: "exp_1",
      windowDays: 14,
      methodology: "controlled_experiment",
      causalStrength: "causal_randomized",
      verdict: "successful",
      summary: "Randomized test showed statistically valid lift with no guardrail breach.",
      beforeMetrics: { demo_cvr: 2.1 },
      afterMetrics: { demo_cvr: 3.4 },
      deltas: { demo_cvr: 1.3 },
      stats: exp.latestStats,
      confoundNotes: [],
      delayedOutcomesPending: false,
      unexpectedNegativeEffects: [],
      reproducibleInputs: { alpha: 0.05, tau: 0.1 },
      evaluatedAt: "2026-12-31T10:30:00.000Z",
    });
    expect(evaluation.windowDays).toBe(14);
    expect(
      OcpOutcomeEvaluationSchema.safeParse({
        ...evaluation,
        windowDays: 21,
      }).success,
    ).toBe(false);

    const knowledge = OcpBusinessKnowledgeRecordSchema.parse({
      id: "know_1",
      orgId: "org_1",
      businessId: "biz_1",
      scope: "business",
      epistemicStatus: "verified_learning",
      title: "Optional phone field improves mobile demo conversions",
      summary: "Validated via 14-day controlled experiment with passing SRM.",
      hypothesis: exp.hypothesis,
      decisionId: "dec_1",
      evaluationId: "eval_1",
      evidenceQuality: "randomized_controlled_high",
      limitations: ["Tested on UK traffic only."],
      applicableIndustry: "B2B SaaS",
      applicableWorkflow: "demo_request_form",
      supersededByKnowledgeId: null,
      createdAt: "2026-12-31T10:35:00.000Z",
      updatedAt: "2026-12-31T10:35:00.000Z",
    });
    expect(knowledge.epistemicStatus).toBe("verified_learning");

    const sim = OcpSimulationMetricsSchema.parse({
      mode: "mock",
      businessesEvaluated: 12,
      heldOutCount: 3,
      checksRun: 48,
      truePositives: 10,
      falsePositives: 1,
      trueNegatives: 35,
      falseNegatives: 2,
      precision: 0.909,
      recall: 0.833,
      escalationsTriggered: 6,
      unnecessaryInvestigations: 1,
      humanReviewItems: 4,
      adversarialCasesRun: 10,
      adversarialPassed: 10,
      securityViolations: 0,
      totalLatencyMs: 3200,
      totalModelCalls: 14,
      totalTokens: 18400,
      estimatedCostMicroUsd: 42000,
    });
    expect(sim.securityViolations).toBe(0);
  });
});
