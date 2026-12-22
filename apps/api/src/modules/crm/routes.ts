import { Hono } from "hono";
import {
  ClientNoteSchema,
  ClientNotesCreateInputSchema,
  ClientNotesUpdateInputSchema,
  ContactSchema,
  ContactsCreateInputSchema,
  ContactsUpdateInputSchema,
  CustomerActivityItemSchema,
  CustomerSchema,
  CustomersCreateInputSchema,
  CustomersImportInputSchema,
  CustomersUpdateInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { createMiddleware } from "hono/factory";
import { hasModule, requireBusinessTenant } from "../../middleware/tenant.js";
import { can } from "../permissions/can.js";
import { getDb } from "../../lib/db.js";
import {
  createClientNote,
  createContact,
  createCustomer,
  getCustomerInTenant,
  listClientNotes,
  listContactsForCustomer,
  deleteClientNote,
  deleteContact,
  listCustomerActivity,
  listCustomersWithSummary,
  updateClientNote,
  updateContact,
  updateCustomer,
} from "./service.js";

export const crmRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function parseStringArray(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

function serializeCustomer(row: {
  id: string;
  orgId: string;
  businessId: string;
  name: string;
  status: string;
  legalName: string | null;
  customerType: string;
  abn: string | null;
  industry: string | null;
  website: string | null;
  websiteStatus: string | null;
  priority: string | null;
  instagram: string;
  linkedin: string;
  otherLinks: string;
  externalId: string | null;
  source: string | null;
  ownerUserId: string | null;
  billingAddress: string | null;
  businessAddress: string | null;
  tags: string;
  primaryPhone?: string | null;
  primaryEmail?: string | null;
  openJobTitle?: string | null;
  openJobStage?: string | null;
  openJobCount?: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return CustomerSchema.parse({
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    name: row.name,
    status: row.status,
    legalName: row.legalName,
    customerType: row.customerType,
    abn: row.abn,
    industry: row.industry,
    website: row.website,
    websiteStatus: row.websiteStatus,
    priority: row.priority,
    instagram: parseStringArray(row.instagram),
    linkedin: parseStringArray(row.linkedin),
    otherLinks: parseStringArray(row.otherLinks),
    externalId: row.externalId,
    source: row.source,
    ownerUserId: row.ownerUserId,
    billingAddress: row.billingAddress,
    businessAddress: row.businessAddress,
    tags: parseStringArray(row.tags),
    primaryPhone: row.primaryPhone ?? null,
    primaryEmail: row.primaryEmail ?? null,
    openJobTitle: row.openJobTitle ?? null,
    openJobStage: row.openJobStage ?? null,
    openJobCount: row.openJobCount ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function serializeContact(row: {
  id: string;
  orgId: string;
  businessId: string;
  clientId: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string | null;
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return ContactSchema.parse({
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    clientId: row.clientId,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    isPrimary: row.isPrimary,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function serializeClientNote(row: {
  id: string;
  orgId: string;
  businessId: string;
  clientId: string;
  body: string;
  visibility: string;
  authorUserId: string | null;
  createdAt: Date;
}) {
  return ClientNoteSchema.parse({
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    clientId: row.clientId,
    body: row.body,
    visibility: row.visibility,
    authorUserId: row.authorUserId,
    createdAt: row.createdAt.toISOString(),
  });
}

function noBusiness() {
  return { error: "no_active_business" as const };
}

/**
 * Module gate: when Customers is switched off for the active business the
 * records are kept but every CRM op is closed, not just hidden in the UI.
 */
const crmModuleGate = createMiddleware<{ Bindings: Env; Variables: AppVariables }>(
  async (c, next) => {
    const tenant = c.get("tenant");
    if (tenant?.businessId && !hasModule(tenant, "crm")) {
      return c.json(
        {
          error: "module_disabled",
          module: "crm",
          message: "Customers is turned off for this business.",
        },
        403,
      );
    }
    await next();
  },
);

for (const path of [
  "/customers",
  "/customers/*",
  "/contacts",
  "/contacts/*",
  "/client-notes",
  "/client-notes/*",
]) {
  crmRoutes.use(path, crmModuleGate);
}

/** Domain op: customers.list */
crmRoutes.get("/customers", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:read")) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env);
  const rows = await listCustomersWithSummary(db, tenant);
  return c.json({
    op: "customers.list",
    customers: rows.map(serializeCustomer),
  });
});

/** Domain op: customers.create */
crmRoutes.post("/customers", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const parsed = CustomersCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  // Ignore any forged orgId/businessId in body — tenant is session/cookie derived.
  const db = getDb(c.env);
  const result = await createCustomer(db, tenant, parsed.data);
  if ("error" in result) {
    return c.json(
      { error: result.error, message: "The owner has to be someone in this organisation." },
      400,
    );
  }
  return c.json(
    { op: "customers.create", customer: serializeCustomer(result.customer) },
    201,
  );
});

/** Domain op: customers.import — bulk import customers (+ primary contact & note) from CSV. */
crmRoutes.post("/customers/import", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const parsed = CustomersImportInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the CSV rows." },
      400,
    );
  }

  const db = getDb(c.env);
  const customerIds: string[] = [];
  for (const row of parsed.data.rows) {
    const made = await createCustomer(
      db,
      tenant,
      CustomersCreateInputSchema.parse({
        name: row.name,
        status: row.status,
        source: row.source,
      }),
    );
    if ("error" in made) continue;
    const customerId = made.customer.id;
    customerIds.push(customerId);
    if (row.contactName || row.email || row.phone) {
      await createContact(db, tenant, {
        clientId: customerId,
        name: row.contactName ?? row.name,
        email: row.email ?? null,
        phone: row.phone ?? null,
        isPrimary: true,
      });
    }
    if (row.note) {
      await createClientNote(db, tenant, {
        clientId: customerId,
        body: row.note,
        visibility: "internal",
      });
    }
  }

  return c.json({ op: "customers.import", imported: customerIds.length, customerIds }, 201);
});

/** Domain op: customers.get */
crmRoutes.get("/customers/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:read")) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env);
  const customer = await getCustomerInTenant(db, tenant, c.req.param("id"));
  // IDOR: cross-business / cross-tenant → 404 (do not leak existence)
  if (!customer) return c.json({ error: "not_found" }, 404);
  return c.json({ op: "customers.get", customer: serializeCustomer(customer) });
});

/** Domain op: customers.update */
crmRoutes.patch("/customers/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const parsed = CustomersUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const result = await updateCustomer(db, tenant, c.req.param("id"), parsed.data);
  if (!result) return c.json({ error: "not_found" }, 404);
  if ("error" in result) {
    return c.json(
      { error: result.error, message: "The owner has to be someone in this organisation." },
      400,
    );
  }
  return c.json({ op: "customers.update", customer: serializeCustomer(result.customer) });
});

/** Domain op: customers.activity */
crmRoutes.get("/customers/:id/activity", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:read")) return c.json({ error: "forbidden" }, 403);

  const rows = await listCustomerActivity(getDb(c.env), tenant, c.req.param("id"));
  if (!rows) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: "customers.activity",
    activity: rows.map((r) => {
      let metadata: Record<string, unknown> | null = null;
      try {
        metadata = r.metadata ? (JSON.parse(r.metadata) as Record<string, unknown>) : null;
      } catch {
        metadata = null;
      }
      return CustomerActivityItemSchema.parse({
        id: r.id,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        actorName: r.actorName || r.actorEmail || null,
        metadata,
        createdAt: r.createdAt.toISOString(),
      });
    }),
  });
});

/** Domain op: contacts.list (by customer) */
crmRoutes.get("/customers/:id/contacts", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:read")) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env);
  const rows = await listContactsForCustomer(db, tenant, c.req.param("id"));
  if (!rows) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: "contacts.list",
    contacts: rows.map(serializeContact),
  });
});

/** Domain op: contacts.create */
crmRoutes.post("/contacts", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const parsed = ContactsCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const result = await createContact(db, tenant, parsed.data);
  if ("error" in result) {
    if (result.error === "primary_conflict") {
      return c.json({ error: "primary_conflict" }, 409);
    }
    return c.json({ error: "not_found" }, 404);
  }
  return c.json(
    { op: "contacts.create", contact: serializeContact(result.contact) },
    201,
  );
});

/** Domain op: contacts.update */
crmRoutes.patch("/contacts/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const parsed = ContactsUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const result = await updateContact(db, tenant, c.req.param("id"), parsed.data);
  if (!result) return c.json({ error: "not_found" }, 404);
  if ("error" in result) {
    return c.json({ error: result.error }, 409);
  }
  return c.json({
    op: "contacts.update",
    contact: serializeContact(result.contact),
  });
});

/** Domain op: clientNotes.list */
crmRoutes.get("/customers/:id/notes", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:read")) return c.json({ error: "forbidden" }, 403);

  const db = getDb(c.env);
  const rows = await listClientNotes(db, tenant, c.req.param("id"));
  if (!rows) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: "clientNotes.list",
    notes: rows.map(serializeClientNote),
  });
});

/** Domain op: clientNotes.create */
crmRoutes.post("/client-notes", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const parsed = ClientNotesCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const result = await createClientNote(db, tenant, parsed.data);
  if ("error" in result) return c.json({ error: "not_found" }, 404);
  return c.json(
    { op: "clientNotes.create", note: serializeClientNote(result.note) },
    201,
  );
});

/** Domain op: clientNotes.setVisibility */
crmRoutes.patch("/client-notes/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const parsed = ClientNotesUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }

  const db = getDb(c.env);
  const note = await updateClientNote(db, tenant, c.req.param("id"), parsed.data);
  if (!note) return c.json({ error: "not_found" }, 404);
  return c.json({ op: "clientNotes.update", note: serializeClientNote(note) });
});

/** Domain op: clientNotes.remove */
crmRoutes.delete("/client-notes/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const note = await deleteClientNote(getDb(c.env), tenant, c.req.param("id"));
  if (!note) return c.json({ error: "not_found" }, 404);
  return c.json({ op: "clientNotes.remove", id: note.id });
});

/** Domain op: contacts.remove */
crmRoutes.delete("/contacts/:id", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireBusinessTenant(c);
  if (!tenant) return c.json(noBusiness(), 400);
  if (!can(tenant.role, "client:write")) return c.json({ error: "forbidden" }, 403);

  const contact = await deleteContact(getDb(c.env), tenant, c.req.param("id"));
  if (!contact) return c.json({ error: "not_found" }, 404);
  return c.json({ op: "contacts.remove", id: contact.id });
});
