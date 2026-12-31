import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HYPERLYNX_CAPABILITIES,
  HyperlynxAppManifestSchema,
  OCP_CONTRACTS_PACKAGE_VERSION,
  OCP_EVENT_SCHEMA_VERSION,
  OCP_PROTOCOL_VERSION,
  OCP_PUBLISHING_PROTOCOL_VERSION,
  OcpAttributionSnapshotSchema,
  OcpEventBatchInputSchema,
  OcpHandshakeInputSchema,
  OcpLegacyConnectorPublishPayloadSchema,
  OcpPublicEventBatchInputSchema,
  OcpPublishContentPayloadSchema,
  isReservedConversionCustomEventName,
  isSupportedEventSchemaVersion,
  isSupportedProtocolVersion,
  negotiateCapabilities,
  resolveIntentCategory,
} from "./index.js";

const fixturesDir = resolve(process.cwd(), "../../apps/api/test/fixtures/ocp");

describe("@hyperlynx/ocp-contracts 0.3.0", () => {
  it("defines unique canonical capabilities including generic publishing.content", () => {
    const keys = HYPERLYNX_CAPABILITIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("observability.traffic");
    expect(keys).toContain("observability.heatmaps");
    expect(keys).toContain("attribution.outcomes");
    expect(keys).toContain("publishing.content");
    expect(keys).toContain("publishing.repair_cases");
    expect(OCP_CONTRACTS_PACKAGE_VERSION).toBe("0.3.0");
  });

  it("handles protocol versioning and capability negotiation", () => {
    expect(isSupportedProtocolVersion(OCP_PROTOCOL_VERSION)).toBe(true);
    expect(isSupportedProtocolVersion("2024-01")).toBe(false);
    expect(isSupportedEventSchemaVersion("2026-03")).toBe(true);
    expect(isSupportedEventSchemaVersion("2026-03.1")).toBe(true);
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
});
