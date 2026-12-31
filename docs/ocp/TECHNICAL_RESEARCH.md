# HyperLynx OCP — Technical Research & Provider Verification

This document records the research completed prior to implementing Phases 06, 07, and 08 of HyperLynx OCP, along with verified official API specifications for **TypeSafe Jev (System 1)**, **Tavily (External Research)**, and **Google Gemini (System 2)**.

---

## 1. Established Methods & Architectural Implications

| Area | Key References | Findings & Limitations | OCP Architectural Decision |
| --- | --- | --- | --- |
| **Statistical Anomaly Detection** | Kohavi et al. (2020), baseline period-over-period comparison | Low-sample metrics generate severe false-positive rates; averages can hide distributional skew. | Require explicit `minSampleSize` (default `30`), effect-size thresholds, freshness checks, and honest `aggregationKind` (`weighted_daily_mean` vs `measured_percentile`; `duplicateEventsCount: null` when unavailable). |
| **Sequential Experimentation & Peeking** | Johari et al., *Always Valid Inference* (mSPRT); Statsig / Optimizely engineering docs | Continuous dashboard peeking under fixed-horizon $t$-tests inflates false-positive rate from 5% to 30%+. | Implement **Mixture Sequential Probability Ratio Test (mSPRT)** producing $\Lambda_n$ and always-valid $p$-values ($p_{\text{av}} = \min(1, 1/\Lambda_n)$) alongside Wilson 95% confidence intervals, plus explicit `sampleSufficient` and `durationSufficient` gates. |
| **Sample Ratio Mismatch (SRM)** | Kohavi, Tang & Xu (*Trustworthy Online Controlled Experiments*); Fabijan et al. (Microsoft) | Unbalanced observed vs expected traffic splits signal broken randomization or logging bias; all lift conclusions are invalid until resolved. | Run Pearson $\chi^2$ goodness-of-fit test at strict $\alpha = 0.001$ **before** interpreting any experiment lift; return `srm_invalid` whenever `pValue < 0.001`. |
| **Causal Inference vs Observational Comparisons** | Kohavi et al.; quasi-experimental design literature | Before-and-after comparisons cannot isolate seasonality, day-of-week, or acquisition-mix shifts. | Distinguish `controlled_experiment` (`causal_randomized`) from `observational_before_after` (`observational_correlational`) and attach explicit `confoundNotes` whenever seasonality or traffic-mix shifts occur. |
| **Attribution & Delayed Outcomes** | First-party deterministic join keys; CRM pipeline maturity | Local service and B2B deals close days or weeks after initial enquiry; early snapshots undercount won revenue. | Preserve `externalReference` attribution across retries; support 7/14/30-day evaluation windows and an explicit `delayedOutcomesPending` flag so immature evaluations conclude `insufficient_evidence` or `inconclusive`. |
| **Indirect Prompt Injection & Untrusted Data** | OWASP **LLM01: Prompt Injection**; **CaMeL** capability-based security / dual-LLM quarantine | LLMs process instructions and retrieved web content in a single token stream; system prompts alone cannot block indirect injection. | Tag all external web results `taint: "untrusted_external"`, strip/flag injection directives (`quarantineExternalSnippet`), wrap inside `<untrusted_external_research>` delimiters, forbid tool/permission authority from model output, and enforce deterministic policy gates + human approval. |
| **Approval Binding & Governed Execution** | Cryptographic change control; idempotent action receipts | Stale or edited proposals executed under an earlier approval break human oversight. | Bind every approval to SHA-256 `actionRevisionHash`; editing a proposal invalidates prior approval automatically; enforce `approvalExpiresAt`, actor permissions, idempotency keys, preflight checks, rollback snapshots, and `dry_run`/`simulated` default execution (`liveExecutionAllowed: false`). |
| **Multi-Tenant BI & Benchmarking** | Single-tenant data isolation; minimum cohort thresholds | Cross-customer data leakage violates confidentiality; tiny cohorts reveal individual business identities. | Enforce strict `orgId` + `allowedBusinessIds` allowlists; require `minCohortSize >= 3` for cluster/portfolio benchmarks; keep `business` knowledge strictly isolated from `portfolio_anonymized` learnings stripped of identifiers. |

---

## 2. Verified Official Provider API Specifications

### A. TypeSafe Jev — System 1 (`https://api.typesafe.ai/v1/systemone`)
- **Authentication:** `Authorization: Bearer <key>`
- **Method:** `POST /v1/systemone` (`Content-Type: application/json`)
- **Request:**
  ```json
  {
    "model": "jev-latest",
    "state": { "...": "compact structured evidence" },
    "questions": {
      "classification": { "type": "choice", "instructions": "...", "criteria": { "...": "..." } },
      "commercial_relevance": { "type": "score", "instructions": "..." },
      "escalate_to_system2": { "type": "noul", "instructions": "..." },
      "external_research_useful": { "type": "noul", "instructions": "..." }
    }
  }
  ```
- **Response:** `{ "model": "jev-...", "answers": { "<key>": { "type": "...", "noul|choice|score": ... } }, "usage": { "input_tokens": N, "output_tokens": M } }`
- **Note:** Existing Phase 05 adapter assumed OpenAI-compatible `/chat/completions`; Phase 06 upgrades `createJevSystem1Provider` to natively speak `/v1/systemone` while retaining OpenAI-compatible fallback for custom gateway URLs ending in `/chat/completions`.

### B. Tavily Search API — External Research (`https://api.tavily.com/search`)
- **Authentication:** `Authorization: Bearer <tvly-key>`
- **Method:** `POST /search` (`Content-Type: application/json`)
- **Request:** `{ "query": "...", "search_depth": "basic" | "advanced", "topic": "general" | "news" | "finance", "max_results": 5, "include_answer": false, "include_raw_content": false, "days": 30 }`
- **Response:** `{ "query": "...", "results": [{ "title": "...", "url": "...", "content": "...", "score": 0.92 }], "response_time": 0.8 }`
- **Safety:** Always set `include_raw_content: false` and `include_answer: false` so OCP inspects and quarantines individual cited snippets directly rather than ingesting an unverified third-party summary.

### C. Google Gemini — System 2
- **Developer API (`AIza...` keys):** `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key: <key>`.
- **Vertex AI Express Mode (`AQ....` keys):** `POST https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent` with `x-goog-api-key: <key>`.
- **Structured Output:** `generationConfig: { responseMimeType: "application/json", responseJsonSchema }` (omitting `responseSchema` whenever `responseJsonSchema` is supplied).
- **Model default:** `gemini-2.5-flash` (configurable via `GEMINI_SYSTEM2_MODEL` / `GEMINI_MODEL`).

---

## 3. Sources
- Kohavi, R., Tang, D., & Xu, Y. (2020). *Trustworthy Online Controlled Experiments*. Cambridge University Press.
- Johari, R., Koomen, P., Pekelis, L., & Walsh, D. (2017/2022). *Always Valid Inference: Continuous Monitoring of A/B Tests* (mSPRT). Operations Research.
- Fabijan, A., et al. (2019). *Diagnosing Sample Ratio Mismatch in Online Controlled Experiments*. Microsoft / KDD.
- OWASP GenAI Security Project. *LLM01:2025 Prompt Injection*.
- TypeSafe AI API Documentation (`api.typesafe.ai/v1/systemone`).
- Tavily Search API Reference (`docs.tavily.com` / `api.tavily.com/search`).
- Google Gemini Developer API & Vertex AI Express Mode Documentation.
