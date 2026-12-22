import { describe, expect, it } from "vitest";
import {
  ClientNotesUpdateInputSchema,
  CustomerSchema,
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

describe("customer summary wire contract", () => {
  it("defaults optional contact and open job summary fields for legacy payloads", () => {
    const legacy = CustomerSchema.parse({
      id: "c1",
      orgId: "o1",
      businessId: "b1",
      name: "Alex Smith",
      status: "prospect",
      createdAt: "2026-12-22T00:00:00.000Z",
      updatedAt: "2026-12-22T00:00:00.000Z",
    });
    expect(legacy.primaryPhone).toBeNull();
    expect(legacy.primaryEmail).toBeNull();
    expect(legacy.openJobTitle).toBeNull();
    expect(legacy.openJobStage).toBeNull();
    expect(legacy.openJobCount).toBe(0);
  });

  it("preserves enriched primary contact and open job summary fields", () => {
    const enriched = CustomerSchema.parse({
      id: "c1",
      orgId: "o1",
      businessId: "b1",
      name: "Prince Ukaegu",
      status: "prospect",
      primaryPhone: "+61422755087",
      primaryEmail: "ukbu88@outlook.com",
      openJobTitle: "[Booking] Apple — camera",
      openJobStage: "New Enquiry",
      openJobCount: 2,
      createdAt: "2026-12-22T00:00:00.000Z",
      updatedAt: "2026-12-22T00:00:00.000Z",
    });
    expect(enriched.primaryPhone).toBe("+61422755087");
    expect(enriched.primaryEmail).toBe("ukbu88@outlook.com");
    expect(enriched.openJobTitle).toBe("[Booking] Apple — camera");
    expect(enriched.openJobStage).toBe("New Enquiry");
    expect(enriched.openJobCount).toBe(2);
  });
});
