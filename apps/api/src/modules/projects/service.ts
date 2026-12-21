import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { clients, customerFiles, projects, type TavelleDb } from "@tavelle/db";
import {
  DEFAULT_PROJECT_STAGES,
  ProjectStageSchema,
  projectBalance,
  stageStates,
  type ProjectEnding,
  type ProjectFinishInput,
  type ProjectStage,
  type ProjectsCreateInput,
  type ProjectsUpdateInput,
} from "@tavelle/contracts";
import { z } from "zod";
import { newId } from "../../lib/ids.js";

type Where = { orgId: string; businessId: string };
type ProjectRow = typeof projects.$inferSelect;
type FileRow = typeof customerFiles.$inferSelect;

function parseFileIds(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The files handed over with any of these projects, fetched in one go. */
export async function handoverFiles(db: TavelleDb, rows: ProjectRow[]) {
  const ids = [...new Set(rows.flatMap((r) => parseFileIds(r.handoverFileIds)))];
  if (ids.length === 0) return [];
  return db.select().from(customerFiles).where(inArray(customerFiles.id, ids)).all();
}

/** How a project ended and what was passed on, or null if it hasn't been finished that way. */
function handoverView(p: ProjectRow, files: FileRow[], forCustomer: boolean) {
  if (!p.ending || !p.handedOverAt) return null;
  const mine = parseFileIds(p.handoverFileIds)
    .map((id) => files.find((f) => f.id === id))
    .filter((f): f is FileRow => Boolean(f))
    // A customer only ever gets files they supplied or that were shared with them.
    .filter((f) => !forCustomer || f.uploadedByKind === "customer" || f.sharedWithCustomer);
  return {
    ending: p.ending as ProjectEnding,
    note: p.handoverNote ?? "",
    url: p.handoverUrl,
    files: mine.map((f) => ({ id: f.id, name: f.name, size: f.size })),
    at: p.handedOverAt.toISOString(),
  };
}

export function parseStages(raw: string): ProjectStage[] {
  try {
    return z.array(ProjectStageSchema).parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function serializeProject(p: ProjectRow, customerName: string, files: FileRow[] = []) {
  const balanceCents = projectBalance(p.agreedCents, p.depositCents);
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
    handover: handoverView(p, files, false),
    balanceCents,
    finalInvoiceDue:
      p.status === "done" && (balanceCents ?? 0) > 0 && p.finalInvoiceHandledAt === null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** What a customer sees of a project: names and progress, no internal ids or flags. */
export function serializeProjectForCustomer(p: ProjectRow, files: FileRow[] = []) {
  const stages = parseStages(p.stages);
  const states = stageStates(stages, p.currentStageId, p.status);
  return {
    id: p.id,
    name: p.name,
    summary: p.summary,
    status: p.status as "active" | "on_hold" | "done",
    dueDate: p.dueDate,
    stages: stages.map((s, i) => ({ name: s.name, state: states[i]! })),
    handover: handoverView(p, files, true),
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
    agreedCents: input.agreedCents ?? null,
    depositCents: input.depositCents ?? null,
    finalInvoiceHandledAt: null,
    ending: null,
    handoverNote: null,
    handoverUrl: null,
    handoverFileIds: "[]",
    handedOverAt: null,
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

/** What a job was agreed at and what was asked up front, so the balance is known when it ends. */
export async function setProjectMoney(
  db: TavelleDb,
  projectId: string,
  money: { agreedCents: number; depositCents: number },
) {
  await db.update(projects).set(money).where(eq(projects.id, projectId));
}

/**
 * Finishes a project one of the two ways: handed over for the customer to run
 * themselves, or kept on to be managed. Either way the files that go with it
 * are shared with the customer, and the project is marked finished.
 */
export async function finishProject(
  db: TavelleDb,
  where: Where,
  row: ProjectRow,
  input: ProjectFinishInput,
) {
  let files: FileRow[] = [];
  if (input.fileIds.length > 0) {
    // Only this customer's own files can be handed over; never trust the ids alone.
    files = await db
      .select()
      .from(customerFiles)
      .where(
        and(
          inArray(customerFiles.id, input.fileIds),
          eq(customerFiles.orgId, where.orgId),
          eq(customerFiles.businessId, where.businessId),
          eq(customerFiles.clientId, row.clientId),
        ),
      )
      .all();
    if (files.length !== new Set(input.fileIds).size) return { error: "file_not_found" as const };
    const toShare = files.filter((f) => f.uploadedByKind === "staff" && !f.sharedWithCustomer);
    if (toShare.length > 0) {
      await db
        .update(customerFiles)
        .set({ sharedWithCustomer: true })
        .where(
          inArray(
            customerFiles.id,
            toShare.map((f) => f.id),
          ),
        );
      files = files.map((f) => ({ ...f, sharedWithCustomer: true }));
    }
  }

  const stages = parseStages(row.stages);
  const now = new Date();
  const patch = {
    status: "done",
    // Finished means every stage is behind it.
    currentStageId: stages[stages.length - 1]?.id ?? row.currentStageId,
    ending: input.ending,
    handoverNote: input.note || null,
    handoverUrl: input.url ?? null,
    handoverFileIds: JSON.stringify(files.map((f) => f.id)),
    handedOverAt: now,
    updatedAt: now,
  };
  await db.update(projects).set(patch).where(eq(projects.id, row.id));
  return { project: { ...row, ...patch } as ProjectRow, files };
}

/** The invoice for the balance has been dealt with: raised and added, or not needed. */
export async function markFinalInvoiceHandled(db: TavelleDb, row: ProjectRow) {
  const patch = { finalInvoiceHandledAt: new Date() };
  await db.update(projects).set(patch).where(eq(projects.id, row.id));
  return { ...row, ...patch } as ProjectRow;
}

/** Finished jobs with a balance still to invoice, across the business or for one customer. */
export async function listFinalInvoicesDue(db: TavelleDb, where: Where, clientId?: string) {
  const rows = await db
    .select({ project: projects, customerName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(
      and(
        inBusiness(where),
        eq(projects.status, "done"),
        isNotNull(projects.agreedCents),
        isNull(projects.finalInvoiceHandledAt),
        isNull(clients.deletedAt),
        clientId ? eq(projects.clientId, clientId) : undefined,
      ),
    )
    .orderBy(asc(projects.updatedAt))
    .limit(100)
    .all();
  return rows
    .map((r) => ({
      projectId: r.project.id,
      projectName: r.project.name,
      clientId: r.project.clientId,
      customerName: r.customerName,
      balanceCents: projectBalance(r.project.agreedCents, r.project.depositCents) ?? 0,
    }))
    .filter((r) => r.balanceCents > 0);
}

/** How a customer's most recently finished work ended. */
export async function latestEnding(db: TavelleDb, where: Where, clientId: string) {
  const row = await db
    .select({ ending: projects.ending })
    .from(projects)
    .where(and(inBusiness(where), eq(projects.clientId, clientId), isNotNull(projects.ending)))
    .orderBy(desc(projects.handedOverAt))
    .limit(1)
    .get();
  return (row?.ending as ProjectEnding | undefined) ?? null;
}
