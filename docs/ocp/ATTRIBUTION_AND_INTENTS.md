# HyperLynx OCP — Attribution & Generic Intents

## End-to-End Attribution Lifecycle

```mermaid
sequenceDiagram
  participant B as Browser (@hyperlynx/ocp-web)
  participant S as Website Server
  participant H as OCP Host (Tavelle)
  participant DB as D1 / Storage

  B->>H: POST /api/ocp/v1/events/ocp_pub_* (experiments, siteVersion, pageviews, intents)
  B->>S: Form submit + getAttributionSnapshot()
  S->>S: sanitizeOcpAttribution() (preserves experiments, appVersion, deploymentId)
  S->>H: POST /api/inbound/leads/:token
  H->>DB: addLead() -> clients, contacts, opportunities
  H->>DB: waitUntil(recordLeadAttribution()) -> ocp_lead_attributions
  H->>DB: ingestOcpEventBatch(..., { authority: "host_confirmed" }) -> conversion_confirmed
  H-->>S: 201 { customerId, opportunityId }
```

## Preserved Attribution Fields

`OcpAttributionSnapshotSchema` (canonical in `@hyperlynx/ocp-contracts`) preserves:

- `websiteKey` — matching OCP environment `siteKey`
- `sessionId` — pseudonymous per-site session key (no IP or fingerprinting)
- `entryPath` / `conversionPath` — optional; **never fabricated** when absent
- `referrerHost` & `utm` (`source`, `medium`, `campaign`, `content`, `term`)
- `experiments` — up to 8 key/value variant assignments (stored in `ocp_lead_attributions.experiments_json`)
- `appVersion` — deployed website version (stored in `ocp_lead_attributions.app_version`)
- `deploymentId` — resolved from payload or matched `ocp_deployments` row (stored in `ocp_lead_attributions.deployment_id`)
- `touchedContentSlugs` — up to 10 content slugs visited prior to conversion

## Honest-Null Policy

Prior to Phase 01, `recordLeadAttribution()` defaulted missing `conversionPath` values to `"/book"`. That vertical-specific default has been removed: when neither `ocpAttribution.conversionPath` nor `landingPage` is supplied, `conversion_path` is persisted honestly as `null`.

## Experiment & Revenue Rollups

`getAttributionSummary()` returns:
- `recentAttributions[]` with `experiments`, `appVersion`, and `deploymentId`
- `byExperiment[]` aggregating `{ experiment, variant, leads, wonDeals, attributedRevenueCents }` (revenue gated by `canSeeFinance` / `finance:manage`)

## Generic Intent Taxonomy

OCP supports industry-independent intent categories stored in `ocp_daily_intent_metrics`:

- `cta_interaction` (`cta_click`)
- `form_interaction` (`form_start`, `form_error`, `form_submit_attempt`)
- `contact_intent` (`call_click`, `whatsapp_click`, `email_click`, `contact_visit`)
- `media_engagement` (`media_progress` milestones)
- `product_interest` (`product_view`, `pricing_view`, `quote_request`)
- `booking_intent` (`booking_click`)
- `demo_interest` (`demo_view`, `demo_request`)
- `conversion_event` (host-confirmed `conversion_confirmed` outcomes)
- `navigation_intent` (`outbound_click`, `download_click`)
- `custom` (undeclared custom intents)

Websites declare domain-specific intents in `hyperlynx.manifest.json` under `intents`:

```json
{
  "intents": [
    { "id": "tap_pilot_request", "category": "demo_interest", "label": "Request TAP pilot" },
    { "id": "proposal_requested", "category": "product_interest", "label": "Request proposal" }
  ]
}
```

Precedence in `resolveIntentCategory()`: explicit event `intentCategory` → site manifest `intents[]` → built-in intent map → `"custom"`. Existing `ocp_daily_page_metrics` columns (`callClicks`, `whatsappClicks`, `bookingClicks`, `formStarts`, `enquiries`, `bookings`) remain populated for backwards UI compatibility.
