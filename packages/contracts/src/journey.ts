import { z } from "zod";
import { ProjectEndingSchema } from "./projects.js";

/**
 * A customer's path from first contact to ongoing work, and the two moments
 * staff drive by hand: taking down a new lead, and locking one in.
 *
 * A lead is private to the business. The customer only meets Tavelle when they
 * are locked in: that one action starts their onboarding.
 */

export const JourneyOps = {
  addLead: "leads.add",
  lockIn: "customers.lockIn",
  depositDone: "customers.depositDone",
} as const;

export const JourneyStageSchema = z.enum(["lead", "onboarding", "delivery", "live"]);
export type JourneyStage = z.infer<typeof JourneyStageSchema>;

export const JOURNEY_STAGES: ReadonlyArray<{ key: JourneyStage; label: string }> = [
  { key: "lead", label: "Lead" },
  { key: "onboarding", label: "Onboarding" },
  { key: "delivery", label: "In delivery" },
  { key: "live", label: "Live" },
];

/**
 * Where a customer is up to, worked out from what is actually true of them
 * rather than from a label someone has to remember to change.
 */
export function journeyStage(facts: {
  status: string;
  lockedIn: boolean;
  /** Setup steps the customer can see that are still open. */
  openSteps: number;
  /** Projects that are neither finished nor on hold. */
  activeProjects: number;
}): JourneyStage {
  if (!facts.lockedIn && facts.status === "prospect") return "lead";
  if (facts.openSteps > 0) return "onboarding";
  if (facts.activeProjects > 0) return "delivery";
  return "live";
}

export const CustomerJourneySchema = z.object({
  stage: JourneyStageSchema,
  lockedInAt: z.string().nullable(),
  /** The deposit due at lock-in. Null when there was none, or to someone who can't see money. */
  deposit: z.object({ cents: z.number(), handled: z.boolean() }).nullable(),
  /** How their most recently finished work ended: handed over, or still managed. */
  ending: ProjectEndingSchema.nullable(),
  /** Finished jobs with a balance still to invoice. Empty to someone who can't see money. */
  finalInvoices: z.array(
    z.object({ projectId: z.string(), projectName: z.string(), balanceCents: z.number() }),
  ),
});
export type CustomerJourney = z.infer<typeof CustomerJourneySchema>;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01");
const cents = z.number().int().min(0).max(100_000_000_00);

function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));
}

/** Kind of inbound website lead. Keeps ordinary enquiries distinguishable from bookings. */
export const LeadKindSchema = z.enum(["enquiry", "booking_request", "confirmed_booking"]);
export type LeadKind = z.infer<typeof LeadKindSchema>;

/** Everything worth writing down straight after a call, in one go. */
export const LeadCreateInputSchema = z.object({
  /** The business, or the person if there is no business name yet. */
  name: z.string().trim().min(1, "Enter a name").max(200),
  contactName: optionalText(200),
  phone: optionalText(40),
  email: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "That email doesn’t look right"),
  /** What they are after. Becomes the opportunity. */
  wants: optionalText(160),
  valueCents: cents.default(0),
  nextFollowUp: day.nullable().optional(),
  source: optionalText(120),
  note: optionalText(4000),
  /** Optional stable external key (e.g. HUS-001042) for idempotent website webhook delivery. */
  externalId: optionalText(120),
  /** Distinguishes booking requests from general enquiries and confirmed bookings. */
  leadKind: LeadKindSchema.optional(),
  /** Optional short tags to apply to the created customer record. */
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  /** Short summary of the device/subject (e.g. "Apple iPhone 15"). */
  deviceSummary: optionalText(200),
  /** Referral URL or source recorded on the website submission. */
  referrer: optionalText(500),
  /** Landing page path/URL recorded on the website submission. */
  landingPage: optionalText(500),
  /** ISO timestamp when the lead was submitted on the external website. */
  submittedAt: optionalText(60),
  /** Optional explicit first-party OCP attribution snapshot (zero fingerprinting). */
  ocpAttribution: z
    .object({
      websiteKey: optionalText(120),
      sessionId: z.string().trim().min(4).max(64),
      entryPath: optionalText(200),
      conversionPath: optionalText(200),
      referrerHost: optionalText(120),
      utm: z
        .object({
          source: optionalText(100),
          medium: optionalText(100),
          campaign: optionalText(140),
          content: optionalText(140),
          term: optionalText(140),
        })
        .optional(),
      touchedContentSlugs: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
    })
    .nullable()
    .optional(),
});
export type LeadCreateInput = z.infer<typeof LeadCreateInputSchema>;

export const DEFAULT_DEPOSIT_PERCENT = 50;

/** The deposit on an agreed price, to the nearest cent. */
export function depositFor(valueCents: number, percent: number): number {
  return Math.round((valueCents * percent) / 100);
}

/** Locking a lead in. Every part but the price is optional, and each can be left off on the day. */
export const LockInInputSchema = z.object({
  /** The agreed price, including GST. */
  valueCents: cents,
  depositPercent: z.number().min(0).max(100).default(DEFAULT_DEPOSIT_PERCENT),
  /** One of this customer's open opportunities, to mark as won at the agreed price. */
  opportunityId: z.string().min(1).nullable().optional(),
  /** One of this customer's contacts, to invite to the portal. */
  inviteContactId: z.string().min(1).nullable().optional(),
  /** An onboarding checklist to apply. */
  templateId: z.string().min(1).nullable().optional(),
  /** An agreement to send for signature. */
  agreement: z
    .object({
      title: z.string().trim().min(1).max(200),
      terms: z.string().trim().max(3600).default(""),
      fileId: z.string().min(1).nullable().optional(),
    })
    .nullable()
    .optional(),
  /** Start a project with this name. */
  projectName: z.string().trim().min(1).max(160).nullable().optional(),
});
export type LockInInput = z.infer<typeof LockInInputSchema>;

/** What locking in actually did, so the screen can say so plainly. */
export const LockInResultSchema = z.object({
  opportunityWon: z.boolean(),
  /** The email address invited to the portal, if anyone was. */
  invited: z.string().nullable(),
  /** Why the invitation didn't go, when it was asked for and couldn't be sent. */
  inviteProblem: z.string().nullable(),
  stepsAdded: z.number(),
  agreementSent: z.boolean(),
  projectStarted: z.boolean(),
  depositCents: z.number(),
});
export type LockInResult = z.infer<typeof LockInResultSchema>;

/** The opening lines of an agreement: the money, stated once and plainly. */
export function agreementPreamble(valueLabel: string, depositLabel: string, depositPercent: number): string {
  return depositPercent > 0
    ? `Agreed price: ${valueLabel} including GST. A ${depositPercent}% deposit of ${depositLabel} is due before work starts.`
    : `Agreed price: ${valueLabel} including GST.`;
}
