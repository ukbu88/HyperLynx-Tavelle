import { runtimeOf } from "./runtime.js";

/** Standard HttpOnly cookie options for active-org / active-business scoping. */
export function tenantCookieOpts(env: { ENVIRONMENT?: string }) {
  return {
    httpOnly: true,
    sameSite: "Lax" as const,
    path: "/",
    secure: runtimeOf(env) !== "development",
    maxAge: 60 * 60 * 24 * 30,
  };
}
