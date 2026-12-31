# HyperLynx OCP — Unified Analytics, Attribution & Intelligence Retrieval (Phase 04)

Phase 04 standardises high-signal, privacy-safe telemetry, deterministic analytics processing, configurable Blueprint-driven funnels, enriched commercial attribution, host-managed Business Context, and compact intelligence-ready retrieval interfaces for Phase 05+.

## 1. High-Signal Telemetry (`@hyperlynx/ocp-web@0.4.0`)

| Event Type | Authority | Data Captured | Privacy / Safety Guardrail |
| --- | --- | --- | --- |
| `pageview`, `session_end`, `scroll_milestone`, `section_engagement` | `browser_observed` | Path, referrer host, whitelisted UTMs, scroll depth, visibility-aware active view time | Cookieless per-site session storage, GPC respected, excluded paths enforced |
| `cta_impression` | `browser_observed` | `targetId`, `sectionId`, `label`, `intent` | Fired once per target per pageview via `IntersectionObserver` (`>= 50%`) |
| `interaction_click` | `browser_observed` | Semantic target, section, normalised grid coordinates, frustration/non-interactive flags | Zero screenshots, zero DOM recordings |
| `navigation_click` | `browser_observed` | `targetId`, `label`, `destinationPath`, `navRegion` (`header`/`footer`/`nav`/etc.) | Sanitized path only |
| `form_interaction` | `browser_observed` | `formId`, `action` (`start`/`submit_attempt`/`validation_error`/`abandon`), `lastFocusedField`, `errorFields`, counts | **Strict identifier regex `/^[a-zA-Z0-9_.-]{1,64}$/` — NEVER reads `.value`, skips password/hidden/sensitive fields** |
| `media_progress` | `browser_observed` | `mediaId`, `milestone` (`play`/`25`/`50`/`75`/`100`), `sectionId` | Declarative `[data-ocp-media]` elements |
| `web_vital`, `client_error` | `browser_observed` | LCP, INP, CLS, TTFB, sanitised error kind/message/status | Secret/credential redaction in `sanitizeErrorText` |
| `ai_agent_hit` | `server_observed` / `browser_observed` | Agent name/operator/class/detection/confidence | Stored strictly separate from human traffic |
| `conversion_confirmed` | **`host_confirmed` only** | Verified CRM enquiry/booking/deal outcome | **Rejected with HTTP `400` on public `ocp_pub_*` plane (`HLX-SEC-010`)** |

## 2. Deterministic Analytics Engine (`@hyperlynx/ocp-host@0.4.0`)

Every report returns explicit `metricDefinitions` (numerator, denominator, unit), `windowDays`, and `dataQuality`:

| Data Quality Status | Meaning |
| --- | --- |
| `not_instrumented` | Required capability is missing from the environment's declared capabilities. |
| `no_activity` | Capability is instrumented, zero matching events recorded in window. |
| `low_sample` | `0 < sampleSize < 30` — interpret cautiously. |
| `sufficient` | `sampleSize >= 30`. |

- **Late vs duplicate events:** Events arriving `> 5 minutes` after `occurredAt` are persisted with `is_late = 1` and counted in `dataQuality.lateEventsCount` (distinct from duplicate `eventId` drops).
- **Configurable Funnels (`funnels.ts`):** Priority order: explicit `customFunnels` (`configured`) → environment's latest Blueprint `funnels` (`blueprint`) → neutral `generic_conversion` (`fallback`). Supports exact paths, prefix `*`, and dynamic `[slug]` routes. `conversion_confirmed` steps consult **only** host-confirmed `leadAttributions`.
- **Form Friction (`getFormFrictionReport`):** `completionAttemptRatePct = submitAttempts / starts`, `validationErrorRatePct = validationErrors / starts`, `abandonRatePct = abandons / starts`, plus top `lastFocusedFields` and `errorFields`.
- **Interactions (`getInteractionsReport`):** CTA `ctrPct = clicks / impressions`, navigation flow matrix (`fromPath → toPath` by region), embedded form friction.
- **Media (`getMediaReport`):** Plays, `reached25/50/75/completions`, `completionRatePct = completions / plays`.
- **Pages & Sections (`getPageAndSectionReport`):** Merges Blueprint pages/sections with traffic/engagement rollups so unvisited Blueprint pages surface honestly as `no_activity`.
- **Deployments (`getDeploymentComparisons`):** Joins releases (`appVersion`, `gitSha`, `blueprintHash`) with `diffFromPrevious`, sample size, weighted avg LCP/INP/CLS, errors, confirmed leads, and conversion rate.
- **Experiments (`getExperimentComparisons`):** Groups sessions, confirmed leads, won deals, and finance-gated revenue by `(experimentKey, variant)` with per-variant `sampleStatus`.
- **Commercial Funnel (`getCommercialFunnelReport`):** Joins `leadAttributions` with `OcpCommercialOutcomesAdapter`: `enquiries → qualified → opportunities (pipeline/stage) → confirmedBookings → wonCustomers → totalRevenueCents` (strictly `null` when `canReadFinance` is false), plus `unknownAttributionCount` and `medianResponseMinutes`.

## 3. Unified Business Context

Stored in `ocp_business_contexts` (unique per `(org_id, business_id, environment_id)`, with `""` representing the business-wide default). Editable in Tavelle via `GET`/`PUT /api/ocp/v1/context` (`org:manage` required for writes) **without redeploying the website**.

## 4. Phase 05 Intelligence-Ready Retrieval Contract

`GET /api/ocp/v1/intelligence/bundle?days=7|30|90&environmentId=` returns a bounded, deterministic `OcpIntelligenceContextBundle`:
- Current vs previous equal-length period summaries and `deltas` (`pageviewsPct`, `sessionsPct`, `confirmedLeadsPct`, `conversionRatePts`, `jsErrorsPct`, `lcpMsDelta`)
- `dataQuality` (incl. `lateEventsCount`, `missingCapabilities`)
- Top 5 funnels, top 15 pages, top 20 sections, top 10 form friction entries, latest 5 deployments, top 10 experiments
- Compact `blueprintSummary` (zero full page HTML/JSON)
- `businessContext`
- `commercialOutcomes` (finance-gated)
- **Zero raw event logs, zero LLM calls, zero autonomous recommendations.**

## 5. Known Metric Precision Notes
- Daily rollups store sums and counts (`lcpSumMs`/`lcpCount`, etc.), so bundle/deployment `lcpP75Ms`/`inpP75Ms`/`clsP75` fields currently report weighted averages from daily rollups (raw percentile histograms are not stored).
- `duplicateEventsCount` in `OcpDataQuality` currently reports `0` because `listRawEventsSummary` returns `{ total, lateCount }` without a persisted duplicate counter.
