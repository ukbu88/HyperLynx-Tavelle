import { z } from "zod";

export const OutreachOps = {
  templatesList: "outreach.templates.list",
  templatesCreate: "outreach.templates.create",
  templatesUpdate: "outreach.templates.update",
  templatesDelete: "outreach.templates.delete",
  messagesList: "outreach.messages.list",
  send: "outreach.send",
} as const;

export const OutreachChannelSchema = z.enum(["email", "sms"]);
export type OutreachChannel = z.infer<typeof OutreachChannelSchema>;

export const OutreachStatusSchema = z.enum(["sent", "failed", "unconfigured"]);
export type OutreachStatus = z.infer<typeof OutreachStatusSchema>;

export const OutreachTemplateSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  name: z.string(),
  channel: OutreachChannelSchema,
  subject: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OutreachTemplate = z.infer<typeof OutreachTemplateSchema>;

export const OutreachTemplateCreateInputSchema = z.object({
  name: z.string().trim().min(1, "Enter a template name").max(120),
  channel: OutreachChannelSchema,
  subject: z.string().trim().max(200).nullable().optional(),
  body: z.string().trim().min(1, "Enter a message body").max(4000),
});
export type OutreachTemplateCreateInput = z.infer<typeof OutreachTemplateCreateInputSchema>;

export const OutreachTemplateUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  channel: OutreachChannelSchema.optional(),
  subject: z.string().trim().max(200).nullable().optional(),
  body: z.string().trim().min(1).max(4000).optional(),
});
export type OutreachTemplateUpdateInput = z.infer<typeof OutreachTemplateUpdateInputSchema>;

export const OutreachMessageSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  clientId: z.string(),
  contactId: z.string().nullable(),
  templateId: z.string().nullable(),
  channel: OutreachChannelSchema,
  recipient: z.string(),
  subject: z.string().nullable(),
  body: z.string(),
  status: OutreachStatusSchema,
  error: z.string().nullable(),
  sentByUserId: z.string().nullable(),
  createdAt: z.string(),
});
export type OutreachMessage = z.infer<typeof OutreachMessageSchema>;

export const OutreachSendInputSchema = z.object({
  channel: OutreachChannelSchema,
  recipient: z.string().trim().min(3, "Enter a recipient").max(200),
  contactId: z.string().min(1).nullable().optional(),
  templateId: z.string().min(1).nullable().optional(),
  subject: z.string().trim().max(200).nullable().optional(),
  body: z.string().trim().min(1, "Enter a message").max(4000),
});
export type OutreachSendInput = z.infer<typeof OutreachSendInputSchema>;

/** Replaces {{customerName}} and {{businessName}} placeholders cleanly. */
export function renderOutreachTemplate(
  text: string,
  vars: { customerName?: string; businessName?: string },
): string {
  return text
    .replace(/\{\{\s*customerName\s*\}\}/g, vars.customerName?.trim() || "there")
    .replace(/\{\{\s*businessName\s*\}\}/g, vars.businessName?.trim() || "our team");
}
