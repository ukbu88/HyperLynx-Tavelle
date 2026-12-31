# HyperLynx OCP — Development Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 00 | Existing architecture & integration audit | Complete |
| 01 | Canonical contracts, protocol versioning, `HLX-SEC-010`, `HLX-SEC-011`, unified attribution, generic intents, reproducible packaging | Complete |
| 02 | Extract `@hyperlynx/ocp-host` runtime & migrate HyperLynx, Dispatch Sites, and Husky Tech to `0.3.0` | Planned |
| 03 | Extend handshake with versioned, content-hashed Site Blueprints | Planned |
| 04 | Unified cross-site analytics & commercial attribution funnels | Planned |
| 05 | System 1 signal detection & deterministic statistical triage | Planned |
| 06 | External research (e.g. Tavily) with caching & System 2 contextual reasoning | Planned |
| 07 | Structured decision proposals, human approvals & controlled experiments | Planned |
| 08 | Outcome measurement & persistent business learning memory | Planned |

## Phase 02 Readiness (Next)

1. Extract storage-agnostic host interfaces (`OcpHostStorage`, `OcpHandshakeHandler`, `OcpIngestHandler`, `OcpAttributionRecorder`) into `@hyperlynx/ocp-host` with Tavelle's D1 implementation as the first adapter.
2. Migrate Husky Tech Repairs: switch to `@hyperlynx/ocp-web@0.3.0`, raise `createTavelleLeadSync` timeout from `5000ms` to `12000–15000ms`, replace local `sanitizeOcpAttribution` duplicate with `@hyperlynx/ocp-web/attribution`, and retire legacy `/api/collect/:key` browser conversion beacons.
3. Migrate HyperLynx Website to `@hyperlynx/ocp-web@0.3.0` (nonce handshakes + `appVersion` in attribution).
4. Onboard Dispatch Sites onto OCP alongside its existing GA4 integration.
5. Prepare optional generic content-publishing adapter alongside `2026-01` repair-case compatibility.
