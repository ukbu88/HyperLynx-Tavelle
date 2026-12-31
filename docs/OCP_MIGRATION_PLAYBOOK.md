# HyperLynx OCP — Website Migration Playbook

Migrate any HyperLynx or client website (Next.js, Vite/SPA, Astro) onto Tavelle OCP in five steps with full governance, origin locking, structured events, and authenticated deploy handshakes.

## 1. Register separate environments in Tavelle

In Tavelle (`/app/settings#website-analytics`), under the target business:

1. Create a **`production`** environment (e.g. `origin: https://www.example.com`). Production defaults to **`strictOrigin = true`** — localhost and mismatched origins are cleanly dropped so dev traffic never pollutes live metrics.
2. Create a **`development`** environment (e.g. `origin: http://localhost:3000`). Development defaults to **`strictOrigin = false`**.
3. For each environment, copy:
   - Write-only browser ingest URL (`NEXT_PUBLIC_OCP_INGEST_URL`, contains `ocp_pub_*`)
   - Site key (`NEXT_PUBLIC_OCP_SITE_KEY`, `ocp_site_*`)
   - Production-only handshake secret (`OCP_HANDSHAKE_SECRET`, `ocp_hs_*` — **server-side only**)
   - Business inbound lead webhook (`TAVELLE_LEAD_WEBHOOK_URL` — **server-side only**)

## 2. Install `@hyperlynx/ocp-web@0.2.0` and add `hyperlynx.manifest.json`

Vendor the built tarball (`pnpm --filter @hyperlynx/ocp-web pack --pack-destination <site>/vendor`) and add:

```json
"@hyperlynx/ocp-web": "file:./vendor/hyperlynx-ocp-web-0.2.0.tgz"
```

Create `hyperlynx.manifest.json` at the repo root declaring `appId`, `name`, `platform`, `kind`, `appVersion`, `protocolVersion: "2026-03"`, `sdk`, `capabilities` (including `"observability.events"`), and `privacy`.

## 3. Mount tracker, 1-line AI-agent proxy, and privacy control

- **Root layout:** Mount a `"use client"` `<WebsiteTracker />` inside `<Suspense fallback={null}>` calling `createOcpClient(...)` with `excludePaths: ["/api", "/lab"]` (plus any private/admin routes).
- **Next.js 16 `src/proxy.ts`:**
  ```ts
  import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
  import { createOcpNextProxy } from "@hyperlynx/ocp-web/next";

  const ocpProxy = createOcpNextProxy({ siteVersion: "0.1.0" });

  export function proxy(request: NextRequest, event: NextFetchEvent) {
    ocpProxy(request, event);
    return NextResponse.next();
  }

  export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon.ico|api/).*)"],
  };
  ```
- **Footer:** Add `<AnalyticsPreferences />` (with `data-ocp-ignore=""`) and disclose first-party cookieless analytics + GPC in `/privacy`.

## 4. Tag semantic sections, CTAs, and form attribution

- Add `data-ocp-section="<stable-id>"` to major page sections.
- Add declarative tracking without extra JS:
  - `data-ocp-intent="cta_click"` + `data-ocp-track="cta-hero-pilot"` on key buttons/links (`mailto:`, `tel:`, `wa.me/`, `/contact`, `/book`, and external links are classified automatically).
  - `data-ocp-event="pricing_expanded"` + `data-ocp-category="engagement"` for lightweight custom events.
- For programmatic tracking, use `client.trackEvent(name, props?, opts?)` and `client.trackMedia(mediaId, "play" | 25 | 50 | 75 | 100, opts?)`.
- In your lead/booking API route, reuse the canonical sanitiser:
  ```ts
  import { sanitizeOcpAttribution, sanitizeOcpReferrer } from "@hyperlynx/ocp-web/attribution";
  ```

## 5. Wire deploy handshake (`ocp:handshake`)

Add `scripts/ocp-handshake.mjs` calling `sendOcpHandshakeFromManifest` from `@hyperlynx/ocp-web/handshake` with `OCP_HANDSHAKE_URL`, `OCP_HANDSHAKE_SECRET`, `NEXT_PUBLIC_SITE_URL`, and `VERCEL_GIT_COMMIT_SHA`. Run it on deploy so Tavelle verifies connectivity, syncs `hyperlynx.manifest.json`, and logs a release marker in `ocp_deployments`.

## Data-governance guarantees

- Public `ocp_pub_*` ingest keys are strictly write-only.
- Private `ocp_hs_*` handshake secrets are encrypted at rest with AES-GCM and verified via HMAC-SHA256 with a 5-minute replay window.
- Distinct custom `event_name` values are capped at 100 per `(environment, day)` to protect D1 cardinality.
- Emails, phone numbers, query strings, and tokens are scrubbed from error messages, labels, and custom event `props`.
- Owners/admins can clear an environment's analytics data anytime via `DELETE /api/ocp/v1/environments/:id/data` (`{ confirm: true, scope: "all" | "raw" }`) or the **Clear data** button in Settings.
