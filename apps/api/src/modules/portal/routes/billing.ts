import {
  InvoiceCreateInputSchema,
  InvoiceOps,
  InvoiceSchema,
  InvoiceUpdateInputSchema,
} from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { recordActivity } from "../../activity/service.js";
import {
  createInvoice,
  getInvoiceInBusiness,
  listInvoices,
  removeInvoice,
  serializeInvoice,
  setInvoiceStatus,
} from "../billing.js";
import { customerExists } from "../onboarding.js";
import { createPortalRouter, moneyGuard, scopeOf, tellLater } from "./shared.js";

export const billingRoutes = createPortalRouter();

/** Domain op: invoices.list */
billingRoutes.get("/customers/:id/invoices", async (c) => {
  const guard = moneyGuard(c);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const { rows, files } = await listInvoices(db, scope);
  return c.json({
    op: InvoiceOps.list,
    invoices: rows.map((i) => InvoiceSchema.parse(serializeInvoice(i, files))),
  });
});

/** Domain op: invoices.add — the customer's copy of an invoice made elsewhere. */
billingRoutes.post("/customers/:id/invoices", async (c) => {
  const guard = moneyGuard(c);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = InvoiceCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const result = await createInvoice(db, scope, parsed.data, guard.tenant.actorUserId);
  if ("error" in result) {
    return c.json({ error: result.error, message: "That file isn’t on this customer." }, 400);
  }
  // Amounts stay out of the activity log, as with the ledger.
  await recordActivity(db, guard.tenant, {
    action: InvoiceOps.add,
    entityType: "customer_invoice",
    entityId: result.invoice.id,
    metadata: { clientId: scope.clientId, title: `Invoice ${result.invoice.number}` },
  });
  tellLater(c, scope, {
    kind: "invoice",
    number: result.invoice.number,
    amountCents: result.invoice.amountCents,
    dueOn: result.invoice.dueOn,
  });
  return c.json(
    { op: InvoiceOps.add, invoice: InvoiceSchema.parse(serializeInvoice(result.invoice, result.files)) },
    201,
  );
});

/** Domain ops: invoices.markPaid / markDue / void */
billingRoutes.patch("/invoices/:id", async (c) => {
  const guard = moneyGuard(c);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = InvoiceUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const invoice = await getInvoiceInBusiness(db, guard.tenant, c.req.param("id"));
  if (!invoice) return c.json({ error: "not_found" }, 404);
  const result = await setInvoiceStatus(
    db,
    guard.tenant,
    invoice,
    parsed.data,
    guard.tenant.actorUserId,
  );
  if ("error" in result) return c.json({ error: "not_allowed", message: result.error }, 400);
  const action =
    parsed.data.status === "paid"
      ? InvoiceOps.markPaid
      : parsed.data.status === "void"
        ? InvoiceOps.void
        : InvoiceOps.markDue;
  await recordActivity(db, guard.tenant, {
    action,
    entityType: "customer_invoice",
    entityId: invoice.id,
    metadata: { clientId: invoice.clientId, title: `Invoice ${invoice.number}` },
  });
  const { files } = await listInvoices(db, scopeOf(guard.tenant, invoice.clientId));
  return c.json({ op: action, invoice: InvoiceSchema.parse(serializeInvoice(result.invoice, files)) });
});

/** Domain op: invoices.remove — only while it isn't marked paid. */
billingRoutes.delete("/invoices/:id", async (c) => {
  const guard = moneyGuard(c);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const invoice = await getInvoiceInBusiness(db, guard.tenant, c.req.param("id"));
  if (!invoice) return c.json({ error: "not_found" }, 404);
  const result = await removeInvoice(db, invoice);
  if ("error" in result) return c.json({ error: "not_allowed", message: result.error }, 400);
  await recordActivity(db, guard.tenant, {
    action: InvoiceOps.remove,
    entityType: "customer_invoice",
    entityId: invoice.id,
    metadata: { clientId: invoice.clientId, title: `Invoice ${invoice.number}` },
  });
  return c.json({ op: InvoiceOps.remove, id: invoice.id });
});
