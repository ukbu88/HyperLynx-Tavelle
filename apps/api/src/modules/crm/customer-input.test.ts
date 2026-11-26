import { describe, expect, it } from "vitest";
import {
  ClientNotesUpdateInputSchema,
  CustomersCreateInputSchema,
  CustomersUpdateInputSchema,
} from "@tavelle/contracts";

describe("customer detail input", () => {
  it("needs nothing but a name to start a relationship", () => {
    const parsed = CustomersCreateInputSchema.parse({ name: "  Harbourline Plumbing  " });
    expect(parsed.name).toBe("Harbourline Plumbing");
    expect(parsed.status).toBe("active");
    expect(parsed.abn).toBeUndefined();
  });

  it("stores blank text as null rather than an empty string", () => {
    const parsed = CustomersUpdateInputSchema.parse({ industry: "   ", website: "", source: null });
    expect(parsed).toMatchObject({ industry: null, website: null, source: null });
  });

  it("accepts an ABN with spaces and rejects anything that is not 11 digits", () => {
    expect(CustomersUpdateInputSchema.parse({ abn: "51 824 753 556" }).abn).toBe("51824753556");
    expect(CustomersUpdateInputSchema.parse({ abn: "" }).abn).toBeNull();
    expect(CustomersUpdateInputSchema.safeParse({ abn: "1234" }).success).toBe(false);
    expect(CustomersUpdateInputSchema.safeParse({ abn: "ABCDEFGHIJK" }).success).toBe(false);
  });

  it("trims and de-duplicates tags and caps how many there are", () => {
    expect(CustomersUpdateInputSchema.parse({ tags: [" vip ", "vip", "retainer"] }).tags).toEqual([
      "vip",
      "retainer",
    ]);
    const tooMany = Array.from({ length: 21 }, (_, i) => `t${i}`);
    expect(CustomersUpdateInputSchema.safeParse({ tags: tooMany }).success).toBe(false);
  });

  it("knows prospects as a status", () => {
    expect(CustomersCreateInputSchema.parse({ name: "A", status: "prospect" }).status).toBe(
      "prospect",
    );
    expect(CustomersCreateInputSchema.safeParse({ name: "A", status: "lead" }).success).toBe(false);
  });
});

describe("note update input", () => {
  it("needs something to change", () => {
    expect(ClientNotesUpdateInputSchema.safeParse({}).success).toBe(false);
    expect(ClientNotesUpdateInputSchema.safeParse({ body: "  " }).success).toBe(false);
    expect(ClientNotesUpdateInputSchema.safeParse({ body: "Edited" }).success).toBe(true);
    expect(ClientNotesUpdateInputSchema.safeParse({ visibility: "customer" }).success).toBe(true);
  });
});
