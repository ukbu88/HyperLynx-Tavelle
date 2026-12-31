import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const packDir = resolve(repoRoot, "dist/ocp-packages");
const fixturesDir = resolve(repoRoot, "apps/api/test/fixtures/ocp");

const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
const nodeBin = process.execPath;

function run(cmd, args, cwd) {
  const isWinCmd = process.platform === "win32" && cmd.endsWith(".cmd");
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: isWinCmd,
  });
}

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function signHmac(ts, body, secret) {
  return `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`;
}

async function main() {
  const packManifest = JSON.parse(await readFile(resolve(packDir, "manifest.json"), "utf8"));
  const contractsPkg = packManifest.packages.find((p) => p.name === "@hyperlynx/ocp-contracts");
  const webPkg = packManifest.packages.find((p) => p.name === "@hyperlynx/ocp-web");
  assert.ok(contractsPkg && webPkg, "Missing packed OCP packages in dist/ocp-packages/manifest.json");

  const tempDir = await mkdtemp(join(tmpdir(), "ocp-standalone-verify-"));
  console.log(`[ocp:verify] Isolated install dir: ${tempDir}`);

  try {
    await writeFile(
      join(tempDir, "package.json"),
      JSON.stringify(
        {
          name: "synthetic-ocp-consumer",
          private: true,
          type: "module",
        },
        null,
        2,
      ),
    );

    const contractsTgz = resolve(packDir, contractsPkg.filename);
    const webTgz = resolve(packDir, webPkg.filename);

    console.log("[ocp:verify] Installing packed tarballs outside monorepo...");
    run(
      npmBin,
      ["install", "--no-audit", "--no-fund", contractsTgz, webTgz, "zod@^4.1.12"],
      tempDir,
    );

    // 1. Verify browser entrypoints of @hyperlynx/ocp-web have ZERO node:* imports.
    for (const rel of ["dist/index.js", "dist/react.js", "dist/attribution.js", "dist/client.js", "dist/privacy.js", "dist/agents.js", "dist/transport.js", "dist/types.js"]) {
      const src = await readFile(join(tempDir, "node_modules/@hyperlynx/ocp-web", rel), "utf8");
      assert.ok(
        !/from\s+["']node:/.test(src) && !/require\(["']node:/.test(src),
        `Browser-safe module ${rel} must not import node:* modules.`,
      );
    }

    // 2. Run a standalone Node verification script importing ONLY the installed tarballs.
    const testScriptPath = join(tempDir, "run-synthetic-host-and-site.mjs");
    const fixturesJsonUrl = pathToFileURL(fixturesDir).href;
    const script = `
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  OCP_PROTOCOL_VERSION,
  OcpAttributionSnapshotSchema,
  OcpLegacyConnectorPublishPayloadSchema,
  OcpPublicEventBatchInputSchema,
  OcpHandshakeInputSchema,
  OcpPublishContentPayloadSchema,
  isReservedConversionCustomEventName,
  isSupportedProtocolVersion,
  resolveIntentCategory,
} from "@hyperlynx/ocp-contracts";
import {
  OCP_SDK_VERSION,
  createOcpClient,
  sanitizeOcpAttribution,
} from "@hyperlynx/ocp-web";
import { sendOcpHandshake } from "@hyperlynx/ocp-web/handshake";
import { sanitizeOcpAttribution as sanitizeSubpath } from "@hyperlynx/ocp-web/attribution";

assert.equal(OCP_PROTOCOL_VERSION, "2026-03");
assert.equal(OCP_SDK_VERSION, "0.3.0");
assert.equal(typeof sanitizeSubpath, "function");
assert.equal(isSupportedProtocolVersion("2026-03"), true);
assert.equal(isSupportedProtocolVersion("2024-01"), false);
assert.equal(isReservedConversionCustomEventName("conversion_confirmed"), true);
assert.equal(isReservedConversionCustomEventName("pricing_estimator_open"), false);
assert.equal(resolveIntentCategory("demo_request"), "demo_interest");
assert.equal(
  resolveIntentCategory("schedule_tour", [{ id: "schedule_tour", category: "booking_intent" }]),
  "booking_intent",
);

// Verify compatibility fixtures (ocp-web 0.1.0, 0.2.0, and publishing 2026-01).
const fixDir = fileURLToPath("${fixturesJsonUrl}");
const fx010 = JSON.parse(await readFile(fixDir + "/ocp-web-0.1.0-fixtures.json", "utf8"));
const fx020 = JSON.parse(await readFile(fixDir + "/ocp-web-0.2.0-fixtures.json", "utf8"));
const fxPub = JSON.parse(await readFile(fixDir + "/publishing-2026-01-fixtures.json", "utf8"));
assert.ok(OcpPublicEventBatchInputSchema.safeParse(fx010.batch).success);
assert.ok(OcpHandshakeInputSchema.safeParse(fx010.handshake).success);
assert.ok(OcpPublicEventBatchInputSchema.safeParse(fx020.batch).success);
assert.ok(OcpHandshakeInputSchema.safeParse(fx020.handshake).success);
assert.ok(OcpLegacyConnectorPublishPayloadSchema.safeParse(fxPub.legacyPublish).success);
assert.ok(OcpPublishContentPayloadSchema.safeParse(fxPub.canonicalPublish).success);

// Stand up a completely independent Synthetic OCP Host (zero Tavelle/Husky dependencies).
const secret = "ocp_hs_synthetic_host_secret_123456";
const ingestKey = "ocp_pub_synthetic_ingest_key_123456";
const replayKeys = new Set();
const deployments = [];
const storedEvents = [];
const storedLeads = [];

const sha = (v) => createHash("sha256").update(v).digest("hex");
const hmac = (ts, body) => "sha256=" + createHmac("sha256", secret).update(ts + "." + body).digest("hex");

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

const server = createServer(async (req, res) => {
  const raw = await readBody(req);
  if (req.method === "POST" && req.url === "/ocp/v1/handshake") {
    const auth = req.headers.authorization || "";
    const ts = req.headers["x-tavelle-timestamp"] || "";
    const sig = req.headers["x-tavelle-signature"] || "";
    const nonce = req.headers["x-tavelle-nonce"] || "";
    if (auth !== "Bearer " + secret || sig !== hmac(ts, raw)) {
      return sendJson(res, 401, { ok: false, error: "handshake_signature_invalid" });
    }
    const parsed = OcpHandshakeInputSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return sendJson(res, 400, { ok: false, error: "invalid_body" });
    const sigKey = "sig:" + sha(ts + ":" + sig);
    if (replayKeys.has(sigKey)) return sendJson(res, 409, { ok: false, error: "handshake_replay_detected" });
    replayKeys.add(sigKey);
    if (nonce) {
      const nonceKey = "nonce:" + sha(String(nonce));
      if (replayKeys.has(nonceKey)) return sendJson(res, 409, { ok: false, error: "handshake_replay_detected" });
      replayKeys.add(nonceKey);
    }
    const { nonce: _n, ...stable } = parsed.data;
    const hash = sha(JSON.stringify(stable));
    const latest = deployments[deployments.length - 1];
    const recorded = !latest || latest.hash !== hash;
    const deploymentId = recorded ? "dep_" + (deployments.length + 1) : latest.id;
    if (recorded) deployments.push({ id: deploymentId, hash, appVersion: parsed.data.appVersion });
    return sendJson(res, 200, {
      ok: true,
      environmentId: "env_syn_1",
      siteKey: "ocp_site_syn_1",
      ingestEnabled: true,
      deploymentId,
      deploymentRecorded: recorded,
    });
  }
  if (req.method === "POST" && req.url === "/ocp/v1/events/" + ingestKey) {
    const parsed = OcpPublicEventBatchInputSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return sendJson(res, 400, { ok: false, error: "unauthorised_event_type" });
    }
    storedEvents.push(...parsed.data.events);
    return sendJson(res, 202, { ok: true, accepted: parsed.data.events.length, deduplicated: 0 });
  }
  if (req.method === "POST" && req.url === "/leads") {
    const body = JSON.parse(raw);
    const attr = body.ocpAttribution ? OcpAttributionSnapshotSchema.parse(body.ocpAttribution) : null;
    storedLeads.push({ email: body.email, attribution: attr });
    return sendJson(res, 201, { ok: true });
  }
  return sendJson(res, 404, { ok: false, error: "not_found" });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const baseUrl = "http://127.0.0.1:" + port;

try {
  // Handshake 1: fresh release -> deploymentRecorded: true
  const captured = [];
  const captureFetch = async (url, init) => {
    captured.push({ url, init });
    return fetch(url, init);
  };
  const hs1 = await sendOcpHandshake({
    handshakeUrl: baseUrl + "/ocp/v1/handshake",
    connectorSecret: secret,
    payload: {
      appId: "synthetic-saas",
      name: "Synthetic SaaS",
      environment: "production",
      origin: "https://saas.example.test",
      appVersion: "3.1.0",
      capabilities: ["observability.traffic", "observability.events"],
      intents: [{ id: "schedule_tour", category: "booking_intent" }],
    },
    fetchImpl: captureFetch,
  });
  assert.equal(hs1.ok, true);
  assert.equal(hs1.deploymentRecorded, true);

  // Replay exact signed handshake -> 409
  const replayRes = await fetch(captured[0].url, {
    method: "POST",
    headers: captured[0].init.headers,
    body: captured[0].init.body,
  });
  assert.equal(replayRes.status, 409);

  // Freshly signed retry with identical release -> 200, deploymentRecorded: false
  const hs2 = await sendOcpHandshake({
    handshakeUrl: baseUrl + "/ocp/v1/handshake",
    connectorSecret: secret,
    payload: {
      appId: "synthetic-saas",
      name: "Synthetic SaaS",
      environment: "production",
      origin: "https://saas.example.test",
      appVersion: "3.1.0",
      capabilities: ["observability.traffic", "observability.events"],
      intents: [{ id: "schedule_tour", category: "booking_intent" }],
    },
  });
  assert.equal(hs2.ok, true);
  assert.equal(hs2.deploymentRecorded, false);
  assert.equal(deployments.length, 1);

  // Synthetic B2B Website telemetry + attribution
  const client = createOcpClient({
    endpoint: baseUrl + "/ocp/v1/events/" + ingestKey,
    siteKey: "ocp_site_syn_1",
    siteVersion: "3.1.0",
    experiments: { pricing_layout: "annual_first" },
    maxBatchSize: 10,
  });
  client.trackPageview("/pricing");
  client.trackIntent("schedule_tour", { intentCategory: "booking_intent" });
  client.trackMedia("product-walkthrough", 75);
  client.trackEvent("calculator_used", { seats: 25 }, { category: "engagement" });
  client.flush();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(storedEvents.length, 4);

  // Forged conversion_confirmed & reserved custom_event rejected
  const forged1 = await fetch(baseUrl + "/ocp/v1/events/" + ingestKey, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      schemaVersion: "2026-03",
      sessionId: "sess_attacker_1",
      events: [{ eventId: "evt_forge_1", type: "conversion_confirmed", path: "/thanks", kind: "lead_created" }],
    }),
  });
  assert.equal(forged1.status, 400);

  const forged2 = await fetch(baseUrl + "/ocp/v1/events/" + ingestKey, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      schemaVersion: "2026-03",
      sessionId: "sess_attacker_2",
      events: [{ eventId: "evt_forge_2", type: "custom_event", path: "/thanks", name: "booking_confirmed" }],
    }),
  });
  assert.equal(forged2.status, 400);

  // Lead attribution preserves experiments & appVersion, and missing conversionPath stays undefined (never /book)
  const snap = sanitizeOcpAttribution(client.getAttributionSnapshot("/demo"));
  assert.ok(snap);
  await fetch(baseUrl + "/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "buyer@example.test", ocpAttribution: snap }),
  });
  await fetch(baseUrl + "/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "noattr@example.test", ocpAttribution: { sessionId: "sess_no_path_1" } }),
  });
  assert.deepEqual(storedLeads[0].attribution.experiments, { pricing_layout: "annual_first" });
  assert.equal(storedLeads[0].attribution.appVersion, "3.1.0");
  assert.equal(storedLeads[1].attribution.conversionPath, undefined);
  console.log("[ocp:verify] Synthetic Website + Synthetic Host test PASSED");
} finally {
  server.close();
}
`;
    await writeFile(testScriptPath, script);
    const out = run(nodeBin, [testScriptPath], tempDir);
    console.log(out.trim());
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[ocp:verify] FAILED:", err.message || err);
  if (err.stdout) console.error(String(err.stdout));
  if (err.stderr) console.error(String(err.stderr));
  process.exit(1);
});
