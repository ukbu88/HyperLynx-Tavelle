import type { TavelleDb, ocpEnvironments } from "@tavelle/db";
import type {
  OcpEnvironmentCreateInput,
  OcpEnvironmentUpdateInput,
  OcpHandshakeInput,
} from "@hyperlynx/ocp-contracts";
import {
  DEFAULT_OCP_ARCHITECTURAL_RULES,
  serializeEnvironment as hostSerializeEnvironment,
  type OcpEnvironmentRecord,
  type OcpTenantScope,
} from "@hyperlynx/ocp-host";
import type { Env } from "../../env.js";
import { createTavelleOcpHost } from "../adapter/d1-storage.js";

export const OCP_ARCHITECTURAL_RULES = DEFAULT_OCP_ARCHITECTURAL_RULES;

export function serializeEnvironment(row: typeof ocpEnvironments.$inferSelect | OcpEnvironmentRecord) {
  return hostSerializeEnvironment(row as OcpEnvironmentRecord);
}

export async function ensureBuiltinOcpPackages(db: TavelleDb) {
  const host = createTavelleOcpHost(db);
  return host.registry.snapshot({ scope: "platform" });
}

export async function listBusinessEnvironments(db: TavelleDb, scope: OcpTenantScope) {
  return createTavelleOcpHost(db).environments.list(scope);
}

export async function createEnvironment(
  db: TavelleDb,
  scope: OcpTenantScope,
  input: OcpEnvironmentCreateInput,
) {
  return createTavelleOcpHost(db).environments.create(scope, input);
}

export async function rotateEnvironmentIngestKey(
  db: TavelleDb,
  scope: OcpTenantScope,
  envId: string,
) {
  return createTavelleOcpHost(db).environments.rotateIngestKey(scope, envId);
}

export async function disableEnvironmentIngestKey(
  db: TavelleDb,
  scope: OcpTenantScope,
  envId: string,
) {
  return createTavelleOcpHost(db).environments.disableIngestKey(scope, envId);
}

export async function rotateEnvironmentHandshakeSecret(
  env: Env,
  db: TavelleDb,
  scope: OcpTenantScope,
  envId: string,
) {
  return createTavelleOcpHost(db, env).environments.rotateHandshakeSecret(scope, envId);
}

export async function disableEnvironmentHandshakeSecret(
  db: TavelleDb,
  scope: OcpTenantScope,
  envId: string,
) {
  return createTavelleOcpHost(db).environments.disableHandshakeSecret(scope, envId);
}

export async function updateEnvironmentSettings(
  db: TavelleDb,
  scope: OcpTenantScope,
  envId: string,
  patch: OcpEnvironmentUpdateInput,
) {
  return createTavelleOcpHost(db).environments.update(scope, envId, patch);
}

export async function purgeEnvironmentData(
  db: TavelleDb,
  scope: OcpTenantScope,
  envId: string,
  opts: { scope: "all" | "raw" },
) {
  return createTavelleOcpHost(db).environments.purgeData(scope, envId, opts);
}

export async function pruneExpiredHandshakeReplays(db: TavelleDb, now?: Date) {
  return createTavelleOcpHost(db).maintenance.pruneExpiredHandshakeReplays(now);
}

export async function processOcpHandshake(
  env: Env,
  db: TavelleDb,
  headers: Headers,
  rawBody: string,
  payload: OcpHandshakeInput,
) {
  return createTavelleOcpHost(db, env).handshake(headers, rawBody, payload);
}

export async function buildRegistrySnapshot(
  db: TavelleDb,
  opts: { scope: "platform" | "org"; orgId?: string; allowedBusinessIds?: readonly string[] | null },
) {
  return createTavelleOcpHost(db).registry.snapshot(opts);
}

export async function buildArchitectureGraph(
  db: TavelleDb,
  opts: { scope: "platform" | "org"; orgId?: string; allowedBusinessIds?: readonly string[] | null },
) {
  return createTavelleOcpHost(db).registry.graph({ ...opts, hostLabel: "Tavelle" });
}
