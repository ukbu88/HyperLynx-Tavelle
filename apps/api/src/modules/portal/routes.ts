import { Hono } from "hono";
import {
  CustomerFileSchema,
  CustomerStepSchema,
  FileOps,
  FileShareInputSchema,
  InvoiceCreateInputSchema,
  InvoiceOps,
  InvoiceSchema,
  InvoiceUpdateInputSchema,
  CustomerJourneySchema,
  JourneyOps,
  LeadCreateInputSchema,
  LockInInputSchema,
  LockInResultSchema,
  MessageOps,
  MessageSchema,
  MessageSendInputSchema,
  MessageTurnIntoInputSchema,
  MessageUpdateInputSchema,
  messageTitle,
  OnboardingOps,
  OnboardingTemplateSchema,
  PortalAcceptInputSchema,
  PortalNotificationSchema,
  PushSubscribeInputSchema,
  PushUnsubscribeInputSchema,
  quoteTotals,
  PortalAccessSchema,
  PortalHomeSchema,
  PortalInviteInputSchema,
  PortalMeSchema,
  PortalOps,
  PortalSetStatusInputSchema,
  PortalSettingsSchema,
  SignoffCreateInputSchema,
  SignoffOps,
  SignoffRespondInputSchema,
  SignoffSchema,
  StepAnswerInputSchema,
  StepCreateInputSchema,
  StepUpdateInputSchema,
  TemplateApplyInputSchema,
  TemplateSaveInputSchema,
  stepRuleError,
} from "@tavelle/contracts";
import type { AppVariables, BusinessTenantContext, Env } from "../../env.js";
import { requireSessionUser } from "../../middleware/session.js";
import { hasModule, requireBusinessTenant, requireTenant } from "../../middleware/tenant.js";
import { getBusinessInOrgAnyStatus } from "../businesses/service.js";
import {
  answerStep,
  applyTemplate,
  createStep,
  customerCanSeeFile,
  customerExists,
  customerStepsWaiting,
  downloadResponse,
  getFile,
  getFileInBusiness,
  getPortalSettings,
  getStepInBusiness,
  listFiles,
  listSteps,
  listTemplates,
  removeFile,
  removeStep,
  removeTemplate,
  saveTemplateFromCustomer,
  serializeFile,
  serializeStep,
  updateFile,
  previewResponse,
  projectIsCustomers,
  setPortalSettings,
  storeCustomerUpload,
  storeLooseFile,
  updateStep,
  type CustomerScope,
} from "./onboarding.js";
import { recordActivity, recordCustomerActivity } from "../activity/service.js";
import { listFinalInvoicesDue } from "../projects/service.js";
import {
  addLead,
  customerJourney,
  listDepositsToInvoice,
  lockIn,
  markDepositHandled,
} from "./journey.js";
import {
  latestNotificationFor,
  removePushSubscription,
  savePushSubscription,
  tellCustomer,
  type CustomerEvent,
} from "./notify.js";
import {
  claimInvoicePaid,
  createInvoice,
  getInvoiceInBusiness,
  listInvoices,
  listUnpaidInvoices,
  removeInvoice,
  serializeInvoice,
  setInvoiceStatus,
} from "./billing.js";
import {
  getMessageInBusiness,
  listAwaitingReply,
  listMessages,
  sendMessage,
  serializeMessage,
  setRequestStatus,
  turnMessageInto,
  unansweredCounts,
} from "./messages.js";
import { sendTransactionalEmail } from "../identity/email.js";
import { getDb } from "../orgs/service.js";
import { can, type Permission } from "../permissions/can.js";
import {
  acceptPortalInvite,
  buildPortalHome,
  inviteContact,
  listAccessForCustomer,
  listAccountsForUser,
  previewForCustomer,
  removeAccess,
  resendInvite,
  serializeAccess,
  setAccessStatus,
  moduleEnabled,
} from "./service.js";
import {
  createSignoff,
  fileHasSignoff,
  getSignoffInBusiness,
  applyQuoteAcceptance,
  listOutstandingSignoffs,
  replacedIds,
  todayUtc,
  listSignoffs,
  respondToSignoff,
  serializeSignoff,
  withdrawSignoff,
} from "./signoffs.js";

type Ctx = { Bindings: Env; Variables: AppVariables };

export const portalRoutes = new Hono<Ctx>();

/**
 * Tells the customer about something that was just sent, after the response
 * has gone back, so a slow phone network never holds up the person sending.
 */
function tellLater(
  c: {
    env: Env;
    req: { url: string; header: (name: string) => string | undefined };
    executionCtx: { waitUntil: (work: Promise<unknown>) => void };
  },
  scope: CustomerScope,
  event: CustomerEvent,
) {
  // The address people use to reach the app, which links in a notice are built on.
  const origin = c.req.header("origin") ?? new URL(c.req.url).origin;
  const work = tellCustomer(c.env, getDb(c.env), scope, event, origin);
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // No background context (tests): the work still runs, it just isn't waited for.
    void work;
  }
}

/* ——— Staff side: full control over customer accounts ——— */

type Guard =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

/**
 * Session + active business + Customers on + role permission, and (unless
 * `portal: false`) the Client portal feature on. The checklist is useful to
 * staff on its own, so it only needs Customers.
 */
function staffGuard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
  opts: { portal: boolean } = { portal: true },
): Guard {
  if (!requireSessionUser(c)) return { status: 401, body: { error: "unauthorized" } };
  const tenant = requireBusinessTenant(c);
  if (!tenant) return { status: 400, body: { error: "no_active_business" } };
  if (!hasModule(tenant, "crm")) {
    return {
      status: 403,
      body: { error: "module_disabled", message: "Customers is turned off for this business." },
    };
  }
  if (opts.portal && !hasModule(tenant, "portal")) {
    return {
      status: 403,
      body: {
        error: "module_disabled",
        message: "Client portal is turned off for this business.",
      },
    };
  }
  if (!can(tenant.role, permission)) return { status: 403, body: { error: "forbidden" } };
  return { tenant };
}

function acceptUrlFor(env: Env, requestUrl: string, rawToken: string) {
  const base = env.BETTER_AUTH_URL?.replace(/\/$/, "") ?? new URL(requestUrl).origin;
  return `${base}/portal/accept?token=${rawToken}`;
}

/** Domain op: portal.access.list */
portalRoutes.get("/customers/:id/portal", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const rows = await listAccessForCustomer(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!rows) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: PortalOps.listAccess,
    access: rows.map((r) => PortalAccessSchema.parse(serializeAccess(r))),
  });
});

/** Domain op: portal.access.invite — give one of the customer's contacts a login. */
portalRoutes.post("/customers/:id/portal/invites", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = PortalInviteInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const result = await inviteContact(
    db,
    guard.tenant,
    c.req.param("id"),
    parsed.data.contactId,
  );
  if ("error" in result) {
    if (result.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json(
      {
        error: result.error,
        message:
          result.error === "contact_needs_email"
            ? "Add an email address to this contact first."
            : "This person already has portal access.",
      },
      409,
    );
  }

  const acceptUrl = acceptUrlFor(c.env, c.req.url, result.rawToken);
  await sendTransactionalEmail(c.env, {
    to: result.access.email,
    subject: "Your customer portal invitation",
    text: `You have been invited to a customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
  });
  await recordActivity(db, guard.tenant, {
    action: PortalOps.invite,
    entityType: "portal_access",
    entityId: result.access.id,
    metadata: {
      clientId: result.access.clientId,
      contactId: result.access.contactId,
      name: result.access.name,
    },
  });
  return c.json(
    {
      op: PortalOps.invite,
      access: PortalAccessSchema.parse(serializeAccess(result.access)),
      // Convenience while email is stubbed — a single-use link, never a password.
      acceptUrl,
    },
    201,
  );
});

/** Domain op: portal.access.resendInvite — replaces the old link. */
portalRoutes.post("/portal-access/:id/resend", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const result = await resendInvite(db, guard.tenant, c.req.param("id"));
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json({ error: result.error, message: "This person has already accepted." }, 409);
  }
  const acceptUrl = acceptUrlFor(c.env, c.req.url, result.rawToken);
  await sendTransactionalEmail(c.env, {
    to: result.access.email,
    subject: "Your customer portal invitation",
    text: `Here is a new link to your customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
  });
  return c.json({
    op: PortalOps.resend,
    access: PortalAccessSchema.parse(serializeAccess(result.access)),
    acceptUrl,
  });
});

/** Domain op: portal.access.setStatus — suspend or restore, effective immediately. */
portalRoutes.patch("/portal-access/:id", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = PortalSetStatusInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const result = await setAccessStatus(db, guard.tenant, c.req.param("id"), parsed.data.status);
  if ("error" in result) {
    return result.error === "not_found"
      ? c.json({ error: "not_found" }, 404)
      : c.json(
          { error: result.error, message: "This invite hasn’t been accepted yet." },
          409,
        );
  }
  await recordActivity(db, guard.tenant, {
    action: PortalOps.setStatus,
    entityType: "portal_access",
    entityId: result.access.id,
    metadata: {
      clientId: result.access.clientId,
      name: result.access.name,
      status: parsed.data.status,
    },
  });
  return c.json({
    op: PortalOps.setStatus,
    access: PortalAccessSchema.parse(serializeAccess(result.access)),
  });
});

/** Domain op: portal.access.remove — the login stops working; CRM records are untouched. */
portalRoutes.delete("/portal-access/:id", async (c) => {
  const guard = staffGuard(c, "portal:invite");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const removed = await removeAccess(db, guard.tenant, c.req.param("id"));
  if (!removed) return c.json({ error: "not_found" }, 404);
  await recordActivity(db, guard.tenant, {
    action: PortalOps.remove,
    entityType: "portal_access",
    entityId: removed.id,
    metadata: { clientId: removed.clientId, name: removed.name },
  });
  return c.json({ op: PortalOps.remove, id: removed.id });
});

/** Domain op: portal.preview — exactly what this customer sees, without signing in as them. */
portalRoutes.get("/customers/:id/portal/preview", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const home = await previewForCustomer(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!home) return c.json({ error: "not_found" }, 404);
  return c.json({ op: PortalOps.preview, home: PortalHomeSchema.parse(home) });
});

/* ——— Staff side: checklist, templates, files, requests, portal settings ——— */

const CHECKLIST = { portal: false };

function scopeOf(tenant: BusinessTenantContext, clientId: string): CustomerScope {
  return { orgId: tenant.orgId, businessId: tenant.businessId, clientId };
}

/** Domain op: onboarding.steps.list */
portalRoutes.get("/customers/:id/onboarding", async (c) => {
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
portalRoutes.post("/customers/:id/onboarding", async (c) => {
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
portalRoutes.patch("/customer-steps/:id", async (c) => {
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
portalRoutes.delete("/customer-steps/:id", async (c) => {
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
portalRoutes.get("/onboarding-templates", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const templates = await listTemplates(getDb(c.env), guard.tenant);
  return c.json({
    op: OnboardingOps.listTemplates,
    templates: templates.map((t) => OnboardingTemplateSchema.parse(t)),
  });
});

/** Domain op: onboarding.templates.save — from a customer's current checklist. */
portalRoutes.post("/onboarding-templates", async (c) => {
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
portalRoutes.delete("/onboarding-templates/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const removed = await removeTemplate(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!removed) return c.json({ error: "not_found" }, 404);
  return c.json({ op: OnboardingOps.removeTemplate, id: c.req.param("id") });
});

/** Domain op: onboarding.applyTemplate */
portalRoutes.post("/customers/:id/onboarding/apply-template", async (c) => {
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

/** Staff download of a customer's file. */
portalRoutes.get("/files/:id/download", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const file = await getFileInBusiness(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  return (await downloadResponse(c.env.FILES, file)) ?? c.json({ error: "not_found" }, 404);
});

/** Staff preview of an image or PDF; anything else downloads. */
portalRoutes.get("/files/:id/view", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const file = await getFileInBusiness(getDb(c.env), guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  return (
    (await previewResponse(c.env.FILES, file)) ??
    (await downloadResponse(c.env.FILES, file)) ??
    c.json({ error: "not_found" }, 404)
  );
});

/* ——— Staff side: files shared in either direction ——— */

/** Domain op: files.list — everything held for this customer, from both sides. */
portalRoutes.get("/customers/:id/files", async (c) => {
  const guard = staffGuard(c, "client:read", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const files = await listFiles(db, scope);
  return c.json({
    op: FileOps.list,
    files: files.map((f) => CustomerFileSchema.parse(serializeFile(f))),
  });
});

/** Domain op: files.staffUpload — multipart: `file`, and `shared=1` to let the customer see it. */
portalRoutes.post("/customers/:id/files", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "invalid_body", message: "Choose a file to upload." }, 400);
  }
  const projectField = form?.get("projectId");
  const projectId = typeof projectField === "string" && projectField ? projectField : null;
  if (projectId && !(await projectIsCustomers(db, scope, projectId))) {
    return c.json({ error: "project_not_found", message: "That project isn’t this customer’s." }, 400);
  }
  const result = await storeLooseFile(db, c.env.FILES, scope, {
    file,
    by: "staff",
    userId: guard.tenant.actorUserId,
    sharedWithCustomer: form?.get("shared") === "1",
    projectId,
  });
  if ("error" in result) return c.json({ error: "upload_rejected", message: result.error }, 400);
  await recordActivity(db, guard.tenant, {
    action: FileOps.staffUpload,
    entityType: "customer_file",
    entityId: result.file.id,
    metadata: {
      clientId: scope.clientId,
      projectId: result.file.projectId,
      fileName: result.file.name,
      shared: result.file.sharedWithCustomer,
    },
  });
  return c.json(
    { op: FileOps.staffUpload, file: CustomerFileSchema.parse(serializeFile(result.file)) },
    201,
  );
});

/**
 * Domain op: files.setShared — only files the business uploaded can be shared or hidden.
 * Any of the customer's files can be moved onto one of their projects, or off it.
 */
portalRoutes.patch("/files/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = FileShareInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const file = await getFileInBusiness(db, guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  const { sharedWithCustomer, projectId } = parsed.data;
  if (projectId && !(await projectIsCustomers(db, scopeOf(guard.tenant, file.clientId), projectId))) {
    return c.json({ error: "project_not_found", message: "That project isn’t this customer’s." }, 400);
  }
  if (sharedWithCustomer === undefined || sharedWithCustomer === file.sharedWithCustomer) {
    const moved = await updateFile(db, file, { projectId });
    return c.json({ op: FileOps.setShared, file: CustomerFileSchema.parse(serializeFile(moved)) });
  }
  if (file.uploadedByKind !== "staff") {
    return c.json(
      { error: "customer_file", message: "The customer sent this file, so they can always see it." },
      409,
    );
  }
  if (!sharedWithCustomer && (await fileHasSignoff(db, file.id))) {
    return c.json(
      {
        error: "file_in_use",
        message: "This file was sent for approval or signature, so it stays shared.",
      },
      409,
    );
  }
  const updated = await updateFile(db, file, { sharedWithCustomer, projectId });
  await recordActivity(db, guard.tenant, {
    action: FileOps.setShared,
    entityType: "customer_file",
    entityId: file.id,
    metadata: { clientId: file.clientId, fileName: file.name, shared: updated.sharedWithCustomer },
  });
  return c.json({ op: FileOps.setShared, file: CustomerFileSchema.parse(serializeFile(updated)) });
});

/** Domain op: files.remove — a file that was sent for approval or signature is kept as the record. */
portalRoutes.delete("/files/:id", async (c) => {
  const guard = staffGuard(c, "client:write", CHECKLIST);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const file = await getFileInBusiness(db, guard.tenant, c.req.param("id"));
  if (!file) return c.json({ error: "not_found" }, 404);
  if (await fileHasSignoff(db, file.id)) {
    return c.json(
      {
        error: "file_in_use",
        message: "This file was sent for approval or signature, so it’s kept as the record.",
      },
      409,
    );
  }
  await removeFile(db, c.env.FILES, file);
  await recordActivity(db, guard.tenant, {
    action: FileOps.remove,
    entityType: "customer_file",
    entityId: file.id,
    metadata: { clientId: file.clientId, fileName: file.name },
  });
  return c.json({ op: FileOps.remove, id: file.id });
});

/* ——— Staff side: approvals and signatures ——— */

/** Domain op: signoffs.list */
portalRoutes.get("/customers/:id/signoffs", async (c) => {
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
portalRoutes.post("/customers/:id/signoffs", async (c) => {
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
portalRoutes.post("/signoffs/:id/withdraw", async (c) => {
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

/** Domain op: messages.list — the whole conversation with one customer. */
portalRoutes.get("/customers/:id/messages", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const { rows, files } = await listMessages(db, scope);
  return c.json({
    op: MessageOps.list,
    messages: rows.map((m) => MessageSchema.parse(serializeMessage(m, files))),
  });
});

const messageProblems: Record<string, string> = {
  file_not_found: "That file isn’t on this customer’s account.",
  about_not_found: "What this message is about couldn’t be found.",
  already_linked: "This message has already been turned into something.",
  no_pipeline: "Add a pipeline first, then try again.",
  customer_not_found: "That customer couldn’t be found.",
};
const problemFor = (code: string | undefined) => (code ? messageProblems[code] : undefined);

/** Domain op: messages.send */
portalRoutes.post("/customers/:id/messages", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = MessageSendInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  }
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  const user = requireSessionUser(c)!;
  const result = await sendMessage(db, scope, parsed.data, {
    kind: "staff",
    userId: guard.tenant.actorUserId,
    // With no name on the staff account, the customer reads the business's name instead.
    name: user.name?.trim() ?? "",
  });
  if ("error" in result) {
    return c.json({ error: result.error, message: problemFor(result.error) }, 400);
  }
  // The conversation is its own record; only what changes the work goes on the timeline.
  tellLater(c, scope, {
    kind: "message",
    body: result.message.body,
    hasFile: result.message.fileId !== null,
  });
  return c.json(
    { op: MessageOps.send, message: MessageSchema.parse(serializeMessage(result.message, result.files)) },
    201,
  );
});

/** Customers whose last word in the conversation is still theirs. */
portalRoutes.get("/messages/awaiting-reply", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const rows = await listAwaitingReply(getDb(c.env), guard.tenant);
  return c.json({
    op: MessageOps.list,
    requests: rows.map((r) => ({
      id: r.id,
      clientId: r.clientId,
      customerName: r.customerName,
      authorName: r.authorName,
      body: r.body,
      createdAt: r.createdAt.toISOString(),
    })),
  });
});

/**
 * What is waiting, across the business: approvals and signatures still with a
 * customer, ones that came back asking for changes, and checklist steps that
 * are the customer's to do.
 */
portalRoutes.get("/waiting", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  // Money is for owners and admins; everyone else gets an empty list, not an error.
  const seesMoney = hasModule(guard.tenant, "financials") && can(guard.tenant.role, "finance:manage");
  const [signoffs, steps, unpaid, deposits, finals] = await Promise.all([
    listOutstandingSignoffs(db, guard.tenant),
    customerStepsWaiting(db, guard.tenant),
    seesMoney ? listUnpaidInvoices(db, guard.tenant) : [],
    seesMoney ? listDepositsToInvoice(db, guard.tenant) : [],
    seesMoney && hasModule(guard.tenant, "projects") ? listFinalInvoicesDue(db, guard.tenant) : [],
  ]);
  const view = (s: (typeof signoffs)[number]) => ({
    id: s.id,
    clientId: s.clientId,
    customerName: s.customerName,
    kind: s.kind,
    title: s.title,
    note: s.responseNote,
    createdAt: s.createdAt.toISOString(),
    respondedAt: s.respondedAt?.toISOString() ?? null,
  });
  return c.json({
    withCustomer: signoffs.filter((s) => s.status === "pending").map(view),
    changesRequested: signoffs.filter((s) => s.status === "changes_requested").map(view),
    steps,
    invoices: unpaid.map((i) => ({
      id: i.id,
      clientId: i.clientId,
      customerName: i.customerName,
      number: i.number,
      title: i.title,
      amountCents: i.amountCents,
      dueOn: i.dueOn,
      claimedPaidAt: i.claimedPaidAt?.toISOString() ?? null,
    })),
    deposits: deposits.map((d) => ({
      clientId: d.clientId,
      customerName: d.customerName,
      depositCents: d.depositCents ?? 0,
      lockedInAt: d.lockedInAt?.toISOString() ?? null,
    })),
    finals,
  });
});

/** Unanswered customer messages for a set of customers (badges). ?ids=a,b,c */
portalRoutes.get("/messages/unanswered-counts", async (c) => {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean).slice(0, 200);
  const counts = await unansweredCounts(getDb(c.env), guard.tenant, ids);
  return c.json({ counts: Object.fromEntries(counts) });
});

/** Domain op: messages.setRequest — make it a change request, move it along, or undo that. */
portalRoutes.patch("/messages/:id", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = MessageUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const message = await getMessageInBusiness(db, guard.tenant, c.req.param("id"));
  if (!message) return c.json({ error: "not_found" }, 404);
  const updated = await setRequestStatus(db, message, parsed.data.requestStatus);
  await recordActivity(db, guard.tenant, {
    action: MessageOps.setRequest,
    entityType: "customer_message",
    entityId: updated.id,
    metadata: {
      clientId: updated.clientId,
      status: updated.requestStatus,
      title: messageTitle(updated.body),
    },
  });
  const { files } = await listMessages(db, scopeOf(guard.tenant, updated.clientId));
  return c.json({
    op: MessageOps.setRequest,
    message: MessageSchema.parse(serializeMessage(updated, files)),
  });
});

/** Domain op: messages.turnInto — an opportunity or a project that remembers where it came from. */
portalRoutes.post("/messages/:id/turn-into", async (c) => {
  const guard = staffGuard(c, "client:write");
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = MessageTurnIntoInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const needs = { opportunity: "sales", project: "projects", task: "tasks" } as const;
  const named = { sales: "Sales", projects: "Projects", tasks: "Tasks" } as const;
  const module = needs[parsed.data.kind];
  if (!hasModule(guard.tenant, module)) {
    return c.json(
      { error: "module_disabled", message: `${named[module]} is turned off for this business.` },
      403,
    );
  }
  const db = getDb(c.env);
  const message = await getMessageInBusiness(db, guard.tenant, c.req.param("id"));
  if (!message) return c.json({ error: "not_found" }, 404);
  const result = await turnMessageInto(db, guard.tenant, message, parsed.data.kind);
  if ("error" in result) {
    return c.json({ error: result.error, message: problemFor(result.error) }, 400);
  }
  await recordActivity(db, guard.tenant, {
    action: MessageOps.turnInto,
    entityType: "customer_message",
    entityId: message.id,
    metadata: {
      clientId: message.clientId,
      into: parsed.data.kind,
      title: messageTitle(message.body),
    },
  });
  const { files } = await listMessages(db, scopeOf(guard.tenant, message.clientId));
  return c.json({
    op: MessageOps.turnInto,
    message: MessageSchema.parse(serializeMessage(result.message, files)),
  });
});

/* ——— The customer's path: taking down a lead, and locking one in ——— */

/** Domain op: leads.add — a prospect, their contact, what they're after and a note, in one step. */
portalRoutes.post("/leads", async (c) => {
  const guard = staffGuard(c, "client:write", { portal: false });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = LeadCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const made = await addLead(db, guard.tenant, parsed.data, {
    salesOn: hasModule(guard.tenant, "sales"),
  });
  if ("error" in made) return c.json({ error: made.error }, 400);
  return c.json(
    { op: JourneyOps.addLead, customerId: made.customer.id, opportunityId: made.opportunityId },
    201,
  );
});

/** Where a customer is up to: lead, onboarding, in delivery or live. */
portalRoutes.get("/customers/:id/journey", async (c) => {
  const guard = staffGuard(c, "client:read", { portal: false });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const journey = await customerJourney(getDb(c.env), guard.tenant, c.req.param("id"), {
    seesMoney: hasModule(guard.tenant, "financials") && can(guard.tenant.role, "finance:manage"),
  });
  if (!journey) return c.json({ error: "not_found" }, 404);
  return c.json({ journey: CustomerJourneySchema.parse(journey) });
});

/** Domain op: customers.lockIn — the lead said yes; start everything that follows. */
portalRoutes.post("/customers/:id/lock-in", async (c) => {
  const guard = staffGuard(c, "client:write", { portal: false });
  if ("status" in guard) return c.json(guard.body, guard.status);
  const parsed = LockInInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the details." },
      400,
    );
  }
  const db = getDb(c.env);
  const clientId = c.req.param("id");
  const done = await lockIn(db, guard.tenant, clientId, parsed.data, {
    portalOn: hasModule(guard.tenant, "portal"),
    projectsOn: hasModule(guard.tenant, "projects"),
    salesOn: hasModule(guard.tenant, "sales"),
    canInvite: can(guard.tenant.role, "portal:invite"),
  });
  if ("error" in done) {
    if (done.error === "not_found") return c.json({ error: "not_found" }, 404);
    return c.json(
      {
        error: done.error,
        message:
          done.error === "already_locked_in"
            ? "This customer is already locked in."
            : "That opportunity isn’t this customer’s.",
      },
      409,
    );
  }
  let inviteUrl: string | null = null;
  if (done.rawInviteToken && done.invitedEmail) {
    const acceptUrl = acceptUrlFor(c.env, c.req.url, done.rawInviteToken);
    // Shown to the person who locked them in, so they can pass it on however suits.
    inviteUrl = acceptUrl;
    await sendTransactionalEmail(c.env, {
      to: done.invitedEmail,
      subject: "Your customer portal invitation",
      text: `You have been invited to a customer portal.\n\nAccept: ${acceptUrl}\n\nThis link works for 7 days.\n`,
    });
  }
  await recordActivity(db, guard.tenant, {
    action: JourneyOps.lockIn,
    entityType: "customer",
    entityId: clientId,
    metadata: {
      clientId,
      invited: Boolean(done.result.invited),
      agreement: done.result.agreementSent,
      project: done.result.projectStarted,
      steps: done.result.stepsAdded,
    },
  });
  return c.json({
    op: JourneyOps.lockIn,
    result: LockInResultSchema.parse(done.result),
    inviteUrl,
  });
});

/** Domain op: customers.depositDone — the deposit prompt is no longer needed. */
portalRoutes.post("/customers/:id/deposit/done", async (c) => {
  const guard = moneyGuard(c);
  if ("status" in guard) return c.json(guard.body, guard.status);
  const db = getDb(c.env);
  const scope = scopeOf(guard.tenant, c.req.param("id"));
  if (!(await customerExists(db, scope))) return c.json({ error: "not_found" }, 404);
  await markDepositHandled(db, scope);
  await recordActivity(db, guard.tenant, {
    action: JourneyOps.depositDone,
    entityType: "customer",
    entityId: scope.clientId,
    metadata: { clientId: scope.clientId },
  });
  return c.json({ op: JourneyOps.depositDone });
});

/* ——— Invoices: owners and admins, with Finances on ——— */

function moneyGuard(c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] }): Guard {
  const guard = staffGuard(c, "client:read");
  if ("status" in guard) return guard;
  if (!hasModule(guard.tenant, "financials")) {
    return {
      status: 403,
      body: { error: "module_disabled", message: "Finances is turned off for this business." },
    };
  }
  if (!can(guard.tenant.role, "finance:manage")) {
    return {
      status: 403,
      body: { error: "forbidden", message: "Only owners and admins can manage invoices." },
    };
  }
  return guard;
}

/** Domain op: invoices.list */
portalRoutes.get("/customers/:id/invoices", async (c) => {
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
portalRoutes.post("/customers/:id/invoices", async (c) => {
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
portalRoutes.patch("/invoices/:id", async (c) => {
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
portalRoutes.delete("/invoices/:id", async (c) => {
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

/** What this business shows its customers. Readable by staff, changed by owners and admins. */
portalRoutes.get("/businesses/:id/portal-settings", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  const db = getDb(c.env);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, c.req.param("id"));
  if (!business) return c.json({ error: "not_found" }, 404);
  return c.json({ settings: await getPortalSettings(db, tenant.orgId, business.id) });
});

portalRoutes.put("/businesses/:id/portal-settings", async (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const tenant = requireTenant(c);
  if (!tenant) return c.json({ error: "no_active_org" }, 400);
  if (!can(tenant.role, "org:manage")) return c.json({ error: "forbidden" }, 403);
  const parsed = PortalSettingsSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  const business = await getBusinessInOrgAnyStatus(db, tenant.orgId, c.req.param("id"));
  if (!business) return c.json({ error: "not_found" }, 404);
  const settings = await setPortalSettings(db, tenant.orgId, business.id, parsed.data);
  return c.json({ settings });
});

/* ——— Customer side: resolved from the session only, never from staff tenancy ——— */

/* ——— Phone notifications: for whoever is signed in ——— */

/** The public key a browser needs to subscribe. Null when notifications aren't set up. */
portalRoutes.get("/portal/push/key", (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const ready = Boolean(c.env.VAPID_PUBLIC_KEY && c.env.VAPID_PRIVATE_KEY);
  return c.json({ publicKey: ready ? c.env.VAPID_PUBLIC_KEY : null });
});

portalRoutes.post("/portal/push/subscribe", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PushSubscribeInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  }
  await savePushSubscription(getDb(c.env), user.id, parsed.data);
  return c.json({ ok: true }, 201);
});

portalRoutes.post("/portal/push/unsubscribe", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PushUnsubscribeInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  await removePushSubscription(getDb(c.env), user.id, parsed.data.endpoint);
  return c.json({ ok: true });
});

/** What a push was about. Asked by the phone when one arrives, as the signed-in person. */
portalRoutes.get("/portal/notifications/latest", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const db = getDb(c.env);
  const accounts = await listAccountsForUser(db, user.id);
  const latest = await latestNotificationFor(db, accounts);
  return c.json({ notification: latest ? PortalNotificationSchema.parse(latest) : null });
});

portalRoutes.get("/portal/me", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const accounts = await listAccountsForUser(getDb(c.env), user.id);
  return c.json(
    PortalMeSchema.parse({
      user: { email: user.email, name: user.name },
      accounts: accounts.map((a) => ({
        accessId: a.accessId,
        businessName: a.businessName,
        customerName: a.customerName,
      })),
    }),
  );
});

/** Domain op: portal.home */
portalRoutes.get("/portal/accounts/:accessId/home", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const db = getDb(c.env);
  // Only accounts this user may open right now; anything else is indistinguishable from missing.
  const account = (await listAccountsForUser(db, user.id)).find(
    (a) => a.accessId === c.req.param("accessId"),
  );
  if (!account) return c.json({ error: "not_found" }, 404);
  const home = await buildPortalHome(db, account);
  if (!home) return c.json({ error: "not_found" }, 404);
  return c.json({ op: PortalOps.home, home: PortalHomeSchema.parse(home) });
});

/** Domain op: portal.acceptInvite — must be signed in as the invited email. */
portalRoutes.post("/portal/accept", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PortalAcceptInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const result = await acceptPortalInvite(getDb(c.env), {
    token: parsed.data.token,
    userId: user.id,
    userEmail: user.email,
  });
  if (!result.ok) {
    const message =
      result.error === "email_mismatch"
        ? "This invite was sent to a different email address. Sign in with that address."
        : result.error === "expired_invite"
          ? "This invite has expired. Ask for a new link."
          : "This invite link isn’t valid any more. Ask for a new link.";
    return c.json({ error: result.error, message }, 400);
  }
  return c.json({ op: PortalOps.accept, accessId: result.accessId });
});

/* ——— Customer actions. Each resolves the account from the session, then acts inside it. ——— */

type CustomerCtx = {
  user: NonNullable<AppVariables["sessionUser"]>;
  scope: CustomerScope;
  personName: string;
};

async function customerGuard(c: {
  env: Env;
  get: <K extends keyof AppVariables>(key: K) => AppVariables[K];
  req: { param: (name: string) => string };
}): Promise<CustomerCtx | { status: 401 | 404; body: { error: string } }> {
  const user = requireSessionUser(c);
  if (!user) return { status: 401, body: { error: "unauthorized" } };
  const account = (await listAccountsForUser(getDb(c.env), user.id)).find(
    (a) => a.accessId === c.req.param("accessId"),
  );
  // Suspended, removed, another person's account or a made-up id all look the same.
  if (!account) return { status: 404, body: { error: "not_found" } };
  return {
    user,
    scope: { orgId: account.orgId, businessId: account.businessId, clientId: account.clientId },
    personName: account.personName,
  };
}

const sectionOff = { error: "section_off", message: "This isn’t available in your portal." };

/** Domain op: onboarding.steps.customerComplete — only their own, visible, tick-off steps. */
portalRoutes.post("/portal/accounts/:accessId/steps/:stepId/complete", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const db = getDb(c.env);
  if (!(await getPortalSettings(db, ctx.scope.orgId, ctx.scope.businessId)).sections.onboarding) {
    return c.json(sectionOff, 403);
  }
  const step = await getStepInBusiness(db, ctx.scope, c.req.param("stepId"));
  if (
    !step ||
    step.clientId !== ctx.scope.clientId ||
    !step.customerVisible ||
    step.assignee !== "customer" ||
    step.kind !== "check"
  ) {
    return c.json({ error: "not_found" }, 404);
  }
  await updateStep(db, step, { status: "done" }, "customer");
  await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
    action: OnboardingOps.customerComplete,
    entityType: "customer_step",
    entityId: step.id,
    metadata: { title: step.title },
  });
  return c.json({ op: OnboardingOps.customerComplete, id: step.id });
});

/** Domain op: onboarding.steps.customerAnswer — their reply to a step that asks a question. */
portalRoutes.post("/portal/accounts/:accessId/steps/:stepId/answer", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const parsed = StepAnswerInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  }
  const db = getDb(c.env);
  if (!(await getPortalSettings(db, ctx.scope.orgId, ctx.scope.businessId)).sections.onboarding) {
    return c.json(sectionOff, 403);
  }
  const step = await getStepInBusiness(db, ctx.scope, c.req.param("stepId"));
  // Only their own, visible steps that ask a question.
  if (
    !step ||
    step.clientId !== ctx.scope.clientId ||
    !step.customerVisible ||
    step.assignee !== "customer" ||
    step.kind !== "answer"
  ) {
    return c.json({ error: "not_found" }, 404);
  }
  await answerStep(db, step, parsed.data.answer);
  await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
    action: OnboardingOps.customerAnswer,
    entityType: "customer_step",
    entityId: step.id,
    metadata: { title: step.title },
  });
  return c.json({ op: OnboardingOps.customerAnswer, id: step.id });
});

/** Domain op: onboarding.steps.customerUpload — a file for a step that asks for one. */
portalRoutes.post("/portal/accounts/:accessId/steps/:stepId/files", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const db = getDb(c.env);
  if (!(await getPortalSettings(db, ctx.scope.orgId, ctx.scope.businessId)).sections.onboarding) {
    return c.json(sectionOff, 403);
  }
  const step = await getStepInBusiness(db, ctx.scope, c.req.param("stepId"));
  if (!step || step.clientId !== ctx.scope.clientId || !step.customerVisible) {
    return c.json({ error: "not_found" }, 404);
  }
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "invalid_body", message: "Choose a file to upload." }, 400);
  }
  const result = await storeCustomerUpload(db, c.env.FILES, ctx.scope, {
    step,
    file,
    userId: ctx.user.id,
  });
  if ("error" in result) return c.json({ error: "upload_rejected", message: result.error }, 400);
  await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
    action: OnboardingOps.customerUpload,
    entityType: "customer_file",
    entityId: result.file.id,
    metadata: { title: step.title, fileName: result.file.name },
  });
  return c.json({ op: OnboardingOps.customerUpload, id: result.file.id }, 201);
});

/** A customer can download files they supplied and files the business shared with them. */
portalRoutes.get("/portal/accounts/:accessId/files/:fileId", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const file = await getFile(getDb(c.env), ctx.scope, c.req.param("fileId"));
  if (!file || !customerCanSeeFile(file)) return c.json({ error: "not_found" }, 404);
  return (await downloadResponse(c.env.FILES, file)) ?? c.json({ error: "not_found" }, 404);
});

/** A customer's preview of an image or PDF they can see; anything else downloads. */
portalRoutes.get("/portal/accounts/:accessId/files/:fileId/view", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const file = await getFile(getDb(c.env), ctx.scope, c.req.param("fileId"));
  if (!file || !customerCanSeeFile(file)) return c.json({ error: "not_found" }, 404);
  return (
    (await previewResponse(c.env.FILES, file)) ??
    (await downloadResponse(c.env.FILES, file)) ??
    c.json({ error: "not_found" }, 404)
  );
});

/** Domain op: files.customerUpload — send the business a file at any time. */
portalRoutes.post("/portal/accounts/:accessId/files", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const db = getDb(c.env);
  if (!(await getPortalSettings(db, ctx.scope.orgId, ctx.scope.businessId)).sections.documents) {
    return c.json(sectionOff, 403);
  }
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "invalid_body", message: "Choose a file to upload." }, 400);
  }
  const result = await storeLooseFile(db, c.env.FILES, ctx.scope, {
    file,
    by: "customer",
    userId: ctx.user.id,
    sharedWithCustomer: false,
  });
  if ("error" in result) return c.json({ error: "upload_rejected", message: result.error }, 400);
  await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
    action: FileOps.customerUpload,
    entityType: "customer_file",
    entityId: result.file.id,
    metadata: { fileName: result.file.name },
  });
  return c.json({ op: FileOps.customerUpload, id: result.file.id }, 201);
});

/** Domain ops: signoffs.customerApprove / customerSign / customerRequestChanges */
portalRoutes.post("/portal/accounts/:accessId/signoffs/:signoffId/respond", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const parsed = SignoffRespondInputSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  const db = getDb(c.env);
  if (!(await getPortalSettings(db, ctx.scope.orgId, ctx.scope.businessId)).sections.approvals) {
    return c.json(sectionOff, 403);
  }
  const signoff = await getSignoffInBusiness(db, ctx.scope, c.req.param("signoffId"));
  // Another customer's request, a withdrawn one, or a made-up id all look the same.
  if (!signoff || signoff.clientId !== ctx.scope.clientId || signoff.status === "withdrawn") {
    return c.json({ error: "not_found" }, 404);
  }
  const result = await respondToSignoff(db, signoff, parsed.data, {
    userId: ctx.user.id,
    name: ctx.personName,
    ip: c.req.header("cf-connecting-ip") ?? null,
    userAgent: c.req.header("user-agent") ?? null,
  });
  if ("error" in result) {
    return c.json({ error: "response_rejected", message: result.error }, 400);
  }
  const accepted = parsed.data.decision === "approve";
  const action = !accepted
    ? SignoffOps.customerRequestChanges
    : signoff.kind === "quote"
      ? SignoffOps.customerAcceptQuote
      : result.signing
        ? SignoffOps.customerSign
        : SignoffOps.customerApprove;

  // An accepted quote wins its opportunity and can start the project.
  const effects =
    accepted && signoff.kind === "quote"
      ? await applyQuoteAcceptance(db, ctx.scope, signoff, {
          projectsOn: await moduleEnabled(db, ctx.scope.businessId, "projects"),
        })
      : null;

  await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
    action,
    entityType: "customer_signoff",
    entityId: signoff.id,
    metadata: {
      title: signoff.title,
      kind: signoff.kind,
      ...(effects ? { valueCents: effects.totalCents } : {}),
    },
  });
  if (effects?.wonOpportunityId) {
    await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
      action: "opportunities.markWon",
      entityType: "opportunity",
      entityId: effects.wonOpportunityId,
      metadata: { title: signoff.title, valueCents: effects.totalCents, viaQuote: true },
    });
  }
  if (effects?.projectId) {
    await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
      action: "projects.create",
      entityType: "project",
      entityId: effects.projectId,
      metadata: { name: signoff.title, viaQuote: true },
    });
  }
  return c.json({ op: action, id: signoff.id });
});

/** Domain op: invoices.customerSaysPaid — tells the business to check; it settles nothing. */
portalRoutes.post("/portal/accounts/:accessId/invoices/:invoiceId/paid", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const db = getDb(c.env);
  const settings = await getPortalSettings(db, ctx.scope.orgId, ctx.scope.businessId);
  if (!settings.sections.billing || !(await moduleEnabled(db, ctx.scope.businessId, "financials"))) {
    return c.json(sectionOff, 403);
  }
  const invoice = await getInvoiceInBusiness(db, ctx.scope, c.req.param("invoiceId"));
  // Another customer's invoice, a voided one, or a made-up id all look the same.
  if (!invoice || invoice.clientId !== ctx.scope.clientId || invoice.status === "void") {
    return c.json({ error: "not_found" }, 404);
  }
  const result = await claimInvoicePaid(db, invoice, ctx.personName);
  if ("error" in result) return c.json({ error: "not_allowed", message: result.error }, 400);
  await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
    action: InvoiceOps.customerSaysPaid,
    entityType: "customer_invoice",
    entityId: invoice.id,
    metadata: { title: `Invoice ${invoice.number}` },
  });
  return c.json({ op: InvoiceOps.customerSaysPaid, id: invoice.id });
});

/** Domain op: messages.customerSend */
portalRoutes.post("/portal/accounts/:accessId/messages", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const parsed = MessageSendInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  }
  const db = getDb(c.env);
  if (!(await getPortalSettings(db, ctx.scope.orgId, ctx.scope.businessId)).sections.requests) {
    return c.json(sectionOff, 403);
  }
  const result = await sendMessage(db, ctx.scope, parsed.data, {
    kind: "customer",
    userId: ctx.user.id,
    name: ctx.personName,
  });
  if ("error" in result) {
    return c.json({ error: result.error, message: problemFor(result.error) }, 400);
  }
  // The conversation is its own record; a change request also goes on the timeline.
  if (result.message.requestStatus !== null) {
    await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
      action: MessageOps.customerSend,
      entityType: "customer_message",
      entityId: result.message.id,
      metadata: { title: messageTitle(result.message.body) },
    });
  }
  return c.json({ op: MessageOps.customerSend, id: result.message.id }, 201);
});
