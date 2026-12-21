import { runtimeOf } from "./runtime.js";

const STAGING_ORIGIN = "https://tavelle-api-staging.ukbu88.workers.dev";
const DEV_ORIGINS = [
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  "http://127.0.0.1:8787",
  "http://localhost:8787",
] as const;

/**
 * Resolve the canonical public origin for outbound links (invites, alerts, magic links).
 * Prefers BETTER_AUTH_URL and falls back to the request URL's own origin — never trusts
 * a caller-supplied Origin header.
 */
export function resolvePublicOrigin(
  env: { BETTER_AUTH_URL?: string; ENVIRONMENT?: string },
  requestUrl: string,
): string {
  const configured = env.BETTER_AUTH_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  return new URL(requestUrl).origin;
}

/**
 * Resolve Better Auth's trustedOrigins strictly by runtime environment.
 * Production never includes localhost or staging origins.
 */
export function resolveTrustedOrigins(env: {
  BETTER_AUTH_URL?: string;
  ENVIRONMENT?: string;
  TRUSTED_ORIGINS?: string;
}): string[] {
  const runtime = runtimeOf(env);
  const origins = new Set<string>();

  const configured = env.BETTER_AUTH_URL?.trim().replace(/\/+$/, "");
  if (configured) {
    origins.add(configured);
  } else if (runtime === "staging") {
    origins.add(STAGING_ORIGIN);
  } else if (runtime === "development") {
    origins.add("http://127.0.0.1:5173");
  }

  if (env.TRUSTED_ORIGINS) {
    for (const entry of env.TRUSTED_ORIGINS.split(",")) {
      const cleaned = entry.trim().replace(/\/+$/, "");
      if (cleaned) origins.add(cleaned);
    }
  }

  if (runtime === "development") {
    for (const o of DEV_ORIGINS) origins.add(o);
  } else if (runtime === "staging") {
    origins.add(STAGING_ORIGIN);
  }

  return [...origins];
}
