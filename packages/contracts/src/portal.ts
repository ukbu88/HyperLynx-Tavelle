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

/** Exactly what a customer sees. The staff preview returns this same shape. */
export const PortalHomeSchema = z.object({
  business: z.object({ name: z.string() }),
  customer: z.object({ name: z.string() }),
  contacts: z.array(
    z.object({
      name: z.string(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      isPrimary: z.boolean(),
    }),
  ),
  updates: z.array(
    z.object({ id: z.string(), body: z.string(), createdAt: z.string() }),
  ),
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
