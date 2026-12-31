# HyperLynx OCP — Platform Architecture

The **Operations & Content Platform (OCP)** is reusable, framework-independent infrastructure connecting websites and applications with business management systems. Tavelle is the **first reference host application**; HyperLynx, Dispatch Sites, and Husky Tech Repairs are the **first three reference websites**.

## Layered Package Architecture

```mermaid
flowchart TB
  subgraph Sites["Reference Websites & Future Sites"]
    HLX["HyperLynx (B2B Enterprise)"]
    DSP["Dispatch Sites (Services)"]
    HUS["Husky Tech Repairs (Local Consumer)"]
    SYN["Synthetic SaaS / Future Sites"]
  end

  WEB["@hyperlynx/ocp-web (0.3.0)\nZero-dependency browser SDK · attribution · Next proxy · Node HMAC handshake"]
  CON["@hyperlynx/ocp-contracts (0.3.0)\nCanonical Zod schemas · versioning · capabilities · intents · events · publishing"]
  HOST["@hyperlynx/ocp-host (Planned — Phase 02)\nHandshake · replay ledger · ingestion · rollups · attribution · intelligence seams"]

  subgraph Hosts["OCP Host Applications"]
    TAV["Tavelle (Reference Host)"]
    FUT["Future CRM / Enterprise Host"]
  end

  Sites --> WEB
  WEB -.wire protocol 2026-03.-> CON
  Sites -.manifest & payloads.-> CON
  HOST --> CON
  TAV --> HOST
  FUT --> HOST
```

## Responsibilities

| Layer | Responsibility | Must NOT Contain |
| --- | --- | --- |
| `@hyperlynx/ocp-contracts` | Canonical protocol schemas, version checks, capability registry, event authority split, intent categories, attribution snapshots, publishing payloads (`2026-01` & generic) | Tavelle CRM schemas, database bindings, vertical-specific assumptions |
| `@hyperlynx/ocp-web` | Browser-safe cookieless SDK, consent/GPC gating, DOM auto-tracking, attribution sanitiser, Next.js proxy helper, Node HMAC handshake client | Runtime dependencies, `node:*` imports in browser entrypoints, hardcoded site origins |
| `@hyperlynx/ocp-host` *(Phase 02 seam)* | Storage-agnostic host runtime for handshake verification, atomic replay defense, event ingestion, intent/page/section rollups, and attribution correlation | Tavelle UI, customer portal, repair-shop domain logic |
| Tavelle *(reference host)* | Multi-tenant CRM, pipelines, billing, approvals, staff auth/RBAC, AI assistant UX, and Cloudflare D1 storage adapter | Duplicated OCP wire contract definitions |

## Phase 02 Extraction Seams

Within `apps/api/src/ocp/`, Phase 01 establishes clean boundaries ready to extract into `@hyperlynx/ocp-host`:

- `apps/api/src/ocp/ingest/classify.ts` — pure acquisition classification, path/PII sanitisation, origin guard.
- `apps/api/src/ocp/ingest/service.ts` — authority-enforced batch ingestion, deduplication, daily/monthly rollups.
- `apps/api/src/ocp/registry/service.ts` — HMAC handshake authentication, atomic replay ledger, deployment idempotency, registry snapshots, architecture graph.
- `apps/api/src/ocp/observability/attribution.ts` — honest-null attribution correlation, experiment/release persistence, host-confirmed conversion emission.
- `apps/api/src/ocp/observability/service.ts` — read-side overview, intent categories, journeys, heatmaps, attribution/experiment outcome summaries.

## Architectural Decision Records (ADRs)

### ADR-001: Canonical Contracts Package (`@hyperlynx/ocp-contracts`)
- **Decision:** Keep `@hyperlynx/ocp-contracts` as the single authoritative source of truth for OCP wire definitions. `@tavelle/contracts` imports and re-exports OCP attribution and legacy `2026-01` publishing schemas rather than duplicating them.
- **Rationale:** Eliminates contract drift (such as `LeadCreateInputSchema` silently stripping `experiments`) while preserving acyclic dependencies (`@hyperlynx/ocp-contracts` → `@tavelle/contracts` → apps).

### ADR-002: Explicit Event Authority Boundaries (`HLX-SEC-010`)
- **Decision:** Split ingestion validation into `OcpPublicEventBatchInputSchema` (browser-observed, write-only `ocp_pub_*`, strictly excludes `conversion_confirmed` and reserved conversion-impersonating custom/intent names) and `OcpEventBatchInputSchema` (internal/host-confirmed). Enforce the same boundary as defense-in-depth inside `ingestOcpEventBatch`.
- **Rationale:** Public keys are embedded in client HTML/JS and must never forge commercial conversions or pollute trusted metrics.

### ADR-003: Atomic Signature + Nonce Handshake Replay Protection (`HLX-SEC-011`)
- **Decision:** Enforce a 5-minute timestamp skew window and record replay keys atomically (`INSERT ... ON CONFLICT DO NOTHING RETURNING`) in `ocp_handshake_replays` before mutating state. Track signature digests for all clients (protecting nonce-less `0.1.0`/`0.2.0` clients) plus optional body-signed nonces (`x-tavelle-nonce` === `payload.nonce`). Exclude volatile nonces from `manifestHash`.
- **Rationale:** Blocks replay attacks while keeping freshly signed retries for unchanged deployments idempotent (`deploymentRecorded: false`).

### ADR-004: Honest-Null Attribution & `waitUntil` Durability
- **Decision:** Never fabricate missing `entryPath` or `conversionPath` (removed hardcoded `"/book"` default). Register `recordLeadAttribution` with Cloudflare `executionCtx.waitUntil` before awaiting on `POST /api/inbound/leads/:token`.
- **Rationale:** Production forensics showed client 5s timeouts canceled synchronous attribution persistence after `addLead()` committed CRM records.

### ADR-005: Zero-Dependency Browser SDK & Reproducible Tarballs
- **Decision:** Keep `@hyperlynx/ocp-web` zero-runtime-dependency (no dependency on `@hyperlynx/ocp-contracts` or `zod` in browser bundles). Distribute `@hyperlynx/ocp-contracts` and `@hyperlynx/ocp-web` as reproducible tarballs with SHA-256 checksums, verified outside the monorepo against a synthetic host and website.
- **Rationale:** Minimal website bundle impact and proven independence from Tavelle and Husky Tech.
