import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const outDir = resolve(repoRoot, "dist/ocp-packages");

const PACKAGES = [
  { name: "@hyperlynx/ocp-contracts", dir: resolve(repoRoot, "packages/ocp-contracts"), expectedDeps: ["zod"] },
  { name: "@hyperlynx/ocp-web", dir: resolve(repoRoot, "packages/ocp-web"), expectedDeps: [] },
];

const FORBIDDEN_PATTERNS = ["@tavelle/", "huskytechrepairs", "husky-tech-repairs"];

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
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const artifacts = [];

  for (const pkg of PACKAGES) {
    console.log(`[ocp:pack] Building ${pkg.name}...`);
    run(npmBin, ["run", "build"], pkg.dir);

    const pkgJson = JSON.parse(await readFile(resolve(pkg.dir, "package.json"), "utf8"));
    const deps = Object.keys(pkgJson.dependencies ?? {}).sort();
    const expected = [...pkg.expectedDeps].sort();
    if (JSON.stringify(deps) !== JSON.stringify(expected)) {
      throw new Error(
        `${pkg.name} dependencies mismatch. Expected [${expected.join(", ")}], got [${deps.join(", ")}].`,
      );
    }

    const rawText = await readFile(resolve(pkg.dir, "package.json"), "utf8");
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (rawText.toLowerCase().includes(pattern)) {
        throw new Error(`${pkg.name} package.json contains forbidden reference "${pattern}".`);
      }
    }

    console.log(`[ocp:pack] Packing ${pkg.name}@${pkgJson.version}...`);
    const packOut = run(
      npmBin,
      ["pack", "--pack-destination", outDir, "--json"],
      pkg.dir,
    );
    const parsedPack = JSON.parse(packOut);
    const info = Array.isArray(parsedPack) ? parsedPack[0] : parsedPack;
    const tarballPath = resolve(outDir, info.filename);
    const tarballBytes = await readFile(tarballPath);
    const sha256Hex = createHash("sha256").update(tarballBytes).digest("hex");
    const integrity = `sha256-${createHash("sha256").update(tarballBytes).digest("base64")}`;

    // Verify every declared export file exists inside the tarball.
    const listed = run(tarBin, ["-tzf", tarballPath], outDir)
      .split(/\r?\n/)
      .map((line) => line.replace(/^package\//, "").trim())
      .filter(Boolean);
    const listedSet = new Set(listed);
    const exportPaths = collectExportPaths(pkgJson.exports);
    for (const expPath of exportPaths) {
      if (!listedSet.has(expPath)) {
        throw new Error(`${pkg.name} tarball is missing declared export "${expPath}".`);
      }
    }

    // Verify compiled JS inside dist/ contains zero forbidden Tavelle/Husky references.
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

    artifacts.push({
      name: pkg.name,
      version: pkgJson.version,
      filename: info.filename,
      size: tarballBytes.byteLength,
      sha256: sha256Hex,
      integrity,
      dependencies: pkgJson.dependencies ?? {},
      exports: [...exportPaths].sort(),
    });
    console.log(`[ocp:pack] Verified ${info.filename} (${tarballBytes.byteLength} bytes, ${integrity})`);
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
