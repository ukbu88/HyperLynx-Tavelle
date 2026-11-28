import { and, asc, eq, gte, isNull, lte, ne, or } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import {
  calendarEvents,
  clients,
  customerInvoices,
  financeRecurring,
  opportunities,
  projects,
  tasks,
  type TavelleDb,
} from "@tavelle/db";
import {
  sortCalendarItems,
  type CalendarEventCreateInput,
  type CalendarEventUpdateInput,
  type CalendarItem,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";

type Where = { orgId: string; businessId: string };
type EventRow = typeof calendarEvents.$inferSelect;
type Named = { event: EventRow; customerName: string | null; projectName: string | null };

export function serializeEvent(r: Named, pageId: string | null = null) {
  return {
    id: r.event.id,
    title: r.event.title,
    notes: r.event.notes,
    day: r.event.day,
    startTime: r.event.startTime,
    endTime: r.event.endTime,
    place: r.event.place,
    clientId: r.event.clientId,
    customerName: r.customerName,
    projectId: r.event.projectId,
    projectName: r.projectName,
    customerVisible: r.event.customerVisible,
    pageId,
    createdAt: r.event.createdAt.toISOString(),
  };
}

function eventsIn(where: Where) {
  return and(eq(calendarEvents.orgId, where.orgId), eq(calendarEvents.businessId, where.businessId));
}

export async function getEvent(db: TavelleDb, where: Where, id: string) {
  return db
    .select({ event: calendarEvents, customerName: clients.name, projectName: projects.name })
    .from(calendarEvents)
    .leftJoin(clients, eq(clients.id, calendarEvents.clientId))
    .leftJoin(projects, eq(projects.id, calendarEvents.projectId))
    .where(and(eq(calendarEvents.id, id), eventsIn(where)))
    .get();
}

/** A customer and project, checked rather than trusted; a project brings its customer. */
async function resolveLinks(
  db: TavelleDb,
  where: Where,
  input: { customerId?: string | null; projectId?: string | null },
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
  return { clientId, projectId };
}

export async function createEvent(db: TavelleDb, where: Where, input: CalendarEventCreateInput, userId: string) {
  const links = await resolveLinks(db, where, input);
  if ("error" in links) return { error: links.error };
  const now = new Date();
  const row: EventRow = {
    id: newId(),
    orgId: where.orgId,
    businessId: where.businessId,
    title: input.title,
    notes: input.notes,
    day: input.day,
    startTime: input.startTime ?? null,
    endTime: input.startTime ? (input.endTime ?? null) : null,
    place: input.place ?? null,
    clientId: links.clientId,
    projectId: links.projectId,
    // Only something with a customer can be shown to one.
    customerVisible: Boolean(links.clientId) && input.customerVisible,
    createdByUserId: userId,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(calendarEvents).values(row);
  return { found: (await getEvent(db, where, row.id))! };
}

export async function updateEvent(db: TavelleDb, where: Where, row: EventRow, input: CalendarEventUpdateInput) {
  let links = { clientId: row.clientId, projectId: row.projectId };
  if (input.customerId !== undefined || input.projectId !== undefined) {
    const resolved = await resolveLinks(db, where, {
      customerId: input.customerId !== undefined ? input.customerId : input.projectId ? null : row.clientId,
      projectId: input.projectId !== undefined ? input.projectId : row.projectId,
    });
    if ("error" in resolved) return { error: resolved.error };
    links = resolved;
  }
  const startTime = input.startTime !== undefined ? input.startTime : row.startTime;
  const endTime = input.endTime !== undefined ? input.endTime : row.endTime;
  if (endTime && (!startTime || endTime <= startTime)) return { error: "bad_times" as const };
  const visible = input.customerVisible ?? row.customerVisible;
  const patch = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    ...(input.day !== undefined ? { day: input.day } : {}),
    startTime,
    endTime: startTime ? endTime : null,
    ...(input.place !== undefined ? { place: input.place } : {}),
    clientId: links.clientId,
    projectId: links.projectId,
    customerVisible: Boolean(links.clientId) && visible,
    updatedAt: new Date(),
  };
  await db.update(calendarEvents).set(patch).where(eq(calendarEvents.id, row.id));
  const found = (await getEvent(db, where, row.id))!;
  return { found, newlyShown: found.event.customerVisible && !row.customerVisible };
}

export async function removeEvent(db: TavelleDb, row: EventRow) {
  await db.delete(calendarEvents).where(eq(calendarEvents.id, row.id));
}

/** What the calendar may show, by what is switched on and who is looking. */
export type FeedAccess = {
  sales: boolean;
  projects: boolean;
  tasks: boolean;
  /** Invoices and recurring payments: owners and admins with Finances on. */
  money: boolean;
};

/**
 * Every dated thing in the business between two days, inclusive: booked
 * events, and the dates Tavelle already holds elsewhere. Each item points
 * back at the record it came from.
 */
export async function calendarFeed(
  db: TavelleDb,
  where: Where,
  range: { from: string; to: string },
  access: FeedAccess,
): Promise<CalendarItem[]> {
  const { from, to } = range;
  // Every dated column here is a YYYY-MM-DD string, so text order is date order.
  const between = (col: AnySQLiteColumn) => and(gte(col, from), lte(col, to));
  const items: CalendarItem[] = [];

  const events = await db
    .select({ event: calendarEvents, customerName: clients.name })
    .from(calendarEvents)
    .leftJoin(clients, eq(clients.id, calendarEvents.clientId))
    .where(and(eventsIn(where), between(calendarEvents.day)))
    .orderBy(asc(calendarEvents.day))
    .limit(1000)
    .all();
  for (const r of events) {
    items.push({
      key: `event:${r.event.id}`,
      kind: "event",
      refId: r.event.id,
      day: r.event.day,
      startTime: r.event.startTime,
      endTime: r.event.endTime,
      title: r.event.title,
      clientId: r.event.clientId,
      customerName: r.customerName,
      done: false,
    });
  }

  if (access.tasks) {
    const rows = await db
      .select({ task: tasks, customerName: clients.name })
      .from(tasks)
      .leftJoin(clients, eq(clients.id, tasks.clientId))
      .where(
        and(
          eq(tasks.orgId, where.orgId),
          eq(tasks.businessId, where.businessId),
          between(tasks.dueDate),
        ),
      )
      .limit(1000)
      .all();
    for (const r of rows) {
      items.push({
        key: `task:${r.task.id}`,
        kind: "task",
        refId: r.task.id,
        day: r.task.dueDate!,
        startTime: null,
        endTime: null,
        title: r.task.title,
        clientId: r.task.clientId,
        customerName: r.customerName,
        done: r.task.doneAt !== null,
      });
    }
  }

  if (access.sales) {
    const rows = await db
      .select({ opp: opportunities, customerName: clients.name })
      .from(opportunities)
      .innerJoin(clients, eq(clients.id, opportunities.clientId))
      .where(
        and(
          eq(opportunities.orgId, where.orgId),
          eq(opportunities.businessId, where.businessId),
          eq(opportunities.status, "open"),
          isNull(clients.deletedAt),
          or(between(opportunities.nextFollowUp), between(opportunities.expectedCloseDate)),
        ),
      )
      .limit(1000)
      .all();
    for (const r of rows) {
      const base = { refId: r.opp.id, startTime: null, endTime: null, title: r.opp.title, clientId: r.opp.clientId, customerName: r.customerName, done: false };
      if (r.opp.nextFollowUp && r.opp.nextFollowUp >= from && r.opp.nextFollowUp <= to) {
        items.push({ ...base, key: `follow_up:${r.opp.id}`, kind: "follow_up", day: r.opp.nextFollowUp });
      }
      if (r.opp.expectedCloseDate && r.opp.expectedCloseDate >= from && r.opp.expectedCloseDate <= to) {
        items.push({ ...base, key: `expected_close:${r.opp.id}`, kind: "expected_close", day: r.opp.expectedCloseDate });
      }
    }
  }

  if (access.projects) {
    const rows = await db
      .select({ project: projects, customerName: clients.name })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(
        and(
          eq(projects.orgId, where.orgId),
          eq(projects.businessId, where.businessId),
          ne(projects.status, "done"),
          isNull(clients.deletedAt),
          between(projects.dueDate),
        ),
      )
      .limit(500)
      .all();
    for (const r of rows) {
      items.push({
        key: `project_due:${r.project.id}`,
        kind: "project_due",
        refId: r.project.id,
        day: r.project.dueDate!,
        startTime: null,
        endTime: null,
        title: r.project.name,
        clientId: r.project.clientId,
        customerName: r.customerName,
        done: false,
      });
    }
  }

  if (access.money) {
    const [invoices, recurring] = await Promise.all([
      db
        .select({ invoice: customerInvoices, customerName: clients.name })
        .from(customerInvoices)
        .innerJoin(clients, eq(clients.id, customerInvoices.clientId))
        .where(
          and(
            eq(customerInvoices.orgId, where.orgId),
            eq(customerInvoices.businessId, where.businessId),
            eq(customerInvoices.status, "due"),
            isNull(clients.deletedAt),
            between(customerInvoices.dueOn),
          ),
        )
        .limit(500)
        .all(),
      db
        .select({ item: financeRecurring, customerName: clients.name })
        .from(financeRecurring)
        .leftJoin(clients, eq(clients.id, financeRecurring.clientId))
        .where(
          and(
            eq(financeRecurring.orgId, where.orgId),
            eq(financeRecurring.businessId, where.businessId),
            eq(financeRecurring.active, true),
            between(financeRecurring.nextDue),
          ),
        )
        .limit(500)
        .all(),
    ]);
    for (const r of invoices) {
      items.push({
        key: `invoice_due:${r.invoice.id}`,
        kind: "invoice_due",
        refId: r.invoice.id,
        day: r.invoice.dueOn,
        startTime: null,
        endTime: null,
        title: `Invoice ${r.invoice.number}`,
        clientId: r.invoice.clientId,
        customerName: r.customerName,
        done: false,
      });
    }
    for (const r of recurring) {
      items.push({
        key: `payment:${r.item.id}`,
        kind: "payment",
        refId: r.item.id,
        day: r.item.nextDue,
        startTime: null,
        endTime: null,
        title: r.item.name,
        clientId: r.item.clientId,
        customerName: r.customerName,
        done: false,
      });
    }
  }

  return sortCalendarItems(items);
}

/** Meetings ahead that the business chose to show this customer. */
export async function meetingsForCustomer(
  db: TavelleDb,
  scope: Where & { clientId: string },
  today: string,
) {
  const rows = await db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eventsIn(scope),
        eq(calendarEvents.clientId, scope.clientId),
        eq(calendarEvents.customerVisible, true),
        gte(calendarEvents.day, today),
      ),
    )
    .orderBy(asc(calendarEvents.day), asc(calendarEvents.startTime))
    .limit(10)
    .all();
  return rows.map((e) => ({
    id: e.id,
    title: e.title,
    day: e.day,
    startTime: e.startTime,
    endTime: e.endTime,
    place: e.place,
  }));
}


