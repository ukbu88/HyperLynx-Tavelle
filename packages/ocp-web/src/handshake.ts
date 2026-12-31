import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export interface OcpHandshakeOptions {
  /** Full control-plane handshake URL, e.g. https://tavelle.example.com/api/ocp/v1/handshake */
  handshakeUrl: string;
  /** Private server-to-server handshake or connector secret (never expose to browsers). */
  connectorSecret: string;
  protocolVersion?: string;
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
    capabilities: string[];
    privacy?: Record<string, unknown>;
    manifest?: Record<string, unknown>;
  };
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Server-side OCP control-plane handshake using HMAC-SHA256 signing.
 * Fails gracefully without crashing the host website.
 */
export async function sendOcpHandshake(opts: OcpHandshakeOptions): Promise<
  | {
      ok: true;
      environmentId: string;
      siteKey: string;
      ingestEnabled: boolean;
      deploymentRecorded?: boolean;
    }
  | { ok: false; error: string }
> {
  if (!opts.handshakeUrl?.trim() || !opts.connectorSecret?.trim()) {
    return { ok: false, error: "Handshake URL or connector secret is not configured." };
  }
  const protocolVersion = opts.protocolVersion ?? "2026-03";
  const timestamp = new Date().toISOString();
  const body = JSON.stringify({
    protocolVersion,
    ...opts.payload,
    sdkVersion: opts.payload.sdkVersion ?? "0.2.0",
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
      },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 5000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      environmentId?: string;
      siteKey?: string;
      ingestEnabled?: boolean;
      deploymentRecorded?: boolean;
      error?: string;
      message?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.environmentId || !data.siteKey) {
      return { ok: false, error: data?.message || data?.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      environmentId: data.environmentId,
      siteKey: data.siteKey,
      ingestEnabled: Boolean(data.ingestEnabled),
      deploymentRecorded: data.deploymentRecorded,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface SendManifestHandshakeOptions {
  /** Path to hyperlynx.manifest.json (defaults to `./hyperlynx.manifest.json`). */
  manifestPath?: string;
  handshakeUrl: string;
  connectorSecret: string;
  environment?: "development" | "staging" | "production";
  origin?: string;
  gitSha?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Reads `hyperlynx.manifest.json`, validates required fields, and sends an
 * authenticated HMAC-SHA256 handshake to Tavelle.
 */
export async function sendOcpHandshakeFromManifest(opts: SendManifestHandshakeOptions) {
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
  const sdkVersion = typeof sdk?.version === "string" ? sdk.version : "0.2.0";
  const capabilities = Array.isArray(manifest.capabilities)
    ? manifest.capabilities.filter((c): c is string => typeof c === "string")
    : [];
  const origin = opts.origin?.trim() || "https://www.hyperlynx.au";
  const environment = opts.environment ?? "production";

  return sendOcpHandshake({
    handshakeUrl: opts.handshakeUrl,
    connectorSecret: opts.connectorSecret,
    protocolVersion:
      typeof manifest.protocolVersion === "string" ? manifest.protocolVersion : "2026-03",
    payload: {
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
      ...(manifest.privacy && typeof manifest.privacy === "object"
        ? { privacy: manifest.privacy as Record<string, unknown> }
        : {}),
      manifest,
    },
    fetchImpl: opts.fetchImpl,
    timeoutMs: opts.timeoutMs,
  });
}
