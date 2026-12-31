# HyperLynx OCP — Phase 05 Development Report

**Branch (`HyperLynx-Tavelle`):** `ocp/phase-05-system1-attention` (from Phase 04 checkpoint `a77766f`)
**Production status:** No production D1 migrations, deployments, data writes, credential rotations, or remote pushes performed.
**Model routing:** System 1 = **Jev** (with mock & deterministic fallback); System 2 (Phase 06 interface only) = **Gemini**; External research (Phase 06 interface only) = **Tavily**.

---

## 1. Architectural Changes

```mermaid
flowchart TB
  subgraph Inputs["Aggregated Context (Zero Raw Logs / Zero PII)"]
    B["getIntelligenceContextBundle\n(duplicateEventsCount: null · weighted_daily_mean CWV · blueprintCoverage)"]
  end

  subgraph Engine["@hyperlynx/ocp-host@0.5.0"]
    DET["detectors.ts\n12 generic signal detectors"]
    PORT["portfolio.ts\nSingle-org cluster & portfolio engine"]
    S1["system1.ts\nJev adapter · mock · rules fallback · cache · budgets"]
    ATT["attention.ts\nDeduplication · grouping · suppression · snooze · dismiss · reopen · digests"]
    INV["investigation.ts\nPhase 06-ready investigation queue"]
    SCH["scheduler.ts\nDeduplicated jobs · checkpoint recovery · bounded concurrency · backoff"]
  end

  subgraph Host["Tavelle (D1 Migration 0041 + Cron + 17 API Routes)"]
    DB["8 additive tables (clusters, configs, signals, groups, investigations, jobs, cache, usage)"]
    CC["Tavelle Command Centre (/app/org/command)\nPortfolio · Findings · Investigations · Jobs & Budgets · Configuration"]
  end

  subgraph P6["Phase 06 Interfaces Only (Not Executed)"]
    G["System 2: Gemini (OcpSystem2Provider)"]
    T["External Research: Tavily (OcpExternalResearchProvider)"]
  end

  B --> DET --> S1 --> ATT --> INV
  B --> PORT --> ATT
  SCH --> DET
  SCH --> PORT
  SCH --> DB
  ATT --> CC
  INV -.queued for Phase 06.-> G
  INV -.optional topics.-> T
```

---

## 2. Six-Agent Implementation Summary

| Agent | Role | Key Deliverables |
| --- | --- | --- |
| **Agent 01** | Signal & System 1 Contracts | `@hyperlynx/ocp-contracts@0.5.0`, protocol `2026-05` (keeping `2026-03` default), `signals.ts`, `system1.ts`, Phase 04 metric-honesty fixes (`duplicateEventsCount: null`, `weighted_daily_mean`, `blueprintCoverage`) |
| **Agent 02** | Detectors & Portfolio Engine | `detectors.ts` (12 generic detectors), `portfolio.ts` (single-org cohorts, `minCohortSize: 3`, zero PII), `phase6-interfaces.ts`, metric-honesty upgrades in `analytics-v2.ts` & `intelligence-retrieval.ts` |
| **Agent 03** | Migration, Storage, Jev & Attention | Additive migration `0041` (8 new tables), `0.5.0` bumps, 23 D1 & memory adapter methods, **Jev** `system1.ts` provider + cache/budget/fallback, `attention.ts`, `investigation.ts`, `JEV_*` env vars |
| **Agent 04** | Scheduler, Cron & API | `scheduler.ts`, `host.signals`/`host.investigations`/`host.monitoring`, 17 `/api/ocp/v1/*` routes with `org:manage` / `finance:manage` / `allowedBusinessIds`, `processOcpMonitoringCron` wired into `scheduled()` |
| **Agent 05** | Command Centre UI | `/app/org/command` with 5 modular tabs (`Portfolio`, `Findings & Groups`, `Investigation Queue`, `Jobs & Budgets`, `Configuration`), `SignalEvidenceDrawer` with epistemic pills & Jev/Fallback card |
| **Agent 06** | Reference Portfolio, 50-Biz Benchmark & E2E | `reference-fixtures.ts` (HyperLynx, Dispatch Sites, Husky Tech, synthetic prospective CheapGeek + 50-business generator), 13-scenario `phase5-signals.test.ts`, D1/Hono `ocp-phase5-system1-command-centre.test.ts`, `0.5.0` standalone Step 9 verification |

---

## 3. Measured Workload & Inference Benchmark (50-Business Synthetic Portfolio)

Deterministic synthetic portfolio across 3 industry clusters (`local_repair`, `agency_services`, `b2b_software`):
- **38 stable businesses** → emitted **0 signals**, **0 model calls**
- **6 businesses sharing a JS error spike** → collapsed into **1 reliability `OcpSignalGroup`**
- **3 low-traffic / partial-Blueprint businesses** → **0 traffic/funnel/reliability alarms** (low-severity `data_quality` gaps only, deterministically skipped)
- **3 distinct business-specific issues** (funnel drop, form abandon spike, positive traffic surge)

| Metric | First Run | Immediate Repeat (Cached) Run |
| --- | ---: | ---: |
| `totalBusinesses` | `50` | `50` |
| `checksRun` | `604` | `604` |
| `rawSignalsDetected` | `14` | `14` |
| `signalsNew` / `signalsOngoing` | `14` / `0` | `0` / `14` |
| `groupsCreated` | `3` | `3` |
| `investigationsPrepared` | `8` | `8` |
| `modelCalls` (Jev mock @ 180 tok / 90 µUSD) | **`9`** (1.49% of checks) | **`0`** |
| `cacheHits` | `0` | **`9`** |
| `deterministicSkips` | `5` | `5` |
| `fallbackCalls` / `budgetBlockedCalls` | `0` / `0` | `0` / `0` |
| `tokensUsed` | `1,620` | **`0`** |
| `estimatedCostMicroUsd` | `810` (\$0.00081) | **`0`** (\$0.00000) |
| `reviewWorthyFindings` | **`9`** (98.5% compression vs 604 checks) | `9` (already tracked) |

---

## 4. `0.5.0` Package & Protocol Inventory

| Package | Version | Tarball (`dist/ocp-packages/`) | Size | SRI (`sha256-...`) |
| --- | --- | --- | ---: | --- |
| `@hyperlynx/ocp-contracts` | `0.5.0` | `hyperlynx-ocp-contracts-0.5.0.tgz` | `46095` B | `sha256-dGivGrtcWITAs2HtUOpshUrbxU4KzsO9Mtz2+Rgf59A=` |
| `@hyperlynx/ocp-web` | `0.5.0` | `hyperlynx-ocp-web-0.5.0.tgz` | `39707` B | `sha256-tJOlBzboIo/25SnuwsEpKTY7M9o5jaCpdSUGX9uz/3A=` |
| `@hyperlynx/ocp-host` | `0.5.0` | `hyperlynx-ocp-host-0.5.0.tgz` | `133577` B | `sha256-xCUS889UmYEv+ahO7aF5tj8wdgTiIZxRxmzl7TUa1SI=` |

---

## 5. Complete Verification Matrix

| Target | Commands | Outcome |
| --- | --- | --- |
| **Monorepo Build & Typecheck** | `pnpm build` (7/7), `pnpm typecheck` (7/7) | **PASSED** (exit 0; pre-existing Zod/Rollup comments, chunk-size advisory, Wrangler multi-env dry-run warning) |
| **`@hyperlynx/ocp-contracts`** | `pnpm test` | **PASSED** — 1/1 file, **16/16 passed** |
| **`@hyperlynx/ocp-web`** | `pnpm test` + browser-bundle audit | **PASSED** — 6/6 files, **25/25 passed** (0 expected fails; zero `node:*` / `./blueprint` in 8 browser entrypoints) |
| **`@hyperlynx/ocp-host`** | `pnpm test` | **PASSED** — 3/3 files, **22/22 passed** (incl. 13/13 `phase5-signals.test.ts` + 50-business benchmark) |
| **`@tavelle/contracts`** | `pnpm test` | **PASSED** — 3/3 files, **13/13 passed** |
| **`@tavelle/api`** | `pnpm test` (incl. `ocp-phase5-system1-command-centre.test.ts`) | **PASSED** — 38/38 files, **292 passed \| 10 non-OCP expected fail (302)** |
| **Standalone 3-Package E2E** | `pnpm ocp:verify-packages` | **PASSED** — all 3 `0.5.0` tarballs, zero forbidden imports, Phase 03 + Phase 04 + Phase 05 Reference Host + Synthetic Website **9-step lifecycle PASSED** |

---

## 6. Outstanding Limitations & Tracked Security Items

1. **Blueprint section coverage on Husky Tech & Dispatch Sites:** Both currently declare 2 sections across 12–28 pages. System 1 accurately flags them as `coverageLevel: "partial"` (`instrumentation_gap`) instead of drawing false conclusions; expanding declarative `data-ocp-section` markers in a future website pass will raise coverage to `complete`.
2. **Duplicate drop counts & CWV percentiles:** Daily rollups do not yet persist raw duplicate drop counters (`duplicateEventsCount: null`) or percentile histograms (`lcpP75Ms: null`; weighted daily means are explicitly labeled `weighted_daily_mean`).
3. **Production deployment pending:** Migrations `0039`, `0040`, and `0041` (all purely additive) plus Worker/Web deployments and `JEV_*` secrets have not been applied to production.
4. **Tracked out-of-scope expected failures (unchanged):** 10 non-OCP Tavelle findings (`HLX-SEC-001` x2, `005`, `006` x2, `002`, `012`, `013` x2, `014`) and 3 Husky site-specific findings (`HLX-SEC-009`, `015`, `011`).

---

## 7. Production Rollout & Rollback Plan

**Rollout (separate approved step — NOT executed):**
1. Apply additive D1 migrations (`0039` + `0040` + `0041`): `pnpm db:migrate:production`.
2. Optionally configure Worker secrets `JEV_API_URL`, `JEV_API_KEY`, `JEV_MODEL`, `JEV_TIMEOUT_MS` (if omitted, System 1 runs safely in deterministic fallback mode).
3. Deploy Tavelle API & Web: `pnpm deploy:production`.
4. Smoke-test `/api/health`, `/api/ocp/v1/command-centre`, `POST /api/ocp/v1/monitoring/run`, and `/app/org/command`.

**Rollback:** Revert Wrangler Worker to previous version (`8666c0c1-7111-41fc-9bc2-b8067fa6cc5c`); migrations `0039`–`0041` are purely additive.

---

## 8. Phase 06 Integration Interfaces (System 2 Gemini + Tavily Research)

- **Queue source:** `GET /api/ocp/v1/investigations?status=ready_for_system2` returns `OcpInvestigationRecord` items with `supportingMetrics`, `relevantBlueprintContent`, `relevantBusinessObjectives`, `dataLimitations`, `suggestedQuestions`, `externalResearchUseful`, `externalResearchTopics`, and `recommendedSystem2Provider: "gemini"`.
- **Contracts:** `OcpExternalResearchQuerySchema` & `OcpSystem2RequestSchema` (`@hyperlynx/ocp-contracts/system1`).
- **Provider interfaces:** `OcpExternalResearchProvider` (`tavily`) & `OcpSystem2Provider` (`gemini`) (`@hyperlynx/ocp-host/src/signals/phase6-interfaces.ts`), locking `epistemicKind: "model_interpretation"` and `requiresHumanApproval: true` on all recommended actions.
- **Recommended Phase 06 prerequisite:** Resolve `HLX-SEC-012` / `HLX-SEC-013` privacy approval gates in Tavelle before enabling Phase 07 experiment/publishing proposals.
