# @hyperlynx/ocp-web

Lightweight, cookieless, privacy-by-design website observability SDK for HyperLynx OCP.

- Zero runtime dependencies
- Batched `sendBeacon` / `keepalive` transport — 100% fail-silent if OCP is unreachable
- Respects Global Privacy Control (`navigator.globalPrivacyControl`), opt-out/opt-in modes, and private-path exclusions (`/api`, `/track`, `/portal`, `/admin`)
- Supports pageviews, UTMs, device/viewport categories, scroll milestones, section active-view time, normalised click heatmaps, Core Web Vitals, and sanitised error tracking
- Includes `@hyperlynx/ocp-web/handshake` (Node HMAC control-plane helper) and `@hyperlynx/ocp-web/react` (optional React wrapper)
