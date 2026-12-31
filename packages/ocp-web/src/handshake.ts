import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export type OcpBlueprintStatus = "stored" | "unchanged" | "needed" | "not_provided";

export interface OcpHandshakeOptions {
  /** Full control-plane handshake URL, e.g. https://host.example.com/api/ocp/v1/handshake */
  handshakeUrl: string;
  /** Private server-to-server handshake or connector secret (never expose to browsers). */
  connectorSecret: string;
  protocolVersion?: string;
  /**
   * Optional nonce control. Defaults to generating a fresh cryptographic nonce per request
   * for replay protection; pass `false` only when testing legacy nonce-less handshakes.
   */
  nonce?: string | false;
  payload: {
    appId: string;
    name: string;
    kind?: "website" | "web_app" | "service" | "edge";
    platform?: "ocp" | "tap";
    environment: "development" | "staging" | "production";
    origin: string;
    appVersion: string;
    sdkVersion?: string;
    gitSha?: string;
    deploymentId?: string;
    capabilities: string[];
    intents?: Array<{ id: string; category: string; label?: string; description?: string }>;
    privacy?: Record<string, unknown>;
    manifest?: Record<string, unknown>;
    blueprint?: Record<string, unknown>;
    blueprintHash?: string;
  };
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type OcpHandshakeResult =
  | {
      ok: true;
      environmentId: string;
      siteKey: string;
      ingestEnabled: boolean;
      deploymentId?: string | null;
      deploymentRecorded?: boolean;
      blueprintStatus?: OcpBlueprintStatus;
      blueprintId?: string | null;
      blueprintHash?: string | null;
    }
  | { ok: false; error: string; code?: string; status?: number };

/**
 * Server-side OCP control-plane handshake using HMAC-SHA256 signing.
 * Fails gracefully without crashing the host website.
 */
export async function sendOcpHandshake(opts: OcpHandshakeOptions): Promise<OcpHandshakeResult> {
  if (!opts.handshakeUrl?.trim() || !opts.connectorSecret?.trim()) {
    return { ok: false, error: "Handshake URL or connector secret is not configured." };
  }
  const protocolVersion = opts.protocolVersion ?? "2026-03";
  const timestamp = new Date().toISOString();
  const nonce =
    opts.nonce === false
      ? undefined
      : typeof opts.nonce === "string" && opts.nonce.trim()
        ? opts.nonce.trim()
        : randomBytes(16).toString("hex");
  const body = JSON.stringify({
    protocolVersion,
    ...opts.payload,
    sdkVersion: opts.payload.sdkVersion ?? "0.5.0",
    ...(nonce ? { nonce } : {}),
  });
  const signature = `sha256=${createHmac("sha256", opts.connectorSecret)
    .update(`${timestamp}.${body}`)
    .digest("hex")}`;

  const fetchFn = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(opts.handshakeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${opts.connectorSecret}`,
        "x-tavelle-protocol-version": protocolVersion,
        "x-tavelle-timestamp": timestamp,
        "x-tavelle-signature": signature,
        ...(nonce ? { "x-tavelle-nonce": nonce } : {}),
      },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 5000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      environmentId?: string;
      siteKey?: string;
      ingestEnabled?: boolean;
      deploymentId?: string | null;
      deploymentRecorded?: boolean;
      blueprintStatus?: OcpBlueprintStatus;
      blueprintId?: string | null;
      blueprintHash?: string | null;
      error?: string;
      message?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.environmentId || !data.siteKey) {
      return {
        ok: false,
        error: data?.message || data?.error || `HTTP ${res.status}`,
        code: data?.error,
        status: res.status,
      };
    }
    return {
      ok: true,
      environmentId: data.environmentId,
      siteKey: data.siteKey,
      ingestEnabled: Boolean(data.ingestEnabled),
      deploymentId: data.deploymentId,
      deploymentRecorded: data.deploymentRecorded,
      ...(data.blueprintStatus !== undefined ? { blueprintStatus: data.blueprintStatus } : {}),
      ...(data.blueprintId !== undefined ? { blueprintId: data.blueprintId } : {}),
      ...(data.blueprintHash !== undefined ? { blueprintHash: data.blueprintHash } : {}),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface SendManifestHandshakeOptions {
  /** Path to hyperlynx.manifest.json (defaults to `./hyperlynx.manifest.json`). */
  manifestPath?: string;
  /** Optional path to generated `.ocp/blueprint.json` (auto-checked relative to manifest dir if omitted). */
  blueprintPath?: string;
  handshakeUrl: string;
  connectorSecret: string;
  environment?: "development" | "staging" | "production";
  origin?: string;
  gitSha?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type SendManifestHandshakeResult = OcpHandshakeResult & {
  blueprintUploadAttempted?: boolean;
};

async function tryReadBlueprint(
  manifestFullPath: string,
  explicitBlueprintPath?: string,
): Promise<{ blueprint: Record<string, unknown>; contentHash: string } | null> {
  const candidate = explicitBlueprintPath
    ? resolve(explicitBlueprintPath)
    : resolve(dirname(manifestFullPath), ".ocp/blueprint.json");
  try {
    const raw = await readFile(candidate, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const contentHash =
      typeof record.contentHash === "string" ? record.contentHash.trim() : "";
    if (!SHA256_HEX_RE.test(contentHash)) return null;
    return { blueprint: record, contentHash: contentHash.toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * Reads `hyperlynx.manifest.json`, validates required fields, and sends an
 * authenticated HMAC-SHA256 handshake to Tavelle.
 *
 * If a valid generated Blueprint file is found (at `opts.blueprintPath` or
 * `<manifestDir>/.ocp/blueprint.json`), performs a hash-first handshake:
 * 1. Sends `blueprintHash` only (no full Blueprint payload).
 * 2. If the host responds `ok: true` with `blueprintStatus === "needed"`,
 *    sends a freshly signed second handshake (new nonce + timestamp) with
 *    both `blueprintHash` and full `blueprint`.
 */
export async function sendOcpHandshakeFromManifest(
  opts: SendManifestHandshakeOptions,
): Promise<SendManifestHandshakeResult> {
  const fullPath = resolve(opts.manifestPath ?? "hyperlynx.manifest.json");
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(await readFile(fullPath, "utf8")) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false as const,
      error: `Failed to read manifest at ${fullPath}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const appId = typeof manifest.appId === "string" ? manifest.appId.trim() : "";
  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  const appVersion = typeof manifest.appVersion === "string" ? manifest.appVersion.trim() : "0.1.0";
  if (!appId || !name) {
    return { ok: false as const, error: "Manifest is missing required appId or name." };
  }
  const sdk =
    manifest.sdk && typeof manifest.sdk === "object"
      ? (manifest.sdk as Record<string, unknown>)
      : null;
  const sdkVersion = typeof sdk?.version === "string" ? sdk.version : "0.5.0";
  const capabilities = Array.isArray(manifest.capabilities)
    ? manifest.capabilities.filter((c): c is string => typeof c === "string")
    : [];
  const intents = Array.isArray(manifest.intents)
    ? (manifest.intents as Array<{ id: string; category: string; label?: string; description?: string }>)
    : undefined;
  const manifestOrigin = typeof manifest.origin === "string" ? manifest.origin.trim() : "";
  const origin = opts.origin?.trim() || manifestOrigin;
  if (!origin) {
    return {
      ok: false as const,
      error: "Manifest handshake requires an explicit origin option or manifest.origin field.",
    };
  }
  const environment = opts.environment ?? "production";
  const protocolVersion =
    typeof manifest.protocolVersion === "string" ? manifest.protocolVersion : "2026-03";
  const basePayload: OcpHandshakeOptions["payload"] = {
    appId,
    name,
    kind: (manifest.kind as "website" | "web_app" | "service" | "edge") ?? "website",
    platform: (manifest.platform as "ocp" | "tap") ?? "ocp",
    environment,
    origin,
    appVersion,
    sdkVersion,
    ...(opts.gitSha ? { gitSha: opts.gitSha } : {}),
    capabilities,
    ...(intents ? { intents } : {}),
    ...(manifest.privacy && typeof manifest.privacy === "object"
      ? { privacy: manifest.privacy as Record<string, unknown> }
      : {}),
    manifest,
  };

  const loadedBlueprint = await tryReadBlueprint(fullPath, opts.blueprintPath);
  if (!loadedBlueprint) {
    return sendOcpHandshake({
      handshakeUrl: opts.handshakeUrl,
      connectorSecret: opts.connectorSecret,
      protocolVersion,
      payload: basePayload,
      fetchImpl: opts.fetchImpl,
      timeoutMs: opts.timeoutMs,
    });
  }

  // Step 1: hash-only signed handshake
  const initialResult = await sendOcpHandshake({
    handshakeUrl: opts.handshakeUrl,
    connectorSecret: opts.connectorSecret,
    protocolVersion,
    payload: {
      ...basePayload,
      blueprintHash: loadedBlueprint.contentHash,
    },
    fetchImpl: opts.fetchImpl,
    timeoutMs: opts.timeoutMs,
  });

  if (initialResult.ok && initialResult.blueprintStatus === "needed") {
    // Step 2: freshly signed second handshake (new nonce + timestamp) with full blueprint
    const uploadResult = await sendOcpHandshake({
      handshakeUrl: opts.handshakeUrl,
      connectorSecret: opts.connectorSecret,
      protocolVersion,
      payload: {
        ...basePayload,
        blueprintHash: loadedBlueprint.contentHash,
        blueprint: loadedBlueprint.blueprint,
      },
      fetchImpl: opts.fetchImpl,
      timeoutMs: opts.timeoutMs,
    });
    return { ...uploadResult, blueprintUploadAttempted: true };
  }

  return { ...initialResult, blueprintUploadAttempted: false };
}
