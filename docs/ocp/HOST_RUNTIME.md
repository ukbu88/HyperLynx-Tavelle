# HyperLynx OCP — Host Runtime (`@hyperlynx/ocp-host`)

`@hyperlynx/ocp-host` is the storage- and framework-independent host runtime for HyperLynx OCP. Tavelle is its first production consumer; any CRM, ERP, or custom business backend can adopt OCP by implementing the same small set of typed adapters.

## Dependencies

- Runtime: `@hyperlynx/ocp-contracts` (`0.6.0`) only.
- Platform APIs: standard Web Crypto (`crypto.subtle`) and `fetch`.
- Forbidden dependencies: zero `@tavelle/*`, `drizzle-orm`, `hono`, Cloudflare Workers bindings, or vertical/repair-shop assumptions.

## Public API (`createOcpHost(deps)`)

| Namespace / Method | Responsibility |
| --- | --- |
| `host.handshake(headers, rawBody, payload)` | Protocol negotiation (`2026-03`/`2026-04`), ±5m timestamp check, optional body-signed nonce, `ocp_hs_*` scope binding, atomic replay ledger, deployment idempotency, hash-first Site Blueprint exchange. |
| `host.blueprints.*` | `list`, `get` (with `diffFromPrevious`), `latest`, `diff`, `store` (SHA-256 verified, deduplicated per environment). |
| `host.context.*` | `get` (env override with business-wide fallback), `upsert` (`OcpBusinessContextInputSchema`). |
| `host.validatePublicEventBatch(body)` | Enforces `OcpPublicEventBatchInputSchema`, rejects unsupported schema versions & forged conversions (`HLX-SEC-010`). |
| `host.ingestEvents(env, batch, originHost, opts)` | Origin guard, authority defense-in-depth, deduplication, `isLate` tracking (`>5m`), PII redaction, session `deploymentId` & `eventsSummaryJson`, page/section/intent/custom/AI-agent/heatmap/form/CTA/media/navigation rollups. |
| `host.recordAttribution(input)` | Idempotent on `(orgId, businessId, externalReference)` — safe to call on duplicate lead webhook retries to heal interrupted partial failures without duplicating CRM records. |
| `host.anonymiseSubjectAttribution(scope, subjectId)` | Unlinks personal subject IDs on erasure while preserving anonymous aggregate metrics. |
| `host.environments.*` | `list`, `create`, `rotateIngestKey`, `disableIngestKey`, `rotateHandshakeSecret`, `disableHandshakeSecret`, `update`, `purgeData`. |
| `host.registry.snapshot(opts)` / `.graph(opts)` | Machine-readable registry and architecture graph scoped by `orgId` and optional `allowedBusinessIds` (`HLX-SEC-006`). |
| `host.analytics.*` | Legacy `overview`, `journeys`, `heatmaps`, `attribution`, `health`, `aiAgents`, `eventsAndReleases` plus Phase 04 `funnels`, `formFriction`, `interactions`, `media`, `pagesAndSections`, `deployments`, `experiments`, `commercial`. |
| `host.intelligence.bundle(scope, filters, policy)` | Compact, deterministic Phase 05-ready retrieval payload (period deltas, data quality, funnels, Blueprint summary, business context, finance-gated outcomes; zero raw events). |
| `host.publishing.dispatch(opts)` | Signed HMAC-SHA256 content publish/update/unpublish dispatcher with bounded retry/backoff and HTTP `413` fast-fail. |
| `host.maintenance.*` | `pruneExpiredRawEvents(now?)`, `pruneExpiredHandshakeReplays(now?)`. |

## Adapter Interfaces (`@hyperlynx/ocp-host/adapters`)

| Adapter | Purpose | Reference Implementation |
| --- | --- | --- |
| `OcpStorageAdapter` | Environments, credentials, atomic replay reservation, deployments, raw events, sessions, rollups, attributions, packages | `apps/api/src/ocp/adapter/d1-storage.ts` (Tavelle D1) · `createInMemoryOcpStorage()` (reference host) |
| `OcpSecretManager` | Encrypt/decrypt per-environment handshake secrets and connector credentials | `createAesGcmSecretManager(keyMaterial)` |
| `OcpCommercialOutcomesAdapter` | Joins OCP attributions with host-native deal status, value, response time, and linked record counts | `createTavelleOutcomesAdapter(db)` · `createInMemoryOutcomesAdapter()` |
| `OcpClock` / `OcpIdGenerator` | Deterministic clock and ID/token generation | `defaultOcpClock`, `defaultOcpIdGenerator` |
| `OcpJourneyRouteConfig` | Configured `contentPrefixes` and `conversionPaths` (removes hardcoded vertical paths from core) | Passed per host via `createOcpHost({ journeyRoutes })` |
| `OcpBackgroundScheduler` / `OcpNotificationAdapter` | Optional host hooks for deferred work and notifications | Optional |

## Adding a Fourth Website

1. Install `@hyperlynx/ocp-web@0.3.0` (vendored tarball from `dist/ocp-packages/`).
2. Add `hyperlynx.manifest.json` declaring `appId`, `capabilities`, `intents`, and `privacy` (`consentMode`, `excludePaths`).
3. Mount `OcpTracker` (`@hyperlynx/ocp-web/react`) and optional `createOcpNextProxy` (`@hyperlynx/ocp-web/next`).
4. Send form leads via `sendOcpLead` (`@hyperlynx/ocp-web/leads`) with a stable `externalId` and `getAttributionSnapshot()`.
5. Run `sendOcpHandshakeFromManifest` (`@hyperlynx/ocp-web/handshake`) on deploy.

**Zero changes are required in `@hyperlynx/ocp-contracts`, `@hyperlynx/ocp-web`, or `@hyperlynx/ocp-host`.**
