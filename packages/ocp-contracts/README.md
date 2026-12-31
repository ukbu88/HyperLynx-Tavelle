# @hyperlynx/ocp-contracts

Canonical, framework-independent protocol contracts and Zod schemas for the HyperLynx Operations & Content Platform (OCP).

## Contents

- **Versioning (`./versioning`)** — Protocol and schema version constants (`2026-03`, `2026-01`), release identity, capability negotiation, structured errors, and acknowledgements.
- **Capabilities (`./capabilities`)** — Canonical capability registry across control, telemetry, and internal planes.
- **Intents (`./intents`)** — Industry-independent intent categories, built-in intent mappings, and site-declared intent schemas.
- **Manifests & Handshake (`./manifest`)** — App manifests, environment records, registry snapshots, architecture graphs, and HMAC handshake contracts.
- **Events & Attribution (`./events`)** — Explicit event authority split (`OcpPublicEventBatchInputSchema` vs `OcpEventBatchInputSchema`), reserved conversion-event guards, and canonical `OcpAttributionSnapshotSchema`.
- **Publishing (`./publishing`)** — Generic content publishing contracts (`OcpPublish*`) plus wire-compatible `2026-01` connector aliases (`OcpLegacyConnector*`).

## Independence

This package depends only on `zod` and has no dependencies on Tavelle, Husky Tech, or any specific website framework or database.
