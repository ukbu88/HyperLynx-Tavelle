# HyperLynx Security & Cryptographic Baseline (`v1.0-draft`)

**Version:** `1.0.0-draft`  
**Protocol Compatibility:** Universal Website Connector `v2026-01`, OCP Control Plane `2026-03`  
**Applicable Platforms:** Tavelle, HyperLynx OCP, Dispatch Sites, CheapGeek, and future TAP / NexRail deployments  
**Status:** Draft for pre-production review — derived from the 2026-12-22 pre-production audit.

---

## 1. Scope & Governance

This standard defines the minimum technical security, privacy, and cryptographic controls required before any HyperLynx application, website connector, or tenant workspace handles real customer personal information (PI), repair records, financial transactions, or AI-assisted workflows.

Core principles:
1. **Fail closed by default.** Missing environment flags, missing permissions, missing tenant IDs, or broken allowlists must deny access and disable dev conveniences.
2. **Server-side authority only.** Frontends, hidden form fields, self-declared manifests, and AI models are untrusted inputs — never authorization boundaries.
3. **Reusable platform standard.** Controls live at the OCP / platform layer so every connected website inherits them instead of re-implementing ad-hoc security.
4. **Evidence over intent.** No control, privacy claim, or post-quantum cryptographic protection may be reported as active without reproducible verification.

---

## 2. Authentication & Session Standards

- **Identity library:** Managed auth (`better-auth`) backed by D1/SQL server-side sessions; no custom password or session crypto.
- **Password hashing:** Modern memory-hard KDF (`scrypt` with `N >= 16384`, `r = 16`, `p = 1`, `dkLen = 64` or stronger Argon2id; target `N >= 65536` as runtime CPU budgets allow). Constant-time comparison required for derived hashes.
- **Password generation:** Any generated credential must provide **≥ 64 bits of CSPRNG entropy** (never client-side low-entropy word lists). Prefer single-use password-setup or magic-link invites over staff-chosen plaintext passwords.
- **Never transmit plaintext passwords** in email, SMS, API JSON responses, or logs.
- **Invite-only & verified email:** During invite-only operations, disable open unverified self-signup (or enforce `requireEmailVerification: true` + `autoSignIn: false`). Invite acceptance MUST require verified mailbox ownership (`emailVerified === true`).
- **Magic links:** ≥ 128-bit CSPRNG token, hashed at rest (SHA-256), TTL ≤ 30 minutes, atomic single-use consumption.
- **Session security:** `HttpOnly`, `SameSite=Lax`, `Secure` (`__Secure-` prefix outside local development). All active sessions MUST be revoked on password reset, account compromise, role demotion, or membership removal.
- **Development bypasses (`DEV_AUTH_BYPASS`):**
  - Strictly gated on ALL three conditions: explicit `ENVIRONMENT === "development"`, explicit `DEV_AUTH_BYPASS === "1"`, and local loopback hostname (avoid wide RFC1918/LAN auto-admin unless explicitly opted in).
  - Production/missing `ENVIRONMENT` MUST fail closed to `"production"`.
  - Production fallback secrets MUST throw unconditionally if `BETTER_AUTH_SECRET` is missing or `< 32` characters.
- **Rate limiting:** D1/edge-backed rate limits on all auth endpoints (`POST` and `GET` magic-link verification, invite acceptance, portal login, password reset). Return generic error messages to avoid account enumeration.

---

## 3. Authorisation & Multi-Tenant Isolation

- **Server-derived `TenantContext`:** `orgId`, `businessId`, `role`, `membershipId`, and enabled `modules` MUST come exclusively from verified server-side session + active `memberships` + `membership_business_access`. Never trust body/query/cookie values directly.
- **Explicit business access scope:** Replace fail-open "0 allowlist rows = all businesses" semantics with an explicit `accessScope: "all" | "restricted"` column on `memberships`. Deleting a business MUST fail closed (0 access), never widen access.
- **Complete business allowlist enforcement:** Every `/businesses/:id/*` endpoint, `/org/overview`, `/ocp/v1/registry*`, notification fan-out, and webhook/key management route MUST verify `isBusinessAllowedForUser` for restricted admins, members, and viewers.
- **Escalation prevention:** Business-restricted admins MUST NOT invite unrestricted admins, widen `membership_business_access`, or edit businesses outside their allowlist.
- **Module + permission gates:** Both module availability (`crm`, `sales`, `projects`, `portal`, `financials`, `publishing`, `pages`, `documents`, `tasks`, `calendar`) and RBAC permissions (`client:read`, `client:write`, `finance:manage`, `content:approve`, `content:publish`, `org:manage`) MUST be enforced on every API route and every AI tool.
- **Foreign-key tenant validation:** Any caller-supplied reference ID (`clientId`, `contactId`, `templateId`, `connectionId`, `contentItemId`, `opportunityId`) MUST be verified to belong to `(orgId, businessId)` before insert/update (preventing cross-tenant FK links and existence oracles).
- **Financial field redaction:** Monetary fields (`agreedCents`, `depositCents`, `balanceCents`, deal `value`, invoice totals) MUST be omitted when `!can(role, "finance:manage")`.
- **Client portal isolation:** Portal routes resolve exclusively from `portal_access` (`status = "active"`), active business, enabled `portal` module, and non-deleted client record. Portal users MUST have `tenant = null` on staff routes.

---

## 4. OCP Connector & Handshake Security

- **Separate authentication from signing secret:** Do NOT transmit the HMAC secret in `Authorization: Bearer`. Identify connections via a non-secret connection ID (`X-Tavelle-Connection-Id`) and prove possession via HMAC-SHA256.
- **O(1) lookup & uniform errors:** Look up connections by indexed `connection_id` or `credential_hash` (never O(N) global decryption across tenants). Return a single generic `401` error for all auth failures.
- **Canonical HMAC payload:** Sign `` `${method}\n${path}\n${protocolVersion}\n${timestamp}\n${nonce}\n${sha256Hex(rawBody)}` `` with constant-time digest comparison (`crypto.subtle.timingSafeEqual` / `node:crypto.timingSafeEqual`).
- **Replay protection:** Enforce a ±5-minute timestamp window AND persist seen `(connection_id, nonce)` / `idempotency_key` values in D1 (pruned after 10 minutes). Enforce monotonic `version` checks on publishing receivers so replayed publishes cannot resurrect unpublished items.
- **Rotation & cascading revocation:** Provide explicit credential rotation (`POST /api/website-connections/:id/rotate`). Revoking a `website_connection` MUST immediately block outbound publishing, inbound handshakes, AND cascade-disable linked `ocp_environments` / `ingest_key` (or require explicit separation warning).
- **Capability enforcement:** Handshakes may only request capabilities within server-approved policy limits; self-declared manifests MUST NOT unilaterally grant privileges or raise `retentionDays`. Ingest/publish services MUST enforce enabled capabilities server-side.
- **Outbound SSRF protection:**
  - Require `https://` outside local `development`.
  - Reject loopback, RFC1918, CGNAT (`100.64/10`), link-local (`169.254/16`), multicast/reserved (`224.0.0.0/4`, `240.0.0.0/4`), single-label hostnames, embedded URL credentials, IPv6 ULA (`fc00::/7`), link-local (`fe80::/10`), NAT64 (`64:ff9b::/96`), multicast (`ff00::/8`), and all IPv4-mapped IPv6 forms.
  - Set `redirect: "manual"` (reject 3xx responses), re-validate at dispatch time, and enforce `AbortSignal.timeout(10_000)`.
  - Restrict in-process mock-website routing strictly to `development` and matching origin.
- **Registry/Graph output hygiene:** Scope `/api/ocp/v1/registry*` to authorised orgs/businesses; fail closed if `orgId` is missing for `scope: "org"`; never export secrets or full `ingestKey`s; escape Mermaid/graph labels.

---

## 5. Public Observability & Privacy-by-Design Defaults

- **Write-only public keys (`ocp_pub_*`):** Public keys are discoverable, not secret. They MUST NOT grant read, admin, handshake, or control-plane mutation access (`appVersion`, `healthStatus` overrides).
- **No client-forged commercial conversions:** Public ingest endpoints (`/api/ocp/v1/events/:ingestKey`, legacy `/api/collect/:key`) MUST reject `conversion_confirmed` / `enquiry_submitted` / `booking_submitted` into confirmed business KPIs. Confirmed conversions may only be recorded server-side via authenticated lead/booking ingestion.
- **DoS & cardinality caps:** Enforce raw body size limit (≤ 64 KB) before parsing, clamp `occurredAt` within reasonable bounds (e.g., ±24h), cap batch size, enforce per-`ingestKey` and per-business rate limits, limit unbounded read queries (`.limit()` + mandatory date range), and cap distinct paths/buckets per day.
- **No raw IP retention:** Avoid storing raw client IP addresses in D1 or Postgres; use keyed HMAC-SHA256 with a rotating daily salt for rate-limiting/abuse keys, and prune promptly.
- **Privacy defaults (`@hyperlynx/ocp-web`):**
  - Default exclusion of `/api`, `/track`, `/portal`, `/admin` (URL-decoded prefix check, enforced BOTH client-side and server-side).
  - Never collect form contents, keystrokes, passwords, names, emails, phones, or auth tokens.
  - Scrub click `label` text, URL path segments, UTMs, `title`, and error strings (including `tvl_conn_`, `Bearer`, JWTs, `AIza`, `AC`/`SK`, dotted/parenthesized phones).
  - Maintain an **in-memory opt-out flag** alongside `localStorage` so opt-out works even when storage throws; purge `sessionStorage` and detach listeners on `optOut()`; re-check consent inside `transport.flush()` for cross-tab opt-out; honour `navigator.globalPrivacyControl` AND HTTP `Sec-GPC: 1`.
  - Do NOT create synthetic `srv_<clientId>` session IDs inside telemetry tables.
- **Accurate terminology:** Never describe pseudonymous telemetry linked to enquiries as "anonymous", and never claim "sessionStorage-only" when `localStorage` holds consent preferences.
- **Verified retention & erasure:** Every telemetry table (`ocp_events_raw`, `ocp_sessions`, `ocp_daily_*`, `ocp_heatmap_buckets`, `ocp_lead_attributions`, legacy `website_events`, `track_attempts`) MUST have an active, batched cron pruning job. Customer erasure MUST cleanly unlink/anonymise `clientId`, `opportunityId`, `repairRecordId`, `externalReference`, and `sessionKey`.

---

## 6. AI Agent & Intelligence Security

- **Untrusted data boundary:** Never interpolate untrusted customer names, page titles, reminder titles, `uiContext`, or raw tool outputs directly into `systemInstruction`. Wrap external/user text in strict untrusted-data delimiters and bound lengths.
- **Direct-write restrictions:** `remember_user_fact`, `forget_user_fact`, `set_reminder`, `update_reminder`, and `ui_switch_business` MUST NOT execute silently from untrusted indirect context. Require explicit user confirmation / proposal cards (or restrict to verified user intent with visible `source: "agent"` badges).
- **Proposal lifecycle (`agent_action_proposals`):**
  - Atomic claim (`UPDATE ... SET status = 'executing' WHERE id = ? AND status = 'pending' AND expires_at > ? RETURNING *`) before side effects.
  - Short TTL (`expiresAt`, e.g., 15–30 minutes).
  - Target resource version/state binding (prevent overwriting published items or closed deals).
  - Canonical server-derived summary displaying ALL mutated parameters in the approval card (never rely solely on AI-authored `title`/`summary`).
  - Remove `confirmPrivacy: true` from AI `approve_content` proposals.
  - Re-verify live module + RBAC permission at execution time (already implemented).
- **Audit logging:** Log every proposal creation, approval, execution, failure, and dismissal into `activity_events` inside domain services (not HTTP route handlers only).
- **Memory governance:** Scope edit/delete strictly by `(orgId, userId, businessId)` (with `businessId IS NULL` for personal). Enforce hard total cap including pinned memories. Display `source` (`user` vs `agent`) in the UI.
- **Third-party AI provider controls (Google Gemini):**
  - Always send API keys via the `x-goog-api-key` header — **never** in URL query strings (especially with observability traces enabled).
  - Require verified **Paid Tier / Enterprise / Vertex AI** DPA (no free-tier training or human review) before sending any personal information.
  - Minimize and redact customer PII before model calls; provide tenant-level AI opt-out.
  - Apply rate limits and token/cost budgets to all LLM-invoking endpoints (`turn*`, `generate-content`).
- **Role gating:** Exclude read-only `viewer` from mutating memories/reminders and invoking metered LLM calls unless explicitly opted in.

---

## 7. Media, Publishing & Outreach Standards

- **Upload validation:** Check `file.size` **before** buffering into memory (`arrayBuffer()`). Verify MIME allowlist AND magic bytes (`image/jpeg`, `image/png`, `image/webp`); never accept SVG/HTML masquerading as images.
- **Metadata stripping at upload time:** Strip EXIF, GPS, XMP, IPTC, and trailing bytes **before** writing to R2. Use strict WebP chunk allowlisting and progressive-safe JPEG scanning through `EOI` (`FF D9`). Reject malformed containers instead of storing unstripped bytes.
- **Private vs public R2 separation:** Keep operational R2 keys private under `org/{orgId}/biz/{businessId}/...` with zero public bucket URL. Serve authenticated previews with `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'`, `X-Content-Type-Options: nosniff`, and `Cross-Origin-Resource-Policy: same-origin`.
- **Publishing state machine:**
  - Editing substantive fields (including `searchKeywords`, `deviceCategory`, media captions/altText) on `approved`, `scheduled`, **or `published`** items MUST require re-approval (reset to `draft` or create draft revision).
  - Persist redacted output from PII scanning; forbid `content:write` from bypassing `privacyReviewed`.
  - Block approval unconditionally while any `privacyFlags` remain unresolved.
  - Scan/redact linked customer/contact names and never send private `technicianNotes` or raw filenames to external AI models.
  - Validate `liveUrl` schemes (`https://` only outside dev).
- **Retracted media caching:** Public published media endpoints MUST use short edge TTLs (`s-maxage=300, must-revalidate`) and purge caches immediately on unpublish — never `immutable` 1-year caching for retractable repair photos.
- **Outreach (Resend & Twilio):**
  - Bind recipients to verified contacts of the target `clientId` (or require elevated `org:manage` for ad-hoc sends). Validate `contactId` and `templateId` ownership.
  - Enforce per-business/per-user rate limits, daily volume/spend caps, GSM-7 normalization, country allowlists (e.g., `+61`), and idempotency keys.
  - Implement signature-verified inbound Twilio (`X-Twilio-Signature`) and Resend (Svix) webhooks, a persistent `outreach_suppressions` table, pre-send suppression checks, and `List-Unsubscribe` headers on commercial/marketing messages.
  - Separate purely factual/transactional messages from commercial/marketing messages (no upsells/promos inside receipts or booking confirmations).
  - Do not allow user-controlled strings to be auto-linkified inside HTML emails.

---

## 8. Data Classification

| Tier | Label | Examples | Minimum Controls |
|---|---|---|---|
| **T1** | `Public` | Published repair cases, public pages, static assets, blog posts | HTTPS, integrity checks, review/approval before publish |
| **T2** | `Internal` | Operational SOPs, aggregate analytics rollups, package/capability registry | Authenticated staff RBAC, tenant scoping |
| **T3** | `Confidential` | Customer PII (name, email, phone, suburb), enquiries, repair records, private photos, AI chat history, outreach messages, pseudonymous linked session data | Strict `(orgId, businessId)` isolation, audit logging, retention/erasure, PII-minimized AI processing, DPA-covered processors |
| **T4** | `Restricted` | API keys, HMAC secrets, DB credentials, session tokens, password hashes, VAPID private keys, bank/BSB/PayID details, signed agreements, `public_token` / `inbound_lead_token` | Never logged, never in frontend bundles or URLs, hashed or HKDF/AES-256-GCM encrypted at rest with AAD, rotated on schedule & exposure |

---

## 9. Hybrid Post-Quantum Cryptography & Cryptographic Agility Baseline

- **Transport (Target):** Enforce `TLSv1.3` with hybrid post-quantum key exchange **`X25519MLKEM768`** (FIPS 203 ML-KEM-768 + X25519) with classical `X25519` fallback on every hop where runtime/provider supports it.
- **At-rest & symmetric crypto:** AES-256-GCM (random 96-bit IV, AAD bound to row/tenant context, HKDF-SHA-256 domain-separated key derivation with dedicated `CONNECTOR_SECRET_KEY`), HMAC-SHA256, SHA-256, and memory-hard password KDFs remain quantum-safe against Grover's algorithm (≥ 128-bit post-quantum security margin).
- **No custom crypto:** Use Web Crypto API, `node:crypto`, or audited standard libraries exclusively.
- **Versioned agility:** Prefix encrypted secrets/envelopes with key-version tags (e.g., `v1:<iv>:<ciphertext>`) so keys and algorithms can rotate without downtime or breaking historical records.
- **NIST roadmap tracking:** Track FIPS 203 (ML-KEM), FIPS 204 (ML-DSA), and FIPS 205 (SLH-DSA) provider support across Cloudflare, Vercel, Neon, Google, Resend, and Twilio.
- **Truthful reporting:** Never label an environment "fully post-quantum protected" while certificate chains, internal transit, or third-party outbound hops remain classical or unverified.

---

## 10. Security Headers, Cookies & CSRF

- Apply to **both** API responses **and** SPA static assets (e.g., `apps/web/public/_headers` on Cloudflare Workers Assets; `next.config.ts` on Next.js):
  - `Content-Security-Policy` (strict `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`)
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- **CSRF defense:** Enforce `Origin` allowlist verification and/or `Sec-Fetch-Site: same-origin` plus custom header on all cookie-authenticated mutating routes (`POST`/`PUT`/`PATCH`/`DELETE`), and forbid state mutations on `GET` requests.
- **Functional cookies:** Always set `HttpOnly`, `SameSite=Lax`, and `Secure` in production. Never trust unsigned client cookies as authorization or rate-limit bypasses.

---

## 11. Logging, Testing & Incident Response

- **Log hygiene:** Restrict `allowsLoggedLinks` strictly to local `development` (never `staging` or `production`). Never log emails, phone numbers, subjects with names, plaintext passwords, raw API keys, URL query strings with secrets, or raw provider error bodies.
- **Mandatory negative security tests:** Every release candidate must pass automated negative tests covering all 17 categories in `security-baseline.json` (auth bypass denial, cross-org denial, cross-business denial, RBAC denial, connector auth/revocation, replay denial, write-only `ocp_pub_*`, malformed events, privacy exclusions, opt-out/GPC, AI tool gates, proposal integrity, private media, unapproved publishing, unauthorised outreach, retention pruning, secret/log scrubbing).
- **Supply chain:** Run `pnpm audit` / `npm audit` on every release, verify lockfile integrity (`npm ci` clean), and track vendored package SHA-256 hashes inside the OCP Control Plane.

---

## 12. OCP Control Plane Security Posture Schema (Future Manifest Reporting)

Connected applications and environments (`hyperlynx.manifest.json` and `GET /api/ocp/v1/registry`) should evolve to report machine-readable security posture fields:

```json
{
  "securityBaselineVersion": "1.0.0-draft",
  "softwareVersion": "0.1.0",
  "verificationStatus": "pending | verified | failed",
  "credentialRotationStatus": "current | rotation_due | compromised",
  "openFindingsCount": { "critical": 0, "high": 0, "medium": 0, "low": 0 },
  "privacyPolicyReviewed": false,
  "pqcTransportVerified": {
    "ingress": "verified_x25519mlkem768 | classical_only | unverified",
    "egressToOcp": "unverified",
    "database": "unverified",
    "thirdPartyApis": "unverified"
  },
  "deploymentReadiness": "no-go | conditional-go | go"
}
```
