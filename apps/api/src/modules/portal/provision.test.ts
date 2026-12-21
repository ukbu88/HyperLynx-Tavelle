import { describe, expect, it } from "vitest";
import { verifyPassword, hashPassword } from "better-auth/crypto";
import { generateReadablePassword } from "./service.js";

describe("portal client password generation", () => {
  it("generates readable, high-entropy passwords that work natively with Better Auth hashing", async () => {
    const samples = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const pw = generateReadablePassword();
      expect(pw).toMatch(/^[A-Z][a-z]+-[A-Z][a-z]+-[A-Z][a-z]+-\d{4}$/);
      expect(pw.length).toBeGreaterThanOrEqual(18);
      samples.add(pw);
    }
    expect(samples.size).toBeGreaterThanOrEqual(18);

    const password = generateReadablePassword();
    const hash = await hashPassword(password);
    expect(await verifyPassword({ hash, password })).toBe(true);
    expect(await verifyPassword({ hash, password: `${password}-wrong` })).toBe(false);
  });
});
