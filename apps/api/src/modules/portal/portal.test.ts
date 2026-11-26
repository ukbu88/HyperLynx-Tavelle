import { describe, expect, it } from "vitest";
import { PortalHomeSchema } from "@tavelle/contracts";
import { statusChangeBlocker } from "./service.js";

describe("statusChangeBlocker", () => {
  it("lets staff suspend an active account and restore a suspended one", () => {
    expect(statusChangeBlocker("active", "suspended")).toBeNull();
    expect(statusChangeBlocker("suspended", "active")).toBeNull();
  });

  it("never activates an invite that was not accepted", () => {
    expect(statusChangeBlocker("invited", "active")).toBe("not_accepted_yet");
    expect(statusChangeBlocker("invited", "suspended")).toBe("not_accepted_yet");
  });

  it("treats a repeat as a no-op", () => {
    expect(statusChangeBlocker("active", "active")).toBe("no_change");
  });
});

describe("portal home contract", () => {
  it("has no field that could carry internal notes or staff identity", () => {
    const keys = Object.keys(PortalHomeSchema.shape).sort();
    expect(keys).toEqual(["business", "contacts", "customer", "updates"]);
    const updateKeys = Object.keys(PortalHomeSchema.shape.updates.element.shape).sort();
    expect(updateKeys).toEqual(["body", "createdAt", "id"]);
  });
});
