import { describe, expect, it } from "vitest";
import {
  MAX_FILES_PER_STEP,
  MAX_UPLOAD_BYTES,
  PortalHomeSchema,
  PortalSettingsSchema,
  stepRuleError,
} from "@tavelle/contracts";
import { parsePortalSettings, safeFileName, uploadBlocker } from "./onboarding.js";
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
  it("only carries customer-facing fields", () => {
    expect(Object.keys(PortalHomeSchema.shape).sort()).toEqual([
      "approvals",
      "billing",
      "business",
      "contacts",
      "customer",
      "documents",
      "happenings",
      "meetings",
      "messages",
      "onboarding",
      "projects",
      "updates",
      "welcome",
    ]);
    // Messages never say what staff turned them into, or carry internal ids.
    const message = PortalHomeSchema.shape.messages.unwrap().element.shape;
    expect(Object.keys(message)).not.toContain("linked");
    expect(Object.keys(message)).not.toContain("clientId");
    // Updates are shared notes: no author, no visibility flag, no internal ids.
    const update = PortalHomeSchema.shape.updates.unwrap().element.shape;
    expect(Object.keys(update).sort()).toEqual(["body", "createdAt", "id"]);
    // Steps never expose the internal "hidden from customer" flag.
    const step = PortalHomeSchema.shape.onboarding.unwrap().shape.steps.element.shape;
    expect(Object.keys(step)).not.toContain("customerVisible");
  });
});

describe("portal settings", () => {
  it("defaults to every section on with no welcome message", () => {
    const s = PortalSettingsSchema.parse({});
    expect(s.welcome).toBe("");
    expect(Object.values(s.sections).every(Boolean)).toBe(true);
  });

  it("falls back to defaults on missing or corrupt stored settings", () => {
    expect(parsePortalSettings(null).sections.requests).toBe(true);
    expect(parsePortalSettings("{not json").sections.requests).toBe(true);
    expect(
      parsePortalSettings(JSON.stringify({ sections: { requests: false } })).sections,
    ).toMatchObject({ requests: false, updates: true });
  });
});

describe("step rules", () => {
  it("only the customer can be asked to upload, and their steps are never hidden", () => {
    expect(stepRuleError({ assignee: "business", kind: "upload", customerVisible: true })).toBeTruthy();
    expect(stepRuleError({ assignee: "customer", kind: "check", customerVisible: false })).toBeTruthy();
    expect(stepRuleError({ assignee: "customer", kind: "upload", customerVisible: true })).toBeNull();
    expect(stepRuleError({ assignee: "business", kind: "check", customerVisible: false })).toBeNull();
  });
});

describe("uploads", () => {
  const uploadStep = { assignee: "customer", kind: "upload", customerVisible: true };

  it("accepts a normal file on an upload step", () => {
    expect(uploadBlocker(uploadStep, { size: 1024, name: "brief.pdf" }, 0)).toBeNull();
  });

  it("rejects wrong step types, empty, oversized and too many files", () => {
    expect(uploadBlocker({ ...uploadStep, kind: "check" }, { size: 1, name: "brief.pdf" }, 0)).toBeTruthy();
    expect(uploadBlocker({ ...uploadStep, assignee: "business" }, { size: 1, name: "brief.pdf" }, 0)).toBeTruthy();
    expect(uploadBlocker(uploadStep, { size: 0, name: "brief.pdf" }, 0)).toBeTruthy();
    expect(uploadBlocker(uploadStep, { size: MAX_UPLOAD_BYTES + 1, name: "brief.pdf" }, 0)).toBeTruthy();
    expect(uploadBlocker(uploadStep, { size: 1, name: "brief.pdf" }, MAX_FILES_PER_STEP)).toBeTruthy();
  });

  it("strips paths and control characters from file names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(safeFileName("logo\u0000 final.png")).toBe("logo final.png");
    expect(safeFileName("...")).toBe("file");
    expect(safeFileName("a".repeat(400)).length).toBe(180);
  });
});
