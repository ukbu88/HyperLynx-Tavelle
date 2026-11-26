import { z } from "zod";

/**
 * Customer accounts (client portal). Staff ops control who has access and what
 * is shared; portal ops are what the customer themselves can do.
 */
export const PortalOps = {
  listAccess: "portal.access.list",
  invite: "portal.access.invite",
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
} as const;

export const StepAssigneeSchema = z.enum(["business", "customer"]);
export type StepAssignee = z.infer<typeof StepAssigneeSchema>;
export const StepKindSchema = z.enum(["check", "upload"]);
export type StepKind = z.infer<typeof StepKindSchema>;
export const StepStatusSchema = z.enum(["open", "done"]);

export const CustomerFileSchema = z.object({
  id: z.string(),
  stepId: z.string().nullable(),
  name: z.string(),
  size: z.number(),
  uploadedByKind: z.enum(["staff", "customer"]),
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
  files: z.array(CustomerFileSchema),
});
export type CustomerStep = z.infer<typeof CustomerStepSchema>;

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

/* ——— Requests from the customer ——— */

export const RequestOps = {
  list: "requests.list",
  reply: "requests.reply",
  setStatus: "requests.setStatus",
  customerCreate: "requests.customerCreate",
} as const;

export const RequestStatusSchema = z.enum(["open", "answered", "closed"]);
export type RequestStatus = z.infer<typeof RequestStatusSchema>;

export const CustomerRequestSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  authorName: z.string(),
  body: z.string(),
  status: RequestStatusSchema,
  reply: z.string().nullable(),
  repliedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type CustomerRequest = z.infer<typeof CustomerRequestSchema>;

export const RequestCreateInputSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const RequestUpdateInputSchema = z
  .object({
    reply: z.string().trim().min(1).max(4000).optional(),
    status: RequestStatusSchema.optional(),
  })
  .refine((v) => v.reply !== undefined || v.status !== undefined, {
    message: "Nothing to change",
  });
export type RequestUpdateInput = z.infer<typeof RequestUpdateInputSchema>;

/* ——— What each business shows its customers ——— */

export const PORTAL_SECTIONS = [
  { key: "onboarding", name: "Checklist", description: "Steps and progress, including anything you’ve asked them for." },
  { key: "updates", name: "Updates", description: "Notes you’ve chosen to share." },
  { key: "requests", name: "Requests", description: "Lets them ask you for an update and see your reply." },
  { key: "documents", name: "Documents", description: "Files they’ve uploaded." },
  { key: "people", name: "People", description: "The contacts on their account." },
] as const;
export type PortalSectionKey = (typeof PORTAL_SECTIONS)[number]["key"];

export const PortalSettingsSchema = z.object({
  /** Shown at the top of the portal. Plain text. */
  welcome: z.string().trim().max(600).default(""),
  sections: z
    .object({
      onboarding: z.boolean().default(true),
      updates: z.boolean().default(true),
      requests: z.boolean().default(true),
      documents: z.boolean().default(true),
      people: z.boolean().default(true),
    })
    .default({ onboarding: true, updates: true, requests: true, documents: true, people: true }),
});
export type PortalSettings = z.infer<typeof PortalSettingsSchema>;

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_FILES_PER_STEP = 10;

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
          files: z.array(
            z.object({ id: z.string(), name: z.string(), size: z.number(), createdAt: z.string() }),
          ),
        }),
      ),
    })
    .nullable(),
  updates: z
    .array(z.object({ id: z.string(), body: z.string(), createdAt: z.string() }))
    .nullable(),
  requests: z
    .array(
      z.object({
        id: z.string(),
        authorName: z.string(),
        body: z.string(),
        status: RequestStatusSchema,
        reply: z.string().nullable(),
        repliedAt: z.string().nullable(),
        createdAt: z.string(),
      }),
    )
    .nullable(),
  documents: z
    .array(z.object({ id: z.string(), name: z.string(), size: z.number(), createdAt: z.string() }))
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
