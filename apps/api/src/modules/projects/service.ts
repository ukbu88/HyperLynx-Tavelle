import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { clients, projects, type TavelleDb } from "@tavelle/db";
import {
  DEFAULT_PROJECT_STAGES,
  ProjectStageSchema,
  stageStates,
  type ProjectStage,
  type ProjectsCreateInput,
  type ProjectsUpdateInput,
} from "@tavelle/contracts";
import { z } from "zod";
import { newId } from "../../lib/ids.js";

type Where = { orgId: string; businessId: string };
type ProjectRow = typeof projects.$inferSelect;

export function parseStages(raw: string): ProjectStage[] {
  try {
    return z.array(ProjectStageSchema).parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function serializeProject(p: ProjectRow, customerName: string) {
  return {
    id: p.id,
    clientId: p.clientId,
    customerName,
    name: p.name,
    summary: p.summary,
    status: p.status as "active" | "on_hold" | "done",
    customerVisible: p.customerVisible,
    dueDate: p.dueDate,
    stages: parseStages(p.stages),
    currentStageId: p.currentStageId,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** What a customer sees of a project: names and progress, no internal ids or flags. */
export function serializeProjectForCustomer(p: ProjectRow) {
  const stages = parseStages(p.stages);
  const states = stageStates(stages, p.currentStageId, p.status);
  return {
    id: p.id,
    name: p.name,
    summary: p.summary,
    status: p.status as "active" | "on_hold" | "done",
    dueDate: p.dueDate,
    stages: stages.map((s, i) => ({ name: s.name, state: states[i]! })),
  };
}

function inBusiness(where: Where) {
  return and(eq(projects.orgId, where.orgId), eq(projects.businessId, where.businessId));
}

export async function listProjects(
  db: TavelleDb,
  where: Where,
  filter: { customerId?: string } = {},
) {
  return db
    .select({ project: projects, customerName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(
      and(
        inBusiness(where),
        isNull(clients.deletedAt),
        filter.customerId ? eq(projects.clientId, filter.customerId) : undefined,
      ),
    )
    .orderBy(asc(projects.status), desc(projects.updatedAt))
    .all();
}

/** Projects a customer is allowed to see, for their portal. */
export async function listProjectsForCustomer(
  db: TavelleDb,
  scope: Where & { clientId: string },
) {
  return db
    .select()
    .from(projects)
    .where(
      and(
        inBusiness(scope),
        eq(projects.clientId, scope.clientId),
        eq(projects.customerVisible, true),
      ),
    )
    .orderBy(asc(projects.status), desc(projects.updatedAt))
    .all();
}

export async function getProject(db: TavelleDb, where: Where, projectId: string) {
  return db
    .select({ project: projects, customerName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(and(eq(projects.id, projectId), inBusiness(where), isNull(clients.deletedAt)))
    .get();
}

export async function createProject(db: TavelleDb, where: Where, input: ProjectsCreateInput) {
  const customer = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(
      and(
        eq(clients.id, input.customerId),
        eq(clients.orgId, where.orgId),
        eq(clients.businessId, where.businessId),
        isNull(clients.deletedAt),
      ),
    )
    .get();
  if (!customer) return { error: "customer_not_found" as const };

  const stages = (input.stages ?? [...DEFAULT_PROJECT_STAGES]).map((name) => ({
    id: newId(),
    name,
  }));
  const now = new Date();
  const row: ProjectRow = {
    id: newId(),
    orgId: where.orgId,
    businessId: where.businessId,
    clientId: customer.id,
    name: input.name,
    summary: input.summary || null,
    status: "active",
    customerVisible: input.customerVisible,
    dueDate: input.dueDate ?? null,
    stages: JSON.stringify(stages),
    currentStageId: stages[0]?.id ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(projects).values(row);
  return { project: row, customerName: customer.name };
}

/**
 * The stage list after an edit, and which stage is current afterwards.
 * Kept stages keep their id; new ones get one. If the current stage was
 * removed, the project steps back to the nearest stage that is still there.
 */
export function applyStageEdit(
  existing: ProjectStage[],
  currentStageId: string | null,
  edited: { id?: string; name: string }[],
  makeId: () => string = newId,
): { error: "unknown_stage" } | { stages: ProjectStage[]; currentStageId: string | null } {
  const known = new Set(existing.map((s) => s.id));
  if (edited.some((s) => s.id && !known.has(s.id))) return { error: "unknown_stage" };
  const stages = edited.map((s) => ({ id: s.id ?? makeId(), name: s.name }));
  if (stages.some((s) => s.id === currentStageId)) return { stages, currentStageId };

  // The current stage is gone: fall back to the last surviving stage before it.
  const oldIndex = existing.findIndex((s) => s.id === currentStageId);
  const before = existing
    .slice(0, Math.max(oldIndex, 0))
    .reverse()
    .find((s) => stages.some((n) => n.id === s.id));
  return { stages, currentStageId: before?.id ?? stages[0]?.id ?? null };
}

export async function updateProject(
  db: TavelleDb,
  row: ProjectRow,
  input: ProjectsUpdateInput,
) {
  let stages = parseStages(row.stages);
  let currentStageId = row.currentStageId;

  if (input.stages) {
    const edit = applyStageEdit(stages, currentStageId, input.stages);
    if ("error" in edit) return { error: edit.error };
    stages = edit.stages;
    currentStageId = edit.currentStageId;
  }
  if (input.currentStageId !== undefined) {
    if (!stages.some((s) => s.id === input.currentStageId)) {
      return { error: "unknown_stage" as const };
    }
    currentStageId = input.currentStageId;
  }

  // Moving a finished project to a stage means it is being worked on again.
  const movedStage = currentStageId !== row.currentStageId;
  const status =
    input.status ?? (movedStage && row.status === "done" ? "active" : row.status);

  const patch = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.summary !== undefined ? { summary: input.summary || null } : {}),
    ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
    ...(input.customerVisible !== undefined ? { customerVisible: input.customerVisible } : {}),
    status,
    stages: JSON.stringify(stages),
    currentStageId,
    updatedAt: new Date(),
  };
  await db.update(projects).set(patch).where(eq(projects.id, row.id));
  const updated = { ...row, ...patch } as ProjectRow;
  return {
    project: updated,
    movedTo: movedStage ? (stages.find((s) => s.id === currentStageId)?.name ?? null) : null,
    statusChanged: status !== row.status,
  };
}

export async function removeProject(db: TavelleDb, row: ProjectRow) {
  await db.delete(projects).where(eq(projects.id, row.id));
}
