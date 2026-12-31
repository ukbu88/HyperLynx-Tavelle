import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { ocpEnvironments } from "@tavelle/db";
import {
  OCP_PROTOCOL_VERSION,
  OCP_SUPPORTED_EVENT_SCHEMA_VERSIONS,
  OcpPublicEventBatchInputSchema,
  isReservedConversionCustomEventName,
  isSupportedEventSchemaVersion,
} from "@hyperlynx/ocp-contracts";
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

function hasUnauthorisedPublicEvent(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const events = (body as { events?: unknown }).events;
  if (!Array.isArray(events)) return false;
  for (const item of events) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const ev = item as { type?: unknown; name?: unknown; intent?: unknown };
    if (ev.type === "conversion_confirmed") return true;
    if (ev.type === "custom_event" && typeof ev.name === "string" && isReservedConversionCustomEventName(ev.name)) {
      return true;
    }
    if (
      ev.type === "conversion_intent" &&
      typeof ev.intent === "string" &&
      isReservedConversionCustomEventName(ev.intent)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Write-only telemetry ingestion plane. Accepts batched OCP v1 events only when
 * authenticated with a dedicated `ocp_pub_*` ingest key — never provides read or
 * admin access, never accepts private connector or lead webhook secrets, and
 * strictly rejects authoritative `conversion_confirmed` events (HLX-SEC-010).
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

  if (body && typeof body === "object" && !Array.isArray(body)) {
    const rawSchemaVersion = (body as { schemaVersion?: unknown }).schemaVersion;
    if (typeof rawSchemaVersion === "string" && !isSupportedEventSchemaVersion(rawSchemaVersion)) {
      return c.json(
        {
          ok: false,
          error: "unsupported_schema_version",
          message: `Unsupported OCP event schema version "${rawSchemaVersion}".`,
          protocolVersion: OCP_PROTOCOL_VERSION,
          supportedProtocolVersions: [...OCP_SUPPORTED_EVENT_SCHEMA_VERSIONS],
        },
        400,
        INGEST_CORS,
      );
    }
  }

  if (hasUnauthorisedPublicEvent(body)) {
    return c.json(
      {
        ok: false,
        error: "unauthorised_event_type",
        message: "Authoritative conversion events cannot be submitted via a public write-only ingest key.",
        protocolVersion: OCP_PROTOCOL_VERSION,
      },
      400,
      INGEST_CORS,
    );
  }

  const parsed = OcpPublicEventBatchInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid event batch.",
        protocolVersion: OCP_PROTOCOL_VERSION,
      },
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

  const result = await ingestOcpEventBatch(db, envRow, parsed.data, originHost, {
    authority: "browser_observed",
  });
  return c.json(result, 202, INGEST_CORS);
});
