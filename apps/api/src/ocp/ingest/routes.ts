import { Hono } from "hono";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { createTavelleOcpHost } from "../adapter/d1-storage.js";

export const ocpIngestRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const INGEST_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
} as const;

ocpIngestRoutes.options("/ocp/v1/events/:ingestKey", (c) => c.body(null, 204, INGEST_CORS));

/**
 * Write-only telemetry ingestion plane backed by `@hyperlynx/ocp-host`.
 * Accepts batched OCP v1 events only with a dedicated `ocp_pub_*` ingest key
 * and strictly rejects authoritative `conversion_confirmed` events (HLX-SEC-010).
 */
ocpIngestRoutes.post("/ocp/v1/events/:ingestKey", async (c) => {
  const ingestKey = c.req.param("ingestKey");
  if (!ingestKey || !ingestKey.startsWith("ocp_pub_") || ingestKey.length < 20) {
    return c.json({ ok: false, error: "not_found", message: "Ingest endpoint not found." }, 404, INGEST_CORS);
  }

  let body: unknown = null;
  try {
    const raw = await c.req.text();
    body = raw ? JSON.parse(raw) : null;
  } catch {
    return c.json({ ok: false, error: "invalid_json", message: "Request body is not valid JSON." }, 400, INGEST_CORS);
  }

  const host = createTavelleOcpHost(getDb(c.env), c.env);
  const validated = host.validatePublicEventBatch(body);
  if (!validated.ok) {
    return c.json(validated.body, validated.status, INGEST_CORS);
  }

  const envRow = await host.deps.storage.getEnvironmentByIngestKey(ingestKey);
  if (!envRow) {
    return c.json({ ok: false, error: "not_found", message: "Ingest endpoint not found." }, 404, INGEST_CORS);
  }

  let originHost: string | null = null;
  const originHeader = c.req.header("origin");
  if (originHeader) {
    try {
      originHost = new URL(originHeader).hostname;
    } catch {
      originHost = null;
    }
  }

  // Read Cloudflare edge geolocation transiently (zero IP headers read or stored).
  const cf = (c.req.raw as Request & { cf?: Record<string, unknown> }).cf;
  const edgeGeo = cf
    ? {
        countryCode: typeof cf.country === "string" ? cf.country : null,
        regionCode: typeof cf.regionCode === "string" ? cf.regionCode : null,
        regionName: typeof cf.region === "string" ? cf.region : null,
        city: typeof cf.city === "string" ? cf.city : null,
        postalCode: typeof cf.postalCode === "string" ? cf.postalCode : null,
      }
    : null;

  const result = await host.ingestEvents(envRow, validated.data, originHost, {
    authority: "browser_observed",
    edgeGeo,
  });
  return c.json(result, 202, INGEST_CORS);
});
