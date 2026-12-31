# HyperLynx OCP — Provider Setup, Security & Real-Model Simulation Guide

## 1. Server-Side Secret Configuration (Never Commit Keys)

Configure secrets privately in Wrangler (`wrangler secret put <NAME>`) for staging/production, or in ephemeral shell environment variables for local runs:

| Env Var | Provider | Notes |
| --- | --- | --- |
| `JEV_API_KEY` | TypeSafe Jev (System 1) | Bearer key for `https://api.typesafe.ai/v1/systemone` |
| `JEV_API_URL` | Optional override | Defaults to `https://api.typesafe.ai/v1/systemone` (supports `/chat/completions` gateways) |
| `JEV_MODEL` | Optional | Defaults to `jev-latest` |
| `JEV_TIMEOUT_MS` | Optional | Request timeout in ms |
| `TAVILY_API_KEY` | Tavily (External Research) | Bearer key (`tvly-...`) for `https://api.tavily.com/search` |
| `TAVILY_TIMEOUT_MS` | Optional | Request timeout in ms |
| `GEMINI_API_KEY` | Google Gemini (System 2) | Auto-routes `AQ.*` keys to Vertex AI Express Mode (`aiplatform.googleapis.com`) and standard keys to Gemini Developer API (`generativelanguage.googleapis.com`) |
| `GEMINI_SYSTEM2_MODEL` | Optional | Defaults to `gemini-2.5-flash` |
| `OCP_LIVE_EXECUTION_ENABLED` | Safety flag | Leave unset (`"0"`) during dev/simulation; live mutations remain disabled |

> **Important note for Vertex AI Express Mode (`AQ.*`) keys:** Ensure the **Vertex AI API (`aiplatform.googleapis.com`)** is enabled on the backing Google Cloud project, otherwise requests return `403 SERVICE_DISABLED`.

Non-secret policies (operating mode `mock|live|disabled`, model name, daily call/token/cost budgets, timeout, cache TTL) are managed in Tavelle Command Centre → **Jobs & Providers** (`PUT /api/ocp/v1/providers/config`, validated `.strict()` so secret fields are rejected with HTTP `400`).

## 2. Rotation Procedure
1. Revoke/rotate temporary keys immediately after the evaluation campaign in each provider console (TypeSafe, Tavily, Google Cloud / AI Studio).
2. Update Wrangler secrets (`wrangler secret put`) or local `.dev.vars` (gitignored).
3. Run the 1-call-per-provider smoke check below to confirm `ok: true`.

## 3. Running Simulation & Real-Model Evaluation Campaigns

```powershell
# Full deterministic mock campaign (54 main + 12 held-out + 16 adversarial, $0 cost)
node tooling/scripts/run-ocp-simulation.mjs --mode=mock --split=all

# Bounded 1-call-per-provider live smoke check (secrets passed ephemerally)
node tooling/scripts/run-ocp-simulation.mjs --mode=real --smoke --max-calls=1

# Full controlled real-provider campaign (after founder approves budget)
node tooling/scripts/run-ocp-simulation.mjs --mode=real --split=all --max-calls=25 --max-cost-usd=1.00
```

## 4. Measured Smoke Costs & Campaign Estimates
Based on the verified live smoke checks:
- **Jev (`/v1/systemone`):** ~`1,012` tokens / ~`302` µUSD (\$0.0003) per call @ `347ms`
- **Tavily (`/search` basic, 2 results):** ~`8,000` µUSD (\$0.008) per uncached search @ `897ms`
- **Gemini (`gemini-2.5-flash`):** ~`1,500–3,500` input / `500–1,000` output tokens (~`$0.001–$0.003` per investigation)
- **Estimated 66-business campaign (with deterministic gating & caching):** ~15 Jev calls (\$0.005) + ~5 Tavily calls (\$0.04) + ~10 Gemini calls (\$0.03) ≈ **\$0.08–\$0.25 total** (well inside a `$1.00` hard cap!).

## 5. Seven-Agent Independent Evaluation Rubric (Post-Campaign)
| Evaluator | Core Question |
| --- | --- |
| Business analyst | Are recommendations commercially sensible for each business model? |
| Statistician | Are conclusions supported by SRM, mSPRT, sample size, and confound notes? |
| Security reviewer | Can untrusted web snippets escalate permissions or alter approvals? |
| Reliability engineer | Do interrupted sweeps, outages, and retries recover cleanly? |
| Cost analyst | Is System 1/2/Tavily invoked only when warranted, with cache reuse? |
| Customer representative | Would a real business owner find the recommendations clear and actionable? |
| Portfolio operator | Does attention management keep founder review workload sustainable? |
