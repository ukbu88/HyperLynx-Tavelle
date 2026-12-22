import { describe, expect, it } from "vitest";
import {
  HYPERLYNX_CAPABILITIES,
  HyperlynxAppManifestSchema,
  OCP_EVENT_SCHEMA_VERSION,
  OCP_PROTOCOL_VERSION,
  OcpEventBatchInputSchema,
  OcpHandshakeInputSchema,
} from "./index.js";

describe("@hyperlynx/ocp-contracts", () => {
  it("defines unique canonical capabilities across control, telemetry, and internal planes", () => {
    const keys = HYPERLYNX_CAPABILITIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("observability.traffic");
    expect(keys).toContain("observability.heatmaps");
    expect(keys).toContain("attribution.outcomes");
    expect(keys).toContain("publishing.repair_cases");
  });

  it("validates app manifests and handshake payloads", () => {
    const manifest = HyperlynxAppManifestSchema.parse({
      manifestVersion: "1",
      appId: "cheapgeek-demo",
      name: "CheapGeek Demo",
      platform: "ocp",
      kind: "website",
      appVersion: "1.0.0",
      protocolVersion: OCP_PROTOCOL_VERSION,
      sdk: { name: "@hyperlynx/ocp-web", version: "0.1.0" },
      capabilities: ["observability.traffic", "observability.engagement"],
      rules: ["No fingerprinting", "Site works when OCP is offline"],
    });
    expect(manifest.privacy.consentMode).toBe("notice_opt_out");

    const hs = OcpHandshakeInputSchema.parse({
      appId: "cheapgeek-demo",
      name: "CheapGeek Demo",
      origin: "https://cheapgeek.example.com",
      capabilities: ["observability.traffic"],
    });
    expect(hs.protocolVersion).toBe(OCP_PROTOCOL_VERSION);
  });

  it("validates batched events covering traffic, engagement, heatmaps, conversions, and health", () => {
    const batch = OcpEventBatchInputSchema.parse({
      schemaVersion: OCP_EVENT_SCHEMA_VERSION,
      sessionId: "sess_1234567890",
      deviceCategory: "mobile",
      browserFamily: "Safari",
      viewportBucket: "xs",
      events: [
        {
          eventId: "evt_pageview_1",
          type: "pageview",
          path: "/repair/ipods",
          referrer: "https://chatgpt.com/c/abc",
          utm: { source: "chatgpt", medium: "ai" },
        },
        {
          eventId: "evt_scroll_1",
          type: "scroll_milestone",
          path: "/repair/ipods",
          depthPct: 50,
        },
        {
          eventId: "evt_section_1",
          type: "section_engagement",
          path: "/repair/ipods",
          sectionId: "ipod-generations",
          activeViewMs: 6400,
        },
        {
          eventId: "evt_click_1",
          type: "interaction_click",
          path: "/repair/ipods",
          sectionId: "hero",
          semanticTarget: "cta-book",
          gridX: 25,
          gridY: 12,
          isInteractive: true,
          frustration: false,
        },
        {
          eventId: "evt_intent_1",
          type: "conversion_intent",
          path: "/repair/ipods",
          intent: "booking_click",
          label: "Start a repair",
        },
        {
          eventId: "evt_vital_1",
          type: "web_vital",
          path: "/repair/ipods",
          metric: "LCP",
          value: 1450,
          rating: "good",
        },
        {
          eventId: "evt_err_1",
          type: "client_error",
          path: "/repair/ipods",
          errorKind: "js_error",
          message: "TypeError: undefined",
        },
      ],
    });
    expect(batch.events).toHaveLength(7);
  });

  it("rejects empty batches and malformed session IDs", () => {
    expect(
      OcpEventBatchInputSchema.safeParse({ sessionId: "bad", events: [] }).success,
    ).toBe(false);
  });
});
