import { describe, expect, it } from "vitest";
import {
  LeadCreateInputSchema,
  LockInInputSchema,
  PortalSettingsSchema,
  StepAnswerInputSchema,
  StepCreateInputSchema,
  agreementPreamble,
  depositFor,
  journeyStage,
  stepRuleError,
} from "@tavelle/contracts";

describe("where a customer is up to", () => {
  const facts = (over: Partial<Parameters<typeof journeyStage>[0]> = {}) => ({
    status: "active",
    lockedIn: true,
    openSteps: 0,
    activeProjects: 0,
    ...over,
  });

  it("is a lead until they are locked in", () => {
    expect(journeyStage(facts({ status: "prospect", lockedIn: false }))).toBe("lead");
    // A lead stays a lead even if staff have started preparing things for them.
    expect(journeyStage(facts({ status: "prospect", lockedIn: false, openSteps: 3 }))).toBe("lead");
  });

  it("is onboarding while they still have setup steps to do", () => {
    expect(journeyStage(facts({ openSteps: 2, activeProjects: 1 }))).toBe("onboarding");
  });

  it("is in delivery once setup is done and work is under way", () => {
    expect(journeyStage(facts({ activeProjects: 1 }))).toBe("delivery");
  });

  it("is live when nothing is open", () => {
    expect(journeyStage(facts())).toBe("live");
  });

  it("works for customers from before lock-in existed", () => {
    expect(journeyStage(facts({ lockedIn: false, activeProjects: 1 }))).toBe("delivery");
    expect(journeyStage(facts({ lockedIn: false }))).toBe("live");
  });
});

describe("taking down a lead", () => {
  it("needs only a name", () => {
    const lead = LeadCreateInputSchema.parse({ name: "  Bluegum Landscaping " });
    expect(lead.name).toBe("Bluegum Landscaping");
    expect(lead.valueCents).toBe(0);
    expect(lead.contactName).toBeNull();
    expect(LeadCreateInputSchema.safeParse({ name: " " }).success).toBe(false);
  });

  it("treats blank fields as not given", () => {
    const lead = LeadCreateInputSchema.parse({ name: "Sam", phone: "  ", email: "", wants: " ", note: "" });
    expect(lead).toMatchObject({ phone: null, email: null, wants: null, note: null });
  });

  it("checks an email address only when there is one", () => {
    expect(LeadCreateInputSchema.safeParse({ name: "Sam", email: "sam@example.com" }).success).toBe(true);
    expect(LeadCreateInputSchema.safeParse({ name: "Sam", email: "sam at example" }).success).toBe(false);
  });

  it("takes a follow-up day in the usual form", () => {
    expect(LeadCreateInputSchema.safeParse({ name: "Sam", nextFollowUp: "2026-12-01" }).success).toBe(true);
    expect(LeadCreateInputSchema.safeParse({ name: "Sam", nextFollowUp: "next week" }).success).toBe(false);
  });

  it("accepts enriched website booking fields and validates leadKind", () => {
    const parsed = LeadCreateInputSchema.parse({
      name: "Alex Smith",
      email: "alex@example.com",
      externalId: "HUS-001042",
      leadKind: "booking_request",
      tags: ["website", "phones"],
      deviceSummary: "Apple iPhone 15",
      referrer: "https://google.com",
      landingPage: "/book?device=phones",
      submittedAt: "2026-12-22T01:00:00.000Z",
    });
    expect(parsed.externalId).toBe("HUS-001042");
    expect(parsed.leadKind).toBe("booking_request");
    expect(parsed.tags).toEqual(["website", "phones"]);
    expect(LeadCreateInputSchema.safeParse({ name: "Sam", leadKind: "unknown" }).success).toBe(false);
  });
});

describe("locking in", () => {
  it("needs only the agreed price, and takes a 50% deposit unless told otherwise", () => {
    const input = LockInInputSchema.parse({ valueCents: 240000 });
    expect(input.depositPercent).toBe(50);
    expect(depositFor(input.valueCents, input.depositPercent)).toBe(120000);
    expect(LockInInputSchema.safeParse({}).success).toBe(false);
    expect(LockInInputSchema.safeParse({ valueCents: -1 }).success).toBe(false);
    expect(LockInInputSchema.safeParse({ valueCents: 1000, depositPercent: 120 }).success).toBe(false);
  });

  it("rounds a deposit to the cent, and can be nothing", () => {
    expect(depositFor(33333, 50)).toBe(16667);
    expect(depositFor(240000, 0)).toBe(0);
    expect(depositFor(0, 50)).toBe(0);
  });

  it("needs a title for an agreement, but the terms can come from a file", () => {
    const base = { valueCents: 240000 };
    expect(LockInInputSchema.safeParse({ ...base, agreement: { title: "" } }).success).toBe(false);
    expect(LockInInputSchema.safeParse({ ...base, agreement: { title: "Service agreement", fileId: "f1" } }).success).toBe(true);
    expect(LockInInputSchema.safeParse({ ...base, agreement: null }).success).toBe(true);
  });

  it("states the money once, plainly, at the top of the agreement", () => {
    expect(agreementPreamble("$2,400", "$1,200", 50)).toBe(
      "Agreed price: $2,400 including GST. A 50% deposit of $1,200 is due before work starts.",
    );
    expect(agreementPreamble("$2,400", "$0", 0)).toBe("Agreed price: $2,400 including GST.");
  });

  it("remembers a standard agreement in the portal settings, empty until one is saved", () => {
    expect(PortalSettingsSchema.parse({}).agreement).toEqual({ title: "", terms: "" });
    const saved = PortalSettingsSchema.parse({ agreement: { title: "Service agreement", terms: "Thirty days notice." } });
    expect(saved.agreement.terms).toBe("Thirty days notice.");
  });
});

describe("a step that asks the customer a question", () => {
  it("can only be asked of the customer, and only where they can see it", () => {
    const rule = (step: Parameters<typeof stepRuleError>[0]) => stepRuleError(step);
    expect(rule({ kind: "answer", assignee: "customer", customerVisible: true })).toBeNull();
    expect(rule({ kind: "answer", assignee: "business", customerVisible: true })).toBeTruthy();
    expect(rule({ kind: "answer", assignee: "customer", customerVisible: false })).toBeTruthy();
  });

  it("needs something written, and keeps it to a sensible length", () => {
    expect(StepAnswerInputSchema.safeParse({ answer: "  " }).success).toBe(false);
    expect(StepAnswerInputSchema.parse({ answer: "  Mon to Fri, 7 to 4  " }).answer).toBe("Mon to Fri, 7 to 4");
    expect(StepAnswerInputSchema.safeParse({ answer: "x".repeat(2001) }).success).toBe(false);
  });

  it("is a kind of step a checklist template can hold", () => {
    expect(
      StepCreateInputSchema.safeParse({ title: "What are your opening hours?", assignee: "customer", kind: "answer" })
        .success,
    ).toBe(true);
    expect(StepCreateInputSchema.safeParse({ title: "Hours", kind: "essay" }).success).toBe(false);
  });
});
