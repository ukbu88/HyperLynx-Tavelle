import { describe, expect, it } from "vitest";
import { resolvePublicOrigin, resolveTrustedOrigins } from "./origin.js";

describe("resolveTrustedOrigins", () => {
  it("excludes localhost and staging origins in production", () => {
    const prod = resolveTrustedOrigins({
      BETTER_AUTH_URL: "https://tavelle.example.com/",
    });
    expect(prod).toEqual(["https://tavelle.example.com"]);
    expect(prod.some((o) => o.includes("localhost") || o.includes("127.0.0.1"))).toBe(false);
    expect(prod.some((o) => o.includes("staging"))).toBe(false);

    const prodNoUrl = resolveTrustedOrigins({});
    expect(prodNoUrl).toEqual([]);
  });

  it("includes staging origin in staging without localhost", () => {
    const staging = resolveTrustedOrigins({
      ENVIRONMENT: "staging",
    });
    expect(staging).toEqual(["https://tavelle-api-staging.ukbu88.workers.dev"]);
    expect(staging.some((o) => o.includes("localhost") || o.includes("127.0.0.1"))).toBe(false);
  });

  it("includes localhost origins only in development", () => {
    const dev = resolveTrustedOrigins({
      ENVIRONMENT: "development",
    });
    expect(dev).toContain("http://127.0.0.1:5173");
    expect(dev).toContain("http://localhost:5173");
    expect(dev).toContain("http://127.0.0.1:8787");
    expect(dev).toContain("http://localhost:8787");
  });

  it("supports comma-separated TRUSTED_ORIGINS entries", () => {
    const custom = resolveTrustedOrigins({
      BETTER_AUTH_URL: "https://app.tavelle.com",
      TRUSTED_ORIGINS: " https://portal.tavelle.com/ , https://admin.tavelle.com ",
    });
    expect(custom).toEqual([
      "https://app.tavelle.com",
      "https://portal.tavelle.com",
      "https://admin.tavelle.com",
    ]);
  });
});

describe("resolvePublicOrigin", () => {
  it("always prefers BETTER_AUTH_URL over request URL", () => {
    expect(
      resolvePublicOrigin(
        { BETTER_AUTH_URL: "https://app.tavelle.com/" },
        "https://spoofed.example/api/public/quotes/abc/respond",
      ),
    ).toBe("https://app.tavelle.com");
  });

  it("falls back to request URL origin when BETTER_AUTH_URL is unset", () => {
    expect(
      resolvePublicOrigin({}, "https://tavelle.ukbu88.workers.dev/api/health"),
    ).toBe("https://tavelle.ukbu88.workers.dev");
  });
});
