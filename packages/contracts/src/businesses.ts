import { z } from "zod";

/**
 * Explicit domain ops — interface-independent contracts.
 * Business workspace context is resolved server-side (never trust body businessId alone).
 */
export const BusinessOps = {
  list: "businesses.list",
  setActive: "businesses.setActive",
  getModules: "businesses.getModules",
  create: "businesses.create",
  update: "businesses.update",
  configureModules: "businesses.configureModules",
} as const;

/**
 * Business type is a preset for which modules start enabled — not an
 * architectural classification. Any business can enable any module later.
 */
export const BusinessKindSchema = z.enum(["service", "software", "custom"]);
export type BusinessKind = z.infer<typeof BusinessKindSchema>;

export const BusinessStatusSchema = z.enum(["active", "archived"]);
export type BusinessStatus = z.infer<typeof BusinessStatusSchema>;

/**
 * Every module Tavelle knows about. "available" modules exist today and can be
 * switched per business; "planned" ones are listed so configuration UI can show
 * what is coming, but they cannot be enabled until they ship.
 */
export const MODULE_CATALOG = [
  {
    key: "crm",
    name: "Customers",
    description: "Customer records, contacts and notes.",
    status: "available",
  },
  {
    key: "sales",
    name: "Sales pipeline",
    description: "Opportunities, stages and outcomes.",
    status: "available",
  },
  {
    key: "tasks",
    name: "Tasks",
    description: "What you and your team have to do, with due dates, on its own or for a customer.",
    status: "available",
  },
  {
    key: "calendar",
    name: "Calendar",
    description: "Meetings and reminders, alongside every date Tavelle already knows: tasks, follow-ups, due dates and payments.",
    status: "available",
  },
  {
    key: "pages",
    name: "Pages",
    description: "Meeting notes, project briefs, how you work and ideas, linked to customers, projects and tasks.",
    status: "available",
  },
  {
    key: "projects",
    name: "Projects",
    description: "Work you’re delivering, its stages and due dates.",
    status: "available",
  },
  {
    key: "documents",
    name: "Documents",
    description: "Every file in one place: customers’ files, project files and your own library.",
    status: "available",
  },
  {
    key: "portal",
    name: "Client portal",
    description: "Customer logins and what you share with them.",
    status: "available",
  },
  {
    key: "financials",
    name: "Finances",
    description: "Money in and out, recurring items and GST. Owners and admins only.",
    status: "available",
  },
  {
    key: "publishing",
    name: "Repairs & publishing",
    description: "Capture repair work, generate factual website drafts, approve and publish to connected websites.",
    status: "available",
  },
  {
    key: "subscriptions",
    name: "Subscriptions",
    description: "Recurring plans and licences.",
    status: "planned",
  },
  {
    key: "support",
    name: "Support",
    description: "Customer requests and resolutions.",
    status: "planned",
  },
] as const;

export type ModuleKey = (typeof MODULE_CATALOG)[number]["key"];

export const AVAILABLE_MODULE_KEYS: readonly string[] = MODULE_CATALOG.filter(
  (m) => m.status === "available",
).map((m) => m.key);

export function isAvailableModule(key: string): boolean {
  return AVAILABLE_MODULE_KEYS.includes(key);
}

/** Modules each business type starts with (planned keys apply once they ship). */
export const BUSINESS_KIND_PRESETS: Record<BusinessKind, readonly ModuleKey[]> = {
  service: ["crm", "sales", "tasks", "calendar", "pages", "projects", "documents", "portal", "financials"],
  software: ["crm", "sales", "tasks", "calendar", "pages", "subscriptions", "support", "financials"],
  custom: ["crm"],
};

export const BusinessSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.string(),
  kind: BusinessKindSchema.default("custom"),
  /** Enabled module keys. */
  modules: z.array(z.string()).default([]),
  createdAt: z.string(),
});
export type Business = z.infer<typeof BusinessSchema>;

export const BusinessesCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: BusinessKindSchema.default("custom"),
  /** Module keys to enable. Omit to use the preset for `kind`. */
  modules: z.array(z.string()).optional(),
});
export type BusinessesCreateInput = z.infer<typeof BusinessesCreateInputSchema>;

export const BusinessesUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  kind: BusinessKindSchema.optional(),
  status: BusinessStatusSchema.optional(),
});
export type BusinessesUpdateInput = z.infer<typeof BusinessesUpdateInputSchema>;

export const BusinessesConfigureModulesInputSchema = z.object({
  /** moduleKey → enabled. Keys left out are unchanged. */
  modules: z.record(z.string(), z.boolean()),
});
export type BusinessesConfigureModulesInput = z.infer<
  typeof BusinessesConfigureModulesInputSchema
>;

export const OrgOverviewSchema = z.object({
  org: z.object({ id: z.string(), name: z.string() }),
  businesses: z.array(BusinessSchema.extend({ customerCount: z.number() })),
  memberCount: z.number(),
  pendingInviteCount: z.number(),
});
export type OrgOverview = z.infer<typeof OrgOverviewSchema>;

export const SwitchBusinessSchema = z.object({
  businessId: z.string().min(1),
});
export type SwitchBusinessInput = z.infer<typeof SwitchBusinessSchema>;

export const BusinessModuleConfigSchema = z.object({
  moduleKey: z.string(),
  enabled: z.boolean(),
  settings: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type BusinessModuleConfig = z.infer<typeof BusinessModuleConfigSchema>;

/** Known module keys for Phase 3 basic config (CRM on for both businesses). */
export const CORE_MODULE_KEYS = ["crm"] as const;
export type CoreModuleKey = (typeof CORE_MODULE_KEYS)[number];
