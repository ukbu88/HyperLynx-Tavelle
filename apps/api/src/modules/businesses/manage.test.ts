import { describe, expect, it } from "vitest";
import { BusinessesCreateInputSchema } from "@tavelle/contracts";
import { hasModule } from "../../middleware/tenant.js";
import { roleChangeBlocker } from "../memberships/service.js";
import { nextFreeSlug, resolveInitialModules } from "./service.js";

describe("nextFreeSlug", () => {
  it("uses the plain slug when free", () => {
    expect(nextFreeSlug("Dispatch Sites", new Set())).toBe("dispatch-sites");
  });

  it("suffixes when taken and never returns an empty slug", () => {
    expect(nextFreeSlug("NexRail", new Set(["nexrail", "nexrail-2"]))).toBe("nexrail-3");
    expect(nextFreeSlug("!!!", new Set())).toBe("business");
  });
});

describe("resolveInitialModules", () => {
  const input = (v: unknown) => BusinessesCreateInputSchema.parse(v);

  it("applies the kind preset, limited to modules that exist today", () => {
    expect(resolveInitialModules(input({ name: "A", kind: "service" }))).toEqual([
      "crm",
      "sales",
      "tasks",
      "calendar",
      "pages",
      "projects",
      "documents",
      "portal",
      "financials",
    ]);
    expect(resolveInitialModules(input({ name: "A", kind: "software" }))).toEqual([
      "crm",
      "sales",
      "tasks",
      "calendar",
      "pages",
      "financials",
    ]);
  });

  it("honours an explicit selection, including none", () => {
    expect(resolveInitialModules(input({ name: "A", modules: [] }))).toEqual([]);
    expect(
      resolveInitialModules(input({ name: "A", modules: ["crm", "crm", "tasks", "made-up"] })),
    ).toEqual(["crm", "tasks"]);
  });
});

describe("hasModule", () => {
  it("is false for a missing tenant or a switched-off module", () => {
    expect(hasModule(null, "crm")).toBe(false);
    expect(hasModule({ modules: [] }, "crm")).toBe(false);
    expect(hasModule({ modules: ["crm"] }, "crm")).toBe(true);
  });
});

describe("roleChangeBlocker", () => {
  const base = { actorCanManage: true, actorIsTarget: false, targetRole: "member" };

  it("allows a manager to change another non-owner", () => {
    expect(roleChangeBlocker(base)).toBeNull();
  });

  it("blocks non-managers, self-edits and owner edits", () => {
    expect(roleChangeBlocker({ ...base, actorCanManage: false })).toBe("forbidden");
    expect(roleChangeBlocker({ ...base, actorIsTarget: true })).toBe("cannot_change_own_role");
    expect(roleChangeBlocker({ ...base, targetRole: "owner" })).toBe("owner_locked");
  });
});
