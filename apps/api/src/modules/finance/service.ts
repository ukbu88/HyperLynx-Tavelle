import { and, asc, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { clients, financeEntries, financeRecurring, projects, type TavelleDb } from "@tavelle/db";
import {
  addDays,
  basQuarter,
  gstPortion,
  lastMonths,
  monthOf,
  monthRange,
  monthlyEquivalentCents,
  nextDueAfter,
  type FinanceEntryCreateInput,
  type FinanceEntryUpdateInput,
  type Frequency,
  type RecurringCreateInput,
  type RecurringUpdateInput,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";

type Where = { orgId: string; businessId: string };
type EntryRow = typeof financeEntries.$inferSelect;
type RecurringRow = typeof financeRecurring.$inferSelect;

export function serializeEntry(
  e: EntryRow,
  names: { customerName: string | null; projectName: string | null },
) {
  return {
    id: e.id,
    date: e.entryDate,
    direction: e.direction as "in" | "out",
    amountCents: e.amountCents,
    gstCents: e.gstCents,
    category: e.category,
    description: e.description,
    clientId: e.clientId,
    customerName: names.customerName,
    projectId: e.projectId,
    projectName: names.projectName,
    recurringId: e.recurringId,
    createdAt: e.createdAt.toISOString(),
  };
}

export function serializeRecurring(r: RecurringRow, customerName: string | null) {
  return {
    id: r.id,
    name: r.name,
    direction: r.direction as "in" | "out",
    amountCents: r.amountCents,
    gstIncluded: r.gstIncluded,
    category: r.category,
    frequency: r.frequency as Frequency,
    nextDue: r.nextDue,
    clientId: r.clientId,
    customerName,
    active: r.active,
  };
}

function entriesIn(where: Where) {
  return and(eq(financeEntries.orgId, where.orgId), eq(financeEntries.businessId, where.businessId));
}

function recurringIn(where: Where) {
  return and(
    eq(financeRecurring.orgId, where.orgId),
    eq(financeRecurring.businessId, where.businessId),
  );
}

/** A customer or project id only counts if it belongs to this business. */
async function checkLinks(
  db: TavelleDb,
  where: Where,
  links: { customerId?: string | null; projectId?: string | null },
) {
  let clientId = links.customerId ?? null;
  if (clientId) {
    const row = await db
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
    if (!row) return { error: "customer_not_found" as const };
  }
  const projectId = links.projectId ?? null;
  if (projectId) {
    const row = await db
      .select({ id: projects.id, clientId: projects.clientId })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.orgId, where.orgId),
          eq(projects.businessId, where.businessId),
        ),
      )
      .get();
    if (!row) return { error: "project_not_found" as const };
    // A project settles the customer: the two can never disagree.
    if (clientId && clientId !== row.clientId) return { error: "project_customer_mismatch" as const };
    clientId = row.clientId;
  }
  return { clientId, projectId };
}

/* ——— Entries ——— */

export async function listEntries(
  db: TavelleDb,
  where: Where,
  filter: { from?: string; to?: string; customerId?: string } = {},
) {
  return db
    .select({ entry: financeEntries, customerName: clients.name, projectName: projects.name })
    .from(financeEntries)
    .leftJoin(clients, eq(clients.id, financeEntries.clientId))
    .leftJoin(projects, eq(projects.id, financeEntries.projectId))
    .where(
      and(
        entriesIn(where),
        filter.from ? gte(financeEntries.entryDate, filter.from) : undefined,
        filter.to ? lte(financeEntries.entryDate, filter.to) : undefined,
        filter.customerId ? eq(financeEntries.clientId, filter.customerId) : undefined,
      ),
    )
    .orderBy(desc(financeEntries.entryDate), desc(financeEntries.createdAt))
    .limit(2000)
    .all();
}

async function entryWithNames(db: TavelleDb, where: Where, entryId: string) {
  return db
    .select({ entry: financeEntries, customerName: clients.name, projectName: projects.name })
    .from(financeEntries)
    .leftJoin(clients, eq(clients.id, financeEntries.clientId))
    .leftJoin(projects, eq(projects.id, financeEntries.projectId))
    .where(and(eq(financeEntries.id, entryId), entriesIn(where)))
    .get();
}

export async function createEntry(
  db: TavelleDb,
  where: Where,
  input: FinanceEntryCreateInput,
  userId: string,
  recurringId: string | null = null,
) {
  const links = await checkLinks(db, where, input);
  if ("error" in links) return { error: links.error };
  const now = new Date();
  const row: EntryRow = {
    id: newId(),
    orgId: where.orgId,
    businessId: where.businessId,
    entryDate: input.date,
    direction: input.direction,
    amountCents: input.amountCents,
    gstCents: gstPortion(input.amountCents, input.gstIncluded),
    category: input.category,
    description: input.description,
    clientId: links.clientId,
    projectId: links.projectId,
    recurringId,
    createdByUserId: userId,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(financeEntries).values(row);
  return { found: (await entryWithNames(db, where, row.id))! };
}

export async function updateEntry(
  db: TavelleDb,
  where: Where,
  entryId: string,
  input: FinanceEntryUpdateInput,
) {
  const found = await entryWithNames(db, where, entryId);
  if (!found) return { error: "not_found" as const };
  const row = found.entry;

  const touchesLinks = input.customerId !== undefined || input.projectId !== undefined;
  const links = touchesLinks
    ? await checkLinks(db, where, {
        customerId: input.customerId !== undefined ? input.customerId : row.clientId,
        projectId: input.projectId !== undefined ? input.projectId : row.projectId,
      })
    : { clientId: row.clientId, projectId: row.projectId };
  if ("error" in links) return { error: links.error };

  const amountCents = input.amountCents ?? row.amountCents;
  // GST follows the amount: keep "includes GST" as it was unless it is being changed.
  const gstIncluded = input.gstIncluded ?? row.gstCents > 0;
  await db
    .update(financeEntries)
    .set({
      ...(input.date !== undefined ? { entryDate: input.date } : {}),
      ...(input.direction !== undefined ? { direction: input.direction } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      amountCents,
      gstCents: gstPortion(amountCents, gstIncluded),
      clientId: links.clientId,
      projectId: links.projectId,
      updatedAt: new Date(),
    })
    .where(eq(financeEntries.id, row.id));
  return { found: (await entryWithNames(db, where, row.id))! };
}

export async function removeEntry(db: TavelleDb, where: Where, entryId: string) {
  const found = await entryWithNames(db, where, entryId);
  if (!found) return null;
  await db.delete(financeEntries).where(eq(financeEntries.id, found.entry.id));
  return found.entry;
}

/* ——— Recurring items ——— */

export async function listRecurring(db: TavelleDb, where: Where) {
  return db
    .select({ item: financeRecurring, customerName: clients.name })
    .from(financeRecurring)
    .leftJoin(clients, eq(clients.id, financeRecurring.clientId))
    .where(recurringIn(where))
    .orderBy(desc(financeRecurring.active), asc(financeRecurring.nextDue), asc(financeRecurring.name))
    .all();
}

async function recurringWithName(db: TavelleDb, where: Where, id: string) {
  return db
    .select({ item: financeRecurring, customerName: clients.name })
    .from(financeRecurring)
    .leftJoin(clients, eq(clients.id, financeRecurring.clientId))
    .where(and(eq(financeRecurring.id, id), recurringIn(where)))
    .get();
}

export async function createRecurring(db: TavelleDb, where: Where, input: RecurringCreateInput) {
  const links = await checkLinks(db, where, { customerId: input.customerId });
  if ("error" in links) return { error: links.error };
  const now = new Date();
  const row: RecurringRow = {
    id: newId(),
    orgId: where.orgId,
    businessId: where.businessId,
    name: input.name,
    direction: input.direction,
    amountCents: input.amountCents,
    gstIncluded: input.gstIncluded,
    category: input.category,
    frequency: input.frequency,
    nextDue: input.nextDue,
    clientId: links.clientId,
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(financeRecurring).values(row);
  return { found: (await recurringWithName(db, where, row.id))! };
}

export async function updateRecurring(
  db: TavelleDb,
  where: Where,
  id: string,
  input: RecurringUpdateInput,
) {
  const found = await recurringWithName(db, where, id);
  if (!found) return { error: "not_found" as const };
  let clientId = found.item.clientId;
  if (input.customerId !== undefined) {
    const links = await checkLinks(db, where, { customerId: input.customerId });
    if ("error" in links) return { error: links.error };
    clientId = links.clientId;
  }
  await db
    .update(financeRecurring)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.direction !== undefined ? { direction: input.direction } : {}),
      ...(input.amountCents !== undefined ? { amountCents: input.amountCents } : {}),
      ...(input.gstIncluded !== undefined ? { gstIncluded: input.gstIncluded } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.frequency !== undefined ? { frequency: input.frequency } : {}),
      ...(input.nextDue !== undefined ? { nextDue: input.nextDue } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      clientId,
      updatedAt: new Date(),
    })
    .where(eq(financeRecurring.id, found.item.id));
  return { found: (await recurringWithName(db, where, id))! };
}

export async function removeRecurring(db: TavelleDb, where: Where, id: string) {
  const found = await recurringWithName(db, where, id);
  if (!found) return null;
  // Entries already recorded from it stay in the ledger (recurring_id becomes null).
  await db.delete(financeRecurring).where(eq(financeRecurring.id, found.item.id));
  return found.item;
}

/**
 * Records one occurrence: a ledger entry on the day it happened, and the item
 * moves on to its next due date. Nothing is ever recorded without this call.
 */
export async function recordRecurring(
  db: TavelleDb,
  where: Where,
  id: string,
  input: { date: string; amountCents?: number },
  userId: string,
) {
  const found = await recurringWithName(db, where, id);
  if (!found) return { error: "not_found" as const };
  const item = found.item;
  if (!item.active) return { error: "paused" as const };
  const created = await createEntry(
    db,
    where,
    {
      date: input.date,
      direction: item.direction as "in" | "out",
      amountCents: input.amountCents ?? item.amountCents,
      gstIncluded: item.gstIncluded,
      category: item.category,
      description: item.name,
      customerId: item.clientId,
      projectId: null,
    },
    userId,
    item.id,
  );
  if ("error" in created) return { error: created.error };
  const nextDue = nextDueAfter(item.nextDue, item.frequency as Frequency);
  await db
    .update(financeRecurring)
    .set({ nextDue, updatedAt: new Date() })
    .where(eq(financeRecurring.id, item.id));
  return { entry: created.found, nextDue };
}

/* ——— Summary: what the Finances page and the Overview read ——— */

type Money = {
  direction: string;
  amountCents: number;
  gstCents: number;
  date: string;
  /** Whether it was recorded from a recurring item. */
  recurring: boolean;
};

/** Totals worked out from plain rows, so the sums can be tested without a database. */
export function summarise(
  entries: Money[],
  recurring: Array<{
    amountCents: number;
    direction: string;
    frequency: string;
    active: boolean;
    nextDue: string;
  }>,
  today: string,
  monthCount: number,
) {
  const months = lastMonths(today, monthCount).map((month) => ({
    month,
    inCents: 0,
    outCents: 0,
    recurringOutCents: 0,
  }));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const quarter = basQuarter(today);
  let collectedCents = 0;
  let paidCents = 0;
  for (const e of entries) {
    const bucket = byMonth.get(monthOf(e.date));
    if (bucket) {
      if (e.direction === "in") bucket.inCents += e.amountCents;
      else {
        bucket.outCents += e.amountCents;
        if (e.recurring) bucket.recurringOutCents += e.amountCents;
      }
    }
    if (e.date >= quarter.from && e.date <= quarter.to) {
      if (e.direction === "in") collectedCents += e.gstCents;
      else paidCents += e.gstCents;
    }
  }
  const active = recurring.filter((r) => r.active);
  const monthly = (direction: string) =>
    active
      .filter((r) => r.direction === direction)
      .reduce((sum, r) => sum + monthlyEquivalentCents(r.amountCents, r.frequency as Frequency), 0);
  const soon = addDays(today, 14);
  const current = byMonth.get(monthOf(today))!;
  return {
    months,
    thisMonth: { inCents: current.inCents, outCents: current.outCents },
    gst: { ...quarter, collectedCents, paidCents },
    recurring: { monthlyInCents: monthly("in"), monthlyOutCents: monthly("out") },
    dueIndexes: recurring.flatMap((r, i) => (r.active && r.nextDue <= soon ? [i] : [])),
  };
}

export async function buildSummary(db: TavelleDb, where: Where, today: string, monthCount = 6) {
  const firstMonth = lastMonths(today, monthCount)[0]!;
  const quarter = basQuarter(today);
  const from = [monthRange(firstMonth).from, quarter.from].sort()[0]!;
  const [entries, recurring] = await Promise.all([
    db
      .select({
        direction: financeEntries.direction,
        amountCents: financeEntries.amountCents,
        gstCents: financeEntries.gstCents,
        date: financeEntries.entryDate,
        recurringId: financeEntries.recurringId,
      })
      .from(financeEntries)
      .where(and(entriesIn(where), gte(financeEntries.entryDate, from)))
      .all(),
    listRecurring(db, where),
  ]);
  const totals = summarise(
    entries.map((e) => ({ ...e, recurring: e.recurringId !== null })),
    recurring.map((r) => r.item),
    today,
    monthCount,
  );
  const { dueIndexes, ...rest } = totals;
  return {
    ...rest,
    due: dueIndexes.map((i) => serializeRecurring(recurring[i]!.item, recurring[i]!.customerName)),
  };
}
