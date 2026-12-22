# HyperLynx — Data Inventory, Retention & Recovery Guide

**Audit Date:** 2026-12-22  
**Scope:** Tavelle (Cloudflare D1/R2), Husky Tech Repairs (Neon PostgreSQL / Vercel), Browser Storage, and Third-Party Processors.

---

## 1. Master Data Lifecycle Inventory

| Data Category | Classification | Purpose | Storage Location | Authorised Users | Documented Retention | Verified Actual Deletion | Backup / 3rd-Party Copies |
|---|---|---|---|---|---|---|---|
| **Customer records & contacts** (`clients`, `contacts`) | `T3_CONFIDENTIAL_PII` | CRM, quoting, invoicing, repair management | Tavelle D1 | Active staff in `(orgId, businessId)` per RBAC | Draft: 7 years (tax/warranty) | **Not implemented** (soft-delete `deletedAt` only; no hard purge cron) | CF D1 Time Travel (7–30d); copies in Resend/Twilio/Gemini |
| **Website enquiries & case history** (`enquiries`, `case_events`) | `T3_CONFIDENTIAL_PII` | Booking intake, repair tracking, Tavelle sync fallback | Husky Neon PostgreSQL | Husky staff; customer sees non-internal updates on `/track` | Draft: 7 years | **Not implemented** (no purge script/cron) | Neon PITR/backups; Resend confirmation emails; synced copy in Tavelle D1 |
| **Repair records** (`repair_records`) | `T3_CONFIDENTIAL_PII` | Bench workflow, diagnostics, source for public cases | Tavelle D1 | Staff with `repair:read` / `repair:write` | Draft: 7 years | **Not implemented** | CF D1 Time Travel; excerpts sent to Gemini on draft generation |
| **Repair photos (private)** (`repair_media`) | `T3_CONFIDENTIAL_PII` | Before/after evidence, bench docs | Tavelle R2 (`org/.../repairs/...`) — **currently stores raw EXIF/GPS** | Staff with `repair:read` | Indefinite | Manual delete per photo only (`deleteRepairMedia`) | R2 storage (no automatic lifecycle rule configured in repo) |
| **Customer & library documents** | `T3_CONFIDENTIAL_PII` | Onboarding uploads, signed agreements, quotes | Tavelle R2 (`org/.../customers|library/...`) | Staff in `(orgId, businessId)`; shared items in customer portal | Draft: 7 years | Manual delete only | R2 storage; quote/agreement URLs with plaintext `public_token` |
| **Published repair cases & media** (`published_work`, `published_work_media`) | `T1_PUBLIC` | Public SEO gallery (`/work`) | Husky Neon PostgreSQL + Vercel CDN cache | Public internet | Until unpublished | Unpublish marks status; **media CDN cached 1 year `immutable`!** | Vercel Edge CDN; staging mock receiver orphans R2 media |
| **Financial records & billing settings** | `T4_RESTRICTED` | Invoices, ledger, bank/BSB/PayID, issuer signatures | Tavelle D1 (`customer_invoices`, `finance_*`, `business_module_config`) | Intended: `finance:manage` (`owner`/`admin`); **gap:** `portal-settings` & `projects.agreed` exposed wider | 7 years (ATO/tax obligation) | **Not implemented** | CF D1 Time Travel |
| **OCP raw telemetry events** (`ocp_events_raw`) | `T3_CONFIDENTIAL_PII` (contains sessionKey, paths, click labels, error msgs) | Deduplication, error diagnostics | Tavelle D1 | Staff with `client:read` (health UI) | 30 days default (configurable 7–365d) | **YES — Verified cron** (`pruneExpiredOcpRawEvents`, `*/5 * * * *`, **unbatched delete**) | CF D1 Time Travel |
| **OCP visitor sessions** (`ocp_sessions`) | `T3_CONFIDENTIAL_PII` (pseudonymous + **`srv_<clientId>`** leak!) | Visitor journey & funnel metrics | Tavelle D1 | Staff with `client:read` | Not separately stated | **Not implemented** (never pruned!) | CF D1 Time Travel |
| **OCP rollups & heatmaps** (`ocp_daily_*`, `ocp_heatmap_buckets`) | `T2_INTERNAL` (aggregated) | Performance & SEO trends | Tavelle D1 | Staff with `client:read` | Draft policy: 24 months | **Not implemented** (never pruned!) | CF D1 Time Travel |
| **Legacy website events** (`website_events`) | `T3_CONFIDENTIAL_PII` | Legacy `/api/collect/:key` analytics | Tavelle D1 | Staff with `client:read` | Draft policy: 30 days | **Not implemented** (never pruned!) | CF D1 Time Travel |
| **Lead attributions** (`ocp_lead_attributions`) | `T3_CONFIDENTIAL_PII` | Link session/UTM/content slugs to CRM outcomes | Tavelle D1 | Staff with `client:read` (aggregates in AI) | Follows customer record | **`anonymiseClientAttribution()` is DEAD CODE** (never called; leaves `opportunityId`/`repairRecordId`/`externalReference`/`sessionKey`) | CF D1 Time Travel |
| **Rate-limit / abuse IP keys** | `T3_CONFIDENTIAL_PII` | Abuse prevention | Tavelle D1 (`rate_limits`, **raw IP**) & Husky Neon (`track_attempts`, **unsalted truncated SHA-256 IP**) | System only | Short window | **Tavelle: YES** (`pruneExpiredRateLimits`, `*/5 * * * *`). **Husky `track_attempts`: NO (indefinite!)** | CF D1 / Neon backups |
| **AI conversations & tool traces** | `T3_CONFIDENTIAL_PII` | Tavelle Intelligence chat history | Tavelle D1 (`intelligence_sessions`, `intelligence_messages`) | Owning user `(orgId, businessId, userId)` | Indefinite | Manual chat delete in UI | Google Gemini API (Paid tier: ~55d abuse retention; Free tier: training/human review!) |
| **Agent memories & proposals** | `T3_CONFIDENTIAL_PII` | Digital twin context, action approvals | Tavelle D1 (`agent_memories`, `agent_action_proposals`) | Owning user `(orgId, userId)` | Indefinite (`proposals` lack `expiresAt`!) | Manual UI/tool delete for memories; no expiry sweep for proposals | CF D1 Time Travel |
| **Outreach & portal messages** | `T3_CONFIDENTIAL_PII` | Customer comms history | Tavelle D1 (`outreach_messages`, `customer_messages`) | Staff in `(orgId, businessId)`; customer sees portal thread | Draft: 7 years | **Not implemented** | Resend & Twilio delivery logs |
| **Auth accounts, sessions & tokens** | `T4_RESTRICTED` | AuthN, portal login, invites, webhooks | Tavelle D1 (`user`, `account`, `session`, `invitations`, `website_connections`, `businesses`) | Better Auth / server only | Sessions: 14d; magic links: 30m | Session logout deletes row; **no revocation on password reset/demotion** | Plaintext `inbound_lead_token`, `public_token`, `session.token`, `analytics_key` in D1 backups |
| **Browser storage** | `T3`/`T4` | Sessions, prefs, post-submit UX | `sessionStorage`: `ocp_session_v1`, `husky_visit_id`; `localStorage`: `ocp_consent_pref`; Cookies: Better Auth `__Secure-*`, `tavelle_active_*`, `husky_enquiry_result` (1h), `husky_track` (10m, no `Secure`!) | Visitor browser | Tab / 30m / 10m / 1h / persistent (`localStorage`) | `optOut()` does **not** clear `ocp_session_v1` | N/A |

---

## 2. Third-Party Processor Copies & Storage Regions

- **Cloudflare (Workers, D1, R2):** Global edge compute; D1/R2 location hints not pinned to AU in `wrangler.toml` (do **not** claim sovereign Australian hosting). Observability traces enabled in production (`wrangler.toml:89-93`).
- **Vercel (Husky hosting & SSR):** Global edge CDN; region not pinned in repo (`vercel.json` missing).
- **Neon (Husky PostgreSQL):** Region determined by Neon project config (verify actual console region — typically AWS `ap-southeast-2` or US).
- **Google Gemini API:** Commercial Developer API endpoint (`generativelanguage.googleapis.com`). Prompts may be retained up to ~55 days on Paid Tier for abuse monitoring, or used for training/human review on Free Tier. Region: US/global Google infrastructure.
- **Resend (Email):** US-hosted transactional email API; retains sent email metadata/content per account retention settings.
- **Twilio (SMS):** US/global telecom API; retains SMS message logs and metadata per Twilio account config.
- **Web Push Relays (Apple APNs, Google FCM, Mozilla, Windows):** Zero-payload wakes (`Content-Length: 0`) — zero customer PII transits push relays.

---

## 3. Data Subject Requests (Access, Correction & Erasure)

Currently **manual operator workflow required** (no self-serve API endpoint exists yet):
1. **Access / Export (APP 12):** Export customer row, `contacts`, `client_notes`, `customer_messages`, `outreach_messages`, `repair_records`, `customer_invoices`, `ocp_lead_attributions`, Husky `enquiries`/`case_events`, and associated R2 objects after verifying identity.
2. **Correction (APP 13):** Update via Tavelle CRM edit forms and Husky case record (verify both systems remain consistent).
3. **Erasure (where legally permissible — retain ATO 7-year financial/tax records):**
   - Soft-delete CRM customer row AND scrub PII fields (`name`, `email`, `phone`, `notes`) in D1 & Husky Neon.
   - Delete private R2 files (`repair_media`, `customer_files`) and confirm any published repair case containing PII is unpublished AND media cache purged.
   - Wire & fix `anonymiseClientAttribution()` so it clears `clientId`, `opportunityId`, `repairRecordId`, `externalReference`, and `sessionKey` (and removes any `srv_<clientId>` rows from `ocp_sessions` / `ocp_events_raw`).
   - Delete `intelligence_messages` / `agent_memories` referencing the customer and suppress future outreach (`outreach_suppressions`).

---

## 4. Whole-Business Export & Secure Decommissioning Runbook

To offboard a connected business (e.g., Husky Tech Repairs) cleanly:
1. **Isolate connectors first:** Revoke `website_connections`, delete `ocp_environments.ingest_key`, rotate/delete `inbound_lead_token` and `analytics_key`.
2. **Export business dataset:** Logical SQL export filtered by `(org_id, business_id)` across all Tavelle D1 tables + list/archive R2 prefix `org/{orgId}/biz/{businessId}/`. Provide Husky its Neon DB dump (already independent!).
3. **Revoke access:** Disable `portal_access`, revoke Better Auth `session` rows for business-exclusive users, remove `memberships` / `membership_business_access`.
4. **Delete residual data:** Delete `org/{orgId}/biz/{businessId}/` from R2, purge business rows from D1 (respecting 7-year tax retention obligations on invoices/financials), and confirm backups age out per provider TTL.

---

## 5. Practical Disaster Recovery Plan

| Component | Current Backup State | Target RPO / RTO (Pilot) | Required Setup Before Live Pilot |
|---|---|---|---|
| **Tavelle D1 (`tavelle`)** | Cloudflare D1 Time Travel (verify plan retention window: 7d free / 30d paid) | RPO ≤ 24h / RTO ≤ 2h | Schedule automated weekly encrypted logical export (`wrangler d1 export`) to offline/separate bucket; document & test restore to staging DB. |
| **Tavelle R2 (`tavelle-files`)** | No replication/versioning configured in repo | RPO ≤ 24h / RTO ≤ 4h | Enable object lifecycle/backup export for `org/*/biz/*` critical files (signed agreements, invoices). |
| **Husky Neon PostgreSQL** | Neon PITR/branches (verify plan window) | RPO ≤ 24h / RTO ≤ 2h | Verify Neon PITR history window in console; test branch restore before production traffic; document `0001`–`0005` migrations in `docs/DEPLOY.md`. |
| **Secrets & Config** | Worker secrets + Vercel env vars (no single vaulted recovery copy) | RTO ≤ 1h | Store rotatable master recovery records in password manager (Bitwarden/1Password), never in chat or git. |
