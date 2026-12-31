import { and, eq, inArray } from "drizzle-orm";
import { businesses, memberships } from "@tavelle/db";
import {
  JourneyOps,
  LeadCreateInputSchema,
  PublicAgreementSchema,
  PublicQuoteSchema,
  SignoffOps,
  SignoffRespondInputSchema,
} from "@tavelle/contracts";
import type { BusinessTenantContext } from "../../../env.js";
import { getDb } from "../../../lib/db.js";
import { resolvePublicOrigin } from "../../../lib/origin.js";
import { recordCustomerActivity } from "../../activity/service.js";
import { executeAgreementAndStorePdf } from "../agreements.js";
import { notifyStaffInstant } from "../message-nudges.js";
import { addLead } from "../journey.js";
import { downloadResponse, previewResponse } from "../onboarding.js";
import { moduleEnabled } from "../service.js";
import { recordLeadAttribution } from "../../../ocp/observability/attribution.js";
import {
  applyQuoteAcceptance,
  getPublicAgreementByToken,
  getPublicQuoteByToken,
  quoteView,
  respondToSignoff,
  todayUtc,
} from "../signoffs.js";
import { createPortalRouter } from "./shared.js";

export const publicQuoteRoutes = createPortalRouter();

/** Unauthenticated view of a quote reached via its shareable link. */
publicQuoteRoutes.get("/public/quotes/:token", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) return c.json({ error: "not_found" }, 404);
  const found = await getPublicQuoteByToken(getDb(c.env), token);
  if (!found) return c.json({ error: "not_found" }, 404);
  const quote = quoteView(found.signoff, todayUtc());
  if (!quote) return c.json({ error: "not_found" }, 404);

  return c.json({
    quote: PublicQuoteSchema.parse({
      id: found.signoff.id,
      businessName: found.businessName,
      customerName: found.customerName,
      title: found.signoff.title,
      body: found.signoff.body,
      linkUrl: found.signoff.linkUrl,
      file: found.file
        ? { id: found.file.id, name: found.file.name, size: found.file.size }
        : null,
      status: found.signoff.status as "pending" | "approved" | "changes_requested",
      responseNote: found.signoff.responseNote,
      respondedByName: found.signoff.respondedByName,
      respondedAt: found.signoff.respondedAt?.toISOString() ?? null,
      signedName: found.signoff.signedName,
      version: found.signoff.version,
      quote,
      createdAt: found.signoff.createdAt.toISOString(),
    }),
  });
});

/** Download the file attached to a publicly shared quote (scoped strictly to that quote's file). */
publicQuoteRoutes.get("/public/quotes/:token/file", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) return c.json({ error: "not_found" }, 404);
  const found = await getPublicQuoteByToken(getDb(c.env), token);
  if (!found?.file) return c.json({ error: "not_found" }, 404);
  return (await downloadResponse(c.env.FILES, found.file)) ?? c.json({ error: "not_found" }, 404);
});

/** Accept or request changes on a quote via its public link, without requiring portal login. */
publicQuoteRoutes.post("/public/quotes/:token/respond", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) return c.json({ error: "not_found" }, 404);
  const parsed = SignoffRespondInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_body" }, 400);

  const db = getDb(c.env);
  const found = await getPublicQuoteByToken(db, token);
  if (!found) return c.json({ error: "not_found" }, 404);

  const { signoff } = found;
  const responderName = parsed.data.signedName?.trim() || found.customerName;
  const result = await respondToSignoff(db, signoff, parsed.data, {
    userId: null,
    name: responderName,
    ip: c.req.header("cf-connecting-ip") ?? null,
    userAgent: c.req.header("user-agent") ?? null,
  });
  if ("error" in result) {
    return c.json({ error: "response_rejected", message: result.error }, 400);
  }

  const accepted = parsed.data.decision === "approve";
  const action = accepted ? SignoffOps.customerAcceptQuote : SignoffOps.customerRequestChanges;
  const scope = {
    orgId: signoff.orgId,
    businessId: signoff.businessId,
    clientId: signoff.clientId,
  };

  const effects = accepted
    ? await applyQuoteAcceptance(db, scope, signoff, {
        projectsOn: await moduleEnabled(db, scope.businessId, "projects"),
      })
    : null;

  await recordCustomerActivity(db, scope, null, {
    action,
    entityType: "customer_signoff",
    entityId: signoff.id,
    metadata: {
      title: signoff.title,
      kind: signoff.kind,
      viaPublicLink: true,
      ...(effects ? { valueCents: effects.totalCents } : {}),
    },
  });
  if (effects?.wonOpportunityId) {
    await recordCustomerActivity(db, scope, null, {
      action: "opportunities.markWon",
      entityType: "opportunity",
      entityId: effects.wonOpportunityId,
      metadata: { title: signoff.title, valueCents: effects.totalCents, viaQuote: true },
    });
  }
  if (effects?.projectId) {
    await recordCustomerActivity(db, scope, null, {
      action: "projects.create",
      entityType: "project",
      entityId: effects.projectId,
      metadata: { name: signoff.title, viaQuote: true },
    });
  }

  const origin = resolvePublicOrigin(c.env, c.req.url);
  const alertWork = notifyStaffInstant(c.env, db, scope, origin, {
    subject: accepted
      ? `${found.customerName} accepted quote “${signoff.title}”`
      : `${found.customerName} asked for changes on “${signoff.title}”`,
    summary: accepted
      ? `${responderName} accepted via public quote link.`
      : parsed.data.note || "Changes requested.",
    path: `/app/customers/${scope.clientId}?tab=portal&show=approvals`,
  });
  try {
    c.executionCtx.waitUntil(alertWork);
  } catch {
    void alertWork;
  }
  return c.json({ op: action, id: signoff.id });
});

/* ——— Public agreement signing links (leads can review, fill details, draw signature & sign) ——— */

publicQuoteRoutes.get("/public/agreements/:token", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) return c.json({ error: "not_found" }, 404);
  const found = await getPublicAgreementByToken(getDb(c.env), token);
  if (!found) return c.json({ error: "not_found" }, 404);
  return c.json({
    agreement: PublicAgreementSchema.parse({
      id: found.signoff.id,
      businessName: found.businessName,
      customerName: found.customerName,
      title: found.signoff.title,
      body: found.signoff.body,
      file: found.file
        ? { id: found.file.id, name: found.file.name, size: found.file.size }
        : null,
      status: found.signoff.status as "pending" | "approved" | "changes_requested",
      responseNote: found.signoff.responseNote,
      respondedByName: found.signoff.respondedByName,
      respondedAt: found.signoff.respondedAt?.toISOString() ?? null,
      signedName: found.signoff.signedName,
      version: found.signoff.version,
      agreement: found.agreement,
      createdAt: found.signoff.createdAt.toISOString(),
    }),
  });
});

publicQuoteRoutes.get("/public/agreements/:token/file", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) return c.json({ error: "not_found" }, 404);
  const found = await getPublicAgreementByToken(getDb(c.env), token);
  if (!found?.file) return c.json({ error: "not_found" }, 404);
  if (c.req.query("view") === "1") {
    return (
      (await previewResponse(c.env.FILES, found.file)) ??
      (await downloadResponse(c.env.FILES, found.file)) ??
      c.json({ error: "not_found" }, 404)
    );
  }
  return (await downloadResponse(c.env.FILES, found.file)) ?? c.json({ error: "not_found" }, 404);
});

publicQuoteRoutes.post("/public/agreements/:token/respond", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) return c.json({ error: "not_found" }, 404);
  const parsed = SignoffRespondInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the signing fields." },
      400,
    );
  }

  const db = getDb(c.env);
  const found = await getPublicAgreementByToken(db, token);
  if (!found) return c.json({ error: "not_found" }, 404);

  const { signoff } = found;
  const responderName =
    parsed.data.clientDetails?.signatoryName?.trim() ||
    parsed.data.signedName?.trim() ||
    found.customerName;

  const result = await respondToSignoff(db, signoff, parsed.data, {
    userId: null,
    name: responderName,
    ip: c.req.header("cf-connecting-ip") ?? null,
    userAgent: c.req.header("user-agent") ?? null,
  });
  if ("error" in result) {
    return c.json({ error: "response_rejected", message: result.error }, 400);
  }

  const accepted = parsed.data.decision === "approve";
  const action = accepted ? SignoffOps.customerSign : SignoffOps.customerRequestChanges;
  const scope = {
    orgId: signoff.orgId,
    businessId: signoff.businessId,
    clientId: signoff.clientId,
  };

  const executedPdf = accepted
    ? await executeAgreementAndStorePdf(db, c.env.FILES, scope, signoff, parsed.data, {
        userId: null,
        name: responderName,
        ip: c.req.header("cf-connecting-ip") ?? null,
      })
    : null;

  await recordCustomerActivity(db, scope, null, {
    action,
    entityType: "customer_signoff",
    entityId: signoff.id,
    metadata: {
      title: signoff.title,
      kind: signoff.kind,
      viaPublicLink: true,
      ...(executedPdf
        ? { fileName: executedPdf.fileName, agreementRef: executedPdf.snapshot.ref }
        : {}),
    },
  });

  const origin = resolvePublicOrigin(c.env, c.req.url);
  const alertWork = notifyStaffInstant(c.env, db, scope, origin, {
    subject: accepted
      ? `${found.customerName} signed “${signoff.title}”`
      : `${found.customerName} asked for changes on “${signoff.title}”`,
    summary: accepted
      ? `${responderName} executed ${executedPdf?.snapshot.ref ?? signoff.title}. Signed PDF saved to their files.`
      : parsed.data.note || "Changes requested.",
    path: `/app/customers/${scope.clientId}?tab=portal&show=approvals`,
  });
  try {
    c.executionCtx.waitUntil(alertWork);
  } catch {
    void alertWork;
  }
  return c.json({
    op: action,
    id: signoff.id,
    fileId: executedPdf?.fileId ?? null,
    fileName: executedPdf?.fileName ?? null,
  });
});

/* ——— Inbound website lead capture webhook (CORS-enabled, per-business secret token) ——— */

const WEBHOOK_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
} as const;

publicQuoteRoutes.options("/inbound/leads/:token", (c) => {
  return c.body(null, 204, WEBHOOK_CORS);
});

publicQuoteRoutes.post("/inbound/leads/:token", async (c) => {
  const token = c.req.param("token");
  if (!token || token.length < 16) {
    return c.json({ error: "not_found" }, 404, WEBHOOK_CORS);
  }
  const parsed = LeadCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Check the lead fields." },
      400,
      WEBHOOK_CORS,
    );
  }
  const db = getDb(c.env);
  const business = await db
    .select()
    .from(businesses)
    .where(and(eq(businesses.inboundLeadToken, token), eq(businesses.status, "active")))
    .get();
  if (!business) return c.json({ error: "not_found" }, 404, WEBHOOK_CORS);
  if (!(await moduleEnabled(db, business.id, "crm"))) {
    return c.json({ error: "module_disabled" }, 403, WEBHOOK_CORS);
  }
  const managers = await db
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.orgId, business.orgId),
        eq(memberships.status, "active"),
        inArray(memberships.role, ["owner", "admin"]),
      ),
    )
    .all();
  const actor = managers.find((m) => m.role === "owner") ?? managers[0];
  if (!actor) return c.json({ error: "not_found" }, 404, WEBHOOK_CORS);

  const salesOn = await moduleEnabled(db, business.id, "sales");
  const tenant: BusinessTenantContext = {
    orgId: business.orgId,
    businessId: business.id,
    actorUserId: actor.userId,
    actorKind: "staff",
    role: actor.role as "owner" | "admin",
    modules: ["crm", ...(salesOn ? ["sales"] : [])],
  };
  const made = await addLead(
    db,
    tenant,
    { ...parsed.data, source: parsed.data.source || "Website form" },
    { salesOn },
  );
  if ("error" in made) return c.json({ error: made.error }, 400, WEBHOOK_CORS);

  // Record explicit OCP attribution & host-confirmed conversion on BOTH fresh leads
  // and duplicate externalId retries. Because `recordLeadAttribution` is strictly
  // idempotent on (orgId, businessId, externalReference), retries heal interrupted
  // partial failures without duplicating CRM or attribution records.
  const attrWork = recordLeadAttribution(db, {
    orgId: business.orgId,
    businessId: business.id,
    clientId: made.customer.id,
    opportunityId: made.opportunityId,
    externalReference: parsed.data.externalId,
    leadKind: parsed.data.leadKind,
    referrer: parsed.data.referrer,
    landingPage: parsed.data.landingPage,
    submittedAt: parsed.data.submittedAt,
    ocpAttribution: parsed.data.ocpAttribution,
  }).catch((err) => {
    console.error("[ocp] attribution recording failed:", err);
    return { recorded: false, id: null };
  });
  try {
    c.executionCtx.waitUntil(attrWork);
  } catch {
    // Non-Workers test runtime without executionCtx.
  }
  const attrResult = await attrWork;

  if (made.duplicate) {
    return c.json(
      {
        ok: true,
        op: JourneyOps.addLead,
        customerId: made.customer.id,
        opportunityId: made.opportunityId,
        duplicate: true,
        attributionRecorded: attrResult.recorded,
      },
      200,
      WEBHOOK_CORS,
    );
  }

  const origin = resolvePublicOrigin(c.env, c.req.url);
  const subject =
    parsed.data.leadKind === "booking_request"
      ? `[${business.name}] New booking request: ${made.customer.name}`
      : parsed.data.leadKind === "confirmed_booking"
        ? `[${business.name}] Confirmed booking: ${made.customer.name}`
        : `[${business.name}] New website enquiry: ${made.customer.name}`;
  const summaryParts = [
    parsed.data.externalId,
    parsed.data.wants ?? parsed.data.deviceSummary,
    parsed.data.phone ?? parsed.data.email,
  ].filter(Boolean);
  const alertWork = notifyStaffInstant(
    c.env,
    db,
    { orgId: business.orgId, businessId: business.id, clientId: made.customer.id },
    origin,
    {
      subject,
      summary: summaryParts.join(" · ") || "New lead received from your website.",
      path: `/app/customers/${made.customer.id}`,
      businessName: business.name,
      kind: "new_lead",
      dedupeKey: `inbound_lead:${made.customer.id}`,
      agentPrompt: `Help me review and follow up on the new lead from ${made.customer.name} (${business.name}).`,
      urgency: "high",
    },
  );
  try {
    c.executionCtx.waitUntil(alertWork);
  } catch {
    void alertWork;
  }

  return c.json(
    {
      ok: true,
      op: JourneyOps.addLead,
      customerId: made.customer.id,
      opportunityId: made.opportunityId,
      duplicate: false,
    },
    201,
    WEBHOOK_CORS,
  );
});
