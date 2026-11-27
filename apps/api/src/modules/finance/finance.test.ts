import { describe, expect, it } from "vitest";
import {
  FinanceEntryCreateInputSchema,
  RecurringCreateInputSchema,
  addMonths,
  basQuarter,
  can,
  gstPortion,
  lastMonths,
  monthRange,
  monthlyEquivalentCents,
  nextDueAfter,
} from "@tavelle/contracts";
import { summarise } from "./service.js";

describe("GST", () => {
  it("is one eleventh of a GST-inclusive amount", () => {
    expect(gstPortion(110_00, true)).toBe(10_00);
    expect(gstPortion(55_00, true)).toBe(5_00);
    expect(gstPortion(99_99, true)).toBe(9_09);
  });

  it("is nothing when the amount has no GST in it", () => {
    expect(gstPortion(110_00, false)).toBe(0);
  });
});

describe("recurring dates", () => {
  it("moves on by the item's frequency", () => {
    expect(nextDueAfter("2026-11-27", "weekly")).toBe("2026-12-04");
    expect(nextDueAfter("2026-11-27", "fortnightly")).toBe("2026-12-11");
    expect(nextDueAfter("2026-11-27", "monthly")).toBe("2026-12-27");
    expect(nextDueAfter("2026-11-27", "quarterly")).toBe("2027-02-27");
    expect(nextDueAfter("2026-11-27", "yearly")).toBe("2027-11-27");
  });

  it("lands on the last day when the next month is shorter", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  });

  it("evens an amount out to a month", () => {
    expect(monthlyEquivalentCents(120_00, "monthly")).toBe(120_00);
    expect(monthlyEquivalentCents(1200_00, "yearly")).toBe(100_00);
    expect(monthlyEquivalentCents(300_00, "quarterly")).toBe(100_00);
    expect(monthlyEquivalentCents(100_00, "weekly")).toBe(433_33);
  });
});

describe("periods", () => {
  it("lists months oldest first, across a year boundary", () => {
    expect(lastMonths("2027-02-10", 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("finds the BAS quarter", () => {
    expect(basQuarter("2026-11-27")).toEqual({ label: "Oct to Dec 2026", from: "2026-10-01", to: "2026-12-31" });
    expect(basQuarter("2027-01-01").from).toBe("2027-01-01");
    expect(basQuarter("2027-06-30").to).toBe("2027-06-30");
  });
});

describe("summary", () => {
  const entries = [
    { direction: "in", amountCents: 2200_00, gstCents: 200_00, date: "2026-11-03", recurring: false },
    { direction: "in", amountCents: 550_00, gstCents: 50_00, date: "2026-11-20", recurring: true },
    { direction: "out", amountCents: 110_00, gstCents: 10_00, date: "2026-11-21", recurring: false },
    { direction: "out", amountCents: 30_00, gstCents: 0, date: "2026-11-22", recurring: true },
    { direction: "out", amountCents: 330_00, gstCents: 30_00, date: "2026-10-05", recurring: false },
    // Outside the quarter and the six months: counted nowhere.
    { direction: "in", amountCents: 9999_00, gstCents: 909_00, date: "2026-03-01", recurring: false },
  ];
  const recurring = [
    { amountCents: 440_00, direction: "in", frequency: "monthly", active: true, nextDue: "2026-12-01" },
    { amountCents: 1200_00, direction: "out", frequency: "yearly", active: true, nextDue: "2027-05-01" },
    { amountCents: 50_00, direction: "out", frequency: "monthly", active: true, nextDue: "2026-11-20" },
    { amountCents: 999_00, direction: "out", frequency: "monthly", active: false, nextDue: "2026-11-01" },
  ];
  const s = summarise(entries, recurring, "2026-11-27", 6);

  it("totals each month, including empty ones", () => {
    expect(s.months.map((m) => m.month)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(s.months[5]).toEqual({
      month: "2026-11",
      inCents: 2750_00,
      outCents: 140_00,
      recurringOutCents: 30_00,
    });
    expect(s.months[4]).toEqual({ month: "2026-10", inCents: 0, outCents: 330_00, recurringOutCents: 0 });
    expect(s.months[0]).toEqual({ month: "2026-06", inCents: 0, outCents: 0, recurringOutCents: 0 });
    expect(s.thisMonth).toEqual({ inCents: 2750_00, outCents: 140_00 });
  });

  it("totals GST for the quarter the day falls in", () => {
    expect(s.gst.collectedCents).toBe(250_00);
    expect(s.gst.paidCents).toBe(40_00);
  });

  it("counts only active recurring items, evened out to a month", () => {
    expect(s.recurring).toEqual({ monthlyInCents: 440_00, monthlyOutCents: 150_00 });
  });

  it("lists what is overdue or due within two weeks, never paused items", () => {
    expect(s.dueIndexes).toEqual([0, 2]);
  });
});

describe("who can see finances", () => {
  it("is owners and admins only", () => {
    expect(can("owner", "finance:manage")).toBe(true);
    expect(can("admin", "finance:manage")).toBe(true);
    expect(can("member", "finance:manage")).toBe(false);
    expect(can("viewer", "finance:manage")).toBe(false);
  });
});

describe("finance input", () => {
  it("needs a real date and an amount above zero", () => {
    const base = { date: "2026-11-27", direction: "out", amountCents: 110_00, category: "Software" };
    expect(FinanceEntryCreateInputSchema.safeParse(base).success).toBe(true);
    expect(FinanceEntryCreateInputSchema.parse(base).gstIncluded).toBe(true);
    expect(FinanceEntryCreateInputSchema.safeParse({ ...base, amountCents: 0 }).success).toBe(false);
    expect(FinanceEntryCreateInputSchema.safeParse({ ...base, date: "27/11/2026" }).success).toBe(false);
    expect(FinanceEntryCreateInputSchema.safeParse({ ...base, direction: "sideways" }).success).toBe(false);
    expect(
      RecurringCreateInputSchema.safeParse({
        name: "Hosting",
        direction: "out",
        amountCents: 30_00,
        category: "Hosting and domains",
        frequency: "daily",
        nextDue: "2026-12-01",
      }).success,
    ).toBe(false);
  });
});
