import { and, asc, eq } from "drizzle-orm";
import {
  businesses,
  ocpEnvironments,
  ocpPackages,
  websiteConnections,
  type TavelleDb,
} from "@tavelle/db";
import {
  HYPERLYNX_CAPABILITIES,
  OCP_PROTOCOL_VERSION,
  OcpEnvironmentSchema,
  type CapabilityKey,
  type HyperlynxPackageManifest,
  type OcpArchitectureGraph,
  type OcpEnvironment,
  type OcpEnvironmentCreateInput,
  type OcpHandshakeInput,
  type OcpHandshakeResponse,
  type OcpPrivacyConfig,
  type OcpRegistrySnapshot,
} from "@hyperlynx/ocp-contracts";
import type { Env } from "../../env.js";
import { newId, newToken } from "../../lib/ids.js";
import { connectorEncryptionKey } from "../../modules/publishing/service.js";
import { decryptSecret, verifyConnectorSignature, constantTimeEqual } from "../../modules/publishing/crypto.js";

type Scope = { orgId: string; businessId: string };

const DEFAULT_PRIVACY: OcpPrivacyConfig = {
  consentMode: "notice_opt_out",
  respectGpc: true,
  retentionDays: 30,
  excludePaths: ["/api", "/track", "/portal", "/admin"],
  collectHeatmaps: true,
  collectHealth: true,
};

const BUILTIN_PACKAGES: readonly HyperlynxPackageManifest[] = [
  {
    name: "@hyperlynx/ocp-contracts",
    platform: "ocp",
    version: "0.1.0",
    protocolVersion: OCP_PROTOCOL_VERSION,
    description:
      "Versioned HyperLynx OCP protocol contracts: canonical capability registry, app manifests, handshake, and observability event schemas.",
    capabilities: [
      "observability.traffic",
      "observability.engagement",
      "observability.heatmaps",
      "observability.health",
      "observability.ai_agents",
      "publishing.repair_cases",
      "publishing.articles",
      "leads.inbound",
      "attribution.outcomes",
    ],
    compatibility: { zod: "^4.1.12", protocol: OCP_PROTOCOL_VERSION },
    docsPath: "docs/OCP_HANDSHAKE_AND_INTEGRATION.md",
  },
  {
    name: "@hyperlynx/ocp-web",
    platform: "ocp",
    version: "0.1.0",
    protocolVersion: OCP_PROTOCOL_VERSION,
    description:
      "Lightweight, cookieless, framework-agnostic browser observability SDK and Node HMAC handshake client.",
    capabilities: [
      "observability.traffic",
      "observability.engagement",
      "observability.heatmaps",
      "observability.health",
      "observability.ai_agents",
    ],
    compatibility: { react: ">=18 (optional)", protocol: OCP_PROTOCOL_VERSION },
    docsPath: "packages/ocp-web/README.md",
  },
];

export const OCP_ARCHITECTURAL_RULES = [
  "Two-plane auth: private HMAC secrets stay server-side; browser ingest keys (ocp_pub_*) are strictly write-only.",
  "Websites remain operational and independent if Tavelle or OCP is temporarily unavailable.",
  "No IP storage, no device fingerprinting, no cross-site visitor IDs, no keystrokes or form contents in analytics.",
  "Exclude private/admin/portal/tracking routes (/api, /track, /portal, /admin) from telemetry by default.",
  "Distinguish conversion intent (clicks, form_start) from server-confirmed conversions (enquiries, bookings).",
  "Every HyperLynx app/site declares capabilities and versions in hyperlynx.manifest.json.",
] as const;

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeEnvironment(
  row: typeof ocpEnvironments.$inferSelect,
): OcpEnvironment {
  return OcpEnvironmentSchema.parse({
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    appId: row.appId,
    name: row.name,
    kind: row.kind,
    platform: row.platform,
    environment: row.environment,
    origin: row.origin,
    siteKey: row.siteKey,
    ingestEnabled: Boolean(row.ingestKey),
    ingestKeyPrefix: row.ingestKey ? `${row.ingestKey.slice(0, 14)}…` : null,
    connectionId: row.connectionId ?? null,
    appVersion: row.appVersion,
    sdkVersion: row.sdkVersion,
    protocolVersion: row.protocolVersion,
    capabilities: parseJson<CapabilityKey[]>(row.capabilitiesJson, []),
    privacy: {
      ...DEFAULT_PRIVACY,
      ...parseJson<Partial<OcpPrivacyConfig>>(row.privacyConfigJson, {}),
    },
    retentionDays: row.retentionDays,
    status: row.status,
    healthStatus: row.healthStatus,
    lastHandshakeAt: row.lastHandshakeAt ? row.lastHandshakeAt.toISOString() : null,
    lastEventAt: row.lastEventAt ? row.lastEventAt.toISOString() : null,
    lastError: row.lastError ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export async function ensureBuiltinOcpPackages(db: TavelleDb): Promise<void> {
  const now = new Date();
  for (const pkg of BUILTIN_PACKAGES) {
    await db
      .insert(ocpPackages)
      .values({
        id: `pkg_${pkg.name.replace(/[^a-z0-9]+/gi, "_")}`,
        name: pkg.name,
        platform: pkg.platform,
        version: pkg.version,
        protocolVersion: pkg.protocolVersion,
        description: pkg.description,
        capabilitiesJson: JSON.stringify(pkg.capabilities),
        compatibilityJson: JSON.stringify(pkg.compatibility),
        docsPath: pkg.docsPath ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: ocpPackages.name,
        set: {
          version: pkg.version,
          protocolVersion: pkg.protocolVersion,
          description: pkg.description,
          capabilitiesJson: JSON.stringify(pkg.capabilities),
          compatibilityJson: JSON.stringify(pkg.compatibility),
          docsPath: pkg.docsPath ?? null,
          updatedAt: now,
        },
      });
  }
}

export async function listBusinessEnvironments(
  db: TavelleDb,
  scope: Scope,
): Promise<OcpEnvironment[]> {
  const rows = await db
    .select()
    .from(ocpEnvironments)
    .where(
      and(
        eq(ocpEnvironments.orgId, scope.orgId),
        eq(ocpEnvironments.businessId, scope.businessId),
      ),
    )
    .orderBy(asc(ocpEnvironments.name), asc(ocpEnvironments.environment))
    .all();
  return rows.map(serializeEnvironment);
}

export async function createEnvironment(
  db: TavelleDb,
  scope: Scope,
  input: OcpEnvironmentCreateInput,
): Promise<{ environment: OcpEnvironment; ingestKey: string }> {
  const existing = await db
    .select()
    .from(ocpEnvironments)
    .where(
      and(
        eq(ocpEnvironments.orgId, scope.orgId),
        eq(ocpEnvironments.businessId, scope.businessId),
        eq(ocpEnvironments.appId, input.appId),
        eq(ocpEnvironments.environment, input.environment),
      ),
    )
    .get();

  const now = new Date();
  const privacy = { ...DEFAULT_PRIVACY, ...(input.privacy ?? {}) };
  if (existing) {
    const ingestKey = existing.ingestKey ?? `ocp_pub_${newToken(20)}`;
    await db
      .update(ocpEnvironments)
      .set({
        name: input.name,
        kind: input.kind,
        platform: input.platform,
        origin: input.origin,
        connectionId: input.connectionId ?? existing.connectionId,
        appVersion: input.appVersion,
        sdkVersion: input.sdkVersion,
        capabilitiesJson: JSON.stringify(input.capabilities),
        privacyConfigJson: JSON.stringify(privacy),
        retentionDays: privacy.retentionDays,
        ingestKey,
        status: "active",
        updatedAt: now,
      })
      .where(eq(ocpEnvironments.id, existing.id));
    const refreshed = await db
      .select()
      .from(ocpEnvironments)
      .where(eq(ocpEnvironments.id, existing.id))
      .get();
    return { environment: serializeEnvironment(refreshed!), ingestKey };
  }

  const id = newId();
  const siteKey = `ocp_site_${newToken(12)}`;
  const ingestKey = `ocp_pub_${newToken(20)}`;
  await db.insert(ocpEnvironments).values({
    id,
    orgId: scope.orgId,
    businessId: scope.businessId,
    appId: input.appId,
    name: input.name,
    kind: input.kind,
    platform: input.platform,
    environment: input.environment,
    origin: input.origin,
    siteKey,
    ingestKey,
    connectionId: input.connectionId ?? null,
    appVersion: input.appVersion,
    sdkVersion: input.sdkVersion,
    protocolVersion: OCP_PROTOCOL_VERSION,
    capabilitiesJson: JSON.stringify(input.capabilities),
    privacyConfigJson: JSON.stringify(privacy),
    manifestJson: null,
    retentionDays: privacy.retentionDays,
    status: "active",
    healthStatus: "pending",
    createdAt: now,
    updatedAt: now,
  });

  const saved = await db
    .select()
    .from(ocpEnvironments)
    .where(eq(ocpEnvironments.id, id))
    .get();
  return { environment: serializeEnvironment(saved!), ingestKey };
}

export async function rotateEnvironmentIngestKey(
  db: TavelleDb,
  scope: Scope,
  envId: string,
): Promise<{ environment: OcpEnvironment; ingestKey: string } | null> {
  const existing = await db
    .select()
    .from(ocpEnvironments)
    .where(
      and(
        eq(ocpEnvironments.id, envId),
        eq(ocpEnvironments.orgId, scope.orgId),
        eq(ocpEnvironments.businessId, scope.businessId),
      ),
    )
    .get();
  if (!existing) return null;

  const ingestKey = `ocp_pub_${newToken(20)}`;
  await db
    .update(ocpEnvironments)
    .set({ ingestKey, updatedAt: new Date() })
    .where(eq(ocpEnvironments.id, existing.id));

  const updated = await db
    .select()
    .from(ocpEnvironments)
    .where(eq(ocpEnvironments.id, existing.id))
    .get();
  return { environment: serializeEnvironment(updated!), ingestKey };
}

export async function disableEnvironmentIngestKey(
  db: TavelleDb,
  scope: Scope,
  envId: string,
): Promise<OcpEnvironment | null> {
  const existing = await db
    .select()
    .from(ocpEnvironments)
    .where(
      and(
        eq(ocpEnvironments.id, envId),
        eq(ocpEnvironments.orgId, scope.orgId),
        eq(ocpEnvironments.businessId, scope.businessId),
      ),
    )
    .get();
  if (!existing) return null;

  await db
    .update(ocpEnvironments)
    .set({ ingestKey: null, updatedAt: new Date() })
    .where(eq(ocpEnvironments.id, existing.id));

  const updated = await db
    .select()
    .from(ocpEnvironments)
    .where(eq(ocpEnvironments.id, existing.id))
    .get();
  return serializeEnvironment(updated!);
}

/**
 * Authenticates an inbound control-plane handshake using Bearer token + HMAC-SHA256
 * against the active website_connections secret (never using a public ingest key).
 */
export async function processOcpHandshake(
  env: Env,
  db: TavelleDb,
  headers: Headers,
  rawBody: string,
  payload: OcpHandshakeInput,
): Promise<
  | { ok: true; response: OcpHandshakeResponse }
  | { ok: false; status: 400 | 401; error: string }
> {
  const authHeader = headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const bearerToken = match?.[1]?.trim() ?? "";
  const timestamp = headers.get("x-tavelle-timestamp")?.trim() ?? "";
  const signature = headers.get("x-tavelle-signature")?.trim() ?? "";

  if (!bearerToken || !timestamp || !signature) {
    return { ok: false, status: 401, error: "Missing handshake authentication headers." };
  }

  const activeConns = await db
    .select()
    .from(websiteConnections)
    .where(eq(websiteConnections.status, "active"))
    .all();

  const keyMaterial = connectorEncryptionKey(env);
  let matchedConn: (typeof websiteConnections.$inferSelect) | null = null;
  for (const conn of activeConns) {
    let secret = "";
    try {
      secret = await decryptSecret(conn.credentialCiphertext, keyMaterial);
    } catch {
      continue;
    }
    if (!constantTimeEqual(bearerToken, secret)) continue;
    const sigOk = await verifyConnectorSignature(timestamp, rawBody, signature, secret);
    if (!sigOk) {
      return { ok: false, status: 401, error: "Invalid handshake signature or stale timestamp." };
    }
    matchedConn = conn;
    break;
  }

  if (!matchedConn) {
    return { ok: false, status: 401, error: "Unrecognised or revoked connector credential." };
  }

  const now = new Date();
  const privacy = { ...DEFAULT_PRIVACY, ...(payload.privacy ?? payload.manifest?.privacy ?? {}) };
  const existing = await db
    .select()
    .from(ocpEnvironments)
    .where(
      and(
        eq(ocpEnvironments.orgId, matchedConn.orgId),
        eq(ocpEnvironments.businessId, matchedConn.businessId),
        eq(ocpEnvironments.appId, payload.appId),
        eq(ocpEnvironments.environment, payload.environment),
      ),
    )
    .get();

  let envId: string;
  let siteKey: string;
  let ingestEnabled: boolean;

  if (existing) {
    envId = existing.id;
    siteKey = existing.siteKey;
    ingestEnabled = Boolean(existing.ingestKey);
    await db
      .update(ocpEnvironments)
      .set({
        name: payload.name,
        kind: payload.kind,
        platform: payload.platform,
        origin: payload.origin,
        connectionId: matchedConn.id,
        appVersion: payload.appVersion,
        sdkVersion: payload.sdkVersion,
        protocolVersion: payload.protocolVersion,
        capabilitiesJson: JSON.stringify(payload.capabilities),
        privacyConfigJson: JSON.stringify(privacy),
        manifestJson: payload.manifest ? JSON.stringify(payload.manifest) : existing.manifestJson,
        retentionDays: privacy.retentionDays,
        healthStatus: "healthy",
        lastHandshakeAt: now,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(ocpEnvironments.id, existing.id));
  } else {
    envId = newId();
    siteKey = `ocp_site_${newToken(12)}`;
    const ingestKey = `ocp_pub_${newToken(20)}`;
    ingestEnabled = true;
    await db.insert(ocpEnvironments).values({
      id: envId,
      orgId: matchedConn.orgId,
      businessId: matchedConn.businessId,
      appId: payload.appId,
      name: payload.name,
      kind: payload.kind,
      platform: payload.platform,
      environment: payload.environment,
      origin: payload.origin,
      siteKey,
      ingestKey,
      connectionId: matchedConn.id,
      appVersion: payload.appVersion,
      sdkVersion: payload.sdkVersion,
      protocolVersion: payload.protocolVersion,
      capabilitiesJson: JSON.stringify(payload.capabilities),
      privacyConfigJson: JSON.stringify(privacy),
      manifestJson: payload.manifest ? JSON.stringify(payload.manifest) : null,
      retentionDays: privacy.retentionDays,
      status: "active",
      healthStatus: "healthy",
      lastHandshakeAt: now,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    ok: true,
    response: {
      ok: true,
      environmentId: envId,
      siteKey,
      protocolVersion: OCP_PROTOCOL_VERSION,
      acknowledgedCapabilities: payload.capabilities,
      ingestEnabled,
      serverTime: now.toISOString(),
    },
  };
}

export async function buildRegistrySnapshot(
  db: TavelleDb,
  opts: { scope: "platform" | "org"; orgId?: string },
): Promise<OcpRegistrySnapshot> {
  await ensureBuiltinOcpPackages(db);
  const [pkgRows, envRows] = await Promise.all([
    db.select().from(ocpPackages).orderBy(asc(ocpPackages.name)).all(),
    opts.scope === "platform" || !opts.orgId
      ? db.select().from(ocpEnvironments).orderBy(asc(ocpEnvironments.name)).all()
      : db
          .select()
          .from(ocpEnvironments)
          .where(eq(ocpEnvironments.orgId, opts.orgId))
          .orderBy(asc(ocpEnvironments.name))
          .all(),
  ]);

  return {
    protocolVersion: OCP_PROTOCOL_VERSION,
    generatedAt: new Date().toISOString(),
    scope: opts.scope,
    packages: pkgRows.map((p) => ({
      name: p.name,
      platform: p.platform as "ocp" | "tap",
      version: p.version,
      protocolVersion: p.protocolVersion,
      description: p.description,
      capabilities: parseJson<CapabilityKey[]>(p.capabilitiesJson, []),
      compatibility: parseJson<Record<string, string>>(p.compatibilityJson, {}),
      ...(p.docsPath ? { docsPath: p.docsPath } : {}),
    })),
    capabilities: [...HYPERLYNX_CAPABILITIES],
    environments: envRows.map(serializeEnvironment),
    architecturalRules: [...OCP_ARCHITECTURAL_RULES],
  };
}

export async function buildArchitectureGraph(
  db: TavelleDb,
  opts: { scope: "platform" | "org"; orgId?: string },
): Promise<OcpArchitectureGraph> {
  const snapshot = await buildRegistrySnapshot(db, opts);
  const bizRows =
    opts.scope === "platform" || !opts.orgId
      ? await db.select({ id: businesses.id, name: businesses.name }).from(businesses).all()
      : await db
          .select({ id: businesses.id, name: businesses.name })
          .from(businesses)
          .where(eq(businesses.orgId, opts.orgId))
          .all();

  const bizMap = new Map(bizRows.map((b) => [b.id, b.name]));
  const nodes: OcpArchitectureGraph["nodes"] = [
    { id: "platform:ocp", kind: "platform", label: "HyperLynx OCP", meta: { protocol: OCP_PROTOCOL_VERSION } },
    { id: "platform:tavelle", kind: "platform", label: "Tavelle", meta: { role: "consumer" } },
  ];
  const edges: OcpArchitectureGraph["edges"] = [
    { from: "platform:tavelle", to: "platform:ocp", relation: "consumes" },
  ];

  const mermaidLines = [
    "flowchart LR",
    '  OCP["HyperLynx OCP"]',
    '  TAV["Tavelle"]',
    "  TAV -->|consumes| OCP",
  ];

  for (const pkg of snapshot.packages) {
    const nodeId = `pkg:${pkg.name}`;
    nodes.push({
      id: nodeId,
      kind: "package",
      label: `${pkg.name}@${pkg.version}`,
      meta: { platform: pkg.platform, protocol: pkg.protocolVersion },
    });
    edges.push({ from: "platform:ocp", to: nodeId, relation: "provides" });
    const safeId = nodeId.replace(/[^a-zA-Z0-9]/g, "_");
    mermaidLines.push(`  ${safeId}["${pkg.name}@${pkg.version}"]`);
    mermaidLines.push(`  OCP --> ${safeId}`);
  }

  for (const envRow of snapshot.environments) {
    const bizNodeId = `biz:${envRow.businessId}`;
    if (!nodes.some((n) => n.id === bizNodeId)) {
      const bizName = bizMap.get(envRow.businessId) ?? "Business";
      nodes.push({ id: bizNodeId, kind: "business", label: bizName, meta: {} });
      edges.push({ from: "platform:tavelle", to: bizNodeId, relation: "operates" });
    }
    const envNodeId = `env:${envRow.id}`;
    nodes.push({
      id: envNodeId,
      kind: "environment",
      label: `${envRow.name} (${envRow.environment})`,
      meta: {
        appId: envRow.appId,
        health: envRow.healthStatus,
        appVersion: envRow.appVersion,
        sdkVersion: envRow.sdkVersion,
      },
    });
    edges.push({ from: envNodeId, to: "platform:ocp", relation: "reports_to" });
    edges.push({ from: envNodeId, to: bizNodeId, relation: "belongs_to" });
    const safeEnv = envNodeId.replace(/[^a-zA-Z0-9]/g, "_");
    mermaidLines.push(`  ${safeEnv}["${envRow.name} (${envRow.environment})"]`);
    mermaidLines.push(`  ${safeEnv} -->|events/handshake| OCP`);
  }

  return {
    generatedAt: snapshot.generatedAt,
    nodes,
    edges,
    mermaid: mermaidLines.join("\n"),
  };
}
