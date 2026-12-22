# HyperLynx — Pre-Production Security, Privacy & Cryptographic Audit Report

**Audit Date:** 2026-12-22  
**Audited Systems:** Tavelle (`HyperLynx-Tavelle`), HyperLynx OCP (`2026-03` / `v2026-01`), Husky Tech Repairs (`husky-tech-repairs-v2`), Resend, Twilio, Google Gemini, Web Push, Cloudflare, Vercel, Neon.  
**Repositories & Baseline State (Read-Only Audit — No Production Changes Made):**
- `HyperLynx-Tavelle`: branch `dev/auth-bypass`, commit `364fa0f55700de09faf3b4f7ce67d436853747f6` (68 modified, 23 untracked)
- `husky-tech-repairs-v2`: branch `spec-v1-implementation`, commit `a18542ae3755dcbd62c7d6c7ac987479f35e86ec` (40 modified, 11 untracked)

---

## A. Executive Summary

HyperLynx has **strong foundational architecture** in several critical areas: `DEV_AUTH_BYPASS` fails closed in production/staging; Better Auth magic links use 182-bit hashed single-use tokens; core CRM/portal/AI tool isolation enforces `(orgId, businessId)`; zero live secrets are committed to tracked git files; Web Push uses zero-payload VAPID ES256 wakes; and live TLS probes confirmed **`TLSv1.3` with hybrid post-quantum `X25519MLKEM768`** on both `tavelle.ukbu88.workers.dev` and `tavelle-api-staging.ukbu88.workers.dev`.

**However, the platform is NOT ready for a production pilot handling real customer data.** Adversarial testing and code review identified **4 Critical**, **12 High**, **10+ Medium**, and **7 Low** security/privacy findings — including cross-tenant client account takeover, platform-admin account pre-creation, persistent cross-business AI prompt injection, Critical Next.js CVEs on Husky, `GEMINI_API_KEY` URL leakage with tracing enabled, global cross-tenant SMS/email nudge execution, widespread `membership_business_access` bypasses, missing SPA security headers/CSP, broken analytics opt-out/GPC, unimplemented STOP/unsubscribe handling, and direct contradictions inside Husky's `v0.2-draft` privacy policy.

### Immediate Critical Alerts (Require Urgent Action)
1. **`HLX-SEC-001` (Critical):** Any org `owner`/`admin` can overwrite passwords of client portal users in **other organisations** and pre-create `PLATFORM_ADMIN_EMAILS` accounts with `emailVerified: true` via `POST /api/customers/:id/portal/provision`.
2. **`HLX-SEC-002` (Critical):** Indirect prompt injection from customer enquiries/messages/fault notes can trigger direct-write `remember_user_fact(scope="personal", pinned=true)`, permanently poisoning a staff user's `systemInstruction` across **all businesses in the org**.
3. **`HLX-SEC-003` (Critical — Supply Chain):** Husky depends on `next 16.3.8` (multiple Critical RCE/cache-disclosure CVEs `GHSA-2464-fhr4-w9xw`, `GHSA-673q-mjm6-r5xr`, etc.) and `zod <4.6.6` (High DoS `GHSA-mrhx-c7xc-m3w5`), plus a broken `package-lock.json` SHA-512 hash for `vendor/hyperlynx-ocp-web-0.1.0.tgz` (`npm ci` fails `EINTEGRITY`).
4. **Chat-Shared Credentials Pending Rotation:** Resend API key, Twilio Auth Token, Gemini API key (also exposed in query string `HLX-SEC-004`), and Luke's password must be rotated before production launch.

**Production Deployment Verdict: `NO-GO`** (see Section H).

---

## B. Architecture & Data-Flow Assessment

Full model and Mermaid diagram: [THREAT_MODEL.md](./THREAT_MODEL.md) · Lifecycle inventory: [DATA_INVENTORY.md](./DATA_INVENTORY.md).

Key structural observations where **actual implementation differs from documented intent**:
- `run_worker_first = ["/api/*"]` in `wrangler.toml` serves all Tavelle SPA HTML/assets directly without `securityHeadersMiddleware` (no CSP, HSTS, `X-Frame-Options`, `nosniff`, or `Referrer-Policy`).
- `POST /api/ocp/v1/events/:ingestKey` and `/api/collect/:key` claim write-only telemetry separated from confirmed conversions, yet both accept client-forged `conversion_confirmed` / `enquiry_submitted` / `booking_submitted`.
- `POST /api/ocp/v1/handshake` transmits the HMAC secret in plaintext `Authorization: Bearer`, skips `x-tavelle-protocol-version`, decrypts *every* tenant's connection secret sequentially, and has zero replay nonce protection.
- Husky's `v0.2-draft` privacy policy claims Gemini only receives "aggregated metrics", opt-out/GPC always work, and erasure unlinks analytics — all three are directly contradicted by current code.
- `TAVELLE_API` shares a single platform Resend API key, Twilio Account SID/Token, and D1 database across all tenants, creating multi-OCP blast-radius amplification.

---

## C. Security Findings

| ID | Severity | Component | File & Line(s) | Description & Impact | Remediation | Effort | Blocker? |
|---|---|---|---|---|---|---|---|
| **HLX-SEC-001** | **Critical** | Auth / Portal Provisioning | `portal/provisioning.ts:66-138`, `routes/access.ts:113-269`, `orgs/platform.ts:17-24` | `ensureClientCredentialAccount` overwrites passwords for shared global `user` rows belonging to **other orgs' portal clients**, inserts new users with `emailVerified: true` (allowing pre-creation/takeover of `PLATFORM_ADMIN_EMAILS`), never revokes sessions, and transmits plaintext passwords over SMS/email/JSON. | Block overwrites for cross-tenant portal/staff/platform-admin emails; never set `emailVerified: true` without mailbox proof; switch to setup links; revoke all `session` rows on reset. | 4h | **YES** |
| **HLX-SEC-002** | **Critical** | Tavelle Intelligence | `intelligence/gemini.ts:122-148`, `tools.ts:2477-2527`, `memory.ts:221-246` | Untrusted `activeCustomer.name`, `activePage.title`, `uiContext`, and `reminders` interpolate directly into `systemInstruction`. `remember_user_fact` executes without approval and supports `scope: "personal"` (`businessId = NULL`, `pinned: true`), enabling persistent cross-business prompt poisoning from customer enquiries/notes. | Remove untrusted strings from `systemInstruction`; gate memory/reminder/business-switch writes behind user confirmation; wrap tool outputs as untrusted data. | 6h | **YES** |
| **HLX-SEC-003** | **Critical** | Husky Supply Chain | `husky/package.json`, `package-lock.json:566` | `npm audit --omit=dev` flags **Critical** CVEs in `next 16.3.8` (`GHSA-2464-fhr4-w9xw`, `GHSA-673q-mjm6-r5xr`, etc.) and **High** DoS in `zod <4.6.6` (`GHSA-mrhx-c7xc-m3w5`). `package-lock.json` SHA-512 mismatches `vendor/hyperlynx-ocp-web-0.1.0.tgz` (`EINTEGRITY`). | Upgrade `next` (`>=16.5.3`), `zod` (`>=4.6.6`), regenerate lockfile, verify `npm ci` + tests. | 2h | **YES** |
| **HLX-SEC-004** | **High** | Publishing / Gemini Secret | `publishing/generate.ts:375`, `wrangler.toml:89-93` | `GEMINI_API_KEY` sent in URL query string `?key=...` while Cloudflare production traces are enabled (`enabled = true`), risking live key leakage in trace spans/logs. | Switch to `x-goog-api-key` header (matching `gemini.ts:250`); rotate key; scrub URL queries in error logs. | 30m | **YES** |
| **HLX-SEC-005** | **High** | Portal Nudges | `portal/routes/messages.ts:108-117`, `message-nudges.ts:48-84,147-323` | `POST /api/messages/run-nudges` requires only `org:manage` yet executes globally across **all organisations** (accepting `minAgeSeconds=0`), triggering cross-tenant SMS/email billing, suppressing alerts, and leaking global counts. `resolveStaffAlertTargets` bypasses `isBusinessAllowedForUser` and falls back to `PLATFORM_ADMIN_EMAILS`. | Scope to caller `(orgId, businessId)` (or cron/platform-admin only), clamp `minAgeSeconds`, enforce allowlist, drop platform-admin fallback. | 2h | **YES** |
| **HLX-SEC-006** | **High** | Multi-Tenancy / RBAC | `businesses/routes.ts:175-380`, `portal/routes/access.ts:355-377`, `memberships/routes.ts:41-227`, `ocp/registry/routes.ts:49-78`, `service.ts:211,245,474-587`, `analytics/routes.ts:189-228` | Systematic `membership_business_access` bypasses: restricted admins/members read other businesses in `/org/overview`, `/businesses/:id/modules`, `/businesses/:id/portal-settings` (bank/PayID/signature!), `/ocp/v1/registry*`; restricted admins modify forbidden businesses, rotate keys, and escape restriction via `/invites`/`/members`. Empty allowlist fails open (`0 rows = all`). Cross-tenant `connectionId` FK oracle. | Enforce `isBusinessAllowedForUser` everywhere; block restricted-admin escalation; verify FK tenant ownership; migrate to explicit `access_scope` column. | 8h | **YES** |
| **HLX-SEC-007** | **High** | Auth / Signup & Invites | `identity/auth.ts:54-58,71-81`, `memberships/service.ts:63`, `portal/service.ts:451` | Open unverified self-signup violates invite-only design, exposes `422` email enumeration on `/api/auth/sign-up/email`, and lets attackers claim leaked invites using unverified accounts (`emailVerified: false`). | Enforce `requireEmailVerification: true` + `autoSignIn: false` (or disable public signup) and require `emailVerified === true` on invite accept. | 3h | **YES** |
| **HLX-SEC-008** | **High** | Tavelle SPA Headers | `wrangler.toml:53-57,80-84`, `security-headers.ts:5-27` | `run_worker_first = ["/api/*"]` serves all SPA HTML/JS without `securityHeadersMiddleware` — missing `CSP`, `HSTS`, `X-Frame-Options`, `nosniff`, `Referrer-Policy` (clickjacking + token referrer leak). | Add `apps/web/public/_headers` with strict CSP + full security headers on `/*`; add CSP default to API middleware. | 2h | **YES** |
| **HLX-SEC-009** | **High** | Husky `/track` Cookie | `husky/src/app/track/cookie.ts:19-25`, `track/page.tsx:47-59` | Unsigned JSON `husky_track` cookie lacks `Secure` flag and causes `TrackPage` to query `findByReferenceAndEmail` directly without rate limiting — full `/track` rate-limit bypass & sequential `HUS-xxxxxx` enumeration. | HMAC-sign cookie + add `secure: process.env.NODE_ENV === 'production'`; enforce rate limit / opaque token. | 2h | **YES** |
| **HLX-SEC-010** | **High** | OCP Public Ingest | `ocp/ingest/service.ts:169,228-238,275-280`, `analytics/routes.ts:95-113` | Public `ocp_pub_*` (and legacy `/api/collect/:key`) accept forged `conversion_confirmed` / `enquiry_submitted` / `booking_submitted`, mutate `ocp_environments.appVersion`/`healthStatus`, and can pre-empt server `lead_${ref}` dedupe IDs. | Reject `conversion_confirmed` on public ingest; split internal vs public schemas; never mutate `appVersion` from untrusted batches. | 3h | **YES** |
| **HLX-SEC-011** | **High** | OCP Handshake & Connector | `ocp/registry/service.ts:334-472`, `publishing/crypto.ts:84-131`, `publishing/service.ts:1315-1328`, `husky/src/work/connector.ts:67-109` | HMAC secret transmitted in plaintext `Authorization: Bearer`; O(N) global secret decryption + oracle; `x-tavelle-protocol-version` ignored; zero nonce replay table; revoking `website_connection` leaves `ocp_environments.ingestKey` active; self-declared capabilities/365d retention blindly accepted; Husky lacks monotonic `version` guard on publish. | Use `X-Tavelle-Connection-Id` + O(1) lookup + uniform `401`; sign method/path/protocol/nonce/bodyHash; add D1 nonce table; cascade revocation; enforce capabilities server-side; monotonic publish version. | 8h | No (P1) |
| **HLX-SEC-012** | **High** | AI Proposals | `intelligence/proposals.ts:337-372,509-515,620-629`, `IntelligenceDrawer.tsx:149-192` | TOCTOU double-execution race; missing `expiresAt` TTL; missing target version/state checks; `ProposalCard` hides mutated fields (`visibility`, `subject`, `confirmPrivacy`, `customerId`); `confirmPrivacy: true` bypasses unresolved `privacyFlags` without human review; zero `activity_events` audit logs for 5 of 8 actions. | Atomic `pending -> executing` claim; add `expiresAt` + version binding; render canonical server summary + all fields; drop `confirmPrivacy`; log all executions to `activity_events`. | 6h | **YES** |
| **HLX-SEC-013** | **High** | Publishing State Machine | `publishing/service.ts:806-912` | Editing `published` items does not reset approval; `searchKeywords`/`deviceCategory` skip scan & reset; `PATCH` discards redacted text and lets `content:write` self-set `privacyReviewed: true`; `approveContentItem` ignores unresolved `privacyFlags` when `privacyReviewed === true`. | Reset approval on `published` edits; scan all fields + media captions; persist redacted text; forbid `content:write` bypassing review; block approval on any unresolved flag. | 4h | **YES** |
| **HLX-SEC-014** | **High** | Outreach Relay & Abuse | `outreach/service.ts:247-336`, `identity/sms.ts:27-76` | Arbitrary external email/international E.164 recipient relay on shared platform Resend/Twilio credentials; unvalidated `contactId`/`templateId` FK links; zero rate limits, spend caps, or idempotency keys; UCS-2 smart quotes inflate SMS segments. | Bind recipient to verified customer contacts; validate FKs; add rate/daily caps, `+61` default, GSM-7 normalization, idempotency keys. | 5h | No (P1) |
| **HLX-SEC-015** | **High** | Husky Email Phishing | `husky/src/cases/emails.ts:58-60,117,138-140` | `linkify()` runs on ALL `{ p }` paragraphs including untrusted customer `name`/`brand`/`model`, allowing DKIM-signed phishing links sent from Husky's Resend domain to arbitrary victim emails. | Restrict `linkify()` solely to trusted `${ctx.siteUrl}/track` paragraph. | 30m | **YES** |
| **HLX-SEC-016** | **High** | Husky Media Cache | `husky/src/app/api/work-media/[id]/route.ts:27,37` | `Cache-Control: public, max-age=31536000, s-maxage=31536000, immutable` keeps retracted/PII-contaminated repair photos served from CDN/browser caches for 1 year after unpublish. | Switch to `s-maxage=300, must-revalidate` + explicit cache purge on unpublish. | 1h | **YES** |
| **HLX-SEC-017** | **High** | Repair Media & EXIF | `publishing/service.ts:504-520`, `media-sanitize.ts:111-120,213-245` | Full `arrayBuffer()` read before `file.size` check (Worker OOM); raw unstripped EXIF/GPS saved to R2; progressive JPEG/post-EOI & WebP denylist bypasses; `/view` omits `no-store`/`CSP`/`CORP`. | Check size before buffer; strip EXIF at upload (strict WebP allowlist + EOI truncate); harden preview headers. | 4h | No (P1) |
| **HLX-SEC-018** | **Medium** | Outbound SSRF & Mock Site | `publishing/connector.ts:46-83,207-209`, `service.ts:1174-1241`, `mock-receiver.ts:287-339`, `PublishingPages.tsx:604` | `redirect: "follow"` leaks Bearer/enables SSRF; no fetch timeout; missing single-label/NAT64/multicast/reserved blocks; in-process `/api/mock-website/` hijack active in staging; orphaned mock media on unpublish; unvalidated `liveUrl` link. | `redirect: "manual"`, 10s timeout, complete IP blocklist, restrict mock intercept to dev + matching origin, clean mock media, validate `liveUrl`. | 4h | No (P1) |
| **HLX-SEC-019** | **Medium-High** | Logs & Credential Leaks | `lib/runtime.ts:25-27`, `identity/email.ts:40-81`, `sms.ts:79-85`, `memberships/routes.ts:80` | `allowsLoggedLinks` returns `true` on `staging` (logging plaintext passwords/magic links); prod logs emit customer emails/names/Twilio errors; raw `acceptUrl` returned in prod JSON. | Restrict `allowsLoggedLinks` to local `development` only; omit `acceptUrl` in prod JSON; scrub PII/errors from logs. | 2h | No (P1) |
| **HLX-SEC-020** | **Medium** | CSRF & `GET` Mutation | `apps/api/src/index.ts:39-116`, `portal/routes/messages.ts:42-54` | No `Origin`/`Sec-Fetch-Site` CSRF middleware on non-auth mutations; `GET /api/customers/:id/messages` mutates `markMessagesSeen`. | Add Origin/Fetch-Metadata middleware on cookie-auth mutations; move `markMessagesSeen` to `POST`. | 3h | No (P1) |
| **HLX-SEC-021** | **Medium** | Ingest / Cron / Query DoS | `ocp/ingest/routes.ts:32`, `ocp/observability/service.ts:464,1063`, `index.ts:138`, `rate-limit.ts:110` | No ingest body cap; arbitrary `occurredAt` backdating; unbounded `.all()` reads (`getHeatmapReport`, `getWebsiteHealth`, `search_workspace`); rate limiter fails open; cron uses `Promise.all`; `generate-content` / `check-now` unthrottled. | 64KB cap, timestamp clamp, per-key quotas, `.limit()` bounds, `Promise.allSettled`, rate limits. | 4h | No (P1) |
| **HLX-SEC-022** | **Medium** | Notifications, Tools & Signoffs | `watcher.ts:86-121,182`, `intelligence/routes.ts:688-720`, `sw.js:68`, `signoffs.ts:121,348`, `tools.ts:1029,1146,1340` | Revoked staff read/receive reminders; `sw.js` opens URLs without origin check; `agentPrompt` auto-submits interpolated text; `viewer` reads `publicToken` & calls paid LLM; TOCTOU on `respondToSignoff`/invite accept; `portal` module unchecked in 2 tools; `projects.agreed` exposed to non-finance. | Re-check membership+allowlist; origin-check `sw.js`; prefill ID-only prompts; gate `viewer`; atomic conditional SQL updates; enforce `portal` & `finance:manage`. | 6h | No (P1) |
| **HLX-SEC-023** | **Low** | Local Dev & Misc | `dev-auth.ts:11-30`, `auth-redirect.ts:2-13`, `health/routes.ts:53`, `husky/tavelle.ts:126` | `DEV_AUTH_BYPASS` accepts RFC1918/Tailnet hosts with auto-admin (LAN exposure when local server runs); `sanitizeNextPath` allows `/\evil.com`; `/api/hello` leaks `ENVIRONMENT`; Husky `tavelle.ts` embeds webhook token in URL path; `container.ts:44` checks `VERCEL_ENV` not `NODE_ENV`. | Restrict `isLocalDevHost` or opt-in LAN flag; reject `\\`; scrub `/api/hello`; move lead token to header + HMAC. | 2h | No (P2) |
| **HLX-SEC-024** | **Medium** | Dependency / Cryptographic | `ClientLaunchWizard.tsx:24-37`, `publishing/crypto.ts:42-81`, `businesses.ts:28`, `portal.ts:295`, `track/actions.ts:47` | See [CRYPTOGRAPHY_AND_PQC_AUDIT.md](./CRYPTOGRAPHY_AND_PQC_AUDIT.md): **`HLX-CRYPTO-001` (High)** 18.98-bit password generator; **`002` (Med)** unsalted SHA-256 KDF/reuse/no AAD; **`003` (High)** plaintext D1 capability tokens; **`004` (Med)** unsalted IP hash; **`005` (Low)** `sslmode=require`. | Replace generator, HKDF+AAD+dedicated key, hash tokens at rest, keyed HMAC IP hash, `verify-full`. | 6h | `001` **YES** |

*(Evidence & automated proofs for key findings: `apps/api/test/security-audit-regression.test.ts`, `packages/ocp-web/src/privacy-security.test.ts`, `husky-tech-repairs-v2/tests/unit/security-audit-regression.test.ts`.)*

---

## D. Privacy Findings

Full assessment & policy draft: [PRIVACY_IMPACT_ASSESSMENT.md](./PRIVACY_IMPACT_ASSESSMENT.md).

- **`HLX-PRIV-001` (High):** Husky `v0.2-draft` privacy policy directly contradicts code: claims Gemini receives "aggregated metrics only" (Intelligence sends full customer PII!), claims erasure unlinks analytics (`anonymiseClientAttribution()` is dead code), claims 24-month rollup / 30-day raw retention (only `ocp_events_raw` prunes), misstates cookie count & omits `husky_track` / `browserFamily` / IP hashing.
- **`HLX-PRIV-002` (High):** Opt-out & GPC bypasses in `TrackEnquiryDone.tsx`, legacy `WebsiteTracker.tsx`, `BookingForm.tsx` mid-form opt-out, `@hyperlynx/ocp-web` when `localStorage` throws (no in-memory opt-out flag), `optOut()` leaving `sessionStorage["ocp_session_v1"]`, cross-tab `transport.flush()`, and ignored HTTP `Sec-GPC: 1`.
- **`HLX-PRIV-003` (High):** Unconfirmed Google Gemini billing tier (OAIC warns against Free Tier training/human review for PI!) + unredacted customer PII in Intelligence tools + private `technicianNotes`/`fileName` sent in `publishing/generate.ts`.
- **`HLX-PRIV-004` (Medium-High):** `anonymiseClientAttribution()` is dead code & leaves `opportunityId`/`repairRecordId`/`externalReference`/`sessionKey`; `recordLeadAttribution` injects synthetic `srv_<clientId>` into `ocp_sessions` & `ocp_events_raw`; `ocp_sessions`, `ocp_daily_*`, `ocp_heatmap_buckets`, `website_events`, `track_attempts` never pruned.
- **`HLX-PRIV-005` (High — *Spam Act 2003*):** Default SMS templates advertise `"Reply STOP to opt out"`, yet zero Twilio/Resend inbound webhooks, suppression tables, or opt-out checks exist; emails lack `List-Unsubscribe`; legal entity/ABN `undefined`.
- **`HLX-PRIV-006` (High):** Unscrubbed PII in click `label` (`textContent`), URL paths, UTMs, and `ocp_events_raw.payload_json`; error scrubber misses `tvl_conn_`, `Bearer`, JWTs, `AIza`, `AC`/`SK`, dotted/parenthesized phone numbers.
- **`HLX-PRIV-007` (Medium):** Raw client IPs stored briefly in D1 `rate_limits.key`; unsalted SHA-256 IP hashes stored indefinitely in Husky Neon `track_attempts`; OS lock-screen Web Push previews (`sw.js`) show customer names/invoice totals.
- **`HLX-PRIV-008` (Governance):** Unconfirmed legal entity names, ABNs, corporate relationship (HyperLynx vs Husky), privacy contact email, actual DB regions, retention periods, and qualified legal review. (`reviewed: false` preserved unchanged.)

---

## E. Verification Matrix Summary

See complete control matrix, multi-tenant matrix, and 28-tool AI audit table in [SECURITY_TEST_MATRIX.md](./SECURITY_TEST_MATRIX.md).
- **Verified strong controls:** `DEV_AUTH_BYPASS` prod fail-closed, `BETTER_AUTH_SECRET` fail-closed, magic-link hashed single-use tokens, core CRM/portal tenant isolation, `ocp_pub_*` write-only read denial, zero-payload Web Push, zero-LLM cron watcher, `get_lead_attribution_summary` identifier stripping, magic-byte image checks, zero secrets in tracked git, live TLS 1.3 `X25519MLKEM768` on Tavelle CF Workers.
- **Confirmed failures / gaps:** All findings catalogued above (`HLX-SEC-001`..`024`, `HLX-PRIV-001`..`007`).

---

## F. Phased Remediation Plan

Full actionable checklist: [PREPRODUCTION_CHECKLIST.md](./PREPRODUCTION_CHECKLIST.md).
1. **Phase A — Immediate Production Blockers (~35–40h + console rotations):** Rotate chat-shared keys & Luke password, confirm Gemini Paid Tier/Vertex AI, move `GEMINI_API_KEY` to header, upgrade Husky `next`+`zod`+lockfile, fix `HLX-SEC-001`, `002`, `005`, `006`, `007`, `008`, `009`, `010`, `012`, `013`, `015`, `016`, `HLX-CRYPTO-001`, `HLX-PRIV-001`/`002`, and convert all P0 `it.fails` tests to passing `it` tests.
2. **Phase B — Necessary Pilot Improvements (~35–45h):** Handshake redesign + nonce table + cascading revoke, outreach recipient binding + STOP/unsubscribe webhooks, upload-time EXIF stripping, SSRF `redirect: "manual"` + timeouts, CSRF middleware, ingest quotas & query `.limit()` bounds, HKDF+AAD connector crypto, hashed D1 capability tokens, keyed IP hashing, retention crons for all telemetry tables, `allowsLoggedLinks` restricted to local dev, log scrubbing.
3. **Phase C — Platform & TAP Maturity:** Explicit `access_scope` schema column, MFA for owners/finance, per-business Resend/Twilio senders, Vertex AI ZDR + AI opt-out, OCP Control Plane posture reporting, CI audit gates, optional envelope encryption/CMK.

---

## G. Proposed Reusable HyperLynx Security & Cryptographic Baseline

Created in `docs/security/` (adopted across Tavelle, OCP, Husky, CheapGeek, and future TAP deployments):
- [SECURITY_BASELINE.md](./SECURITY_BASELINE.md) — normative standard (`v1.0.0-draft`, protocol `2026-03`)
- [security-baseline.json](./security-baseline.json) — machine-readable contract & future manifest posture schema
- [THREAT_MODEL.md](./THREAT_MODEL.md) — trust boundaries, Mermaid data-flow diagram, multi-OCP blast radius
- [DATA_INVENTORY.md](./DATA_INVENTORY.md) — lifecycle retention, DSAR erasure, offboarding & DR plan
- [PRIVACY_IMPACT_ASSESSMENT.md](./PRIVACY_IMPACT_ASSESSMENT.md) — OAIC/ACMA assessment & `v0.2-draft` line-by-line review
- [PREPRODUCTION_CHECKLIST.md](./PREPRODUCTION_CHECKLIST.md) — Phase A/B/C release gates
- [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) — IR playbook, single-tenant isolation & NDB assessment
- [SECURITY_TEST_MATRIX.md](./SECURITY_TEST_MATRIX.md) — verification matrix, multi-tenant matrix, 28-tool AI audit
- [CRYPTOGRAPHY_AND_PQC_AUDIT.md](./CRYPTOGRAPHY_AND_PQC_AUDIT.md) — full crypto inventory, live PQC probe results, agility roadmap

---

## H. Production Deployment Decision

### **VERDICT: `NO-GO`**

Real customer enquiries, repair photographs, financial records, and live outreach **MUST NOT** run on the current build until **Phase A (Immediate Production Blockers)** is resolved and verified.

**Evidence & Exit Criteria to reach `CONDITIONAL GO` for the controlled Husky pilot:**
1. All **4 Critical** issues (`HLX-SEC-001`, `HLX-SEC-002`, `HLX-SEC-003`, chat-shared credential rotation) and all P0 **High** blockers (`HLX-SEC-004`–`010`, `012`, `013`, `015`, `016`, `HLX-CRYPTO-001`, `HLX-PRIV-001`/`002`) are remediated and deployed to staging.
2. Google Gemini API billing tier is confirmed Paid/Vertex AI (non-training DPA).
3. Husky `v0.2-draft` privacy policy contradictions are resolved and legal entities/ABNs/contacts are confirmed.
4. Every P0 `it.fails(...)` proof in the three new security regression suites is converted to a standard passing `it(...)` test, and `pnpm test`, Husky `npm test`, and `npm ci` pass cleanly.
5. **Known limitations remaining for this audit:** Live production Vercel (`husky`), Neon PostgreSQL, and Cloudflare Worker egress TLS handshakes (Gemini/Resend/Twilio) could not be independently probed for `X25519MLKEM768` from the local workspace; billing tiers, D1/R2 backup settings, and actual console regions require verification directly inside each provider dashboard.
