import { eq } from "drizzle-orm";
import { createDb, user as userTable } from "@tavelle/db";
import type { AppSessionUser, Env } from "../env.js";
import { newId } from "../lib/ids.js";
import { runtimeOf } from "../lib/runtime.js";
import { parsePlatformAdminEmails } from "../modules/orgs/platform.js";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const FALLBACK_DEV_EMAIL = "dev@tavelle.test";

/**
 * Local-only auth bypass for UI work. All three must hold:
 *   1. ENVIRONMENT is exactly "development"
 *   2. DEV_AUTH_BYPASS is exactly "1" (lives in gitignored .dev.vars, never in wrangler.toml)
 *   3. the request arrived on a loopback host
 * Staging and production can never satisfy (1), and a deployed Worker never satisfies (3).
 * A missing or misspelt ENVIRONMENT counts as production (see lib/runtime.ts).
 */
export function isDevAuthBypass(env: Env, requestUrl: string): boolean {
  if (runtimeOf(env) !== "development") return false;
  if (env.DEV_AUTH_BYPASS !== "1") return false;
  try {
    return LOCAL_HOSTS.has(new URL(requestUrl).hostname);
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
