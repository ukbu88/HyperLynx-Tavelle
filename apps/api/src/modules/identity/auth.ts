import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { magicLink } from "better-auth/plugins";
import { createDb } from "@tavelle/db";
import * as schema from "@tavelle/db/schema";
import type { Env } from "../../env.js";
import { resolveTrustedOrigins } from "../../lib/origin.js";
import { runtimeOf } from "../../lib/runtime.js";
import { sendTransactionalEmail } from "./email.js";

export { resolveTrustedOrigins };
export type AuthInstance = ReturnType<typeof createAuth>;

function resolveBaseURL(env: Env): string {
  if (env.BETTER_AUTH_URL) return env.BETTER_AUTH_URL.replace(/\/$/, "");
  if (runtimeOf(env) === "staging") {
    return "https://tavelle-api-staging.ukbu88.workers.dev";
  }
  if (runtimeOf(env) === "production") {
    return "https://tavelle.ukbu88.workers.dev";
  }
  // Local Vite proxy origin (cookies + magic links).
  return "http://127.0.0.1:5173";
}

export function resolveSecret(env: Env): string {
  const secret = env.BETTER_AUTH_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (runtimeOf(env) === "development") {
    // Local-only fallback so `wrangler dev` works before secrets are set.
    // Never reached when ENVIRONMENT is missing: that counts as production.
    return "dev-only-tavelle-better-auth-secret-change-me";
  }
  throw new Error("BETTER_AUTH_SECRET is required (min 32 chars)");
}

export function createAuth(env: Env) {
  const db = createDb(env.DB);
  const baseURL = resolveBaseURL(env);

  return betterAuth({
    appName: "Tavelle",
    baseURL,
    secret: resolveSecret(env),
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      autoSignIn: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24,
    },
    trustedOrigins: resolveTrustedOrigins(env),
    advanced: {
      useSecureCookies: runtimeOf(env) !== "development",
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
      },
    },
    plugins: [
      magicLink({
        expiresIn: 60 * 30,
        storeToken: "hashed",
        sendMagicLink: async ({ email, url }) => {
          await sendTransactionalEmail(env, {
            to: email,
            fromName: "Tavelle",
            subject: "Sign in to Tavelle",
            text: `Use this magic link to sign in (expires in 30 minutes):\n\n${url}\n`,
          });
        },
      }),
    ],
  });
}
