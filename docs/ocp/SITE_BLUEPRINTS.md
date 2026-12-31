# HyperLynx OCP — Site Blueprints (Phase 03)

**Site Blueprints** give OCP hosts a versioned, content-hashed, machine-readable map of what a website actually deploys — its routes, rendering modes, metadata, headings, sections, declarative interactions, form field identifiers, declared conversion funnels, offers, design constraints, permitted change targets, and active experiments.

## Authority Boundary

| Authoritative Owner | Data |
| --- | --- |
| **Website (build-time Blueprint)** | Deployed route tree, headings, sections, CTAs, form IDs & field names (never values), technical metadata, word counts, design constraints, permitted change targets (`requiresHumanApproval: true`), declared funnels, and offer summaries. |
| **OCP Host / Tavelle (runtime Business Context)** | Commercial objectives, target audiences, offerings & margin notes, primary/secondary conversions, success metrics, geographic markets, competitor references, brand/messaging principles, CRM leads, pipeline stages, bookings, won customers, and revenue. |

## Build-Time Extraction & Deterministic Hashing

- Implemented in **`@hyperlynx/ocp-web/blueprint`** (strictly Node-only build-time entrypoint; never imported by browser bundles).
- Supports programmatic construction (`createSiteBlueprint`) for any framework (Astro, SvelteKit, custom) and automatic Next.js App Router extraction (`extractNextAppBlueprint`).
- Hashing uses recursive sorted-key `canonicalJsonStringify` + SHA-256 (`64`-char hex).
- `contentHash` excludes `contentHash` itself and `generator.extractedAt`, so rebuilding unchanged source code yields the **exact same SHA-256 hash**.
- `permittedChangeTargets` enforce `requiresHumanApproval: true` at schema level.

## Hash-First Authenticated Handshake Flow

```mermaid
sequenceDiagram
  participant CI as Website Deploy / CI
  participant H as OCP Host (/api/ocp/v1/handshake)
  participant DB as ocp_blueprints / ocp_deployments

  CI->>H: Signed HMAC handshake #1 (nonce A, blueprintHash only)
  H->>DB: Lookup (environment_id, content_hash)
  alt Hash already stored
    H-->>CI: 200 { blueprintStatus: "unchanged", blueprintId, deploymentRecorded }
  else Hash unknown
    H-->>CI: 200 { blueprintStatus: "needed", deploymentRecorded: true }
    CI->>H: Freshly signed HMAC handshake #2 (nonce B, blueprintHash + full blueprint)
    H->>H: Verify SHA-256(canonical(blueprint)) === contentHash
    H->>DB: Insert deduplicated ocp_blueprints row & link ocp_deployments
    H-->>CI: 200 { blueprintStatus: "stored", blueprintId, deploymentRecorded: false }
  end
```

- Preserves `HLX-SEC-011` replay protection (fresh `nonce` + `timestamp` on handshake #2).
- `blueprint` is excluded from `manifestHash`, so the 2-step handshake never creates duplicate `ocp_deployments` rows.
- Invalid or tampered `contentHash` payloads are rejected with HTTP `400`.

## Reference Website Blueprint Summaries (Phase 03/04 Verification)

All three websites run `npm run ocp:blueprint` (`scripts/ocp-blueprint.mjs`) merging `ocp.blueprint.config.json` with automatic Next.js App Router extraction into `.ocp/blueprint.json`:

| Website | `appId` | `contentHash` | Pages | Sections | Interactions | Funnels | Offers | Consent Mode | Sample Routes |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| **HyperLynx** | `hyperlynx-web` | `af7125235a2cf90da9824c93038225e5d4b3f1c230520d7cd7ffcbb16f6a9e5d` | 13 | 10 | 7 | 2 | 3 | `notice_opt_out` | `/`, `/approach`, `/company`, `/contact`, `/products` |
| **Husky Tech Repairs** | `husky-tech-repairs` | `dcf7cf587b7817e614acbd13fdd9be0283e56e705cca4be89312d32c2d5c39da` | 28 | 2 | 2 | 2 | 3 | `notice_opt_out` | `/`, `/about`, `/book`, `/book/done`, `/motherboard-repair` |
| **Dispatch Sites** | `dispatch-sites` | `6e9f251b62703811875f84065baf557daabbd630d48cb638f7a421fbadcf3a1e` | 12 | 2 | 7 | 2 | 3 | `explicit_opt_in` | `/`, `/about`, `/book`, `/portfolio`, `/services` |

### Funnel Step Matching Caveat
In `packages/ocp-host/src/funnels.ts`, `conversion_confirmed` funnel steps match host-confirmed `leadAttributions` when `match.value` is `"*"`, `"any"`, `"lead"`, `"conversion_confirmed"`, a path pattern (e.g. `"/book"`), or `sourceChannel`. All three reference site configs use `"conversion_confirmed"`.

## Host APIs

- `GET /api/ocp/v1/blueprints?environmentId=&limit=` — list historical releases for the active business/environment.
- `GET /api/ocp/v1/blueprints/:id` — full Blueprint detail including compact `summary` and deterministic `diffFromPrevious` (added/removed/changed pages, sections, interactions, and funnels).
