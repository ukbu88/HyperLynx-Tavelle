import { createMiddleware } from "hono/factory";
import type { AppVariables, Env } from "../env.js";
import { runtimeOf } from "../lib/runtime.js";

function applyDefaults(
  headers: Headers,
  opts: { isApi: boolean; isDev: boolean },
) {
  if (!headers.has("x-content-type-options")) {
    headers.set("x-content-type-options", "nosniff");
  }
  if (!headers.has("referrer-policy")) {
    headers.set("referrer-policy", "strict-origin-when-cross-origin");
  }
  if (!headers.has("permissions-policy")) {
    headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  }
  if (!headers.has("x-frame-options")) {
    headers.set("x-frame-options", "DENY");
  }
  if (!opts.isDev && !headers.has("strict-transport-security")) {
    headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  }
  if (opts.isApi && !headers.has("cache-control")) {
    headers.set("cache-control", "no-store");
  }
}

/**
 * Sets baseline HTTP security headers without overriding stricter route-specific
 * headers (e.g. PREVIEW_CSP / SAMEORIGIN on file previews or SSE cache headers).
 */
export const securityHeadersMiddleware = createMiddleware<{
  Bindings: Env;
  Variables: AppVariables;
}>(async (c, next) => {
  await next();
  if (!c.res) return;

  const opts = {
    isApi: c.req.path.startsWith("/api/"),
    isDev: runtimeOf(c.env) === "development",
  };

  try {
    applyDefaults(c.res.headers, opts);
  } catch {
    // Some Worker/ASSETS/auth responses carry immutable Headers; clone to apply defaults.
    const headers = new Headers(c.res.headers);
    applyDefaults(headers, opts);
    c.res = new Response(c.res.body, {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
  }
});
