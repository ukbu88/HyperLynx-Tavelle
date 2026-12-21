import {
  CustomerStepSchema,
  OnboardingOps,
  OnboardingTemplateSchema,
  StepCreateInputSchema,
  StepUpdateInputSchema,
  TemplateApplyInputSchema,
  TemplateSaveInputSchema,
  stepRuleError,
} from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { recordActivity } from "../../activity/service.js";
import {
  applyTemplate,
  createStep,
  customerExists,
  getStepInBusiness,
  listSteps,
  listTemplates,
  removeStep,
  removeTemplate,
  saveTemplateFromCustomer,
  serializeStep,
  updateStep,
} from "../onboarding.js";
import { CHECKLIST, createPortalRouter, scopeOf, staffGuard } from "./shared.js";

export const onboardingRoutes = createPortalRouter();

/** Domain op: onboarding.steps.list */
onboardingRoutes.get("/customers/:id/onboarding", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const { steps, files } = await listSteps(db, scope);
  return c.json({
    op: OnboardingOps.list,
    steps: steps.map((s) => CustomerStepSchema.parse(serializeStep(s, files))),
  });
});

/** Domain op: onboarding.steps.create */
onboardingRoutes.post("/customers/:id/onboarding", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = StepCreateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const ruleError = stepRuleError(parsed.data);
  if (ruleError) return c.json({ error: "invalid_step", message: ruleError }, 400);

  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const step = await createStep(db, scope, parsed.data);
  await recordActivity(db, guard.tenant, {
    action: OnboardingOps.create,
    entityType: "customer_step",
    entityId: step.id,
    metadata: { clientId: step.clientId, title: step.title },
  });
  return c.json(
    { op: OnboardingOps.create, step: CustomerStepSchema.parse(serializeStep(step, [])) },
    201,
  );
});

/** Domain op: onboarding.steps.update — rename, hide, tick off or reopen. */
onboardingRoutes.patch("/customer-steps/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = StepUpdateInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const step = await getStepInBusiness(db, guard.tenant, c.req.param("id"));
  if (!step) return c.json({ error: "not_found" }, 404);
  const result = await updateStep(db, step, parsed.data, "staff");
  if ("error" in result) return c.json({ error: "invalid_step", message: result.error }, 400);
  if (parsed.data.status !== undefined && parsed.data.status !== step.status) {
    await recordActivity(db, guard.tenant, {
      action: OnboardingOps.update,
      entityType: "customer_step",
      entityId: step.id,
      metadata: { clientId: step.clientId, title: step.title, status: parsed.data.status },
    });
  }
  const { files } = await listSteps(db, scopeOf(guard.tenant, step.clientId));
  return c.json({
    op: OnboardingOps.update,
    step: CustomerStepSchema.parse(serializeStep(result.step, files)),
  });
});

/** Domain op: onboarding.steps.remove — uploaded files stay on the customer. */
onboardingRoutes.delete("/customer-steps/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const step = await getStepInBusiness(db, guard.tenant, c.req.param("id"));
  if (!step) return c.json({ error: "not_found" }, 404);
  await removeStep(db, step);
  await recordActivity(db, guard.tenant, {
    action: OnboardingOps.remove,
    entityType: "customer_step",
    entityId: step.id,
    metadata: { clientId: step.clientId, title: step.title },
  });
  return c.json({ op: OnboardingOps.remove, id: step.id });
});

/** Domain op: onboarding.templates.list */
onboardingRoutes.get("/onboarding-templates", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const templates = await listTemplates(getDb(c.env), guard.tenant);
  return c.json({
    op: OnboardingOps.listTemplates,
    templates: templates.map((t) => OnboardingTemplateSchema.parse(t)),
  });
});

/** Domain op: onboarding.templates.save — from a customer's current checklist. */
onboardingRoutes.post("/onboarding-templates", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = TemplateSaveInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, parsed.data.fromCustomerId);
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const result = await saveTemplateFromCustomer(db, scope, parsed.data.name);
  if ("error" in result) {
    return c.json(
      { error: result.error, message: "Add at least one step before saving a template." },
      409,
    );
  }
  return c.json(
    { op: OnboardingOps.saveTemplate, template: OnboardingTemplateSchema.parse(result.template) },
    201,
  );
});

/** Domain op: onboarding.templates.remove — checklists already made from it are unaffected. */
onboardingRoutes.delete("/onboarding-templates/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const removed = await removeTemplate(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!removed) return c.json({ error: "not_found" }, 404);
  return c.json({ op: OnboardingOps.removeTemplate, id: c.req.param("id") });
});

/** Domain op: onboarding.applyTemplate */
onboardingRoutes.post("/customers/:id/onboarding/apply-template", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = TemplateApplyInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const added = await applyTemplate(db, scope, parsed.data.templateId);
  if (added === null) return c.json({ error: "not_found" }, 404);
  await recordActivity(db, guard.tenant, {
    action: OnboardingOps.applyTemplate,
    entityType: "customer",
    entityId: scope.clientId,
    metadata: { clientId: scope.clientId, added },
  });
  return c.json({ op: OnboardingOps.applyTemplate, added });
});
