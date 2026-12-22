import { and, desc, eq, isNull, ne, or, sql } from "drizzle-orm";
import {
  activityEvents,
  clientNotes,
  clients,
  contacts,
  memberships,
  opportunities,
  pipelineStages,
  user,
  type TavelleDb,
} from "@tavelle/db";
import type {
  ClientNotesCreateInput,
  ContactsCreateInput,
  ContactsUpdateInput,
  CustomersCreateInput,
  CustomersUpdateInput,
} from "@tavelle/contracts";
import { CustomerOps, ContactOps, ClientNoteOps } from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";
import type { BusinessTenantContext } from "../../env.js";
import { recordActivity } from "../activity/service.js";

function notDeleted() {
  return isNull(clients.deletedAt);
}

function isUniqueConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes("UNIQUE constraint failed") ||
    message.includes("contacts_one_primary_uidx")
  );
}

function businessScope(tenant: BusinessTenantContext) {
  return and(
    eq(clients.orgId, tenant.orgId),
    eq(clients.businessId, tenant.businessId),
  );
}

export async function listCustomers(
  db: TavelleDb,
  tenant: BusinessTenantContext,
) {
  return db
    .select()
    .from(clients)
    .where(and(businessScope(tenant), notDeleted()))
    .orderBy(desc(clients.createdAt))
    .all();
}

export type CustomerSummary = {
  primaryPhone: string | null;
  primaryEmail: string | null;
  openJobTitle: string | null;
  openJobStage: string | null;
  openJobCount: number;
};

/**
 * Lists customers enriched with primary contact (phone/email) and latest open job summary
 * using three flat tenant-scoped queries (no N+1).
 */
export async function listCustomersWithSummary(
  db: TavelleDb,
  tenant: BusinessTenantContext,
) {
  const [customerRows, contactRows, oppRows] = await Promise.all([
    listCustomers(db, tenant),
    db
      .select({
        clientId: contacts.clientId,
        phone: contacts.phone,
        email: contacts.email,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.orgId, tenant.orgId),
          eq(contacts.businessId, tenant.businessId),
        ),
      )
      .orderBy(desc(contacts.isPrimary), desc(contacts.createdAt))
      .all(),
    db
      .select({
        clientId: opportunities.clientId,
        title: opportunities.title,
        stageName: pipelineStages.name,
      })
      .from(opportunities)
      .leftJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId))
      .where(
        and(
          eq(opportunities.orgId, tenant.orgId),
          eq(opportunities.businessId, tenant.businessId),
          eq(opportunities.status, "open"),
        ),
      )
      .orderBy(desc(opportunities.updatedAt))
      .all(),
  ]);

  const contactByClient = new Map<string, { phone: string | null; email: string | null }>();
  for (const row of contactRows) {
    if (!contactByClient.has(row.clientId)) {
      contactByClient.set(row.clientId, {
        phone: row.phone ?? null,
        email: row.email ?? null,
      });
    }
  }

  const jobsByClient = new Map<
    string,
    { count: number; title: string | null; stage: string | null }
  >();
  for (const row of oppRows) {
    const existing = jobsByClient.get(row.clientId);
    if (!existing) {
      jobsByClient.set(row.clientId, {
        count: 1,
        title: row.title ?? null,
        stage: row.stageName ?? null,
      });
    } else {
      existing.count += 1;
    }
  }

  return customerRows.map((c) => {
    const contact = contactByClient.get(c.id);
    const job = jobsByClient.get(c.id);
    const summary: CustomerSummary = {
      primaryPhone: contact?.phone ?? null,
      primaryEmail: contact?.email ?? null,
      openJobTitle: job?.title ?? null,
      openJobStage: job?.stage ?? null,
      openJobCount: job?.count ?? 0,
    };
    return { ...c, ...summary };
  });
}

export async function getCustomerInTenant(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  customerId: string,
) {
  return db
    .select()
    .from(clients)
    .where(
      and(
        eq(clients.id, customerId),
        eq(clients.orgId, tenant.orgId),
        eq(clients.businessId, tenant.businessId),
        notDeleted(),
      ),
    )
    .get();
}

/** Detail columns present in an input, mapped to their stored form. */
function detailPatch(input: CustomersCreateInput | CustomersUpdateInput) {
  return {
    ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
    ...(input.customerType !== undefined ? { customerType: input.customerType } : {}),
    ...(input.abn !== undefined ? { abn: input.abn } : {}),
    ...(input.industry !== undefined ? { industry: input.industry } : {}),
    ...(input.website !== undefined ? { website: input.website } : {}),
    ...(input.websiteStatus !== undefined ? { websiteStatus: input.websiteStatus } : {}),
    ...(input.priority !== undefined ? { priority: input.priority } : {}),
    ...(input.instagram !== undefined ? { instagram: JSON.stringify(input.instagram) } : {}),
    ...(input.linkedin !== undefined ? { linkedin: JSON.stringify(input.linkedin) } : {}),
    ...(input.otherLinks !== undefined ? { otherLinks: JSON.stringify(input.otherLinks) } : {}),
    ...(input.externalId !== undefined ? { externalId: input.externalId } : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
    ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
    ...(input.billingAddress !== undefined ? { billingAddress: input.billingAddress } : {}),
    ...(input.businessAddress !== undefined ? { businessAddress: input.businessAddress } : {}),
    ...(input.tags !== undefined ? { tags: JSON.stringify(input.tags) } : {}),
  };
}

/** An owner must be an active member of the organisation — never trust the id alone. */
export async function ownerIsMember(db: TavelleDb, orgId: string, userId: string) {
  const row = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.orgId, orgId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .get();
  return Boolean(row);
}

/** Domain op: customers.create — orgId + businessId always from TenantContext. */
export async function createCustomer(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  input: CustomersCreateInput,
) {
  if (input.ownerUserId && !(await ownerIsMember(db, tenant.orgId, input.ownerUserId))) {
    return { error: "owner_not_member" as const };
  }
  const id = newId();
  const now = new Date();
  await db.insert(clients).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    name: input.name,
    status: input.status,
    ...detailPatch(input),
    createdAt: now,
    updatedAt: now,
  });

  await recordActivity(db, tenant, {
    action: CustomerOps.create,
    entityType: "customer",
    entityId: id,
    metadata: { name: input.name, status: input.status },
  });

  const customer = await getCustomerInTenant(db, tenant, id);
  if (!customer) throw new Error("customer missing after insert");
  return { customer };
}

/** Domain op: customers.update */
export async function updateCustomer(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  customerId: string,
  input: CustomersUpdateInput,
) {
  const existing = await getCustomerInTenant(db, tenant, customerId);
  if (!existing) return null;
  if (input.ownerUserId && !(await ownerIsMember(db, tenant.orgId, input.ownerUserId))) {
    return { error: "owner_not_member" as const };
  }

  const patch = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...detailPatch(input),
  };

  await db
    .update(clients)
    .set({ ...patch, updatedAt: new Date() })
    .where(
      and(
        eq(clients.id, customerId),
        eq(clients.orgId, tenant.orgId),
        eq(clients.businessId, tenant.businessId),
      ),
    );

  await recordActivity(db, tenant, {
    action: CustomerOps.update,
    entityType: "customer",
    entityId: customerId,
    metadata: {
      // What changed, not the values: enough for a readable history.
      changed: Object.keys(patch),
      ...(input.status !== undefined && input.status !== existing.status
        ? { status: input.status, previousStatus: existing.status }
        : {}),
    },
  });

  const customer = await getCustomerInTenant(db, tenant, customerId);
  if (!customer) return null;
  return { customer };
}

/** Domain op: customers.activity — everything recorded against this customer, newest first. */
export async function listCustomerActivity(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  customerId: string,
) {
  const customer = await getCustomerInTenant(db, tenant, customerId);
  if (!customer) return null;
  return db
    .select({
      id: activityEvents.id,
      action: activityEvents.action,
      entityType: activityEvents.entityType,
      entityId: activityEvents.entityId,
      metadata: activityEvents.metadata,
      createdAt: activityEvents.createdAt,
      actorName: user.name,
      actorEmail: user.email,
    })
    .from(activityEvents)
    .leftJoin(user, eq(user.id, activityEvents.actorUserId))
    .where(
      and(
        eq(activityEvents.orgId, tenant.orgId),
        eq(activityEvents.businessId, tenant.businessId),
        or(
          and(eq(activityEvents.entityType, "customer"), eq(activityEvents.entityId, customerId)),
          sql`json_extract(${activityEvents.metadata}, '$.clientId') = ${customerId}`,
        ),
      ),
    )
    .orderBy(desc(activityEvents.createdAt))
    .limit(200)
    .all();
}

export async function listContactsForCustomer(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
) {
  const customer = await getCustomerInTenant(db, tenant, clientId);
  if (!customer) return null;

  const rows = await db
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.orgId, tenant.orgId),
        eq(contacts.businessId, tenant.businessId),
        eq(contacts.clientId, clientId),
      ),
    )
    .orderBy(desc(contacts.isPrimary), desc(contacts.createdAt))
    .all();
  return rows;
}

export async function getContactInTenant(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contactId: string,
) {
  return db
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.orgId, tenant.orgId),
        eq(contacts.businessId, tenant.businessId),
      ),
    )
    .get();
}

/**
 * Domain op: contacts.create — one primary contact per customer.
 * Demotion + insert run in a single D1 batch (atomic); partial unique index
 * enforces the invariant under concurrency.
 */
export async function createContact(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  input: ContactsCreateInput,
) {
  const customer = await getCustomerInTenant(db, tenant, input.clientId);
  if (!customer) return { error: "customer_not_found" as const };

  const id = newId();
  const now = new Date();
  const isPrimary = input.isPrimary ?? false;

  const insert = db.insert(contacts).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    clientId: input.clientId,
    name: input.name,
    email: input.email ?? null,
    phone: input.phone ?? null,
    role: input.role ?? null,
    isPrimary,
    createdAt: now,
    updatedAt: now,
  });

  try {
    if (isPrimary) {
      const clear = db
        .update(contacts)
        .set({ isPrimary: false, updatedAt: now })
        .where(
          and(
            eq(contacts.orgId, tenant.orgId),
            eq(contacts.businessId, tenant.businessId),
            eq(contacts.clientId, input.clientId),
            eq(contacts.isPrimary, true),
          ),
        );
      await db.batch([clear, insert]);
    } else {
      await insert;
    }
  } catch (err) {
    if (isPrimary && isUniqueConstraintError(err)) {
      return { error: "primary_conflict" as const };
    }
    throw err;
  }

  await recordActivity(db, tenant, {
    action: ContactOps.create,
    entityType: "contact",
    entityId: id,
    metadata: {
      clientId: input.clientId,
      name: input.name,
      isPrimary,
    },
  });

  return {
    contact: {
      id,
      orgId: tenant.orgId,
      businessId: tenant.businessId,
      clientId: input.clientId,
      name: input.name,
      email: input.email ?? null,
      phone: input.phone ?? null,
      role: input.role ?? null,
      isPrimary,
      createdAt: now,
      updatedAt: now,
    },
  };
}

/**
 * Domain op: contacts.update
 * Primary replacement uses atomic batch + unique index (same as create).
 */
export async function updateContact(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contactId: string,
  input: ContactsUpdateInput,
) {
  const existing = await getContactInTenant(db, tenant, contactId);
  if (!existing) return null;

  const now = new Date();
  const next = {
    name: input.name ?? existing.name,
    email: input.email === undefined ? existing.email : input.email,
    phone: input.phone === undefined ? existing.phone : input.phone,
    role: input.role === undefined ? existing.role : input.role,
    isPrimary:
      input.isPrimary === undefined ? existing.isPrimary : input.isPrimary,
    updatedAt: now,
  };

  const write = db
    .update(contacts)
    .set(next)
    .where(
      and(
        eq(contacts.id, contactId),
        eq(contacts.orgId, tenant.orgId),
        eq(contacts.businessId, tenant.businessId),
      ),
    );

  try {
    if (next.isPrimary && !existing.isPrimary) {
      const clearOthers = db
        .update(contacts)
        .set({ isPrimary: false, updatedAt: now })
        .where(
          and(
            eq(contacts.orgId, tenant.orgId),
            eq(contacts.businessId, tenant.businessId),
            eq(contacts.clientId, existing.clientId),
            eq(contacts.isPrimary, true),
            ne(contacts.id, contactId),
          ),
        );
      await db.batch([clearOthers, write]);
    } else {
      await write;
    }
  } catch (err) {
    if (next.isPrimary && isUniqueConstraintError(err)) {
      return { error: "primary_conflict" as const };
    }
    throw err;
  }

  await recordActivity(db, tenant, {
    action: ContactOps.update,
    entityType: "contact",
    entityId: contactId,
    metadata: {
      clientId: existing.clientId,
      name: next.name,
      isPrimary: next.isPrimary,
    },
  });

  return {
    contact: {
      id: existing.id,
      orgId: existing.orgId,
      businessId: existing.businessId,
      clientId: existing.clientId,
      name: next.name,
      email: next.email,
      phone: next.phone,
      role: next.role,
      isPrimary: next.isPrimary,
      createdAt: existing.createdAt,
      updatedAt: now,
    },
  };
}

export async function listClientNotes(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
) {
  const customer = await getCustomerInTenant(db, tenant, clientId);
  if (!customer) return null;

  return db
    .select()
    .from(clientNotes)
    .where(
      and(
        eq(clientNotes.orgId, tenant.orgId),
        eq(clientNotes.businessId, tenant.businessId),
        eq(clientNotes.clientId, clientId),
      ),
    )
    .orderBy(desc(clientNotes.createdAt))
    .all();
}

/** Domain op: clientNotes.create */
export async function createClientNote(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  input: ClientNotesCreateInput,
) {
  const customer = await getCustomerInTenant(db, tenant, input.clientId);
  if (!customer) return { error: "customer_not_found" as const };

  const id = newId();
  const now = new Date();
  await db.insert(clientNotes).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    clientId: input.clientId,
    authorUserId: tenant.actorUserId,
    body: input.body,
    visibility: input.visibility ?? "internal",
    createdAt: now,
    updatedAt: now,
  });

  await recordActivity(db, tenant, {
    action: ClientNoteOps.create,
    entityType: "client_note",
    entityId: id,
    metadata: { clientId: input.clientId },
  });

  return {
    note: {
      id,
      orgId: tenant.orgId,
      businessId: tenant.businessId,
      clientId: input.clientId,
      body: input.body,
      visibility: input.visibility ?? "internal",
      authorUserId: tenant.actorUserId,
      createdAt: now,
    },
  };
}

async function getNoteInTenant(db: TavelleDb, tenant: BusinessTenantContext, noteId: string) {
  return db
    .select()
    .from(clientNotes)
    .where(
      and(
        eq(clientNotes.id, noteId),
        eq(clientNotes.orgId, tenant.orgId),
        eq(clientNotes.businessId, tenant.businessId),
      ),
    )
    .get();
}

/**
 * Domain ops: clientNotes.update / clientNotes.setVisibility.
 * Editing the text and sharing with the customer are recorded separately so the
 * history shows exactly when something became visible to them.
 */
export async function updateClientNote(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  noteId: string,
  input: { body?: string; visibility?: "internal" | "customer" },
) {
  const note = await getNoteInTenant(db, tenant, noteId);
  if (!note) return null;
  const patch = {
    ...(input.body !== undefined ? { body: input.body } : {}),
    ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
    updatedAt: new Date(),
  };
  await db.update(clientNotes).set(patch).where(eq(clientNotes.id, note.id));

  if (input.body !== undefined && input.body !== note.body) {
    await recordActivity(db, tenant, {
      action: ClientNoteOps.update,
      entityType: "client_note",
      entityId: note.id,
      metadata: { clientId: note.clientId },
    });
  }
  if (input.visibility !== undefined && input.visibility !== note.visibility) {
    await recordActivity(db, tenant, {
      action: ClientNoteOps.setVisibility,
      entityType: "client_note",
      entityId: note.id,
      metadata: { clientId: note.clientId, visibility: input.visibility },
    });
  }
  return { ...note, ...patch };
}

/** Domain op: clientNotes.remove — the history keeps that a note was deleted, not its text. */
export async function deleteClientNote(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  noteId: string,
) {
  const note = await getNoteInTenant(db, tenant, noteId);
  if (!note) return null;
  await db.delete(clientNotes).where(eq(clientNotes.id, note.id));
  await recordActivity(db, tenant, {
    action: ClientNoteOps.remove,
    entityType: "client_note",
    entityId: note.id,
    metadata: { clientId: note.clientId, wasShared: note.visibility === "customer" },
  });
  return note;
}

/** Domain op: contacts.remove — portal access for the person is left for staff to remove. */
export async function deleteContact(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  contactId: string,
) {
  const contact = await getContactInTenant(db, tenant, contactId);
  if (!contact) return null;
  await db.delete(contacts).where(eq(contacts.id, contact.id));
  await recordActivity(db, tenant, {
    action: ContactOps.remove,
    entityType: "contact",
    entityId: contact.id,
    metadata: { clientId: contact.clientId, name: contact.name },
  });
  return contact;
}
