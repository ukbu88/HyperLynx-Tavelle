import { describe, expect, it } from "vitest";
import {
  MessageSendInputSchema,
  MessageUpdateInputSchema,
  PortalHomeSchema,
  messageTitle,
  unansweredCount,
} from "@tavelle/contracts";
import { serializeMessage, serializeMessageForCustomer } from "./messages.js";

const base = {
  id: "m1",
  orgId: "o1",
  businessId: "b1",
  clientId: "c1",
  authorKind: "customer",
  authorUserId: "u1",
  authorName: "Mia Tran",
  body: "Can we add online booking?",
  fileId: null as string | null,
  aboutKind: null as string | null,
  aboutId: null as string | null,
  aboutLabel: null as string | null,
  requestStatus: null as string | null,
  linkedKind: null as string | null,
  linkedId: null as string | null,
  seenAt: null as Date | null,
  nudgedAt: null as Date | null,
  createdAt: new Date("2026-11-27T01:00:00Z"),
};

const file = (over: Partial<{ uploadedByKind: string; sharedWithCustomer: boolean }> = {}) => ({
  id: "f1",
  orgId: "o1",
  businessId: "b1",
  clientId: "c1",
  stepId: null,
  projectId: null,
  name: "quote.pdf",
  contentType: "application/pdf",
  size: 1200,
  r2Key: "k",
  uploadedByKind: "staff",
  uploadedByUserId: "u2",
  sharedWithCustomer: true,
  sha256: null,
  createdAt: new Date("2026-11-27T00:00:00Z"),
  ...over,
});

describe("sending a message", () => {
  it("needs words or a file", () => {
    expect(MessageSendInputSchema.safeParse({ body: "   " }).success).toBe(false);
    expect(MessageSendInputSchema.safeParse({}).success).toBe(false);
    expect(MessageSendInputSchema.safeParse({ body: "Hello" }).success).toBe(true);
    expect(MessageSendInputSchema.safeParse({ fileId: "f1" }).success).toBe(true);
  });

  it("only points at a project or something sent to approve", () => {
    const about = (kind: string) =>
      MessageSendInputSchema.safeParse({ body: "About this", about: { kind, id: "x" } }).success;
    expect(about("project")).toBe(true);
    expect(about("signoff")).toBe(true);
    expect(about("invoice")).toBe(false);
  });

  it("keeps a change request to the three states a customer reads", () => {
    for (const requestStatus of ["open", "in_progress", "done", null]) {
      expect(MessageUpdateInputSchema.safeParse({ requestStatus }).success).toBe(true);
    }
    expect(MessageUpdateInputSchema.safeParse({ requestStatus: "closed" }).success).toBe(false);
  });
});

describe("what each side sees of a message", () => {
  it("never tells the customer what staff turned it into", () => {
    const row = { ...base, linkedKind: "opportunity", linkedId: "opp1", requestStatus: "in_progress" };
    const theirs = serializeMessageForCustomer(row, []);
    expect(theirs).not.toHaveProperty("linked");
    expect(theirs).not.toHaveProperty("clientId");
    expect(theirs.requestStatus).toBe("in_progress");
    expect(serializeMessage(row, []).linked).toEqual({ kind: "opportunity", id: "opp1" });
  });

  it("leaves off a file the customer can no longer see", () => {
    const row = { ...base, authorKind: "staff", fileId: "f1" };
    const hidden = file({ sharedWithCustomer: false });
    expect(serializeMessageForCustomer(row, [hidden]).file).toBeNull();
    expect(serializeMessage(row, [hidden]).file).toEqual({ id: "f1", name: "quote.pdf", size: 1200 });
    expect(serializeMessageForCustomer(row, [file()]).file).toEqual({ id: "f1", name: "quote.pdf", size: 1200 });
  });

  it("carries what the message is about", () => {
    const row = { ...base, aboutKind: "project", aboutId: "p1", aboutLabel: "Website rebuild" };
    expect(serializeMessageForCustomer(row, []).about).toEqual({
      kind: "project",
      id: "p1",
      label: "Website rebuild",
    });
  });

  it("fits the shape the portal home promises", () => {
    const home = {
      business: { name: "Dispatch Sites" },
      customer: { name: "Harbourline Plumbing" },
      welcome: "",
      onboarding: null,
      projects: null,
      approvals: null,
      updates: null,
      messages: [serializeMessageForCustomer(base, [])],
      billing: null,
      meetings: [],
      happenings: [],
      documents: null,
      contacts: null,
    };
    expect(PortalHomeSchema.safeParse(home).success).toBe(true);
  });
});

describe("working out who is waiting on whom", () => {
  const from = (...kinds: Array<"customer" | "staff">) => kinds.map((k) => ({ from: k }));

  it("counts the customer's messages since the business last wrote", () => {
    expect(unansweredCount(from())).toBe(0);
    expect(unansweredCount(from("customer"))).toBe(1);
    expect(unansweredCount(from("customer", "staff"))).toBe(0);
    expect(unansweredCount(from("staff", "customer", "customer"))).toBe(2);
  });
});

describe("turning a message into a title", () => {
  it("uses the first line that says something", () => {
    expect(messageTitle("\n  Add online booking\nand a quote form")).toBe("Add online booking");
  });

  it("cuts a long line at a word and marks the cut", () => {
    const long = "Can we also add an online booking system to the website so that customers can pick a time themselves";
    const title = messageTitle(long, 40);
    expect(title.length).toBeLessThanOrEqual(40);
    expect(title.endsWith("…")).toBe(true);
    expect(long.startsWith(title.slice(0, -1))).toBe(true);
  });

  it("is empty for a message that was only a file", () => {
    expect(messageTitle("")).toBe("");
  });
});
