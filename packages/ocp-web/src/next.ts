import { reportAiAgentHit } from "./agents.js";
import type { OcpDeploymentEnv } from "./types.js";

/** Structural subset of Next.js 16 NextRequest/NextFetchEvent (zero runtime dependency). */
export interface OcpNextRequestLike {
  method: string;
  headers: Headers;
  nextUrl: { pathname: string };
}

export interface OcpNextFetchEventLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface CreateOcpNextProxyOptions {
  /** Override OCP ingest URL (defaults to `process.env.NEXT_PUBLIC_OCP_INGEST_URL`). */
  endpoint?: string;
  /** Override site key (defaults to `process.env.NEXT_PUBLIC_OCP_SITE_KEY`). */
  siteKey?: string;
  /** Application version sent with AI agent hits. */
  siteVersion?: string;
  /** Deployment environment override (defaults from VERCEL_ENV / NODE_ENV). */
  environment?: OcpDeploymentEnv;
}

function readEnv(key: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[key]?.trim() || undefined;
}

function inferEnvironment(): OcpDeploymentEnv {
  const vercelEnv = readEnv("VERCEL_ENV");
  if (vercelEnv === "production") return "production";
  if (vercelEnv === "preview") return "staging";
  return readEnv("NODE_ENV") === "production" ? "production" : "development";
}

/**
 * Factory for a drop-in Next.js 16 `src/proxy.ts` AI-agent & crawler observer.
 * Runs non-blockingly via `event.waitUntil(...)` and fails silently if OCP is unreachable.
 */
export function createOcpNextProxy(opts: CreateOcpNextProxyOptions = {}) {
  return function ocpProxy(request: OcpNextRequestLike, event: OcpNextFetchEventLike): void {
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") return;
    const endpoint = opts.endpoint?.trim() || readEnv("NEXT_PUBLIC_OCP_INGEST_URL");
    if (!endpoint) return;
    const siteKey = opts.siteKey?.trim() || readEnv("NEXT_PUBLIC_OCP_SITE_KEY");
    const siteVersion =
      opts.siteVersion?.trim() || readEnv("VERCEL_GIT_COMMIT_SHA")?.slice(0, 7) || "0.6.0";
    const environment = opts.environment ?? inferEnvironment();

    event.waitUntil(
      reportAiAgentHit({
        endpoint,
        siteKey,
        siteVersion,
        environment,
        path: request.nextUrl.pathname,
        method,
        headers: request.headers,
      }),
    );
  };
}
