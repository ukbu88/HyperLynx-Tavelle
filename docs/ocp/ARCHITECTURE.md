# HyperLynx OCP — Platform Architecture

The **Operations & Content Platform (OCP)** is reusable, framework-independent infrastructure connecting websites and applications with business management systems. Tavelle is the **first reference host application**; HyperLynx, Dispatch Sites, and Husky Tech Repairs are the **first three reference websites**.

## Layered Package Architecture

```mermaid
flowchart TB
  subgraph Sites["Reference Websites & Future Sites"]
    HLX["HyperLynx (B2B Enterprise)"]
    DSP["Dispatch Sites (Services · GA4 retained)"]
    HUS["Husky Tech Repairs (Local Consumer)"]
    SYN["Synthetic SaaS / Future 4th Site"]
  end

  WEB["@hyperlynx/ocp-web (0.6.0)\nZero-dep browser SDK · Phase 04 telemetry · attribution · leads · React hooks · Next proxy · Node blueprint generator & HMAC handshake"]
  CON["@hyperlynx/ocp-contracts (0.6.0)\nCanonical Zod schemas · protocol 2026-03/04/05/06 · blueprints · events · context · analytics · signals · research · decisions · experiments"]
  HOST["@hyperlynx/ocp-host (0.6.0)\nHandshake · blueprints · ingestion · analytics · 12 detectors · Jev System 1 · Tavily quarantine · Gemini System 2 · 12-state decisions · mSPRT/SRM · knowledge · simulation"]

  subgraph Hosts["OCP Host Applications"]
    TAV["Tavelle (D1 + CRM Outcomes Adapters)"]
    REF["Reference Host (In-Memory Adapter)"]
  end

  Sites --> WEB
  WEB -.wire protocol 2026-03.-> CON
  Sites -.manifest & payloads.-> CON
  HOST --> CON
  TAV --> HOST
  REF --> HOST
```

## Responsibilities

| Layer | Responsibility | Must NOT Contain |
| --- | --- | --- |
| `@hyperlynx/ocp-contracts` | Canonical protocol schemas, version checks, capability registry, event authority split, intent categories, attribution snapshots, publishing payloads (`2026-01` & generic) | Tavelle CRM schemas, database bindings, vertical-specific assumptions |
| `@hyperlynx/ocp-web` | Browser-safe cookieless SDK, consent/GPC gating (with in-memory fallback), DOM auto-tracking, attribution sanitiser, lead sync helper (`./leads`), React hooks (`./react`), Next.js proxy helper (`./next`), Node HMAC handshake client (`./handshake`) | Runtime dependencies, `node:*` imports in browser entrypoints, hardcoded site origins |
| `@hyperlynx/ocp-host` | Storage- and framework-independent host runtime for handshake verification, atomic replay defense, event ingestion, intent/page/section/AI/heatmap rollups, honest-null attribution, and signed publishing dispatch | `@tavelle/*`, Drizzle, Hono, Cloudflare Workers bindings, repair-shop domain logic |
| Tavelle *(reference host)* | Multi-tenant CRM, pipelines, billing, approvals, staff auth/RBAC, AI assistant UX, `createD1OcpStorageAdapter`, `createTavelleOutcomesAdapter`, and Tavelle-specific `getContentPerformance` | Duplicated OCP wire contract or core runtime definitions |

## Architectural Decision Records (ADRs)

### ADR-001: Canonical Contracts Package (`@hyperlynx/ocp-contracts`)
`@hyperlynx/ocp-contracts` is the single authoritative source of truth for OCP wire definitions. `@tavelle/contracts` imports and re-exports OCP attribution and legacy `2026-01` publishing schemas rather than duplicating them.

### ADR-002: Explicit Event Authority Boundaries (`HLX-SEC-010`)
Public ingestion uses `OcpPublicEventBatchInputSchema` (write-only `ocp_pub_*`, strictly excludes `conversion_confirmed` and reserved conversion-impersonating names). Host-confirmed outcomes require internal `authority: "host_confirmed"`.

### ADR-003: Atomic Signature + Nonce Handshake Replay Protection (`HLX-SEC-011`)
Enforces ±5m timestamp skew, signature-digest + optional body-signed nonce atomic replay blocking (`409`), `ocp_hs_*` scope binding (`403`), and nonce-excluded `manifestHash` deployment idempotency (`200`, `deploymentRecorded: false`).

### ADR-004: Honest-Null Attribution & Retry-Safe Recovery
Removed hardcoded `"/book"` defaults. `POST /api/inbound/leads/:token` invokes `recordLeadAttribution()` on **both** fresh leads and `made.duplicate` retries (plus `waitUntil`), so interrupted partial failures heal on retry with **zero duplicate CRM records** and never rely on background execution alone.

### ADR-005: Adapter-Isolated Host Runtime (`@hyperlynx/ocp-host`)
Extracted OCP host logic behind typed adapters (`OcpStorageAdapter`, `OcpSecretManager`, `OcpCommercialOutcomesAdapter`, `OcpClock`, `OcpIdGenerator`, `OcpJourneyRouteConfig`) and proved independence via `createMemoryOcpHost` running outside the monorepo against `@hyperlynx/ocp-web`.

### ADR-006: Zero-Dependency Browser SDK & Reproducible Tarballs
All three platform packages (`ocp-contracts`, `ocp-web`, `ocp-host`) are built and packed via `pnpm pack` with resolved versions, SHA-256 SRI digests, zero forbidden references, and external standalone verification.
