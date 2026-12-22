# HyperLynx — Threat Model & Data-Flow Assessment

**Audit Date:** 2026-12-22  
**Repositories Inspected:**
- **`HyperLynx-Tavelle`:** branch `dev/auth-bypass`, commit `364fa0f55700de09faf3b4f7ce67d436853747f6` (68 modified, 23 untracked files)
- **`husky-tech-repairs-v2`:** branch `spec-v1-implementation`, commit `a18542ae3755dcbd62c7d6c7ac987479f35e86ec` (40 modified, 11 untracked files)

---

## 1. System Architecture & Trust Boundaries

| Boundary | Component | Trust Level | Entry Points |
|---|---|---|---|
| **TB-1: Public Internet / Browser** | Visitors, prospective customers, attackers | Untrusted | Husky pages, `/book`, `/track`, Tavelle SPA, `/portal`, `/quote/:token`, `/agreement/:token` |
| **TB-2: Husky Website (Vercel / Next.js 16.3.8)** | Next.js App Router, Server Actions, API routes | Semi-trusted edge | `/book` action, `/track` action, `/api/tavelle/v1/publications*`, `/api/work-media/[id]`, `/api/internal/retry-lead-sync` |
| **TB-3: Husky Data Store (Neon PostgreSQL)** | Independent website DB (`@neondatabase/serverless`) | Trusted store | `enquiries`, `case_events`, `track_attempts`, `published_work`, `published_work_media` |
| **TB-4: Tavelle Static Assets (CF Workers Assets)** | Built React SPA (`apps/web/dist`) | Untrusted client code | `/*` (served directly without Worker `securityHeadersMiddleware` due to `run_worker_first = ["/api/*"]`) |
| **TB-5: Tavelle API Worker (Cloudflare Workers)** | Hono API + Better Auth + OCP Control Plane | Trusted policy enforcement | `/api/auth/*`, `/api/*`, `/api/inbound/leads/:token`, `/api/collect/:key`, `/api/ocp/v1/*`, `*/5 * * * *` cron |
| **TB-6: Tavelle Stores (Cloudflare D1 & R2)** | Shared multi-tenant SQLite (D1) + private object storage (R2) | Trusted stores | `DB` binding (migrations `0000`–`0036`), `FILES` binding (`org/{orgId}/biz/{businessId}/...`) |
| **TB-7: OCP Connector & Telemetry Plane** | Connected websites (`@hyperlynx/ocp-web`, `v2026-01` / `2026-03`) | Partially trusted / hostile on compromise | `POST /api/ocp/v1/events/:ingestKey` (public write-only), `POST /api/ocp/v1/handshake` (HMAC), outbound publish webhooks |
| **TB-8: AI Model Boundary** | Google Gemini Developer API (`generativelanguage.googleapis.com`) | External processor | `intelligence/gemini.ts` (interactive 28 tools), `publishing/generate.ts` (draft generation) |
| **TB-9: Comms & Push Processors** | Resend (email), Twilio (SMS), Web Push relays (Apple/Google/Mozilla/MS) | External processors | Outbound REST APIs; zero inbound webhooks currently implemented |
| **TB-10: Environments** | Local dev (`DEV_AUTH_BYPASS=1`), staging (`ENVIRONMENT=staging`, seed/mock enabled), production (`ENVIRONMENT` omitted -> `"production"`) | Separated by config/bindings | Separate D1/R2 IDs in `wrangler.toml`; staging/prod share `PLATFORM_ADMIN_EMAILS` |

---

## 2. End-to-End Data-Flow Diagram

```mermaid
flowchart LR
  Visitor["Public Visitor Browser (TB-1)"] -->|"Booking form + enquiry + optional ocpAttribution"| Husky["Husky Next.js on Vercel (TB-2)"]
  Visitor -->|"ocp_pub_* telemetry batches (pageviews, clicks, scroll, CWVs, errors)"| OcpIngest["Tavelle OCP Ingest /api/ocp/v1/events (TB-5)"]
  Visitor -->|"GET /track (HUS ref + email + husky_track cookie)"| Husky
  Staff["Staff / Admin Browser (TB-1)"] -->|"Session cookie (SPA assets bypass headers!)"| TavelleSPA["Tavelle SPA Assets (TB-4)"]
  TavelleSPA -->|"Authenticated API calls, CRM, repair photos, AI turns, finance"| TavelleAPI["Tavelle Worker API (TB-5)"]
  PortalUser["Client Portal User (TB-1)"] -->|"Session cookie / portal_access"| TavelleAPI

  Husky -->|"HTTPS SQL: enquiries, case_events, track_attempts, published_work"| Neon["Neon PostgreSQL (TB-3)"]
  Husky -->|"POST /api/inbound/leads/:token (URL bearer secret)"| TavelleAPI
  Husky -->|"POST /api/ocp/v1/handshake (Bearer + HMAC-SHA256)"| TavelleAPI

  TavelleAPI -->|"Outbound POST publish/unpublish (Bearer + HMAC-SHA256)"| Husky
  TavelleAPI -->|"Multi-tenant SQL (D1, row-level org_id/business_id)"| D1["Cloudflare D1 (TB-6)"]
  TavelleAPI -->|"Private objects: repairs, customer/library files"| R2["Cloudflare R2 (TB-6)"]

  TavelleAPI -->|"AI prompts + unredacted CRM PII (x-goog-api-key) / drafts (?key=...)"| Gemini["Google Gemini API (TB-8)"]
  TavelleAPI -->|"Email: invites, plaintext passwords, alerts, outreach"| Resend["Resend API (TB-9)"]
  Husky -->|"Email: confirmations (linkify XSS/phishing risk)"| Resend
  TavelleAPI -->|"SMS: booking alerts, plaintext passwords, outreach"| Twilio["Twilio API (TB-9)"]
  TavelleAPI -->|"Zero-payload VAPID ES256 wake"| WebPush["Browser Push Relays (TB-9)"]
```

### Data Category Movement Summary
1. **Customer PII (names, emails, phones, suburbs, ABNs):** Browser -> Husky -> Neon -> Tavelle D1 -> Resend/Twilio -> **Google Gemini API** (unredacted via Intelligence tools).
2. **Enquiries & bookings:** Browser -> Husky Neon (store-first + retry queue) -> Tavelle D1 (`clients`, `opportunities`, `ocp_lead_attributions`).
3. **Repair records:** Staff browser -> Tavelle D1 (`repair_records`) -> redacted* draft prompt to Gemini -> `content_items` -> approved publish to Husky Neon (`published_work`). (*Note gaps in `HLX-SEC-017` / `HLX-PRIV-003`.*)
4. **Photographs & attachments:** Staff/portal browser -> Tavelle R2 (raw unstripped EXIF/GPS stored privately!) -> stripped* on outbound publish -> Husky Neon `published_work_media` (1-year `immutable` CDN cache!).
5. **Financial information:** Staff browser -> Tavelle D1 (`customer_invoices`, `finance_entries`, `projects.agreedCents`, bank/PayID/signature in `business_module_config`) -> leaked across restricted business boundaries (`HLX-SEC-006`) and partially to non-finance roles (`projects.agreedCents`).
6. **Website behavioural analytics:** Browser (`@hyperlynx/ocp-web`) -> Tavelle `ocp_events_raw` (30d cron), `ocp_sessions`, `ocp_daily_*`, `ocp_heatmap_buckets` (never pruned!). Raw IPs temporarily in D1 `rate_limits` and indefinitely hashed (unsalted) in Husky `track_attempts`.
7. **AI prompts & responses:** Staff browser -> Tavelle Worker (`systemInstruction` includes untrusted customer/page/memory strings!) -> Gemini API -> D1 (`intelligence_sessions`, `intelligence_messages`, `agent_memories`, `agent_action_proposals`).
8. **Communication records:** Tavelle D1 (`customer_messages`, `outreach_messages`, `staff_notifications`) -> Resend / Twilio (shared platform credentials across ALL tenants).
9. **Authentication credentials:** Better Auth `user`/`account`/`session` in D1 (scrypt hashes; plaintext `session.token`), `website_connections` (AES-GCM ciphertext), plaintext `inbound_lead_token` / `analytics_key` / `ingest_key` / `public_token` in D1; `.dev.vars` locally; Worker secrets in CF.
10. **Publicly published content:** Tavelle `content_items` (approved) -> Husky Neon `published_work` / `published_work_media` -> public `/work`, `/knowledge`, `/api/work-media/[id]`.

---

## 3. Threat Scenarios by Adversary Class

| Adversary | Attack Surface & Realistic Scenario | Affected Findings |
|---|---|---|
| **External unauthenticated attacker** | Enumerate emails via open self-signup; register pre-target `PLATFORM_ADMIN_EMAILS` via portal provisioning (if org access obtained) or hijack leaked invites; brute-force `/track` via unsigned `husky_track` cookie; flood `/api/ocp/v1/events/:ingestKey` to poison metrics or OOM Worker; exploit Next.js `16.3.8` / `zod <4.6.6` CVEs; inject phishing links via Husky `confirmationEmail` `linkify()`. | `HLX-SEC-003`, `HLX-SEC-009`, `HLX-SEC-010`, `HLX-SEC-015`, `HLX-SEC-016` |
| **Malicious website visitor / prompt injector** | Submit booking enquiry with malicious instructions in `name`, `reportedFault`, or portal message -> staff opens Intelligence Briefing -> Gemini invokes direct-write `remember_user_fact(scope="personal", pinned=true)` -> permanently poisons `systemInstruction` across all businesses in the org, or tricks user via misleading `ProposalCard` summary / `confirmPrivacy: true`. | `HLX-SEC-002`, `HLX-SEC-012` |
| **Malicious / compromised connected website** | Replay captured handshake within 5m (no nonce); self-declare elevated capabilities & 365d retention; return `307` redirect on outbound publish to SSRF internal hosts and exfiltrate `Authorization: Bearer` HMAC secret; return `liveUrl` phishing links; re-publish retracted content via replay within 5m. | `HLX-SEC-011`, `HLX-SEC-018` |
| **Restricted tenant staff / malicious org admin** | Org A `owner`/`admin` uses `POST /api/customers/:id/portal/provision` to take over Org B client accounts or pre-create `PLATFORM_ADMIN_EMAILS` with `emailVerified: true`; triggers global cross-tenant SMS/email nudges via `POST /api/messages/run-nudges`; restricted admin reads `CheapGeek` bank/PayID/signature via `/businesses/:id/portal-settings` or escapes restriction via `/invites`; `member` sends arbitrary SMS/email relay on shared Twilio/Resend creds or edits live `published` content without re-approval. | `HLX-SEC-001`, `HLX-SEC-005`, `HLX-SEC-006`, `HLX-SEC-013`, `HLX-SEC-014` |
| **Compromised credentials / accidental leak** | Previously chat-shared Resend, Twilio, Gemini keys and Luke's password; `GEMINI_API_KEY` logged in Cloudflare trace URLs (`publishing/generate.ts:375`); staging logs emitting plaintext passwords/magic links (`allowsLoggedLinks`); D1 leak exposing plaintext `inbound_lead_token`, `public_token`, `analytics_key`, and weak 19-bit portal passwords (`ClientLaunchWizard.tsx`). | `HLX-SEC-004`, `HLX-SEC-007`, `HLX-SEC-008`, `HLX-SEC-019`, `HLX-CRYPTO-001`..`005` |
| **Accidental staff mistake** | Uploading device photo with visible passcode/face/GPS -> stored raw in R2; approving AI-drafted content with unresolved `privacyFlags` or private `technicianNotes` leaked to Gemini; urgently unpublishing a sensitive photo only for Vercel Edge CDN to serve it for 1 year (`immutable`). | `HLX-SEC-012`, `HLX-SEC-013`, `HLX-SEC-017`, `HLX-SEC-020` |

---

## 4. Systemic Multi-OCP Blast-Radius Risks

Vulnerabilities that could impact **multiple HyperLynx / OCP client deployments simultaneously**:
1. **Global Better Auth user table + cross-tenant `ensureClientCredentialAccount` (`HLX-SEC-001`):** One compromised tenant admin can take over clients in *any* other tenant and pre-create platform admin accounts.
2. **Global un-scoped `POST /api/messages/run-nudges` (`HLX-SEC-005`):** Any single org admin can trigger SMS/email billing & alert suppression across every tenant on the platform.
3. **Shared platform Resend & Twilio credentials (`HLX-SEC-014`, `HLX-PRIV-005`):** Abuse or carrier STOP violations by one pilot business suspend sending for *all* Tavelle businesses.
4. **Global O(N) decryption loop in `processOcpHandshake` (`HLX-SEC-011`):** Every unauthenticated handshake request decrypts secrets across *all* tenants' active connections.
5. **Shared `BETTER_AUTH_SECRET` fallback for `CONNECTOR_SECRET_KEY` (`HLX-CRYPTO-002`):** Rotating the session secret breaks *every* connected website's encrypted connector credentials across all tenants.
6. **Shared `@hyperlynx/ocp-web` SDK (`HLX-PRIV-002`, `HLX-PRIV-006`):** Privacy/opt-out bugs or PII scrubbing omissions automatically replicate into Husky, CheapGeek, and every future website installing the package.
7. **Shared D1 & multi-tenant read queries without `.limit()` (`HLX-SEC-021`):** One tenant under telemetry flood can degrade Worker memory/D1 performance for co-located tenants.
