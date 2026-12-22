# HyperLynx × Husky — Pre-Production Security Checklist

**Baseline Version:** `1.0.0-draft`  
**Audit Date:** 2026-12-22  
**Current Gate Status:** **NO-GO** (Phase A items unresolved)

---

## Phase A — Immediate Production Blockers (P0 · Must Pass Before Live Pilot)

### Credentials & Secrets Rotation (Provider Console — Do Not Share in Chat!)
- [ ] Rotate **Resend API key** (`EMAIL_API_KEY` / `RESEND_API_KEY`) — previously shared in chat.
- [ ] Rotate **Twilio Auth Token** (`TWILIO_AUTH_TOKEN`) — previously shared in chat; verify account spending limit/geo permissions (Australia `+61` only).
- [ ] Rotate **Google Gemini API key** (`GEMINI_API_KEY`) — previously shared in chat AND sent via URL query string (`publishing/generate.ts:375`) with Workers traces enabled.
- [ ] Move `GEMINI_API_KEY` to `x-goog-api-key` header in `apps/api/src/modules/publishing/generate.ts:375`.
- [ ] Confirm **Google Gemini billing tier** is **Paid Tier / Vertex AI** (DPA-covered; zero model training / zero human review).
- [ ] Change **Luke's Tavelle account password** (`team@huskytechrepairs.com.au`) — previously shared in chat; ensure ≥ 12-char unique password / magic-link login.
- [ ] Generate fresh **`BETTER_AUTH_SECRET`** (≥ 32 bytes CSPRNG), dedicated **`CONNECTOR_SECRET_KEY`** (separate from `BETTER_AUTH_SECRET`), fresh **`TAVELLE_CONNECTOR_SECRET`**, **`TAVELLE_LEAD_WEBHOOK_URL`** token, **`HUSKY_SYNC_CRON_SECRET`**, and verify **VAPID private key**.
- [ ] Set `ENVIRONMENT` / `BETTER_AUTH_SECRET` properly in Cloudflare Worker production secrets (confirm zero `.dev.vars` values copied).

### Critical & High Security Fixes (Tavelle)
- [ ] **`HLX-SEC-001` (Critical):** Fix `ensureClientCredentialAccount` (`apps/api/src/modules/portal/provisioning.ts:66-138`): refuse to overwrite passwords for users with cross-tenant `portal_access`, any `memberships`, or `PLATFORM_ADMIN_EMAILS`; never set `emailVerified: true` without mailbox proof; revoke all `session` rows on password reset; stop sending plaintext passwords over SMS/email/JSON.
- [ ] **`HLX-SEC-002` (Critical):** Fix indirect prompt injection -> persistent memory poisoning: remove untrusted `activeCustomer.name`, `activePage.title`, `uiContext`, and `reminders` from `systemInstruction` (`gemini.ts:122-148`); require explicit user approval for `remember_user_fact`, `forget_user_fact`, `set_reminder`, `update_reminder`, `ui_switch_business`; frame untrusted tool outputs.
- [ ] **`HLX-SEC-005` (High):** Scope `POST /api/messages/run-nudges` (`portal/routes/messages.ts:108-117`) strictly to caller's `(orgId, businessId)` (or platform-admin/cron only); clamp `minAgeSeconds`; enforce `isBusinessAllowedForUser` & drop `PLATFORM_ADMIN_EMAILS` fallback in `resolveStaffAlertTargets`.
- [ ] **`HLX-SEC-006` (High):** Enforce `isBusinessAllowedForUser` on `GET /api/org/overview`, `GET /api/businesses/:id/modules`, `PATCH /api/businesses/:id`, `PUT /api/businesses/:id/modules`, `/businesses/:id/lead-webhook*`, `/businesses/:id/analytics-key*`, `/businesses/:id/portal-settings`, `/api/ocp/v1/registry*`, and prevent restricted-admin escalation via `/invites` & `/members/*`.
- [ ] **`HLX-SEC-007` (High):** Disable open unverified self-signup (or enforce `requireEmailVerification: true` + `autoSignIn: false`) and require `emailVerified === true` in `acceptStaffInvite` / `acceptPortalInvite`.
- [ ] **`HLX-SEC-008` (High):** Add `apps/web/public/_headers` with strict CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` (fixes static assets bypassing `securityHeadersMiddleware`).
- [ ] **`HLX-SEC-010` (High):** Reject `conversion_confirmed` on public `POST /api/ocp/v1/events/:ingestKey` and stop bridging legacy `enquiry_submitted`/`booking_submitted` into `conversion_confirmed`.
- [ ] **`HLX-SEC-012` (High):** Make `agent_action_proposals` execution atomic (`status = 'pending' -> 'executing'`), add `expiresAt` TTL + target resource version binding, render all canonical mutated parameters in `ProposalCard`, and remove `confirmPrivacy: true` from AI `approve_content` proposals.
- [ ] **`HLX-SEC-013` (High):** Reset content approval when editing `published` items (and include `searchKeywords`/`deviceCategory`/media captions); persist redacted scan output; block `content:write` from setting `privacyReviewed: true`; unconditionally block approval while unresolved `privacyFlags` exist.
- [ ] **`HLX-CRYPTO-001` (High):** Replace 18.98-bit password generator in `apps/web/src/app/ClientLaunchWizard.tsx:24-37` with CSPRNG ≥ 64-bit generator (or password-setup link).

### Critical & High Fixes (Husky Website)
- [ ] **`HLX-SEC-003` (Critical — Supply Chain):** Upgrade `next` (`16.3.8` -> patched `>=16.5.3`) and `zod` (`<4.6.6` -> patched `>=4.6.6`), verify compatibility, and regenerate `package-lock.json` (`npm ci` currently fails `EINTEGRITY` on `vendor/hyperlynx-ocp-web-0.1.0.tgz`).
- [ ] **`HLX-SEC-015` (High):** Sign `husky_track` cookie with HMAC + add `secure: process.env.NODE_ENV === 'production'` (`src/app/track/cookie.ts:19-25`); restrict `linkify()` in `src/cases/emails.ts:117` strictly to the trusted `/track` URL block.
- [ ] **`HLX-SEC-016` (High):** Change `/api/work-media/[id]` `Cache-Control` from `immutable` 1-year to short TTL (`s-maxage=300, must-revalidate`) and purge media cache on unpublish.
- [ ] **`HLX-PRIV-001` / `002` (High):** Fix opt-out & GPC bypasses in `TrackEnquiryDone.tsx`, legacy `WebsiteTracker.tsx`, `BookingForm.tsx`, and `@hyperlynx/ocp-web` (`privacy.ts` in-memory opt-out fallback + purge `sessionStorage` + cross-tab `transport.flush()` check).

### Governance & Legal Gate
- [ ] Confirm Husky & HyperLynx legal entities, ABNs, privacy contacts, Gemini tier, actual DB regions, and retention periods.
- [ ] Update Husky `v0.2-draft` privacy policy to eliminate all direct code contradictions (keep `reviewed: false` until formal review).
- [ ] Flip all P0 `it.fails(...)` tests in `security-audit-regression.test.ts`, `privacy-security.test.ts`, and Husky `security-audit-regression.test.ts` to regular passing `it(...)` tests!

---

## Phase B — Necessary Pilot Improvements (P1 · First 2 Weeks of Controlled Pilot)

- [ ] **`HLX-SEC-011`:** Redesign OCP handshake auth (drop raw HMAC secret from `Authorization: Bearer`, use `X-Tavelle-Connection-Id` + O(1) lookup + uniform `401`, canonicalize method/path/protocol/nonce/bodyHash, add D1 nonce replay table, validate `x-tavelle-protocol-version`, add `POST /api/website-connections/:id/rotate`, cascade-disable linked `ocp_environments` on revoke, enforce capabilities & `excludePaths` server-side).
- [ ] **`HLX-SEC-014` & `HLX-PRIV-005`:** Bind outreach recipients to verified customer contacts; validate `contactId`/`templateId` ownership; add per-business rate/spend caps, GSM-7 normalization, `+61` default allowlist, idempotency keys; build signed Twilio `STOP` & Resend bounce/unsubscribe webhooks + `outreach_suppressions` table + `List-Unsubscribe`.
- [ ] **`HLX-SEC-017`:** Check `file.size` before `arrayBuffer()` in repair upload; strip EXIF/GPS at upload time (strict WebP allowlist + progressive-safe JPEG EOI truncation); harden `/repairs/:id/media/:mediaId/view` headers (`no-store`, `CSP`, `CORP`); stop sending private `technicianNotes`/`fileName` to Gemini draft generation; fix credential regex & customer-name redaction.
- [ ] **`HLX-SEC-018`:** Outbound connector SSRF hardening: `redirect: "manual"`, `AbortSignal.timeout(10_000)`, re-validate at dispatch time, block single-label/NAT64/multicast/reserved IPs/URL creds, restrict mock receiver routing strictly to `development` + matching origin; clean up orphaned media on mock unpublish; validate `liveUrl` scheme.
- [ ] **`HLX-SEC-019`:** Restrict `allowsLoggedLinks` to local `development` only (never `staging`!); stop returning `acceptUrl` in prod JSON; scrub emails/phones/subjects/raw errors from structured logs.
- [ ] **`HLX-SEC-020`:** Add CSRF `Origin` / `Sec-Fetch-Site` middleware on cookie-authenticated mutations; move `markMessagesSeen` off `GET /api/customers/:id/messages`; add CSP in `next.config.ts` & API `security-headers.ts`.
- [ ] **`HLX-SEC-021`:** Cap ingest request body (≤ 64 KB), clamp `occurredAt`, add per-`ingestKey` quotas, add `.limit()` + date range filters to observability/search queries, switch cron `Promise.all` to `Promise.allSettled`, batch `pruneExpiredOcpRawEvents`.
- [ ] **`HLX-SEC-022`:** Add active membership + business-allowlist checks in `watcher.ts`, `/api/notifications/latest`, `/api/notifications/:id/read`; fix `sw.js` same-origin click URL check; stop auto-submitting `agentPrompt` from notifications; add `activity_events` audit logs for proposal lifecycle inside services.
- [ ] **`HLX-CRYPTO-002`..`006`:** HKDF-SHA-256 + AAD + `v1:` prefix + dedicated `CONNECTOR_SECRET_KEY`; hash `inbound_lead_token` & `public_token` at rest in D1; keyed HMAC IP hashing in `rate_limits` & Husky `track_attempts` + TTL pruning; `sslmode=verify-full` for CLI `psql` migrations; add `vercel.json` cron for `/api/internal/retry-lead-sync` + `FOR UPDATE SKIP LOCKED` claim.
- [ ] **`HLX-PRIV-003`..`006`:** Remove synthetic `srv_<clientId>` from telemetry; wire & complete `anonymiseClientAttribution()`; add retention crons for `ocp_sessions`, `ocp_daily_*`, `ocp_heatmap_buckets`, `website_events`, `track_attempts`; expand PII scrubbing (`tvl_conn_`, `Bearer`, JWTs, `AIza`, click labels, URL paths, UTMs); honour `Sec-GPC: 1` server-side.
- [ ] Restrict `DEV_AUTH_BYPASS` `isLocalDevHost` to loopback unless explicitly opted in; verify backup/restore procedures (D1 export + Neon PITR).

---

## Phase C — Platform Maturity (P2 · Before CheapGeek / Multi-Tenant / TAP Expansion)

- [ ] Replace fail-open "0 rows = all businesses" with explicit `memberships.access_scope` column (`"all" | "restricted"`).
- [ ] Add MFA (passkey / TOTP) for `owner` / `admin` and `finance:manage` actions.
- [ ] Implement per-business Resend verified domains and Twilio subaccounts.
- [ ] Evaluate Google Cloud Vertex AI (ZDR, regional pinning) and tenant-level AI opt-out controls.
- [ ] Add `hyperlynx.manifest.json` security posture telemetry into OCP Control Plane (`/app/platform`).
- [ ] Add automated CI security gates (`pnpm audit`, `npm audit`, `npm ci`, secret scanning, full negative regression tests).
- [ ] Re-evaluate envelope app-level encryption (DEK/KEK + optional CMK) for TAP / enterprise compliance tiers.
