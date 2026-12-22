import { eq } from "drizzle-orm";
import { createDb, user as userTable } from "@tavelle/db";
import type { AppSessionUser, Env } from "../env.js";
import { newId } from "../lib/ids.js";
import { runtimeOf } from "../lib/runtime.js";
import { parsePlatformAdminEmails } from "../modules/orgs/platform.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const FALLBACK_DEV_EMAIL = "dev@tavelle.test";

function isLocalDevHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(host)) return true;
  if (host.endsWith(".local") && host.length > 6 && !host.includes("..")) return true;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return false;
  const octets = ipv4.slice(1).map(Number);
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n > 255)) return false;
  const a = octets[0]!;
  const b = octets[1]!;

  // RFC1918 private LAN ranges: 10/8, 172.16/12, 192.168/16
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  // Tailscale CGNAT range: 100.64/10
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/**
 * Local-only auth bypass for UI work. All three must hold:
 *   1. ENVIRONMENT is exactly "development"
 *   2. DEV_AUTH_BYPASS is exactly "1" (lives in gitignored .dev.vars, never in wrangler.toml)
 *   3. the request arrived on a loopback, private LAN (RFC1918), Tailscale (100.64/10), or .local host
 * Staging and production can never satisfy (1), and a deployed Worker never satisfies (3).
 * A missing or misspelt ENVIRONMENT counts as production (see lib/runtime.ts).
 */
export function isDevAuthBypass(env: Env, requestUrl: string): boolean {
  if (runtimeOf(env) !== "development") return false;
  if (env.DEV_AUTH_BYPASS !== "1") return false;
  try {
    return isLocalDevHost(new URL(requestUrl).hostname);
  } catch {
    return false;
  }
}

/** DEV_AUTH_EMAIL, else the first platform admin (so seed/provision tools work), else a .test address. */
export function resolveDevEmail(env: Env): string {
  const explicit = env.DEV_AUTH_EMAIL?.trim().toLowerCase();
  if (explicit) return explicit;
  const [firstAdmin] = parsePlatformAdminEmails(env);
  return firstAdmin ?? FALLBACK_DEV_EMAIL;
}

/** Find or create the local dev user. Always reported as email-verified while bypassing. */
export async function resolveDevUser(env: Env): Promise<AppSessionUser> {
  const email = resolveDevEmail(env);
  const db = createDb(env.DB);
  const existing = await db
    .select()
    .from(userTable)
    .where(eq(userTable.email, email))
    .get();
  if (existing) {
    return {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      emailVerified: true,
    };
  }
  const id = newId();
  const name = "Dev User";
  await db.insert(userTable).values({ id, name, email, emailVerified: true });
  return { id, email, name, emailVerified: true };
}

/** Shape the SPA's Better Auth client expects from GET /api/auth/get-session. */
export function devSessionPayload(user: AppSessionUser) {
  const now = new Date();
  const expires = new Date(now.getTime() + 1000 * 60 * 60 * 24);
  return {
    session: {
      id: "dev-auth-bypass",
      userId: user.id,
      token: "dev-auth-bypass",
      expiresAt: expires.toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      ipAddress: null,
      userAgent: null,
    },
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerified,
      image: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    },
  };
}
