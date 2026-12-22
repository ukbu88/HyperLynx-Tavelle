# Repairs & Publishing (Universal Website Connector)

This module turns real-world repair work into structured, privacy-reviewed, publishable website content without forcing technicians to work inside the full CRM. CheapGeek is the first business using it; the underlying data model, permissions, API and connector protocol are reusable by any Tavelle business via the `publishing` module flag.

## Routes & UI

- **Dedicated mobile capture:** `/capture` — standalone, bookmarkable / Add-to-Home-Screen route with large touch targets, native camera access (`capture="environment"`), native keyboard voice dictation support, and automatic technician / business / timestamp recording.
- **Content management & approvals:** `/app/publishing` — tabs for **Repairs & Drafts** (review slideover, AI draft generation, photo selection, privacy review, approve/reject, publish/unpublish), **Publications** (attempt ledger with retry), and **Website Connections** (register/revoke server-to-server destinations).

## Database Schema (Migration `0032_careful_thundra.sql`)

All tables are strictly scoped by `org_id` and `business_id`:

- `repair_records` — immutable operational records captured from `web_mobile`, `web_desktop`, `voice_agent`, `smart_glasses`, or `api`.
- `repair_media` — private R2-backed photographs (`org/{orgId}/biz/{businessId}/repairs/{repairId}/{mediaId}.{ext}`). Never exposed publicly by default.
- `content_items` — generated, editable, approvable website content (`draft` → `approved` → `published` / `unpublished`, plus `rejected`). Editing or regenerating never mutates `repair_records`.
- `website_connections` — individually scoped, revocable external destinations with SHA-256 credential hash and AES-GCM encrypted signing secret.
- `publications` — auditable ledger of every publish, update, and unpublish request (idempotency key, HTTP status, attempt count, live URL, error log).

## Permissions

Added to `@tavelle/contracts` (`packages/contracts/src/permissions.ts`):

- `repair:read` — owner, admin, member, viewer
- `repair:write` — owner, admin, member
- `content:read` — owner, admin, member, viewer
- `content:write` — owner, admin, member
- `content:approve` — owner, admin
- `connector:manage` — owner, admin

## Environment Variables

- `CONNECTOR_SECRET_KEY` *(optional)* — AES-GCM key material for encrypting stored website connector secrets at rest. Falls back to `BETTER_AUTH_SECRET` when unset.
- `GEMINI_API_KEY` *(optional, existing)* — used via Tavelle Intelligence's Gemini model configuration (`resolveCandidateModels` / `resolveTimeoutMs`). Falls back cleanly to a deterministic factual draft builder when unset.

## API Contracts

All business routes require the `publishing` module to be enabled and are strictly scoped to the active org/business:

| Endpoint | Permission | Purpose |
| --- | --- | --- |
| `GET /api/repairs` | `repair:read` | List captured repairs with media count & latest draft summary |
| `POST /api/repairs` | `repair:write` | Capture a new repair record (channel-independent) |
| `GET /api/repairs/:id` | `repair:read` | Get repair record, private media metadata, and content items |
| `POST /api/repairs/:id/media` | `repair:write` | Upload validated JPEG/PNG/WebP photo to private R2 |
| `GET /api/repairs/:id/media/:mediaId/view` | `repair:read` | Serve private original photo to authenticated staff |
| `DELETE /api/repairs/:id/media/:mediaId` | `repair:write` | Delete a repair photo from R2 and D1 |
| `POST /api/repairs/:id/generate-content` | `content:write` | Generate/regenerate factual draft & scan for sensitive info |
| `GET /api/content` / `GET /api/content/:id` | `content:read` | List or read content items |
| `PATCH /api/content/:id` | `content:write` | Edit draft copy, SEO, selected media, or privacy review (resets approved items to `draft`) |
| `POST /api/content/:id/approve` | `content:approve` | Explicitly approve reviewed draft |
| `POST /api/content/:id/reject` | `content:approve` | Reject draft with reason |
| `GET /api/website-connections` | `content:read` | List website destinations |
| `POST /api/website-connections` | `connector:manage` | Register destination (returns one-time signing secret) |
| `POST /api/website-connections/:id/revoke` | `connector:manage` | Revoke destination credential |
| `GET /api/publications` | `content:read` | List publication attempt ledger |
| `POST /api/content/:id/publish` | `content:approve` | Publish or update approved content on destination |
| `POST /api/content/:id/unpublish` | `content:approve` | Unpublish content from destination |
| `POST /api/publications/:id/retry` | `content:approve` | Retry a failed publication attempt |

## Website Connector Protocol (`v2026-01`)

Outbound server-to-server `POST` requests include:

- `Authorization: Bearer <tvl_conn_...>`
- `X-Tavelle-Protocol-Version: 2026-01`
- `X-Tavelle-Timestamp: <ISO-8601>`
- `X-Tavelle-Idempotency-Key: <unique-key>`
- `X-Tavelle-Signature: sha256=<HMAC-SHA256(timestamp + "." + rawBody, secret)>`

Only approved public fields and metadata-stripped (EXIF/XMP/COM/tEXt removed) approved images are transmitted. Internal `technicianNotes`, `technicianUserId`, raw `repair_records`, and unchecked photos are never included.

Unpublish requests `POST` to `<endpointUrl>/unpublish`.

### Reference Mock Receiver (dev/staging only)

Enabled whenever `allowsSeedTools(env)` is true:

- `POST /api/mock-website/v1/publications`
- `POST /api/mock-website/v1/publications/unpublish`
- `GET /api/mock-website/posts/:connectionId/:slug` (standalone HTML, `?format=json` for JSON)
- `GET /api/mock-website/media/:connectionId/:file`

The mock receiver verifies the Bearer credential hash, HMAC signature, protocol version, and idempotency key, then stores its own independent copy of the post and stripped media in R2 under `mock-website/{connectionId}/...`.

## Architectural Decisions & Outstanding Concerns

- **Metadata stripping:** Implemented in pure TypeScript (`media-sanitize.ts`) for full Cloudflare Workers compatibility without native dependencies. Handles JPEG (`APP1`–`APP15` & `COM`), PNG (keeps only essential display chunks), and WebP (`EXIF`, `XMP `, `ICCP` chunks + clears `VP8X` flags).
- **Privacy scanning:** Regex-based pre- and post-generation scan (`privacy.ts`) flags and redacts emails, phone numbers, serial numbers/IMEIs, street addresses, and passcodes. Human review (`privacyReviewed`) is still required before approval to catch customer names or visual PII inside photos.
- **Deferred (out of scope for this phase):** RepairDesk/ServiceM8 imports, social media publishing, analytics dashboards, Google Search Console integration, and automated background retry queues (manual retry + 3 inline attempts are implemented).
