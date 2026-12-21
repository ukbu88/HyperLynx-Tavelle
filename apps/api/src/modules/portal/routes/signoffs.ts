import {
  AgreementTemplateCreateInputSchema,
  AgreementTemplateSchema,
  SignoffCreateInputSchema,
  SignoffOps,
  SignoffSchema,
  quoteTotals,
} from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { recordActivity } from "../../activity/service.js";
import {
  createAgreementTemplate,
  listAgreementTemplates,
  removeAgreementTemplate,
  updateAgreementTemplate,
} from "../agreements.js";
import { customerExists } from "../onboarding.js";
import {
  createSignoff,
  ensureQuotePublicToken,
  getSignoffInBusiness,
  listSignoffs,
  replacedIds,
  serializeSignoff,
  todayUtc,
  withdrawSignoff,
} from "../signoffs.js";
import { createPortalRouter, scopeOf, staffGuard, tellLater } from "./shared.js";

export const signoffRoutes = createPortalRouter();

/** Domain op: signoffs.list */
signoffRoutes.get("/customers/:id/signoffs", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const { rows, files } = await listSignoffs(db, scope);
  const replaced = replacedIds(rows);
  return c.json({
    op: SignoffOps.list,
    signoffs: rows.map((r) =>
      SignoffSchema.parse(serializeSignoff(r, files, todayUtc(), replaced)),
    ),
  });
});

/** Domain op: signoffs.request — send something to approve or to sign. */
signoffRoutes.post("/customers/:id/signoffs", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = SignoffCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const result = await createSignoff(db, scope, parsed.data, guard.tenant.actorUserId);
  if ("error" in result) {
    return c.json(
      {
        error: result.error,
        message:
          result.error === "opportunity_not_found"
            ? "That opportunity isn’t this customer’s."
            : result.error === "template_not_found"
              ? "That agreement template couldn’t be found."
              : result.error === "previous_not_found"
                ? "The earlier version couldn’t be found."
                : result.error === "previous_still_open"
                  ? "The earlier version is still waiting on the customer. Withdraw it first."
                  : "That file isn’t on this customer.",
      },
      400,
    );
  }
  await recordActivity(db, guard.tenant, {
    action: SignoffOps.request,
    entityType: "customer_signoff",
    entityId: result.signoff.id,
    metadata: { clientId: scope.clientId, title: result.signoff.title, kind: result.signoff.kind },
  });
  tellLater(
    c,
    scope,
    result.signoff.version > 1
      ? { kind: "revision", title: result.signoff.title, version: result.signoff.version }
      : parsed.data.kind === "quote"
        ? {
            kind: "quote",
            title: result.signoff.title,
            totalCents: quoteTotals(parsed.data.items ?? [], parsed.data.gstIncluded ?? true).totalCents,
          }
        : { kind: parsed.data.kind, title: result.signoff.title },
  );
  return c.json(
    {
      op: SignoffOps.request,
      signoff: SignoffSchema.parse(serializeSignoff(result.signoff, result.files)),
    },
    201,
  );
});

/** Domain op: signoffs.withdraw — only while the customer hasn't answered. */
signoffRoutes.post("/signoffs/:id/withdraw", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const signoff = await getSignoffInBusiness(db, guard.tenant, c.req.param("id"));
  if (!signoff) return c.json({ error: "not_found" }, 404);
  const result = await withdrawSignoff(db, signoff);
  if ("error" in result) {
    return c.json(
      { error: result.error, message: "The customer has already answered this." },
      409,
    );
  }
  await recordActivity(db, guard.tenant, {
    action: SignoffOps.withdraw,
    entityType: "customer_signoff",
    entityId: signoff.id,
    metadata: { clientId: signoff.clientId, title: signoff.title, kind: signoff.kind },
  });
  return c.json({ op: SignoffOps.withdraw, id: signoff.id });
});

/** Ensure and return the public share token for a quote or agreement so leads can accept/sign without a portal login. */
signoffRoutes.post("/signoffs/:id/share-link", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const signoff = await getSignoffInBusiness(db, guard.tenant, c.req.param("id"));
  if (
    !signoff ||
    (signoff.kind !== "quote" && !signoff.agreementData) ||
    signoff.status === "withdrawn"
  ) {
    return c.json({ error: "not_found" }, 404);
  }
  const publicToken = await ensureQuotePublicToken(db, signoff);
  if (!publicToken) return c.json({ error: "not_found" }, 404);
  return c.json({ publicToken });
});

/* ——— Reusable agreement templates (MSA, SOW, service schedules) ——— */

signoffRoutes.get("/agreement-templates", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const templates = await listAgreementTemplates(getDb(c.env), guard.tenant);
  return c.json({ templates: templates.map((t) => AgreementTemplateSchema.parse(t)) });
});

signoffRoutes.post("/agreement-templates", async (c) => {
  const guard = staffGuard(c, "org:manage");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = AgreementTemplateCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the template fields." },
      400,
    );
  }
  const template = await createAgreementTemplate(getDb(c.env), guard.tenant, parsed.data);
  return c.json({ template: AgreementTemplateSchema.parse(template) }, 201);
});

signoffRoutes.patch("/agreement-templates/:id", async (c) => {
  const guard = staffGuard(c, "org:manage");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = AgreementTemplateCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the template fields." },
      400,
    );
  }
  const template = await updateAgreementTemplate(
    getDb(c.env),
    guard.tenant,
    c.req.param("id"),
    parsed.data,
  );
  if (!template) return c.json({ error: "not_found" }, 404);
  return c.json({ template: AgreementTemplateSchema.parse(template) });
});

signoffRoutes.delete("/agreement-templates/:id", async (c) => {
  const guard = staffGuard(c, "org:manage");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const ok = await removeAgreementTemplate(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!ok) return c.json({ error: "not_found" }, 404);
  return c.json({ id: c.req.param("id") });
});
