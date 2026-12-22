import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { ocpEnvironments } from "@tavelle/db";
import { OcpEventBatchInputSchema } from "@hyperlynx/ocp-contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { ingestOcpEventBatch } from "./service.js";

export const ocpIngestRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const INGEST_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
} as const;

ocpIngestRoutes.options("/ocp/v1/events/:ingestKey", (c) => c.body(null, 204, INGEST_CORS));

/**
 * Write-only telemetry ingestion plane. Accepts batched OCP v1 events only when
 * authenticated with a dedicated `ocp_pub_*` ingest key — never provides read or
 * admin access, and never accepts private connector or lead webhook secrets.
 */
ocpIngestRoutes.post("/ocp/v1/events/:ingestKey", async (c) => {
  const ingestKey = c.req.param("ingestKey");
  if (!ingestKey || !ingestKey.startsWith("ocp_pub_") || ingestKey.length < 20) {
    return c.json({ error: "not_found" }, 404, INGEST_CORS);
  }

  let body: unknown = null;
  try {
    const raw = await c.req.text();
    body = raw ? JSON.parse(raw) : null;
  } catch {
    return c.json({ error: "invalid_json" }, 400, INGEST_CORS);
  }

  const parsed = OcpEventBatchInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid event batch." },
      400,
      INGEST_CORS,
    );
  }

  const db = getDb(c.env);
  const envRow = await db
    .select()
    .from(ocpEnvironments)
    .where(
      and(
        eq(ocpEnvironments.ingestKey, ingestKey),
        eq(ocpEnvironments.status, "active"),
      ),
    )
    .get();
  if (!envRow) {
    return c.json({ error: "not_found" }, 404, INGEST_CORS);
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

  const result = await ingestOcpEventBatch(db, envRow, parsed.data, originHost);
  return c.json(result, 202, INGEST_CORS);
});
