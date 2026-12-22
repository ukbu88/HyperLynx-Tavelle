import { createHmac } from "node:crypto";

export interface OcpHandshakeOptions {
  /** Full control-plane handshake URL, e.g. https://tavelle.example.com/api/ocp/v1/handshake */
  handshakeUrl: string;
  /** Private server-to-server connector secret (never expose to browsers). */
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
    capabilities: string[];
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
  | { ok: true; environmentId: string; siteKey: string; ingestEnabled: boolean }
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
    sdkVersion: opts.payload.sdkVersion ?? "0.1.0",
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
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
