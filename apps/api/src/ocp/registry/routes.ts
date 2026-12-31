import { Hono } from "hono";
import {
  OcpEnvironmentCreateInputSchema,
  OcpEnvironmentUpdateInputSchema,
  OcpHandshakeInputSchema,
} from "@hyperlynx/ocp-contracts";
import { z } from "zod";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { guardBusiness } from "../../middleware/guards.js";
import { requireSessionUser } from "../../middleware/session.js";
import { requireTenant } from "../../middleware/tenant.js";
import { listAllowedBusinessesForUser } from "../../modules/businesses/service.js";
import { isPlatformAdmin } from "../../modules/orgs/platform.js";
import { can } from "../../modules/permissions/can.js";
import {
  buildArchitectureGraph,
  buildRegistrySnapshot,
  createEnvironment,
  disableEnvironmentHandshakeSecret,
  disableEnvironmentIngestKey,
  listBusinessEnvironments,
  processOcpHandshake,
  purgeEnvironmentData,
  rotateEnvironmentHandshakeSecret,
  rotateEnvironmentIngestKey,
  updateEnvironmentSettings,
} from "./service.js";

export const ocpRegistryRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

/** Control-plane handshake (server-to-server HMAC-SHA256 authenticated). */
ocpRegistryRoutes.post("/ocp/v1/handshake", async (c) => {
  const rawBody = await c.req.text().catch(() => "");
  let parsedJson: unknown = null;
  try {
    parsedJson = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = OcpHandshakeInputSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid handshake payload." },
      400,
    );
  }
  const res = await processOcpHandshake(c.env, getDb(c.env), c.req.raw.headers, rawBody, parsed.data);
  if (!res.ok) {
    return c.json(
      {
        ok: false,
        error: res.code,
        message: res.error,
        ...(res.supportedProtocolVersions
          ? { supportedProtocolVersions: res.supportedProtocolVersions }
          : {}),
      },
      res.status,
    );
  }
  return c.json(res.response);
});

/** Machine-readable registry snapshot scoped by org & business allowlist (HLX-SEC-006). */
ocpRegistryRoutes.get("/ocp/v1/registry", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  const platform = isPlatformAdmin(c.env, user.email, user.emailVerified);
  if (!platform && (!tenant || !can(tenant.role, "org:manage"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const db = getDb(c.env);
  const allowedBusinessIds =
    !platform && tenant
      ? (await listAllowedBusinessesForUser(db, tenant.orgId, tenant.membershipId, tenant.role)).map(
          (b) => b.id,
        )
      : null;
  const snapshot = await buildRegistrySnapshot(db, {
    scope: platform ? "platform" : "org",
    orgId: tenant?.orgId,
    allowedBusinessIds,
  });
  return c.json(snapshot);
});

/** Live architecture graph (nodes, edges, and Mermaid flowchart) scoped by business allowlist (HLX-SEC-006). */
ocpRegistryRoutes.get("/ocp/v1/registry/graph", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  const platform = isPlatformAdmin(c.env, user.email, user.emailVerified);
  if (!platform && (!tenant || !can(tenant.role, "org:manage"))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const db = getDb(c.env);
  const allowedBusinessIds =
    !platform && tenant
      ? (await listAllowedBusinessesForUser(db, tenant.orgId, tenant.membershipId, tenant.role)).map(
          (b) => b.id,
        )
      : null;
  const graph = await buildArchitectureGraph(db, {
    scope: platform ? "platform" : "org",
    orgId: tenant?.orgId,
    allowedBusinessIds,
  });
  return c.json(graph);
});

/* ——— Per-business environment management ——— */

ocpRegistryRoutes.get("/ocp/v1/environments", async (c) => {
  const g = guardBusiness(c, { permission: "member:read" });
  if ("status" in g) return c.json(g.body, g.status);
  const environments = await listBusinessEnvironments(getDb(c.env), g.tenant);
  return c.json({ environments });
});

ocpRegistryRoutes.post("/ocp/v1/environments", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = OcpEnvironmentCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check environment fields." },
      400,
    );
  }
  const result = await createEnvironment(getDb(c.env), g.tenant, parsed.data);
  return c.json(result, 201);
});

ocpRegistryRoutes.post("/ocp/v1/environments/:id/ingest-key/rotate", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);
  const result = await rotateEnvironmentIngestKey(getDb(c.env), g.tenant, c.req.param("id"));
  if (!result) return c.json({ error: "not_found" }, 404);
  return c.json(result);
});

ocpRegistryRoutes.delete("/ocp/v1/environments/:id/ingest-key", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);
  const environment = await disableEnvironmentIngestKey(getDb(c.env), g.tenant, c.req.param("id"));
  if (!environment) return c.json({ error: "not_found" }, 404);
  return c.json({ environment });
});

ocpRegistryRoutes.patch("/ocp/v1/environments/:id", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = OcpEnvironmentUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check environment fields." },
      400,
    );
  }
  const environment = await updateEnvironmentSettings(
    getDb(c.env),
    g.tenant,
    c.req.param("id"),
    parsed.data,
  );
  if (!environment) return c.json({ error: "not_found" }, 404);
  return c.json({ environment });
});

ocpRegistryRoutes.post("/ocp/v1/environments/:id/handshake-secret/rotate", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);
  const result = await rotateEnvironmentHandshakeSecret(
    c.env,
    getDb(c.env),
    g.tenant,
    c.req.param("id"),
  );
  if (!result) return c.json({ error: "not_found" }, 404);
  return c.json(result);
});

ocpRegistryRoutes.delete("/ocp/v1/environments/:id/handshake-secret", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);
  const environment = await disableEnvironmentHandshakeSecret(
    getDb(c.env),
    g.tenant,
    c.req.param("id"),
  );
  if (!environment) return c.json({ error: "not_found" }, 404);
  return c.json({ environment });
});

const PurgeBodySchema = z.object({
  confirm: z.literal(true),
  scope: z.enum(["all", "raw"]).default("all"),
});

ocpRegistryRoutes.delete("/ocp/v1/environments/:id/data", async (c) => {
  const g = guardBusiness(c, { permission: "org:manage" });
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = PurgeBodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: "Pass { confirm: true, scope?: 'all' | 'raw' }." }, 400);
  }
  const result = await purgeEnvironmentData(getDb(c.env), g.tenant, c.req.param("id"), {
    scope: parsed.data.scope,
  });
  if (!result) return c.json({ error: "not_found" }, 404);
  return c.json(result);
});
