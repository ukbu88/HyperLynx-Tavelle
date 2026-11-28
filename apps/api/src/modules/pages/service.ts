import { and, desc, eq, inArray, isNull, like, or, sql } from "drizzle-orm";
import {
  calendarEvents,
  clients,
  pageLinks,
  pages,
  projects,
  tasks,
  user,
  type TavelleDb,
} from "@tavelle/db";
import {
  DocSchema,
  EMPTY_DOC,
  MAX_PAGE_BYTES,
  docMentions,
  docTaskItems,
  docText,
  mapTaskItems,
  pagePreview,
  pageTemplate,
  type DocNode,
  type MentionKind,
  type PageCreateInput,
  type PageKind,
  type PageUpdateInput,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";
import { createTask } from "../tasks/service.js";

type Where = { orgId: string; businessId: string };
type PageRow = typeof pages.$inferSelect;
type Named = {
  page: PageRow;
  customerName: string | null;
  projectName: string | null;
  updatedByName: string | null;
};

function pagesIn(where: Where) {
  return and(eq(pages.orgId, where.orgId), eq(pages.businessId, where.businessId), isNull(pages.archivedAt));
}

function selectNamed(db: TavelleDb) {
  return db
    .select({
      page: pages,
      customerName: clients.name,
      projectName: projects.name,
      updatedByName: sql<string | null>`coalesce(nullif(${user.name}, ''), ${user.email})`,
    })
    .from(pages)
    .leftJoin(clients, eq(clients.id, pages.clientId))
    .leftJoin(projects, eq(projects.id, pages.projectId))
    .leftJoin(user, eq(user.id, pages.updatedByUserId));
}

export function parseDoc(raw: string): DocNode {
  try {
    const parsed = DocSchema.safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.type === "doc" ? parsed.data : EMPTY_DOC;
  } catch {
    return EMPTY_DOC;
  }
}

export function serializePageSummary(r: Named) {
  return {
    id: r.page.id,
    title: r.page.title,
    kind: r.page.kind as PageKind,
    preview: pagePreview(r.page.kind as PageKind, r.page.text),
    parentId: r.page.parentId,
    clientId: r.page.clientId,
    customerName: r.customerName,
    projectId: r.page.projectId,
    projectName: r.projectName,
    eventId: r.page.eventId,
    updatedAt: r.page.updatedAt.toISOString(),
    updatedByName: r.updatedByName,
  };
}

export type PageFilter = {
  kind?: PageKind;
  /** Pages on this customer, or that mention them. */
  customerId?: string;
  /** Pages on this project, or that mention it. */
  projectId?: string;
  /** Only pages directly under this one; null for pages at the top. */
  parentId?: string | null;
  q?: string;
};

export async function listPages(db: TavelleDb, where: Where, filter: PageFilter = {}) {
  const mentioning = async (kind: MentionKind, id: string) =>
    (
      await db
        .select({ pageId: pageLinks.pageId })
        .from(pageLinks)
        .where(
          and(
            eq(pageLinks.orgId, where.orgId),
            eq(pageLinks.businessId, where.businessId),
            eq(pageLinks.kind, kind),
            eq(pageLinks.targetId, id),
          ),
        )
        .all()
    ).map((r) => r.pageId);

  const aboutCustomer = filter.customerId ? await mentioning("customer", filter.customerId) : [];
  const aboutProject = filter.projectId ? await mentioning("project", filter.projectId) : [];
  const q = filter.q?.trim().toLowerCase();

  return selectNamed(db)
    .where(
      and(
        pagesIn(where),
        filter.kind ? eq(pages.kind, filter.kind) : undefined,
        filter.customerId
          ? aboutCustomer.length > 0
            ? or(eq(pages.clientId, filter.customerId), inArray(pages.id, aboutCustomer))
            : eq(pages.clientId, filter.customerId)
          : undefined,
        filter.projectId
          ? aboutProject.length > 0
            ? or(eq(pages.projectId, filter.projectId), inArray(pages.id, aboutProject))
            : eq(pages.projectId, filter.projectId)
          : undefined,
        filter.parentId === null
          ? isNull(pages.parentId)
          : filter.parentId
            ? eq(pages.parentId, filter.parentId)
            : undefined,
        q ? or(like(sql`lower(${pages.title})`, `%${q}%`), like(sql`lower(${pages.text})`, `%${q}%`)) : undefined,
      ),
    )
    .orderBy(desc(pages.updatedAt))
    .limit(500)
    .all();
}

export async function getPageRow(db: TavelleDb, where: Where, id: string) {
  return selectNamed(db).where(and(eq(pages.id, id), pagesIn(where))).get();
}

/**
 * A checklist item made into a task follows the task: open the page and the
 * box shows whether the task has been done since.
 */
async function withTaskStates(db: TavelleDb, where: Where, doc: DocNode) {
  const ids = docTaskItems(doc)
    .map((i) => i.taskId)
    .filter((id): id is string => Boolean(id));
  if (ids.length === 0) return doc;
  const rows = await db
    .select({ id: tasks.id, doneAt: tasks.doneAt })
    .from(tasks)
    .where(and(inArray(tasks.id, ids), eq(tasks.orgId, where.orgId), eq(tasks.businessId, where.businessId)))
    .all();
  const done = new Map(rows.map((r) => [r.id, r.doneAt !== null]));
  return mapTaskItems(doc, (item) =>
    item.taskId && done.has(item.taskId) && done.get(item.taskId) !== item.checked
      ? { checked: done.get(item.taskId)! }
      : null,
  );
}

/** The whole page, as it should be shown now. */
export async function loadPage(db: TavelleDb, where: Where, found: Named) {
  const [content, children, parent, event] = await Promise.all([
    withTaskStates(db, where, parseDoc(found.page.content)),
    db
      .select({ id: pages.id, title: pages.title, kind: pages.kind })
      .from(pages)
      .where(and(pagesIn(where), eq(pages.parentId, found.page.id)))
      .orderBy(pages.createdAt)
      .all(),
    found.page.parentId
      ? db.select({ title: pages.title }).from(pages).where(and(pagesIn(where), eq(pages.id, found.page.parentId))).get()
      : null,
    found.page.eventId
      ? db
          .select({ id: calendarEvents.id, title: calendarEvents.title, day: calendarEvents.day, startTime: calendarEvents.startTime })
          .from(calendarEvents)
          .where(eq(calendarEvents.id, found.page.eventId))
          .get()
      : null,
  ]);
  return {
    ...serializePageSummary(found),
    content,
    children: children.map((c) => ({ id: c.id, title: c.title, kind: c.kind as PageKind })),
    parentTitle: parent?.title ?? null,
    event: event ?? null,
    createdAt: found.page.createdAt.toISOString(),
  };
}

/** A customer, project and parent page, checked rather than trusted; a project brings its customer. */
async function resolveLinks(
  db: TavelleDb,
  where: Where,
  input: { customerId?: string | null; projectId?: string | null; parentId?: string | null },
  self?: string,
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
      .where(and(eq(clients.id, clientId), eq(clients.orgId, where.orgId), eq(clients.businessId, where.businessId), isNull(clients.deletedAt)))
      .get();
    if (!customer) return { error: "customer_not_found" as const };
  }
  const parentId = input.parentId ?? null;
  if (parentId) {
    if (parentId === self) return { error: "parent_is_self" as const };
    // Walk up from the new parent: a page can't end up inside itself.
    let cursor: string | null = parentId;
    for (let depth = 0; cursor && depth < 50; depth += 1) {
      if (cursor === self) return { error: "parent_is_self" as const };
      const up: { parentId: string | null } | undefined = await db
        .select({ parentId: pages.parentId })
        .from(pages)
        .where(and(pagesIn(where), eq(pages.id, cursor)))
        .get();
      if (!up) return depth === 0 ? { error: "parent_not_found" as const } : { clientId, projectId, parentId };
      cursor = up.parentId;
    }
  }
  return { clientId, projectId, parentId };
}

export async function createPage(db: TavelleDb, where: Where, input: PageCreateInput, userId: string) {
  let { title } = input;
  let customerId = input.customerId ?? null;
  let projectId = input.projectId ?? null;
  let eventId: string | null = null;
  if (input.eventId) {
    const event = await db
      .select()
      .from(calendarEvents)
      .where(and(eq(calendarEvents.id, input.eventId), eq(calendarEvents.orgId, where.orgId), eq(calendarEvents.businessId, where.businessId)))
      .get();
    if (!event) return { error: "event_not_found" as const };
    eventId = event.id;
    customerId = customerId ?? event.clientId;
    projectId = projectId ?? event.projectId;
    title = title || `Notes: ${event.title}`;
  }
  const links = await resolveLinks(db, where, { customerId, projectId, parentId: input.parentId });
  if ("error" in links) return { error: links.error };
  const kind = eventId ? "meeting" : input.kind;
  const doc = pageTemplate(kind);
  const now = new Date();
  const row: PageRow = {
    id: newId(),
    orgId: where.orgId,
    businessId: where.businessId,
    title: title.slice(0, 200),
    kind,
    content: JSON.stringify(doc),
    text: docText(doc),
    parentId: links.parentId,
    clientId: links.clientId,
    projectId: links.projectId,
    eventId,
    createdByUserId: userId,
    updatedByUserId: userId,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(pages).values(row);
  return { found: (await getPageRow(db, where, row.id))! };
}

/** Rebuilds what a page mentions, keeping only records that are really in this business. */
async function rebuildLinks(db: TavelleDb, where: Where, pageId: string, doc: DocNode) {
  await db.delete(pageLinks).where(eq(pageLinks.pageId, pageId));
  const mentions = docMentions(doc);
  if (mentions.length === 0) return;
  const idsOf = (kind: MentionKind) => mentions.filter((m) => m.kind === kind).map((m) => m.id);
  const [cs, ps, ts] = await Promise.all([
    idsOf("customer").length
      ? db.select({ id: clients.id }).from(clients).where(and(inArray(clients.id, idsOf("customer")), eq(clients.orgId, where.orgId), eq(clients.businessId, where.businessId))).all()
      : [],
    idsOf("project").length
      ? db.select({ id: projects.id }).from(projects).where(and(inArray(projects.id, idsOf("project")), eq(projects.orgId, where.orgId), eq(projects.businessId, where.businessId))).all()
      : [],
    idsOf("task").length
      ? db.select({ id: tasks.id }).from(tasks).where(and(inArray(tasks.id, idsOf("task")), eq(tasks.orgId, where.orgId), eq(tasks.businessId, where.businessId))).all()
      : [],
  ]);
  const real = new Set([...cs.map((r) => `customer:${r.id}`), ...ps.map((r) => `project:${r.id}`), ...ts.map((r) => `task:${r.id}`)]);
  const rows = mentions
    .filter((m) => real.has(`${m.kind}:${m.id}`))
    .map((m) => ({ id: newId(), orgId: where.orgId, businessId: where.businessId, pageId, kind: m.kind, targetId: m.id }));
  if (rows.length > 0) await db.insert(pageLinks).values(rows);
}

/**
 * Ticking a checklist item that became a task ticks the task, and unticking
 * it reopens the task: the page and the task list never disagree for long.
 */
async function syncTasksFromDoc(db: TavelleDb, where: Where, doc: DocNode, userId: string) {
  const linked = docTaskItems(doc).filter((i): i is typeof i & { taskId: string } => Boolean(i.taskId));
  if (linked.length === 0) return;
  const rows = await db
    .select({ id: tasks.id, doneAt: tasks.doneAt })
    .from(tasks)
    .where(and(inArray(tasks.id, linked.map((i) => i.taskId)), eq(tasks.orgId, where.orgId), eq(tasks.businessId, where.businessId)))
    .all();
  const now = new Date();
  for (const row of rows) {
    const item = linked.find((i) => i.taskId === row.id)!;
    const done = row.doneAt !== null;
    if (item.checked === done) continue;
    await db
      .update(tasks)
      .set(item.checked ? { doneAt: now, doneByUserId: userId, updatedAt: now } : { doneAt: null, doneByUserId: null, updatedAt: now })
      .where(eq(tasks.id, row.id));
  }
}

export async function updatePage(db: TavelleDb, where: Where, row: PageRow, input: PageUpdateInput, userId: string) {
  let links = { clientId: row.clientId, projectId: row.projectId, parentId: row.parentId };
  if (input.customerId !== undefined || input.projectId !== undefined || input.parentId !== undefined) {
    const resolved = await resolveLinks(
      db,
      where,
      {
        customerId: input.customerId !== undefined ? input.customerId : input.projectId ? null : row.clientId,
        projectId: input.projectId !== undefined ? input.projectId : row.projectId,
        parentId: input.parentId !== undefined ? input.parentId : row.parentId,
      },
      row.id,
    );
    if ("error" in resolved) return { error: resolved.error };
    links = resolved;
  }

  let contentPatch = {};
  if (input.content) {
    if (input.content.type !== "doc") return { error: "bad_content" as const };
    const json = JSON.stringify(input.content);
    if (json.length > MAX_PAGE_BYTES) return { error: "too_long" as const };
    contentPatch = { content: json, text: docText(input.content) };
    await syncTasksFromDoc(db, where, input.content, userId);
    await rebuildLinks(db, where, row.id, input.content);
  }

  const patch = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...contentPatch,
    clientId: links.clientId,
    projectId: links.projectId,
    parentId: links.parentId,
    updatedByUserId: userId,
    updatedAt: new Date(),
  };
  await db.update(pages).set(patch).where(eq(pages.id, row.id));
  return { found: (await getPageRow(db, where, row.id))! };
}

/** Archiving hides a page; pages under it move up a level so nothing is lost with it. */
export async function archivePage(db: TavelleDb, where: Where, row: PageRow) {
  await db.update(pages).set({ parentId: row.parentId }).where(and(pagesIn(where), eq(pages.parentId, row.id)));
  await db.update(pages).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(pages.id, row.id));
}

/**
 * Turns each open checklist item that isn't a task yet into one: on the page's
 * customer and project, remembering the page it came from. Returns how many.
 */
export async function makeTasksFromChecklist(db: TavelleDb, where: Where, row: PageRow, userId: string) {
  const doc = parseDoc(row.content);
  const todo = docTaskItems(doc)
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.checked && !item.taskId && item.text);
  if (todo.length === 0) return { made: 0, found: (await getPageRow(db, where, row.id))! };
  const made = new Map<number, string>();
  for (const { item, index } of todo) {
    const created = await createTask(
      db,
      where,
      // A mention reads as the plain name in a task's title.
      { title: item.text.replace(/(^|\s)@(?=\S)/g, "$1").trim().slice(0, 200), notes: "", customerId: row.clientId, projectId: row.projectId },
      userId,
      { pageId: row.id },
    );
    if (!("error" in created)) made.set(index, created.found.task.id);
  }
  const next = mapTaskItems(doc, (_item, index) => (made.has(index) ? { taskId: made.get(index)! } : null));
  await db
    .update(pages)
    .set({ content: JSON.stringify(next), updatedByUserId: userId, updatedAt: new Date() })
    .where(eq(pages.id, row.id));
  return { made: made.size, found: (await getPageRow(db, where, row.id))! };
}

/** For a set of meetings: the notes page written for each, if any. */
export async function pageIdsForEvents(db: TavelleDb, where: Where, eventIds: string[]) {
  const out = new Map<string, string>();
  if (eventIds.length === 0) return out;
  const rows = await db
    .select({ id: pages.id, eventId: pages.eventId })
    .from(pages)
    .where(and(pagesIn(where), inArray(pages.eventId, eventIds)))
    .orderBy(desc(pages.createdAt))
    .all();
  for (const r of rows) if (r.eventId && !out.has(r.eventId)) out.set(r.eventId, r.id);
  return out;
}
