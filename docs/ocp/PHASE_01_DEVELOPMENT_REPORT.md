# HyperLynx OCP — Phase 01 Development Report

**Branch:** `ocp/phase-01-contracts-security` (branched from `f49f32f`)
**Production status:** No production D1 migrations, deployments, data edits, or credential rotations were performed in Phase 01.

---

## 1. Summary of Changes

1. **Canonical `@hyperlynx/ocp-contracts@0.3.0`:**
   - Added [`versioning.ts`](../../packages/ocp-contracts/src/versioning.ts), [`intents.ts`](../../packages/ocp-contracts/src/intents.ts), and [`publishing.ts`](../../packages/ocp-contracts/src/publishing.ts).
   - Consolidated manifest, handshake, capability, event, attribution, and publishing schemas; added `tsconfig.build.json`, `README.md`, and subpath `exports` pointing to compiled `dist/`.
   - Added `publishing.content` capability (marking `publishing.repair_cases` as `legacy_alias`).
   - Wired `"@hyperlynx/ocp-contracts": "workspace:*"` into `@tavelle/contracts` and eliminated duplicate `ocpAttribution` (in `journey.ts`) and `Connector*PayloadSchema` (in `publishing.ts`) definitions via imports/re-exports.
2. **Additive Database Migration `0039_ocp_phase1_security_and_attribution.sql`:**
   - Added `ocp_handshake_replays` table (with expiry index) for atomic replay detection.
   - Added `ocp_daily_intent_metrics` table for industry-independent intent and media rollups.
   - Added `experiments_json`, `app_version`, `deployment_id` columns to `ocp_lead_attributions`.
   - Added `event_authority` column (default `'browser_observed'`) to `ocp_events_raw`.
   - Registered migration `0039` in `packages/db/migrations/meta/_journal.json` and exported new tables from `packages/db/src/schema/index.ts`.
3. **Trusted Event Authority (`HLX-SEC-010`):**
   - Public `POST /api/ocp/v1/events/:ingestKey` validates against `OcpPublicEventBatchInputSchema`, rejecting `conversion_confirmed` and reserved conversion-impersonating custom/intent names with HTTP `400` (`unauthorised_event_type`).
   - Defense-in-depth enforcement in `ingestOcpEventBatch()` prevents non-`host_confirmed` events from setting `ocpSessions.converted = true` or incrementing confirmed enquiries/bookings.
   - Closed the legacy `/api/collect/:key` dual-write bypass so browser `booking_submitted`/`enquiry_submitted` beacons mirror into OCP as `conversion_intent` (`form_submit_attempt`) rather than `conversion_confirmed`.
4. **Handshake Replay Protection & Scope Binding (`HLX-SEC-011`):**
   - Enforces protocol version negotiation, ±5-minute timestamp skew check, optional body-signed `nonce` validation (`x-tavelle-nonce`), per-environment `ocp_hs_*` credential scope binding (`403 environment_scope_mismatch`), and atomic signature + nonce replay detection (`409 handshake_replay_detected`) before any DB mutation.
   - Preserves deployment idempotency by excluding volatile `nonce` from `manifestHash`.
   - Wired `pruneExpiredHandshakeReplays()` into the Worker Cron schedule (`apps/api/src/index.ts`).
5. **Unified Attribution, Experiment Persistence & Generic Intents:**
   - Removed the hardcoded `"/book"` fallback in `recordLeadAttribution()`.
   - Persists `experimentsJson`, `appVersion`, and `deploymentId` (matched from `ocp_deployments`) on `ocp_lead_attributions`.
   - Exposes `experiments`, `appVersion`, `deploymentId`, and `byExperiment` in `getAttributionSummary()`.
   - Rolls up built-in, custom site-declared, media, and conversion intents into `ocp_daily_intent_metrics` and exposes `intentsByCategory` / `topIntents` in `getObservabilityOverview()`.
   - Wrapped `recordLeadAttribution()` in `c.executionCtx.waitUntil(attrWork)` before awaiting in `POST /api/inbound/leads/:token` to survive upstream client timeouts.
6. **`@hyperlynx/ocp-web@0.3.0` & Reproducible Packaging:**
   - Zero runtime dependencies retained; browser entrypoints verified free of `node:*` imports.
   - Removed `conversion_confirmed` from client event union; blocks reserved conversion names client-side.
   - Added `appVersion` to `getAttributionSnapshot()` and `appVersion`/`deploymentId` to `sanitizeOcpAttribution()`.
   - Added cryptographic `nonce` generation in `sendOcpHandshake()` and removed the hardcoded `"https://www.hyperlynx.au"` fallback in `sendOcpHandshakeFromManifest()`.
   - Added `tooling/scripts/pack-ocp.mjs` (`pnpm ocp:pack`) and `tooling/scripts/verify-ocp-standalone.mjs` (`pnpm ocp:verify-packages`) including an independent **Synthetic Website + Synthetic Host** test.
7. **Portable Fixtures & Test Suite:**
   - Replaced hardcoded `D:/Desktop-archive/husky-tech-repairs-v2/hyperlynx.manifest.json` in `ocp-foundation.test.ts` with portable fixtures under `apps/api/test/fixtures/ocp/`.
   - Promoted `HLX-SEC-010` and `HLX-SEC-011` from `it.fails` to passing regression tests in `security-audit-regression.test.ts`.
   - Added `apps/api/test/ocp-phase1-security-and-attribution.test.ts`.

---

## 2. Verified Root Cause: Zero Rows in Production `ocp_lead_attributions`

Read-only inspection of production D1 (`tavelle`, `5dd0edaa-82cd-4a9f-ab72-a3b75cc04f7c`) and Cloudflare Workers Observability telemetry established **verified facts** (not hypotheses):

- **HyperLynx business (`d32ca1da-...`):** 0 leads submitted.
- **Dispatch Sites (`0f0d583b-...`):** 72 imported leads; no inbound webhook token or OCP environment connected.
- **Husky Tech Repairs (`562dbf56-...`):** 1 manual lead + 1 real website booking `HUS-001001` (`client_id: 5d791053-8ce0-42ee-a7ea-9c797a827962`, `created_at: 1798677932032` = `2026-12-31T00:45:32Z`).
- **Workers Observability trace for `HUS-001001`:**
  - `POST https://tavelle.ukbu88.workers.dev/api/inbound/leads/REDACTED` at `1798677935151` terminated with **`outcome: "canceled"`** at **`wallTimeMs: 4694`**.
  - Husky's `createTavelleLeadSync` uses `AbortSignal.timeout(5000)`. Sequential D1 round-trips inside `addLead()` committed `clients`, `contacts`, and `opportunities` (~2.4s–4.7s), after which the client aborted the HTTP request before the synchronous `recordLeadAttribution()` call finished.
  - At `1798677940028` (8s after client creation), Husky's `/book/done` page fired legacy `/api/collect/:key`, whose dual-write bridge inserted a disconnected `conversion_confirmed` row (`event_id: "leg_72372d22-db61-421e-9c2f-"`, `session_key: "e02e7d0a5d26d63422c37dc6"`) into `ocp_events_raw` while the real browser session `sess_d65132ff8e0b854320` remained `converted: 0`.

**Fix applied in Phase 01:** `waitUntil(attrWork)` before awaiting `recordLeadAttribution()` prevents Worker cancellation from dropping attribution after `addLead()` succeeds, and `/api/collect/:key` no longer writes `conversion_confirmed` into OCP.
**Follow-up for Phase 02:** Raise Husky's `createTavelleLeadSync` timeout to 12–15s and consider reducing sequential D1 round-trips in `addLead()`.

---

## 3. Production Rollout Instructions (NOT Yet Executed)

When ready to promote Phase 01 to production:

1. **Back up / verify target D1:** Confirm `wrangler.jsonc` points to production D1 `tavelle` (`5dd0edaa-82cd-4a9f-ab72-a3b75cc04f7c`).
2. **Apply additive migration `0039`:**
   ```powershell
   pnpm db:migrate:production
   ```
   Migration `0039_ocp_phase1_security_and_attribution.sql` is purely additive (`CREATE TABLE` x2, `ALTER TABLE ADD COLUMN` x4 with nullable or defaulted columns) — safe to apply while the previous Worker version is serving traffic.
3. **Deploy updated Worker + Web assets:**
   ```powershell
   pnpm deploy:production
   ```
4. **Verify live:**
   - Confirm `GET /api/health` returns `200`.
   - Confirm an existing website's `POST /api/ocp/v1/events/ocp_pub_*` still returns `202` for normal events and `400` (`unauthorised_event_type`) for synthetic `conversion_confirmed` probes.
   - Confirm a signed handshake succeeds (`200`), exact replay returns `409`, and fresh retry returns `200` with `deploymentRecorded: false`.
   - Confirm Cron runs cleanly without errors (`pruneExpiredHandshakeReplays`).
5. **No credential rotation required:** Existing `ocp_pub_*`, `ocp_hs_*`, `tvl_conn_*`, and `inbound_lead_token` values remain valid.

---

## 4. Compatibility Findings & Remaining Limitations

- **Verified compatible:** `ocp-web@0.1.0` (nonce-less, `2026-03`), `ocp-web@0.2.0` (`experiments`, `2026-03.1`), and `2026-01` publishing payloads.
- **Known limitation (out of Phase 01 scope):** `apps/api/src/ocp/` still lives inside Tavelle's API package until Phase 02 extracts `@hyperlynx/ocp-host`.
- **Known limitation (website side):** `HyperLynxFinal` and `HuskyTechRepairs-Website` still consume vendored `0.2.0` / `0.1.0` tarballs until Phase 02 upgrades them to `0.3.0`.
- **Known limitation (search/blueprints/AI):** Site Blueprints, Tavily research, System 1/2 intelligence loops, and autonomous experiments are intentionally deferred to Phases 03–08.

---

## 5. Verification Results

All automated checks passed locally (exit code `0`) with **no production mutations**:

| Command | Result | Details |
| --- | --- | --- |
| `pnpm build` | PASS | All 6 workspace packages built (`@hyperlynx/ocp-contracts`, `@hyperlynx/ocp-web`, `@tavelle/contracts`, `@tavelle/db`, `@tavelle/web` Vite build, `@tavelle/api` Wrangler dry-run). |
| `pnpm typecheck` | PASS | All 6 workspace packages typechecked with 0 errors. |
| `pnpm test` | PASS | `@hyperlynx/ocp-contracts`: 1 file, 7/7 passed · `@hyperlynx/ocp-web`: 4 files, 15 passed / 2 expected fail · `@tavelle/contracts`: 3 files, 13/13 passed · `@tavelle/api`: 35/35 files, 288 passed / 11 expected fail (`HLX-SEC-010` and `HLX-SEC-011` both promoted and passing). |
| `pnpm db:migrate:local` | PASS | Applied `0039_ocp_phase1_security_and_attribution.sql` (10 commands executed cleanly). |
| `pnpm ocp:verify-packages` | PASS | Packed, integrity-verified, installed outside the monorepo, verified zero forbidden `@tavelle/` or `husky` references and zero `node:*` imports in browser modules, validated `0.1.0`/`0.2.0`/`2026-01` fixtures, and passed the independent **Synthetic Website + Synthetic Host** test. |

### Packed Artifacts (`dist/ocp-packages/`)

- `hyperlynx-ocp-contracts-0.3.0.tgz` — `18887` bytes, SRI `sha256-Xe77ADxm4A24xM0p+JLGq5HLFXJ34x+LdzVnJ4pupiY=`
- `hyperlynx-ocp-web-0.3.0.tgz` — `21514` bytes, SRI `sha256-0h/Ed3YVCfxLlU0YTWX5uWMMlYbmfgbOFcAMmZlUCOk=`

