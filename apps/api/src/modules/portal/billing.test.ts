import { describe, expect, it } from "vitest";
import {
  InvoiceCreateInputSchema,
  InvoiceSchema,
  InvoiceUpdateInputSchema,
  PaymentDetailsSchema,
  PortalHomeSchema,
  PortalSettingsSchema,
  canBePaidByTransfer,
  invoiceOverdue,
  invoiceStatusBlocker,
} from "@tavelle/contracts";
import { serializeInvoice, serializeInvoiceForCustomer } from "./billing.js";
import { parsePortalSettings } from "./onboarding.js";

const row = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  orgId: "o1",
  businessId: "b1",
  clientId: "c1",
  number: "INV-0042",
  title: "Care plan, December",
  amountCents: 44000,
  gstCents: 4000,
  issuedOn: "2026-11-24",
  dueOn: "2026-12-01",
  status: "due",
  paidOn: null as string | null,
  claimedPaidAt: null as Date | null,
  claimedByName: null as string | null,
  fileId: null as string | null,
  entryId: null as string | null,
  createdByUserId: "u1",
  createdAt: new Date("2026-11-24T01:00:00Z"),
  updatedAt: new Date("2026-11-24T01:00:00Z"),
  ...over,
});

describe("adding an invoice", () => {
  const base = { number: "INV-0042", amountCents: 44000, issuedOn: "2026-11-24", dueOn: "2026-12-01" };

  it("needs a number, an amount and two real dates", () => {
    expect(InvoiceCreateInputSchema.safeParse(base).success).toBe(true);
    expect(InvoiceCreateInputSchema.safeParse({ ...base, number: " " }).success).toBe(false);
    expect(InvoiceCreateInputSchema.safeParse({ ...base, amountCents: 0 }).success).toBe(false);
    expect(InvoiceCreateInputSchema.safeParse({ ...base, amountCents: 10.5 }).success).toBe(false);
    expect(InvoiceCreateInputSchema.safeParse({ ...base, dueOn: "2026-13-40" }).success).toBe(false);
  });

  it("can't be due before it was issued", () => {
    expect(InvoiceCreateInputSchema.safeParse({ ...base, dueOn: "2026-11-23" }).success).toBe(false);
    expect(InvoiceCreateInputSchema.safeParse({ ...base, dueOn: "2026-11-24" }).success).toBe(true);
  });

  it("includes GST unless told otherwise", () => {
    expect(InvoiceCreateInputSchema.parse(base).gstIncluded).toBe(true);
  });
});

describe("settling an invoice", () => {
  it("needs the day it was paid", () => {
    expect(InvoiceUpdateInputSchema.safeParse({ status: "paid" }).success).toBe(false);
    expect(InvoiceUpdateInputSchema.safeParse({ status: "paid", paidOn: "2026-12-01" }).success).toBe(true);
    expect(InvoiceUpdateInputSchema.safeParse({ status: "due" }).success).toBe(true);
  });

  it("won't void money that has been counted", () => {
    expect(invoiceStatusBlocker("paid", "void")).toBeTruthy();
    expect(invoiceStatusBlocker("due", "void")).toBeNull();
    expect(invoiceStatusBlocker("paid", "due")).toBeNull();
    expect(invoiceStatusBlocker("due", "paid")).toBeNull();
    expect(invoiceStatusBlocker("due", "due")).toBeTruthy();
  });

  it("is overdue only while unpaid and past its day", () => {
    expect(invoiceOverdue({ status: "due", dueOn: "2026-12-01" }, "2026-12-01")).toBe(false);
    expect(invoiceOverdue({ status: "due", dueOn: "2026-12-01" }, "2026-12-02")).toBe(true);
    expect(invoiceOverdue({ status: "paid", dueOn: "2026-12-01" }, "2026-12-02")).toBe(false);
  });
});

describe("what each side sees of an invoice", () => {
  it("keeps the ledger and who added it away from the customer", () => {
    const paid = row({ status: "paid", paidOn: "2026-12-01", entryId: "e1" });
    const theirs = serializeInvoiceForCustomer(paid, []);
    expect(theirs).not.toHaveProperty("entryId");
    expect(theirs).not.toHaveProperty("clientId");
    expect(theirs).not.toHaveProperty("claimedByName");
    expect(JSON.stringify(theirs)).not.toContain("e1");
    const ours = serializeInvoice(paid, []);
    expect(ours.entryId).toBe("e1");
    expect(InvoiceSchema.safeParse(ours).success).toBe(true);
  });

  it("tells the customer when they've said it's paid", () => {
    const claimed = row({ claimedPaidAt: new Date("2026-11-30T03:00:00Z"), claimedByName: "Mia Tran" });
    expect(serializeInvoiceForCustomer(claimed, []).claimedPaidAt).toBe("2026-11-30T03:00:00.000Z");
    expect(serializeInvoice(claimed, []).claimedByName).toBe("Mia Tran");
  });

  it("fits the shape the portal home promises, with no staff-only fields", () => {
    const shape = PortalHomeSchema.shape.billing.unwrap().shape.invoices.element.shape;
    expect(Object.keys(shape)).not.toContain("entryId");
    expect(Object.keys(shape)).not.toContain("clientId");
    // A voided invoice is not a status a customer can ever be sent.
    expect(shape.status.safeParse("void").success).toBe(false);
  });
});

describe("payment details", () => {
  it("are empty until the business fills them in", () => {
    const settings = PortalSettingsSchema.parse({});
    expect(settings.payment).toEqual({ accountName: "", bsb: "", accountNumber: "", payId: "", note: "" });
    expect(settings.sections.billing).toBe(true);
    expect(canBePaidByTransfer(settings.payment)).toBe(false);
  });

  it("are enough with a PayID, or with a BSB and account number together", () => {
    const details = (over: object) => PaymentDetailsSchema.parse(over);
    expect(canBePaidByTransfer(details({ payId: "accounts@example.com" }))).toBe(true);
    expect(canBePaidByTransfer(details({ bsb: "000-000" }))).toBe(false);
    expect(canBePaidByTransfer(details({ bsb: "000-000", accountNumber: "00000000" }))).toBe(true);
  });

  it("survive being saved before billing existed", () => {
    const saved = JSON.stringify({ welcome: "Hello", sections: { requests: false } });
    const parsed = parsePortalSettings(saved);
    expect(parsed.welcome).toBe("Hello");
    expect(parsed.sections.billing).toBe(true);
    expect(parsed.payment.payId).toBe("");
  });
});
