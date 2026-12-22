import { and, asc, desc, eq } from "drizzle-orm";
import { outreachMessages, outreachTemplates, type TavelleDb } from "@tavelle/db";
import {
  OutreachOps,
  type OutreachChannel,
  type OutreachMessage,
  type OutreachSendInput,
  type OutreachStatus,
  type OutreachTemplate,
  type OutreachTemplateCreateInput,
  type OutreachTemplateUpdateInput,
} from "@tavelle/contracts";
import type { BusinessTenantContext, Env } from "../../env.js";
import { newId } from "../../lib/ids.js";
import { recordActivity } from "../activity/service.js";
import { getCustomerInTenant } from "../crm/service.js";
import { sendTransactionalEmail } from "../identity/email.js";
import { normalizePhoneToE164, sendTransactionalSms } from "../identity/sms.js";
import { getPortalSettings } from "../portal/onboarding.js";

type Scope = { orgId: string; businessId: string };

const DEFAULT_TEMPLATES: Array<{
  name: string;
  channel: OutreachChannel;
  subject: string | null;
  body: string;
}> = [
  {
    name: "Enquiry follow-up",
    channel: "sms",
    subject: null,
    body: "Hi {{customerName}}, thanks for getting in touch with {{businessName}}. Let us know if you still need help with your device or have any questions. Reply STOP to opt out.",
  },
  {
    name: "Quote follow-up",
    channel: "email",
    subject: "Following up on your quote from {{businessName}}",
    body: "Hi {{customerName}},\n\nJust checking in to see if you had any questions about the quote we sent through.\n\nNo pressure at all — reply anytime and we’ll be happy to help.\n\nCheers,\n{{businessName}}",
  },
  {
    name: "Booking confirmed",
    channel: "sms",
    subject: null,
    body: "Hi {{customerName}}, your repair booking with {{businessName}} is confirmed. We’ll be in touch with next steps shortly. Reply STOP to opt out.",
  },
  {
    name: "Ready for handover",
    channel: "sms",
    subject: null,
    body: "Hi {{customerName}}, good news — your device is ready with {{businessName}}. Reply or give us a call to arrange handover or return shipping. Reply STOP to opt out.",
  },
];

function serializeTemplate(row: typeof outreachTemplates.$inferSelect): OutreachTemplate {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    name: row.name,
    channel: row.channel as OutreachChannel,
    subject: row.subject ?? null,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeMessage(row: typeof outreachMessages.$inferSelect): OutreachMessage {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    clientId: row.clientId,
    contactId: row.contactId ?? null,
    templateId: row.templateId ?? null,
    channel: row.channel as OutreachChannel,
    recipient: row.recipient,
    subject: row.subject ?? null,
    body: row.body,
    status: row.status as OutreachStatus,
    error: row.error ?? null,
    sentByUserId: row.sentByUserId ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listTemplates(db: TavelleDb, scope: Scope): Promise<OutreachTemplate[]> {
  let rows = await db
    .select()
    .from(outreachTemplates)
    .where(
      and(
        eq(outreachTemplates.orgId, scope.orgId),
        eq(outreachTemplates.businessId, scope.businessId),
      ),
    )
    .orderBy(asc(outreachTemplates.createdAt))
    .all();

  if (rows.length === 0) {
    const now = new Date();
    for (let i = 0; i < DEFAULT_TEMPLATES.length; i++) {
      const tpl = DEFAULT_TEMPLATES[i]!;
      await db.insert(outreachTemplates).values({
        id: newId(),
        orgId: scope.orgId,
        businessId: scope.businessId,
        name: tpl.name,
        channel: tpl.channel,
        subject: tpl.subject,
        body: tpl.body,
        createdAt: new Date(now.getTime() + i),
        updatedAt: new Date(now.getTime() + i),
      });
    }
    rows = await db
      .select()
      .from(outreachTemplates)
      .where(
        and(
          eq(outreachTemplates.orgId, scope.orgId),
          eq(outreachTemplates.businessId, scope.businessId),
        ),
      )
      .orderBy(asc(outreachTemplates.createdAt))
      .all();
  }

  return rows.map(serializeTemplate);
}

export async function createTemplate(
  db: TavelleDb,
  scope: Scope,
  input: OutreachTemplateCreateInput,
): Promise<OutreachTemplate> {
  const id = newId();
  const now = new Date();
  await db.insert(outreachTemplates).values({
    id,
    orgId: scope.orgId,
    businessId: scope.businessId,
    name: input.name,
    channel: input.channel,
    subject: input.channel === "email" ? input.subject ?? null : null,
    body: input.body,
    createdAt: now,
    updatedAt: now,
  });
  const row = await db
    .select()
    .from(outreachTemplates)
    .where(eq(outreachTemplates.id, id))
    .get();
  return serializeTemplate(row!);
}

export async function updateTemplate(
  db: TavelleDb,
  scope: Scope,
  id: string,
  input: OutreachTemplateUpdateInput,
): Promise<OutreachTemplate | null> {
  const existing = await db
    .select()
    .from(outreachTemplates)
    .where(
      and(
        eq(outreachTemplates.id, id),
        eq(outreachTemplates.orgId, scope.orgId),
        eq(outreachTemplates.businessId, scope.businessId),
      ),
    )
    .get();
  if (!existing) return null;

  const nextChannel = input.channel ?? (existing.channel as OutreachChannel);
  await db
    .update(outreachTemplates)
    .set({
      name: input.name ?? existing.name,
      channel: nextChannel,
      subject:
        nextChannel === "email"
          ? input.subject === undefined
            ? existing.subject
            : input.subject
          : null,
      body: input.body ?? existing.body,
      updatedAt: new Date(),
    })
    .where(eq(outreachTemplates.id, id));

  const updated = await db
    .select()
    .from(outreachTemplates)
    .where(eq(outreachTemplates.id, id))
    .get();
  return serializeTemplate(updated!);
}

export async function deleteTemplate(
  db: TavelleDb,
  scope: Scope,
  id: string,
): Promise<boolean> {
  const existing = await db
    .select({ id: outreachTemplates.id })
    .from(outreachTemplates)
    .where(
      and(
        eq(outreachTemplates.id, id),
        eq(outreachTemplates.orgId, scope.orgId),
        eq(outreachTemplates.businessId, scope.businessId),
      ),
    )
    .get();
  if (!existing) return false;
  await db.delete(outreachTemplates).where(eq(outreachTemplates.id, id));
  return true;
}

export async function listCustomerOutreach(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
): Promise<OutreachMessage[] | null> {
  const customer = await getCustomerInTenant(db, tenant, clientId);
  if (!customer) return null;
  const rows = await db
    .select()
    .from(outreachMessages)
    .where(
      and(
        eq(outreachMessages.orgId, tenant.orgId),
        eq(outreachMessages.businessId, tenant.businessId),
        eq(outreachMessages.clientId, clientId),
      ),
    )
    .orderBy(desc(outreachMessages.createdAt))
    .limit(100)
    .all();
  return rows.map(serializeMessage);
}

export async function sendCustomerOutreach(
  env: Env,
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
  input: OutreachSendInput,
): Promise<
  | { message: OutreachMessage; deliveryStatus: OutreachStatus }
  | { error: string; status: 400 | 404 }
> {
  const customer = await getCustomerInTenant(db, tenant, clientId);
  if (!customer) return { error: "Customer not found.", status: 404 };

  let recipient = input.recipient.trim();
  let status: OutreachStatus = "failed";
  let error: string | null = null;
  const subject = input.channel === "email" ? input.subject?.trim() || "Message from our team" : null;

  if (input.channel === "email") {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) {
      return { error: "Enter a valid email address.", status: 400 };
    }
    const settings = await getPortalSettings(db, tenant.orgId, tenant.businessId);
    const replyTo = settings.issuer?.email?.trim() || undefined;
    const res = await sendTransactionalEmail(env, {
      to: recipient,
      subject: subject!,
      text: input.body,
      replyTo,
    });
    if (res === "sent") status = "sent";
    else if (res === "logged") {
      status = "unconfigured";
      error = "Email sending is not configured yet (logged only).";
    } else if (!env.EMAIL_API_KEY || !env.EMAIL_FROM) {
      status = "unconfigured";
      error = "Email sending is not configured yet.";
    } else {
      status = "failed";
      error = "Email provider rejected or failed to deliver.";
    }
  } else {
    const normalized = normalizePhoneToE164(recipient);
    if (!normalized) {
      return { error: "Enter a valid Australian or E.164 mobile number.", status: 400 };
    }
    recipient = normalized;
    const res = await sendTransactionalSms(env, { to: normalized, body: input.body });
    if (res === "sent") status = "sent";
    else if (res === "unconfigured") {
      status = "unconfigured";
      error = "SMS sending is not configured yet.";
    } else if (res === "invalid_number") {
      return { error: "Enter a valid mobile number.", status: 400 };
    } else {
      status = "failed";
      error = "SMS provider rejected or failed to deliver.";
    }
  }

  const id = newId();
  const now = new Date();
  await db.insert(outreachMessages).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    clientId,
    contactId: input.contactId ?? null,
    templateId: input.templateId ?? null,
    channel: input.channel,
    recipient,
    subject,
    body: input.body,
    status,
    error,
    sentByUserId: tenant.actorUserId,
    createdAt: now,
  });

  await recordActivity(db, tenant, {
    action: OutreachOps.send,
    entityType: "outreach_message",
    entityId: id,
    metadata: {
      clientId,
      channel: input.channel,
      recipient,
      status,
    },
  });

  const saved = await db
    .select()
    .from(outreachMessages)
    .where(eq(outreachMessages.id, id))
    .get();
  return { message: serializeMessage(saved!), deliveryStatus: status };
}
