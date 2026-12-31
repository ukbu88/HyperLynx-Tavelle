# HyperLynx OCP — Package Distribution

All three canonical OCP platform packages remain in the `HyperLynx-Tavelle` monorepo and are distributed as reproducible, versioned tarballs via `pnpm pack` (ensuring `workspace:*` dependencies resolve cleanly to explicit SemVer versions).

## Packages

| Package | Version | Runtime Dependencies | Browser Safe |
| --- | --- | --- | --- |
| `@hyperlynx/ocp-contracts` | `0.5.0` | `zod` | Yes |
| `@hyperlynx/ocp-web` | `0.5.0` | *(none)* | Yes (root, `./react`, `./attribution`, `./agents`, `./next`, `./leads`); `./handshake` & `./blueprint` are Node-only |
| `@hyperlynx/ocp-host` | `0.5.0` | `@hyperlynx/ocp-contracts` (`0.5.0`) | Server/Edge runtime (standard Web Crypto & `fetch`) |

## Build, Pack & Standalone Verification

```powershell
pnpm ocp:pack
pnpm ocp:verify-packages
```

- `tooling/scripts/pack-ocp.mjs` builds all 3 packages, packs with `pnpm pack --pack-destination dist/ocp-packages`, asserts zero unresolved `workspace:` protocols, asserts exact runtime dependency allowlists, scans artifacts for zero `@tavelle/`, `drizzle-orm`, `hono`, or `husky` references, audits browser entrypoints (`@hyperlynx/ocp-web/dist/{index,client,react,attribution,privacy,transport,agents,leads}.js`) for zero `node:` or `./blueprint` imports, verifies every `exports` entry exists inside each tarball, and writes `dist/ocp-packages/manifest.json` with SHA-256 hex and SRI hashes.
- `tooling/scripts/verify-ocp-standalone.mjs` installs all 3 `.tgz` files into an isolated temp directory outside the monorepo and executes the complete **Phase 03 + Phase 04 Reference Host (`createMemoryOcpHost`) + Synthetic Website (`@hyperlynx/ocp-web`)** lifecycle (Blueprint extraction, deterministic hashing, hash-first handshake, replay `409`, Phase 04 high-signal events & late event `isLate`, `HLX-SEC-010`, `sendOcpLead` retry recovery, commercial outcomes, Blueprint funnels, form friction, CTA CTR, media, v2 Blueprint diff, deployment/experiment comparisons, business context, and Phase 05 `getIntelligenceContextBundle` with finance redaction).

## Consuming in a Website Repo

1. Copy `dist/ocp-packages/hyperlynx-ocp-web-0.4.0.tgz` into `vendor/` and record its SRI digest from `manifest.json`.
2. Add `"@hyperlynx/ocp-web": "file:./vendor/hyperlynx-ocp-web-0.4.0.tgz"` to `package.json` and run `npm install`.
3. Add `ocp.blueprint.config.json` and `scripts/ocp-blueprint.mjs` (`@hyperlynx/ocp-web/blueprint`) outputting `.ocp/blueprint.json`, and pass `blueprintPath: ".ocp/blueprint.json"` to `sendOcpHandshakeFromManifest`.
4. Optionally install `hyperlynx-ocp-contracts-0.4.0.tgz` for server-side schema validation.
