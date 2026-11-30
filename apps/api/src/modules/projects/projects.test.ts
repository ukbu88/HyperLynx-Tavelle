import { describe, expect, it } from "vitest";
import {
  PortalHomeSchema,
  ProjectFinishInputSchema,
  ProjectSchema,
  ProjectsCreateInputSchema,
  ProjectsUpdateInputSchema,
  projectBalance,
  projectProgress,
  stageStates,
} from "@tavelle/contracts";
import {
  applyStageEdit,
  parseStages,
  serializeProject,
  serializeProjectForCustomer,
} from "./service.js";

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
      agreedCents: null,
      depositCents: null,
      finalInvoiceHandledAt: null,
      ending: null,
      handoverNote: null,
      handoverUrl: null,
      handoverFileIds: "[]",
      handedOverAt: null,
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
    expect(Object.keys(shape).sort()).toEqual([
      "dueDate",
      "handover",
      "id",
      "name",
      "stages",
      "status",
      "summary",
    ]);
  });
});

describe("how the work ends", () => {
  const now = new Date("2026-12-18T02:00:00Z");
  const row = (over: Record<string, unknown> = {}) => ({
    id: "p1",
    orgId: "o1",
    businessId: "b1",
    clientId: "c1",
    name: "New website",
    summary: null,
    status: "done",
    customerVisible: true,
    dueDate: null,
    stages: JSON.stringify(stages),
    currentStageId: "c",
    agreedCents: 320000 as number | null,
    depositCents: 160000 as number | null,
    finalInvoiceHandledAt: null as Date | null,
    ending: "handover" as string | null,
    handoverNote: "Your site is live. Log in at /admin to edit pages." as string | null,
    handoverUrl: "https://riverside.example" as string | null,
    handoverFileIds: JSON.stringify(["f1", "f2"]),
    handedOverAt: now as Date | null,
    createdAt: now,
    updatedAt: now,
    ...over,
  });
  const file = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    orgId: "o1",
    businessId: "b1",
    clientId: "c1",
    stepId: null,
    projectId: null,
    name: `${id}.pdf`,
    contentType: "application/pdf",
    size: 1000,
    r2Key: "k",
    uploadedByKind: "staff",
    uploadedByUserId: "u1",
    sharedWithCustomer: true,
    sha256: null,
    createdAt: now,
    ...over,
  });

  it("is one of two ways, and nothing else", () => {
    expect(ProjectFinishInputSchema.safeParse({ ending: "handover" }).success).toBe(true);
    expect(ProjectFinishInputSchema.safeParse({ ending: "managed" }).success).toBe(true);
    expect(ProjectFinishInputSchema.safeParse({ ending: "abandoned" }).success).toBe(false);
    expect(ProjectFinishInputSchema.safeParse({}).success).toBe(false);
  });

  it("takes a plan with a real amount, a schedule and a first day", () => {
    const plan = { name: "Care plan", amountCents: 44000, frequency: "monthly", nextDue: "2027-01-01" };
    expect(ProjectFinishInputSchema.safeParse({ ending: "managed", plan }).success).toBe(true);
    expect(ProjectFinishInputSchema.safeParse({ ending: "managed", plan: { ...plan, amountCents: 0 } }).success).toBe(false);
    expect(ProjectFinishInputSchema.safeParse({ ending: "managed", plan: { ...plan, frequency: "daily" } }).success).toBe(false);
    expect(ProjectFinishInputSchema.safeParse({ ending: "managed", plan: { ...plan, nextDue: "soon" } }).success).toBe(false);
  });

  it("only takes a web link for the live site", () => {
    expect(ProjectFinishInputSchema.safeParse({ ending: "handover", url: "https://riverside.example" }).success).toBe(true);
    expect(ProjectFinishInputSchema.safeParse({ ending: "handover", url: "javascript:alert(1)" }).success).toBe(false);
  });

  it("works out the balance from the agreed price and the deposit", () => {
    expect(projectBalance(320000, 160000)).toBe(160000);
    expect(projectBalance(132000, 0)).toBe(132000);
    expect(projectBalance(132000, null)).toBe(132000);
    expect(projectBalance(null, 50000)).toBeNull();
    // A deposit bigger than the price never makes a negative balance.
    expect(projectBalance(1000, 5000)).toBe(0);
  });

  it("prompts for the final invoice only once finished, priced and not yet dealt with", () => {
    const view = (over: Record<string, unknown> = {}) => serializeProject(row(over), "Riverside", []);
    expect(view().finalInvoiceDue).toBe(true);
    expect(view().balanceCents).toBe(160000);
    expect(view({ status: "active" }).finalInvoiceDue).toBe(false);
    expect(view({ agreedCents: null }).finalInvoiceDue).toBe(false);
    expect(view({ finalInvoiceHandledAt: now }).finalInvoiceDue).toBe(false);
    expect(ProjectSchema.safeParse(view()).success).toBe(true);
  });

  it("hands the customer the note, the link and only files they can see", () => {
    const files = [file("f1"), file("f2", { sharedWithCustomer: false })];
    const theirs = serializeProjectForCustomer(row(), files);
    expect(theirs.handover).toMatchObject({
      ending: "handover",
      note: "Your site is live. Log in at /admin to edit pages.",
      url: "https://riverside.example",
    });
    expect(theirs.handover?.files.map((f) => f.id)).toEqual(["f1"]);
    // Staff see everything that was attached.
    expect(serializeProject(row(), "Riverside", files).handover?.files).toHaveLength(2);
    // Money never reaches the customer's copy.
    expect(theirs).not.toHaveProperty("balanceCents");
    expect(JSON.stringify(theirs)).not.toContain("160000");
  });

  it("has no handover until it is finished one of the two ways", () => {
    expect(serializeProjectForCustomer(row({ ending: null, handedOverAt: null }), []).handover).toBeNull();
  });
});
