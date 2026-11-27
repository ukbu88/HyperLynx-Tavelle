import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  clients,
  customerFiles,
  customerInvoices,
  financeRecurring,
  type TavelleDb,
} from "@tavelle/db";
import {
  gstPortion,
  invoiceStatusBlocker,
  type Frequency,
  type InvoiceCreateInput,
  type InvoiceUpdateInput,
  type PaymentDetails,
  type PortalBilling,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";
import { createEntry, removeEntry } from "../finance/service.js";
import type { CustomerScope } from "./onboarding.js";

type InvoiceRow = typeof customerInvoices.$inferSelect;
type FileRow = typeof customerFiles.$inferSelect;
type Where = { orgId: string; businessId: string };

function invoiceWhere(scope: CustomerScope) {
  return and(
    eq(customerInvoices.orgId, scope.orgId),
    eq(customerInvoices.businessId, scope.businessId),
    eq(customerInvoices.clientId, scope.clientId),
  );
}

function fileView(files: FileRow[], fileId: string | null) {
  const f = fileId ? files.find((x) => x.id === fileId) : undefined;
  return f ? { id: f.id, name: f.name, size: f.size } : null;
}

/** The customer's copy: nothing about the ledger, and never a voided invoice. */
export function serializeInvoiceForCustomer(i: InvoiceRow, files: FileRow[]) {
  return {
    id: i.id,
    number: i.number,
    title: i.title,
    amountCents: i.amountCents,
    gstCents: i.gstCents,
    issuedOn: i.issuedOn,
    dueOn: i.dueOn,
    status: i.status as "due" | "paid",
    paidOn: i.paidOn,
    claimedPaidAt: i.claimedPaidAt?.toISOString() ?? null,
    file: fileView(files, i.fileId),
    addedAt: i.createdAt.toISOString(),
  };
}

/** The staff view. */
export function serializeInvoice(i: InvoiceRow, files: FileRow[]) {
  return {
    ...serializeInvoiceForCustomer(i, files),
    status: i.status as "due" | "paid" | "void",
    clientId: i.clientId,
    claimedByName: i.claimedByName,
    entryId: i.entryId,
    createdAt: i.createdAt.toISOString(),
  };
}

async function filesFor(db: TavelleDb, rows: InvoiceRow[]) {
  const ids = [...new Set(rows.map((r) => r.fileId).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return [];
  return db.select().from(customerFiles).where(inArray(customerFiles.id, ids)).all();
}

/** A customer's invoices: unpaid first by due day, then the rest newest first. */
export async function listInvoices(
  db: TavelleDb,
  scope: CustomerScope,
  opts: { forCustomer?: boolean } = {},
) {
  const all = await db
    .select()
    .from(customerInvoices)
    .where(
      opts.forCustomer
        ? and(invoiceWhere(scope), ne(customerInvoices.status, "void"))
        : invoiceWhere(scope),
    )
    .orderBy(desc(customerInvoices.issuedOn), desc(customerInvoices.createdAt))
    .limit(500)
    .all();
  const due = all.filter((i) => i.status === "due").sort((a, b) => (a.dueOn < b.dueOn ? -1 : 1));
  const rows = [...due, ...all.filter((i) => i.status !== "due")];
  return { rows, files: await filesFor(db, rows) };
}

export async function createInvoice(
  db: TavelleDb,
  scope: CustomerScope,
  input: InvoiceCreateInput,
  userId: string,
) {
  let file: FileRow | undefined;
  if (input.fileId) {
    // The PDF has to be one of this customer's own files; never trust the id alone.
    file = await db
      .select()
      .from(customerFiles)
      .where(
        and(
          eq(customerFiles.id, input.fileId),
          eq(customerFiles.orgId, scope.orgId),
          eq(customerFiles.businessId, scope.businessId),
          eq(customerFiles.clientId, scope.clientId),
        ),
      )
      .get();
    if (!file) return { error: "file_not_found" as const };
    // An invoice is for the customer to read, so its file is shared with them.
    if (file.uploadedByKind === "staff" && !file.sharedWithCustomer) {
      await db
        .update(customerFiles)
        .set({ sharedWithCustomer: true })
        .where(eq(customerFiles.id, file.id));
      file = { ...file, sharedWithCustomer: true };
    }
  }
  const now = new Date();
  const row: InvoiceRow = {
    id: newId(),
    ...scope,
    number: input.number,
    title: input.title,
    amountCents: input.amountCents,
    gstCents: gstPortion(input.amountCents, input.gstIncluded),
    issuedOn: input.issuedOn,
    dueOn: input.dueOn,
    status: "due",
    paidOn: null,
    claimedPaidAt: null,
    claimedByName: null,
    fileId: file?.id ?? null,
    entryId: null,
    createdByUserId: userId,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(customerInvoices).values(row);
  return { invoice: row, files: file ? [file] : [] };
}

export async function getInvoiceInBusiness(db: TavelleDb, where: Where, invoiceId: string) {
  return db
    .select()
    .from(customerInvoices)
    .where(
      and(
        eq(customerInvoices.id, invoiceId),
        eq(customerInvoices.orgId, where.orgId),
        eq(customerInvoices.businessId, where.businessId),
      ),
    )
    .get();
}

/**
 * Settles, re-opens or voids an invoice. Marking it paid can put the money in
 * the ledger; marking it not paid again takes that entry back out, so the
 * ledger never counts money that didn't arrive.
 */
export async function setInvoiceStatus(
  db: TavelleDb,
  where: Where,
  invoice: InvoiceRow,
  input: InvoiceUpdateInput,
  userId: string,
) {
  const blocker = invoiceStatusBlocker(invoice.status, input.status);
  if (blocker) return { error: blocker };

  let entryId = invoice.entryId;
  if (input.status === "paid") {
    if (input.recordInFinances && !entryId) {
      const made = await createEntry(
        db,
        where,
        {
          date: input.paidOn!,
          direction: "in",
          amountCents: invoice.amountCents,
          gstIncluded: invoice.gstCents > 0,
          category: input.category ?? "Project work",
          description: `Invoice ${invoice.number}${invoice.title ? `: ${invoice.title}` : ""}`.slice(0, 300),
          customerId: invoice.clientId,
        },
        userId,
      );
      if ("error" in made) return { error: "The payment couldn’t be added to Finances." };
      entryId = made.found.entry.id;
    }
  } else if (entryId) {
    await removeEntry(db, where, entryId);
    entryId = null;
  }

  const patch = {
    status: input.status,
    paidOn: input.status === "paid" ? input.paidOn! : null,
    // Re-opening an invoice clears the customer's "I've paid" too: it is being asked for again.
    ...(input.status === "due" ? { claimedPaidAt: null, claimedByName: null } : {}),
    entryId,
    updatedAt: new Date(),
  };
  await db.update(customerInvoices).set(patch).where(eq(customerInvoices.id, invoice.id));
  return { invoice: { ...invoice, ...patch } as InvoiceRow };
}

/** Only an invoice whose money hasn't been counted can be removed outright. */
export async function removeInvoice(db: TavelleDb, invoice: InvoiceRow) {
  if (invoice.status === "paid") return { error: "Mark it as not paid first." };
  await db.delete(customerInvoices).where(eq(customerInvoices.id, invoice.id));
  return { removed: true as const };
}

/** The customer saying they have paid. It settles nothing; it tells the business to look. */
export async function claimInvoicePaid(db: TavelleDb, invoice: InvoiceRow, name: string) {
  if (invoice.status !== "due") return { error: "This invoice isn’t waiting to be paid." };
  const patch = { claimedPaidAt: new Date(), claimedByName: name, updatedAt: new Date() };
  await db.update(customerInvoices).set(patch).where(eq(customerInvoices.id, invoice.id));
  return { invoice: { ...invoice, ...patch } as InvoiceRow };
}

/** What this customer pays on a schedule: their active recurring items coming in. */
async function planFor(db: TavelleDb, scope: CustomerScope) {
  const rows = await db
    .select()
    .from(financeRecurring)
    .where(
      and(
        eq(financeRecurring.orgId, scope.orgId),
        eq(financeRecurring.businessId, scope.businessId),
        eq(financeRecurring.clientId, scope.clientId),
        eq(financeRecurring.direction, "in"),
        eq(financeRecurring.active, true),
      ),
    )
    .orderBy(asc(financeRecurring.nextDue))
    .all();
  return rows.map((r) => ({
    name: r.name,
    amountCents: r.amountCents,
    frequency: r.frequency as Frequency,
    nextDue: r.nextDue,
  }));
}

/** Everything the portal's billing screen shows for one customer. */
export async function buildBilling(
  db: TavelleDb,
  scope: CustomerScope,
  payment: PaymentDetails,
): Promise<PortalBilling> {
  const [plan, invoices] = await Promise.all([
    planFor(db, scope),
    listInvoices(db, scope, { forCustomer: true }),
  ]);
  return {
    plan,
    invoices: invoices.rows.map((i) => serializeInvoiceForCustomer(i, invoices.files)),
    payment,
    owingCents: invoices.rows
      .filter((i) => i.status === "due")
      .reduce((total, i) => total + i.amountCents, 0),
  };
}

/** Across the business: every invoice still unpaid, earliest due first. */
export async function listUnpaidInvoices(db: TavelleDb, where: Where) {
  return db
    .select({
      id: customerInvoices.id,
      clientId: customerInvoices.clientId,
      customerName: clients.name,
      number: customerInvoices.number,
      title: customerInvoices.title,
      amountCents: customerInvoices.amountCents,
      dueOn: customerInvoices.dueOn,
      claimedPaidAt: customerInvoices.claimedPaidAt,
    })
    .from(customerInvoices)
    .innerJoin(clients, eq(clients.id, customerInvoices.clientId))
    .where(
      and(
        eq(customerInvoices.orgId, where.orgId),
        eq(customerInvoices.businessId, where.businessId),
        eq(customerInvoices.status, "due"),
        isNull(clients.deletedAt),
      ),
    )
    .orderBy(asc(customerInvoices.dueOn))
    .limit(200)
    .all();
}
