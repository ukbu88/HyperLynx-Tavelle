# HyperLynx OCP — Package Distribution

During Phase 01, the canonical OCP packages remain in the `HyperLynx-Tavelle` monorepo and are distributed as reproducible, versioned tarballs with SHA-256 integrity checksums.

## Packages

| Package | Version | Runtime Dependencies | Browser Safe |
| --- | --- | --- | --- |
| `@hyperlynx/ocp-contracts` | `0.3.0` | `zod` | Yes |
| `@hyperlynx/ocp-web` | `0.3.0` | *(none)* | Yes (root, `./react`, `./attribution`, `./agents`, `./next`); `./handshake` is Node-only |

## Build & Pack

```powershell
pnpm ocp:pack
```

`tooling/scripts/pack-ocp.mjs`:
1. Builds `@hyperlynx/ocp-contracts` (`dist/*.js`, `dist/*.d.ts`) and `@hyperlynx/ocp-web`.
2. Verifies exact runtime dependency allowlists (`zod` only for `ocp-contracts`, empty for `ocp-web`).
3. Scans `package.json` and compiled artifacts to ensure zero `@tavelle/` or `huskytechrepairs` references exist.
4. Verifies every file referenced in `package.json#exports` is present inside the tarball.
5. Writes tarballs + `dist/ocp-packages/manifest.json` containing byte size, hex SHA-256, and SRI `sha256-...` integrity digests.

## External Install & Platform-Independence Verification

```powershell
pnpm ocp:verify-packages
```

`tooling/scripts/verify-ocp-standalone.mjs`:
1. Creates a fresh temp directory completely outside the monorepo.
2. Installs the packed `.tgz` artifacts with `npm install`.
3. Asserts all browser entrypoints of `@hyperlynx/ocp-web` contain zero `node:*` imports.
4. Validates `ocp-web@0.1.0`, `ocp-web@0.2.0`, and `2026-01` publishing fixtures using only the installed tarballs.
5. Stands up an independent **Synthetic OCP Host** (`http.createServer`) and runs a **Synthetic B2B Website** exercising:
   - Signed handshake with nonce (`deploymentRecorded: true`)
   - Exact handshake replay rejection (`409`)
   - Freshly signed retry idempotency (`200`, `deploymentRecorded: false`)
   - Browser telemetry + custom intents + media milestones (`202`)
   - Forged `conversion_confirmed` and reserved `custom_event` rejection (`400`)
   - Attribution snapshot persistence preserving `experiments`, `appVersion`, and honest `undefined` missing `conversionPath`

## Consuming in a Website Repo

1. Copy the versioned `.tgz` from `dist/ocp-packages/` into the website's `vendor/` directory and record the SRI hash from `manifest.json`.
2. Add `"@hyperlynx/ocp-web": "file:./vendor/hyperlynx-ocp-web-0.3.0.tgz"` (and optionally `@hyperlynx/ocp-contracts` for server-side schema validation).
3. Run the site's install, typecheck, test, and production build.
