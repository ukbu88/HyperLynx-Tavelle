import { and, asc, desc, eq, gte, isNotNull, isNull, or, sql } from "drizzle-orm";
import { clients, pages, projects, tasks, user, type TavelleDb } from "@tavelle/db";
import type { TaskCreateInput, TaskUpdateInput } from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";
import { ownerIsMember } from "../crm/service.js";

type Where = { orgId: string; businessId: string };
type TaskRow = typeof tasks.$inferSelect;
type Named = {
  task: TaskRow;
  assigneeName: string | null;
  customerName: string | null;
  projectName: string | null;
  pageTitle?: string | null;
};

export function serializeTask(r: Named) {
  return {
    id: r.task.id,
    title: r.task.title,
    notes: r.task.notes,
    dueDate: r.task.dueDate,
    assigneeUserId: r.task.assigneeUserId,
    assigneeName: r.assigneeName,
    clientId: r.task.clientId,
    customerName: r.customerName,
    projectId: r.task.projectId,
    projectName: r.projectName,
    messageId: r.task.messageId,
    pageId: r.task.pageId,
    pageTitle: r.task.pageId ? (r.pageTitle ?? null) : null,
    done: r.task.doneAt !== null,
    doneAt: r.task.doneAt?.toISOString() ?? null,
    createdAt: r.task.createdAt.toISOString(),
    updatedAt: r.task.updatedAt.toISOString(),
  };
}

function inBusiness(where: Where) {
  return and(eq(tasks.orgId, where.orgId), eq(tasks.businessId, where.businessId));
}

function withNames() {
  return {
    task: tasks,
    assigneeName: sql<string | null>`coalesce(nullif(${user.name}, ''), ${user.email})`,
    customerName: clients.name,
    projectName: projects.name,
    pageTitle: pages.title,
  };
}

export type TaskFilter = {
  /** Only tasks for this person, or nobody yet. */
  forUserId?: string;
  customerId?: string;
  projectId?: string;
  /** Also bring back tasks finished in the last 30 days. */
  includeDone?: boolean;
};

/**
 * Open tasks, soonest first with undated ones last; and, when asked, what was
 * finished lately, newest first.
 */
export async function listTasks(db: TavelleDb, where: Where, filter: TaskFilter = {}) {
  const scope = and(
    inBusiness(where),
    filter.forUserId
      ? or(eq(tasks.assigneeUserId, filter.forUserId), isNull(tasks.assigneeUserId))
      : undefined,
    filter.customerId ? eq(tasks.clientId, filter.customerId) : undefined,
    filter.projectId ? eq(tasks.projectId, filter.projectId) : undefined,
  );
  const base = () =>
    db
      .select(withNames())
      .from(tasks)
      .leftJoin(user, eq(user.id, tasks.assigneeUserId))
      .leftJoin(clients, eq(clients.id, tasks.clientId))
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .leftJoin(pages, eq(pages.id, tasks.pageId));
  const open = await base()
    .where(and(scope, isNull(tasks.doneAt)))
    .orderBy(sql`${tasks.dueDate} is null`, asc(tasks.dueDate), asc(tasks.createdAt))
    .limit(500)
    .all();
  if (!filter.includeDone) return open;
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const done = await base()
    .where(and(scope, isNotNull(tasks.doneAt), gte(tasks.doneAt, since)))
    .orderBy(desc(tasks.doneAt))
    .limit(50)
    .all();
  return [...open, ...done];
}

export async function getTask(db: TavelleDb, where: Where, taskId: string) {
  return db
    .select(withNames())
    .from(tasks)
    .leftJoin(user, eq(user.id, tasks.assigneeUserId))
    .leftJoin(clients, eq(clients.id, tasks.clientId))
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(pages, eq(pages.id, tasks.pageId))
    .where(and(eq(tasks.id, taskId), inBusiness(where)))
    .get();
}

/**
 * What a task is about, checked rather than trusted: the customer and project
 * have to be in this business, and a project belongs to one customer, so it
 * brings its customer with it.
 */
async function resolveLinks(
  db: TavelleDb,
  where: Where,
  input: { customerId?: string | null; projectId?: string | null; assigneeUserId?: string | null },
) {
  let clientId = input.customerId ?? null;
  const projectId = input.projectId ?? null;
  if (projectId) {
    const project = await db
      .select({ clientId: projects.clientId })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.orgId, where.orgId), eq(projects.businessId, where.businessId)))
      .get();
    if (!project) return { error: "project_not_found" as const };
    if (clientId && clientId !== project.clientId) return { error: "project_customer_mismatch" as const };
    clientId = project.clientId;
  }
  if (clientId) {
    const customer = await db
      .select({ id: clients.id })
      .from(clients)
      .where(
        and(
          eq(clients.id, clientId),
          eq(clients.orgId, where.orgId),
          eq(clients.businessId, where.businessId),
          isNull(clients.deletedAt),
        ),
      )
      .get();
    if (!customer) return { error: "customer_not_found" as const };
  }
  if (input.assigneeUserId && !(await ownerIsMember(db, where.orgId, input.assigneeUserId))) {
    return { error: "assignee_not_member" as const };
  }
  return { clientId, projectId };
}

export async function createTask(
  db: TavelleDb,
  where: Where,
  input: TaskCreateInput,
  userId: string,
  opts: { messageId?: string; pageId?: string } = {},
) {
  const links = await resolveLinks(db, where, input);
  if ("error" in links) return { error: links.error };
  const now = new Date();
  const row: TaskRow = {
    id: newId(),
    orgId: where.orgId,
    businessId: where.businessId,
    title: input.title,
    notes: input.notes,
    dueDate: input.dueDate ?? null,
    // Someone who writes themselves a task is the one doing it, unless they say otherwise.
    assigneeUserId: input.assigneeUserId === undefined ? userId : input.assigneeUserId,
    clientId: links.clientId,
    projectId: links.projectId,
    messageId: opts.messageId ?? null,
    pageId: opts.pageId ?? null,
    doneAt: null,
    doneByUserId: null,
    createdByUserId: userId,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(tasks).values(row);
  return { found: (await getTask(db, where, row.id))! };
}

export async function updateTask(
  db: TavelleDb,
  where: Where,
  row: TaskRow,
  input: TaskUpdateInput,
  userId: string,
) {
  const linksChanged =
    input.customerId !== undefined || input.projectId !== undefined || input.assigneeUserId !== undefined;
  let links = { clientId: row.clientId, projectId: row.projectId };
  if (linksChanged) {
    const resolved = await resolveLinks(db, where, {
      customerId: input.customerId !== undefined ? input.customerId : input.projectId ? null : row.clientId,
      projectId: input.projectId !== undefined ? input.projectId : row.projectId,
      assigneeUserId: input.assigneeUserId,
    });
    if ("error" in resolved) return { error: resolved.error };
    links = resolved;
  }
  const now = new Date();
  const finishing = input.done === true && row.doneAt === null;
  const reopening = input.done === false && row.doneAt !== null;
  const patch = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
    ...(input.assigneeUserId !== undefined ? { assigneeUserId: input.assigneeUserId } : {}),
    clientId: links.clientId,
    projectId: links.projectId,
    ...(finishing ? { doneAt: now, doneByUserId: userId } : {}),
    ...(reopening ? { doneAt: null, doneByUserId: null } : {}),
    updatedAt: now,
  };
  await db.update(tasks).set(patch).where(eq(tasks.id, row.id));
  return { found: (await getTask(db, where, row.id))!, finishing, reopening };
}

export async function removeTask(db: TavelleDb, row: TaskRow) {
  await db.delete(tasks).where(eq(tasks.id, row.id));
}
