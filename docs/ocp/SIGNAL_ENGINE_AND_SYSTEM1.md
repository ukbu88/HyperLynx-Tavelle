# HyperLynx OCP — Signal Engine & System 1 (Phase 05)

Phase 05 introduces deterministic signal detection, single-organisation cluster & portfolio intelligence, and a model-independent **System 1** triage layer (configured with **Jev** as the primary provider, plus a deterministic mock adapter and zero-cost rules fallback).

## 1. Epistemic Distinction & Evidence Model

Every finding separates facts from interpretations via `OcpEvidenceKind`:
- `verified_observation` — directly counted/observed event or host-confirmed record.
- `statistical_relationship` — derived rate, period-over-period delta, or cohort comparison.
- `hypothesis` — testable explanation awaiting deeper analysis.
- `model_interpretation` — locked literal `epistemicKind` for **every** System 1 assessment (`OcpSystem1AssessmentSchema`).

Every `OcpEvidenceRecord` carries exact `numerator`, `denominator`, `sampleSize`, `baselineSampleSize`, `aggregationKind` (`exact_count`, `rate`, `weighted_daily_mean`, `measured_percentile`, `median`, `unavailable`), `authority`, and `windowStart`/`windowEnd`.

### Phase 04 Metric-Honesty Fixes
- `dataQuality.duplicateEventsCount` is now `number | null` (honest `null` when unavailable — never fabricated `0`).
- Daily CWV rollups populate `lcpAvgMs`/`inpAvgMs`/`clsAvg` with `cwvAggregation: "weighted_daily_mean"` and leave `lcpP75Ms`/`inpP75Ms`/`clsP75` as `null` so averages are never misrepresented as measured percentiles.
- `dataQuality.blueprintCoverage` explicitly flags `complete` / `partial` / `minimal` / `missing` (e.g. Husky Tech and Dispatch Sites declaring 2 sections across 12–28 pages are classified `partial`).

## 2. Deterministic Signal Detectors (`@hyperlynx/ocp-host/src/signals/detectors.ts`)

12 industry-independent detectors run **before** any model is invoked:
1. `reliability` — JS error / failed request spikes and stale/offline freshness checks.
2. `technical_performance` — weighted daily mean LCP/INP/CLS regressions (never labeled p75).
3. `funnel_deterioration` — Blueprint/configured funnel step drop-offs gated by `minSampleSize`.
4. `form_friction` — high abandon or validation-error rates citing field IDs only (zero values).
5. `interaction_anomaly` — high-impression CTA low CTR.
6. `traffic_acquisition` — positive and negative period-over-period shifts (suppressed below `minSampleSize`).
7. `content_opportunity` — high-traffic/high-scroll pages with low intent/conversion capture (`direction: "positive"`).
8. `lead_quality` — qualified-lead rate and median response-time shifts (`host_confirmed`).
9. `commercial_outcome` — confirmed conversion / won-deal trends (revenue gated).
10. `deployment_regression` — release-over-release conversion drops, error spikes, or CWV regressions.
11. `experiment_performance` — sufficient-sample experiment variant lifts/drops.
12. `instrumentation_gap` — missing capabilities, `partial`/`minimal`/`missing` Blueprint coverage, or stale data.

## 3. Single-Organisation Portfolio & Cluster Intelligence (`portfolio.ts`)

- Four monitoring scopes: `website`, `business`, `cluster`, `portfolio`.
- Clusters match businesses by `industries`, `geographicMarkets`, `businessModels`, `managedServices`, `tags`, or explicit `businessIds`.
- Strictly scoped to a single `orgId` and caller's `allowedBusinessIds` — zero cross-org aggregation, zero customer-level PII.
- Uses normalised rates (`errorRatePer100Sessions`, `conversionRatePct`, `formAbandonRatePct`, `sessionsPct` delta) and enforces `minCohortSize` (default `3`).
- `groupSharedBusinessSignals` collapses 2+ businesses sharing the same `signalCode` & `category` into one `OcpSignalGroup`.

## 4. Model-Independent System 1 (`system1.ts`)

- **Primary provider:** **Jev** (`createJevSystem1Provider`, configured via `JEV_API_URL`, `JEV_API_KEY`, `JEV_MODEL`, `JEV_TIMEOUT_MS`). Supports OpenAI-compatible `/chat/completions` JSON mode or direct JSON POST with strict untrusted-data framing.
- **Test provider:** `createMockSystem1Provider` (zero external credentials required).
- **Fallback:** `runDeterministicSystem1Fallback` (zero-cost rules triage when Jev is unconfigured, times out, fails, returns invalid schema output, or budget is exhausted).
- **Guardrails:** Cache-first (`ocp_system1_cache` keyed by `(orgId, evidenceHash, provider, model)`), daily budget enforcement (`dailyModelCallLimit`, `dailyTokenLimit`, `dailyCostMicroUsdLimit`), strict Zod validation locking `epistemicKind: "model_interpretation"`, priority adjustment clamped `-25..+25`. Models never calculate authoritative metrics, override permissions, publish changes, or approve actions.

## 5. Phase 06 Interfaces (Stubs Only — Not Executed in Phase 05)

- **System 2 (`gemini`):** `OcpSystem2RequestSchema` and `OcpSystem2Provider` interface (`src/signals/phase6-interfaces.ts`).
- **External Research (`tavily`):** `OcpExternalResearchQuerySchema` and `OcpExternalResearchProvider` interface.
