# HyperLynx OCP — Handshake, Telemetry & Website Integration Guide

This document describes the reusable **HyperLynx OCP** standard (protocol version `2026-03`). **Husky Tech Repairs** is the first live consumer; **CheapGeek** and future websites or apps integrate through the exact same contracts, SDK, and control-plane endpoints.

## Architecture & Data-Flow Diagram

```mermaid
flowchart LR
  subgraph Site["Connected Website (e.g. Husky, CheapGeek)"]
    SDK["@hyperlynx/ocp-web\n(cookieless, GPC-aware)"]
    Form["Lead / Booking Form\n(ocpAttribution snapshot)"]
    Prefs["AnalyticsPreferences\n(opt-out / opt-in)"]
    Server["Website Backend\n(e.g. Next.js + Neon)"]
  end

  subgraph OCP["HyperLynx OCP Plane (logical boundary in Worker)"]
    Ingest["POST /api/ocp/v1/events/:ingestKey\n(write-only ocp_pub_*)"]
    Handshake["POST /api/ocp/v1/handshake\n(HMAC-SHA256)"]
    Registry["GET /api/ocp/v1/registry\n& /registry/graph"]
    D1["D1 Tables:\nocp_environments · ocp_sessions\nocp_events_raw (30d TTL)\nocp_daily_page_metrics\nocp_daily_section_metrics\nocp_heatmap_buckets\nocp_lead_attributions"]
  end

  subgraph Tavelle["Tavelle Consumer Workspace"]
    LeadHook["POST /api/inbound/leads/:token"]
    UI["/app/website\n(7 observability views)"]
    CP["/app/platform\n(Control Plane Registry)"]
    AI["Tavelle Intelligence\n(read-only, PII-free tools)"]
  end

  SDK -->|"batched beacons (fail-silent)"| Ingest
  Prefs -->|"optOut() / optIn()"| SDK
  SDK -.->|"sessionId + entry + UTMs + slugs"| Form
  Form --> Server
  Server -->|"private webhook"| LeadHook
  Server -.->|"deploy/boot handshake"| Handshake
  Ingest --> D1
  Handshake --> D1
  LeadHook -->|"recordLeadAttribution +\nserver-confirmed conversion"| D1
  D1 --> UI
  D1 --> CP
  D1 --> Registry
  D1 -->|"aggregated, PII-free"| AI
```

## Architecture Boundary

- **`@hyperlynx/ocp-contracts`** (`packages/ocp-contracts`) — Canonical capabilities, app manifests, handshake payloads, and versioned event schemas. Zero Tavelle CRM dependencies.
- **`@hyperlynx/ocp-web`** (`packages/ocp-web`) — Lightweight, cookieless, framework-agnostic browser SDK (active-time `IntersectionObserver` section tracker, scroll milestones, heatmap click buckets + frustration/non-interactive detection, native `PerformanceObserver` CWV, sanitised errors, `getActiveOcpClient()` singleton) + Node HMAC handshake helper (`/handshake`) + optional React wrapper (`/react`).
- **OCP Control & Telemetry Plane** (`apps/api/src/ocp/`):
  - `registry/` — Handshake, environment registration, ingest key rotation, package/capability registry, architecture graph.
  - `ingest/` — Write-only `ocp_pub_*` event batch ingestion, acquisition classification (`organic`, `ai_assistant`, `paid`, `social`, `referral`, `direct`, `unknown`), idempotent dedupe, Cron raw-event pruning.
  - `observability/` — Explicit CRM attribution (`recordLeadAttribution`, `anonymiseClientAttribution`) and query endpoints powering `/app/website` and Tavelle Intelligence.
- **Consumers** — Tavelle consumes OCP capabilities rather than owning them.

## Two-Plane Authentication

1. **Control Plane (Server-to-Server, Private)**
   - Endpoint: `POST /api/ocp/v1/handshake`
   - Auth: `Authorization: Bearer <connectorSecret>`, `x-tavelle-protocol-version: 2026-03`, `x-tavelle-timestamp: <ISO>`, `x-tavelle-signature: sha256=<HMAC(timestamp + "." + rawBody)>` (5-minute replay window).
   - Returns `{ environmentId, siteKey, acknowledgedCapabilities, ingestEnabled }`.
2. **Telemetry Plane (Browser, Public Write-Only)**
   - Endpoint: `POST /api/ocp/v1/events/:ingestKey`
   - Auth: Site-scoped `ocp_pub_*` ingest key embedded in the public client URL.
   - Guarantees: **Write-only** (zero read, query, admin, or CRM access), rate-limited (`240/min` per IP), CORS-enabled, idempotent dedupe on `(environmentId, eventId)`.

## Observability & Control Plane Endpoints

- `GET /api/ocp/v1/registry` — Machine-readable snapshot of packages, canonical capabilities, environments, and architectural rules.
- `GET /api/ocp/v1/registry/graph` — Structured `{ nodes, edges, mermaid }` live ecosystem topology.
- `GET /api/ocp/v1/observability/overview` — Measured counts vs estimated sessions, channels, campaigns, devices, top pages, daily series.
- `GET /api/ocp/v1/observability/journeys` — Entry/exit pages, common multi-page sequences, conversion funnel.
- `GET /api/ocp/v1/observability/heatmaps` — Normalised 50×100 click grid, semantic targets (frustration + non-interactive), scroll milestones, section engagement.
- `GET /api/ocp/v1/observability/content` — Repair gallery & article performance, publish-date timeline, device/manufacturer breakdown (no fabricated AI search impressions; GSC slot ready).
- `GET /api/ocp/v1/observability/attribution` — Explicit lead/repair/deal/response-time attribution (revenue gated strictly behind `finance:manage`).
- `GET /api/ocp/v1/observability/health` — Core Web Vitals (`LCP`, `INP`, `CLS`), sanitised recent errors, environment ingestion status.

## Integration Guide for Future HyperLynx Websites (e.g. CheapGeek)

1. **Register an environment** in Tavelle (`/app/settings#website-analytics` or `POST /api/ocp/v1/environments`) with `appId`, `name`, `origin`, and `environment`. Save the returned write-only `ocp_pub_*` ingest key immediately (only the prefix is stored in list responses).
2. **Add `hyperlynx.manifest.json`** at the repository root declaring `appId`, `appVersion`, `sdk`, `capabilities`, `privacy`, and `verifyCommands`.
3. **Install `@hyperlynx/ocp-web`** via workspace link or vendored tarball (`vendor/hyperlynx-ocp-web-0.1.0.tgz`).
4. **Mount the tracker once in your root layout:**
   ```ts
   import { createOcpClient } from "@hyperlynx/ocp-web";

   const ocp = createOcpClient({
     endpoint: process.env.NEXT_PUBLIC_OCP_INGEST_URL!,
     siteKey: process.env.NEXT_PUBLIC_OCP_SITE_KEY,
     siteVersion: "2026.12.22",
     environment: process.env.NODE_ENV === "production" ? "production" : "development",
     consentMode: "notice_opt_out", // or "explicit_opt_in"
     contentPathPrefixes: ["/work/", "/knowledge/", "/blog/"],
   });
   ocp.start();
   ocp.trackPageview(window.location.pathname);
   ```
5. **Tag semantic sections** with `data-ocp-section="<stable-id>"` and optional `data-ocp-track="<target-id>"`.
6. **Wire explicit attribution on lead/booking forms:**
   - Read `getActiveOcpClient()?.getAttributionSnapshot('/book')` into a hidden form field `ocpAttribution`.
   - Call `getActiveOcpClient()?.trackIntent('form_start', ...)` once on first form focus (never read input values).
   - Forward `ocpAttribution` on `POST /api/inbound/leads/:token` — Tavelle automatically records `ocp_lead_attributions` and emits a server-confirmed `conversion_confirmed` event.
7. **Add a visible footer `"Analytics preferences"` control** calling `getActiveOcpClient()?.optOut()` / `optIn()`, and keep your privacy policy aligned with actual processors (Vercel, Neon, Cloudflare, Resend, Twilio, Gemini).
8. **Optional deploy handshake:** Call `sendOcpHandshake` from `@hyperlynx/ocp-web/handshake` from your server on deploy or health check.
9. **Fail-silent resilience check:** Confirm the website still renders and saves enquiries into its own database when OCP is unreachable.

## Privacy & Security Audit Checklist

- [x] Zero IP storage, zero analytics cookies (`sessionStorage` per site only, 30-min TTL).
- [x] Zero device fingerprinting, zero cross-site visitor IDs, zero keystroke or form-value recording.
- [x] Private paths excluded by default (`/api`, `/track`, `/portal`, `/admin`).
- [x] Global Privacy Control (GPC) respected; footer opt-out/opt-in UI clears queued events immediately on opt-out.
- [x] Error messages redacted of query strings, emails, phone numbers, and API key prefixes on both client and server.
- [x] Separate write-only `ocp_pub_*` ingest key from private HMAC/lead-webhook secrets; list endpoint exposes only `ingestKeyPrefix`.
- [x] Strict `(orgId, businessId)` isolation across every OCP query and endpoint.
- [x] Revenue fields gated server-side behind `finance:manage`.
- [x] Tavelle Intelligence OCP tools are read-only, permission-gated, and strip raw customer identifiers (names, emails, phones, notes).
- [x] Cron automatically prunes `ocp_events_raw` after `retentionDays` (default 30 days) while keeping compact rollups.
- [ ] Business/legal sign-off pending on Husky Privacy Policy v0.2-draft (`POLICY_STATUS.privacy.reviewed = false`).
- [ ] Rotate Resend, Twilio, and Gemini API keys shared during development before production deployment.

## Known Limitations & Future Roadmap

- **Google Search Console (GSC):** Not yet connected (`searchConsoleReady: false`); `getContentPerformance` exposes the timeline/slot without fabricating search impressions or AI citations.
- **Scale migration path:** Cloudflare D1 daily/monthly rollups comfortably serve dozens of small-business pilot sites. At higher event volumes (>1M events/day), extract `apps/api/src/ocp/ingest/` to Cloudflare Workers Analytics Engine + Queues behind the same `2026-03` HTTP contract.
- **TAP / NexRail adapter:** `ocp_environments.platform` and `ocp_packages.platform` already accept `"tap"` so industrial/manufacturing pilots can share the Control Plane registry.
- **Customer erasure endpoint:** `anonymiseClientAttribution()` is implemented and exported; wire it when a hard customer-deletion UI/endpoint is added to CRM.
