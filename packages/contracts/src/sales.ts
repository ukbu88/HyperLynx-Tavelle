import { z } from "zod";

/**
 * Sales: pipelines hold stages; opportunities move through them.
 * The pipeline manages opportunities, not customers: one customer can have
 * several opportunities open at once.
 */
export const PipelineOps = {
  list: "pipelines.list",
  create: "pipelines.create",
  update: "pipelines.update",
} as const;

export const OpportunityOps = {
  list: "opportunities.list",
  create: "opportunities.create",
  update: "opportunities.update",
  moveStage: "opportunities.moveStage",
  markWon: "opportunities.markWon",
  markLost: "opportunities.markLost",
  reopen: "opportunities.reopen",
  history: "opportunities.history",
} as const;

/** What a new business's first pipeline starts with. Rename or replace freely. */
export const DEFAULT_PIPELINE = {
  name: "Sales",
  stages: ["New lead", "Discovery", "Proposal sent", "Negotiation"],
} as const;

export const MAX_STAGES = 12;

export const StageSchema = z.object({
  id: z.string(),
  name: z.string(),
  position: z.number(),
});
export type Stage = z.infer<typeof StageSchema>;

export const PipelineSchema = z.object({
  id: z.string(),
  name: z.string(),
  stages: z.array(StageSchema),
});
export type Pipeline = z.infer<typeof PipelineSchema>;

const stageName = z.string().trim().min(1).max(60);

export const PipelinesCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  stages: z.array(stageName).min(1).max(MAX_STAGES).optional(),
});
export type PipelinesCreateInput = z.infer<typeof PipelinesCreateInputSchema>;

/**
 * `stages` is the whole list in its new order. Entries with an id are kept
 * (and renamed); entries without one are created; existing stages left out are
 * removed, which is refused while opportunities still sit in them.
 */
export const PipelinesUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  stages: z
    .array(z.object({ id: z.string().min(1).optional(), name: stageName }))
    .min(1)
    .max(MAX_STAGES)
    .optional(),
});
export type PipelinesUpdateInput = z.infer<typeof PipelinesUpdateInputSchema>;

export const OpportunityStatusSchema = z.enum(["open", "won", "lost"]);
export type OpportunityStatus = z.infer<typeof OpportunityStatusSchema>;

/** A calendar day, YYYY-MM-DD. */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "That date doesn’t exist");

/** Whole cents, AUD. Capped well above any real deal to catch slips of the keyboard. */
const cents = z.number().int().min(0).max(100_000_000_00);

export const OpportunitySchema = z.object({
  id: z.string(),
  clientId: z.string(),
  customerName: z.string(),
  customerPriority: z.string().nullable().optional().default(null),
  pipelineId: z.string(),
  stageId: z.string(),
  title: z.string(),
  valueCents: z.number(),
  ownerUserId: z.string().nullable(),
  expectedCloseDate: z.string().nullable(),
  nextFollowUp: z.string().nullable(),
  status: OpportunityStatusSchema,
  lostReason: z.string().nullable(),
  closedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Opportunity = z.infer<typeof OpportunitySchema>;

export const OpportunitiesCreateInputSchema = z.object({
  clientId: z.string().min(1),
  pipelineId: z.string().min(1),
  /** Defaults to the pipeline's first stage. */
  stageId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(160),
  valueCents: cents.default(0),
  ownerUserId: z.string().min(1).nullable().optional(),
  expectedCloseDate: day.nullable().optional(),
  nextFollowUp: day.nullable().optional(),
});
export type OpportunitiesCreateInput = z.infer<typeof OpportunitiesCreateInputSchema>;

export const OpportunitiesUpdateInputSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    valueCents: cents.optional(),
    ownerUserId: z.string().min(1).nullable().optional(),
    expectedCloseDate: day.nullable().optional(),
    nextFollowUp: day.nullable().optional(),
    stageId: z.string().min(1).optional(),
    status: OpportunityStatusSchema.optional(),
    lostReason: z.string().trim().max(400).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type OpportunitiesUpdateInput = z.infer<typeof OpportunitiesUpdateInputSchema>;

/**
 * Which named op an update amounts to, for the history. An outcome change
 * outranks a stage move, which outranks an ordinary edit.
 */
export function opportunityOpFor(
  before: { status: string; stageId: string },
  input: { status?: string; stageId?: string },
): (typeof OpportunityOps)[keyof typeof OpportunityOps] {
  if (input.status !== undefined && input.status !== before.status) {
    if (input.status === "won") return OpportunityOps.markWon;
    if (input.status === "lost") return OpportunityOps.markLost;
    return OpportunityOps.reopen;
  }
  if (input.stageId !== undefined && input.stageId !== before.stageId) {
    return OpportunityOps.moveStage;
  }
  return OpportunityOps.update;
}

/** "$2,400" from 240000. Cents are shown only when there are any. */
export function formatAud(cents: number): string {
  const dollars = cents / 100;
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

/** "2,400" or "2400.50" typed by a person → cents, or null when it is not an amount. */
export function parseAudInput(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, "");
  if (cleaned === "") return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}
