import { z } from "zod";

/**
 * Finances: a ledger of money that came in and went out, plus recurring items
 * (retainers, bills) that are recorded when they fall due. A management view,
 * not accounting software. AUD only; amounts are whole cents including GST.
 */
export const FinanceOps = {
  listEntries: "finance.entries.list",
  createEntry: "finance.entries.create",
  updateEntry: "finance.entries.update",
  removeEntry: "finance.entries.remove",
  listRecurring: "finance.recurring.list",
  createRecurring: "finance.recurring.create",
  updateRecurring: "finance.recurring.update",
  removeRecurring: "finance.recurring.remove",
  recordRecurring: "finance.recurring.record",
  summary: "finance.summary",
} as const;

export const DirectionSchema = z.enum(["in", "out"]);
export type Direction = z.infer<typeof DirectionSchema>;

export const FrequencySchema = z.enum(["weekly", "fortnightly", "monthly", "quarterly", "yearly"]);
export type Frequency = z.infer<typeof FrequencySchema>;

export const FREQUENCY_LABEL: Record<Frequency, string> = {
  weekly: "Every week",
  fortnightly: "Every 2 weeks",
  monthly: "Every month",
  quarterly: "Every 3 months",
  yearly: "Every year",
};

/** Suggestions only: any category can be typed. */
export const DEFAULT_CATEGORIES: Record<Direction, readonly string[]> = {
  in: ["Project work", "Retainers", "Hosting and care plans", "Other income"],
  out: ["Software", "Hosting and domains", "Contractors", "Advertising", "Fees and charges", "Other costs"],
};

/** A calendar day, YYYY-MM-DD. */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "That date doesn’t exist");

/** Whole cents, AUD. An entry has to be for something. */
const cents = z.number().int().min(1, "Enter an amount").max(100_000_000_00);
const category = z.string().trim().min(1).max(60);

export const FinanceEntrySchema = z.object({
  id: z.string(),
  date: z.string(),
  direction: DirectionSchema,
  amountCents: z.number(),
  gstCents: z.number(),
  category: z.string(),
  description: z.string(),
  clientId: z.string().nullable(),
  customerName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  recurringId: z.string().nullable(),
  createdAt: z.string(),
});
export type FinanceEntry = z.infer<typeof FinanceEntrySchema>;

export const FinanceEntryCreateInputSchema = z.object({
  date: day,
  direction: DirectionSchema,
  amountCents: cents,
  /** Whether the amount includes GST. The GST part is worked out from it. */
  gstIncluded: z.boolean().default(true),
  category,
  description: z.string().trim().max(300).default(""),
  customerId: z.string().min(1).nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
});
export type FinanceEntryCreateInput = z.infer<typeof FinanceEntryCreateInputSchema>;

export const FinanceEntryUpdateInputSchema = z.object({
  date: day.optional(),
  direction: DirectionSchema.optional(),
  amountCents: cents.optional(),
  gstIncluded: z.boolean().optional(),
  category: category.optional(),
  description: z.string().trim().max(300).optional(),
  customerId: z.string().min(1).nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
});
export type FinanceEntryUpdateInput = z.infer<typeof FinanceEntryUpdateInputSchema>;

export const RecurringSchema = z.object({
  id: z.string(),
  name: z.string(),
  direction: DirectionSchema,
  amountCents: z.number(),
  gstIncluded: z.boolean(),
  category: z.string(),
  frequency: FrequencySchema,
  nextDue: z.string(),
  clientId: z.string().nullable(),
  customerName: z.string().nullable(),
  active: z.boolean(),
});
export type Recurring = z.infer<typeof RecurringSchema>;

export const RecurringCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  direction: DirectionSchema,
  amountCents: cents,
  gstIncluded: z.boolean().default(true),
  category,
  frequency: FrequencySchema,
  nextDue: day,
  customerId: z.string().min(1).nullable().optional(),
});
export type RecurringCreateInput = z.infer<typeof RecurringCreateInputSchema>;

export const RecurringUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  direction: DirectionSchema.optional(),
  amountCents: cents.optional(),
  gstIncluded: z.boolean().optional(),
  category: category.optional(),
  frequency: FrequencySchema.optional(),
  nextDue: day.optional(),
  customerId: z.string().min(1).nullable().optional(),
  active: z.boolean().optional(),
});
export type RecurringUpdateInput = z.infer<typeof RecurringUpdateInputSchema>;

/** Recording a recurring item: the day it happened and what it actually came to. */
export const RecurringRecordInputSchema = z.object({
  date: day,
  amountCents: cents.optional(),
});

export const FinanceSummarySchema = z.object({
  /** Oldest first, one per calendar month, including months with nothing in them. */
  months: z.array(
    z.object({
      month: z.string(),
      inCents: z.number(),
      outCents: z.number(),
      /** The part of outCents that was recorded from a recurring item. */
      recurringOutCents: z.number(),
    }),
  ),
  thisMonth: z.object({ inCents: z.number(), outCents: z.number() }),
  /** The BAS quarter the given day falls in. */
  gst: z.object({
    label: z.string(),
    from: z.string(),
    to: z.string(),
    collectedCents: z.number(),
    paidCents: z.number(),
  }),
  /** Active recurring items, evened out to a month. */
  recurring: z.object({ monthlyInCents: z.number(), monthlyOutCents: z.number() }),
  /** Active recurring items that are overdue or fall due in the next 14 days. */
  due: z.array(RecurringSchema),
});
export type FinanceSummary = z.infer<typeof FinanceSummarySchema>;

/* ——— Rules shared by the API and the app ——— */

/** The GST inside a GST-inclusive amount: one eleventh, to the nearest cent. */
export function gstPortion(amountCents: number, gstIncluded: boolean): number {
  return gstIncluded ? Math.round(amountCents / 11) : 0;
}

function parts(date: string) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return { y, m, d };
}

function iso(y: number, m: number, d: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(m)}-${pad(d)}`;
}

function daysIn(y: number, m: number) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(date: string, days: number): string {
  const { y, m, d } = parts(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Moves a date on by whole months, landing on the last day when the month is shorter. */
export function addMonths(date: string, months: number): string {
  const { y, m, d } = parts(date);
  const index = y * 12 + (m - 1) + months;
  const ny = Math.floor(index / 12);
  const nm = (index % 12) + 1;
  return iso(ny, nm, Math.min(d, daysIn(ny, nm)));
}

/** When a recurring item is next due after the given due date. */
export function nextDueAfter(date: string, frequency: Frequency): string {
  switch (frequency) {
    case "weekly":
      return addDays(date, 7);
    case "fortnightly":
      return addDays(date, 14);
    case "monthly":
      return addMonths(date, 1);
    case "quarterly":
      return addMonths(date, 3);
    case "yearly":
      return addMonths(date, 12);
  }
}

/** What a recurring amount comes to per month, on average. */
export function monthlyEquivalentCents(amountCents: number, frequency: Frequency): number {
  switch (frequency) {
    case "weekly":
      return Math.round((amountCents * 52) / 12);
    case "fortnightly":
      return Math.round((amountCents * 26) / 12);
    case "monthly":
      return amountCents;
    case "quarterly":
      return Math.round(amountCents / 3);
    case "yearly":
      return Math.round(amountCents / 12);
  }
}

/** "2026-11" for a day in November 2026. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** First and last day of a "YYYY-MM" month. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { from: iso(y, m, 1), to: iso(y, m, daysIn(y, m)) };
}

/** The `count` months ending with the month of `date`, oldest first. */
export function lastMonths(date: string, count: number): string[] {
  const first = addMonths(`${monthOf(date)}-01`, -(count - 1));
  return Array.from({ length: count }, (_, i) => monthOf(addMonths(first, i)));
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The Australian BAS quarter a day falls in: Jan–Mar, Apr–Jun, Jul–Sep or Oct–Dec. */
export function basQuarter(date: string): { label: string; from: string; to: string } {
  const { y, m } = parts(date);
  const start = m - ((m - 1) % 3);
  const end = start + 2;
  return {
    label: `${MONTH_NAMES[start - 1]} to ${MONTH_NAMES[end - 1]} ${y}`,
    from: iso(y, start, 1),
    to: iso(y, end, daysIn(y, end)),
  };
}
