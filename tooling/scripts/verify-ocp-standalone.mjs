import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

async function main() {
  const packManifest = JSON.parse(await readFile(resolve(packDir, "manifest.json"), "utf8"));
  const contractsPkg = packManifest.packages.find((p) => p.name === "@hyperlynx/ocp-contracts");
  const webPkg = packManifest.packages.find((p) => p.name === "@hyperlynx/ocp-web");
  const hostPkg = packManifest.packages.find((p) => p.name === "@hyperlynx/ocp-host");
  assert.ok(contractsPkg && webPkg && hostPkg, "Missing packed OCP packages in manifest.json");

  const tempDir = await mkdtemp(join(tmpdir(), "ocp-standalone-verify-"));
  console.log(`[ocp:verify] Isolated install dir: ${tempDir}`);

  try {
    await writeFile(
      join(tempDir, "package.json"),
      JSON.stringify({ name: "independent-ocp-reference-app", private: true, type: "module" }, null, 2),
    );

    const contractsTgz = resolve(packDir, contractsPkg.filename);
    const webTgz = resolve(packDir, webPkg.filename);
    const hostTgz = resolve(packDir, hostPkg.filename);

    console.log("[ocp:verify] Installing all 3 packed OCP tarballs outside monorepo...");
    run(
      npmBin,
      ["install", "--no-audit", "--no-fund", contractsTgz, webTgz, hostTgz, "zod@^4.1.12"],
      tempDir,
    );

    // 1. Verify browser-safe modules in @hyperlynx/ocp-web have ZERO node:* imports.
    for (const rel of [
      "dist/index.js",
      "dist/react.js",
      "dist/attribution.js",
      "dist/client.js",
      "dist/privacy.js",
      "dist/agents.js",
      "dist/transport.js",
      "dist/types.js",
      "dist/leads.js",
    ]) {
      const src = await readFile(join(tempDir, "node_modules/@hyperlynx/ocp-web", rel), "utf8");
      assert.ok(
        !/from\s+["']node:/.test(src) && !/require\(["']node:/.test(src),
        `Browser-safe module ${rel} must not import node:* modules.`,
      );
    }

    // 2. Run independent Reference Host (@hyperlynx/ocp-host) + Synthetic Website (@hyperlynx/ocp-web) verification.
    const testScriptPath = join(tempDir, "run-reference-host-and-site.mjs");
    const fixturesJsonUrl = pathToFileURL(fixturesDir).href;
    const script = `
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  OCP_PROTOCOL_VERSION,
  OcpAttributionSnapshotSchema,
  OcpHandshakeInputSchema,
  OcpLegacyConnectorPublishPayloadSchema,
  OcpPublishContentPayloadSchema,
  OcpPublicEventBatchInputSchema,
} from "@hyperlynx/ocp-contracts";
import {
  OCP_SDK_VERSION,
  createOcpClient,
  sanitizeOcpAttribution,
} from "@hyperlynx/ocp-web";
import { sendOcpHandshake } from "@hyperlynx/ocp-web/handshake";
import { sendOcpLead } from "@hyperlynx/ocp-web/leads";
import { createInMemoryOutcomesAdapter, createMemoryOcpHost } from "@hyperlynx/ocp-host/memory";

assert.equal(OCP_PROTOCOL_VERSION, "2026-03");
assert.equal(OCP_SDK_VERSION, "0.3.0");

// Verify backward compatibility fixtures against installed @hyperlynx/ocp-contracts.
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

// Independent Reference Host built exclusively on @hyperlynx/ocp-host.
const scope = { orgId: "org_ref", businessId: "biz_ref" };
const outcomes = createInMemoryOutcomesAdapter();
const { host, storage } = createMemoryOcpHost({ outcomes });
storage.addBusinessLabel("biz_ref", "Reference SaaS Co");

const envCreated = await host.environments.create(scope, {
  appId: "synthetic-saas",
  name: "Synthetic SaaS",
  kind: "web_app",
  platform: "ocp",
  environment: "production",
  origin: "https://saas.example.test",
  appVersion: "3.1.0",
  sdkVersion: "0.3.0",
  capabilities: ["observability.traffic", "observability.events"],
});
const hsRotated = await host.environments.rotateHandshakeSecret(scope, envCreated.environment.id);
const hsSecret = hsRotated.handshakeSecret;
const ingestKey = envCreated.ingestKey;

const syntheticLeads = new Map();
let failFirstLeadResponse = true;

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
    const parsed = OcpHandshakeInputSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return sendJson(res, 400, { ok: false, error: "invalid_body" });
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(", "));
    }
    const result = await host.handshake(headers, raw, parsed.data);
    if (!result.ok) return sendJson(res, result.status, { ok: false, error: result.code, message: result.error });
    return sendJson(res, 200, result.response);
  }
  if (req.method === "POST" && req.url === "/ocp/v1/events/" + ingestKey) {
    const validated = host.validatePublicEventBatch(JSON.parse(raw));
    if (!validated.ok) return sendJson(res, validated.status, validated.body);
    const envRow = await storage.getEnvironmentByIngestKey(ingestKey);
    const result = await host.ingestEvents(envRow, validated.data, "saas.example.test", {
      authority: "browser_observed",
    });
    return sendJson(res, 202, result);
  }
  if (req.method === "POST" && req.url === "/leads") {
    const body = JSON.parse(raw);
    const ref = body.externalId;
    const isDup = syntheticLeads.has(ref);
    if (!isDup) {
      syntheticLeads.set(ref, { id: "lead_" + ref, oppId: "opp_" + ref, email: body.email });
    }
    // Simulate a partial failure on first call BEFORE attribution completes.
    if (failFirstLeadResponse) {
      failFirstLeadResponse = false;
      return sendJson(res, 503, { ok: false, error: "interrupted" });
    }
    const lead = syntheticLeads.get(ref);
    const attr = body.ocpAttribution ? OcpAttributionSnapshotSchema.parse(body.ocpAttribution) : null;
    const attrRes = await host.recordAttribution({
      orgId: scope.orgId,
      businessId: scope.businessId,
      clientId: lead.id,
      opportunityId: lead.oppId,
      externalReference: ref,
      conversionKind: "lead_created",
      ocpAttribution: attr,
    });
    return sendJson(res, isDup ? 200 : 201, {
      ok: true,
      customerId: lead.id,
      opportunityId: lead.oppId,
      duplicate: isDup,
      attributionRecorded: attrRes.recorded,
    });
  }
  return sendJson(res, 404, { ok: false });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = "http://127.0.0.1:" + server.address().port;

try {
  // 1. Authenticated handshake + 2. Environment registration + 3. Deployment ID
  const captured = [];
  const hs1 = await sendOcpHandshake({
    handshakeUrl: baseUrl + "/ocp/v1/handshake",
    connectorSecret: hsSecret,
    payload: {
      appId: "synthetic-saas",
      name: "Synthetic SaaS",
      kind: "web_app",
      environment: "production",
      origin: "https://saas.example.test",
      appVersion: "3.1.0",
      capabilities: ["observability.traffic", "observability.events"],
      intents: [{ id: "schedule_tour", category: "booking_intent" }],
    },
    fetchImpl: async (url, init) => {
      captured.push({ url, init });
      return fetch(url, init);
    },
  });
  assert.equal(hs1.ok, true);
  assert.equal(hs1.deploymentRecorded, true);
  assert.ok(hs1.deploymentId);

  // Replay rejected (409)
  const replayRes = await fetch(captured[0].url, {
    method: "POST",
    headers: captured[0].init.headers,
    body: captured[0].init.body,
  });
  assert.equal(replayRes.status, 409);

  // Freshly signed retry is idempotent (deploymentRecorded: false)
  const hs2 = await sendOcpHandshake({
    handshakeUrl: baseUrl + "/ocp/v1/handshake",
    connectorSecret: hsSecret,
    payload: {
      appId: "synthetic-saas",
      name: "Synthetic SaaS",
      kind: "web_app",
      environment: "production",
      origin: "https://saas.example.test",
      appVersion: "3.1.0",
      capabilities: ["observability.traffic", "observability.events"],
      intents: [{ id: "schedule_tour", category: "booking_intent" }],
    },
  });
  assert.equal(hs2.ok, true);
  assert.equal(hs2.deploymentRecorded, false);

  // 4. Telemetry ingestion + 5. Generic interaction aggregation
  const client = createOcpClient({
    endpoint: baseUrl + "/ocp/v1/events/" + ingestKey,
    siteKey: envCreated.environment.siteKey,
    siteVersion: "3.1.0",
    experiments: { pricing_layout: "annual_first" },
    maxBatchSize: 10,
  });
  client.trackPageview("/pricing");
  client.trackIntent("schedule_tour", { intentCategory: "booking_intent" });
  client.trackMedia("product-walkthrough", 75);
  client.flush();
  await new Promise((r) => setTimeout(r, 120));

  const forged = await fetch(baseUrl + "/ocp/v1/events/" + ingestKey, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      schemaVersion: "2026-03",
      sessionId: "sess_forge_1234",
      events: [{ eventId: "evt_forge_1", type: "conversion_confirmed", path: "/thanks", kind: "lead_created" }],
    }),
  });
  assert.equal(forged.status, 400);

  // 6. Server-confirmed conversion via sendOcpLead with simulated partial failure + retry recovery
  const snap = sanitizeOcpAttribution(client.getAttributionSnapshot("/demo"));
  const leadRes = await sendOcpLead({
    webhookUrl: baseUrl + "/leads",
    retryDelayMs: 0,
    maxAttempts: 2,
    payload: {
      name: "Buyer Co",
      email: "buyer@example.test",
      externalId: "SYN-001",
      ocpAttribution: snap,
    },
  });
  assert.equal(leadRes.ok, true);
  assert.equal(leadRes.attempts, 2);
  assert.equal(leadRes.duplicate, true);
  assert.equal(leadRes.attributionRecorded, true);
  assert.equal(syntheticLeads.size, 1);

  // 7. Attribution + 8. Commercial outcome association
  outcomes.setOutcomeByOpportunity("opp_SYN-001", {
    status: "won",
    valueCents: 420_000,
    responseMinutes: 9,
  });
  const overview = await host.analytics.overview(scope, { days: 30 });
  assert.ok(overview.intentsByCategory.some((c) => c.category === "booking_intent" && c.count === 1));
  assert.ok(overview.intentsByCategory.some((c) => c.category === "conversion_event" && c.count === 1));

  const attrSummary = await host.analytics.attribution(scope, { days: 30 }, { canReadFinance: true });
  assert.equal(attrSummary.totals.attributedLeads, 1);
  assert.equal(attrSummary.totals.wonDeals, 1);
  assert.equal(attrSummary.totals.attributedRevenueCents, 420_000);
  assert.equal(attrSummary.recentAttributions[0].appVersion, "3.1.0");
  assert.equal(attrSummary.recentAttributions[0].deploymentId, hs1.deploymentId);
  assert.deepEqual(attrSummary.byExperiment, [
    { experiment: "pricing_layout", variant: "annual_first", leads: 1, wonDeals: 1, attributedRevenueCents: 420_000 },
  ]);

  console.log("[ocp:verify] Reference Host (@hyperlynx/ocp-host) + Synthetic Website (@hyperlynx/ocp-web) 8-step test PASSED");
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
