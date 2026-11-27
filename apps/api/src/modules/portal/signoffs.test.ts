import { describe, expect, it } from "vitest";
import {
  MAX_FILES_PER_CUSTOMER,
  MAX_UPLOAD_BYTES,
  PortalHomeSchema,
  PortalSettingsSchema,
  SignoffCreateInputSchema,
  signoffResponseError,
} from "@tavelle/contracts";
import { customerCanSeeFile, looseUploadBlocker, parsePortalSettings } from "./onboarding.js";
import { serializeSignoff, serializeSignoffForCustomer } from "./signoffs.js";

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
    expect(looseUploadBlocker({ size: 2048 }, 0)).toBeNull();
    expect(looseUploadBlocker({ size: 0 }, 0)).toBeTruthy();
    expect(looseUploadBlocker({ size: MAX_UPLOAD_BYTES + 1 }, 0)).toBeTruthy();
    expect(looseUploadBlocker({ size: 1 }, MAX_FILES_PER_CUSTOMER)).toBeTruthy();
  });
});
