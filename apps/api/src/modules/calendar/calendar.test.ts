import { describe, expect, it } from "vitest";
import {
  CalendarEventCreateInputSchema,
  CalendarRangeSchema,
  PortalHomeSchema,
  clockLabel,
  sortCalendarItems,
} from "@tavelle/contracts";
import { describeEvent } from "../portal/notify.js";

describe("booking something in the calendar", () => {
  const base = { title: "Homepage walkthrough", day: "2026-12-04" };

  it("needs a title and a real day; times are optional", () => {
    expect(CalendarEventCreateInputSchema.safeParse(base).success).toBe(true);
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, title: " " }).success).toBe(false);
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, day: "2026-02-30" }).success).toBe(false);
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, startTime: "09:30", endTime: "10:15" }).success).toBe(true);
  });

  it("wants clock times, with the end after the start", () => {
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, startTime: "9:30" }).success).toBe(false);
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, startTime: "25:00" }).success).toBe(false);
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, endTime: "10:00" }).success).toBe(false);
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, startTime: "10:00", endTime: "10:00" }).success).toBe(false);
  });

  it("can only be shown to a customer it is with", () => {
    expect(CalendarEventCreateInputSchema.safeParse({ ...base, customerVisible: true }).success).toBe(false);
    expect(
      CalendarEventCreateInputSchema.safeParse({ ...base, customerVisible: true, customerId: "c1" }).success,
    ).toBe(true);
  });
});

describe("what the calendar asks for", () => {
  it("is a range that runs forwards, two months at most", () => {
    expect(CalendarRangeSchema.safeParse({ from: "2026-11-30", to: "2027-01-03" }).success).toBe(true);
    expect(CalendarRangeSchema.safeParse({ from: "2026-12-10", to: "2026-12-01" }).success).toBe(false);
    expect(CalendarRangeSchema.safeParse({ from: "2026-01-01", to: "2026-06-01" }).success).toBe(false);
  });
});

describe("a day's order", () => {
  it("puts timed things first in clock order, then the rest by kind", () => {
    const at = (kind: string, startTime: string | null, title: string) => ({ day: "2026-12-04", kind, startTime, title });
    const sorted = sortCalendarItems([
      at("task", null, "Send report"),
      at("event", "14:00", "Call Sam"),
      at("event", "09:30", "Walkthrough"),
      at("follow_up", null, "Booking system"),
      at("event", null, "Public holiday"),
    ]);
    expect(sorted.map((i) => i.title)).toEqual(["Walkthrough", "Call Sam", "Public holiday", "Send report", "Booking system"]);
  });

  it("reads times the way people say them", () => {
    expect(clockLabel("09:30")).toBe("9:30am");
    expect(clockLabel("12:00")).toBe("12pm");
    expect(clockLabel("00:15")).toBe("12:15am");
    expect(clockLabel("16:05")).toBe("4:05pm");
  });
});

describe("telling a customer about a meeting", () => {
  it("says who booked it and when", () => {
    expect(describeEvent("Dispatch Sites", { kind: "meeting", title: "Homepage walkthrough", day: "2026-12-04", startTime: "10:00" })).toEqual({
      kind: "meeting",
      title: "Dispatch Sites booked a meeting with you",
      body: "Homepage walkthrough · Fri 4 Dec, 10am",
      view: "home",
    });
  });

  it("gives the customer only the meeting itself, nothing internal", () => {
    const shape = PortalHomeSchema.shape.meetings.element.shape;
    expect(Object.keys(shape).sort()).toEqual(["day", "endTime", "id", "place", "startTime", "title"]);
  });
});
