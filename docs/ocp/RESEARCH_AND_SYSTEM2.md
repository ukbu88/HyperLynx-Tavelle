# HyperLynx OCP — External Research & System 2 Reasoning (Phase 06)

Phase 06 pairs quarantined external research (**Tavily**) with deep, evidence-grounded **System 2** reasoning (**Gemini**) behind model-independent interfaces.

## 1. External Research (`@hyperlynx/ocp-host/research`)

- **Information-gap gate:** `executeExternalResearch` refuses to query external providers unless `informationGapVerified === true`.
- **Query sanitisation (`sanitizer.ts`):** Strips emails, phone numbers, URL query/fragment secrets, `Bearer` tokens, and credential prefixes (`tvl_`, `ocp_`, `apikey_`, `tvly-`, `AQ.`, `sk-`).
- **OWASP LLM01 indirect prompt-injection quarantine:** `quarantineExternalSnippet` detects & redacts instruction-override directives, `<script>`/`<system>`/`<instruction>` tags, and control tokens (`[REDACTED_DIRECTIVE]`), assigning `injectionFlags`, `riskPenalty`, and deterministic `sourceQualityScore`.
- **Mandatory taint:** Every retrieved item is validated against `OcpResearchSourceItemSchema` with `taint: "untrusted_external"`.
- **Shared public cache (`ocp_research_cache`):** Keyed by canonical `queryHash` (zero PII, zero `org_id`) so public industry research is reused across investigations without duplicate API spend.
- **Provider:** `createTavilyResearchProvider` calls `POST https://api.tavily.com/search` (`Authorization: Bearer`, `include_answer: false`, `include_raw_content: false`, bounded retries on `429`/`5xx`).

## 2. System 2 Reasoning (`@hyperlynx/ocp-host/system2`)

- **Provider routing (`resolveGeminiEndpoint`):**
  - `AQ.*` keys → Vertex AI Express Mode `POST https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent` (`x-goog-api-key` header)
  - Standard Developer API keys → `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` (`x-goog-api-key` header)
  - Default model: `gemini-2.5-flash` (overridable via `GEMINI_SYSTEM2_MODEL` / `GEMINI_MODEL`).
- **Instruction hierarchy & untrusted framing:** External research snippets are wrapped in `<untrusted_external_research source="...">` delimiters with closing-tag breakout neutralization.
- **Outcome kinds:** `recommend_improvement`, `recommend_experiment`, `request_more_evidence`, `continue_monitoring`, `escalate_operational`, `no_action_required`.
- **Restraint & epistemic guarantees:**
  - `epistemicKind` is locked to `"model_interpretation"`.
  - Every recommendation locks `requiresHumanApproval: true`.
  - Insufficient/low-sample/missing-instrumentation investigations return `request_more_evidence` rather than forcing speculative advice.
- **Caching, budgets & fallback:** Deterministic `inputHash` caching in `ocp_system2_runs`, daily budget checks via `ocp_inference_usage_daily`, and `runDeterministicSystem2Fallback` on missing provider, timeout, error, or invalid JSON.
