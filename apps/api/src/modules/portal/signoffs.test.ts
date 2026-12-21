import { describe, expect, it } from "vitest";
import {
  MAX_FILES_PER_CUSTOMER,
  MAX_UPLOAD_BYTES,
  PortalHomeSchema,
  PortalSettingsSchema,
  SignoffCreateInputSchema,
  SignoffSchema,
  quoteExpired,
  quoteTotals,
  signoffResponseError,
} from "@tavelle/contracts";
import { customerCanSeeFile, looseUploadBlocker, parsePortalSettings } from "./onboarding.js";
import {
  parseQuoteItems,
  quoteView,
  replacedIds,
  serializeSignoff,
  serializeSignoffForCustomer,
} from "./signoffs.js";

const pendingApproval = { kind: "approval", status: "pending" };
const pendingSignature = { kind: "signature", status: "pending" };

describe("sending something to approve or sign", () => {
  it("accepts an approval with just a title", () => {
    expect(SignoffCreateInputSchema.safeParse({ kind: "approval", title: "Homepage design" }).success).toBe(true);
  });

  it("refuses a signature with nothing to sign", () => {
    expect(SignoffCreateInputSchema.safeParse({ kind: "signature", title: "Service agreement" }).success).toBe(false);
    expect(
      SignoffCreateInputSchema.safeParse({ kind: "signature", title: "Service agreement", fileId: "f1" }).success,
    ).toBe(true);
    expect(
      SignoffCreateInputSchema.safeParse({ kind: "signature", title: "Terms", body: "You agree to pay monthly." }).success,
    ).toBe(true);
  });

  it("only takes web links", () => {
    const withLink = (linkUrl: string) =>
      SignoffCreateInputSchema.safeParse({ kind: "approval", title: "Preview", linkUrl }).success;
    expect(withLink("https://preview.example.com/home")).toBe(true);
    expect(withLink("javascript:alert(1)")).toBe(false);
    expect(withLink("not a link")).toBe(false);
  });
});

describe("a customer's answer", () => {
  it("approves a plain approval without a name", () => {
    expect(signoffResponseError(pendingApproval, { decision: "approve" })).toBeNull();
  });

  it("needs a typed name and explicit agreement to sign", () => {
    expect(signoffResponseError(pendingSignature, { decision: "approve" })).toBeTruthy();
    expect(
      signoffResponseError(pendingSignature, { decision: "approve", signedName: "Mia Tran" }),
    ).toBeTruthy();
    expect(
      signoffResponseError(pendingSignature, { decision: "approve", signedName: "M", agree: true }),
    ).toBeTruthy();
    expect(
      signoffResponseError(pendingSignature, { decision: "approve", signedName: "Mia Tran", agree: true }),
    ).toBeNull();
  });

  it("needs a reason to ask for changes", () => {
    expect(signoffResponseError(pendingApproval, { decision: "changes" })).toBeTruthy();
    expect(signoffResponseError(pendingApproval, { decision: "changes", note: "Swap the photo" })).toBeNull();
  });

  it("can only be given once", () => {
    for (const status of ["approved", "changes_requested", "withdrawn"]) {
      expect(signoffResponseError({ kind: "approval", status }, { decision: "approve" })).toBeTruthy();
    }
  });
});

describe("what a customer can see", () => {
  it("opens their own files and shared staff files, never private staff files", () => {
    expect(customerCanSeeFile({ uploadedByKind: "customer", sharedWithCustomer: false })).toBe(true);
    expect(customerCanSeeFile({ uploadedByKind: "staff", sharedWithCustomer: true })).toBe(true);
    expect(customerCanSeeFile({ uploadedByKind: "staff", sharedWithCustomer: false })).toBe(false);
  });

  it("never carries the signer's IP address or the file hash", () => {
    const now = new Date();
    const row = {
      id: "s1",
      orgId: "o1",
      businessId: "b1",
      clientId: "c1",
      kind: "signature",
      title: "Service agreement",
      body: null,
      linkUrl: null,
      fileId: null,
      status: "approved",
      requestedByUserId: "u1",
      responseNote: null,
      respondedByName: "Mia Tran",
      respondedByUserId: "u2",
      respondedAt: now,
      signedName: "Mia Tran",
      signedIp: "203.0.113.9",
      signedUserAgent: "test",
      signedFileSha256: "abc",
      quoteItems: null,
      gstIncluded: true,
      validUntil: null,
      opportunityId: null,
      startProject: false,
      projectId: null,
      previousId: null,
      version: 1,
      publicToken: null,
      agreementRef: null,
      agreementData: null,
      createdAt: now,
      updatedAt: now,
    };
    const forCustomer = serializeSignoffForCustomer(row, []);
    expect(Object.keys(forCustomer)).not.toContain("signedIp");
    expect(Object.keys(forCustomer)).not.toContain("signedFileSha256");
    expect(JSON.stringify(forCustomer)).not.toContain("203.0.113.9");
    // Staff keep the full record.
    expect(serializeSignoff(row, []).signedIp).toBe("203.0.113.9");
    const shape = PortalHomeSchema.shape.approvals.unwrap().element.shape;
    expect(Object.keys(shape)).not.toContain("signedIp");
  });

  it("shows approvals by default, including for settings saved before they existed", () => {
    expect(PortalSettingsSchema.parse({}).sections.approvals).toBe(true);
    const saved = JSON.stringify({ sections: { requests: false, documents: true } });
    expect(parsePortalSettings(saved).sections).toMatchObject({ approvals: true, requests: false });
  });
});

describe("files sent outside the checklist", () => {
  it("accepts a normal file and rejects empty, oversized and too many", () => {
    expect(looseUploadBlocker({ size: 2048, name: "brief.pdf" }, 0)).toBeNull();
    expect(looseUploadBlocker({ size: 0, name: "brief.pdf" }, 0)).toBeTruthy();
    expect(looseUploadBlocker({ size: MAX_UPLOAD_BYTES + 1, name: "brief.pdf" }, 0)).toBeTruthy();
    expect(looseUploadBlocker({ size: 1, name: "brief.pdf" }, MAX_FILES_PER_CUSTOMER)).toBeTruthy();
  });
});

describe("quotes", () => {
  const items = [
    { description: "Online booking system", amountCents: 110000 },
    { description: "Set-up and training", amountCents: 22000 },
  ];
  const quoteRow = (over: Record<string, unknown> = {}) => ({
    id: "q1",
    orgId: "o1",
    businessId: "b1",
    clientId: "c1",
    kind: "quote",
    title: "Online booking",
    body: "Booking page, calendar sync and reminders.",
    linkUrl: null,
    fileId: null,
    status: "pending",
    requestedByUserId: "u1",
    responseNote: null,
    respondedByName: null,
    respondedByUserId: null,
    respondedAt: null,
    signedName: null,
    signedIp: null,
    signedUserAgent: null,
    signedFileSha256: null,
    quoteItems: JSON.stringify(items),
    gstIncluded: true,
    validUntil: "2026-12-12" as string | null,
    opportunityId: "opp1" as string | null,
    startProject: true,
    projectId: null as string | null,
    previousId: null as string | null,
    version: 1,
    publicToken: null as string | null,
    agreementRef: null as string | null,
    agreementData: null as string | null,
    createdAt: new Date("2026-11-27T01:00:00Z"),
    updatedAt: new Date("2026-11-27T01:00:00Z"),
    ...over,
  });

  it("needs at least one priced line, and only a quote may have them", () => {
    const send = (extra: object) =>
      SignoffCreateInputSchema.safeParse({ kind: "quote", title: "Online booking", ...extra }).success;
    expect(send({})).toBe(false);
    expect(send({ items: [] })).toBe(false);
    expect(send({ items })).toBe(true);
    expect(send({ items: [{ description: "Free", amountCents: 0 }] })).toBe(true);
    expect(send({ items: [{ description: "Bad", amountCents: -1 }] })).toBe(false);
    expect(send({ items: [{ description: "Bad", amountCents: 10.5 }] })).toBe(false);
    expect(send({ items, validUntil: "12 Dec" })).toBe(false);
    expect(
      SignoffCreateInputSchema.safeParse({ kind: "approval", title: "Homepage", items }).success,
    ).toBe(false);
  });

  it("adds up with GST inside the prices, or on top of them", () => {
    expect(quoteTotals(items, true)).toEqual({
      subtotalCents: 120000,
      gstCents: 12000,
      totalCents: 132000,
    });
    expect(quoteTotals(items, false)).toEqual({
      subtotalCents: 132000,
      gstCents: 13200,
      totalCents: 145200,
    });
    expect(quoteTotals([], true).totalCents).toBe(0);
  });

  it("runs out the day after its last day, and never if it has none", () => {
    expect(quoteExpired("2026-12-12", "2026-12-12")).toBe(false);
    expect(quoteExpired("2026-12-12", "2026-12-13")).toBe(true);
    expect(quoteExpired(null, "2030-01-01")).toBe(false);
  });

  it("takes a typed name and a tick to accept, like a signature", () => {
    const open = { kind: "quote", status: "pending", validUntil: "2026-12-12" };
    expect(signoffResponseError(open, { decision: "approve" }, "2026-12-01")).toBeTruthy();
    expect(
      signoffResponseError(open, { decision: "approve", signedName: "Mia Tran" }, "2026-12-01"),
    ).toBeTruthy();
    expect(
      signoffResponseError(open, { decision: "approve", signedName: "Mia Tran", agree: true }, "2026-12-01"),
    ).toBeNull();
  });

  it("can't be accepted once it has run out, but changes can still be asked for", () => {
    const open = { kind: "quote", status: "pending", validUntil: "2026-12-12" };
    const yes = { decision: "approve" as const, signedName: "Mia Tran", agree: true };
    expect(signoffResponseError(open, yes, "2026-12-13")).toBeTruthy();
    expect(signoffResponseError(open, { decision: "changes", note: "Can it be cheaper?" }, "2026-12-13")).toBeNull();
  });

  it("shows the customer the price but not the opportunity or project behind it", () => {
    const row = quoteRow();
    const theirs = serializeSignoffForCustomer(row, [], "2026-12-01");
    expect(theirs.quote).toMatchObject({ totalCents: 132000, gstCents: 12000, expired: false });
    expect(theirs.quote?.items).toHaveLength(2);
    expect(JSON.stringify(theirs)).not.toContain("opp1");
    expect(theirs.quote).not.toHaveProperty("startProject");
    const ours = serializeSignoff(row, [], "2026-12-01");
    expect(ours.quote).toMatchObject({ opportunityId: "opp1", startProject: true, projectId: null });
    expect(SignoffSchema.safeParse(ours).success).toBe(true);
    const shape = PortalHomeSchema.shape.approvals.unwrap().element.shape.quote.unwrap().shape;
    expect(Object.keys(shape)).not.toContain("opportunityId");
  });

  it("marks an open quote as run out, and leaves an accepted one alone", () => {
    expect(quoteView(quoteRow(), "2026-12-13")?.expired).toBe(true);
    expect(quoteView(quoteRow({ status: "approved" }), "2026-12-13")?.expired).toBe(false);
    expect(quoteView(quoteRow({ kind: "approval" }), "2026-12-13")).toBeNull();
  });

  it("reads stored lines safely", () => {
    expect(parseQuoteItems(null)).toEqual([]);
    expect(parseQuoteItems("{not json")).toEqual([]);
    expect(parseQuoteItems(JSON.stringify([{ description: "A", amountCents: 100 }, { nope: true }]))).toEqual([
      { description: "A", amountCents: 100 },
    ]);
  });
});

describe("new versions", () => {
  const rows = [
    { id: "v1", previousId: null, status: "changes_requested" },
    { id: "v2", previousId: "v1", status: "changes_requested" },
    { id: "v3", previousId: "v2", status: "pending" },
    { id: "other", previousId: null, status: "approved" },
  ];

  it("marks everything that has had a newer version sent since", () => {
    expect([...replacedIds(rows)].sort()).toEqual(["v1", "v2"]);
  });

  it("doesn't count a version that was withdrawn as replacing anything", () => {
    const withdrawn = [
      { id: "v1", previousId: null, status: "changes_requested" },
      { id: "v2", previousId: "v1", status: "withdrawn" },
    ];
    expect(replacedIds(withdrawn).size).toBe(0);
  });

  it("accepts the earlier version's id when sending, and nothing else odd", () => {
    expect(
      SignoffCreateInputSchema.safeParse({ kind: "approval", title: "Homepage design", previousId: "v1" }).success,
    ).toBe(true);
    expect(
      SignoffCreateInputSchema.safeParse({ kind: "approval", title: "Homepage design", previousId: "" }).success,
    ).toBe(false);
  });
});
