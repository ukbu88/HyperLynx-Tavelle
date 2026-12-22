import { describe, expect, it } from "vitest";
import { RepairCreateInputSchema, RepairUpdateInputSchema } from "@tavelle/contracts";
import { buildFallbackDraft, defaultServiceCategories } from "./generate.js";
import { computeNaturalScheduleSlots } from "./service.js";
import { scanAndRedactSensitiveInfo } from "./privacy.js";

describe("two-step repair capture contracts", () => {
  it("allows saving an in_progress capture without work performed", () => {
    const parsed = RepairCreateInputSchema.safeParse({
      captureStatus: "in_progress",
      deviceCategory: "other",
      manufacturer: "Apple",
      model: "iPod Classic 7th Gen (160GB)",
      reportedFault: "Clicking hard drive and red X on startup.",
      initialCondition: "Light scuffs on stainless back.",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.captureStatus).toBe("in_progress");
      expect(parsed.data.sourceSystem).toBe("tavelle");
    }
  });

  it("requires work performed when completing a capture", () => {
    const parsed = RepairCreateInputSchema.safeParse({
      captureStatus: "completed",
      deviceCategory: "phone",
      manufacturer: "Apple",
      model: "iPhone 14",
      reportedFault: "Won't charge.",
      diagnosisAndRepair: "",
    });
    expect(parsed.success).toBe(false);
    expect(
      RepairUpdateInputSchema.safeParse({
        captureStatus: "completed",
        diagnosedFault: "Failed HDD",
        diagnosisAndRepair: "Fitted iFlash Quad with 256GB microSD.",
        componentsInvolved: ["iFlash Quad", "256GB microSD"],
        testingValidation: "Restored cleanly and verified audio.",
      }).success,
    ).toBe(true);
  });
});

describe("4-question factual gallery generator & PII redaction", () => {
  it("produces all four sections, tags iPod repairs, and redacts sensitive fields", () => {
    const repair = {
      id: "rep-12345678",
      deviceCategory: "other" as const,
      manufacturer: "Apple",
      model: "iPod Classic 7th Gen (160GB)",
      reportedFault: "Clicking hard drive. Contact test@example.com or 0412 345 678.",
      initialCondition: "Red X icon shown on power-on; clean front faceplate.",
      diagnosedFault: "Original 160GB hard drive had failed SMART sectors.",
      diagnosisAndRepair: "Installed iFlash Quad adapter with 256GB microSD and fresh battery.",
      componentsInvolved: ["iFlash Quad", "256GB microSD", "2000mAh battery"],
      testingValidation: "Restored cleanly over USB and tested playback & charging.",
      repairOutcome: "repaired" as const,
      technicianNotes: "Internal bench note only.",
      media: [],
    };

    const scanned = scanAndRedactSensitiveInfo({
      manufacturer: repair.manufacturer,
      model: repair.model,
      reportedFault: repair.reportedFault,
      initialCondition: repair.initialCondition,
      diagnosedFault: repair.diagnosedFault,
      diagnosisAndRepair: repair.diagnosisAndRepair,
      componentsText: repair.componentsInvolved.join(", "),
      testingValidation: repair.testingValidation,
      technicianNotes: repair.technicianNotes,
    });

    const draft = buildFallbackDraft(repair, scanned.sanitized, scanned.flags);

    expect(draft.faultDescription).toContain("On arrival:");
    expect(draft.faultDescription).not.toContain("test@example.com");
    expect(draft.faultDescription).not.toContain("0412 345 678");
    expect(draft.diagnosisSummary).toContain("failed SMART sectors");
    expect(draft.workSummary).toContain("iFlash Quad");
    expect(draft.outcomeSummary).toContain("Restored cleanly over USB");
    expect(draft.outcomeSummary).not.toContain("according to the bench record");
    expect(draft.summary.length).toBeGreaterThan(20);
    expect(draft.seoTitle.length).toBeLessThanOrEqual(65);
    expect(draft.seoDescription.length).toBeLessThanOrEqual(160);
    expect(draft.serviceCategories).toContain("iPod Repair");
    expect(draft.serviceCategories).toContain("Storage & Upgrades");
    expect(draft.serviceCategories).not.toContain("Board-Level Repair");
    expect(draft.serviceCategories).not.toContain("Screen Replacement");
    expect(draft.faultDescription).not.toContain("[email removed]");
    expect(draft.faultDescription).not.toContain("[phone removed]");
    expect(draft.faultDescription).not.toMatch(/\bor\./i);
    expect(draft.faultDescription).not.toMatch(/\band\./i);
    expect(draft.serviceCategories.join(" ").toLowerCase()).not.toContain("recovery");
    expect(defaultServiceCategories(repair)).toContain("iPod Repair");
    expect(scanned.flags.length).toBeGreaterThanOrEqual(2);
    expect(draft.seoTitle).not.toMatch(/\ban$/);
    expect(draft.slug).not.toMatch(/-o$/);
  });

  it("avoids false-positive Board-Level Repair on iPod Classic and Battery on HDMI port", () => {
    const ipodCats = defaultServiceCategories({
      id: "rep-ipod",
      deviceCategory: "other",
      manufacturer: "Apple",
      model: "iPod Classic 7th Gen (160GB)",
      reportedFault: "Clicking hard drive and red X on startup.",
      initialCondition: "Screen intact, light scuffs on back.",
      diagnosedFault: "Failed 1.8 inch ZIF hard drive.",
      diagnosisAndRepair: "Installed iFlash Solo adapter with 256GB SD card.",
      componentsInvolved: ["iFlash Solo adapter", "256GB SD card"],
      repairOutcome: "repaired",
      technicianNotes: "",
      media: [],
    });
    expect(ipodCats).toContain("iPod Repair");
    expect(ipodCats).toContain("Storage & Upgrades");
    expect(ipodCats).not.toContain("Board-Level Repair");
    expect(ipodCats).not.toContain("Screen Replacement");
    expect(ipodCats).not.toContain("Battery & Charging");

    const ps5Cats = defaultServiceCategories({
      id: "rep-ps5",
      deviceCategory: "console",
      manufacturer: "Sony",
      model: "PlayStation 5",
      reportedFault: "No HDMI signal on TV after cable knock.",
      diagnosisAndRepair: "Replaced HDMI 2.1 port and tested 4K 60Hz output.",
      repairOutcome: "repaired",
      technicianNotes: "",
      media: [],
    });
    expect(ps5Cats).toContain("Console Repair");
    expect(ps5Cats).toContain("Thermal & Port Repair");
    expect(ps5Cats).not.toContain("Battery & Charging");
  });

  it("does not truncate slugs mid-word past 64 characters", () => {
    const repair = {
      id: "rep-slug-long",
      deviceCategory: "other" as const,
      manufacturer: "Apple",
      model: "iPod Classic 7th Gen (160GB)",
      reportedFault: "Clicking hard drive and red X on startup.",
      diagnosisAndRepair: "Installed iFlash Solo adapter with 256GB SD card.",
      repairOutcome: "repaired" as const,
      technicianNotes: "",
      media: [],
    };
    const scanned = scanAndRedactSensitiveInfo({
      manufacturer: repair.manufacturer,
      model: repair.model,
      reportedFault: repair.reportedFault,
      initialCondition: "",
      diagnosedFault: "",
      diagnosisAndRepair: repair.diagnosisAndRepair,
      componentsText: "",
      testingValidation: "",
      technicianNotes: "",
    });
    const draft = buildFallbackDraft(repair, scanned.sanitized, scanned.flags);
    expect(draft.slug).toBe(
      "apple-ipod-classic-7th-gen-160gb-clicking-hard-drive-and-red-x-on-startup",
    );
    expect(draft.slug).not.toMatch(/-o$/);
  });
});

describe("natural release scheduling", () => {
  const base = new Date("2026-12-22T02:00:00.000Z"); // Tue 22 Dec 2026 12:00 AEST

  it("schedules weekend slots strictly on Sat/Sun mornings AEST", () => {
    const slots = computeNaturalScheduleSlots(3, "weekends", base);
    expect(slots).toHaveLength(3);
    for (const s of slots) {
      const aest = new Date(s.getTime() + 10 * 60 * 60 * 1000);
      expect([0, 6]).toContain(aest.getUTCDay());
      expect(aest.getUTCHours()).toBe(9);
      expect(aest.getUTCMinutes()).toBe(30);
    }
    expect(slots[0]!.getTime()).toBeLessThan(slots[1]!.getTime());
    expect(slots[1]!.getTime()).toBeLessThan(slots[2]!.getTime());
  });

  it("spaces every_2_days and daily slots evenly", () => {
    const twoDay = computeNaturalScheduleSlots(3, "every_2_days", base);
    expect(twoDay[1]!.getTime() - twoDay[0]!.getTime()).toBe(2 * 24 * 60 * 60 * 1000);

    const daily = computeNaturalScheduleSlots(3, "daily", base);
    expect(daily[1]!.getTime() - daily[0]!.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it("spreads slots across Mon/Wed/Fri/Sun rhythm", () => {
    const spread = computeNaturalScheduleSlots(4, "spread_week", base);
    expect(spread).toHaveLength(4);
    for (const s of spread) {
      const aest = new Date(s.getTime() + 10 * 60 * 60 * 1000);
      expect([0, 1, 3, 5]).toContain(aest.getUTCDay());
    }
  });
});
