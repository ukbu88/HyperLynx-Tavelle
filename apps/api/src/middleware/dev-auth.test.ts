import { describe, expect, it } from "vitest";
import type { Env } from "../env.js";
import { isDevAuthBypass, resolveDevEmail } from "./dev-auth.js";

function env(overrides: Partial<Env>): Env {
  return {
    DB: {} as D1Database,
    FILES: {} as R2Bucket,
    ...overrides,
  };
}

const LOCAL = "http://127.0.0.1:5173/api/me";
const ON = { ENVIRONMENT: "development", DEV_AUTH_BYPASS: "1" };

describe("isDevAuthBypass", () => {
  it("is on for development + flag + loopback host", () => {
    expect(isDevAuthBypass(env(ON), LOCAL)).toBe(true);
    expect(isDevAuthBypass(env(ON), "http://localhost:8787/api/me")).toBe(true);
  });

  it("is off without the flag", () => {
    expect(isDevAuthBypass(env({ ENVIRONMENT: "development" }), LOCAL)).toBe(false);
    expect(
      isDevAuthBypass(env({ ENVIRONMENT: "development", DEV_AUTH_BYPASS: "true" }), LOCAL),
    ).toBe(false);
  });

  it("is off on staging and production even with the flag", () => {
    for (const ENVIRONMENT of ["staging", "production", undefined]) {
      expect(isDevAuthBypass(env({ ENVIRONMENT, DEV_AUTH_BYPASS: "1" }), LOCAL)).toBe(false);
    }
  });

  it("is on for private LAN, Tailscale, and .local hosts in development", () => {
    for (const url of [
      "http://192.168.1.107:5173/api/me",
      "http://10.0.0.5:5173/api/me",
      "http://172.16.0.2:5173/api/me",
      "http://100.122.203.63:5173/api/me",
      "http://my-pc.local:5173/api/me",
    ]) {
      expect(isDevAuthBypass(env(ON), url)).toBe(true);
    }
  });

  it("is off on any non-local host, range boundary, or non-dev environment", () => {
    for (const url of [
      "https://tavelle-api-staging.ukbu88.workers.dev/api/me",
      "https://tavelle-api.ukbu88.workers.dev/api/me",
      "http://localhost.example.com/api/me",
      "http://203.0.113.10:5173/api/me",
      "http://172.15.0.1:5173/api/me",
      "http://172.32.0.1:5173/api/me",
      "http://100.63.0.1:5173/api/me",
      "http://100.128.0.1:5173/api/me",
      "not a url",
    ]) {
      expect(isDevAuthBypass(env(ON), url)).toBe(false);
    }

    for (const ENVIRONMENT of ["staging", "production", undefined]) {
      expect(
        isDevAuthBypass(env({ ENVIRONMENT, DEV_AUTH_BYPASS: "1" }), "http://192.168.1.107:5173/api/me"),
      ).toBe(false);
    }
    expect(
      isDevAuthBypass(env({ ENVIRONMENT: "development" }), "http://192.168.1.107:5173/api/me"),
    ).toBe(false);
  });
});

describe("resolveDevEmail", () => {
  it("prefers DEV_AUTH_EMAIL", () => {
    expect(
      resolveDevEmail(
        env({ DEV_AUTH_EMAIL: " Me@Example.com ", PLATFORM_ADMIN_EMAILS: "ops@example.com" }),
      ),
    ).toBe("me@example.com");
  });

  it("falls back to the first platform admin, then a .test address", () => {
    expect(resolveDevEmail(env({ PLATFORM_ADMIN_EMAILS: "ops@example.com,b@example.com" }))).toBe(
      "ops@example.com",
    );
    expect(resolveDevEmail(env({}))).toBe("dev@tavelle.test");
  });
});
