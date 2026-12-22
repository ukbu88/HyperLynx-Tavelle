# HyperLynx — Cryptographic & Hybrid Post-Quantum (PQC) Audit

**Audit Date:** 2026-12-22  
**Standards Referenced:** NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA), FIPS 205 (SLH-DSA), IETF `X25519MLKEM768` hybrid TLS 1.3 key exchange.  
**Verification Runtime:** Node.js `v26.13.0` (OpenSSL `3.5.9`), Windows `curl 8.23.0` (Schannel).

---

## 1. Cryptographic Inventory

### 1.1 `HyperLynx-Tavelle`

| File & Lines | Primitive / Library | Algorithm & Parameters | Purpose | Assessment / Weakness |
|---|---|---|---|---|
| `apps/api/src/modules/publishing/crypto.ts:30-40` | Web Crypto CSPRNG + SHA-256 | 32 bytes base64url (`tvl_conn_*`) + SHA-256 hex hash | Connector secret generation | **Sound** (256-bit entropy) |
| `apps/api/src/modules/publishing/crypto.ts:42-81`; `service.ts:61-67` | Web Crypto `SHA-256` + `AES-GCM` | 256-bit AES-GCM, 12-byte random IV, `b64url(iv).b64url(ct+tag)`, unsalted SHA-256 KDF, **no AAD** | Encrypt `website_connections.credential_ciphertext` | **`HLX-CRYPTO-002` (Med):** Unsalted SHA-256 KDF (use HKDF); falls back to `BETTER_AUTH_SECRET`; missing AAD; no key-version prefix |
| `apps/api/src/modules/publishing/crypto.ts:84-131` | Web Crypto `HMAC` (`SHA-256`) + JS loop | `sha256=<64-hex>` over `${timestamp}.${rawBody}`, ±5m window | Outbound publish & inbound handshake | **`HLX-SEC-011` (High):** Same secret sent plaintext in Bearer header; no method/path/nonce binding; early length return |
| `apps/api/src/ocp/registry/service.ts:354-380` | `decryptSecret` loop | Decrypts ALL active tenants' secrets sequentially | Inbound handshake auth | **`HLX-SEC-011` (High):** O(N) global DoS + Bearer validity oracle |
| `apps/api/src/modules/identity/auth.ts:1-84`; `@better-auth/utils@0.5.1` | Better Auth `scrypt` + SHA-256 magic link | `scrypt(N=16384, r=16, p=1, dkLen=64)`, 16B salt, NFKC; magic links `storeToken: "hashed"` (182b, 30m) | Staff/portal AuthN & sessions | **Good baseline**; upstream `verifyPassword` uses `===` instead of `timingSafeEqual`; `session.token` unhashed in D1 |
| `apps/web/src/app/ClientLaunchWizard.tsx:24-37` | Browser `crypto.getRandomValues` | 2 of 24 words + 3 digits (`100`–`999`) | Client portal default password generator | **`HLX-CRYPTO-001` (High):** Only **518,400 combinations (~18.98 bits)**! |
| `apps/api/src/modules/portal/provisioning.ts:17-60` | Web Crypto CSPRNG + `hashPassword` | 3 of 128 words + `[1000..9999]` | Server portal password generator | **`HLX-CRYPTO-001` (Med):** **~34.14 bits** (acceptable only with MFA/lockout; below 64-bit target) |
| `apps/api/src/lib/webpush.ts:38-83` | Web Crypto `ECDSA` `P-256` (`ES256`) | RFC 8292 VAPID JWT (`exp: +12h`), zero-payload push | Web Push wakes | **Sound** (zero customer PII on push relays) |
| `apps/api/src/lib/ids.ts:1-11`; `hash.ts:1-8` | `randomUUID` / `getRandomValues` / SHA-256 | 96b `siteKey`, 160b `ingestKey`/`analyticsKey`, 192b `inboundLeadToken`/`publicToken`, 256b invites (SHA-256 hashed) | Tokens & digests | Strong PRNG; invites properly hashed |
| `packages/db/src/schema/businesses.ts:28`; `portal.ts:295` | **None (plaintext in D1)** | Raw `inbound_lead_token` & `public_token` queried via SQL `eq()` | Lead webhook & quote/agreement signing | **`HLX-CRYPTO-003` (High):** Plaintext capability secrets in D1/backups |
| `apps/api/src/modules/publishing/generate.ts:375` | HTTPS query param `?key=` | `GEMINI_API_KEY` embedded in URL | Draft generation | **`HLX-SEC-004` (High):** Leaks into CF observability traces |
| `packages/ocp-web/src/privacy.ts:10-12` | `crypto.getRandomValues` / `Math.random()` | 72-bit hex (fallback `Math.random()`) | Analytics `sessionId` / `eventId` | Non-security ID; weak fallback PRNG noted |

### 1.2 `husky-tech-repairs-v2`

| File & Lines | Primitive / Library | Algorithm & Parameters | Purpose | Assessment / Weakness |
|---|---|---|---|---|
| `src/work/connector.ts:59-109` | `node:crypto` `createHmac` + `timingSafeEqual` | HMAC-SHA256 (`${timestamp}.${rawBody}`), ±5m window | Inbound publish/unpublish auth | Same secret sent in plaintext Bearer; no nonce replay / monotonic version guard; length pre-check |
| `src/app/api/internal/retry-lead-sync/route.ts:9-28` | `node:crypto` `timingSafeEqual` | Bearer comparison (`HUSKY_SYNC_CRON_SECRET \|\| CRON_SECRET`) | Internal retry cron | Length pre-check; secret not `.trim()`'d |
| `src/app/api/tavelle/v1/publications/route.ts:92` | `node:crypto` `createHash` | SHA-256 hex | Image ETag / `?v=` cache bust | **Sound** |
| `src/app/track/actions.ts:47` | `node:crypto` `createHash` | Unsalted SHA-256(`track:${ip}`), truncated 32 hex | `/track` rate-limit key in Neon | **`HLX-CRYPTO-004` (Med):** Trivially reversible over IPv4 space; stored indefinitely |
| `src/app/track/cookie.ts:19-25` | **None (unsigned JSON)** | Plaintext cookie missing `Secure` flag | `/track` state persistence | **`HLX-SEC-015` (High):** Allows full `/track` rate-limit bypass & HTTP leak |
| `src/enquiries/adapters/neon.ts:367`; `work/adapters/neon.ts:337` | `@neondatabase/serverless` `neon()` | HTTPS fetch (`.env.example`: `sslmode=require`) | Neon Postgres access | **`HLX-CRYPTO-005` (Low):** Use `sslmode=verify-full` for CLI `psql` migrations |
| `src/enquiries/adapters/tavelle.ts:136-141` | HTTPS URL path token | Secret in URL path, no HMAC | Outbound lead sync | **`HLX-SEC-015` (Med):** Secret in URL path; no replay protection |
| `db/migrations/0001_enquiries.sql` | Postgres `gen_random_uuid()` | UUIDv4 PKs; sequential `HUS-xxxxxx` ref sequence | IDs | UUID PKs sound; sequential refs amplify unsigned cookie issue |
| `src/analytics/collector.ts:89-91` | Web Crypto `getRandomValues` | 96-bit hex | Legacy `husky_visit_id` | Acceptable for non-auth ID |

---

## 2. Connection-Level Protection Matrix

| Connection Hop | Current Protection | Hybrid PQC Available? | Enabled / Configured? | Independently Verified? | Classical Fallback | Limitations |
|---|---|---|---|---|---|---|
| **Browser -> Tavelle (`tavelle.ukbu88.workers.dev`)** | TLS 1.3, `TLS_AES_256_GCM_SHA384`, HSTS (API only!) | **Yes** (`X25519MLKEM768`) | **Yes (default CF edge)** | **YES — LIVE PROBE** (`X25519MLKEM768`) | **Verified** (`ECDH X25519`, 253-bit) | Classical Let's Encrypt cert chain (no ML-DSA); SPA lacks HSTS header |
| **Browser -> Tavelle Staging (`tavelle-api-staging.ukbu88.workers.dev`)** | TLS 1.3, `TLS_AES_256_GCM_SHA384` | **Yes** (`X25519MLKEM768`) | **Yes (default CF edge)** | **YES — LIVE PROBE** (`X25519MLKEM768`) | TLS 1.3 `X25519` | Classical cert chain |
| **Browser -> Husky (Vercel production)** | TLS 1.3 (Vercel edge) | **Yes** (provider-documented `X25519MLKEM768`) | Default on Vercel edge | **Unable to verify** (local dev only at `localhost:3001`) | `X25519` / P-256 | Must live-probe prod domain after deploy |
| **Husky -> Tavelle (leads, analytics, handshake)** | HTTPS TLS 1.3 (Vercel -> CF) | **Yes** (both edges document `X25519MLKEM768`) | Default | **Unable to verify** (requires live Vercel egress probe) | `X25519` | Lead webhook lacks HMAC; handshake sends secret in Bearer |
| **Tavelle -> Husky (publishing)** | HTTPS TLS 1.3 + HMAC-SHA256 | **Yes** (CF -> Vercel) | Provider-managed | **Unable to verify** (Worker egress opaque) | `X25519` | `redirect: "follow"` & raw Bearer secret |
| **Tavelle -> D1 / R2** | Cloudflare internal encrypted fabric + platform encryption at rest | Provider-managed | Internal | **Unable to verify** (opaque platform internal) | Platform-managed | No app-level envelope encryption; D1/R2 location not AU-pinned |
| **Husky -> Neon Postgres** | HTTPS/TLS via `@neondatabase/serverless` (`fetch`) | **Yes** (Neon documents `X25519MLKEM768` w/ OpenSSL 3.5+) | Dependent on client runtime TLS stack | **Unable to verify** (no live DB creds probed) | `X25519` / P-256 | CLI `psql` uses `sslmode=require` (switch to `verify-full`) |
| **Tavelle -> Gemini / Resend / Twilio / Web Push** | HTTPS TLS 1.3/1.2 | Varies / unconfirmed per endpoint | Provider-managed | **Unable to verify** (outbound Worker TLS opaque; Twilio documents TLS 1.3 ciphers, not PQC) | TLS 1.2/1.3 classical | No customer visibility into negotiated egress KEM from CF Workers |
| **Backups & Admin connections** | CF/Neon platform encryption at rest + HTTPS | Dependent on operator client (Node 26/OpenSSL 3.5 supports PQC) | Default | **Unable to verify** | Classical TLS | No automated encrypted offline D1 export configured yet |

### Raw Live Probe Output (Executed 2026-12-22 via Node.js v26.13.0 / OpenSSL 3.5.9)
```json
{"host":"tavelle.ukbu88.workers.dev","protocol":"TLSv1.3","cipher":{"name":"TLS_AES_256_GCM_SHA384","standardName":"TLS_AES_256_GCM_SHA384","version":"TLSv1.3"},"ephemeralKey":{"type":"TLSGroup","name":"X25519MLKEM768"},"certIssuer":"Let's Encrypt","certValidTo":"Feb 12 01:57:42 2027 GMT"}
{"host":"tavelle-api-staging.ukbu88.workers.dev","protocol":"TLSv1.3","cipher":{"name":"TLS_AES_256_GCM_SHA384","standardName":"TLS_AES_256_GCM_SHA384","version":"TLSv1.3"},"ephemeralKey":{"type":"TLSGroup","name":"X25519MLKEM768"},"certIssuer":"Let's Encrypt","certValidTo":"Feb 12 01:57:42 2027 GMT"}
{"host":"tavelle.ukbu88.workers.dev","mode":"classical_fallback","protocol":"TLSv1.3","cipher":{"name":"TLS_AES_256_GCM_SHA384","standardName":"TLS_AES_256_GCM_SHA384","version":"TLSv1.3"},"ephemeralKey":{"type":"ECDH","name":"X25519","size":253}}
```

---

## 3. NIST PQC Standards & Provider Limitations

- **FIPS 203 (ML-KEM):** Active in **key exchange** today via hybrid `X25519MLKEM768` on Cloudflare ingress (verified live!), documented by Vercel and Neon (requires OpenSSL 3.5+ / Node 24.5+ client runtime). Mitigates "harvest now, decrypt later" attacks on transit.
- **FIPS 204 (ML-DSA) & FIPS 205 (SLH-DSA):** Public WebPKI Certificate Authorities (Let's Encrypt, etc.) do **not** yet issue broadly trusted PQC X.509 certificates for browsers. Server authentication remains classical (ECDSA/RSA), which is NOT vulnerable to "harvest now, decrypt later" (only active quantum MITM once cryptographically relevant quantum computers exist).
- **Symmetric & hashing algorithms:** `AES-256-GCM`, `SHA-256`, `HMAC-SHA256`, and `scrypt` remain quantum-resistant under Grover's algorithm (≥ 128-bit effective post-quantum security). **Do NOT replace them with experimental algorithms.**
- **Third-party opacity:** Resend, Twilio, and Gemini outbound TLS negotiation from Cloudflare Workers cannot be inspected or forced to PQC by application code today.

---

## 4. Identified Cryptographic Weaknesses

- **`HLX-CRYPTO-001` (High):** `ClientLaunchWizard.tsx:24-37` generates ~18.98-bit passwords (518,400 combos); `provisioning.ts:17-60` generates ~34.14-bit passwords.
- **`HLX-CRYPTO-002` (Med):** `publishing/crypto.ts:42-81` uses unsalted `SHA-256` KDF instead of `HKDF-SHA-256`, falls back to `BETTER_AUTH_SECRET`, omits AAD (`orgId|businessId|connectionId`), and lacks key-version prefix (`v1:`).
- **`HLX-CRYPTO-003` (High):** Plaintext capability secrets stored in D1 (`businesses.inbound_lead_token`, `businesses.analytics_key`, `customer_signoffs.public_token`, `ocp_environments.ingest_key`).
- **`HLX-CRYPTO-004` (Med):** Unsalted truncated SHA-256 IP hashing in Husky `track_attempts` (`src/app/track/actions.ts:47`) — reversible over IPv4 space and never pruned.
- **`HLX-CRYPTO-005` (Low):** `.env.example` / CLI `psql` uses `sslmode=require` instead of `sslmode=verify-full`.
- **`HLX-CRYPTO-006` (Low):** Upstream `@better-auth/utils@0.5.1` uses `===` on scrypt hex comparison; JS `constantTimeEqual` & Node `timingSafeEqual` wrappers return early on length mismatch.
- **`HLX-CRYPTO-007` (Info):** `Math.random()` fallback in `packages/ocp-web/src/privacy.ts:10-12` (non-security analytics IDs).

---

## 5. Application-Level Encryption Assessment

Should Tavelle introduce application-level envelope encryption (AES-256-GCM DEK/KEK) for customer PII, repair notes, and financial records now?

**Recommendation for Pilot: DEFER for general CRM/repair columns; DO harden secret/token storage immediately.**

| Factor | Impact of Field-Level Encryption on Tavelle |
|---|---|
| **SQL querying & search** | Breaks SQL `LIKE`/indexing/sorting on `clients`, `contacts`, `repair_records` (requires blind indexes / HMAC tokens, adding leak surface & complexity). |
| **Semantic search & embeddings** | Future repair knowledge embeddings require plaintext at index time; vector similarity cannot operate directly on standard AES-GCM ciphertexts. |
| **AI processing (Gemini)** | Prompts must be decrypted in-memory and sent to Gemini anyway — provider DPA & PII minimization matter far more than DB-column encryption against an external LLM. |
| **Recovery & multi-tenancy** | Losing a tenant KEK causes permanent data loss; key versioning/escrow overhead is high for a solo-founder pilot. |
| **Customer-managed keys (CMK)** | Valuable **later** for enterprise / sovereign TAP deployments (dedicated D1/R2 + KMS-wrapped DEKs). |

**Exception (do now):** Encrypt stored external API secrets / connector credentials with **HKDF-SHA-256 + AES-256-GCM + AAD + versioned `v1:` prefix**, and **SHA-256 hash** all bearer/invite/signoff/webhook capability tokens at rest.

---

## 6. Immediate Improvements vs Longer-Term Agility Strategy

### Immediate (Zero Custom Crypto)
1. Replace `ClientLaunchWizard.tsx` password generator with CSPRNG ≥ 64-bit / password-setup links.
2. Separate Bearer ID from HMAC-SHA-256 signing key (`X-Tavelle-Connection-Id`), O(1) lookup, nonce replay protection.
3. Require dedicated `CONNECTOR_SECRET_KEY`; upgrade `encryptSecret` to `v1:<iv>:<ct>` with HKDF-SHA-256 + AAD.
4. Hash `inbound_lead_token` and `public_token` at rest (SHA-256).
5. Sign `husky_track` cookie (HMAC-SHA-256) + `Secure` flag.
6. Switch Husky `track_attempts` IP hash to keyed HMAC-SHA-256 with rotating secret + TTL pruning.
7. Move `GEMINI_API_KEY` out of URL query string (`publishing/generate.ts:375`).
8. Enforce `sslmode=verify-full` for CLI `psql` migrations.

### Longer-Term Cryptographic Agility (Reusable OCP Layer)
- **Versioned envelope format:** Standardise `v<N>:<alg>:<kid>:<iv>:<ct>` across all future HyperLynx encrypted fields so algorithms (`AES-256-GCM` -> future `XChaCha20-Poly1305` / FIPS 203 KEM-wrapped DEKs) rotate lazily on read/write.
- **Control plane posture tracking:** Add `pqcTransportVerified` fields to `hyperlynx.manifest.json` (see `security-baseline.json`) populated strictly by automated TLS probes — never hardcoded strings.
- **Milestone triggers:** Re-verify Vercel/Neon/Husky live PQC after prod deploy; monitor WebPKI adoption of FIPS 204 (ML-DSA) certificates; add envelope encryption + KMS/CMK when launching enterprise or sovereign TAP pilots.

---

## 7. Accurate Customer-Facing Descriptions

**Safe to say (once P0 fixes land & prod Husky domain is probed):**
- *"Connections to Tavelle's Cloudflare-hosted web app and API are protected with TLS 1.3 (including hybrid post-quantum key exchange `X25519MLKEM768` where supported by your browser, with classical `X25519` fallback)."*
- *"Data stored in Cloudflare D1/R2 and Neon PostgreSQL is encrypted at rest by the underlying cloud providers, and staff/connector credentials use industry-standard hashing and authenticated encryption."*

**DO NOT claim (false or unverified today):**
- *"Fully post-quantum encrypted end-to-end"* (certificates and third-party hops remain classical/unverified).
- *"End-to-end encrypted"* (Tavelle Workers, databases, and AI/email/SMS processors process plaintext).
- *"Sovereign Australian data residency"* (default CF/Vercel/Gemini/Resend/Twilio routing includes global/US infrastructure).
