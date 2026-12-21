import { createMiddleware } from "hono/factory";
import type { AppVariables, Env } from "../env.js";

export type RateLimitOptions = {
  bucket: string;
  limit: number;
  windowSeconds: number;
  keyBy?: "ip" | "user";
  methods?: readonly string[];
};

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  remaining: number;
  retryAfterSeconds: number;
};

const UPSERT_RATE_LIMIT_SQL = `
INSERT INTO rate_limits (key, window_start, count, expires_at)
VALUES (?1, ?2, 1, ?3)
ON CONFLICT(key) DO UPDATE SET
  count = CASE WHEN rate_limits.window_start < ?2 THEN 1 ELSE rate_limits.count + 1 END,
  window_start = CASE WHEN rate_limits.window_start < ?2 THEN ?2 ELSE rate_limits.window_start END,
  expires_at = ?3
RETURNING count
`.trim();

/**
 * Atomically increment a fixed-window counter in D1 and report whether the request
 * is within `limit`.
 */
export async function checkRateLimit(
  d1: D1Database,
  params: { key: string; limit: number; windowMs: number; nowMs?: number },
): Promise<RateLimitResult> {
  const nowMs = params.nowMs ?? Date.now();
  const windowStart = Math.floor(nowMs / params.windowMs) * params.windowMs;
  const expiresAt = windowStart + params.windowMs;

  const row = await d1
    .prepare(UPSERT_RATE_LIMIT_SQL)
    .bind(params.key, windowStart, expiresAt)
    .first<{ count: number }>();

  const count = Number(row?.count ?? 1);
  const allowed = count <= params.limit;
  const remaining = Math.max(0, params.limit - count);
  const retryAfterSeconds = Math.max(1, Math.ceil((expiresAt - nowMs) / 1000));

  return { allowed, count, remaining, retryAfterSeconds };
}

function clientIpFrom(headers: { header: (name: string) => string | undefined }): string {
  return (
    headers.header("cf-connecting-ip")?.trim() ||
    headers.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/**
 * D1-backed fixed-window rate limiter middleware.
 * Fails open if D1 is unavailable or unmigrated so an infra hiccup never breaks requests.
 */
export function createRateLimiter(opts: RateLimitOptions) {
  const windowMs = opts.windowSeconds * 1000;
  const allowedMethods = opts.methods ? new Set(opts.methods.map((m) => m.toUpperCase())) : null;

  return createMiddleware<{ Bindings: Env; Variables: AppVariables }>(async (c, next) => {
    if (allowedMethods && !allowedMethods.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }

    const ip = clientIpFrom(c.req);
    const subject =
      opts.keyBy === "user" ? (c.get("sessionUser")?.id ?? ip) : ip;
    const key = `${opts.bucket}:${subject}`;

    try {
      const result = await checkRateLimit(c.env.DB, {
        key,
        limit: opts.limit,
        windowMs,
      });

      if (!result.allowed) {
        c.header("Retry-After", String(result.retryAfterSeconds));
        c.header("X-RateLimit-Limit", String(opts.limit));
        c.header("X-RateLimit-Remaining", "0");
        return c.json(
          {
            error: "rate_limited",
            message: "Too many requests. Please wait a moment and try again.",
          },
          429,
        );
      }

      await next();
      if (c.res) {
        try {
          c.res.headers.set("X-RateLimit-Limit", String(opts.limit));
          c.res.headers.set("X-RateLimit-Remaining", String(result.remaining));
        } catch {
          // Immutable response headers; ignore.
        }
      }
    } catch (err) {
      console.error("rate_limit_error", c.get("requestId"), opts.bucket, err);
      await next();
    }
  });
}
