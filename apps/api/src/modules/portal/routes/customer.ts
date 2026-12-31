import {
  FileOps,
  InvoiceOps,
  MessageOps,
  MessageSendInputSchema,
  OnboardingOps,
  PortalAcceptInputSchema,
  PortalHomeSchema,
  PortalMeSchema,
  PortalNotificationSchema,
  PortalOps,
  PushSubscribeInputSchema,
  PushUnsubscribeInputSchema,
  SignoffOps,
  SignoffRespondInputSchema,
  StepAnswerInputSchema,
  messageTitle,
} from "@tavelle/contracts";
import { getDb } from "../../../lib/db.js";
import { resolvePublicOrigin } from "../../../lib/origin.js";
import { requireSessionUser } from "../../../middleware/session.js";
import { recordCustomerActivity } from "../../activity/service.js";
import { claimInvoicePaid, getInvoiceInBusiness } from "../billing.js";
import { markMessagesSeen, notifyStaffInstant } from "../message-nudges.js";
import { sendMessage } from "../messages.js";
import {
  latestNotificationFor,
  removePushSubscription,
  savePushSubscription,
} from "../notify.js";
import {
  answerStep,
  customerCanSeeFile,
  downloadResponse,
  getFile,
  getPortalSettings,
  getStepInBusiness,
  previewResponse,
  storeCustomerUpload,
  storeLooseFile,
  updateStep,
} from "../onboarding.js";
import {
  acceptPortalInvite,
  buildPortalHome,
  listAccountsForUser,
  moduleEnabled,
} from "../service.js";
import { executeAgreementAndStorePdf } from "../agreements.js";
import {
  applyQuoteAcceptance,
  getSignoffInBusiness,
  respondToSignoff,
} from "../signoffs.js";
import {
  createPortalRouter,
  customerGuard,
  messageProblemFor,
  sectionOff,
} from "./shared.js";

export const customerPortalRoutes = createPortalRouter();

/* ——— Phone notifications: for whoever is signed in ——— */

/** The public key a browser needs to subscribe. Null when notifications aren't set up. */
customerPortalRoutes.get("/portal/push/key", (c) => {
  if (!requireSessionUser(c)) return c.json({ error: "unauthorized" }, 401);
  const publicKey = c.env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = c.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const ready = Boolean(publicKey && privateKey);
  return c.json({ publicKey: ready ? publicKey : null });
});

customerPortalRoutes.post("/portal/push/subscribe", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PushSubscribeInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: parsed.error.issues[0]?.message }, 400);
  }
  await savePushSubscription(getDb(c.env), user.id, parsed.data);
  return c.json({ ok: true }, 201);
});

customerPortalRoutes.post("/portal/push/unsubscribe", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const parsed = PushUnsubscribeInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
  await removePushSubscription(getDb(c.env), user.id, parsed.data.endpoint);
  return c.json({ ok: true });
});

/** What a push was about. Asked by the phone when one arrives, as the signed-in person. */
customerPortalRoutes.get("/portal/notifications/latest", async (c) => {
  const user = requireSessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  const db = getDb(c.env);
  const accounts = await listAccountsForUser(db, user.id);
  const latest = await latestNotificationFor(db, accounts);
  return c.json({ notification: latest ? PortalNotificationSchema.parse(latest) : null });
});

customerPortalRoutes.get("/portal/me", async (c) => {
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
customerPortalRoutes.get("/portal/accounts/:accessId/home", async (c) => {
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
customerPortalRoutes.post("/portal/accept", async (c) => {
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

/** Domain op: onboarding.steps.customerComplete — only their own, visible, tick-off steps. */
customerPortalRoutes.post("/portal/accounts/:accessId/steps/:stepId/complete", async (c) => {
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
customerPortalRoutes.post("/portal/accounts/:accessId/steps/:stepId/answer", async (c) => {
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
customerPortalRoutes.post("/portal/accounts/:accessId/steps/:stepId/files", async (c) => {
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
customerPortalRoutes.get("/portal/accounts/:accessId/files/:fileId", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  const file = await getFile(getDb(c.env), ctx.scope, c.req.param("fileId"));
  if (!file || !customerCanSeeFile(file)) return c.json({ error: "not_found" }, 404);
  return (await downloadResponse(c.env.FILES, file)) ?? c.json({ error: "not_found" }, 404);
});

/** A customer's preview of an image or PDF they can see; anything else downloads. */
customerPortalRoutes.get("/portal/accounts/:accessId/files/:fileId/view", async (c) => {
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
customerPortalRoutes.post("/portal/accounts/:accessId/files", async (c) => {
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
customerPortalRoutes.post("/portal/accounts/:accessId/signoffs/:signoffId/respond", async (c) => {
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

  // Structured agreement: stamp business details + drawn signatures into a PDF and archive on the customer.
  const executedPdf =
    accepted && signoff.agreementData
      ? await executeAgreementAndStorePdf(db, c.env.FILES, ctx.scope, signoff, parsed.data, {
          userId: ctx.user.id,
          name: ctx.personName,
          ip: c.req.header("cf-connecting-ip") ?? null,
        })
      : null;

  await recordCustomerActivity(db, ctx.scope, ctx.user.id, {
    action,
    entityType: "customer_signoff",
    entityId: signoff.id,
    metadata: {
      title: signoff.title,
      kind: signoff.kind,
      ...(executedPdf ? { fileName: executedPdf.fileName, agreementRef: executedPdf.snapshot.ref } : {}),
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
  const origin = resolvePublicOrigin(c.env, c.req.url);
  const alertWork = notifyStaffInstant(c.env, db, ctx.scope, origin, {
    subject: accepted
      ? `${ctx.personName} ${signoff.kind === "quote" ? "accepted quote" : signoff.kind === "signature" ? "signed" : "approved"} “${signoff.title}”`
      : `${ctx.personName} asked for changes on “${signoff.title}”`,
    summary: accepted
      ? `${ctx.personName} completed “${signoff.title}” in their portal.`
      : parsed.data.note || "Changes requested.",
    path: `/app/customers/${ctx.scope.clientId}?tab=portal&show=approvals`,
  });
  try {
    c.executionCtx.waitUntil(alertWork);
  } catch {
    void alertWork;
  }
  return c.json({ op: action, id: signoff.id });
});

/** Domain op: invoices.customerSaysPaid — tells the business to check; it settles nothing. */
customerPortalRoutes.post("/portal/accounts/:accessId/invoices/:invoiceId/paid", async (c) => {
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
  const origin = resolvePublicOrigin(c.env, c.req.url);
  const alertWork = notifyStaffInstant(c.env, db, ctx.scope, origin, {
    subject: `${ctx.personName} marked Invoice ${invoice.number} paid`,
    summary: `Check your bank account and mark Invoice ${invoice.number} paid in Tavelle.`,
    path: `/app/customers/${ctx.scope.clientId}?tab=portal&show=billing`,
  });
  try {
    c.executionCtx.waitUntil(alertWork);
  } catch {
    void alertWork;
  }
  return c.json({ op: InvoiceOps.customerSaysPaid, id: invoice.id });
});

/** Mark incoming staff messages as seen while the customer views their Messages screen. */
customerPortalRoutes.post("/portal/accounts/:accessId/messages/seen", async (c) => {
  const ctx = await customerGuard(c);
  if ("status" in ctx) return c.json(ctx.body, ctx.status);
  await markMessagesSeen(getDb(c.env), ctx.scope, "customer");
  return c.json({ ok: true });
});

/** Domain op: messages.customerSend */
customerPortalRoutes.post("/portal/accounts/:accessId/messages", async (c) => {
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
    return c.json({ error: result.error, message: messageProblemFor(result.error) }, 400);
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
