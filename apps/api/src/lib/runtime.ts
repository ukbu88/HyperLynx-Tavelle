/**
 * Which environment this Worker is running in.
 *
 * Fail closed: only the exact strings "development" and "staging" unlock
 * anything. A missing, misspelt or unexpected value is treated as production,
 * the most restrictive setting.
 */
export type Runtime = "development" | "staging" | "production";

export function runtimeOf(env: { ENVIRONMENT?: string }): Runtime {
  if (env.ENVIRONMENT === "development") return "development";
  if (env.ENVIRONMENT === "staging") return "staging";
  return "production";
}

/** Seed and demo-data tools exist for local and staging work only. */
export function allowsSeedTools(env: { ENVIRONMENT?: string }): boolean {
  return runtimeOf(env) !== "production";
}

/**
 * Sign-in and invite links may be written to logs only where email is
 * knowingly stubbed. In production a link in the logs is a credential leak.
 */
export function allowsLoggedLinks(env: { ENVIRONMENT?: string }): boolean {
  return runtimeOf(env) !== "production";
}
