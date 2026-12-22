import { z } from "zod";

/**
 * Explicit domain ops — interface-independent contracts.
 * HTTP / future channels bind to these names; UI is not the source of truth.
 * Customers / contacts are scoped to active org + active business.
 */
export const CustomerOps = {
  create: "customers.create",
  list: "customers.list",
  get: "customers.get",
  update: "customers.update",
  activity: "customers.activity",
} as const;

export const ContactOps = {
  create: "contacts.create",
  list: "contacts.list",
  update: "contacts.update",
  remove: "contacts.remove",
} as const;

export const ClientNoteOps = {
  create: "clientNotes.create",
  list: "clientNotes.list",
  setVisibility: "clientNotes.setVisibility",
  update: "clientNotes.update",
  remove: "clientNotes.remove",
} as const;

/** prospect = not a customer yet; archived = kept on record but out of day-to-day lists. */
export const CustomerStatusSchema = z.enum(["prospect", "active", "inactive", "archived"]);
export type CustomerStatus = z.infer<typeof CustomerStatusSchema>;

export const CustomerTypeSchema = z.enum(["company", "individual"]);
export type CustomerType = z.infer<typeof CustomerTypeSchema>;

export const MAX_TAGS = 20;

/** Empty or whitespace-only text is stored as null. */
function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v));
}

/** An ABN is 11 digits; spaces are tolerated on the way in and removed. */
const abnField = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : v.replace(/\s+/g, "")))
  .refine((v) => v === undefined || v === null || /^\d{11}$/.test(v), {
    message: "An ABN has 11 digits",
  });

const tagsField = z
  .array(z.string().trim().min(1).max(40))
  .max(MAX_TAGS)
  .transform((tags) => [...new Set(tags)]);

const linksField = z
  .array(z.string().trim().min(1).max(300))
  .max(20)
  .transform((arr) => [...new Set(arr)]);

/** Relationship details. Every field is optional. */
const customerDetailShape = {
  legalName: optionalText(200),
  customerType: CustomerTypeSchema.optional(),
  abn: abnField,
  industry: optionalText(120),
  website: optionalText(200),
  websiteStatus: optionalText(200),
  priority: optionalText(60),
  instagram: linksField.optional(),
  linkedin: linksField.optional(),
  otherLinks: linksField.optional(),
  externalId: optionalText(120),
  source: optionalText(120),
  ownerUserId: z.string().min(1).nullable().optional(),
  billingAddress: optionalText(400),
  businessAddress: optionalText(400),
  tags: tagsField.optional(),
};

export const CustomerSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  name: z.string(),
  status: CustomerStatusSchema,
  legalName: z.string().nullable().default(null),
  customerType: CustomerTypeSchema.default("company"),
  abn: z.string().nullable().default(null),
  industry: z.string().nullable().default(null),
  website: z.string().nullable().default(null),
  websiteStatus: z.string().nullable().default(null),
  priority: z.string().nullable().default(null),
  instagram: z.array(z.string()).default([]),
  linkedin: z.array(z.string()).default([]),
  otherLinks: z.array(z.string()).default([]),
  externalId: z.string().nullable().default(null),
  source: z.string().nullable().default(null),
  ownerUserId: z.string().nullable().default(null),
  billingAddress: z.string().nullable().default(null),
  businessAddress: z.string().nullable().default(null),
  tags: z.array(z.string()).default([]),
  primaryPhone: z.string().nullable().optional().default(null),
  primaryEmail: z.string().nullable().optional().default(null),
  openJobTitle: z.string().nullable().optional().default(null),
  openJobStage: z.string().nullable().optional().default(null),
  openJobCount: z.number().int().nonnegative().optional().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Customer = z.infer<typeof CustomerSchema>;

export const CustomersCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  status: CustomerStatusSchema.optional().default("active"),
  ...customerDetailShape,
});
export type CustomersCreateInput = z.infer<typeof CustomersCreateInputSchema>;

export const CustomersUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  status: CustomerStatusSchema.optional(),
  ...customerDetailShape,
});
export type CustomersUpdateInput = z.infer<typeof CustomersUpdateInputSchema>;

export const ContactSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  clientId: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  role: z.string().nullable().default(null),
  isPrimary: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Contact = z.infer<typeof ContactSchema>;

export const ContactsCreateInputSchema = z.object({
  clientId: z.string().min(1),
  name: z.string().min(1).max(200),
  email: z.string().email().optional().nullable(),
  phone: z.string().min(1).max(40).optional().nullable(),
  role: z.string().trim().min(1).max(120).optional().nullable(),
  isPrimary: z.boolean().optional().default(false),
});
export type ContactsCreateInput = z.infer<typeof ContactsCreateInputSchema>;

export const ContactsUpdateInputSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  email: z.string().email().optional().nullable(),
  phone: z.string().min(1).max(40).optional().nullable(),
  role: z.string().trim().min(1).max(120).optional().nullable(),
  isPrimary: z.boolean().optional(),
});
export type ContactsUpdateInput = z.infer<typeof ContactsUpdateInputSchema>;

export const ClientNoteSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  clientId: z.string(),
  body: z.string(),
  /** internal = staff only; customer = also shown in the customer's portal. */
  visibility: z.enum(["internal", "customer"]).default("internal"),
  authorUserId: z.string().nullable(),
  createdAt: z.string(),
});
export type ClientNote = z.infer<typeof ClientNoteSchema>;

export const NoteVisibilitySchema = z.enum(["internal", "customer"]);
export type NoteVisibility = z.infer<typeof NoteVisibilitySchema>;

export const ClientNotesCreateInputSchema = z.object({
  clientId: z.string().min(1),
  body: z.string().min(1).max(4000),
  visibility: NoteVisibilitySchema.optional().default("internal"),
});

export const ClientNotesUpdateInputSchema = z
  .object({
    body: z.string().trim().min(1).max(4000).optional(),
    visibility: NoteVisibilitySchema.optional(),
  })
  .refine((v) => v.body !== undefined || v.visibility !== undefined, {
    message: "Nothing to change",
  });
export type ClientNotesUpdateInput = z.infer<typeof ClientNotesUpdateInputSchema>;
export type ClientNotesCreateInput = z.infer<typeof ClientNotesCreateInputSchema>;

export const ActivityEventSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string().nullable(),
  actorUserId: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});
export type ActivityEvent = z.infer<typeof ActivityEventSchema>;

/** One line in a customer's history: an activity event with who did it. */
export const CustomerActivityItemSchema = z.object({
  id: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  actorName: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});
export type CustomerActivityItem = z.infer<typeof CustomerActivityItemSchema>;

const importOptional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const CustomerImportRowSchema = z.object({
  name: z.string().trim().min(1).max(200),
  contactName: importOptional(200),
  email: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => v === undefined || z.string().email().safeParse(v).success, {
      message: "Invalid email address",
    }),
  phone: importOptional(40),
  status: CustomerStatusSchema.optional().default("active"),
  source: importOptional(120),
  note: importOptional(4000),
});

export const CustomersImportInputSchema = z.object({
  rows: z.array(CustomerImportRowSchema).min(1).max(200),
});
export type CustomerImportRow = z.infer<typeof CustomerImportRowSchema>;
export type CustomersImportInput = z.infer<typeof CustomersImportInputSchema>;
