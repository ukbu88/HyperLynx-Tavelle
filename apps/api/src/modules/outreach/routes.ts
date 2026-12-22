import { Hono } from "hono";
import {
  OutreachMessageSchema,
  OutreachOps,
  OutreachSendInputSchema,
  OutreachTemplateCreateInputSchema,
  OutreachTemplateSchema,
  OutreachTemplateUpdateInputSchema,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { guardBusiness } from "../../middleware/guards.js";
import {
  createTemplate,
  deleteTemplate,
  listCustomerOutreach,
  listTemplates,
  sendCustomerOutreach,
  updateTemplate,
} from "./service.js";

export const outreachRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const crmGuard = (
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: "client:read" | "client:write",
) =>
  guardBusiness(c, {
    permission,
    modules: [{ key: "crm", message: "CRM is off for this business." }],
  });

outreachRoutes.get("/outreach/templates", async (c) => {
  const g = crmGuard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const templates = await listTemplates(getDb(c.env), g.tenant);
  return c.json({
    op: OutreachOps.templatesList,
    templates: templates.map((t) => OutreachTemplateSchema.parse(t)),
  });
});

outreachRoutes.post("/outreach/templates", async (c) => {
  const g = crmGuard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = OutreachTemplateCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check template fields." },
      400,
    );
  }
  const template = await createTemplate(getDb(c.env), g.tenant, parsed.data);
  return c.json(
    {
      op: OutreachOps.templatesCreate,
      template: OutreachTemplateSchema.parse(template),
    },
    201,
  );
});

outreachRoutes.patch("/outreach/templates/:id", async (c) => {
  const g = crmGuard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = OutreachTemplateUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body" }, 400);
  }
  const updated = await updateTemplate(getDb(c.env), g.tenant, c.req.param("id"), parsed.data);
  if (!updated) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: OutreachOps.templatesUpdate,
    template: OutreachTemplateSchema.parse(updated),
  });
});

outreachRoutes.delete("/outreach/templates/:id", async (c) => {
  const g = crmGuard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const deleted = await deleteTemplate(getDb(c.env), g.tenant, c.req.param("id"));
  if (!deleted) return c.json({ error: "not_found" }, 404);
  return c.json({ op: OutreachOps.templatesDelete, id: c.req.param("id") });
});

outreachRoutes.get("/customers/:clientId/outreach", async (c) => {
  const g = crmGuard(c, "client:read");
  if ("status" in g) return c.json(g.body, g.status);
  const messages = await listCustomerOutreach(getDb(c.env), g.tenant, c.req.param("clientId"));
  if (!messages) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: OutreachOps.messagesList,
    messages: messages.map((m) => OutreachMessageSchema.parse(m)),
  });
});

outreachRoutes.post("/customers/:clientId/outreach/send", async (c) => {
  const g = crmGuard(c, "client:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = OutreachSendInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check message fields." },
      400,
    );
  }
  const result = await sendCustomerOutreach(
    c.env,
    getDb(c.env),
    g.tenant,
    c.req.param("clientId"),
    parsed.data,
  );
  if ("error" in result) {
    return c.json({ error: "send_rejected", message: result.error }, result.status);
  }
  return c.json(
    {
      op: OutreachOps.send,
      message: OutreachMessageSchema.parse(result.message),
      deliveryStatus: result.deliveryStatus,
    },
    201,
  );
});
