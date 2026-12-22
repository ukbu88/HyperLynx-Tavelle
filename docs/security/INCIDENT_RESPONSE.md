# HyperLynx — Incident Response & Emergency Isolation Playbook

**Audience:** Solo founder / early-stage operations team (HyperLynx, Tavelle, Husky pilot)  
**Updated:** 2026-12-22

---

## 1. Severity Classification

| Level | Definition | Examples | Initial Response Target |
|---|---|---|---|
| **SEV-1 (Critical)** | Active breach, cross-tenant data exposure, live secret leak, or ongoing abusive messaging/spend | Compromised `BETTER_AUTH_SECRET`, `GEMINI_API_KEY`, Resend/Twilio creds; cross-org data access; PII photo leaked publicly | Immediate (< 15 min) |
| **SEV-2 (High)** | Single-tenant compromise, exploited vulnerability without confirmed multi-tenant spill, or broken privacy/opt-out | Compromised connected website secret; mass spam/flood on `ocp_pub_*`; accidental PII in published repair case | < 2 hours |
| **SEV-3 (Medium)** | Elevated errors, failed cron jobs, suspected bot probing, or outdated vulnerable dependency | Repeated `401`/`429` spikes; failed lead sync queue backlog | Same business day |
| **SEV-4 (Low)** | Minor hygiene issue, non-sensitive bug, informational audit item | UI typo, non-exploitable config warning | Next scheduled sprint |

---

## 2. Detection Sources

- **Cloudflare Workers Observability / Logs & Traces** (`tavelle` production Worker): Monitor unexpected `5xx`, `401`/`403`/`429` spikes, `unhandled` errors, unusual outbound `fetch` targets, and cron failures.
- **Vercel Deployment & Runtime Logs** (Husky): Monitor `/api/tavelle/v1/publications*`, `/api/work-media/*`, `/track`, and `/book` spikes.
- **Provider Dashboards & Alerts:** Twilio SMS spend/volume alerts (set hard daily spend cap!), Resend send volume/bounce/complaint rate, Google Cloud/AI Studio Gemini quota/billing alerts.
- **Tavelle Audit & Telemetry:** `activity_events`, `outreach_messages`, `agent_action_proposals`, `ocp_environments.last_error`.
- **External Reports:** Customer complaints, `STOP` replies, or `security@` reports (establish mailbox before launch).

---

## 3. Emergency Single-Tenant / Single-Website Isolation (Without Taking OCP Offline)

Use this procedure to quarantine ONE compromised business (e.g., Husky) or connected website while keeping all other tenants and the OCP platform online:

1. **Revoke publishing connector credential (blocks outbound publish + inbound handshake immediately):**
   ```
   POST /api/website-connections/<connectionId>/revoke
   ```
2. **Disable public telemetry ingestion key (NOTE: must be run separately until cascading revocation is implemented!):**
   ```
   DELETE /api/ocp/v1/environments/<environmentId>/ingest-key
   ```
3. **Revoke inbound website lead webhook token:**
   ```
   DELETE /api/businesses/<businessId>/lead-webhook
   ```
4. **Revoke legacy analytics key:**
   ```
   DELETE /api/businesses/<businessId>/analytics-key
   ```
5. **Disable affected staff / portal access:**
   - Update compromised staff `memberships.status = 'suspended'` AND delete their rows from Better Auth `session` table in D1.
   - Revoke compromised `portal_access` rows AND delete their `session` rows.
   - Pause/archive the business (`PATCH /api/businesses/<businessId>` -> `status: 'archived'`) if full freeze is required.
6. **If a sensitive repair case/photo was published on Husky:**
   - Unpublish via Tavelle (or mark `published_work.status = 'unpublished'` directly in Neon).
   - **IMPORTANT (until `HLX-SEC-016` is fixed):** Manually purge `/api/work-media/<mediaId>` and `/work/<slug>` from Vercel Data/CDN Cache because current headers set `max-age=31536000, immutable`!

---

## 4. Credential Rotation & Revocation Runbook

| Credential | Where Stored | Rotation Steps | Post-Rotation Check |
|---|---|---|---|
| **Resend API Key** | CF Worker secret (`EMAIL_API_KEY`), Vercel env (`RESEND_API_KEY`) | Create new key -> update CF/Vercel -> test synthetic email -> revoke old key in Resend dashboard | Send test to internal address |
| **Twilio Auth Token** | CF Worker secret (`TWILIO_AUTH_TOKEN`) | Generate secondary token -> update CF secret -> verify SMS -> promote & revoke old token | Check Twilio Usage Logs |
| **Google Gemini API Key** | CF Worker secret (`GEMINI_API_KEY`) | Create restricted Paid-tier key -> update CF secret -> revoke old key | Verify Intelligence turn + draft generation |
| **`BETTER_AUTH_SECRET`** | CF Worker secret | **Warning:** Currently also fallback for `CONNECTOR_SECRET_KEY`! Ensure `CONNECTOR_SECRET_KEY` is split first, then rotate `BETTER_AUTH_SECRET` (invalidates all active cookies/sessions) | Re-login & confirm connector decrypt still works |
| **`CONNECTOR_SECRET_KEY`** | CF Worker secret | Re-encrypt `website_connections.credential_ciphertext` under new key version (or rotate all connector secrets) | Test handshake + publish |
| **Connector secret (`tvl_conn_*`)** | Tavelle D1 ciphertext + Husky Vercel env `TAVELLE_CONNECTOR_SECRET` | Revoke old connection (or rotate) -> issue new secret -> update Vercel env & redeploy | Confirm old secret returns `401` |
| **Neon `DATABASE_URL`** | Husky Vercel env | Rotate role password in Neon Console -> update Vercel env -> redeploy | Verify `/book` + `/work` |
| **VAPID Private Key** | CF Worker secret | Regenerate pair (`make-vapid-keys.mjs`) -> update CF secrets -> users re-subscribe to push | Verify push wake |

---

## 5. Evidence Preservation, Investigation & Recovery

1. **Preserve before wiping:** Export relevant CF Worker log slices, Vercel logs, `activity_events`, `intelligence_messages`, `outreach_messages`, `ocp_events_raw`, `rate_limits`, and Husky `enquiries`/`case_events` rows into a timestamped, restricted-access archive (never paste into public chats or git).
2. **Determine scope:**
   - Which `org_id` / `business_id` / `user_id` accounts were touched?
   - Were any cross-tenant tables, `PLATFORM_ADMIN_EMAILS`, or `website_connections` impacted?
   - Were customer PII, repair photos, financial/bank details, or credentials exposed or exfiltrated?
3. **Remediate root cause:** Fix vulnerable route/config, deploy clean build, confirm old credentials fail (`401`/`403`), and run security regression suite.
4. **Post-incident review:** Record timeline, root cause, affected records, preventive test added, and update `SECURITY_BASELINE.md`.

---

## 6. Customer Communication & OAIC Notifiable Data Breaches (NDB) Assessment

If the affected entity is covered by the *Privacy Act 1988* (Cth) (or contractually commits to NDB-aligned notification):
1. **Trigger:** Unauthorized access to, unauthorized disclosure of, or loss of personal information.
2. **Assessment window:** Complete reasonable, expeditious assessment **within 30 calendar days** of becoming aware of suspected eligible breach.
3. **Harm test:** Is the breach likely to result in **serious harm** to any individual (considering sensitivity of data, whether it was encrypted/protected, who accessed it, and whether prompt remediation prevented harm)?
4. **If eligible:** Notify **affected individuals** and submit a statement to the **OAIC** (Notifiable Data Breach form) as soon as practicable, with concrete protective steps (e.g., reset password, beware phishing emails/SMS).
5. **Independent of NDB:** Notify affected business owner (e.g., Luke at Husky) promptly under pilot partnership trust commitments even if not strictly statutory.
