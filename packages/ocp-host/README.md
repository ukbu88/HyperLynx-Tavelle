# @hyperlynx/ocp-host

Storage- and framework-independent host runtime for the HyperLynx Operations & Content Platform (OCP).

## Responsibilities

- Website and environment registration, lifecycle, and credential rotation
- Authenticated HMAC-SHA256 handshake processing with protocol negotiation, nonce/signature replay protection, and deployment idempotency
- Public event batch validation, authority enforcement (`browser_observed` vs `server_observed` vs `host_confirmed`), deduplication, and PII scrubbing
- Generic daily page, section, intent, custom event, AI agent, and monthly heatmap aggregation
- Honest-null attribution correlation, experiment tracking, and commercial outcome joining via adapters
- Retention pruning for raw event buffers and expired handshake replay records
- Generic signed content publishing dispatch with bounded retry/backoff

## Independence

`@hyperlynx/ocp-host` depends only on `@hyperlynx/ocp-contracts` and standard Web Crypto / Fetch APIs. It has zero dependencies on Tavelle, Drizzle, Hono, Cloudflare Workers, or any specific business vertical.

## Quickstart

```ts
import { createMemoryOcpHost } from "@hyperlynx/ocp-host/memory";

const host = createMemoryOcpHost();
const { environment, ingestKey } = await host.environments.create(
  { orgId: "org_1", businessId: "biz_1" },
  { appId: "my-site", name: "My Site", environment: "production", origin: "https://example.com" },
);
```

See `docs/ocp/HOST_RUNTIME.md` in the platform repository for adapter documentation (`OcpStorageAdapter`, `OcpSecretManager`, `OcpCommercialOutcomesAdapter`, `OcpClock`, `OcpIdGenerator`).
