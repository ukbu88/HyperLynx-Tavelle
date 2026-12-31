# HyperLynx OCP — Development Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 00 | Existing architecture & integration audit | Complete |
| 01 | Canonical contracts, protocol versioning, `HLX-SEC-010`, `HLX-SEC-011`, unified attribution, generic intents, reproducible packaging | Complete (local) |
| 02A | Extract `@hyperlynx/ocp-host`, refactor Tavelle behind adapters, attribution retry recovery, `HLX-SEC-006` registry scoping | Complete (local) |
| 02B | Standardise `@hyperlynx/ocp-web@0.3.0` (`HLX-PRIV-002`/`006`, `./leads`, `useOcpConsent`), 3-package pack/verify, migrate HyperLynx, Husky Tech (worktree), and Dispatch Sites | Complete (local) |
| 03 | Extend handshake with versioned, content-hashed Site Blueprints | Complete (local — `27e8e37`) |
| 04 | Unified cross-site analytics, commercial attribution funnels, business context, Tavelle 12-view workspace & Phase 05 retrieval bundle | Complete (local — `a77766f`) |
| 05 | System 1 (Jev), deterministic signal engine, single-org portfolio intelligence, attention management, investigation queue & Command Centre | Complete (local) |
| 06 | External research (Tavily) with caching & System 2 (Gemini) contextual reasoning | Next (not started) |
| 07 | Structured decision proposals, human approvals & controlled experiments | Planned |
| 08 | Outcome measurement & persistent business learning memory | Planned |

## Outstanding Tavelle-Specific Expected Failures (10 remaining, out of OCP core scope)

See [`PHASE_02_DEVELOPMENT_REPORT.md`](./PHASE_02_DEVELOPMENT_REPORT.md) Section 4 for the complete inventory of all 13 Phase 01 expected failures (3 resolved in Phase 02; 10 tracked non-OCP Tavelle security items).
