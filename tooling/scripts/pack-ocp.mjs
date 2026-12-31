import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const outDir = resolve(repoRoot, "dist/ocp-packages");

const PACKAGES = [
  { name: "@hyperlynx/ocp-contracts", dir: resolve(repoRoot, "packages/ocp-contracts"), expectedDeps: ["zod"] },
  { name: "@hyperlynx/ocp-web", dir: resolve(repoRoot, "packages/ocp-web"), expectedDeps: [] },
  {
    name: "@hyperlynx/ocp-host",
    dir: resolve(repoRoot, "packages/ocp-host"),
    expectedDeps: ["@hyperlynx/ocp-contracts"],
  },
];

const FORBIDDEN_PATTERNS = [
  "@tavelle/",
  "drizzle-orm",
  '"hono"',
  "'hono'",
  "huskytechrepairs",
  "husky-tech-repairs",
];

const OCP_WEB_BROWSER_BUNDLES = [
  "dist/index.js",
  "dist/client.js",
  "dist/react.js",
  "dist/attribution.js",
  "dist/privacy.js",
  "dist/transport.js",
  "dist/agents.js",
  "dist/leads.js",
];

const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
const tarBin = process.platform === "win32" ? "tar.exe" : "tar";

function run(cmd, args, cwd) {
  const isWinCmd = process.platform === "win32" && cmd.endsWith(".cmd");
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: isWinCmd,
  });
}

function collectExportPaths(exportsField) {
  const files = new Set();
  if (!exportsField || typeof exportsField !== "object") return files;
  for (const entry of Object.values(exportsField)) {
    if (typeof entry === "string") {
      files.add(entry.replace(/^\.\//, ""));
    } else if (entry && typeof entry === "object") {
      for (const target of Object.values(entry)) {
        if (typeof target === "string") files.add(target.replace(/^\.\//, ""));
      }
    }
  }
  return files;
}

async function main() {
  // Preserve prior version tarballs (e.g. 0.6.0) alongside new release artifacts.
  await mkdir(outDir, { recursive: true });

  const artifacts = [];

  for (const pkg of PACKAGES) {
    console.log(`[ocp:pack] Building ${pkg.name}...`);
    run(npmBin, ["run", "build"], pkg.dir);

    const srcPkgJson = JSON.parse(await readFile(resolve(pkg.dir, "package.json"), "utf8"));
    const deps = Object.keys(srcPkgJson.dependencies ?? {}).sort();
    const expected = [...pkg.expectedDeps].sort();
    if (JSON.stringify(deps) !== JSON.stringify(expected)) {
      throw new Error(
        `${pkg.name} dependencies mismatch. Expected [${expected.join(", ")}], got [${deps.join(", ")}].`,
      );
    }

    console.log(`[ocp:pack] Packing ${pkg.name}@${srcPkgJson.version} via pnpm pack...`);
    const out = run(pnpmBin, ["pack", "--pack-destination", outDir], pkg.dir).trim();
    const lastLine = out.split(/\r?\n/).filter(Boolean).pop();
    const tarballPath = lastLine && lastLine.endsWith(".tgz") ? resolve(lastLine) : resolve(outDir, `${srcPkgJson.name.replace(/^@/, "").replace("/", "-")}-${srcPkgJson.version}.tgz`);
    const filename = tarballPath.split(/[\\/]/).pop();

    const tarballBytes = await readFile(tarballPath);
    const sha256Hex = createHash("sha256").update(tarballBytes).digest("hex");
    const integrity = `sha256-${createHash("sha256").update(tarballBytes).digest("base64")}`;

    // Verify packed package.json has resolved workspace:* versions and no forbidden refs.
    const packedPkgRaw = run(tarBin, ["-xOzf", tarballPath, "package/package.json"], outDir);
    if (packedPkgRaw.includes("workspace:")) {
      throw new Error(`${pkg.name} packed package.json still contains unresolved workspace: protocol.`);
    }
    const packedPkg = JSON.parse(packedPkgRaw);
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (packedPkgRaw.toLowerCase().includes(pattern)) {
        throw new Error(`${pkg.name} packed package.json contains forbidden reference "${pattern}".`);
      }
    }

    // Verify every declared export file exists inside the tarball.
    const listed = run(tarBin, ["-tzf", tarballPath], outDir)
      .split(/\r?\n/)
      .map((line) => line.replace(/^package\//, "").trim())
      .filter(Boolean);
    const listedSet = new Set(listed);
    const exportPaths = collectExportPaths(packedPkg.exports);
    for (const expPath of exportPaths) {
      if (!listedSet.has(expPath)) {
        throw new Error(`${pkg.name} tarball is missing declared export "${expPath}".`);
      }
    }

    // Verify compiled JS inside dist/ contains zero forbidden Tavelle/Husky/framework references.
    for (const rel of listed) {
      if (rel.startsWith("dist/") && (rel.endsWith(".js") || rel.endsWith(".d.ts"))) {
        const content = run(tarBin, ["-xOzf", tarballPath, `package/${rel}`], outDir);
        const lower = content.toLowerCase();
        for (const pattern of FORBIDDEN_PATTERNS) {
          if (lower.includes(pattern)) {
            throw new Error(
              `${pkg.name} artifact ${rel} contains forbidden reference "${pattern}".`,
            );
          }
        }
      }
    }

    // Explicit browser-bundle audit for @hyperlynx/ocp-web: zero node:* and zero ./blueprint imports.
    if (pkg.name === "@hyperlynx/ocp-web") {
      for (const rel of OCP_WEB_BROWSER_BUNDLES) {
        if (!listedSet.has(rel)) {
          throw new Error(`@hyperlynx/ocp-web tarball is missing browser bundle "${rel}".`);
        }
        const content = run(tarBin, ["-xOzf", tarballPath, `package/${rel}`], outDir);
        if (/from\s+["']node:/.test(content) || /require\(\s*["']node:/.test(content) || /import\(\s*["']node:/.test(content)) {
          throw new Error(`@hyperlynx/ocp-web browser bundle "${rel}" must not import node:* modules.`);
        }
        if (/from\s+["']\.\/blueprint(?:\.js)?["']/.test(content) || /require\(\s*["']\.\/blueprint(?:\.js)?["']\)/.test(content) || /import\(\s*["']\.\/blueprint(?:\.js)?["']\)/.test(content)) {
          throw new Error(`@hyperlynx/ocp-web browser bundle "${rel}" must not import ./blueprint.`);
        }
      }
      console.log(`[ocp:pack] Browser-bundle audit passed for ${OCP_WEB_BROWSER_BUNDLES.length} @hyperlynx/ocp-web modules`);
    }

    // Also assert expected 0.7.0 release version.
    if (packedPkg.version !== "0.7.0") {
      throw new Error(`${pkg.name} expected version 0.7.0, got ${packedPkg.version}.`);
    }

    artifacts.push({
      name: pkg.name,
      version: packedPkg.version,
      filename,
      size: tarballBytes.byteLength,
      sha256: sha256Hex,
      integrity,
      dependencies: packedPkg.dependencies ?? {},
      exports: [...exportPaths].sort(),
    });
    console.log(`[ocp:pack] Verified ${filename} (${tarballBytes.byteLength} bytes, ${integrity})`);
  }

  const manifest = {
    protocolVersion: "2026-03",
    publishingProtocolVersion: "2026-01",
    generatedAt: new Date().toISOString(),
    packages: artifacts,
  };
  await writeFile(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`[ocp:pack] Wrote ${resolve(outDir, "manifest.json")}`);
}

main().catch((err) => {
  console.error("[ocp:pack] FAILED:", err);
  process.exit(1);
});
