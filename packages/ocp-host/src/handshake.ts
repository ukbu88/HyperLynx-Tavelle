import {
  HYPERLYNX_CAPABILITIES,
  OCP_CONTRACTS_PACKAGE_VERSION,
  OCP_PROTOCOL_VERSION,
  OCP_SUPPORTED_PROTOCOL_VERSIONS,
  OcpEnvironmentSchema,
  SUPPORTED_CAPABILITY_KEYS,
  isSupportedProtocolVersion,
  negotiateCapabilities,
  type CapabilityKey,
  type HyperlynxPackageManifest,
  type OcpArchitectureGraph,
  type OcpBlueprintStatus,
  type OcpEnvironment,
  type OcpEnvironmentCreateInput,
  type OcpEnvironmentUpdateInput,
  type OcpHandshakeInput,
  type OcpHandshakeResponse,
  type OcpPrivacyConfig,
  type OcpProtocolErrorCode,
  type OcpRegistrySnapshot,
  type OcpSignalLifecycleStatus,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpAuthPolicy,
  type OcpEnvironmentRecord,
  type OcpHostDeps,
  type OcpTenantScope,
} from "./adapters.js";
import { verifyAndStoreBlueprint } from "./blueprints.js";
import { constantTimeEqual, sha256Hex, verifyOcpSignature } from "./crypto.js";

export const DEFAULT_OCP_PRIVACY: OcpPrivacyConfig = {
  consentMode: "notice_opt_out",
  respectGpc: true,
  retentionDays: 30,
  excludePaths: ["/api", "/track", "/portal", "/admin"],
  collectHeatmaps: true,
  collectHealth: true,
};

export const OCP_HOST_PACKAGE_VERSION = "0.7.0" as const;

export const DEFAULT_OCP_PACKAGES: readonly HyperlynxPackageManifest[] = [
  {
    name: "@hyperlynx/ocp-contracts",
    platform: "ocp",
    version: OCP_CONTRACTS_PACKAGE_VERSION,
    protocolVersion: OCP_PROTOCOL_VERSION,
    description:
      "Versioned HyperLynx OCP protocol contracts: canonical capability registry, versioning, intents, app manifests, Blueprints, business context, handshake, publishing, analytics, signals, System 1 triage, and attention schemas.",
    capabilities: [...SUPPORTED_CAPABILITY_KEYS],
    compatibility: { zod: "^4.1.12", protocol: OCP_PROTOCOL_VERSION },
    docsPath: "docs/ocp/CONTRACTS_AND_VERSIONING.md",
  },
  {
    name: "@hyperlynx/ocp-web",
    platform: "ocp",
    version: "0.7.0",
    protocolVersion: OCP_PROTOCOL_VERSION,
    description:
      "Zero-dependency, cookieless, framework-agnostic browser observability SDK, attribution sanitiser, lead sync helper, React hooks, Next.js proxy helper, Blueprint extractor, and Node HMAC handshake client.",
    capabilities: [
      "observability.traffic",
      "observability.engagement",
      "observability.heatmaps",
      "observability.health",
      "observability.ai_agents",
      "observability.events",
      "context.blueprint",
    ],
    compatibility: { react: ">=18 (optional)", protocol: OCP_PROTOCOL_VERSION },
    docsPath: "packages/ocp-web/README.md",
  },
  {
    name: "@hyperlynx/ocp-host",
    platform: "ocp",
    version: OCP_HOST_PACKAGE_VERSION,
    protocolVersion: OCP_PROTOCOL_VERSION,
    description:
      "Storage- and framework-independent OCP host runtime: handshake, Blueprint negotiation, replay defense, event authority, ingestion, generic metric rollups, attribution, publishing dispatch, deterministic signals, Jev System 1 triage, and attention management.",
    capabilities: [
      ...SUPPORTED_CAPABILITY_KEYS,
    ],
    compatibility: { "@hyperlynx/ocp-contracts": "0.7.0", protocol: OCP_PROTOCOL_VERSION },
    docsPath: "docs/ocp/HOST_RUNTIME.md",
  },
];

export const DEFAULT_OCP_ARCHITECTURAL_RULES = [
  "Two-plane auth: private HMAC secrets stay server-side; browser ingest keys (ocp_pub_*) are strictly write-only.",
  "Websites remain operational and independent if the OCP host is temporarily unavailable.",
  "No IP storage, no device fingerprinting, no cross-site visitor IDs, no keystrokes or form contents in analytics.",
  "Exclude private/admin/portal/tracking routes (/api, /track, /portal, /admin) from telemetry by default.",
  "Distinguish conversion intent (clicks, form_start) from host-confirmed conversions (leads, bookings, outcomes).",
  "Every connected app/site declares capabilities, intents, and versions in hyperlynx.manifest.json.",
] as const;

const HANDSHAKE_MAX_SKEW_MS = 5 * 60 * 1000;
const HANDSHAKE_REPLAY_TTL_MS = 10 * 60 * 1000;
const NONCE_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;

const ACTIVE_INSTRUMENTATION_SIGNAL_STATUSES: readonly OcpSignalLifecycleStatus[] = [
  "new",
  "ongoing",
  "acknowledged",
  "investigating",
  "reopened",
];
const ACTIVE_INSTRUMENTATION_SIGNAL_STATUS_SET = new Set<OcpSignalLifecycleStatus>(
  ACTIVE_INSTRUMENTATION_SIGNAL_STATUSES,
);
const CORE_OBSERVABILITY_CAPABILITIES = [
  "observability.traffic",
  "observability.engagement",
  "observability.events",
] as const;

async function autoResolveStaleInstrumentationSignals(
  deps: OcpHostDeps,
  opts: {
    orgId: string;
    businessId: string;
    environmentId: string;
    resolveMissingCapabilities: boolean;
    resolveBlueprintGap: boolean;
    now: Date;
  },
): Promise<void> {
  if (!opts.resolveMissingCapabilities && !opts.resolveBlueprintGap) return;
  if (
    typeof deps.storage.listSignals !== "function" ||
    typeof deps.storage.upsertSignal !== "function"
  ) {
    return;
  }

  const codesToResolve = new Set<string>();
  if (opts.resolveMissingCapabilities) {
    codesToResolve.add("instrumentation_missing_capabilities");
  }
  if (opts.resolveBlueprintGap) {
    codesToResolve.add("instrumentation_blueprint_coverage_gap");
  }

  const activeSignals = await deps.storage.listSignals(opts.orgId, {
    businessId: opts.businessId,
    statuses: ACTIVE_INSTRUMENTATION_SIGNAL_STATUSES,
    limit: 500,
  });

  for (const signal of activeSignals) {
    if (!ACTIVE_INSTRUMENTATION_SIGNAL_STATUS_SET.has(signal.status)) continue;
    if (!codesToResolve.has(signal.signalCode)) continue;
    if (signal.businessId !== opts.businessId) continue;
    if (signal.environmentId !== opts.environmentId && signal.environmentId !== null) {
      continue;
    }
    await deps.storage.upsertSignal({
      ...signal,
      status: "resolved",
      snoozedUntil: null,
      isNewIssue: false,
      resolvedAt: opts.now,
      updatedAt: opts.now,
    });
  }
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeEnvironment(row: OcpEnvironmentRecord): OcpEnvironment {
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
    handshakeConfigured: Boolean(row.handshakeSecretCiphertext),
    handshakeSecretPrefix: row.handshakeSecretPrefix ?? null,
    strictOrigin: row.strictOrigin !== false,
    connectionId: row.connectionId ?? null,
    appVersion: row.appVersion,
    sdkVersion: row.sdkVersion,
    protocolVersion: row.protocolVersion,
    capabilities: parseJson<CapabilityKey[]>(row.capabilitiesJson, []),
    privacy: {
      ...DEFAULT_OCP_PRIVACY,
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

export async function ensureBuiltinOcpPackages(deps: OcpHostDeps): Promise<void> {
  const clock = deps.clock ?? defaultOcpClock;
  const pkgs = deps.packages ?? DEFAULT_OCP_PACKAGES;
  await deps.storage.upsertPackages(pkgs, clock.now());
}

export async function listBusinessEnvironments(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
): Promise<OcpEnvironment[]> {
  const rows = await deps.storage.listEnvironments({
    scope: "business",
    orgId: scope.orgId,
    businessId: scope.businessId,
  });
  return rows.map(serializeEnvironment);
}

export async function createEnvironment(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  input: OcpEnvironmentCreateInput,
): Promise<{ environment: OcpEnvironment; ingestKey: string }> {
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const now = clock.now();
  const privacy = { ...DEFAULT_OCP_PRIVACY, ...(input.privacy ?? {}) };
  const existing = await deps.storage.getEnvironmentByAppEnv(scope, input.appId, input.environment);

  if (existing) {
    const ingestKey = existing.ingestKey ?? `ocp_pub_${ids.newToken(20)}`;
    await deps.storage.updateEnvironment(existing.id, {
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
    });
    const refreshed = await deps.storage.getEnvironmentById(scope, existing.id);
    return { environment: serializeEnvironment(refreshed!), ingestKey };
  }

  const id = ids.newId();
  const siteKey = `ocp_site_${ids.newToken(12)}`;
  const ingestKey = `ocp_pub_${ids.newToken(20)}`;
  const strictOrigin = input.strictOrigin ?? input.environment === "production";
  const record: OcpEnvironmentRecord = {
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
    handshakeSecretCiphertext: null,
    handshakeSecretPrefix: null,
    strictOrigin,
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
    lastHandshakeAt: null,
    lastEventAt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
  await deps.storage.insertEnvironment(record);
  return { environment: serializeEnvironment(record), ingestKey };
}

export async function rotateEnvironmentIngestKey(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  envId: string,
): Promise<{ environment: OcpEnvironment; ingestKey: string } | null> {
  const existing = await deps.storage.getEnvironmentById(scope, envId);
  if (!existing) return null;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const clock = deps.clock ?? defaultOcpClock;
  const ingestKey = `ocp_pub_${ids.newToken(20)}`;
  await deps.storage.updateEnvironment(existing.id, { ingestKey, updatedAt: clock.now() });
  const updated = await deps.storage.getEnvironmentById(scope, existing.id);
  return { environment: serializeEnvironment(updated!), ingestKey };
}

export async function disableEnvironmentIngestKey(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  envId: string,
): Promise<OcpEnvironment | null> {
  const existing = await deps.storage.getEnvironmentById(scope, envId);
  if (!existing) return null;
  const clock = deps.clock ?? defaultOcpClock;
  await deps.storage.updateEnvironment(existing.id, { ingestKey: null, updatedAt: clock.now() });
  const updated = await deps.storage.getEnvironmentById(scope, existing.id);
  return serializeEnvironment(updated!);
}

export async function rotateEnvironmentHandshakeSecret(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  envId: string,
): Promise<{ environment: OcpEnvironment; handshakeSecret: string } | null> {
  const existing = await deps.storage.getEnvironmentById(scope, envId);
  if (!existing) return null;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const clock = deps.clock ?? defaultOcpClock;
  const handshakeSecret = `ocp_hs_${ids.newToken(24)}`;
  const ciphertext = await deps.secrets.encrypt(handshakeSecret);
  const prefix = `${handshakeSecret.slice(0, 14)}…`;
  await deps.storage.updateEnvironment(existing.id, {
    handshakeSecretCiphertext: ciphertext,
    handshakeSecretPrefix: prefix,
    updatedAt: clock.now(),
  });
  const updated = await deps.storage.getEnvironmentById(scope, existing.id);
  return { environment: serializeEnvironment(updated!), handshakeSecret };
}

export async function disableEnvironmentHandshakeSecret(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  envId: string,
): Promise<OcpEnvironment | null> {
  const existing = await deps.storage.getEnvironmentById(scope, envId);
  if (!existing) return null;
  const clock = deps.clock ?? defaultOcpClock;
  await deps.storage.updateEnvironment(existing.id, {
    handshakeSecretCiphertext: null,
    handshakeSecretPrefix: null,
    updatedAt: clock.now(),
  });
  const updated = await deps.storage.getEnvironmentById(scope, existing.id);
  return serializeEnvironment(updated!);
}

export async function updateEnvironmentSettings(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  envId: string,
  patch: OcpEnvironmentUpdateInput,
): Promise<OcpEnvironment | null> {
  const existing = await deps.storage.getEnvironmentById(scope, envId);
  if (!existing) return null;
  const clock = deps.clock ?? defaultOcpClock;
  const currentPrivacy = {
    ...DEFAULT_OCP_PRIVACY,
    ...parseJson<Partial<OcpPrivacyConfig>>(existing.privacyConfigJson, {}),
  };
  const nextRetention = patch.retentionDays ?? existing.retentionDays;
  const nextPrivacy = { ...currentPrivacy, retentionDays: nextRetention };
  await deps.storage.updateEnvironment(existing.id, {
    ...(patch.origin !== undefined ? { origin: patch.origin } : {}),
    ...(patch.strictOrigin !== undefined ? { strictOrigin: patch.strictOrigin } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    retentionDays: nextRetention,
    privacyConfigJson: JSON.stringify(nextPrivacy),
    updatedAt: clock.now(),
  });
  const updated = await deps.storage.getEnvironmentById(scope, existing.id);
  return serializeEnvironment(updated!);
}

export async function purgeEnvironmentData(
  deps: OcpHostDeps,
  scope: OcpTenantScope,
  envId: string,
  opts: { scope: "all" | "raw" },
): Promise<{ ok: true; environment: OcpEnvironment; deletedScope: "all" | "raw" } | null> {
  const existing = await deps.storage.getEnvironmentById(scope, envId);
  if (!existing) return null;
  const clock = deps.clock ?? defaultOcpClock;
  await deps.storage.purgeEnvironmentData(existing.id, opts.scope, clock.now());
  const updated = await deps.storage.getEnvironmentById(scope, existing.id);
  return { ok: true, environment: serializeEnvironment(updated!), deletedScope: opts.scope };
}

export async function pruneExpiredHandshakeReplays(
  deps: OcpHostDeps,
  now?: Date,
): Promise<number> {
  const cutoff = now ?? (deps.clock ?? defaultOcpClock).now();
  return deps.storage.pruneExpiredHandshakeReplays(cutoff);
}

export type OcpHandshakeResult =
  | { ok: true; response: OcpHandshakeResponse }
  | {
      ok: false;
      status: 400 | 401 | 403 | 409;
      code: OcpProtocolErrorCode;
      error: string;
      supportedProtocolVersions?: string[];
    };

/**
 * Authenticates and processes an inbound OCP control-plane handshake.
 * Enforces protocol negotiation, ±5m skew check, optional body-signed nonce,
 * per-environment `ocp_hs_*` scope binding, atomic replay blocking, and
 * deployment idempotency.
 */
export async function processOcpHandshake(
  deps: OcpHostDeps,
  headers: Headers,
  rawBody: string,
  payload: OcpHandshakeInput,
): Promise<OcpHandshakeResult> {
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;

  // 1. Protocol version negotiation.
  const headerProtocol = headers.get("x-tavelle-protocol-version")?.trim();
  if (headerProtocol && headerProtocol !== payload.protocolVersion) {
    return {
      ok: false,
      status: 400,
      code: "unsupported_protocol_version",
      error: `Protocol version header "${headerProtocol}" does not match payload "${payload.protocolVersion}".`,
      supportedProtocolVersions: [...OCP_SUPPORTED_PROTOCOL_VERSIONS],
    };
  }
  if (!isSupportedProtocolVersion(payload.protocolVersion)) {
    return {
      ok: false,
      status: 400,
      code: "unsupported_protocol_version",
      error: `Unsupported OCP protocol version "${payload.protocolVersion}".`,
      supportedProtocolVersions: [...OCP_SUPPORTED_PROTOCOL_VERSIONS],
    };
  }

  // 2. Auth headers and timestamp skew validation.
  const authHeader = headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const bearerToken = match?.[1]?.trim() ?? "";
  const timestamp = headers.get("x-tavelle-timestamp")?.trim() ?? "";
  const signature = headers.get("x-tavelle-signature")?.trim() ?? "";

  if (!bearerToken || !timestamp || !signature) {
    return {
      ok: false,
      status: 401,
      code: "handshake_auth_missing",
      error: "Missing handshake authentication headers.",
    };
  }

  const parsedTsMs = Date.parse(timestamp);
  const now = clock.now();
  if (Number.isNaN(parsedTsMs) || Math.abs(now.getTime() - parsedTsMs) > HANDSHAKE_MAX_SKEW_MS) {
    return {
      ok: false,
      status: 401,
      code: "handshake_timestamp_expired",
      error: "Handshake timestamp is invalid or outside the 5-minute replay window.",
    };
  }

  // 3. Optional nonce header must match signed body nonce.
  const headerNonce = headers.get("x-tavelle-nonce")?.trim();
  if (headerNonce) {
    if (!NONCE_PATTERN.test(headerNonce) || payload.nonce !== headerNonce) {
      return {
        ok: false,
        status: 400,
        code: "invalid_body",
        error: "x-tavelle-nonce header must match a valid signed body nonce.",
      };
    }
  }

  let matchedScope: {
    orgId: string;
    businessId: string;
    connectionId: string | null;
    envRow?: OcpEnvironmentRecord;
  } | null = null;

  // 4a. Per-environment `ocp_hs_*` handshake secret.
  if (bearerToken.startsWith("ocp_hs_")) {
    const candidateEnvs = await deps.storage.listActiveEnvironments();
    for (const candidate of candidateEnvs) {
      if (!candidate.handshakeSecretCiphertext) continue;
      let secret = "";
      try {
        secret = await deps.secrets.decrypt(candidate.handshakeSecretCiphertext);
      } catch {
        continue;
      }
      if (!constantTimeEqual(bearerToken, secret)) continue;
      const sigOk = await verifyOcpSignature(timestamp, rawBody, signature, secret, {
        maxAgeMs: HANDSHAKE_MAX_SKEW_MS,
        nowMs: now.getTime(),
      });
      if (!sigOk) {
        return {
          ok: false,
          status: 401,
          code: "handshake_signature_invalid",
          error: "Invalid handshake signature.",
        };
      }
      if (payload.appId !== candidate.appId || payload.environment !== candidate.environment) {
        return {
          ok: false,
          status: 403,
          code: "environment_scope_mismatch",
          error: "Handshake credential is scoped to a different app or environment.",
        };
      }
      matchedScope = {
        orgId: candidate.orgId,
        businessId: candidate.businessId,
        connectionId: candidate.connectionId ?? null,
        envRow: candidate,
      };
      break;
    }
  }

  // 4b. Legacy business-scoped connector credentials fallback.
  if (!matchedScope) {
    const activeConns = await deps.storage.listActiveConnectorCredentials();
    for (const conn of activeConns) {
      let secret = "";
      try {
        secret = await deps.secrets.decrypt(conn.credentialCiphertext);
      } catch {
        continue;
      }
      if (!constantTimeEqual(bearerToken, secret)) continue;
      const sigOk = await verifyOcpSignature(timestamp, rawBody, signature, secret, {
        maxAgeMs: HANDSHAKE_MAX_SKEW_MS,
        nowMs: now.getTime(),
      });
      if (!sigOk) {
        return {
          ok: false,
          status: 401,
          code: "handshake_signature_invalid",
          error: "Invalid handshake signature.",
        };
      }
      matchedScope = {
        orgId: conn.orgId,
        businessId: conn.businessId,
        connectionId: conn.id,
      };
      break;
    }
  }

  if (!matchedScope) {
    return {
      ok: false,
      status: 401,
      code: "handshake_auth_invalid",
      error: "Unrecognised or revoked connector credential.",
    };
  }

  // 5. Atomic replay reservation BEFORE mutating state.
  const credentialScope = matchedScope.envRow
    ? `env:${matchedScope.envRow.id}`
    : `conn:${matchedScope.connectionId ?? matchedScope.businessId}`;
  const expiresAt = new Date(now.getTime() + HANDSHAKE_REPLAY_TTL_MS);

  const sigReplayKey = `sig:${await sha256Hex(`${credentialScope}:${timestamp}:${signature}`)}`;
  const sigReserved = await deps.storage.reserveHandshakeReplay({
    replayKey: sigReplayKey,
    environmentId: matchedScope.envRow?.id ?? null,
    credentialScope,
    expiresAt,
    createdAt: now,
  });
  if (!sigReserved) {
    return {
      ok: false,
      status: 409,
      code: "handshake_replay_detected",
      error: "Signed handshake replay rejected.",
    };
  }

  if (payload.nonce) {
    const nonceReplayKey = `nonce:${await sha256Hex(`${credentialScope}:${payload.nonce}`)}`;
    const nonceReserved = await deps.storage.reserveHandshakeReplay({
      replayKey: nonceReplayKey,
      environmentId: matchedScope.envRow?.id ?? null,
      credentialScope,
      expiresAt,
      createdAt: now,
    });
    if (!nonceReserved) {
      return {
        ok: false,
        status: 409,
        code: "handshake_replay_detected",
        error: "Handshake nonce replay rejected.",
      };
    }
  }

  // 6. Register or update environment.
  const privacy = { ...DEFAULT_OCP_PRIVACY, ...(payload.privacy ?? payload.manifest?.privacy ?? {}) };
  const mergedManifest = payload.manifest
    ? {
        ...payload.manifest,
        ...(payload.intents && !payload.manifest.intents ? { intents: payload.intents } : {}),
      }
    : payload.intents
      ? { intents: payload.intents }
      : null;

  const existing =
    matchedScope.envRow ??
    (await deps.storage.getEnvironmentByAppEnv(
      { orgId: matchedScope.orgId, businessId: matchedScope.businessId },
      payload.appId,
      payload.environment,
    ));

  let envId: string;
  let siteKey: string;
  let ingestEnabled: boolean;

  if (existing) {
    envId = existing.id;
    siteKey = existing.siteKey;
    ingestEnabled = Boolean(existing.ingestKey);
    await deps.storage.updateEnvironment(existing.id, {
      name: payload.name,
      kind: payload.kind,
      platform: payload.platform,
      origin: payload.origin,
      connectionId: matchedScope.connectionId ?? existing.connectionId,
      appVersion: payload.appVersion,
      sdkVersion: payload.sdkVersion,
      protocolVersion: payload.protocolVersion,
      capabilitiesJson: JSON.stringify(payload.capabilities),
      privacyConfigJson: JSON.stringify(privacy),
      manifestJson: mergedManifest ? JSON.stringify(mergedManifest) : existing.manifestJson,
      retentionDays: privacy.retentionDays,
      healthStatus: "healthy",
      lastHandshakeAt: now,
      lastError: null,
      updatedAt: now,
    });
  } else {
    envId = ids.newId();
    siteKey = `ocp_site_${ids.newToken(12)}`;
    const ingestKey = `ocp_pub_${ids.newToken(20)}`;
    ingestEnabled = true;
    await deps.storage.insertEnvironment({
      id: envId,
      orgId: matchedScope.orgId,
      businessId: matchedScope.businessId,
      appId: payload.appId,
      name: payload.name,
      kind: payload.kind,
      platform: payload.platform,
      environment: payload.environment,
      origin: payload.origin,
      siteKey,
      ingestKey,
      handshakeSecretCiphertext: null,
      handshakeSecretPrefix: null,
      strictOrigin: payload.environment === "production",
      connectionId: matchedScope.connectionId,
      appVersion: payload.appVersion,
      sdkVersion: payload.sdkVersion,
      protocolVersion: payload.protocolVersion,
      capabilitiesJson: JSON.stringify(payload.capabilities),
      privacyConfigJson: JSON.stringify(privacy),
      manifestJson: mergedManifest ? JSON.stringify(mergedManifest) : null,
      retentionDays: privacy.retentionDays,
      status: "active",
      healthStatus: "healthy",
      lastHandshakeAt: now,
      lastEventAt: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  // 7. Hash-first Blueprint negotiation (optional).
  const gitSha = payload.gitSha?.trim() || null;
  let blueprintStatus: OcpBlueprintStatus = "not_provided";
  let blueprintId: string | null = null;
  let blueprintHash: string | null = null;

  if (payload.blueprint) {
    const bpRes = await verifyAndStoreBlueprint(
      deps,
      {
        id: envId,
        orgId: matchedScope.orgId,
        businessId: matchedScope.businessId,
      },
      payload.blueprint,
      { appVersion: payload.appVersion, gitSha },
    );
    if (!bpRes.ok) {
      return {
        ok: false,
        status: 400,
        code: "invalid_body",
        error: bpRes.message,
      };
    }
    blueprintStatus = bpRes.status;
    blueprintId = bpRes.record.id;
    blueprintHash = bpRes.record.contentHash;
  } else if (payload.blueprintHash) {
    const normalizedHash = payload.blueprintHash.toLowerCase();
    const existingBp = await deps.storage.getBlueprintByHash(envId, normalizedHash);
    if (existingBp) {
      blueprintStatus = "unchanged";
      blueprintId = existingBp.id;
      blueprintHash = existingBp.contentHash;
    } else {
      blueprintStatus = "needed";
      blueprintId = null;
      blueprintHash = normalizedHash;
    }
  }

  // 7b. Auto-resolve stale instrumentation signals once capabilities/Blueprint are verified.
  const declaredCaps = new Set<string>(payload.capabilities);
  const hasCoreObservabilityCapabilities = CORE_OBSERVABILITY_CAPABILITIES.every((cap) =>
    declaredCaps.has(cap),
  );
  const blueprintStored =
    Boolean(payload.blueprint) &&
    (blueprintStatus === "stored" || blueprintStatus === "unchanged");
  await autoResolveStaleInstrumentationSignals(deps, {
    orgId: matchedScope.orgId,
    businessId: matchedScope.businessId,
    environmentId: envId,
    resolveMissingCapabilities: hasCoreObservabilityCapabilities,
    resolveBlueprintGap: blueprintStored,
    now,
  });

  // 8. Deployment idempotency (volatile nonce & full blueprint excluded from manifestHash).
  const { nonce: _volatileNonce, blueprint: _fullBlueprint, ...stablePayload } = payload;
  const manifestHash = await sha256Hex(JSON.stringify(payload.manifest ?? stablePayload));
  const latestDeploy = await deps.storage.getLatestDeployment(envId);
  const deploymentRecorded =
    !latestDeploy ||
    latestDeploy.appVersion !== payload.appVersion ||
    (latestDeploy.gitSha ?? null) !== gitSha ||
    (latestDeploy.manifestHash ?? null) !== manifestHash;
  let deploymentId: string | null = latestDeploy?.id ?? null;
  if (deploymentRecorded) {
    deploymentId = payload.deploymentId?.trim() || ids.newId();
    await deps.storage.insertDeployment({
      id: deploymentId,
      orgId: matchedScope.orgId,
      businessId: matchedScope.businessId,
      environmentId: envId,
      appVersion: payload.appVersion,
      sdkVersion: payload.sdkVersion,
      gitSha,
      manifestHash,
      blueprintId,
      blueprintHash,
      source: "handshake",
      deployedAt: now,
    });
  } else if (
    latestDeploy &&
    blueprintId &&
    (!latestDeploy.blueprintId || latestDeploy.blueprintHash !== blueprintHash) &&
    latestDeploy.appVersion === payload.appVersion &&
    (latestDeploy.gitSha ?? null) === gitSha
  ) {
    await deps.storage.updateDeployment?.(latestDeploy.id, {
      blueprintId,
      blueprintHash,
    });
  }

  const negotiated = negotiateCapabilities(payload.capabilities, SUPPORTED_CAPABILITY_KEYS);

  return {
    ok: true,
    response: {
      ok: true,
      environmentId: envId,
      siteKey,
      protocolVersion: OCP_PROTOCOL_VERSION,
      supportedProtocolVersions: [...OCP_SUPPORTED_PROTOCOL_VERSIONS],
      acknowledgedCapabilities: negotiated.acknowledged,
      ...(negotiated.unsupported.length > 0
        ? { unsupportedCapabilities: negotiated.unsupported }
        : {}),
      ingestEnabled,
      deploymentId,
      deploymentRecorded,
      blueprintStatus,
      blueprintId,
      blueprintHash,
      serverTime: now.toISOString(),
    },
  };
}

export async function buildRegistrySnapshot(
  deps: OcpHostDeps,
  opts: { scope: "platform" | "org"; orgId?: string } & Pick<OcpAuthPolicy, "allowedBusinessIds">,
): Promise<OcpRegistrySnapshot> {
  await ensureBuiltinOcpPackages(deps);
  const [packages, envRows] = await Promise.all([
    deps.storage.listPackages(),
    deps.storage.listEnvironments({ scope: opts.scope, orgId: opts.orgId }),
  ]);

  const allowedSet =
    opts.allowedBusinessIds && opts.allowedBusinessIds.length > 0
      ? new Set(opts.allowedBusinessIds)
      : opts.allowedBusinessIds && opts.allowedBusinessIds.length === 0
        ? new Set<string>()
        : null;

  const filteredEnvs = allowedSet ? envRows.filter((e) => allowedSet.has(e.businessId)) : envRows;

  return {
    protocolVersion: OCP_PROTOCOL_VERSION,
    generatedAt: (deps.clock ?? defaultOcpClock).now().toISOString(),
    scope: opts.scope,
    packages,
    capabilities: [...HYPERLYNX_CAPABILITIES],
    environments: filteredEnvs.map(serializeEnvironment),
    architecturalRules: [...(deps.architecturalRules ?? DEFAULT_OCP_ARCHITECTURAL_RULES)],
  };
}

export async function buildArchitectureGraph(
  deps: OcpHostDeps,
  opts: {
    scope: "platform" | "org";
    orgId?: string;
    hostLabel?: string;
  } & Pick<OcpAuthPolicy, "allowedBusinessIds">,
): Promise<OcpArchitectureGraph> {
  const snapshot = await buildRegistrySnapshot(deps, opts);
  const bizRows = await deps.storage.listBusinessLabels({ scope: opts.scope, orgId: opts.orgId });
  const bizMap = new Map(bizRows.map((b) => [b.id, b.name]));
  const hostLabel = opts.hostLabel ?? "OCP Host";

  const nodes: OcpArchitectureGraph["nodes"] = [
    { id: "platform:ocp", kind: "platform", label: "HyperLynx OCP", meta: { protocol: OCP_PROTOCOL_VERSION } },
    { id: "platform:host", kind: "platform", label: hostLabel, meta: { role: "consumer" } },
  ];
  const edges: OcpArchitectureGraph["edges"] = [
    { from: "platform:host", to: "platform:ocp", relation: "consumes" },
  ];

  const mermaidLines = [
    "flowchart LR",
    '  OCP["HyperLynx OCP"]',
    `  HOST["${hostLabel}"]`,
    "  HOST -->|consumes| OCP",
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
      edges.push({ from: "platform:host", to: bizNodeId, relation: "operates" });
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
