import { describe, expect, it } from "vitest";
import {
  OpportunitiesCreateInputSchema,
  OpportunitiesUpdateInputSchema,
  PipelinesUpdateInputSchema,
  formatAud,
  opportunityOpFor,
  parseAudInput,
} from "@tavelle/contracts";

describe("opportunityOpFor", () => {
  const before = { status: "open", stageId: "s1" };

  it("names outcome changes ahead of anything else in the same update", () => {
    expect(opportunityOpFor(before, { status: "won", stageId: "s2" })).toBe("opportunities.markWon");
    expect(opportunityOpFor(before, { status: "lost" })).toBe("opportunities.markLost");
    expect(opportunityOpFor({ status: "lost", stageId: "s1" }, { status: "open" })).toBe(
      "opportunities.reopen",
    );
  });

  it("names a stage move, and treats everything else as an edit", () => {
    expect(opportunityOpFor(before, { stageId: "s2" })).toBe("opportunities.moveStage");
    expect(opportunityOpFor(before, { stageId: "s1" })).toBe("opportunities.update");
    expect(opportunityOpFor(before, { status: "open" })).toBe("opportunities.update");
    expect(opportunityOpFor(before, {})).toBe("opportunities.update");
  });
});

describe("money", () => {
  it("formats whole dollars without cents and keeps cents when present", () => {
    expect(formatAud(240000)).toBe("$2,400");
    expect(formatAud(240050)).toBe("$2,400.50");
    expect(formatAud(0)).toBe("$0");
  });

  it("reads amounts the way people type them", () => {
    expect(parseAudInput("2,400")).toBe(240000);
    expect(parseAudInput("$2400.5")).toBe(240050);
    expect(parseAudInput("")).toBe(0);
    expect(parseAudInput("19.99")).toBe(1999);
  });

  it("refuses things that are not amounts", () => {
    for (const bad of ["abc", "-5", "1.234", "1e5", "2,4oo"]) {
      expect(parseAudInput(bad)).toBeNull();
    }
  });
});

describe("opportunity input", () => {
  const base = { clientId: "c1", pipelineId: "p1", title: "Website rebuild" };

  it("needs a customer, a pipeline and a title; value defaults to nothing", () => {
    expect(OpportunitiesCreateInputSchema.parse(base).valueCents).toBe(0);
    expect(OpportunitiesCreateInputSchema.safeParse({ ...base, title: "  " }).success).toBe(false);
    expect(OpportunitiesCreateInputSchema.safeParse({ pipelineId: "p1", title: "x" }).success).toBe(
      false,
    );
  });

  it("only accepts real calendar days and whole, non-negative cents", () => {
    const ok = (v: object) => OpportunitiesCreateInputSchema.safeParse({ ...base, ...v }).success;
    expect(ok({ nextFollowUp: "2026-12-01" })).toBe(true);
    expect(ok({ nextFollowUp: "01/12/2026" })).toBe(false);
    expect(ok({ nextFollowUp: "2026-13-45" })).toBe(false);
    expect(ok({ valueCents: -1 })).toBe(false);
    expect(ok({ valueCents: 10.5 })).toBe(false);
  });

  it("rejects an update that changes nothing", () => {
    expect(OpportunitiesUpdateInputSchema.safeParse({}).success).toBe(false);
    expect(OpportunitiesUpdateInputSchema.safeParse({ status: "won" }).success).toBe(true);
  });
});

describe("pipeline stages input", () => {
  it("needs at least one stage and caps the number", () => {
    expect(PipelinesUpdateInputSchema.safeParse({ stages: [] }).success).toBe(false);
    const many = Array.from({ length: 13 }, (_, i) => ({ name: `Stage ${i}` }));
    expect(PipelinesUpdateInputSchema.safeParse({ stages: many }).success).toBe(false);
    expect(
      PipelinesUpdateInputSchema.safeParse({ stages: [{ id: "s1", name: "Lead" }, { name: "New" }] })
        .success,
    ).toBe(true);
  });
});
