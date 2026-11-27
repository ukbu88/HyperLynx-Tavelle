import { describe, expect, it } from "vitest";
import {
  PortalHomeSchema,
  ProjectsCreateInputSchema,
  ProjectsUpdateInputSchema,
  projectProgress,
  stageStates,
} from "@tavelle/contracts";
import { applyStageEdit, parseStages, serializeProjectForCustomer } from "./service.js";

const stages = [
  { id: "a", name: "Discovery" },
  { id: "b", name: "Design" },
  { id: "c", name: "Build" },
  { id: "d", name: "Launch" },
];

describe("where a project is up to", () => {
  it("finishes everything before the current stage", () => {
    expect(stageStates(stages, "c", "active")).toEqual(["done", "done", "current", "upcoming"]);
    expect(projectProgress(stages, "c", "active")).toEqual({ done: 2, total: 4, percent: 50 });
  });

  it("starts at the first stage", () => {
    expect(stageStates(stages, "a", "active")).toEqual(["current", "upcoming", "upcoming", "upcoming"]);
    expect(projectProgress(stages, "a", "active").percent).toBe(0);
  });

  it("is fully done when the project is finished, wherever it was", () => {
    expect(stageStates(stages, "b", "done")).toEqual(["done", "done", "done", "done"]);
    expect(projectProgress(stages, "b", "done").percent).toBe(100);
  });

  it("keeps its place while on hold", () => {
    expect(stageStates(stages, "b", "on_hold")).toEqual(["done", "current", "upcoming", "upcoming"]);
  });

  it("falls back to the first stage if the current one is missing", () => {
    expect(stageStates(stages, "gone", "active")[0]).toBe("current");
    expect(stageStates(stages, null, "active")[0]).toBe("current");
    expect(projectProgress([], null, "active")).toEqual({ done: 0, total: 0, percent: 0 });
  });
});

describe("editing a project's stages", () => {
  const ids = () => {
    let n = 0;
    return () => `new${++n}`;
  };

  it("renames, reorders and adds while keeping the current stage", () => {
    const result = applyStageEdit(
      stages,
      "c",
      [{ id: "a", name: "Kick-off" }, { id: "c", name: "Build" }, { name: "Testing" }, { id: "d", name: "Launch" }],
      ids(),
    );
    expect(result).toEqual({
      stages: [
        { id: "a", name: "Kick-off" },
        { id: "c", name: "Build" },
        { id: "new1", name: "Testing" },
        { id: "d", name: "Launch" },
      ],
      currentStageId: "c",
    });
  });

  it("steps back to the nearest earlier stage when the current one is removed", () => {
    const result = applyStageEdit(stages, "c", [
      { id: "a", name: "Discovery" },
      { id: "b", name: "Design" },
      { id: "d", name: "Launch" },
    ]);
    expect(result).toMatchObject({ currentStageId: "b" });
  });

  it("goes to the first stage when nothing earlier is left", () => {
    const result = applyStageEdit(stages, "a", [{ id: "c", name: "Build" }, { id: "d", name: "Launch" }]);
    expect(result).toMatchObject({ currentStageId: "c" });
  });

  it("refuses a stage id that isn't on this project", () => {
    expect(applyStageEdit(stages, "a", [{ id: "zzz", name: "Sneaky" }])).toEqual({ error: "unknown_stage" });
  });

  it("treats corrupt stored stages as none", () => {
    expect(parseStages("{not json")).toEqual([]);
    expect(parseStages(JSON.stringify(stages))).toHaveLength(4);
  });
});

describe("project input", () => {
  it("needs a customer and a name, and a real date", () => {
    expect(ProjectsCreateInputSchema.safeParse({ customerId: "c1", name: "New website" }).success).toBe(true);
    expect(ProjectsCreateInputSchema.safeParse({ customerId: "c1", name: " " }).success).toBe(false);
    expect(
      ProjectsCreateInputSchema.safeParse({ customerId: "c1", name: "Site", dueDate: "next week" }).success,
    ).toBe(false);
    expect(ProjectsUpdateInputSchema.safeParse({ status: "paused" }).success).toBe(false);
    expect(ProjectsUpdateInputSchema.safeParse({ stages: [] }).success).toBe(false);
  });
});

describe("what a customer sees of a project", () => {
  it("carries names and progress, never ids of stages or the visibility flag", () => {
    const now = new Date();
    const view = serializeProjectForCustomer({
      id: "p1",
      orgId: "o1",
      businessId: "b1",
      clientId: "c1",
      name: "New website",
      summary: "A five-page site with online booking.",
      status: "active",
      customerVisible: true,
      dueDate: "2026-12-18",
      stages: JSON.stringify(stages),
      currentStageId: "b",
      createdAt: now,
      updatedAt: now,
    });
    expect(view.stages).toEqual([
      { name: "Discovery", state: "done" },
      { name: "Design", state: "current" },
      { name: "Build", state: "upcoming" },
      { name: "Launch", state: "upcoming" },
    ]);
    expect(Object.keys(view)).not.toContain("customerVisible");
    expect(Object.keys(view)).not.toContain("clientId");
    const shape = PortalHomeSchema.shape.projects.unwrap().element.shape;
    expect(Object.keys(shape).sort()).toEqual(["dueDate", "id", "name", "stages", "status", "summary"]);
  });
});
