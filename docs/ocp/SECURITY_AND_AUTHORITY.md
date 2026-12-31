# HyperLynx OCP — Security & Event Authority

## Trust Levels & Event Authority

Every OCP event carries an explicit authority level recorded in `ocp_events_raw.event_authority`:

| Authority | Trust Level | Credential / Source | Permitted Events |
| --- | --- | --- | --- |
| `browser_observed` | `untrusted_public` | Write-only `ocp_pub_*` ingest key | Pageviews, scroll, section engagement, clicks, intents (non-reserved), benign custom events, media progress, web vitals, sanitised errors, browser AI agent detections |
| `server_observed` | `authenticated_server` | Authenticated website server integration | Server-side AI crawler/agent logs and server-observed telemetry |
| `host_confirmed` | `authoritative_host` | Internal host code after persisting a CRM/business record | `conversion_confirmed` (`enquiry_submitted`, `booking_submitted`, `confirmed_booking`, `lead_created`, `conversion_completed`, `deal_won`) |

## Reserved Conversion Event Guard (`HLX-SEC-010`)

To prevent untrusted browsers from spoofing conversion metrics via `custom_event` or `conversion_intent`, `isReservedConversionCustomEventName()` blocks names such as:

- `conversion_confirmed`, `confirmed_conversion`, `confirmed_booking`, `booking_confirmed`, `booking_submitted`
- `enquiry_confirmed`, `enquiry_submitted`, `lead_confirmed`, `lead_created`, `deal_won`, `revenue_recorded`, `payment_confirmed`
- Any identifier prefixed with `ocp.conversion.`, `ocp_conversion_`, `conversion.`, or `conversion_confirmed`

Enforcement occurs at **three layers**:
1. Client-side drop in `@hyperlynx/ocp-web` (`trackEvent`, `trackIntent`, `data-ocp-intent`).
2. Route-level schema validation in `POST /api/ocp/v1/events/:ingestKey` returning HTTP `400` (`unauthorised_event_type`).
3. Defense-in-depth inside `ingestOcpEventBatch()` — `ocpSessions.converted`, `ocpDailyPageMetrics.enquiries`, and `ocpDailyPageMetrics.bookings` only mutate when `authority === "host_confirmed"`.

## Handshake Authentication & Replay Protection (`HLX-SEC-011`)

`POST /api/ocp/v1/handshake` enforces:

1. **Protocol negotiation:** Rejects mismatched `x-tavelle-protocol-version` header vs payload or unsupported versions with HTTP `400` (`unsupported_protocol_version`).
2. **Timestamp skew check:** Requires `x-tavelle-timestamp` within ±5 minutes of host clock (`401 handshake_timestamp_expired`).
3. **HMAC-SHA256 verification:** Constant-time comparison against `${timestamp}.${rawBody}` using either a per-environment `ocp_hs_*` secret or a legacy `website_connections` secret.
4. **Scope binding:** Per-environment `ocp_hs_*` credentials are strictly bound to their `(appId, environment)` (`403 environment_scope_mismatch`).
5. **Atomic replay ledger:** `ocp_handshake_replays` uses `INSERT ... ON CONFLICT DO NOTHING RETURNING` BEFORE mutating `ocp_environments` or `ocp_deployments`:
   - Signature key: `sig:${sha256(credentialScope + ":" + timestamp + ":" + signature)}` (protects legacy nonce-less clients).
   - Nonce key (when supplied): `nonce:${sha256(credentialScope + ":" + nonce)}` (requires `x-tavelle-nonce === payload.nonce` so the nonce is covered by HMAC).
   - Concurrent identical requests result in exactly one `200` and `N-1` `409` (`handshake_replay_detected`) responses.
6. **TTL & pruning:** Replay entries expire after 10 minutes and are purged by `pruneExpiredHandshakeReplays()` inside the Worker Cron handler.

## Replay Protection vs Deployment Idempotency

| Scenario | Result | DB Mutation |
| --- | --- | --- |
| Exact replay of signed request (same timestamp & signature) | `409 handshake_replay_detected` | None |
| Fresh timestamp, reused `nonce` | `409 handshake_replay_detected` | None |
| Freshly signed retry (new timestamp + new nonce/sig), unchanged version/SHA/manifest | `200`, `deploymentRecorded: false` | Updates `lastHandshakeAt` only; no duplicate `ocp_deployments` row |
| Freshly signed deploy with new `appVersion`, `gitSha`, or manifest | `200`, `deploymentRecorded: true` | Appends 1 `ocp_deployments` row |

## Tenant & Environment Isolation

- All reads, rollups, purges, and attribution records filter by `(orgId, businessId)` and (where applicable) `environmentId`.
- Public `ocp_pub_*` keys are write-only and return HTTP `401` on control-plane, registry, observability, and CRM endpoints.
- Production environments with `strictOrigin = true` drop `localhost` and mismatched-origin browser batches cleanly with HTTP `202` (`dropReason: "origin_mismatch"`).
