import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  agentActionProposals,
  clients,
  contentItems,
  opportunities,
  pipelineStages,
  websiteConnections,
  type TavelleDb,
} from "@tavelle/db";
import {
  can,
  type AgentActionKind,
  type AgentActionProposal,
  type AgentProposalStatus,
  type Permission,
} from "@tavelle/contracts";
import type { BusinessTenantContext, Env } from "../../env.js";
import { newId } from "../../lib/ids.js";
import { createEvent } from "../calendar/service.js";
import { createClientNote } from "../crm/service.js";
import { sendCustomerOutreach } from "../outreach/service.js";
import {
  approveContentItem,
  getContentItemRow,
  listWebsiteConnections,
  scheduleContentItem,
} from "../publishing/service.js";
import { getOpportunity, updateOpportunity } from "../sales/service.js";
import { createTask } from "../tasks/service.js";
import type { ResolvedIntelligenceContext } from "./context.js";
import { createReminder } from "./reminders.js";

const CreateTaskPayloadSchema = z.object({
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(2000).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  customerId: z.string().trim().min(1).max(120).optional(),
});

const SetReminderPayloadSchema = z.object({
  title: z.string().trim().min(1).max(200),
  dueAt: z.string().trim().min(1).max(64),
  notes: z.string().trim().max(1000).optional(),
  href: z.string().trim().max(400).optional(),
  entityKind: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(120).optional(),
});

const LogCustomerNotePayloadSchema = z.object({
  customerId: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(4000),
  visibility: z.enum(["internal", "customer"]).default("internal"),
});

const SendOutreachPayloadSchema = z.object({
  customerId: z.string().trim().min(1).max(120),
  channel: z.enum(["sms", "email"]),
  recipient: z.string().trim().min(3).max(200),
  subject: z.string().trim().max(200).optional(),
  body: z.string().trim().min(1).max(4000),
  templateId: z.string().trim().max(120).optional(),
});

const MoveDealStagePayloadSchema = z.object({
  opportunityId: z.string().trim().min(1).max(120),
  stageId: z.string().trim().max(120).optional(),
  stageName: z.string().trim().max(120).optional(),
  status: z.enum(["open", "won", "lost"]).optional(),
});

const ApproveContentPayloadSchema = z.object({
  contentItemId: z.string().trim().min(1).max(120),
  confirmPrivacy: z.boolean().optional(),
});

const ScheduleContentPayloadSchema = z.object({
  contentItemId: z.string().trim().min(1).max(120),
  scheduledFor: z.string().trim().min(1).max(64),
  websiteConnectionId: z.string().trim().max(120).optional(),
});

const CreateCalendarEventPayloadSchema = z.object({
  title: z.string().trim().min(1).max(200),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
  place: z.string().trim().max(200).optional(),
  customerId: z.string().trim().min(1).max(120).optional(),
});

type ActionRequirement = {
  module: string | null;
  permission: Permission;
};

export const ACTION_REQUIREMENTS: Record<AgentActionKind, ActionRequirement> = {
  create_task: { module: "tasks", permission: "task:write" },
  set_reminder: { module: null, permission: "member:read" },
  log_customer_note: { module: "crm", permission: "client:write" },
  send_outreach: { module: "crm", permission: "client:write" },
  move_deal_stage: { module: "sales", permission: "client:write" },
  approve_content: { module: "publishing", permission: "content:approve" },
  schedule_content: { module: "publishing", permission: "content:approve" },
  create_calendar_event: { module: "calendar", permission: "task:write" },
};

function parsePayloadObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function serializeProposal(
  row: typeof agentActionProposals.$inferSelect,
): AgentActionProposal {
  return {
    id: row.id,
    actionKind: row.actionKind as AgentActionKind,
    title: row.title,
    summary: row.summary,
    payload: parsePayloadObject(row.payloadJson),
    status: row.status as AgentProposalStatus,
    resultSummary: row.resultSummary ?? null,
    resultHref: row.resultHref ?? null,
    errorMessage: row.errorMessage ?? null,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

function validateProposalPayload(
  actionKind: AgentActionKind,
  rawPayload: Record<string, unknown>,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  const schemas: Record<AgentActionKind, z.ZodTypeAny> = {
    create_task: CreateTaskPayloadSchema,
    set_reminder: SetReminderPayloadSchema,
    log_customer_note: LogCustomerNotePayloadSchema,
    send_outreach: SendOutreachPayloadSchema,
    move_deal_stage: MoveDealStagePayloadSchema,
    approve_content: ApproveContentPayloadSchema,
    schedule_content: ScheduleContentPayloadSchema,
    create_calendar_event: CreateCalendarEventPayloadSchema,
  };
  const parsed = schemas[actionKind].safeParse(rawPayload);
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    return { ok: false, error: msg || "Invalid proposal payload." };
  }
  return { ok: true, data: parsed.data as Record<string, unknown> };
}

/**
 * Create a permission-checked action proposal stored in D1 for one-tap
 * Approve / Dismiss inside the chat thread. Never executes directly.
 */
export async function createActionProposal(
  db: TavelleDb,
  ctx: ResolvedIntelligenceContext,
  sessionId: string | null,
  input: {
    actionKind: AgentActionKind;
    title: string;
    summary: string;
    payload: Record<string, unknown>;
  },
): Promise<{ ok: true; proposal: AgentActionProposal } | { ok: false; error: string }> {
  const req = ACTION_REQUIREMENTS[input.actionKind];
  if (req.module && !ctx.enabledModules.includes(req.module)) {
    return { ok: false, error: `The ${req.module} module is not enabled for this business.` };
  }
  if (!can(ctx.role, req.permission)) {
    return { ok: false, error: `Your role (${ctx.role}) cannot perform ${input.actionKind}.` };
  }

  const validated = validateProposalPayload(input.actionKind, input.payload);
  if (!validated.ok) return validated;

  // Verify referenced target entities exist in this org & business before storing.
  const data = validated.data;
  if (typeof data.customerId === "string") {
    const cust = await db
      .select({ id: clients.id })
      .from(clients)
      .where(
        and(
          eq(clients.id, data.customerId),
          eq(clients.orgId, ctx.orgId),
          eq(clients.businessId, ctx.businessId),
          isNull(clients.deletedAt),
        ),
      )
      .get();
    if (!cust) return { ok: false, error: "Referenced customer was not found in this business." };
  }
  if (typeof data.opportunityId === "string") {
    const opp = await db
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.id, data.opportunityId),
          eq(opportunities.orgId, ctx.orgId),
          eq(opportunities.businessId, ctx.businessId),
        ),
      )
      .get();
    if (!opp) return { ok: false, error: "Referenced opportunity was not found in this business." };
  }
  if (typeof data.contentItemId === "string") {
    const item = await db
      .select({ id: contentItems.id })
      .from(contentItems)
      .where(
        and(
          eq(contentItems.id, data.contentItemId),
          eq(contentItems.orgId, ctx.orgId),
          eq(contentItems.businessId, ctx.businessId),
        ),
      )
      .get();
    if (!item) return { ok: false, error: "Referenced content item was not found in this business." };
  }

  const now = new Date();
  const id = newId();
  await db.insert(agentActionProposals).values({
    id,
    orgId: ctx.orgId,
    businessId: ctx.businessId,
    userId: ctx.user.id,
    sessionId,
    actionKind: input.actionKind,
    title: input.title.trim().slice(0, 160),
    summary: input.summary.trim().slice(0, 400),
    payloadJson: JSON.stringify(data),
    requiredModule: req.module,
    requiredPermission: req.permission,
    status: "pending",
    resultSummary: null,
    resultHref: null,
    errorMessage: null,
    createdAt: now,
    resolvedAt: null,
  });

  const saved = await db
    .select()
    .from(agentActionProposals)
    .where(eq(agentActionProposals.id, id))
    .get();
  return { ok: true, proposal: serializeProposal(saved!) };
}

export async function listProposals(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  opts: { sessionId?: string; status?: AgentProposalStatus; limit?: number } = {},
): Promise<AgentActionProposal[]> {
  const rows = await db
    .select()
    .from(agentActionProposals)
    .where(
      and(
        eq(agentActionProposals.orgId, tenant.orgId),
        eq(agentActionProposals.businessId, tenant.businessId),
        eq(agentActionProposals.userId, tenant.actorUserId),
        opts.sessionId ? eq(agentActionProposals.sessionId, opts.sessionId) : undefined,
        opts.status ? eq(agentActionProposals.status, opts.status) : undefined,
      ),
    )
    .orderBy(desc(agentActionProposals.createdAt))
    .limit(Math.min(100, Math.max(1, opts.limit ?? 50)))
    .all();

  return rows.map(serializeProposal);
}

export async function dismissProposal(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  proposalId: string,
): Promise<{ ok: true; proposal: AgentActionProposal } | { ok: false; error: string; status: 404 | 409 }> {
  const existing = await db
    .select()
    .from(agentActionProposals)
    .where(
      and(
        eq(agentActionProposals.id, proposalId),
        eq(agentActionProposals.orgId, tenant.orgId),
        eq(agentActionProposals.businessId, tenant.businessId),
        eq(agentActionProposals.userId, tenant.actorUserId),
      ),
    )
    .get();
  if (!existing) return { ok: false, error: "Proposal not found.", status: 404 };
  if (existing.status !== "pending") {
    return { ok: false, error: `Proposal is already ${existing.status}.`, status: 409 };
  }

  await db
    .update(agentActionProposals)
    .set({ status: "dismissed", resolvedAt: new Date() })
    .where(eq(agentActionProposals.id, existing.id));

  const updated = await db
    .select()
    .from(agentActionProposals)
    .where(eq(agentActionProposals.id, existing.id))
    .get();
  return { ok: true, proposal: serializeProposal(updated!) };
}

/**
 * Re-verifies the caller's live permissions and enabled modules before
 * executing an approved proposal through Tavelle's real domain services.
 */
export async function approveAndExecuteProposal(
  env: Env,
  db: TavelleDb,
  tenant: BusinessTenantContext,
  proposalId: string,
): Promise<
  | { ok: true; proposal: AgentActionProposal }
  | { ok: false; error: string; status: 400 | 403 | 404 | 409; proposal?: AgentActionProposal }
> {
  const existing = await db
    .select()
    .from(agentActionProposals)
    .where(
      and(
        eq(agentActionProposals.id, proposalId),
        eq(agentActionProposals.orgId, tenant.orgId),
        eq(agentActionProposals.businessId, tenant.businessId),
        eq(agentActionProposals.userId, tenant.actorUserId),
      ),
    )
    .get();
  if (!existing) return { ok: false, error: "Proposal not found.", status: 404 };
  if (existing.status !== "pending") {
    return { ok: false, error: `Proposal is already ${existing.status}.`, status: 409 };
  }

  const kind = existing.actionKind as AgentActionKind;
  const req = ACTION_REQUIREMENTS[kind];
  if (!req) return { ok: false, error: "Unknown proposal action.", status: 400 };

  if (req.module && !tenant.modules.includes(req.module)) {
    return {
      ok: false,
      error: `Module '${req.module}' is currently turned off for this business.`,
      status: 403,
    };
  }
  if (!can(tenant.role, req.permission)) {
    return {
      ok: false,
      error: `Your current role (${tenant.role}) does not have permission (${req.permission}).`,
      status: 403,
    };
  }

  const rawPayload = parsePayloadObject(existing.payloadJson);
  const now = new Date();
  let resultSummary = "";
  let resultHref: string | null = null;
  let failureError: string | null = null;

  try {
    switch (kind) {
      case "create_task": {
        const p = CreateTaskPayloadSchema.parse(rawPayload);
        const res = await createTask(
          db,
          { orgId: tenant.orgId, businessId: tenant.businessId },
          {
            title: p.title,
            notes: p.notes ?? "",
            dueDate: p.dueDate ?? null,
            customerId: p.customerId ?? null,
          },
          tenant.actorUserId,
        );
        if ("error" in res) {
          failureError = `Could not create task (${res.error}).`;
        } else {
          resultSummary = `Task created: ${res.found.task.title}`;
          resultHref = `/app/tasks?task=${res.found.task.id}`;
        }
        break;
      }

      case "set_reminder": {
        const p = SetReminderPayloadSchema.parse(rawPayload);
        const res = await createReminder(db, {
          orgId: tenant.orgId,
          businessId: tenant.businessId,
          userId: tenant.actorUserId,
          input: p,
        });
        if (!res.ok) {
          failureError = res.error;
        } else {
          resultSummary = `Reminder set: ${res.reminder.title}`;
          resultHref = res.reminder.href ?? "/app";
        }
        break;
      }

      case "log_customer_note": {
        const p = LogCustomerNotePayloadSchema.parse(rawPayload);
        const res = await createClientNote(db, tenant, {
          clientId: p.customerId,
          body: p.body,
          visibility: p.visibility,
        });
        if ("error" in res) {
          failureError = "Customer not found in this business.";
        } else {
          resultSummary = `Saved ${p.visibility} note on customer record.`;
          resultHref = `/app/customers/${p.customerId}`;
        }
        break;
      }

      case "send_outreach": {
        const p = SendOutreachPayloadSchema.parse(rawPayload);
        const res = await sendCustomerOutreach(env, db, tenant, p.customerId, {
          channel: p.channel,
          recipient: p.recipient,
          subject: p.subject,
          body: p.body,
          templateId: p.templateId,
        });
        if ("error" in res) {
          failureError = res.error;
        } else if (res.deliveryStatus === "failed") {
          failureError = res.message.error || "Message delivery failed.";
        } else {
          resultSummary =
            res.deliveryStatus === "sent"
              ? `${p.channel.toUpperCase()} sent to ${res.message.recipient}`
              : `${p.channel.toUpperCase()} logged (${res.deliveryStatus})`;
          resultHref = `/app/customers/${p.customerId}`;
        }
        break;
      }

      case "move_deal_stage": {
        const p = MoveDealStagePayloadSchema.parse(rawPayload);
        const opp = await getOpportunity(db, tenant, p.opportunityId);
        if (!opp) {
          failureError = "Opportunity not found.";
          break;
        }
        let targetStageId = p.stageId;
        if (!targetStageId && p.stageName) {
          const stages = await db
            .select()
            .from(pipelineStages)
            .where(
              and(
                eq(pipelineStages.orgId, tenant.orgId),
                eq(pipelineStages.businessId, tenant.businessId),
                eq(pipelineStages.pipelineId, opp.pipelineId),
              ),
            )
            .all();
          const needle = p.stageName.toLowerCase();
          const match =
            stages.find((s) => s.name.toLowerCase() === needle) ??
            stages.find((s) => s.name.toLowerCase().includes(needle));
          if (!match) {
            failureError = `Stage '${p.stageName}' not found in this pipeline.`;
            break;
          }
          targetStageId = match.id;
        }
        const res = await updateOpportunity(db, tenant, p.opportunityId, {
          ...(targetStageId ? { stageId: targetStageId } : {}),
          ...(p.status ? { status: p.status } : {}),
        });
        if ("error" in res) {
          failureError = `Could not update deal (${res.error}).`;
        } else {
          resultSummary = `Deal updated: ${res.opportunity.title}`;
          resultHref = `/app/customers/${opp.clientId}?tab=sales`;
        }
        break;
      }

      case "approve_content": {
        const p = ApproveContentPayloadSchema.parse(rawPayload);
        const content = await getContentItemRow(db, tenant, p.contentItemId);
        if (!content) {
          failureError = "Content draft not found.";
          break;
        }
        let privacyFlags: Array<{ resolved?: boolean }> = [];
        try {
          const parsedFlags = JSON.parse(content.privacyFlags || "[]");
          if (Array.isArray(parsedFlags)) privacyFlags = parsedFlags;
        } catch {
          failureError = "Content privacy flags could not be verified.";
          break;
        }
        const unresolvedCount = privacyFlags.filter((f) => f?.resolved !== true).length;
        if (unresolvedCount > 0) {
          failureError = `Resolve ${unresolvedCount} privacy flag${unresolvedCount === 1 ? "" : "s"} before approving.`;
          break;
        }
        if (p.confirmPrivacy) {
          await db
            .update(contentItems)
            .set({ privacyReviewed: true, updatedAt: now })
            .where(eq(contentItems.id, content.id));
        }
        const res = await approveContentItem(db, tenant, p.contentItemId);
        if ("error" in res) {
          failureError = res.error;
        } else {
          resultSummary = `Approved: ${res.content.title}`;
          resultHref = "/app/publishing";
        }
        break;
      }

      case "schedule_content": {
        const p = ScheduleContentPayloadSchema.parse(rawPayload);
        let connectionId = p.websiteConnectionId;
        if (!connectionId) {
          const conns = await listWebsiteConnections(db, tenant);
          const active = conns.find((c) => c.status === "active");
          if (!active) {
            failureError = "No active website connection configured for this business.";
            break;
          }
          connectionId = active.id;
        } else {
          const conn = await db
            .select({ id: websiteConnections.id })
            .from(websiteConnections)
            .where(
              and(
                eq(websiteConnections.id, connectionId),
                eq(websiteConnections.orgId, tenant.orgId),
                eq(websiteConnections.businessId, tenant.businessId),
                eq(websiteConnections.status, "active"),
              ),
            )
            .get();
          if (!conn) {
            failureError = "Selected website connection is not active.";
            break;
          }
        }
        const res = await scheduleContentItem(db, tenant, p.contentItemId, {
          websiteConnectionId: connectionId,
          scheduledFor: p.scheduledFor,
        });
        if ("error" in res) {
          failureError = res.error;
        } else {
          resultSummary = `Scheduled: ${res.content.title}`;
          resultHref = "/app/publishing";
        }
        break;
      }

      case "create_calendar_event": {
        const p = CreateCalendarEventPayloadSchema.parse(rawPayload);
        const res = await createEvent(
          db,
          { orgId: tenant.orgId, businessId: tenant.businessId },
          {
            title: p.title,
            day: p.day,
            startTime: p.startTime ?? null,
            endTime: p.endTime ?? null,
            notes: p.notes ?? "",
            place: p.place ?? null,
            customerId: p.customerId ?? null,
            customerVisible: false,
          },
          tenant.actorUserId,
        );
        if ("error" in res) {
          failureError = `Could not create calendar event (${res.error}).`;
        } else {
          resultSummary = `Event added: ${res.found.event.title} (${res.found.event.day})`;
          resultHref = `/app/calendar?month=${res.found.event.day.slice(0, 7)}&event=${res.found.event.id}`;
        }
        break;
      }
    }
  } catch (err) {
    failureError = err instanceof Error ? err.message : "Action execution failed.";
  }

  if (failureError) {
    await db
      .update(agentActionProposals)
      .set({
        status: "failed",
        errorMessage: failureError.slice(0, 400),
        resolvedAt: now,
      })
      .where(eq(agentActionProposals.id, existing.id));

    const updated = await db
      .select()
      .from(agentActionProposals)
      .where(eq(agentActionProposals.id, existing.id))
      .get();
    return {
      ok: false,
      error: failureError,
      status: 400,
      proposal: serializeProposal(updated!),
    };
  }

  await db
    .update(agentActionProposals)
    .set({
      status: "executed",
      resultSummary,
      resultHref,
      errorMessage: null,
      resolvedAt: now,
    })
    .where(eq(agentActionProposals.id, existing.id));

  const updated = await db
    .select()
    .from(agentActionProposals)
    .where(eq(agentActionProposals.id, existing.id))
    .get();
  return { ok: true, proposal: serializeProposal(updated!) };
}
