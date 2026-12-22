# HyperLynx — Security Verification Matrix, Multi-Tenant Matrix & 28-Tool AI Audit

**Audit Date:** 2026-12-22  
**Legend:** `Verified` (passed code review & local test) · `Failed` (confirmed vulnerability / gap) · `Partially verified` (core works with gaps) · `Not implemented` (control absent) · `Unable to verify` (external/console state not inspectable locally)

---

## 1. Control Verification Matrix

| Domain | Control | Status | Evidence / Finding Ref |
|---|---|---|---|
| **AuthN** | `DEV_AUTH_BYPASS` fail-closed in staging & production | **Verified** | `dev-auth.ts:40-48`, `runtime.ts:10-14`, `wrangler.toml:22-29,41,68` |
| **AuthN** | Production fails closed without 32-char `BETTER_AUTH_SECRET` | **Verified** | `auth.ts:26-35` |
| **AuthN** | Magic links (182-bit, hashed at rest, 30m TTL, single-use) | **Verified** | `auth.ts:71-81` (Better Auth 1.7.28) |
| **AuthN** | Invite-only enforcement / no unverified self-signup | **Failed** | Open signup + `422` enumeration (`HLX-SEC-007`) |
| **AuthN** | Email verification required to accept invites | **Failed** | `memberships/service.ts:63`, `portal/service.ts:451` (`HLX-SEC-007`) |
| **AuthN** | Cross-tenant portal credential takeover prevention | **Failed** | `provisioning.ts:66-138` (`HLX-SEC-001` — **CRITICAL**) |
| **AuthN** | Session revocation on password reset / demotion / removal | **Not implemented** | `provisioning.ts:128-135` (`HLX-SEC-001`) |
| **AuthN** | Generated portal password entropy (≥ 64 bits) | **Failed** | `ClientLaunchWizard.tsx:24-37` ~18.98 bits (`HLX-CRYPTO-001`) |
| **Sessions** | Better Auth cookies (`HttpOnly`, `SameSite=Lax`, `Secure` in prod) | **Verified** | `auth.ts:65` |
| **Sessions** | Husky `husky_track` cookie signed + `Secure` | **Failed** | `track/cookie.ts:19-25`, `track/page.tsx:47-59` (`HLX-SEC-015`) |
| **Sessions** | CSRF `Origin` / `Sec-Fetch-Site` checks on API mutations | **Not implemented** | Only `/api/auth/*` checked (`HLX-SEC-020`) |
| **Headers** | API baseline security headers + HSTS | **Partially verified** | Missing CSP (`security-headers.ts:5-27`) |
| **Headers** | SPA Static Assets security headers (CF Assets) | **Failed** | `run_worker_first = ["/api/*"]`, no `_headers` (`HLX-SEC-008`) |
| **Headers** | Husky Next.js headers | **Partially verified** | Has `nosniff`, `DENY`, `Referrer`, `Permissions`; missing CSP/HSTS (`next.config.ts`) |
| **Tenancy** | Core CRUD & client portal isolation (`orgId` + `businessId`) | **Verified** | `tenant.ts:32-123`, `portal/routes/shared.ts:99-116` |
| **Tenancy** | Same-org `membership_business_access` across ALL routes | **Failed** | 12+ route bypasses + fail-open empty allowlist (`HLX-SEC-006`) |
| **Tenancy** | `POST /api/messages/run-nudges` tenant scoping | **Failed** | Runs globally across all orgs (`HLX-SEC-005`) |
| **Tenancy** | FK ownership checks (`clientId`, `connectionId`, `contactId`, `templateId`) | **Failed** | Missing on insert (`HLX-SEC-006`, `HLX-SEC-014`, `HLX-SEC-017`) |
| **RBAC** | Financial fields hidden from non-finance roles | **Partially verified** | Ledger/invoices gated; `projects.agreedCents` & `search_records` leak (`HLX-SEC-006`) |
| **OCP Conn** | Separate HMAC signing key from Bearer token | **Failed** | Same secret sent plaintext in Bearer (`HLX-SEC-011`) |
| **OCP Conn** | O(1) indexed handshake lookup & uniform errors | **Failed** | O(N) global decrypt + oracle (`ocp/registry/service.ts:354-380`) |
| **OCP Conn** | Replay protection (nonce table / monotonic version) | **Not implemented** | ±5m timestamp only (`HLX-SEC-011`) |
| **OCP Conn** | Connection revocation cascades to `ocp_environments` | **Failed** | Linked `ingestKey` stays active (`HLX-SEC-011`) |
| **OCP Conn** | Outbound SSRF protection | **Partially verified** | `redirect: "follow"`, no timeout, missing IP ranges (`HLX-SEC-018`) |
| **Observ.** | `ocp_pub_*` write-only (no read/admin access) | **Verified** | Only accepted on `/api/ocp/v1/events/:ingestKey` |
| **Observ.** | Client cannot forge `conversion_confirmed` | **Failed** | Accepted on both OCP ingest & legacy `/api/collect` (`HLX-SEC-010`) |
| **Observ.** | Body size, timestamp bounds & query `.limit()` caps | **Failed** | Unbounded reads & arbitrary dates (`HLX-SEC-021`) |
| **Privacy** | `@hyperlynx/ocp-web` path exclusion & explicit opt-in | **Verified** | `client.test.ts` (client-side only; server omits `excludePaths`) |
| **Privacy** | Opt-out & GPC work reliably across all flows/modes | **Failed** | `localStorage`-blocked bug, `TrackEnquiryDone`, legacy fallback (`HLX-PRIV-002`) |
| **Privacy** | PII scrubbing in click labels, URLs, UTMs, errors | **Failed** | Click labels unscrubbed; misses `tvl_conn_`, JWT, `Bearer` (`HLX-PRIV-006`) |
| **Privacy** | Raw event 30d pruning cron (`ocp_events_raw`) | **Partially verified** | Cron works (unbatched); `ocp_sessions`/rollups/legacy never pruned (`HLX-PRIV-004`) |
| **Privacy** | Customer analytics erasure (`anonymiseClientAttribution`) | **Not implemented** | Dead code + incomplete nulls (`HLX-PRIV-004`) |
| **AI** | Tool RBAC filtering & Zod validation (`isToolAuthorised`) | **Verified** | `gemini.ts:375,524`, `tools.ts:81-130` |
| **AI** | Prompt injection resilience & `systemInstruction` isolation | **Failed** | Untrusted DB/UI fields in system prompt + direct-write `remember_user_fact` (`HLX-SEC-002` — **CRITICAL**) |
| **AI** | `agent_action_proposals` atomic claim, TTL, UI transparency | **Failed** | TOCTOU race, no `expiresAt`, blind card, `confirmPrivacy` bypass (`HLX-SEC-012`) |
| **AI** | Gemini API key sent in header (not URL) | **Partially verified** | OK in `gemini.ts:250`; **URL query leak** in `generate.ts:375` (`HLX-SEC-004`) |
| **AI** | Gemini Paid Tier / Vertex AI DPA & non-training | **Unable to verify** | Requires Google Cloud / AI Studio billing console check |
| **Media** | Magic-byte validation & private R2 access gating | **Verified** | `publishing/media-sanitize.ts`, `publishing/routes.ts:216-240` |
| **Media** | EXIF/GPS stripped at upload time + size checked before buffer | **Failed** | Raw EXIF stored in R2; pre-size `arrayBuffer()` (`HLX-SEC-017`) |
| **Media** | Retracted photo CDN cache invalidation | **Failed** | 1-year `immutable` header (`HLX-SEC-016`) |
| **Publish** | Editing `published` item resets approval & blocks unresolved flags | **Failed** | `publishing/service.ts:839-912` (`HLX-SEC-013`) |
| **Outreach** | Recipient bound to contact + rate/spend/idempotency limits | **Failed** | Arbitrary relay on shared creds (`HLX-SEC-014`) |
| **Outreach** | STOP / unsubscribe webhook & suppression table | **Not implemented** | Templates advertise STOP with zero backend (`HLX-PRIV-005`) |
| **Outreach** | Husky confirmation email safe from phishing linkify | **Failed** | `cases/emails.ts:117` linkifies user fields (`HLX-SEC-015`) |
| **Secrets** | Zero live secrets committed to tracked git files | **Verified** | Pattern scan: 0 hits in Tavelle, 0 real hits in Husky |
| **Secrets** | Chat-shared credentials rotated before prod | **Failed** | Resend, Twilio, Gemini, Luke password pending rotation |
| **Supply** | Tavelle `pnpm audit --prod` clean of Critical/High | **Verified** | 1 moderate dev-server advisory (`esbuild <=0.24.2`) |
| **Supply** | Husky `npm audit --omit=dev` clean of Critical/High | **Failed** | `next 16.3.8` **Critical** + `zod <4.6.6` **High** (`HLX-SEC-003`) |
| **Supply** | Husky vendored `@hyperlynx/ocp-web` lockfile integrity | **Failed** | `package-lock.json` SHA-512 mismatch (`EINTEGRITY` on `npm ci`) |
| **Logs** | No PII/passwords in staging/prod logs | **Failed** | `allowsLoggedLinks` true in staging; PII in email/SMS logs (`HLX-SEC-019`) |
| **Crypto** | Tavelle CF Workers ingress TLS 1.3 `X25519MLKEM768` | **Verified** | Live probe (Node OpenSSL 3.5.9) |
| **Crypto** | Tavelle CF Workers classical `X25519` fallback | **Verified** | Live probe (Node OpenSSL 3.5.9) |
| **Crypto** | Vercel / Neon / Gemini / Resend / Twilio live PQC negotiation | **Unable to verify** | External runtime / live Husky Vercel prod not deployed |
| **Crypto** | Connector secret KDF (HKDF + AAD + dedicated key) | **Failed** | Unsalted SHA-256 + `BETTER_AUTH_SECRET` fallback + no AAD (`HLX-CRYPTO-002`) |
| **Crypto** | Capability tokens hashed at rest (`inbound_lead_token`, `public_token`) | **Failed** | Plaintext in D1 (`HLX-CRYPTO-003`) |

---

## 2. Multi-Tenant & Role Security Test Matrix

Synthetic test fixture in `apps/api/test/security-audit-regression.test.ts`:
- **Org A (`HyperLynx`):** businesses `Dispatch Sites` + `CheapGeek`. Users: `ownerA`, `restrictedAdminA` (allowlisted to `Dispatch Sites` only), `viewerA`, `portalClientA`.
- **Org B (`Husky Org`):** business `Husky Tech Repairs`. Users: `lukeHusky` (`owner`/`admin` in Org B), `portalClientB`.

| Test Scenario | Actor | Target | Expected Result | Current Status / Test |
|---|---|---|---|---|
| Unauthenticated CRM / registry / repair access | Anonymous | Any `/api/*` | `401` | **PASS** |
| Forged org/business cookie cross-org access | `lukeHusky` (Org B) | Org A `Dispatch Sites` / `CheapGeek` customers, repairs, OCP | `404`/`403` (scoped to Org B) | **PASS** |
| Cross-org `provisionPortalAccount` takeover | `ownerA` (Org A) | `portalClientB` email | Refuse overwrite (`passwordSet: false`) | **FAIL (`it.fails` — `HLX-SEC-001`)** |
| Pre-creating `PLATFORM_ADMIN_EMAILS` with `emailVerified: true` | `ownerA` (Org A) | `platform-admin@hyperlynx.test` | Refuse / `emailVerified: false` | **FAIL (`it.fails` — `HLX-SEC-001`)** |
| Cross-org `POST /api/messages/run-nudges` | `ownerA` (Org A) | Org B unseen messages | Org B messages untouched | **FAIL (`it.fails` — `HLX-SEC-005`)** |
| Restricted admin reading `CheapGeek` via `/api/customers` | `restrictedAdminA` | `CheapGeek` cookie | Fallback to `Dispatch Sites` only | **PASS** |
| Restricted admin reading `CheapGeek` via `/api/org/overview` | `restrictedAdminA` | `CheapGeek` metadata/counts | Excluded from list | **FAIL (`it.fails` — `HLX-SEC-006`)** |
| Restricted admin reading `CheapGeek` `/portal-settings` | `restrictedAdminA` | `CheapGeek` bank/PayID/sig | `403`/`404` | **FAIL (`it.fails` — `HLX-SEC-006`)** |
| Restricted admin reading `CheapGeek` in `/api/ocp/v1/registry` | `restrictedAdminA` | `CheapGeek` environment | Excluded from registry | **FAIL (`it.fails` — `HLX-SEC-006`)** |
| Read-only `viewer` mutating CRM/content/outreach/finance | `viewerA` | Write & finance routes | `403` | **PASS** |
| Portal-only user hitting staff endpoints | `portalClientA` | `/api/customers` | `400`/`403` | **PASS** |
| Cross-user AI proposal approval/dismiss | `ownerA` | Another user's proposal ID | `404` | **PASS** |
| Cross-tenant private repair photo view | `lukeHusky` | Org A `repair_media` | `404` | **PASS** |

---

## 3. Complete 28-Tool Tavelle Intelligence Audit Matrix

Source: `apps/api/src/modules/intelligence/tools.ts` (all 28 registered tools; zero call `recordActivity`).

| # | Tool Name | Lines | R/W | Module / Perm Gate | Scoping | Side Effect / Mode | PII to Gemini | Key Gaps |
|---|---|---|---|---|---|---|---|---|
| 1 | `get_daily_priorities` | `158-615` | R | Runtime per-module (`finance:manage` for invoices) | `orgId`+`businessId` (`:401-402` by `clientId` only) | Read-only | Names, deals, 140c msgs, 120c fault, reminders | Unframed untrusted text |
| 2 | `search_workspace` | `618-948` | R | Runtime per-module (missing `crm` check on sales/projects/files) | `orgId`+`businessId` | Read-only | Names, **contact email/phone**, page excerpts | Unbounded 8-table scans |
| 3 | `get_customer_briefing` | `951-1189` | R | `crm`+`client:read` (**skips `portal` module!**) | Client checked; 10 child tables by `clientId` | Read-only | **HIGH:** legal/ABN, contacts, portal emails, 12 full notes, 15 full msgs, `projects.agreed` | Heavy PII + `projects.agreed` leak + unframed |
| 4 | `list_pipeline_deals` | `1192-1292` | R | `sales`+`client:read` | `orgId`+`businessId` | Read-only | Names, deal titles/values | Missing `crm` module check |
| 5 | `list_projects_status` | `1295-1400` | R | `projects`+`project:read` (**skips `portal`!**) | `orgId`+`businessId` | Read-only | Names, projects, signoff/step titles | `portal` module bypass |
| 6 | `get_financial_overview` | `1403-1506` | R | `financials`+`finance:manage` | `orgId`+`businessId` | Read-only | Invoices, amounts, customer names | Unbounded query |
| 7 | `get_pages_and_notes` | `1509-1604` | R | `pages`+`note:read` | `orgId`+`businessId` | Read-only | Full internal SOPs (<=6000c) | Unframed text |
| 8 | `ui_navigate` | `1607-1637` | UI | None (`/app` prefix allows all subpaths) | N/A | Auto-navigates mid-stream | Route string | Allows nav to restricted `/app/*` |
| 9 | `ui_preview_portal` | `1640-1673` | UI | `portal`+`client:read` | `orgId`+`businessId` | Auto-navigates to portal preview | Customer name/ID | Auto-executes |
| 10 | `ui_switch_business` | `1676-1704` | UI/Cookie | None (checks `listAllowedBusinessesForUser`) | `orgId`+allowlist | **Mutates active business cookie** | Org business names/IDs | Auto-executes without confirm |
| 11 | `ui_focus_record` | `1707-1909` | UI | Per-kind module+perm guard | `orgId`+`businessId` | Auto-navigates + highlights | Record ID/path | Solid guard; auto-executes |
| 12 | `ui_stage_draft` | `1912-2025` | UI | `client:write` + per-kind module | `orgId`+`businessId` | Opens pre-filled SlideOver (no DB write) | Customer name/ID | Can pre-fill `visibility: "customer"` |
| 13 | `list_repairs` | `2028-2122` | R | `publishing`+`repair:read` | `orgId`+`businessId` | Read-only | Raw `reportedFault`/`diagnosedFault` (180c), tech name | Unframed fault text |
| 14 | `list_content_queue` | `2125-2191` | R | `publishing`+`content:read` | `orgId`+`businessId` | Read-only | Draft titles, slugs, summaries | Unframed draft text |
| 15 | `get_website_analytics` | `2194-2243` | R | `crm`+`client:read` | `orgId`+`businessId` | Read-only | Aggregate metrics + paths/UTMs | Unframed paths/UTMs |
| 16 | `get_visitor_journeys` | `2246-2272` | R | `crm`+`client:read` | `orgId`+`businessId` | Read-only | Aggregate paths/funnels | Clean aggregation |
| 17 | `get_page_engagement_and_heatmaps` | `2275-2307` | R | `crm`+`client:read` | `orgId`+`businessId` | Read-only | Aggregates + `semanticTarget` | Strips raw grid |
| 18 | `get_content_performance` | `2310-2328` | R | `publishing`+`content:read` | `orgId`+`businessId` | Read-only | Aggregates | Clean |
| 19 | `get_lead_attribution_summary` | `2331-2359` | R | `crm`+`client:read` (+`finance:manage` for rev) | `orgId`+`businessId` | Read-only | None (`includeIdentifiers: false`) | Strong reference design |
| 20 | `get_website_health` | `2362-2380` | R | `crm`+`client:read` | `orgId`+`businessId` | Read-only | Sanitized public JS errors (<=240c) | Incomplete error regex |
| 21 | `get_outreach_history` | `2383-2474` | R | `crm`+`client:read` | `orgId`+`businessId` | Read-only | **HIGH:** names, **email/E.164 phone**, subject, 220c body | Heavy PII to Gemini |
| 22 | `remember_user_fact` | `2477-2527` | **W** | **None (even `viewer`!)** | `(orgId, userId, biz\|NULL)` | **DIRECT DB WRITE** (`pinned`, cross-biz `personal`) | Memory text | **CRITICAL (`HLX-SEC-002`)** |
| 23 | `forget_user_fact` | `2530-2550` | **W** | **None** | `(orgId, userId)` — **no `businessId`** | **DIRECT DB DELETE** | Memory ID | Missing business check & confirm |
| 24 | `list_user_memories` | `2553-2566` | R | None | `(orgId, userId, biz\|NULL)` | Read-only | Saved user memories | Clean user isolation |
| 25 | `set_reminder` | `2569-2611` | **W** | **None (even `viewer`!)** | `(orgId, biz, userId)` | **DIRECT DB WRITE** (push wake + `agentPrompt`) | Title/notes/dueAt | No cap / confirm / prompt-injection chain |
| 26 | `list_reminders` | `2614-2638` | R | None | `(orgId, biz, userId)` | Read-only | Reminders | Clean |
| 27 | `update_reminder` | `2641-2674` | **W** | **None** | `(orgId, biz, userId)` | **DIRECT DB WRITE** | Updated fields | Direct write without confirm |
| 28 | `propose_action` | `2677-2735` | **W (Prop)** | Live module+perm via `ACTION_REQUIREMENTS` | Checks customer/opp/content (skips `connId`/`templateId`/`recipient`) | Creates `pending` proposal card | Payload, title, summary | TOCTOU, no TTL, blind UI, `confirmPrivacy` bypass (`HLX-SEC-012`) |
