# HyperLynx OCP — Development Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 00 | Existing architecture & integration audit | Complete |
| 01 | Canonical contracts, protocol versioning, `HLX-SEC-010`, `HLX-SEC-011`, unified attribution, generic intents, reproducible packaging | Complete (local) |
| 02A | Extract `@hyperlynx/ocp-host`, refactor Tavelle behind adapters, attribution retry recovery, `HLX-SEC-006` registry scoping | Complete (local) |
| 02B | Standardise `@hyperlynx/ocp-web@0.3.0` (`HLX-PRIV-002`/`006`, `./leads`, `useOcpConsent`), 3-package pack/verify, migrate HyperLynx, Husky Tech (worktree), and Dispatch Sites | Complete (local) |
| 03 | Extend handshake with versioned, content-hashed Site Blueprints | Complete (local — `27e8e37`) |
| 04 | Unified cross-site analytics, commercial attribution funnels, business context, Tavelle 12-view workspace & Phase 05 retrieval bundle | Complete (local — `a77766f`) |
| 05 | System 1 (Jev), deterministic signal engine, single-org portfolio intelligence, attention management, investigation queue & Command Centre | Complete (local — `9fd651c`) |
| 06 | External research (Tavily quarantine + shared cache) & System 2 (Gemini `AQ.*`/Developer API) contextual reasoning | Complete (local — `3be2d25`) |
| 07 | Governed decision management (12-state, SHA-256 approval binding) & safe action adapters (`dry_run`/`simulated`) | Complete (local — `0b23b6d`) |
| 08 | SRM/mSPRT experiments, causal vs observational evaluation, persistent business learning, 7-tab Command Centre, simulation & 16 adversarial cases | Complete (local) |
| 09 | Independent System Validation (10k Monte Carlo stats + always-valid CI fix, 78-business mock vs live Jev/Tavily/Gemini, 250×90 longitudinal workload, 104 adversarial + 3 live injection probes, Husky 90d replay, 7 blind evaluators) | Complete (local — [`PHASE_09_VALIDATION_REPORT.md`](./PHASE_09_VALIDATION_REPORT.md)) |
| 10 | Pre-Production Hardening & Rollout (Husky/Dispatch `0.6.0` + 8-section Blueprints, 13 tracked non-OCP security items, `tau`/Jev calibration, paid provider tiers, D1 `0039`–`0042` rollout) | Planned |

## Outstanding Tavelle-Specific Expected Failures (10 remaining, out of OCP core scope)

See [`PHASE_02_DEVELOPMENT_REPORT.md`](./PHASE_02_DEVELOPMENT_REPORT.md) Section 4 for the complete inventory of all 13 Phase 01 expected failures (3 resolved in Phase 02; 10 tracked non-OCP Tavelle security items).
