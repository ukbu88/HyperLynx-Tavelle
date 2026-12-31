# HyperLynx OCP — Phase 02 Development Report

**Branch (Tavelle monorepo):** `ocp/phase-02-independent-runtime` (from Phase 01 commit `195e3cf`)
**Checkpoint 02A commit:** `2d64480`
**Production status:** No production D1 migrations, deployments, data writes, or remote pushes performed.

---

## 1. Phase 02A — `@hyperlynx/ocp-host` Extraction & Tavelle Refactor

- Extracted **`@hyperlynx/ocp-host@0.3.0`** (`packages/ocp-host/`) with runtime dependency **only** on `@hyperlynx/ocp-contracts@0.3.0` (zero `@tavelle/*`, `drizzle-orm`, `hono`, Cloudflare, or repair-shop imports):
  - `adapters.ts` — `OcpStorageAdapter`, `OcpSecretManager`, `OcpCommercialOutcomesAdapter`, `OcpClock`, `OcpIdGenerator`, `OcpBackgroundScheduler`, `OcpNotificationAdapter`, `OcpAuthPolicy`, `OcpJourneyRouteConfig`.
  - `crypto.ts`, `classify.ts`, `handshake.ts`, `ingest.ts`, `attribution.ts`, `analytics.ts`, `publishing.ts`, `memory-storage.ts`, `host.ts`, `index.ts`.
  - Unit/integration suite `packages/ocp-host/src/host.test.ts`.
- Refactored Tavelle (`apps/api/src/ocp/` & `apps/api/src/modules/publishing/connector.ts`) to consume `@hyperlynx/ocp-host`:
  - Added `apps/api/src/ocp/adapter/d1-storage.ts` (`createD1OcpStorageAdapter`, `createTavelleOutcomesAdapter`, `createTavelleOcpHost`).
  - Replaced duplicated core logic across `ingest/classify.ts`, `ingest/routes.ts`, `ingest/service.ts`, `registry/routes.ts`, `registry/service.ts`, `observability/attribution.ts`, and `observability/service.ts` (preserving Tavelle-specific `getContentPerformance` in Tavelle).
  - Delegated external signed publishing POST + retry loop in `apps/api/src/modules/publishing/connector.ts` to `dispatchOcpPublication`.
  - Aligned `getHeatmapReport` response keys (`semanticTargets`, `scrollFunnel`) for 100% UI/API compatibility.
- **Resolved `HLX-SEC-006` on OCP Registry:** `GET /api/ocp/v1/registry` and `GET /api/ocp/v1/registry/graph` now enforce `listAllowedBusinessesForUser` via `allowedBusinessIds`.
- **Attribution Partial-Failure Retry Recovery:** Updated `POST /api/inbound/leads/:token` (`apps/api/src/modules/portal/routes/public.ts`) so `recordLeadAttribution()` runs on **both** fresh leads and `made.duplicate` retries (returning `attributionRecorded`), healing interrupted partial failures with zero duplicate CRM or attribution records. Covered by `apps/api/test/ocp-phase2-host-and-recovery.test.ts`.

---

## 2. Phase 02B — `@hyperlynx/ocp-web@0.3.0`, Packaging & 3-Site Migration

### `@hyperlynx/ocp-web@0.3.0` Improvements
- Resolved **`HLX-PRIV-002`**: in-memory consent fallback in `privacy.ts` ensures `optOut()` disables tracking even when `localStorage` throws.
- Resolved **`HLX-PRIV-006`**: `sanitizeErrorText()` now redacts `Bearer <token>`, `tvl_conn_*`, and `ocp_hs_*` credentials.
- Added **`@hyperlynx/ocp-web/leads`** (`sendOcpLead`): zero-dep server-side lead sync helper with automatic attribution sanitisation, `12000ms` timeout, and bounded retry on transient failures (429/5xx/network).
- Added **`useOcpConsent()`** hook in `@hyperlynx/ocp-web/react`.
- `@hyperlynx/ocp-web` test suite is now **19/19 passing (0 expected failures)**.

### Reproducible Packaging (`pnpm ocp:pack` & `pnpm ocp:verify-packages`)
- Switched `tooling/scripts/pack-ocp.mjs` to `pnpm pack` so `workspace:*` resolves cleanly in `@hyperlynx/ocp-host`.
- Artifacts in `dist/ocp-packages/`:
  - `hyperlynx-ocp-contracts-0.3.0.tgz` — `19229` bytes, `sha256-1qRReEb4SW65nM62ZfubPO+Xo5qV2pmd/usrqP7LeRs=`
  - `hyperlynx-ocp-web-0.3.0.tgz` — `23779` bytes, `sha256-kiHln+luw+3CthTKD27OfRNWeGGCwipqPDuGp8suN/8=`
  - `hyperlynx-ocp-host-0.3.0.tgz` — `42361` bytes, `sha256-rFYrf3zDIRSXSWzJLlJRx4x951PXd5ctfCaJGDippzQ=`
- Standalone 8-step **Reference Host (`createMemoryOcpHost`) + Synthetic Website (`@hyperlynx/ocp-web`)** test installed all 3 tarballs outside the monorepo and passed handshake, replay `409`, fresh retry `200`, telemetry, `HLX-SEC-010` rejection, `sendOcpLead` partial-failure retry recovery, attribution persistence, and commercial outcome reporting.

### Reference Website Migrations (all on branch `ocp/phase-02-migration`)
1. **HyperLynx (`C:\Projects\HyperLynxFinal`):** Upgraded to `@hyperlynx/ocp-web@0.3.0`, declared intents in `hyperlynx.manifest.json`, switched `WebsiteTracker.tsx` → `OcpTracker`, `AnalyticsPreferences.tsx` → `useOcpConsent`, and `/api/enquiries/route.ts` → `sendOcpLead` (12s timeout, 2 attempts).
2. **Husky Tech Repairs (`C:\Projects\HuskyTechRepairs-Website-ocp-phase2` worktree; user's WIP in `C:\Projects\HuskyTechRepairs-Website` left untouched):** Upgraded to `@hyperlynx/ocp-web@0.3.0`, replaced duplicated `sanitizeOcpAttribution` with `@hyperlynx/ocp-web/attribution`, raised `createTavelleLeadSync` timeout `5000ms` → `12000ms`, simplified `src/proxy.ts` to `createOcpNextProxy`, updated `TrackEnquiryDone.tsx` to stop sending legacy `booking_submitted` beacons when OCP is active, added `scripts/ocp-handshake.mjs`, preserved Neon persistence & Tavelle publishing routes unchanged.
3. **Dispatch Sites (`C:\Projects\DispatchSItes88`, cloned from `ukbu88/DispatchSItes88`):** Added `@hyperlynx/ocp-web@0.3.0`, `hyperlynx.manifest.json` (`explicit_opt_in`), `scripts/ocp-handshake.mjs`, `src/proxy.ts` (`createOcpNextProxy`), `src/components/site/ocp-tracker.tsx` mounted alongside `<GoogleAnalytics />` (GA4 retained!) synced with `useCookieConsent()`, attribution attachment in `booking-form.tsx`, optional non-blocking idempotent `sendOcpLead` sync to Tavelle in `src/app/api/enquiries/route.ts` (preserving Supabase & Resend as primary), and `scripts/verify-ocp-integration.mjs`.

---

## 3. Visibility on All 13 Phase 01 Expected Failures

### Resolved in Phase 02 (3)
| Finding | Location | Resolution |
| --- | --- | --- |
| `HLX-PRIV-002` | `packages/ocp-web/src/privacy-security.test.ts` | In-memory consent fallback in `privacy.ts` when `localStorage` throws. |
| `HLX-PRIV-006` | `packages/ocp-web/src/privacy-security.test.ts` | `Bearer`, `tvl_conn_*`, and `ocp_hs_*` redaction in `sanitizeErrorText`. |
| `HLX-SEC-006` (OCP registry) | `apps/api/test/security-audit-regression.test.ts:524` | `GET /api/ocp/v1/registry` & `/registry/graph` filter by `listAllowedBusinessesForUser`. |

### Remaining Non-OCP Tavelle Expected Failures (10 — tracked for dedicated Tavelle security pass)
| Finding | Area | Implication |
| --- | --- | --- |
| `HLX-SEC-001` (x2) | Portal account provisioning | Org A can overwrite Org B portal password / create verified platform admin email. |
| `HLX-SEC-005` | `POST /api/messages/run-nudges` | Cross-org unseen message nudges trigger. |
| `HLX-SEC-006` (x2) | `GET /api/org/overview`, `GET /api/businesses/:id/portal-settings` | Restricted businesses leak in non-OCP overview/settings endpoints. |
| `HLX-SEC-002` | Intelligence `remember_user_fact` | Viewer role / unconfirmed write to agent memory. |
| `HLX-SEC-012` | Intelligence `approve_content` proposal | `confirmPrivacy=true` bypasses unresolved privacy flags. |
| `HLX-SEC-013` (x2) | Publishing edit & approve | Editing published content doesn't reset approval; unresolved privacy flags bypassed with `privacyReviewed=true`. |
| `HLX-SEC-014` | Customer outreach | Arbitrary external recipient accepted in `sendCustomerOutreach`. |

*(These 10 findings sit outside OCP's reusable core packages and should be fixed in a focused Tavelle application security PR.)*

---

## 4. Production Rollout Sequence & Rollback

**Sequence (separate approved step — NOT yet run):**
1. **Tavelle DB:** `pnpm db:migrate:production` (additive `0039` migration from Phase 01; safe while previous Worker serves traffic).
2. **Tavelle API & Web:** `pnpm deploy:production` (deploys Phase 01 + 02A `@hyperlynx/ocp-host` refactor + retry healing + `HLX-SEC-006` registry scoping).
3. **Smoke test Tavelle:** `GET /api/health`, normal `ocp_pub_*` ingest `202`, forged `conversion_confirmed` `400`, handshake replay `409`, fresh retry `200` (`deploymentRecorded: false`).
4. **HyperLynx Website:** Merge & deploy `ocp/phase-02-migration`, run `npm run ocp:handshake`.
5. **Husky Tech Repairs:** Rebase/merge `ocp/phase-02-migration` with WIP, deploy, verify Neon booking + Tavelle sync + `ocp_lead_attributions` row creation, run `npm run ocp:handshake`.
6. **Dispatch Sites:** Provision `Dispatch Sites` OCP environment & inbound lead webhook token in Tavelle, set `NEXT_PUBLIC_OCP_INGEST_URL`, `NEXT_PUBLIC_OCP_SITE_KEY`, `TAVELLE_LEAD_WEBHOOK_URL`, `OCP_HANDSHAKE_SECRET`, merge & deploy `ocp/phase-02-migration`, verify GA4 + OCP coexist.

**Rollback:**
- **Tavelle:** Instant Wrangler rollback to previous Worker version (`8666c0c1-7111-41fc-9bc2-b8067fa6cc5c`); migration `0039` is purely additive so no schema rollback is needed.
- **Websites:** Redeploy previous Vercel deployment; all three sites operate normally if OCP is disabled or unreachable.

---

## 5. Verification Matrix

| Repository / Target | Branch / Commit | Verification Commands | Outcome |
| --- | --- | --- | --- |
| **`HyperLynx-Tavelle`** (monorepo) | `ocp/phase-02-independent-runtime` (Checkpoint 02A: `2d64480`, Checkpoint 02B: this commit) | `pnpm build` (7/7), `pnpm typecheck` (7/7) | **PASSED** (exit 0; pre-existing Vite chunk >500 kB & Wrangler multi-env dry-run warnings) |
| **`HyperLynx-Tavelle`** (tests) | `ocp/phase-02-independent-runtime` | `pnpm test` | **PASSED** — `ocp-contracts` 7/7, `ocp-web` 19/19 (0 expected fails), `ocp-host` 1/1, `contracts` 13/13, `api` 36/36 files (290 passed, 10 non-OCP expected fails) |
| **Standalone 3-package check** | `dist/ocp-packages/*.tgz` (`0.3.0`) | `pnpm ocp:verify-packages` | **PASSED** — all 3 tarballs built via `pnpm pack`, zero `@tavelle/*` / `drizzle-orm` / `hono` / Husky imports, 8-step Reference Host + Synthetic Website passed |
| **`HyperLynxFinal`** | `ocp/phase-02-migration` (`f649f83`) | `npm install`, `typecheck`, `lint`, `tests/enquiries.test.mjs`, `next build` | **PASSED** — 2/2 tests passed, 17/17 static pages built (exit 0) |
| **`HuskyTechRepairs-Website-ocp-phase2`** *(worktree; `C:\Projects\HuskyTechRepairs-Website` WIP on `main` untouched)* | `ocp/phase-02-migration` (`80162ef`) | `npm install`, `typecheck`, `vitest run`, `next build` | **PASSED** — 22/22 files, 185 passed \| 3 pre-existing expected fails (`HLX-SEC-009`, `HLX-SEC-015`, `HLX-SEC-011` in `src/work/connector.ts`), 29/29 static pages built (exit 0; pre-existing env/missing-photo preflight warnings) |
| **`DispatchSItes88`** | `ocp/phase-02-migration` (`38fbaf8`) | `npm install`, `npx next typegen`, `npx tsc --noEmit`, `node scripts/verify-ocp-integration.mjs`, `npm run lint`, `npm run build` | **PASSED** — OCP 0.3.0 integration check passed, lint clean, 29/29 static pages built (exit 0) |

### Note on Husky Tech Repairs Expected Failures (3 pre-existing, site-specific)
- `HLX-SEC-009`: `TRACK_COOKIE_OPTIONS` does not explicitly set `secure`.
- `HLX-SEC-015`: `confirmationEmail` linkifies URLs inside user-supplied fields.
- `HLX-SEC-011`: Husky's inbound publishing handler `verifyTavelleRequest` (`src/work/connector.ts`) does not yet reject replayed requests within its 5-minute window (Tavelle's outbound handshake replay protection was resolved in Phase 01).
