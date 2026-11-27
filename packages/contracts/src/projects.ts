import { z } from "zod";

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
} as const;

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
