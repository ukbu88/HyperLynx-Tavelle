# HyperLynx & Husky Tech Repairs — Privacy Impact Assessment (PIA)

**Audit Date:** 2026-12-22  
**Status:** Technical & Regulatory Assessment (NOT formal legal advice — matters requiring qualified Australian legal review are explicitly flagged).  
**Primary Frameworks Reviewed:** *Privacy Act 1988* (Cth) & Australian Privacy Principles (APPs), OAIC Guidance on Online Tracking Technologies, OAIC Guidance on Commercially Available AI Products, APP 1.7–1.9 Automated Decision-Making (ADM) rules, Notifiable Data Breaches (NDB) scheme, *Spam Act 2003* (Cth) & ACMA guidance.

---

## 1. Applicability: HyperLynx vs Husky Tech Repairs

**Do NOT assume either business is exempt.**

Under the *Privacy Act 1988* (Cth), private-sector organisations with annual turnover ≤ AU\$3M generally fall under the **small business exemption**, **UNLESS** an exception applies:
- Providing a health service and holding health information.
- **Trading in personal information** (buying/selling/providing lists for benefit, service or advantage).
- Being a contracted service provider for a Commonwealth contract.
- Voluntarily opting in, or being a related body corporate of an APP entity.

### Separate Entity Assessment
- **Husky Tech Repairs (consumer-facing repair business):**
  - Likely under AU\$3M initially, *but* handles consumer PII, device photographs (risk of incidental sensitive/health/financial content on screens), and behavioural telemetry linked to enquiries.
  - **Risk:** Pending Privacy Act reforms continue to scrutinize the small-business exemption, and consumer expectations (plus contractual terms with processors/payment providers) favour APP-aligned practices from day one.
- **HyperLynx / Tavelle (B2B multi-tenant SaaS & OCP platform):**
  - Processes customer PI on behalf of connected businesses (Husky, CheapGeek, Dispatch Sites, future clients). As HyperLynx grows toward enterprise/government/TAP contracts or handles cross-client analytics/AI platforms, commercial contracts and statutory triggers (Commonwealth contracts, related entities, turnover) will bind HyperLynx directly.
- **Classification of Obligations:**
  - **Statutory (currently applicable regardless of size):** *Spam Act 2003* (NO small-business exemption — applies to every commercial electronic message sent from/to Australia!), Australian Consumer Law (no misleading privacy statements!), state surveillance/telecommunications laws where relevant.
  - **Statutory (if APP entity or exception applies):** Full APPs 1–13, APP 1.7–1.9 ADM disclosure, NDB scheme.
  - **Contractual / Processor Terms:** Google Gemini API terms (Free vs Paid DPA), Twilio A2P/carrier STOP rules, Resend acceptable-use policies.
  - **Best Practice / Future-Proofing:** Treating Husky and Tavelle as APP-aligned from pilot launch (data minimisation, verified opt-out/GPC, accurate notices, Paid-tier AI DPA, breach readiness).
  - **Requires Legal Review:** Confirming corporate entity structure (ABN/ACN, related bodies corporate between HyperLynx and Husky), exact Privacy Act coverage, cross-border APP 8 transfer clauses, final retention periods, and any international customer obligations (e.g., GDPR if EU/UK visitors submit bookings/analytics).

---

## 2. APP-by-APP Technical Assessment

| Principle / Regime | Key Finding | Status |
|---|---|---|
| **APP 1 (Open & transparent management; APP 1.7–1.9 ADM)** | Husky's `v0.2-draft` privacy policy (`reviewed: false`) contains direct contradictions with actual code (see Section 5). No standalone Tavelle / HyperLynx platform privacy policy exists in the repo. No ADM decisions materially affecting individual rights/interests currently occur (AI assists staff with drafts/summaries), which should be stated accurately. | **Gap** |
| **APP 3 & 5 (Collection & notice)** | Over-collection found: click `label` captures raw `textContent` (potential emails/phones/names); `technicianNotes` (marked "Private") and raw `fileName` sent to Gemini; `browserFamily` collected without disclosure; `husky_track` cookie undisclosed; raw IPs stored transiently in D1 `rate_limits` and hashed unsalted indefinitely in `track_attempts`. | **Gap** |
| **APP 6 (Use & disclosure)** | Secondary use of operational customer PII (`clients`, `contacts`, `clientNotes`, `customerMessages`, `outreachMessages`, `repairRecords`) inside Google Gemini Intelligence tools is **not** disclosed accurately in Husky's draft policy ("aggregated metrics only"). | **High Risk** |
| **APP 7 / *Spam Act 2003* (ACMA)** | Default SMS templates state `"Reply STOP to opt out."`, **yet zero inbound Twilio/Resend webhooks, suppression tables, or pre-send opt-out checks exist**. Outreach emails lack `List-Unsubscribe`. Purely factual booking confirmations must stay free of marketing/upsells (hybrid messages trigger full Spam Act consent + unsubscribe rules). Sender identity (legal entity/ABN) is currently `undefined` in `src/config/business.ts:14-15`. | **High Risk (Statutory)** |
| **APP 8 (Cross-border disclosure)** | Data leaves Australia to US / global edge processors: Cloudflare, Vercel, Neon, Google Gemini, Resend, Twilio. **No DPA/Paid-tier verification** confirmed for Gemini API (`Free Tier` permits model training & human review!). | **High Risk** |
| **APP 11 (Security, retention & destruction)** | Multiple High/Critical security findings (`HLX-SEC-001`..`017`); raw EXIF/GPS stored in R2; retracted repair photos cached 1 year `immutable`; `ocp_sessions`, `ocp_daily_*`, `ocp_heatmap_buckets`, `website_events`, `track_attempts` never pruned; `anonymiseClientAttribution()` is dead code. | **Gap** |
| **APP 12 & 13 (Access & correction)** | No self-serve export/erasure API; manual workflow documented in `DATA_INVENTORY.md`. | **Manual only** |
| **Notifiable Data Breaches (NDB)** | If an eligible data breach occurs (likely serious harm) and entity is covered by Privacy Act, assessment required within 30 days + OAIC/individual notification. Playbook created in `INCIDENT_RESPONSE.md`. | **Ready (process)** |

---

## 3. OAIC Guidance on Online Tracking Technologies

- **Personal information classification:** Persistent/session identifiers (`ocp_session_v1`), IP addresses (raw in `rate_limits`, unsalted SHA-256 in `track_attempts`), and behavioural trajectories **linked to an enquiry (`ocp_lead_attributions`)** constitute personal information because they can reasonably single out/identify an individual. Stop describing linked attribution data as "anonymous".
- **Opt-out & GPC failures verified in code:**
  - `packages/ocp-web/src/privacy.ts:104-129`: `optOut()` silently fails when `localStorage` throws (no in-memory consent flag); fails to delete `sessionStorage["ocp_session_v1"]`; leaves DOM listeners running; cross-tab opt-out still dispatches queued events inside `transport.flush()`.
  - `husky-tech-repairs-v2/src/components/analytics/TrackEnquiryDone.tsx:12-34`: Fires conversion beacons **without checking opt-out or GPC**.
  - `husky-tech-repairs-v2/src/components/analytics/WebsiteTracker.tsx:62-95`: Legacy fallback mode ignores opt-out and GPC.
  - `husky-tech-repairs-v2/src/components/booking/BookingForm.tsx:140-150`: Snapshots `ocpAttribution` once on mount and does not clear if user opts out before submitting.
  - `apps/api/src/ocp/observability/attribution.ts:187-209`: Creates `srv_<clientId>` inside `ocp_sessions` and `ocp_events_raw` even when visitor opted out!
  - Server-side `Sec-GPC: 1` header ignored across all ingest routes.

---

## 4. OAIC Guidance on Commercially Available AI Products

- **Key OAIC rule:** Organisations should **NOT** enter personal information (especially sensitive info) into publicly available free-tier generative AI tools due to training and human-review risks.
- **Google Gemini API reality:**
  - **Free Tier / Unpaid AI Studio:** Inputs, prompts, uploaded files, and responses **may be used to train Google models and read by human reviewers** (outside EEA/CH/UK).
  - **Paid Tier / Vertex AI:** Data is **NOT** used to train Google foundational models; falls under Google Cloud DPA. Standard Paid Gemini API still logs transiently (~55 days) for abuse monitoring; **Zero Data Retention (ZDR)** requires Vertex AI configuration.
- **Verified Tavelle gap:** `GEMINI_API_KEY` tier has **not** been confirmed as Paid Tier/Vertex AI in repo/config, and Tavelle Intelligence currently transmits full unredacted `clients`, `contacts`, `portalAccess`, `clientNotes`, `customerMessages`, and `outreachMessages` (`tools.ts:951-1160`, `2383-2474`) to `generativelanguage.googleapis.com`.

---

## 5. Line-by-Line Review: Husky `v0.2-draft` Privacy Policy

**Source:** `D:\Desktop-archive\husky-tech-repairs-v2\src\app\policies\privacy\page.tsx:55-165` (`POLICY_STATUS.privacy.reviewed = false` — **preserved unchanged**; `noindex` + excluded from sitemap).

| Policy Lines | Draft Statement | Verified Reality | Action Needed |
|---|---|---|---|
| `L65-67` | "approximate device/viewport category" | Also collects `browserFamily` (`Edge`/`Chrome`/`Safari`/`Firefox`/`Other`) | Disclose `browserFamily` or stop collecting |
| `L68-70` | Links visit metadata on booking submit | Still links if user opts out mid-form; creates `srv_<clientId>` even when opted out | Fix opt-out clearing + drop `srv_<clientId>` |
| `L75-77` | "`/track` and API/portal routes excluded by default" | True in OCP mode; **FALSE** in legacy fallback (`collector.ts:17-21`) | Exclude `/track` in legacy mode or remove legacy fallback |
| `L80-83` | Spam detection records time, duration, UA | Omits unsalted truncated SHA-256 IP hash in Neon `track_attempts` & transient raw IPs in Tavelle D1 `rate_limits` | Disclose abuse-prevention IP hashing + switch to keyed HMAC + TTL prune |
| `L87-88` | "Enquiry form sets two short-lived functional cookies" | Actually sets **one** on `/book` (`husky_enquiry_result`, 1h) and **one** undisclosed on `/track` (`husky_track`, 10m, missing `Secure`) | Correct copy & add `Secure` + signing |
| `L89-91` | "sessionStorage (30m) + localStorage opt-out flag" | Accurate for OCP; legacy uses tab-lifetime `husky_visit_id` | Clarify / retire legacy |
| `L96-98` | "Opt out anytime... honour GPC automatically" | **FALSE** in `TrackEnquiryDone`, legacy `WebsiteTracker`, `localStorage`-blocked Safari private mode, & cross-tab flush | Fix all opt-out/GPC bugs before publishing |
| `L127-129` | "Google Gemini API — ... aggregated metrics only" | **DIRECT CONTRADICTION**: Intelligence tools send identifiable customer PII (`name`, `email`, `phone`, notes, messages, outreach) + `publishing/generate.ts` sends `technicianNotes` & `fileName` | Confirm Paid/Vertex AI tier, redact PII, **and** rewrite clause accurately |
| `L144` | "Raw website analytics deleted after 30 days" | True for `ocp_events_raw`; **FALSE** for `ocp_sessions` & legacy `website_events` | Add pruning crons for all raw/session tables |
| `L147-148` | "Aggregated rollups retained up to 24 months" | **FALSE**: No pruning job exists (indefinite retention) | Add 24-month rollup pruning cron |
| `L151-153` | "Enquiry & repair records retained 7 years (draft)" | No purge job exists | Confirm final period + implement retention workflow |
| `L156-158` | "Erasure removes personal CRM links on analytics" | **FALSE**: `anonymiseClientAttribution()` is dead code and leaves `opportunityId`/`repairRecordId`/`externalReference`/`sessionKey` | Wire & complete erasure function |

---

## 6. Recommended Revised Draft Language (Key Clauses — Do NOT Publish Yet)

- **For Husky Public Site (AI & Analytics sections, once fixes land):**
  > *"Internal operational tools (HyperLynx Tavelle) may use commercially contracted Google Gemini API / Vertex AI services (paid tier; customer data is not used to train public AI models) to assist staff with summarising enquiries, operational records, and drafting de-identified public repair case notes. No automated decisions materially affecting your legal rights are made without human review."*
  > *"First-party analytics uses no tracking cookies and no IP-based device fingerprinting. It uses a temporary per-tab `sessionStorage` ID (30-minute window) and, if you change your preference, a `localStorage` opt-in/opt-out flag. Server-side abuse prevention temporarily stores keyed cryptographic hashes of IP addresses, deleted automatically after [X] hours/days."*
- **For HyperLynx / Tavelle Platform Policy (new document needed):**
  - Distinguish HyperLynx's role as (a) **platform operator** for staff/organisation accounts and (b) **service provider/processor** handling customer PII on behalf of connected businesses (Husky, CheapGeek, Dispatch Sites).
  - Document sub-processors (Cloudflare, Google Cloud/Gemini, Resend, Twilio, Vercel/Neon where applicable), overseas processing (US / global edge), data retention/erasure SLA, incident notification commitments, and customer AI opt-out controls.

---

## 7. Facts Requiring Prince's Confirmation Before Publishing (`reviewed: false` Preserved)

1. Legal entity name(s) and ABN(s)/ACN(s) for **both** HyperLynx and Husky Tech Repairs.
2. Corporate/legal relationship between HyperLynx and Husky (independent pilot client vs related entity).
3. Dedicated privacy contact email & postal address (and `security@` contact).
4. **Google Gemini billing tier** (confirm whether the key is on Paid Tier with Google Cloud DPA or Vertex AI — **must NOT be Free Tier** with real customer PII!).
5. Actual configured database/storage regions for Cloudflare D1/R2, Neon Postgres, and Vercel.
6. Final retention periods for enquiries, repair records, private photos, AI chat history, and rollups.
7. Whether Husky accepts international mail-in/online enquiries (triggering foreign privacy regimes such as GDPR/UK GDPR).
8. Formal Australian lawyer review of the final policy + terms before changing `reviewed: false` to `true`.
