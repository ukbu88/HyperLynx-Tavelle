# HyperLynx OCP — Experiments, Outcome Evaluation & Business Learning (Phase 08)

Phase 08 brings statistically defensible experimentation, honest causal vs observational evaluation, and confidentiality-isolated persistent business memory.

## 1. Sequential Experimentation & SRM (`@hyperlynx/ocp-host/experiments/stats`)

- **Sample Ratio Mismatch (SRM):** Pearson $\chi^2$ goodness-of-fit test at Kohavi's strict $\alpha = 0.001$ (passes vacuously when total observed `< 10`; fails immediately if an unexpected variant receives traffic). **SRM failure overrides every metric and returns `srm_invalid`.**
- **Mixture Sequential Probability Ratio Test (mSPRT):** Computed in log space with Jeffreys variance guard to produce $\Lambda_n$ and **always-valid $p$-values** ($p_{\text{av}} = \min(1, 1/\Lambda_n)$), eliminating the peeking problem, alongside approximate 95% relative-lift confidence intervals.
- **Strict verdict hierarchy:** `srm_invalid` → `insufficient_evidence` (sample or duration not met) → `unsuccessful` (guardrail breached) → `successful` / `unsuccessful` / `inconclusive` (always-valid $p < \alpha$).
- **Deterministic assignment:** `assignExperimentVariant` hashes `${experiment.id}:${sessionKey}` via SHA-256 weighted by `allocation`.

## 2. Outcome Evaluation (`evaluation.ts`)

Supports `7`, `14`, and `30`-day windows:
- **`controlled_experiment` (`causal_randomized`):** Used when linked to a randomized experiment.
- **`observational_before_after` (`observational_correlational`):** Automatically attaches `confoundNotes` warning about seasonality, day-of-week, and acquisition-mix shifts; never falsely claims causality.
- **`delayedOutcomesPending`:** Prevents premature `"successful"` verdicts while CRM leads/revenue are still maturing.
- Stores full `reproducibleInputs`, `beforeMetrics`, `afterMetrics`, `deltas`, and `unexpectedNegativeEffects` in `ocp_outcome_evaluations`.

## 3. Persistent Business Knowledge (`knowledge.ts`)

- **Epistemic statuses:** `verified_learning`, `tentative_learning`, `failed_assumption`, `superseded`.
- **Scopes & isolation:**
  - `business`: strictly isolated to a single `businessId` within its `orgId` (defense-in-depth filtering in `queryRelevantKnowledge`).
  - `portfolio_anonymized`: sets `businessId = null` and strips emails, phone numbers, URL query strings, and optional forbidden business/customer tokens before saving.
- **Revision:** `supersedeBusinessKnowledge` marks the prior record `superseded` and links `supersededByKnowledgeId`.
