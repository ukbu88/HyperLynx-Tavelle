import { z } from "zod";
import { FrequencySchema } from "./finance.js";

/**
 * Billing: what a customer is on, what they owe, and how to pay it.
 * Invoices are made in the business's own accounting tool; Tavelle holds the
 * copy the customer sees. AUD only; amounts are whole cents including GST.
 */

export const InvoiceOps = {
  list: "invoices.list",
  add: "invoices.add",
  markPaid: "invoices.markPaid",
  markDue: "invoices.markDue",
  void: "invoices.void",
  remove: "invoices.remove",
  customerSaysPaid: "invoices.customerSaysPaid",
} as const;

export const InvoiceStatusSchema = z.enum(["due", "paid", "void"]);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

/** A calendar day, YYYY-MM-DD. */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "That date doesn’t exist");

const InvoiceFileSchema = z.object({ id: z.string(), name: z.string(), size: z.number() });

/** What the customer sees. A voided invoice is never sent to them. */
export const PortalInvoiceSchema = z.object({
  id: z.string(),
  number: z.string(),
  title: z.string(),
  amountCents: z.number(),
  gstCents: z.number(),
  issuedOn: z.string(),
  dueOn: z.string(),
  status: z.enum(["due", "paid"]),
  paidOn: z.string().nullable(),
  /** When someone on the account said it had been paid, if they have. */
  claimedPaidAt: z.string().nullable(),
  file: InvoiceFileSchema.nullable(),
  /** When it was added to the portal. */
  addedAt: z.string(),
});
export type PortalInvoice = z.infer<typeof PortalInvoiceSchema>;

/** The staff view. */
export const InvoiceSchema = PortalInvoiceSchema.extend({
  clientId: z.string(),
  status: InvoiceStatusSchema,
  claimedByName: z.string().nullable(),
  /** The ledger entry made when it was marked paid. */
  entryId: z.string().nullable(),
  createdAt: z.string(),
});
export type Invoice = z.infer<typeof InvoiceSchema>;

export const InvoiceCreateInputSchema = z
  .object({
    /** The number on the invoice itself, so a payment reference matches. */
    number: z.string().trim().min(1, "Enter the invoice number").max(40),
    title: z.string().trim().max(200).default(""),
    amountCents: z.number().int().min(1, "Enter an amount").max(100_000_000_00),
    gstIncluded: z.boolean().default(true),
    issuedOn: day,
    dueOn: day,
    /** One of this customer's files: the invoice PDF. */
    fileId: z.string().min(1).nullable().optional(),
  })
  .refine((v) => v.dueOn >= v.issuedOn, {
    message: "The due date can’t be before the invoice date.",
    path: ["dueOn"],
  });
export type InvoiceCreateInput = z.infer<typeof InvoiceCreateInputSchema>;

export const InvoiceUpdateInputSchema = z
  .object({
    status: InvoiceStatusSchema,
    /** The day the money arrived. Needed to mark it paid. */
    paidOn: day.optional(),
    /** Also add the payment to the Finances ledger as money in. */
    recordInFinances: z.boolean().optional(),
    category: z.string().trim().min(1).max(60).optional(),
  })
  .refine((v) => v.status !== "paid" || Boolean(v.paidOn), {
    message: "Say which day it was paid.",
    path: ["paidOn"],
  });
export type InvoiceUpdateInput = z.infer<typeof InvoiceUpdateInputSchema>;

/** Where a customer sends a bank transfer. Shown on every unpaid invoice. */
export const PaymentDetailsSchema = z.object({
  accountName: z.string().trim().max(120).default(""),
  bsb: z.string().trim().max(12).default(""),
  accountNumber: z.string().trim().max(24).default(""),
  payId: z.string().trim().max(120).default(""),
  /** Anything else they should know, such as what to put as the reference. */
  note: z.string().trim().max(300).default(""),
});
export type PaymentDetails = z.infer<typeof PaymentDetailsSchema>;

export const NO_PAYMENT_DETAILS: PaymentDetails = {
  accountName: "",
  bsb: "",
  accountNumber: "",
  payId: "",
  note: "",
};

/** Whether there is enough for someone to actually send money. */
export function canBePaidByTransfer(p: PaymentDetails): boolean {
  return Boolean(p.payId || (p.bsb && p.accountNumber));
}

/** Something the customer pays on a schedule. */
const PlanItemSchema = z.object({
  name: z.string(),
  amountCents: z.number(),
  frequency: FrequencySchema,
  nextDue: z.string(),
});

export const PortalBillingSchema = z.object({
  plan: z.array(PlanItemSchema),
  invoices: z.array(PortalInvoiceSchema),
  payment: PaymentDetailsSchema,
  /** What is still unpaid, added up. */
  owingCents: z.number(),
});
export type PortalBilling = z.infer<typeof PortalBillingSchema>;

/** Unpaid and past its due day. `today` is YYYY-MM-DD. */
export function invoiceOverdue(invoice: { status: string; dueOn: string }, today: string) {
  return invoice.status === "due" && invoice.dueOn < today;
}

/**
 * Why an invoice can't move to a new status, or null when it can.
 * Paid money has been counted, so a paid invoice has to be un-marked before it
 * can be voided.
 */
export function invoiceStatusBlocker(current: string, next: InvoiceStatus): string | null {
  if (current === next) return "It is already marked that way.";
  if (current === "paid" && next === "void") return "Mark it as not paid first.";
  return null;
}
