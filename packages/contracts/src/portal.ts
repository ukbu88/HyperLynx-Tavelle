import { z } from "zod";
import { NO_PAYMENT_DETAILS, PaymentDetailsSchema, PortalBillingSchema } from "./billing.js";
import { PortalMeetingSchema } from "./calendar.js";
import { PortalMessageSchema } from "./messages.js";
import { ProjectHandoverSchema } from "./projects.js";

/**
 * Customer accounts (client portal). Staff ops control who has access and what
 * is shared; portal ops are what the customer themselves can do.
 */
export const PortalOps = {
  listAccess: "portal.access.list",
  invite: "portal.access.invite",
  provision: "portal.access.provision",
  resetPassword: "portal.access.resetPassword",
  resend: "portal.access.resendInvite",
  setStatus: "portal.access.setStatus",
  remove: "portal.access.remove",
  preview: "portal.preview",
  accept: "portal.acceptInvite",
  home: "portal.home",
} as const;

export const PortalAccessStatusSchema = z.enum(["invited", "active", "suspended"]);
export type PortalAccessStatus = z.infer<typeof PortalAccessStatusSchema>;

export const PortalAccessSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  contactId: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  status: PortalAccessStatusSchema,
  /** True once the person has signed in and accepted. */
  hasAccount: z.boolean(),
  inviteExpiresAt: z.string().nullable(),
  acceptedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type PortalAccess = z.infer<typeof PortalAccessSchema>;

export const PortalInviteInputSchema = z.object({
  /** The contact being given access. Must belong to the customer and have an email. */
  contactId: z.string().min(1),
});
export type PortalInviteInput = z.infer<typeof PortalInviteInputSchema>;

/**
 * Provision an immediately active portal login with a generated (or staff-set)
 * password. Accepts either an existing `contactId` or inline contact details
 * (`name` + `email` + optional `phone`) so staff can launch a portal in one step.
 */
export const PortalProvisionInputSchema = z
  .object({
    contactId: z.string().min(1).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email("Enter a valid email address.").max(160).optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    password: z.string().min(8, "Password must be at least 8 characters.").max(128).optional(),
    sendEmail: z.boolean().default(true),
    sendSms: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.contactId || (v.name && v.email)), {
    message: "Choose a contact or enter a name and email address.",
  });
export type PortalProvisionInput = z.infer<typeof PortalProvisionInputSchema>;

export const PortalResetPasswordInputSchema = z.object({
  password: z.string().min(8, "Password must be at least 8 characters.").max(128).optional(),
  sendEmail: z.boolean().default(true),
  sendSms: z.boolean().default(false),
});
export type PortalResetPasswordInput = z.infer<typeof PortalResetPasswordInputSchema>;

export const PortalSetStatusInputSchema = z.object({
  status: z.enum(["active", "suspended"]),
});
export type PortalSetStatusInput = z.infer<typeof PortalSetStatusInputSchema>;

export const PortalAcceptInputSchema = z.object({
  token: z.string().min(16),
});

/* ——— Checklist (onboarding steps and things asked of the customer) ——— */

export const OnboardingOps = {
  list: "onboarding.steps.list",
  create: "onboarding.steps.create",
  update: "onboarding.steps.update",
  remove: "onboarding.steps.remove",
  applyTemplate: "onboarding.applyTemplate",
  saveTemplate: "onboarding.templates.save",
  listTemplates: "onboarding.templates.list",
  removeTemplate: "onboarding.templates.remove",
  customerComplete: "onboarding.steps.customerComplete",
  customerUpload: "onboarding.steps.customerUpload",
  customerAnswer: "onboarding.steps.customerAnswer",
} as const;

export const StepAssigneeSchema = z.enum(["business", "customer"]);
export type StepAssignee = z.infer<typeof StepAssigneeSchema>;
/** check: tick it off. upload: the customer sends a file. answer: the customer writes a reply. */
export const StepKindSchema = z.enum(["check", "upload", "answer"]);
export type StepKind = z.infer<typeof StepKindSchema>;
export const StepStatusSchema = z.enum(["open", "done"]);

export const CustomerFileSchema = z.object({
  id: z.string(),
  stepId: z.string().nullable(),
  name: z.string(),
  size: z.number(),
  uploadedByKind: z.enum(["staff", "customer"]),
  /** Staff files only: whether the customer can see it. Their own uploads always are. */
  sharedWithCustomer: z.boolean(),
  /** The project it belongs to, if any. */
  projectId: z.string().nullable(),
  /** Opens in the browser (images and PDFs) rather than downloading. */
  preview: z.boolean(),
  createdAt: z.string(),
});
export type CustomerFile = z.infer<typeof CustomerFileSchema>;

export const CustomerStepSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  assignee: StepAssigneeSchema,
  kind: StepKindSchema,
  customerVisible: z.boolean(),
  status: StepStatusSchema,
  position: z.number(),
  doneAt: z.string().nullable(),
  doneByKind: z.enum(["staff", "customer"]).nullable(),
  /** What the customer wrote, for a step that asks a question. */
  answer: z.string().nullable(),
  files: z.array(CustomerFileSchema),
});
export type CustomerStep = z.infer<typeof CustomerStepSchema>;

/** A customer's reply to a step that asks them something. */
export const StepAnswerInputSchema = z.object({
  answer: z.string().trim().min(1, "Write your answer first.").max(2000),
});

/** An upload can only be asked of the customer; a hidden step can only be the business's. */
const stepShape = {
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).nullable().optional(),
  assignee: StepAssigneeSchema.default("business"),
  kind: StepKindSchema.default("check"),
  customerVisible: z.boolean().default(true),
};

export function stepRuleError(step: {
  assignee: string;
  kind: string;
  customerVisible: boolean;
}): string | null {
  if (step.kind === "upload" && step.assignee !== "customer") {
    return "Only the customer can be asked to upload a file.";
  }
  if (step.kind === "answer" && step.assignee !== "customer") {
    return "Only the customer can be asked a question.";
  }
  if (step.assignee === "customer" && !step.customerVisible) {
    return "A step for the customer has to be visible to them.";
  }
  return null;
}

export const StepCreateInputSchema = z.object(stepShape);
export type StepCreateInput = z.infer<typeof StepCreateInputSchema>;

export const StepUpdateInputSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  customerVisible: z.boolean().optional(),
  status: StepStatusSchema.optional(),
});
export type StepUpdateInput = z.infer<typeof StepUpdateInputSchema>;

export const TemplateStepSchema = z.object(stepShape);
export type TemplateStep = z.infer<typeof TemplateStepSchema>;

export const OnboardingTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  steps: z.array(TemplateStepSchema),
  createdAt: z.string(),
});
export type OnboardingTemplate = z.infer<typeof OnboardingTemplateSchema>;

export const TemplateSaveInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /** Copy the steps currently on this customer's checklist. */
  fromCustomerId: z.string().min(1),
});

export const TemplateApplyInputSchema = z.object({
  templateId: z.string().min(1),
});

/* ——— Files shared in either direction ——— */

export const FileOps = {
  list: "files.list",
  staffUpload: "files.staffUpload",
  setShared: "files.setShared",
  remove: "files.remove",
  customerUpload: "files.customerUpload",
} as const;

/** Share or hide a file, or move it onto a project (null takes it off). */
export const FileShareInputSchema = z
  .object({
    sharedWithCustomer: z.boolean().optional(),
    projectId: z.string().min(1).nullable().optional(),
  })
  .refine((v) => v.sharedWithCustomer !== undefined || v.projectId !== undefined, {
    message: "Nothing to change",
  });

/* ——— Approvals and signatures ——— */

export const SignoffOps = {
  list: "signoffs.list",
  request: "signoffs.request",
  withdraw: "signoffs.withdraw",
  customerApprove: "signoffs.customerApprove",
  customerSign: "signoffs.customerSign",
  customerRequestChanges: "signoffs.customerRequestChanges",
  customerAcceptQuote: "signoffs.customerAcceptQuote",
} as const;

export const SignoffKindSchema = z.enum(["approval", "signature", "quote"]);
export type SignoffKind = z.infer<typeof SignoffKindSchema>;
export const SignoffStatusSchema = z.enum([
  "pending",
  "approved",
  "changes_requested",
  "withdrawn",
]);
export type SignoffStatus = z.infer<typeof SignoffStatusSchema>;

const SignoffFileSchema = z.object({ id: z.string(), name: z.string(), size: z.number() });

/* A quote is something to accept with a price on it. */

export const MAX_QUOTE_ITEMS = 30;

export const QuoteItemSchema = z.object({
  description: z.string().trim().min(1).max(200),
  amountCents: z.number().int().min(0).max(1_000_000_000),
});
export type QuoteItem = z.infer<typeof QuoteItemSchema>;

/**
 * What a quote adds up to. With GST included the lines are what the customer
 * pays and a tenth of the pre-GST price is inside them; otherwise 10% goes on top.
 */
export function quoteTotals(items: Array<{ amountCents: number }>, gstIncluded: boolean) {
  const sum = items.reduce((total, item) => total + item.amountCents, 0);
  if (gstIncluded) {
    const gstCents = Math.round(sum / 11);
    return { subtotalCents: sum - gstCents, gstCents, totalCents: sum };
  }
  const gstCents = Math.round(sum / 10);
  return { subtotalCents: sum, gstCents, totalCents: sum + gstCents };
}

/** A quote past its last day can't be accepted. `today` is YYYY-MM-DD. */
export function quoteExpired(validUntil: string | null | undefined, today: string) {
  return Boolean(validUntil && validUntil < today);
}

/** What both sides see of a quote: its lines, what they add up to, and how long it stands. */
const QuoteViewSchema = z.object({
  items: z.array(z.object({ description: z.string(), amountCents: z.number() })),
  gstIncluded: z.boolean(),
  subtotalCents: z.number(),
  gstCents: z.number(),
  totalCents: z.number(),
  validUntil: z.string().nullable(),
  expired: z.boolean(),
});
export type QuoteView = z.infer<typeof QuoteViewSchema>;

const quoteDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01");

/* ——— Reusable signable agreements (MSA, SOW, service schedules) ——— */

const pngDataUrl = z
  .string()
  .max(260_000, "Signature image is too large")
  .refine((v) => v === "" || /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v), {
    message: "Signature must be a PNG image",
  });

export const AgreementSummaryRowSchema = z.object({
  topic: z.string().trim().min(1).max(120),
  terms: z.string().trim().min(1).max(600),
  clauses: z.string().trim().max(60).default(""),
});
export type AgreementSummaryRow = z.infer<typeof AgreementSummaryRowSchema>;

export const AgreementClauseSchema = z.object({
  number: z.string().trim().max(24).default(""),
  heading: z.string().trim().max(160).default(""),
  body: z.string().trim().min(1).max(4000),
});
export type AgreementClause = z.infer<typeof AgreementClauseSchema>;

export const AgreementSectionSchema = z.object({
  number: z.string().trim().max(24).default(""),
  label: z.string().trim().max(80).default(""),
  title: z.string().trim().min(1).max(200),
  clauses: z.array(AgreementClauseSchema).min(1).max(40),
  callout: z
    .object({
      title: z.string().trim().min(1).max(200),
      body: z.string().trim().min(1).max(2000),
    })
    .nullable()
    .optional(),
});
export type AgreementSection = z.infer<typeof AgreementSectionSchema>;

export const AgreementPartySchema = z.object({
  legalName: z.string().trim().max(200).default(""),
  tradingName: z.string().trim().max(200).default(""),
  abn: z.string().trim().max(60).default(""),
  address: z.string().trim().max(400).default(""),
  email: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(60).default(""),
  signatoryName: z.string().trim().max(200).default(""),
  signatoryRole: z.string().trim().max(120).default(""),
  signatureDataUrl: pngDataUrl.default(""),
});
export type AgreementParty = z.infer<typeof AgreementPartySchema>;

export const AgreementIssuerSchema = AgreementPartySchema.extend({
  brandBadge: z.string().trim().max(80).default(""),
});
export type AgreementIssuer = z.infer<typeof AgreementIssuerSchema>;

export const NO_AGREEMENT_ISSUER: AgreementIssuer = {
  legalName: "",
  tradingName: "",
  brandBadge: "",
  abn: "",
  address: "",
  email: "",
  phone: "",
  signatoryName: "",
  signatoryRole: "",
  signatureDataUrl: "",
};

export const AgreementTemplateSchema = z.object({
  id: z.string(),
  code: z.string(),
  version: z.string(),
  name: z.string(),
  subtitle: z.string(),
  summaryRows: z.array(AgreementSummaryRowSchema),
  sections: z.array(AgreementSectionSchema),
  footerNote: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgreementTemplate = z.infer<typeof AgreementTemplateSchema>;

export const AgreementTemplateCreateInputSchema = z.object({
  code: z.string().trim().min(1).max(60),
  version: z.string().trim().min(1).max(30).default("1.0"),
  name: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(600).default(""),
  summaryRows: z.array(AgreementSummaryRowSchema).max(20).default([]),
  sections: z.array(AgreementSectionSchema).min(1).max(30),
  footerNote: z.string().trim().max(600).default(""),
});
export type AgreementTemplateCreateInput = z.infer<typeof AgreementTemplateCreateInputSchema>;

export const AgreementSnapshotSchema = z.object({
  ref: z.string(),
  templateCode: z.string(),
  templateVersion: z.string(),
  templateName: z.string(),
  subtitle: z.string(),
  summaryRows: z.array(AgreementSummaryRowSchema),
  sections: z.array(AgreementSectionSchema),
  footerNote: z.string(),
  issuer: AgreementIssuerSchema,
  client: AgreementPartySchema,
  executedAt: z.string().nullable(),
});
export type AgreementSnapshot = z.infer<typeof AgreementSnapshotSchema>;

/** The staff view: includes the evidence kept for a signature. */
export const SignoffSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  kind: SignoffKindSchema,
  title: z.string(),
  body: z.string().nullable(),
  linkUrl: z.string().nullable(),
  file: SignoffFileSchema.nullable(),
  status: SignoffStatusSchema,
  responseNote: z.string().nullable(),
  respondedByName: z.string().nullable(),
  respondedAt: z.string().nullable(),
  signedName: z.string().nullable(),
  signedIp: z.string().nullable(),
  signedFileSha256: z.string().nullable(),
  /** 1 for the first send; higher for each new version sent after it. */
  version: z.number(),
  /** The one this replaces, when it is a new version. */
  previousId: z.string().nullable(),
  /** A newer version has been sent since. */
  replaced: z.boolean(),
  /** Quotes only: the price, and what accepting it sets off. */
  quote: QuoteViewSchema.extend({
    opportunityId: z.string().nullable(),
    startProject: z.boolean(),
    projectId: z.string().nullable(),
  }).nullable(),
  /** Structured agreements only: template snapshot, party details, and signatures. */
  agreement: AgreementSnapshotSchema.nullable().optional(),
  /** Shareable token so leads/prospects can view/accept a quote or sign an agreement without portal login. */
  publicToken: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type Signoff = z.infer<typeof SignoffSchema>;

/** Unauthenticated view of a structured agreement reached via its shareable signing link. */
export const PublicAgreementSchema = z.object({
  id: z.string(),
  businessName: z.string(),
  customerName: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  file: SignoffFileSchema.nullable(),
  status: z.enum(["pending", "approved", "changes_requested"]),
  responseNote: z.string().nullable(),
  respondedByName: z.string().nullable(),
  respondedAt: z.string().nullable(),
  signedName: z.string().nullable(),
  version: z.number(),
  agreement: AgreementSnapshotSchema,
  createdAt: z.string(),
});
export type PublicAgreement = z.infer<typeof PublicAgreementSchema>;

/** Unauthenticated view of a single quote reached via its shareable link. */
export const PublicQuoteSchema = z.object({
  id: z.string(),
  businessName: z.string(),
  customerName: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  linkUrl: z.string().nullable(),
  file: SignoffFileSchema.nullable(),
  status: z.enum(["pending", "approved", "changes_requested"]),
  responseNote: z.string().nullable(),
  respondedByName: z.string().nullable(),
  respondedAt: z.string().nullable(),
  signedName: z.string().nullable(),
  version: z.number(),
  quote: QuoteViewSchema,
  createdAt: z.string(),
});
export type PublicQuote = z.infer<typeof PublicQuoteSchema>;

const httpUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), { message: "Use a link that starts with https://" });

export const SignoffCreateInputSchema = z
  .object({
    kind: SignoffKindSchema,
    title: z.string().trim().min(1).max(200),
    /** What they are being asked to agree to, in plain words. */
    body: z.string().trim().max(4000).nullable().optional(),
    /** Somewhere to look: a preview site, a design, a hosted document. */
    linkUrl: httpUrl.nullable().optional(),
    /** One of this customer's files. Sending it shares it with them. */
    fileId: z.string().min(1).nullable().optional(),
    /** Quotes only: what is being priced. */
    items: z.array(QuoteItemSchema).min(1).max(MAX_QUOTE_ITEMS).optional(),
    gstIncluded: z.boolean().optional(),
    validUntil: quoteDay.nullable().optional(),
    /** One of this customer's opportunities. Accepting the quote wins it. */
    opportunityId: z.string().min(1).nullable().optional(),
    startProject: z.boolean().optional(),
    /** Sending a new version: the one it replaces. It must be answered or withdrawn already. */
    previousId: z.string().min(1).nullable().optional(),
    /** Send a structured signable agreement from a template (signature kind only). */
    agreementTemplateId: z.string().min(1).nullable().optional(),
  })
  .refine(
    (v) =>
      v.kind !== "signature" ||
      Boolean(v.body) ||
      Boolean(v.fileId) ||
      Boolean(v.agreementTemplateId),
    {
      message: "A signature needs something to sign: pick a template, attach a file, or write the terms.",
      path: ["body"],
    },
  )
  .refine((v) => v.kind !== "quote" || Boolean(v.items && v.items.length > 0), {
    message: "A quote needs at least one line with a price.",
    path: ["items"],
  })
  .refine((v) => v.kind === "quote" || v.items === undefined, {
    message: "Only a quote has priced lines.",
    path: ["items"],
  });
export type SignoffCreateInput = z.infer<typeof SignoffCreateInputSchema>;

export const SignoffRespondInputSchema = z.object({
  decision: z.enum(["approve", "changes"]),
  note: z.string().trim().max(2000).optional(),
  /** Signatures only: the signer's full name as typed, and their explicit agreement. */
  signedName: z.string().trim().max(200).optional(),
  agree: z.boolean().optional(),
  /** Structured agreements: client business details & drawn signature captured during signing. */
  clientDetails: AgreementPartySchema.partial().optional(),
  signatureDataUrl: pngDataUrl.optional(),
});
export type SignoffRespondInput = z.infer<typeof SignoffRespondInputSchema>;

/**
 * Why a customer's response can't be accepted, or null when it can.
 * `today` (YYYY-MM-DD) is needed to tell whether a quote has run out.
 */
export function signoffResponseError(
  signoff: { kind: string; status: string; validUntil?: string | null },
  input: SignoffRespondInput,
  today?: string,
): string | null {
  if (signoff.status !== "pending") return "This has already been answered.";
  if (input.decision === "changes") {
    return input.note ? null : "Say what you’d like changed.";
  }
  if (signoff.kind === "signature") {
    if (!input.signedName || input.signedName.length < 2) return "Type your full name to sign.";
    if (input.agree !== true) return "Tick the box to confirm you agree.";
  }
  if (signoff.kind === "quote") {
    if (today && quoteExpired(signoff.validUntil, today)) {
      return "This quote has run out. Ask for a new one.";
    }
    if (!input.signedName || input.signedName.length < 2) return "Type your full name to accept.";
    if (input.agree !== true) return "Tick the box to confirm you accept.";
  }
  return null;
}

/* ——— What each business shows its customers ——— */

export const PORTAL_SECTIONS = [
  { key: "onboarding", name: "Checklist", description: "Steps and progress, including anything you’ve asked them for." },
  { key: "projects", name: "Projects", description: "Where each project is up to. Needs the Projects feature." },
  { key: "approvals", name: "Approvals", description: "Things you’ve sent them to approve or sign." },
  { key: "updates", name: "Updates", description: "Notes you’ve chosen to share." },
  { key: "requests", name: "Messages", description: "The conversation between you: questions, change requests and your replies." },
  { key: "documents", name: "Files", description: "Files you’ve shared with them, and files they send you." },
  { key: "people", name: "People", description: "The contacts on their account." },
  { key: "billing", name: "Billing", description: "Their plan, their invoices and how to pay. Needs the Finances feature." },
] as const;
export type PortalSectionKey = (typeof PORTAL_SECTIONS)[number]["key"];

export const PortalSettingsSchema = z.object({
  /** Shown at the top of the portal. Plain text. */
  welcome: z.string().trim().max(600).default(""),
  sections: z
    .object({
      onboarding: z.boolean().default(true),
      projects: z.boolean().default(true),
      approvals: z.boolean().default(true),
      updates: z.boolean().default(true),
      requests: z.boolean().default(true),
      documents: z.boolean().default(true),
      people: z.boolean().default(true),
      billing: z.boolean().default(true),
    })
    .default({
      onboarding: true,
      projects: true,
      approvals: true,
      updates: true,
      requests: true,
      documents: true,
      people: true,
      billing: true,
    }),
  /** Where customers send a bank transfer. Shown on their unpaid invoices. */
  payment: PaymentDetailsSchema.default(NO_PAYMENT_DETAILS),
  /** The standard agreement new customers sign when they are locked in. */
  agreement: z
    .object({
      title: z.string().trim().max(200).default(""),
      terms: z.string().trim().max(3600).default(""),
    })
    .default({ title: "", terms: "" }),
  /** Business legal details and saved signature stamped onto executed agreements. */
  issuer: AgreementIssuerSchema.default(NO_AGREEMENT_ISSUER),
});
export type PortalSettings = z.infer<typeof PortalSettingsSchema>;

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_FILES_PER_STEP = 10;
export const MAX_FILES_PER_CUSTOMER = 200;

/**
 * Exactly what a customer sees. The staff preview returns this same shape.
 * A section that the business has switched off is null, not empty.
 */
export const PortalHomeSchema = z.object({
  business: z.object({ name: z.string() }),
  customer: z.object({ name: z.string() }),
  welcome: z.string(),
  onboarding: z
    .object({
      done: z.number(),
      total: z.number(),
      steps: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          description: z.string().nullable(),
          assignee: StepAssigneeSchema,
          kind: StepKindSchema,
          status: StepStatusSchema,
          answer: z.string().nullable(),
          files: z.array(
            z.object({ id: z.string(), name: z.string(), size: z.number(), createdAt: z.string() }),
          ),
        }),
      ),
    })
    .nullable(),
  /** Projects marked visible to the customer. Null when switched off or the feature is off. */
  projects: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        summary: z.string().nullable(),
        status: z.enum(["active", "on_hold", "done"]),
        dueDate: z.string().nullable(),
        stages: z.array(
          z.object({ name: z.string(), state: z.enum(["done", "current", "upcoming"]) }),
        ),
        /** How it ended and what was passed on. Only files the customer can see. */
        handover: ProjectHandoverSchema.nullable(),
      }),
    )
    .nullable(),
  /** Withdrawn requests are left out. No signer IP or file hash: that evidence is staff-only. */
  approvals: z
    .array(
      z.object({
        id: z.string(),
        kind: SignoffKindSchema,
        title: z.string(),
        body: z.string().nullable(),
        linkUrl: z.string().nullable(),
        file: SignoffFileSchema.nullable(),
        status: z.enum(["pending", "approved", "changes_requested"]),
        responseNote: z.string().nullable(),
        respondedByName: z.string().nullable(),
        respondedAt: z.string().nullable(),
        signedName: z.string().nullable(),
        version: z.number(),
        /** A newer version has been sent since. */
        replaced: z.boolean(),
        /** Quotes only. Nothing about the opportunity or project behind it. */
        quote: QuoteViewSchema.nullable(),
        /** Structured agreements: clauses, party details, and drawn signatures. */
        agreement: AgreementSnapshotSchema.nullable().optional(),
        createdAt: z.string(),
      }),
    )
    .nullable(),
  updates: z
    .array(z.object({ id: z.string(), body: z.string(), createdAt: z.string() }))
    .nullable(),
  /** The conversation, oldest first. Null when messages are switched off. */
  messages: z.array(PortalMessageSchema).nullable(),
  /** Plan, invoices and how to pay. Null when billing is switched off or Finances is off. */
  billing: PortalBillingSchema.nullable(),
  /** Meetings ahead that the business chose to show them, soonest first. */
  meetings: z.array(PortalMeetingSchema),
  /** Things that happened to their projects: moved on, paused, finished. Newest first. */
  happenings: z.array(z.object({ id: z.string(), text: z.string(), createdAt: z.string() })),
  documents: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        size: z.number(),
        createdAt: z.string(),
        /** Who it came from: the business, or someone on the customer's side. */
        from: z.enum(["business", "customer"]),
        /** The project it belongs to, when that project is one they can see. */
        projectId: z.string().nullable().default(null),
        projectName: z.string().nullable().default(null),
        /** Opens in the browser (images and PDFs) rather than downloading. */
        preview: z.boolean().default(false),
      }),
    )
    .nullable(),
  contacts: z
    .array(
      z.object({
        name: z.string(),
        email: z.string().nullable(),
        phone: z.string().nullable(),
        isPrimary: z.boolean(),
      }),
    )
    .nullable(),
});
export type PortalHome = z.infer<typeof PortalHomeSchema>;

export const PortalAccountSchema = z.object({
  accessId: z.string(),
  businessName: z.string(),
  customerName: z.string(),
});
export type PortalAccount = z.infer<typeof PortalAccountSchema>;

export const PortalMeSchema = z.object({
  user: z.object({ email: z.string(), name: z.string() }),
  accounts: z.array(PortalAccountSchema),
});
export type PortalMe = z.infer<typeof PortalMeSchema>;
