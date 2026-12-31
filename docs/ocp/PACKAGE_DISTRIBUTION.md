# HyperLynx OCP — Package Distribution

All three canonical OCP platform packages remain in the `HyperLynx-Tavelle` monorepo and are distributed as reproducible, versioned tarballs via `pnpm pack` (ensuring `workspace:*` dependencies resolve cleanly to explicit SemVer versions).

## Packages

| Package | Version | Runtime Dependencies | Browser Safe |
| --- | --- | --- | --- |
| `@hyperlynx/ocp-contracts` | `0.3.0` | `zod` | Yes |
| `@hyperlynx/ocp-web` | `0.3.0` | *(none)* | Yes (root, `./react`, `./attribution`, `./agents`, `./next`, `./leads`); `./handshake` is Node-only |
| `@hyperlynx/ocp-host` | `0.3.0` | `@hyperlynx/ocp-contracts` (`0.3.0`) | Server/Edge runtime (standard Web Crypto & `fetch`) |

## Build, Pack & Standalone Verification

```powershell
pnpm ocp:pack
pnpm ocp:verify-packages
```

- `tooling/scripts/pack-ocp.mjs` builds all 3 packages, packs with `pnpm pack --pack-destination dist/ocp-packages`, asserts zero unresolved `workspace:` protocols, asserts exact runtime dependency allowlists, scans artifacts for zero `@tavelle/`, `drizzle-orm`, `hono`, or `husky` references, verifies every `exports` entry exists inside each tarball, and writes `dist/ocp-packages/manifest.json` with SHA-256 hex and SRI hashes.
- `tooling/scripts/verify-ocp-standalone.mjs` installs all 3 `.tgz` files into an isolated temp directory outside the monorepo, asserts browser-safe `@hyperlynx/ocp-web` modules contain zero `node:*` imports, validates `0.1.0`/`0.2.0`/`2026-01` fixtures, and executes an 8-step **Reference Host (`createMemoryOcpHost`) + Synthetic Website (`@hyperlynx/ocp-web`)** HTTP test including partial-failure lead retry recovery and commercial outcome attribution.

## Consuming in a Website Repo

1. Copy `dist/ocp-packages/hyperlynx-ocp-web-0.3.0.tgz` into `vendor/` and record its SRI digest from `manifest.json`.
2. Add `"@hyperlynx/ocp-web": "file:./vendor/hyperlynx-ocp-web-0.3.0.tgz"` to `package.json` and run `npm install`.
3. Optionally install `hyperlynx-ocp-contracts-0.3.0.tgz` for server-side schema validation.
