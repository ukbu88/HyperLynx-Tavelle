# HyperLynx OCP — Monitoring Policies, Attention Management & Command Centre (Phase 05)

> **System 1 manages the workload of the intelligence system, while the attention-management layer manages your workload.**

## 1. Monitoring Cadences

| Cadence | Purpose | Typical Detectors |
| --- | --- | --- |
| `realtime_reliability` | Fast failure/outage detection | `reliability`, stale `instrumentation_gap` |
| `periodic_operational` | Day-to-day operational checks | `reliability`, `form_friction`, `interaction_anomaly`, `instrumentation_gap` |
| `statistical_performance` | Full statistical analysis | All performance, funnel, form, traffic, content, deployment & experiment detectors |
| `commercial_outcome` | Downstream CRM outcome trends | `lead_quality`, `commercial_outcome` |
| `portfolio_trend` | Cluster & portfolio pattern detection | `evaluatePortfolioAndClusters`, `groupSharedBusinessSignals` |

Default thresholds (`DEFAULT_DETECTOR_THRESHOLDS` / `OcpMonitoringConfig`): `minSampleSize = 30`, `effectSizePct = 20`, `maxFreshnessMinutes = 1440`, `cooldownMinutes = 240`, `suppressInsufficientEvidence = true`.

## 2. Background Scheduling, Budgets & Recovery (`scheduler.ts`)

- **Job deduplication:** Atomic `claimOrCreateMonitoringJob(dedupeKey)` prevents overlapping concurrent sweeps (`status: "skipped_duplicate"`). Manual triggers with `force: true` append a unique suffix.
- **Checkpoint recovery:** Completed `businessIds` are persisted to `checkpoint_json` after each business so retried jobs resume without repeating finished work.
- **Retry & backoff:** Failed jobs mark `status: "retrying"` with `nextRetryAt = now + 2^attempts * 60s` until `maxAttempts`, then `"failed"`.
- **Bounded concurrency:** Capped at `Math.min(maxConcurrency, 20)` (default `4`).
- **Cost accounting:** `ocp_inference_usage_daily` tracks `modelCalls`, `cacheHits`, `deterministicSkips`, `fallbackCalls`, `budgetBlockedCalls`, `tokensUsed`, and `estimatedCostMicroUsd`. Low/info non-eligible signals bypass System 1 completely (`deterministicSkips`).

## 3. Attention Management Lifecycle (`attention.ts`)

- **Priority score (`0–100`):** Deterministic blend of `commercialRelevance` (30%), `confidence` (15%), `urgency` (25%), `estimatedImpact` (25%), inverse `humanEffortRequired` (5%), plus clamped System 1 adjustment (`-25..+25`).
- **Deduplication (`new` vs `ongoing`):** Repeated identical fingerprints increment `occurrenceCount` and flip `isNewIssue: false` without recreating alerts.
- **Automatic reopening:** A `resolved`, `dismissed`, or `suppressed` signal whose `evidenceHash` changes materially automatically reopens (`status: "reopened"`, `materialChangeCount++`).
- **Actions:** `acknowledge`, `snooze` (auto-reopens after `snoozeUntil`), `dismiss` (**requires `reason.trim().length >= 3`**), `resolve`, `reopen`, `suppress`.
- **Digests:** `GET /api/ocp/v1/monitoring/digest?kind=daily|weekly` generates permission-scoped summaries.

## 4. Investigation Queue (Phase 06 Handoff)

`prepareInvestigationRecord` persists `OcpInvestigationRecord` items in `ocp_investigations` with:
- Triggering signal / group ID & priority score
- Affected business & website IDs
- Supporting metrics & observation period
- Compact Blueprint routes, offers, `permittedChangeTargetIds`, `blueprintHash`, `coverageLevel`
- Relevant business objectives & explicit `dataLimitations`
- Suggested investigation questions
- `externalResearchUseful` & `externalResearchTopics` (**not executed in Phase 05**)
- `recommendedSystem2Provider: "gemini"` (**not executed in Phase 05**)

## 5. Tavelle Command Centre (`/app/org/command`)

Five calm, management-by-exception tabs:
1. **Portfolio** — Health strip, urgent findings, grouped cross-business issues, emerging trends, clickable business directory (`openBusiness(id)` → `/app/website`).
2. **Findings & Groups** — Filterable signals + grouped issues opening `SignalEvidenceDrawer` (epistemic pills, exact denominators, `aggregationKind`, Jev/Fallback card, lifecycle actions).
3. **Investigation Queue** — Structured Phase 06-ready briefs with manager status controls.
4. **Jobs & Budgets** — Daily/Weekly digest toggle, inference budget meters, background job log.
5. **Configuration** — Monitoring cadences, notification policy, inference budgets, and Business Cluster CRUD (`org:manage` required for writes).
