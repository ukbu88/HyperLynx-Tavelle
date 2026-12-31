# HyperLynx OCP — Contracts & Versioning

## Version Taxonomy

OCP deliberately distinguishes four independent version concepts:

| Identifier | Example | Meaning |
| --- | --- | --- |
| `protocolVersion` | `"2026-03"` | Wire protocol compatibility era for handshake & telemetry (`"2026-01"` for publishing connector). |
| `packageVersion` | `"0.3.0"` | SemVer release of `@hyperlynx/ocp-contracts` or `@hyperlynx/ocp-web`. |
| `appVersion` | `"2.4.0"` | Deployed release version of the connected website or application. |
| `deploymentId` / `gitSha` | `"dep_..."` / `"abc1234"` | Concrete deployment marker recorded in `ocp_deployments` and linked to attribution rows. |

## Supported Versions

- **Telemetry & Handshake Protocol:** `OCP_SUPPORTED_PROTOCOL_VERSIONS = ["2026-03"]`
- **Event Batch Schema Versions:** `OCP_SUPPORTED_EVENT_SCHEMA_VERSIONS = ["2026-03", "2026-03.1"]`
- **Publishing Connector Protocol:** `OCP_SUPPORTED_PUBLISHING_PROTOCOL_VERSIONS = ["2026-01"]`

Unsupported protocol or schema versions fail fast with structured HTTP `400` responses:

```json
{
  "ok": false,
  "error": "unsupported_protocol_version",
  "message": "Unsupported OCP protocol version \"2024-01\".",
  "supportedProtocolVersions": ["2026-03"]
}
```

## Client Compatibility Matrix

| Client / Payload | Protocol | Status | Notes |
| --- | --- | --- | --- |
| `@hyperlynx/ocp-web@0.1.0` | `2026-03` | Compatible | No nonce or experiments; protected against replay via signature-digest ledger. |
| `@hyperlynx/ocp-web@0.2.0` | `2026-03` / `2026-03.1` | Compatible | Supports `experiments`, `custom_event`, `media_progress`. Replays rejected (`409`). |
| `@hyperlynx/ocp-web@0.3.0` | `2026-03` | Current | Adds body-signed `nonce`, `appVersion`/`deploymentId` in attribution, generic intents, blocks reserved conversion names client-side. |
| Publishing Connector `2026-01` | `2026-01` | Compatible | Re-exported under legacy names from `@tavelle/contracts`; canonical definitions live in `@hyperlynx/ocp-contracts/publishing`. |

## Deliberate Security Behaviour Changes in Phase 01

1. **Public `conversion_confirmed` rejection (`HLX-SEC-010`):** Public `POST /api/ocp/v1/events/:ingestKey` now returns HTTP `400` (`error: "unauthorised_event_type"`) if any event has `type: "conversion_confirmed"` or uses a reserved conversion-impersonating `custom_event` / `conversion_intent` name.
2. **Legacy `/api/collect/:key` downgrade:** Unauthenticated browser beacons (`booking_submitted`, `enquiry_submitted`) still write to legacy `website_events` for compatibility, but mirror into OCP as `conversion_intent` (`form_submit_attempt`) rather than `conversion_confirmed`.
3. **Handshake replay rejection (`HLX-SEC-011`):** Replaying an identical signed `POST /api/ocp/v1/handshake` request (or reusing a `nonce`) within the replay window now returns HTTP `409` (`error: "handshake_replay_detected"`). Freshly signed retries for unchanged deployments continue returning HTTP `200` with `deploymentRecorded: false`.
4. **Environment credential scope binding:** Per-environment `ocp_hs_*` secrets are rejected with HTTP `403` (`error: "environment_scope_mismatch"`) if used to handshake for a different `appId` or `environment`.

## Forward-Compatible Extension Points

- `HyperlynxAppManifestSchema.extensions` — reserved optional object for Phase 03 Site Blueprints and site-specific metadata without breaking manifest v1.
- `HyperlynxAppManifestSchema.intents` — optional site-declared custom intents mapped to canonical `OcpIntentCategory` values.
- `OcpHandshakeResponseSchema.unsupportedCapabilities` — allows hosts to acknowledge supported capabilities while reporting unknown future ones cleanly.
- `publishing.content` capability — canonical generic publishing capability; `publishing.repair_cases` remains marked `status: "legacy_alias"`.

## Canonical Subpath Exports (`@hyperlynx/ocp-contracts`)

- `@hyperlynx/ocp-contracts` (root barrel)
- `@hyperlynx/ocp-contracts/versioning`
- `@hyperlynx/ocp-contracts/capabilities`
- `@hyperlynx/ocp-contracts/intents`
- `@hyperlynx/ocp-contracts/manifest`
- `@hyperlynx/ocp-contracts/events`
- `@hyperlynx/ocp-contracts/publishing`
