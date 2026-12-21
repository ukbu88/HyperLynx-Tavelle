import { z } from "zod";
import { FrequencySchema } from "./finance.js";

/**
 * Projects: work being delivered to a customer, shown as an ordered run of
 * stages. One stage is in progress; the ones before it are finished.
 */
export const ProjectOps = {
  list: "projects.list",
  create: "projects.create",
  update: "projects.update",
  moveStage: "projects.moveStage",
  setStatus: "projects.setStatus",
  remove: "projects.remove",
  finish: "projects.finish",
  finalInvoiceDone: "projects.finalInvoiceDone",
} as const;

/**
 * The two ways work with a customer ends: they take it from here, or the
 * business keeps managing it for them.
 */
export const ProjectEndingSchema = z.enum(["handover", "managed"]);
export type ProjectEnding = z.infer<typeof ProjectEndingSchema>;

export const ENDING_LABEL: Record<ProjectEnding, string> = {
  handover: "Handed over",
  managed: "Managed",
};

/** What was passed to the customer when the work finished. */
export const ProjectHandoverSchema = z.object({
  ending: ProjectEndingSchema,
  note: z.string(),
  url: z.string().nullable(),
  files: z.array(z.object({ id: z.string(), name: z.string(), size: z.number() })),
  at: z.string(),
});
export type ProjectHandover = z.infer<typeof ProjectHandoverSchema>;

/** What is still to invoice on a job: the agreed price less the deposit. Null when no price is known. */
export function projectBalance(agreedCents: number | null, depositCents: number | null): number | null {
  if (agreedCents === null) return null;
  return Math.max(0, agreedCents - (depositCents ?? 0));
}

/** What a new project starts with. Each project can rename or replace them. */
export const DEFAULT_PROJECT_STAGES = ["Discovery", "Design", "Build", "Review", "Launch"] as const;
export const MAX_PROJECT_STAGES = 12;

export const ProjectStatusSchema = z.enum(["active", "on_hold", "done"]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const ProjectStageSchema = z.object({ id: z.string(), name: z.string() });
export type ProjectStage = z.infer<typeof ProjectStageSchema>;

export const StageStateSchema = z.enum(["done", "current", "upcoming"]);
export type StageState = z.infer<typeof StageStateSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  customerName: z.string(),
  name: z.string(),
  summary: z.string().nullable(),
  status: ProjectStatusSchema,
  customerVisible: z.boolean(),
  dueDate: z.string().nullable(),
  stages: z.array(ProjectStageSchema),
  currentStageId: z.string().nullable(),
  /** How it ended and what was passed on, once finished through the Finish step. */
  handover: ProjectHandoverSchema.nullable(),
  /** The balance to invoice (agreed price less deposit), when a price is known. */
  balanceCents: z.number().nullable(),
  /** Finished, with a balance that hasn't been invoiced yet. */
  finalInvoiceDue: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;

/** A calendar day, YYYY-MM-DD. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01");
const stageName = z.string().trim().min(1).max(60);

export const ProjectsCreateInputSchema = z.object({
  customerId: z.string().min(1),
  name: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(1000).nullable().optional(),
  dueDate: day.nullable().optional(),
  customerVisible: z.boolean().default(true),
  stages: z.array(stageName).min(1).max(MAX_PROJECT_STAGES).optional(),
  agreedCents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  depositCents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
});
export type ProjectsCreateInput = z.infer<typeof ProjectsCreateInputSchema>;

/**
 * `stages` is the whole list in its new order: entries with an id are kept and
 * renamed, entries without one are new, and stages left out are removed.
 */
export const ProjectsUpdateInputSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  summary: z.string().trim().max(1000).nullable().optional(),
  dueDate: day.nullable().optional(),
  customerVisible: z.boolean().optional(),
  status: ProjectStatusSchema.optional(),
  currentStageId: z.string().min(1).optional(),
  stages: z
    .array(z.object({ id: z.string().optional(), name: stageName }))
    .min(1)
    .max(MAX_PROJECT_STAGES)
    .optional(),
});
export type ProjectsUpdateInput = z.infer<typeof ProjectsUpdateInputSchema>;

/**
 * Where each stage stands. A finished project has every stage done; otherwise
 * everything before the current stage is done and everything after is to come.
 * A current stage that no longer exists falls back to the first one.
 */
export function stageStates(
  stages: readonly { id: string }[],
  currentStageId: string | null,
  status: string,
): StageState[] {
  if (status === "done") return stages.map(() => "done");
  const found = stages.findIndex((s) => s.id === currentStageId);
  const current = found === -1 ? 0 : found;
  return stages.map((_, i) => (i < current ? "done" : i === current ? "current" : "upcoming"));
}

/** Finished stages out of all stages, as a whole percentage. */
export function projectProgress(
  stages: readonly { id: string }[],
  currentStageId: string | null,
  status: string,
) {
  const states = stageStates(stages, currentStageId, status);
  const done = states.filter((s) => s === "done").length;
  return {
    done,
    total: states.length,
    percent: states.length === 0 ? 0 : Math.round((done / states.length) * 100),
  };
}

const link = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), { message: "Use a link that starts with https://" });

/** Finishing a project, one of the two ways. */
export const ProjectFinishInputSchema = z.object({
  ending: ProjectEndingSchema,
  /** What was delivered and anything they need to know. */
  note: z.string().trim().max(4000).default(""),
  /** The live site or system. */
  url: link.nullable().optional(),
  /** Files from this customer's account to pass on. */
  fileIds: z.array(z.string().min(1)).max(20).default([]),
  /** Managed only: what they pay from here on. Becomes a recurring item, and their plan in the portal. */
  plan: z
    .object({
      name: z.string().trim().min(1).max(120),
      amountCents: z.number().int().min(1, "Enter an amount").max(100_000_000_00),
      frequency: FrequencySchema,
      nextDue: day,
    })
    .nullable()
    .optional(),
});
export type ProjectFinishInput = z.infer<typeof ProjectFinishInputSchema>;
