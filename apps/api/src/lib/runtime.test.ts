import { describe, expect, it } from "vitest";
import type { Env } from "../env.js";
import { isDevAuthBypass } from "../middleware/dev-auth.js";
import { resolveSecret } from "../modules/identity/auth.js";
import { allowsLoggedLinks, allowsSeedTools, runtimeOf } from "./runtime.js";

const NOT_RECOGNISED = [undefined, "", "production", "prod", "Development", " development", "DEV", "staging ", "test"];

function env(overrides: Partial<Env>): Env {
  return { DB: {} as D1Database, FILES: {} as R2Bucket, ...overrides };
}

describe("runtimeOf", () => {
  it("recognises only the exact strings development and staging", () => {
    expect(runtimeOf({ ENVIRONMENT: "development" })).toBe("development");
    expect(runtimeOf({ ENVIRONMENT: "staging" })).toBe("staging");
  });

  it("treats missing, misspelt or unexpected values as production", () => {
    for (const ENVIRONMENT of NOT_RECOGNISED) {
      expect(runtimeOf({ ENVIRONMENT })).toBe("production");
    }
  });
});

describe("fail-closed switches", () => {
  it("never bypasses auth, seeds data or logs links without a recognised environment", () => {
    for (const ENVIRONMENT of NOT_RECOGNISED) {
      const e = env({ ENVIRONMENT, DEV_AUTH_BYPASS: "1" });
      expect(isDevAuthBypass(e, "http://127.0.0.1:5173/api/me")).toBe(false);
      expect(allowsSeedTools(e)).toBe(false);
      expect(allowsLoggedLinks(e)).toBe(false);
    }
  });

  it("refuses to start auth without a real secret unless explicitly in development", () => {
    for (const ENVIRONMENT of [...NOT_RECOGNISED, "staging"]) {
      expect(() => resolveSecret(env({ ENVIRONMENT }))).toThrow(/BETTER_AUTH_SECRET/);
      expect(() => resolveSecret(env({ ENVIRONMENT, BETTER_AUTH_SECRET: "too-short" }))).toThrow();
    }
    expect(resolveSecret(env({ ENVIRONMENT: "development" }))).toMatch(/^dev-only/);
    const real = "x".repeat(40);
    expect(resolveSecret(env({ ENVIRONMENT: "production", BETTER_AUTH_SECRET: real }))).toBe(real);
  });

  it("keeps staging conveniences that staging depends on", () => {
    const staging = env({ ENVIRONMENT: "staging", DEV_AUTH_BYPASS: "1" });
    expect(allowsSeedTools(staging)).toBe(true);
    expect(allowsLoggedLinks(staging)).toBe(true);
    // ...but never the auth bypass.
    expect(isDevAuthBypass(staging, "http://127.0.0.1:5173/api/me")).toBe(false);
  });
});
