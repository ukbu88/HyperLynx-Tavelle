import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import {
  activityEvents,
  agentReminders,
  businesses,
  calendarEvents,
  clientNotes,
  clients,
  contacts,
  contentItems,
  customerFiles,
  customerInvoices,
  customerMessages,
  customerSignoffs,
  customerSteps,
  financeEntries,
  financeRecurring,
  libraryFiles,
  opportunities,
  outreachMessages,
  outreachTemplates,
  pages,
  pipelineStages,
  pipelines,
  portalAccess,
  projects,
  repairRecords,
  tasks,
  type TavelleDb,
} from "@tavelle/db";
import {
  AgentActionKindSchema,
  AgentMemoryCategorySchema,
  can,
  formatAud,
  type IntelligenceCitation,
  type IntelligenceUiAction,
  type Permission,
} from "@tavelle/contracts";
import { getWebsiteAnalyticsSummary } from "../analytics/service.js";
import { listAllowedBusinessesForUser } from "../businesses/service.js";
import {
  getAiAgentsReport,
  getAttributionSummary,
  getContentPerformance,
  getHeatmapReport,
  getObservabilityOverview,
  getStructuredEventsAndReleases,
  getVisitorJourneys,
  getWebsiteHealth,
} from "../../ocp/observability/service.js";
import type { ResolvedIntelligenceContext } from "./context.js";
import { deleteUserMemory, listUserMemories, upsertUserMemory } from "./memory.js";
import { createActionProposal } from "./proposals.js";
import { createReminder, listReminders, updateReminder } from "./reminders.js";

export type ToolExecutionContext = {
  db: TavelleDb;
  ctx: ResolvedIntelligenceContext;
  sessionId?: string | null;
  addCitation: (c: IntelligenceCitation) => void;
  addUiAction: (a: IntelligenceUiAction) => void;
};

export type ToolParamSpec = {
  type: "object";
  properties: Record<string, { type: string; description: string; enum?: readonly string[] }>;
  required?: readonly string[];
};

export type IntelligenceTool = {
  name: string;
  description: string;
  requiredModule?: string;
  requiredPermission?: Permission;
  parameters: ToolParamSpec;
  argsSchema?: z.ZodType<Record<string, unknown>>;
  execute: (args: Record<string, unknown>, env: ToolExecutionContext) => Promise<unknown>;
};

/** Validate raw tool arguments from the model against the tool's Zod schema if present. */
export function validateToolArgs(
  tool: Pick<IntelligenceTool, "argsSchema">,
  rawArgs: Record<string, unknown>,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (!tool.argsSchema) {
    return { ok: true, data: rawArgs };
  }
  const parsed = tool.argsSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    return { ok: false, error: message || "Invalid tool arguments." };
  }
  return { ok: true, data: parsed.data };
}

const VALID_NAV_PREFIXES = [
  "/app",
  "/app/customers",
  "/app/pipeline",
  "/app/projects",
  "/app/tasks",
  "/app/calendar",
  "/app/pages",
  "/app/documents",
  "/app/finance",
  "/app/publishing",
  "/app/website",
  "/capture",
  "/app/settings",
  "/app/org",
  "/portal",
] as const;

export function isAllowedRoute(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  const clean = path.split("?")[0] ?? path;
  return VALID_NAV_PREFIXES.some((p) => clean === p || clean.startsWith(`${p}/`));
}

/** Check whether this tool is authorised for the active user role and enabled business modules. */
export function isToolAuthorised(
  tool: Pick<IntelligenceTool, "requiredModule" | "requiredPermission">,
  ctx: Pick<ResolvedIntelligenceContext, "enabledModules" | "role">,
): boolean {
  if (tool.requiredModule && !ctx.enabledModules.includes(tool.requiredModule)) return false;
  if (tool.requiredPermission && !can(ctx.role, tool.requiredPermission)) return false;
  return true;
}

function money(cents: number | null | undefined): string {
  return cents == null ? "—" : formatAud(cents);
}

function daysBetween(aIso: string, bIso: string): number {
  const ms = Date.parse(`${bIso}T00:00:00Z`) - Date.parse(`${aIso}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const INTELLIGENCE_TOOLS: readonly IntelligenceTool[] = [
  {
    name: "get_daily_priorities",
    description:
      "Retrieve a consolidated briefing of today's priorities across tasks, calendar meetings, sales follow-ups, pending client approvals/agreements, unanswered client portal messages, project deadlines, and due/overdue invoices.",
    parameters: {
      type: "object",
      properties: {
        lookaheadDays: {
          type: "integer",
          description: "Days ahead to include for upcoming meetings/deadlines (default 7, max 30).",
        },
      },
    },
    argsSchema: z.object({
      lookaheadDays: z.number().int().min(1).max(30).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const lookahead = Math.min(30, Math.max(1, Number(args.lookaheadDays ?? 7) || 7));
      const horizon = addDaysIso(ctx.today, lookahead);
      const hasCrm = ctx.enabledModules.includes("crm");
      const hasSales = hasCrm && ctx.enabledModules.includes("sales");
      const hasTasks = ctx.enabledModules.includes("tasks");
      const hasCal = ctx.enabledModules.includes("calendar");
      const hasProjects = hasCrm && ctx.enabledModules.includes("projects");
      const hasPortal = hasCrm && ctx.enabledModules.includes("portal");
      const hasFinance =
        hasCrm && ctx.enabledModules.includes("financials") && can(ctx.role, "finance:manage");
      const hasPublishing = ctx.enabledModules.includes("publishing");
      const hasRepairRead = hasPublishing && can(ctx.role, "repair:read");
      const hasContentRead = hasPublishing && can(ctx.role, "content:read");
      const hasClientRead = hasCrm && can(ctx.role, "client:read");
      const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);
      const horizonEnd = new Date(`${horizon}T23:59:59Z`);

      const clientList = hasCrm
        ? await db
            .select({ id: clients.id, name: clients.name, status: clients.status })
            .from(clients)
            .where(
              and(
                eq(clients.orgId, ctx.orgId),
                eq(clients.businessId, ctx.businessId),
                isNull(clients.deletedAt),
              ),
            )
            .all()
        : [];
      const clientNames = new Map(clientList.map((c) => [c.id, c.name]));

      const [
        openTasks,
        meetings,
        openOpps,
        activeProjects,
        pendingSignoffs,
        clientMsgs,
        dueInvoices,
        draftContent,
        inProgressRepairs,
        dueReminders,
        recentLeads,
      ] = await Promise.all([
          hasTasks
            ? db
                .select()
                .from(tasks)
                .where(
                  and(
                    eq(tasks.orgId, ctx.orgId),
                    eq(tasks.businessId, ctx.businessId),
                    isNull(tasks.doneAt),
                  ),
                )
                .orderBy(asc(tasks.dueDate))
                .limit(100)
                .all()
            : Promise.resolve([]),
          hasCal
            ? db
                .select()
                .from(calendarEvents)
                .where(
                  and(
                    eq(calendarEvents.orgId, ctx.orgId),
                    eq(calendarEvents.businessId, ctx.businessId),
                    gte(calendarEvents.day, ctx.today),
                  ),
                )
                .orderBy(asc(calendarEvents.day), asc(calendarEvents.startTime))
                .limit(30)
                .all()
            : Promise.resolve([]),
          hasSales
            ? db
                .select()
                .from(opportunities)
                .where(
                  and(
                    eq(opportunities.orgId, ctx.orgId),
                    eq(opportunities.businessId, ctx.businessId),
                    eq(opportunities.status, "open"),
                  ),
                )
                .orderBy(asc(opportunities.nextFollowUp))
                .limit(80)
                .all()
            : Promise.resolve([]),
          hasProjects
            ? db
                .select()
                .from(projects)
                .where(
                  and(
                    eq(projects.orgId, ctx.orgId),
                    eq(projects.businessId, ctx.businessId),
                    eq(projects.status, "active"),
                  ),
                )
                .limit(60)
                .all()
            : Promise.resolve([]),
          hasPortal
            ? db
                .select()
                .from(customerSignoffs)
                .where(
                  and(
                    eq(customerSignoffs.orgId, ctx.orgId),
                    eq(customerSignoffs.businessId, ctx.businessId),
                    eq(customerSignoffs.status, "pending"),
                  ),
                )
                .limit(50)
                .all()
            : Promise.resolve([]),
          hasPortal
            ? db
                .select()
                .from(customerMessages)
                .where(
                  and(
                    eq(customerMessages.orgId, ctx.orgId),
                    eq(customerMessages.businessId, ctx.businessId),
                    eq(customerMessages.authorKind, "customer"),
                  ),
                )
                .orderBy(desc(customerMessages.createdAt))
                .limit(40)
                .all()
            : Promise.resolve([]),
          hasFinance
            ? db
                .select()
                .from(customerInvoices)
                .where(
                  and(
                    eq(customerInvoices.orgId, ctx.orgId),
                    eq(customerInvoices.businessId, ctx.businessId),
                    eq(customerInvoices.status, "due"),
                  ),
                )
                .orderBy(asc(customerInvoices.dueOn))
                .limit(40)
                .all()
            : Promise.resolve([]),
          hasContentRead
            ? db
                .select({
                  id: contentItems.id,
                  title: contentItems.title,
                  slug: contentItems.slug,
                  privacyReviewed: contentItems.privacyReviewed,
                  createdAt: contentItems.createdAt,
                })
                .from(contentItems)
                .where(
                  and(
                    eq(contentItems.orgId, ctx.orgId),
                    eq(contentItems.businessId, ctx.businessId),
                    eq(contentItems.status, "draft"),
                  ),
                )
                .orderBy(desc(contentItems.updatedAt))
                .limit(8)
                .all()
            : Promise.resolve([]),
          hasRepairRead
            ? db
                .select({
                  id: repairRecords.id,
                  manufacturer: repairRecords.manufacturer,
                  model: repairRecords.model,
                  reportedFault: repairRecords.reportedFault,
                  updatedAt: repairRecords.updatedAt,
                })
                .from(repairRecords)
                .where(
                  and(
                    eq(repairRecords.orgId, ctx.orgId),
                    eq(repairRecords.businessId, ctx.businessId),
                    eq(repairRecords.captureStatus, "in_progress"),
                  ),
                )
                .orderBy(desc(repairRecords.updatedAt))
                .limit(6)
                .all()
            : Promise.resolve([]),
          db
            .select()
            .from(agentReminders)
            .where(
              and(
                eq(agentReminders.orgId, ctx.orgId),
                eq(agentReminders.businessId, ctx.businessId),
                eq(agentReminders.userId, ctx.user.id),
                inArray(agentReminders.status, ["pending", "notified"]),
                lte(agentReminders.dueAt, horizonEnd),
              ),
            )
            .orderBy(asc(agentReminders.dueAt))
            .limit(8)
            .all(),
          hasClientRead
            ? db
                .select({ id: clients.id, name: clients.name, createdAt: clients.createdAt })
                .from(clients)
                .where(
                  and(
                    eq(clients.orgId, ctx.orgId),
                    eq(clients.businessId, ctx.businessId),
                    eq(clients.status, "lead"),
                    isNull(clients.deletedAt),
                    gte(clients.createdAt, sevenDaysAgo),
                  ),
                )
                .orderBy(desc(clients.createdAt))
                .limit(12)
                .all()
            : Promise.resolve([]),
        ]);

      const unansweredEnquiries: Array<{ id: string; name: string; createdAt: string }> = [];
      for (const lead of recentLeads) {
        const [anyOutreach, anyNote] = await Promise.all([
          db.select({ id: outreachMessages.id }).from(outreachMessages).where(eq(outreachMessages.clientId, lead.id)).get(),
          db.select({ id: clientNotes.id }).from(clientNotes).where(eq(clientNotes.clientId, lead.id)).get(),
        ]);
        if (!anyOutreach && !anyNote) {
          unansweredEnquiries.push({
            id: lead.id,
            name: lead.name,
            createdAt: lead.createdAt.toISOString(),
          });
        }
      }

      const overdueTasks = openTasks.filter((t) => t.dueDate && t.dueDate < ctx.today);
      const dueSoonTasks = openTasks.filter(
        (t) => t.dueDate && t.dueDate >= ctx.today && t.dueDate <= horizon,
      );
      for (const t of [...overdueTasks, ...dueSoonTasks].slice(0, 8)) {
        addCitation({
          id: t.id,
          kind: "task",
          label: t.title,
          sub: t.dueDate ? `Due ${t.dueDate}` : undefined,
          href: `/app/tasks?task=${t.id}`,
        });
      }

      const upcomingMeetings = meetings.filter((m) => m.day <= horizon);
      for (const m of upcomingMeetings.slice(0, 6)) {
        addCitation({
          id: m.id,
          kind: "meeting",
          label: m.title,
          sub: `${m.day}${m.startTime ? ` ${m.startTime}` : ""}`,
          href: `/app/calendar?month=${m.day.slice(0, 7)}&event=${m.id}`,
        });
      }

      const dueFollowUps = openOpps.filter((o) => o.nextFollowUp && o.nextFollowUp <= horizon);
      for (const o of dueFollowUps.slice(0, 6)) {
        addCitation({
          id: o.id,
          kind: "opportunity",
          label: o.title,
          sub: `${clientNames.get(o.clientId) ?? "Lead"} · ${money(o.valueCents)}`,
          href: `/app/customers/${o.clientId}?tab=sales`,
        });
      }

      const unseenClientMessages = clientMsgs.filter((m) => !m.seenAt);
      for (const m of unseenClientMessages.slice(0, 5)) {
        addCitation({
          id: m.id,
          kind: "message",
          label: `${clientNames.get(m.clientId) ?? "Customer"} message`,
          sub: m.body.slice(0, 60),
          href: `/app/customers/${m.clientId}?tab=messages`,
        });
      }

      for (const s of pendingSignoffs.slice(0, 5)) {
        addCitation({
          id: s.id,
          kind: "signoff",
          label: s.title,
          sub: `${clientNames.get(s.clientId) ?? "Customer"} · awaiting ${s.kind}`,
          href: `/app/customers/${s.clientId}?tab=portal`,
        });
      }

      const overdueInvoices = dueInvoices.filter((i) => i.dueOn < ctx.today);
      for (const inv of dueInvoices.slice(0, 5)) {
        addCitation({
          id: inv.id,
          kind: "invoice",
          label: `Invoice ${inv.number}`,
          sub: `${clientNames.get(inv.clientId) ?? "Customer"} · ${money(inv.amountCents)}`,
          href: `/app/customers/${inv.clientId}?tab=billing`,
        });
      }
      for (const ci of draftContent.slice(0, 4)) {
        addCitation({
          id: ci.id,
          kind: "content",
          label: ci.title,
          sub: "Draft awaiting review",
          href: "/app/publishing",
        });
      }
      for (const rr of inProgressRepairs.slice(0, 4)) {
        addCitation({
          id: rr.id,
          kind: "repair",
          label: `${rr.manufacturer} ${rr.model}`,
          sub: "In progress on bench",
          href: `/capture?id=${rr.id}`,
        });
      }
      for (const rm of dueReminders.slice(0, 4)) {
        addCitation({
          id: rm.id,
          kind: "reminder",
          label: rm.title,
          sub: rm.dueAt.toISOString().slice(0, 16).replace("T", " "),
          href: rm.href || "/app",
        });
      }

      return {
        today: ctx.today,
        tasks: {
          totalOpen: openTasks.length,
          overdue: overdueTasks.map((t) => ({
            id: t.id,
            title: t.title,
            dueDate: t.dueDate,
            daysOverdue: t.dueDate ? daysBetween(t.dueDate, ctx.today) : 0,
            customer: t.clientId ? clientNames.get(t.clientId) ?? null : null,
          })),
          dueSoon: dueSoonTasks.map((t) => ({
            id: t.id,
            title: t.title,
            dueDate: t.dueDate,
            customer: t.clientId ? clientNames.get(t.clientId) ?? null : null,
          })),
        },
        meetings: upcomingMeetings.map((m) => ({
          id: m.id,
          title: m.title,
          day: m.day,
          startTime: m.startTime,
          customer: m.clientId ? clientNames.get(m.clientId) ?? null : null,
        })),
        salesFollowUps: dueFollowUps.map((o) => ({
          id: o.id,
          title: o.title,
          customerId: o.clientId,
          customerName: clientNames.get(o.clientId) ?? "Unknown",
          value: money(o.valueCents),
          nextFollowUp: o.nextFollowUp,
          overdue: Boolean(o.nextFollowUp && o.nextFollowUp < ctx.today),
        })),
        projectsDueSoonOrOverdue: activeProjects
          .filter((p) => p.dueDate && p.dueDate <= horizon)
          .map((p) => ({
            id: p.id,
            name: p.name,
            customer: clientNames.get(p.clientId) ?? "Unknown",
            dueDate: p.dueDate,
            overdue: Boolean(p.dueDate && p.dueDate < ctx.today),
          })),
        waitingOnClients: {
          pendingApprovalsAndAgreements: pendingSignoffs.map((s) => ({
            id: s.id,
            kind: s.kind,
            title: s.title,
            customerId: s.clientId,
            customerName: clientNames.get(s.clientId) ?? "Unknown",
            sentAt: s.createdAt.toISOString().slice(0, 10),
          })),
        },
        unseenClientMessages: unseenClientMessages.map((m) => ({
          id: m.id,
          customerId: m.clientId,
          customerName: clientNames.get(m.clientId) ?? "Unknown",
          authorName: m.authorName,
          preview: m.body.slice(0, 140),
          createdAt: m.createdAt.toISOString(),
        })),
        finances: hasFinance
          ? {
              totalDue: money(dueInvoices.reduce((s, i) => s + i.amountCents, 0)),
              overdueCount: overdueInvoices.length,
              dueInvoices: dueInvoices.map((i) => ({
                number: i.number,
                customer: clientNames.get(i.clientId) ?? "Unknown",
                amount: money(i.amountCents),
                dueOn: i.dueOn,
                overdue: i.dueOn < ctx.today,
                claimedPaid: Boolean(i.claimedPaidAt),
              })),
            }
          : null,
        pendingContentReviews: hasContentRead
          ? {
              count: draftContent.length,
              items: draftContent.map((ci) => ({
                id: ci.id,
                title: ci.title,
                slug: ci.slug,
                privacyReviewed: Boolean(ci.privacyReviewed),
              })),
            }
          : null,
        inProgressRepairs: hasRepairRead
          ? {
              count: inProgressRepairs.length,
              items: inProgressRepairs.map((rr) => ({
                id: rr.id,
                device: `${rr.manufacturer} ${rr.model}`,
                reportedFault: rr.reportedFault.slice(0, 120),
                updatedAt: rr.updatedAt.toISOString(),
              })),
            }
          : null,
        dueReminders: dueReminders.map((rm) => ({
          id: rm.id,
          title: rm.title,
          dueAt: rm.dueAt.toISOString(),
          status: rm.status,
          href: rm.href,
        })),
        unansweredEnquiries: hasClientRead ? unansweredEnquiries.slice(0, 8) : null,
      };
    },
  },

  {
    name: "search_workspace",
    description:
      "Search across customers, contacts, pipeline deals, projects, tasks, internal pages (notes/briefs/SOPs), and uploaded documents by keyword.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword, business name, contact, or topic." },
      },
      required: ["query"],
    },
    argsSchema: z.object({
      query: z.string().trim().min(1).max(200),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const q = String(args.query ?? "").trim().toLowerCase();
      if (!q) return { results: [] };

      const [clientRows, contactRows, oppRows, projRows, taskRows, pageRows, libRows, fileRows, repairRows, contentRows] =
        await Promise.all([
          ctx.enabledModules.includes("crm")
            ? db
                .select()
                .from(clients)
                .where(
                  and(
                    eq(clients.orgId, ctx.orgId),
                    eq(clients.businessId, ctx.businessId),
                    isNull(clients.deletedAt),
                  ),
                )
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("crm")
            ? db
                .select()
                .from(contacts)
                .where(and(eq(contacts.orgId, ctx.orgId), eq(contacts.businessId, ctx.businessId)))
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("sales")
            ? db
                .select()
                .from(opportunities)
                .where(
                  and(eq(opportunities.orgId, ctx.orgId), eq(opportunities.businessId, ctx.businessId)),
                )
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("projects")
            ? db
                .select()
                .from(projects)
                .where(and(eq(projects.orgId, ctx.orgId), eq(projects.businessId, ctx.businessId)))
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("tasks")
            ? db
                .select()
                .from(tasks)
                .where(and(eq(tasks.orgId, ctx.orgId), eq(tasks.businessId, ctx.businessId)))
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("pages")
            ? db
                .select()
                .from(pages)
                .where(
                  and(
                    eq(pages.orgId, ctx.orgId),
                    eq(pages.businessId, ctx.businessId),
                    isNull(pages.archivedAt),
                  ),
                )
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("documents")
            ? db
                .select()
                .from(libraryFiles)
                .where(and(eq(libraryFiles.orgId, ctx.orgId), eq(libraryFiles.businessId, ctx.businessId)))
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("documents")
            ? db
                .select()
                .from(customerFiles)
                .where(
                  and(eq(customerFiles.orgId, ctx.orgId), eq(customerFiles.businessId, ctx.businessId)),
                )
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("publishing") && can(ctx.role, "repair:read")
            ? db
                .select({
                  id: repairRecords.id,
                  manufacturer: repairRecords.manufacturer,
                  model: repairRecords.model,
                  reportedFault: repairRecords.reportedFault,
                  diagnosedFault: repairRecords.diagnosedFault,
                  captureStatus: repairRecords.captureStatus,
                })
                .from(repairRecords)
                .where(
                  and(
                    eq(repairRecords.orgId, ctx.orgId),
                    eq(repairRecords.businessId, ctx.businessId),
                  ),
                )
                .limit(60)
                .all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("publishing") && can(ctx.role, "content:read")
            ? db
                .select({
                  id: contentItems.id,
                  title: contentItems.title,
                  slug: contentItems.slug,
                  summary: contentItems.summary,
                  status: contentItems.status,
                })
                .from(contentItems)
                .where(
                  and(
                    eq(contentItems.orgId, ctx.orgId),
                    eq(contentItems.businessId, ctx.businessId),
                  ),
                )
                .limit(60)
                .all()
            : Promise.resolve([]),
        ]);

      const clientMap = new Map(clientRows.map((c) => [c.id, c.name]));

      const matchedCustomers = clientRows
        .filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.legalName ?? "").toLowerCase().includes(q) ||
            (c.industry ?? "").toLowerCase().includes(q),
        )
        .slice(0, 10);
      for (const c of matchedCustomers) {
        addCitation({
          id: c.id,
          kind: "customer",
          label: c.name,
          sub: c.status,
          href: `/app/customers/${c.id}`,
        });
      }

      const matchedContacts = contactRows
        .filter(
          (ct) =>
            ct.name.toLowerCase().includes(q) ||
            (ct.email ?? "").toLowerCase().includes(q) ||
            (ct.phone ?? "").toLowerCase().includes(q),
        )
        .slice(0, 8);
      for (const ct of matchedContacts) {
        const custName = clientMap.get(ct.clientId);
        if (custName) {
          addCitation({
            id: ct.clientId,
            kind: "customer",
            label: custName,
            sub: `Contact: ${ct.name}`,
            href: `/app/customers/${ct.clientId}`,
          });
        }
      }

      const matchedOpps = oppRows
        .filter((o) => o.title.toLowerCase().includes(q))
        .slice(0, 8);
      for (const o of matchedOpps) {
        addCitation({
          id: o.id,
          kind: "opportunity",
          label: o.title,
          sub: `${clientMap.get(o.clientId) ?? "Customer"} · ${o.status}`,
          href: `/app/customers/${o.clientId}?tab=sales`,
        });
      }

      const matchedProjects = projRows
        .filter(
          (p) => p.name.toLowerCase().includes(q) || (p.summary ?? "").toLowerCase().includes(q),
        )
        .slice(0, 8);
      for (const p of matchedProjects) {
        addCitation({
          id: p.id,
          kind: "project",
          label: p.name,
          sub: `${clientMap.get(p.clientId) ?? "Customer"} · ${p.status}`,
          href: `/app/customers/${p.clientId}?tab=onboarding&show=projects`,
        });
      }

      const matchedTasks = taskRows
        .filter(
          (t) => t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q),
        )
        .slice(0, 8);
      for (const t of matchedTasks) {
        addCitation({
          id: t.id,
          kind: "task",
          label: t.title,
          sub: t.doneAt ? "Done" : t.dueDate ?? "Open",
          href: `/app/tasks?task=${t.id}`,
        });
      }

      const matchedPages = pageRows
        .filter(
          (p) => p.title.toLowerCase().includes(q) || p.text.toLowerCase().includes(q),
        )
        .slice(0, 8);
      for (const p of matchedPages) {
        addCitation({
          id: p.id,
          kind: "page",
          label: p.title || "Untitled page",
          sub: p.kind,
          href: `/app/pages/${p.id}`,
        });
      }

      const matchedDocs = [
        ...libRows
          .filter((f) => f.name.toLowerCase().includes(q))
          .map((f) => ({ id: f.id, name: f.name, source: "library" as const, clientId: null })),
        ...fileRows
          .filter((f) => f.name.toLowerCase().includes(q))
          .map((f) => ({
            id: f.id,
            name: f.name,
            source: "customer" as const,
            clientId: f.clientId,
          })),
      ].slice(0, 8);
      for (const d of matchedDocs) {
        addCitation({
          id: d.id,
          kind: "document",
          label: d.name,
          sub: d.clientId ? clientMap.get(d.clientId) ?? "Customer file" : "Library",
          href: d.clientId ? `/app/customers/${d.clientId}?tab=portal` : "/app/documents?view=library",
        });
      }

      const matchedRepairs = repairRows
        .filter(
          (r) =>
            r.manufacturer.toLowerCase().includes(q) ||
            r.model.toLowerCase().includes(q) ||
            r.reportedFault.toLowerCase().includes(q) ||
            r.diagnosedFault.toLowerCase().includes(q),
        )
        .slice(0, 6);
      for (const r of matchedRepairs) {
        addCitation({
          id: r.id,
          kind: "repair",
          label: `${r.manufacturer} ${r.model}`,
          sub: r.captureStatus === "in_progress" ? "In progress" : "Completed",
          href: `/capture?id=${r.id}`,
        });
      }

      const matchedContent = contentRows
        .filter(
          (ci) =>
            ci.title.toLowerCase().includes(q) ||
            ci.slug.toLowerCase().includes(q) ||
            ci.summary.toLowerCase().includes(q),
        )
        .slice(0, 6);
      for (const ci of matchedContent) {
        addCitation({
          id: ci.id,
          kind: "content",
          label: ci.title,
          sub: ci.status,
          href: "/app/publishing",
        });
      }

      return {
        customers: matchedCustomers.map((c) => ({ id: c.id, name: c.name, status: c.status, industry: c.industry })),
        contacts: matchedContacts.map((ct) => ({
          name: ct.name,
          email: ct.email,
          phone: ct.phone,
          customerId: ct.clientId,
          customerName: clientMap.get(ct.clientId) ?? null,
        })),
        opportunities: matchedOpps.map((o) => ({
          id: o.id,
          title: o.title,
          status: o.status,
          value: money(o.valueCents),
          customerName: clientMap.get(o.clientId) ?? null,
        })),
        projects: matchedProjects.map((p) => ({
          id: p.id,
          name: p.name,
          status: p.status,
          customerName: clientMap.get(p.clientId) ?? null,
        })),
        tasks: matchedTasks.map((t) => ({ id: t.id, title: t.title, done: Boolean(t.doneAt), dueDate: t.dueDate })),
        pages: matchedPages.map((p) => ({ id: p.id, title: p.title, kind: p.kind, excerpt: p.text.slice(0, 160) })),
        documents: matchedDocs,
        repairs: matchedRepairs.map((r) => ({
          id: r.id,
          device: `${r.manufacturer} ${r.model}`,
          captureStatus: r.captureStatus,
          reportedFault: r.reportedFault.slice(0, 120),
        })),
        contentItems: matchedContent.map((ci) => ({
          id: ci.id,
          title: ci.title,
          status: ci.status,
          slug: ci.slug,
        })),
      };
    },
  },

  {
    name: "get_customer_briefing",
    description:
      "Get a complete dossier for a specific customer/lead including profile, contacts, portal login state, notes, sales deals, projects, onboarding steps, recent messages, approvals/agreements, and (if authorised) invoices.",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        customerId: {
          type: "string",
          description: "Customer ID (defaults to the customer currently open on screen if omitted).",
        },
        customerName: {
          type: "string",
          description: "Optional customer/lead name to resolve if customerId is unknown.",
        },
      },
    },
    argsSchema: z.object({
      customerId: z.string().trim().min(1).max(120).optional(),
      customerName: z.string().trim().min(1).max(160).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      let customerId =
        typeof args.customerId === "string" && args.customerId.trim()
          ? args.customerId.trim()
          : null;

      if (!customerId && typeof args.customerName === "string" && args.customerName.trim()) {
        const needle = args.customerName.trim().toLowerCase();
        const all = await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(
            and(
              eq(clients.orgId, ctx.orgId),
              eq(clients.businessId, ctx.businessId),
              isNull(clients.deletedAt),
            ),
          )
          .all();
        const exact = all.find((c) => c.name.toLowerCase() === needle);
        const partial = all.find((c) => c.name.toLowerCase().includes(needle));
        customerId = (exact ?? partial)?.id ?? null;
      }

      customerId = customerId ?? ctx.activeCustomer?.id ?? null;
      if (!customerId) {
        return { error: "Specify a customer ID/name or open a customer page first." };
      }

      const cust = await db
        .select()
        .from(clients)
        .where(
          and(
            eq(clients.id, customerId),
            eq(clients.orgId, ctx.orgId),
            eq(clients.businessId, ctx.businessId),
            isNull(clients.deletedAt),
          ),
        )
        .get();
      if (!cust) return { error: "Customer not found in this business." };

      addCitation({
        id: cust.id,
        kind: "customer",
        label: cust.name,
        sub: cust.status,
        href: `/app/customers/${cust.id}`,
      });

      const hasFinance = ctx.enabledModules.includes("financials") && can(ctx.role, "finance:manage");

      const [contactRows, accessRows, noteRows, oppRows, projRows, stepRows, msgRows, signoffRows, invRows, pageRows] =
        await Promise.all([
          db.select().from(contacts).where(eq(contacts.clientId, cust.id)).all(),
          db.select().from(portalAccess).where(eq(portalAccess.clientId, cust.id)).all(),
          db
            .select()
            .from(clientNotes)
            .where(eq(clientNotes.clientId, cust.id))
            .orderBy(desc(clientNotes.createdAt))
            .limit(12)
            .all(),
          ctx.enabledModules.includes("sales")
            ? db.select().from(opportunities).where(eq(opportunities.clientId, cust.id)).all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("projects")
            ? db.select().from(projects).where(eq(projects.clientId, cust.id)).all()
            : Promise.resolve([]),
          db
            .select()
            .from(customerSteps)
            .where(eq(customerSteps.clientId, cust.id))
            .orderBy(asc(customerSteps.position))
            .all(),
          db
            .select()
            .from(customerMessages)
            .where(eq(customerMessages.clientId, cust.id))
            .orderBy(desc(customerMessages.createdAt))
            .limit(15)
            .all(),
          db
            .select()
            .from(customerSignoffs)
            .where(eq(customerSignoffs.clientId, cust.id))
            .orderBy(desc(customerSignoffs.createdAt))
            .limit(12)
            .all(),
          hasFinance
            ? db.select().from(customerInvoices).where(eq(customerInvoices.clientId, cust.id)).all()
            : Promise.resolve([]),
          ctx.enabledModules.includes("pages")
            ? db
                .select()
                .from(pages)
                .where(and(eq(pages.clientId, cust.id), isNull(pages.archivedAt)))
                .orderBy(desc(pages.updatedAt))
                .limit(8)
                .all()
            : Promise.resolve([]),
        ]);

      for (const p of projRows.slice(0, 4)) {
        addCitation({
          id: p.id,
          kind: "project",
          label: p.name,
          sub: p.status,
          href: `/app/customers/${cust.id}?tab=onboarding&show=projects`,
        });
      }
      for (const pg of pageRows.slice(0, 4)) {
        addCitation({
          id: pg.id,
          kind: "page",
          label: pg.title || "Untitled page",
          sub: pg.kind,
          href: `/app/pages/${pg.id}`,
        });
      }

      return {
        customer: {
          id: cust.id,
          name: cust.name,
          legalName: cust.legalName,
          status: cust.status,
          priority: cust.priority,
          abn: cust.abn,
          industry: cust.industry,
          website: cust.website,
          websiteStatus: cust.websiteStatus,
          instagram: parseJsonSafe<string[]>(cust.instagram, []),
          linkedin: parseJsonSafe<string[]>(cust.linkedin, []),
          otherLinks: parseJsonSafe<string[]>(cust.otherLinks, []),
          source: cust.source,
          tags: parseJsonSafe<string[]>(cust.tags, []),
        },
        contacts: contactRows.map((c) => ({
          name: c.name,
          email: c.email,
          phone: c.phone,
          role: c.role,
          isPrimary: c.isPrimary,
        })),
        portalAccess: accessRows.map((a) => ({
          name: a.name,
          email: a.email,
          status: a.status,
          acceptedAt: a.acceptedAt?.toISOString() ?? null,
        })),
        recentNotes: noteRows.map((n) => ({
          body: n.body,
          visibility: n.visibility,
          createdAt: n.createdAt.toISOString(),
        })),
        opportunities: oppRows.map((o) => ({
          title: o.title,
          status: o.status,
          value: money(o.valueCents),
          nextFollowUp: o.nextFollowUp,
          lostReason: o.lostReason,
        })),
        projects: projRows.map((p) => {
          const stages = parseJsonSafe<Array<{ id: string; name: string }>>(p.stages, []);
          const current = stages.find((s) => s.id === p.currentStageId)?.name ?? null;
          return {
            name: p.name,
            status: p.status,
            currentStage: current,
            dueDate: p.dueDate,
            agreed: money(p.agreedCents),
            ending: p.ending,
          };
        }),
        onboarding: {
          done: stepRows.filter((s) => s.status === "done").length,
          total: stepRows.length,
          openCustomerSteps: stepRows
            .filter((s) => s.status !== "done" && s.assignee === "customer")
            .map((s) => s.title),
        },
        recentMessages: msgRows
          .slice()
          .reverse()
          .map((m) => ({
            from: m.authorKind,
            authorName: m.authorName,
            body: m.body,
            requestStatus: m.requestStatus,
            seen: Boolean(m.seenAt),
            at: m.createdAt.toISOString(),
          })),
        approvalsAndAgreements: signoffRows.map((s) => ({
          kind: s.kind,
          title: s.title,
          status: s.status,
          respondedByName: s.respondedByName,
          responseNote: s.responseNote,
          sentAt: s.createdAt.toISOString().slice(0, 10),
        })),
        invoices: hasFinance
          ? invRows.map((i) => ({
              number: i.number,
              title: i.title,
              amount: money(i.amountCents),
              status: i.status,
              dueOn: i.dueOn,
              claimedPaid: Boolean(i.claimedPaidAt),
            }))
          : null,
        linkedPages: pageRows.map((p) => ({ id: p.id, kind: p.kind, title: p.title })),
      };
    },
  },

  {
    name: "list_pipeline_deals",
    description:
      "List sales pipelines, stages, and opportunities (open, won, or lost) with deal values and follow-up dates for prioritisation.",
    requiredModule: "sales",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["open", "won", "lost", "all"],
          description: "Filter deals by status (default open).",
        },
      },
    },
    argsSchema: z.object({
      status: z.enum(["open", "won", "lost", "all"]).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const statusFilter = String(args.status ?? "open");
      const [pipeRows, stageRows, oppRows, clientRows] = await Promise.all([
        db
          .select()
          .from(pipelines)
          .where(and(eq(pipelines.orgId, ctx.orgId), eq(pipelines.businessId, ctx.businessId)))
          .orderBy(asc(pipelines.position))
          .all(),
        db
          .select()
          .from(pipelineStages)
          .where(
            and(eq(pipelineStages.orgId, ctx.orgId), eq(pipelineStages.businessId, ctx.businessId)),
          )
          .orderBy(asc(pipelineStages.position))
          .all(),
        db
          .select()
          .from(opportunities)
          .where(
            and(
              eq(opportunities.orgId, ctx.orgId),
              eq(opportunities.businessId, ctx.businessId),
              statusFilter !== "all" ? eq(opportunities.status, statusFilter) : undefined,
            ),
          )
          .orderBy(asc(opportunities.nextFollowUp), desc(opportunities.valueCents))
          .limit(100)
          .all(),
        db
          .select({ id: clients.id, name: clients.name, priority: clients.priority })
          .from(clients)
          .where(
            and(
              eq(clients.orgId, ctx.orgId),
              eq(clients.businessId, ctx.businessId),
              isNull(clients.deletedAt),
            ),
          )
          .all(),
      ]);

      const stageNames = new Map(stageRows.map((s) => [s.id, s.name]));
      const clientNames = new Map(clientRows.map((c) => [c.id, c.name]));
      const clientPriorities = new Map(clientRows.map((c) => [c.id, c.priority]));

      for (const o of oppRows.slice(0, 8)) {
        addCitation({
          id: o.id,
          kind: "opportunity",
          label: o.title,
          sub: `${clientNames.get(o.clientId) ?? "Lead"} · ${money(o.valueCents)}`,
          href: `/app/customers/${o.clientId}?tab=sales`,
        });
      }

      return {
        today: ctx.today,
        pipelines: pipeRows.map((p) => ({
          name: p.name,
          stages: stageRows.filter((s) => s.pipelineId === p.id).map((s) => s.name),
        })),
        totalValue: money(oppRows.reduce((s, o) => s + o.valueCents, 0)),
        count: oppRows.length,
        deals: oppRows.map((o) => ({
          id: o.id,
          title: o.title,
          customerId: o.clientId,
          customerName: clientNames.get(o.clientId) ?? "Unknown",
          priority: clientPriorities.get(o.clientId) ?? null,
          stage: stageNames.get(o.stageId) ?? "Open",
          status: o.status,
          value: money(o.valueCents),
          nextFollowUp: o.nextFollowUp,
          followUpOverdue: Boolean(
            o.status === "open" && o.nextFollowUp && o.nextFollowUp < ctx.today,
          ),
          expectedCloseDate: o.expectedCloseDate,
        })),
      };
    },
  },

  {
    name: "list_projects_status",
    description:
      "List active, on-hold, or finished client projects with their current stage, due date, and any blocking client approvals or onboarding steps.",
    requiredModule: "projects",
    requiredPermission: "project:read",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["active", "on_hold", "done", "all"],
          description: "Filter projects by status (default active).",
        },
      },
    },
    argsSchema: z.object({
      status: z.enum(["active", "on_hold", "done", "all"]).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const status = String(args.status ?? "active");
      const [projRows, clientRows, pendingSignoffs, openSteps] = await Promise.all([
        db
          .select()
          .from(projects)
          .where(
            and(
              eq(projects.orgId, ctx.orgId),
              eq(projects.businessId, ctx.businessId),
              status !== "all" ? eq(projects.status, status) : undefined,
            ),
          )
          .orderBy(asc(projects.dueDate))
          .limit(80)
          .all(),
        db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(
            and(
              eq(clients.orgId, ctx.orgId),
              eq(clients.businessId, ctx.businessId),
              isNull(clients.deletedAt),
            ),
          )
          .all(),
        db
          .select()
          .from(customerSignoffs)
          .where(
            and(
              eq(customerSignoffs.orgId, ctx.orgId),
              eq(customerSignoffs.businessId, ctx.businessId),
              eq(customerSignoffs.status, "pending"),
            ),
          )
          .all(),
        db
          .select()
          .from(customerSteps)
          .where(
            and(
              eq(customerSteps.orgId, ctx.orgId),
              eq(customerSteps.businessId, ctx.businessId),
              eq(customerSteps.status, "open"),
            ),
          )
          .all(),
      ]);

      const clientNames = new Map(clientRows.map((c) => [c.id, c.name]));

      for (const p of projRows.slice(0, 8)) {
        addCitation({
          id: p.id,
          kind: "project",
          label: p.name,
          sub: clientNames.get(p.clientId) ?? undefined,
          href: `/app/customers/${p.clientId}?tab=onboarding&show=projects`,
        });
      }

      return {
        today: ctx.today,
        projects: projRows.map((p) => {
          const stages = parseJsonSafe<Array<{ id: string; name: string }>>(p.stages, []);
          const current = stages.find((s) => s.id === p.currentStageId)?.name ?? null;
          return {
            id: p.id,
            name: p.name,
            customerId: p.clientId,
            customerName: clientNames.get(p.clientId) ?? "Unknown",
            status: p.status,
            currentStage: current,
            dueDate: p.dueDate,
            overdue: Boolean(p.status === "active" && p.dueDate && p.dueDate < ctx.today),
            pendingClientApprovals: pendingSignoffs
              .filter((s) => s.clientId === p.clientId)
              .map((s) => s.title),
            openClientOnboardingSteps: openSteps
              .filter((s) => s.clientId === p.clientId && s.assignee === "customer")
              .map((s) => s.title),
          };
        }),
      };
    },
  },

  {
    name: "get_financial_overview",
    description:
      "Retrieve receivables (due/overdue/claimed-paid invoices), active recurring revenue plans, and recent money in vs out. Requires finance permission.",
    requiredModule: "financials",
    requiredPermission: "finance:manage",
    parameters: {
      type: "object",
      properties: {},
    },
    argsSchema: z.object({}),
    execute: async (_args, { db, ctx, addCitation }) => {
      const monthPrefix = ctx.today.slice(0, 7);
      const [invRows, recRows, entryRows, clientRows] = await Promise.all([
        db
          .select()
          .from(customerInvoices)
          .where(
            and(eq(customerInvoices.orgId, ctx.orgId), eq(customerInvoices.businessId, ctx.businessId)),
          )
          .orderBy(asc(customerInvoices.dueOn))
          .all(),
        db
          .select()
          .from(financeRecurring)
          .where(
            and(
              eq(financeRecurring.orgId, ctx.orgId),
              eq(financeRecurring.businessId, ctx.businessId),
              eq(financeRecurring.active, true),
            ),
          )
          .all(),
        db
          .select()
          .from(financeEntries)
          .where(
            and(
              eq(financeEntries.orgId, ctx.orgId),
              eq(financeEntries.businessId, ctx.businessId),
              gte(financeEntries.entryDate, `${monthPrefix}-01`),
            ),
          )
          .all(),
        db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(
            and(
              eq(clients.orgId, ctx.orgId),
              eq(clients.businessId, ctx.businessId),
              isNull(clients.deletedAt),
            ),
          )
          .all(),
      ]);

      const clientNames = new Map(clientRows.map((c) => [c.id, c.name]));
      const due = invRows.filter((i) => i.status === "due");
      for (const inv of due.slice(0, 6)) {
        addCitation({
          id: inv.id,
          kind: "invoice",
          label: `Invoice ${inv.number}`,
          sub: `${clientNames.get(inv.clientId) ?? "Customer"} · ${money(inv.amountCents)}`,
          href: `/app/customers/${inv.clientId}?tab=billing`,
        });
      }

      const moneyIn = entryRows
        .filter((e) => e.direction === "in")
        .reduce((s, e) => s + e.amountCents, 0);
      const moneyOut = entryRows
        .filter((e) => e.direction === "out")
        .reduce((s, e) => s + e.amountCents, 0);

      return {
        month: monthPrefix,
        monthCashflow: {
          in: money(moneyIn),
          out: money(moneyOut),
          net: money(moneyIn - moneyOut),
        },
        outstandingInvoicesTotal: money(due.reduce((s, i) => s + i.amountCents, 0)),
        overdueInvoicesCount: due.filter((i) => i.dueOn < ctx.today).length,
        dueInvoices: due.map((i) => ({
          number: i.number,
          title: i.title,
          customer: clientNames.get(i.clientId) ?? "Unknown",
          amount: money(i.amountCents),
          dueOn: i.dueOn,
          overdue: i.dueOn < ctx.today,
          claimedPaidByCustomer: Boolean(i.claimedPaidAt),
        })),
        activeRecurring: recRows.map((r) => ({
          name: r.name,
          direction: r.direction,
          amount: money(r.amountCents),
          frequency: r.frequency,
          nextDue: r.nextDue,
          customer: r.clientId ? clientNames.get(r.clientId) ?? null : null,
        })),
      };
    },
  },

  {
    name: "get_pages_and_notes",
    description:
      "Read recent internal Pages (meeting notes, project briefs, SOPs, ideas) or inspect one page by ID.",
    requiredModule: "pages",
    requiredPermission: "note:read",
    parameters: {
      type: "object",
      properties: {
        pageId: { type: "string", description: "Optional page ID to read full content." },
        query: { type: "string", description: "Optional keyword filter across page titles and text." },
      },
    },
    argsSchema: z.object({
      pageId: z.string().trim().min(1).max(120).optional(),
      query: z.string().trim().max(200).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const targetId =
        typeof args.pageId === "string" && args.pageId.trim()
          ? args.pageId.trim()
          : null;
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";

      if (targetId) {
        const pg = await db
          .select()
          .from(pages)
          .where(
            and(
              eq(pages.id, targetId),
              eq(pages.orgId, ctx.orgId),
              eq(pages.businessId, ctx.businessId),
              isNull(pages.archivedAt),
            ),
          )
          .get();
        if (!pg) return { error: "Page not found." };
        addCitation({
          id: pg.id,
          kind: "page",
          label: pg.title || "Untitled page",
          sub: pg.kind,
          href: `/app/pages/${pg.id}`,
        });
        return {
          page: {
            id: pg.id,
            title: pg.title,
            kind: pg.kind,
            text: pg.text.slice(0, 6000),
            updatedAt: pg.updatedAt.toISOString(),
          },
        };
      }

      const rows = await db
        .select()
        .from(pages)
        .where(
          and(
            eq(pages.orgId, ctx.orgId),
            eq(pages.businessId, ctx.businessId),
            isNull(pages.archivedAt),
          ),
        )
        .orderBy(desc(pages.updatedAt))
        .limit(40)
        .all();

      const filtered = q
        ? rows.filter(
            (r) => r.title.toLowerCase().includes(q) || r.text.toLowerCase().includes(q),
          )
        : rows;

      for (const p of filtered.slice(0, 8)) {
        addCitation({
          id: p.id,
          kind: "page",
          label: p.title || "Untitled page",
          sub: p.kind,
          href: `/app/pages/${p.id}`,
        });
      }

      return {
        pages: filtered.slice(0, 12).map((p) => ({
          id: p.id,
          title: p.title,
          kind: p.kind,
          excerpt: p.text.slice(0, 240),
          updatedAt: p.updatedAt.toISOString(),
        })),
      };
    },
  },

  {
    name: "ui_navigate",
    description:
      "Navigate the user's Tavelle interface to a specific screen, customer tab, or pre-filled creation drawer (e.g. /app/customers/:id?tab=portal, /app/pipeline?new=1, /app/documents?upload=1, /app/pages/:id, /app/finance, /app/settings). Use when the user asks to go to, open, or view a screen.",
    parameters: {
      type: "object",
      properties: {
        to: {
          type: "string",
          description: "Target Tavelle path (including optional ?tab= or ?new=1 query params).",
        },
        label: {
          type: "string",
          description: "Short human label for the destination (e.g. 'Open Coastal Cabinets Portal tab').",
        },
      },
      required: ["to"],
    },
    argsSchema: z.object({
      to: z.string().trim().min(1).max(400),
      label: z.string().trim().max(120).optional(),
    }),
    execute: async (args, { addUiAction }) => {
      const to = String(args.to ?? "").trim();
      if (!isAllowedRoute(to)) {
        return { error: "Invalid destination path." };
      }
      const label = typeof args.label === "string" ? args.label : undefined;
      addUiAction({ type: "navigate", to, label });
      return { ok: true, navigatedTo: to };
    },
  },

  {
    name: "ui_preview_portal",
    description:
      "Open the full-screen Client Portal Preview for a specific customer so the user can see exactly what their client sees.",
    requiredModule: "portal",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        customerId: { type: "string", description: "Customer ID to preview." },
      },
      required: ["customerId"],
    },
    argsSchema: z.object({
      customerId: z.string().trim().min(1).max(120),
    }),
    execute: async (args, { db, ctx, addUiAction }) => {
      const customerId = String(args.customerId ?? "").trim();
      const cust = await db
        .select({ id: clients.id, name: clients.name })
        .from(clients)
        .where(
          and(
            eq(clients.id, customerId),
            eq(clients.orgId, ctx.orgId),
            eq(clients.businessId, ctx.businessId),
            isNull(clients.deletedAt),
          ),
        )
        .get();
      if (!cust) return { error: "Customer not found." };
      addUiAction({ type: "preview_portal", customerId: cust.id, customerName: cust.name });
      return { ok: true, previewingCustomer: cust.name };
    },
  },

  {
    name: "ui_switch_business",
    description:
      "List businesses in the organisation or switch the user's active business workspace.",
    parameters: {
      type: "object",
      properties: {
        businessName: { type: "string", description: "Business name to switch to." },
      },
    },
    argsSchema: z.object({
      businessName: z.string().trim().max(160).optional(),
    }),
    execute: async (args, { db, ctx, addUiAction }) => {
      const list = (
        await listAllowedBusinessesForUser(db, ctx.orgId, ctx.membershipId, ctx.role)
      ).map((b) => ({ id: b.id, name: b.name, status: b.status }));

      const targetName = typeof args.businessName === "string" ? args.businessName.trim().toLowerCase() : "";
      if (!targetName) {
        return { businesses: list };
      }
      const match =
        list.find((b) => b.name.toLowerCase() === targetName) ??
        list.find((b) => b.name.toLowerCase().includes(targetName));
      if (!match) return { error: "No matching active business in this organisation.", businesses: list };
      addUiAction({ type: "switch_business", businessId: match.id, businessName: match.name });
      return { ok: true, switchedTo: match.name };
    },
  },

  {
    name: "ui_focus_record",
    description:
      "Bring a specific record (customer, invoice, task, opportunity, project, signoff, message, or page) into focus in the Tavelle workspace while explaining what matters next.",
    parameters: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["customer", "invoice", "task", "opportunity", "project", "signoff", "message", "page"],
          description: "Kind of record to bring into focus.",
        },
        id: { type: "string", description: "Record ID to focus." },
        label: { type: "string", description: "Optional short label describing the record." },
      },
      required: ["kind", "id"],
    },
    argsSchema: z.object({
      kind: z.enum(["customer", "invoice", "task", "opportunity", "project", "signoff", "message", "page"]),
      id: z.string().trim().min(1).max(120),
      label: z.string().trim().max(120).optional(),
    }),
    execute: async (args, { db, ctx, addUiAction }) => {
      const kind = args.kind as
        | "customer"
        | "invoice"
        | "task"
        | "opportunity"
        | "project"
        | "signoff"
        | "message"
        | "page";
      const id = String(args.id).trim();
      const label = typeof args.label === "string" && args.label.trim() ? args.label.trim() : undefined;

      const guards: Record<typeof kind, { module: string; permission: Permission }> = {
        invoice: { module: "financials", permission: "finance:manage" },
        signoff: { module: "portal", permission: "client:read" },
        message: { module: "portal", permission: "client:read" },
        opportunity: { module: "sales", permission: "client:read" },
        project: { module: "projects", permission: "project:read" },
        task: { module: "tasks", permission: "client:read" },
        page: { module: "pages", permission: "note:read" },
        customer: { module: "crm", permission: "client:read" },
      };

      const guard = guards[kind];
      if (!ctx.enabledModules.includes(guard.module) || !can(ctx.role, guard.permission)) {
        return { error: `You do not have permission or module access to focus ${kind} records.` };
      }

      let to: string;
      switch (kind) {
        case "customer": {
          const row = await db
            .select({ id: clients.id })
            .from(clients)
            .where(
              and(
                eq(clients.id, id),
                eq(clients.orgId, ctx.orgId),
                eq(clients.businessId, ctx.businessId),
                isNull(clients.deletedAt),
              ),
            )
            .get();
          if (!row) return { error: "Customer not found in this business." };
          to = `/app/customers/${id}`;
          break;
        }
        case "invoice": {
          const row = await db
            .select({ id: customerInvoices.id, clientId: customerInvoices.clientId })
            .from(customerInvoices)
            .where(
              and(
                eq(customerInvoices.id, id),
                eq(customerInvoices.orgId, ctx.orgId),
                eq(customerInvoices.businessId, ctx.businessId),
              ),
            )
            .get();
          if (!row) return { error: "Invoice not found in this business." };
          to = `/app/customers/${row.clientId}?tab=billing`;
          break;
        }
        case "signoff": {
          const row = await db
            .select({ id: customerSignoffs.id, clientId: customerSignoffs.clientId })
            .from(customerSignoffs)
            .where(
              and(
                eq(customerSignoffs.id, id),
                eq(customerSignoffs.orgId, ctx.orgId),
                eq(customerSignoffs.businessId, ctx.businessId),
              ),
            )
            .get();
          if (!row) return { error: "Signoff not found in this business." };
          to = `/app/customers/${row.clientId}?tab=portal`;
          break;
        }
        case "message": {
          const row = await db
            .select({ id: customerMessages.id, clientId: customerMessages.clientId })
            .from(customerMessages)
            .where(
              and(
                eq(customerMessages.id, id),
                eq(customerMessages.orgId, ctx.orgId),
                eq(customerMessages.businessId, ctx.businessId),
              ),
            )
            .get();
          if (!row) return { error: "Message not found in this business." };
          to = `/app/customers/${row.clientId}?tab=messages`;
          break;
        }
        case "task": {
          const row = await db
            .select({ id: tasks.id, clientId: tasks.clientId })
            .from(tasks)
            .where(
              and(
                eq(tasks.id, id),
                eq(tasks.orgId, ctx.orgId),
                eq(tasks.businessId, ctx.businessId),
              ),
            )
            .get();
          if (!row) return { error: "Task not found in this business." };
          to =
            row.clientId && ctx.activeCustomer?.id === row.clientId
              ? `/app/customers/${row.clientId}`
              : "/app/tasks";
          break;
        }
        case "opportunity": {
          const row = await db
            .select({ id: opportunities.id, clientId: opportunities.clientId })
            .from(opportunities)
            .where(
              and(
                eq(opportunities.id, id),
                eq(opportunities.orgId, ctx.orgId),
                eq(opportunities.businessId, ctx.businessId),
              ),
            )
            .get();
          if (!row) return { error: "Opportunity not found in this business." };
          to =
            ctx.activeCustomer?.id === row.clientId
              ? `/app/customers/${row.clientId}?tab=sales`
              : "/app/pipeline";
          break;
        }
        case "project": {
          const row = await db
            .select({ id: projects.id, clientId: projects.clientId })
            .from(projects)
            .where(
              and(
                eq(projects.id, id),
                eq(projects.orgId, ctx.orgId),
                eq(projects.businessId, ctx.businessId),
              ),
            )
            .get();
          if (!row) return { error: "Project not found in this business." };
          to =
            ctx.activeCustomer?.id === row.clientId
              ? `/app/customers/${row.clientId}`
              : "/app/projects";
          break;
        }
        case "page": {
          const row = await db
            .select({ id: pages.id })
            .from(pages)
            .where(
              and(
                eq(pages.id, id),
                eq(pages.orgId, ctx.orgId),
                eq(pages.businessId, ctx.businessId),
                isNull(pages.archivedAt),
              ),
            )
            .get();
          if (!row) return { error: "Page not found in this business." };
          to = `/app/pages/${id}`;
          break;
        }
      }

      addUiAction({
        type: "focus_record",
        kind,
        id,
        to,
        ...(label ? { label } : {}),
      });
      return { ok: true, focused: { kind, id, to } };
    },
  },

  {
    name: "ui_stage_draft",
    description:
      "Open a pre-filled composer in Tavelle for a task, client note, or client portal message so the user can review and save it themselves. Never mutates records directly.",
    requiredPermission: "client:write",
    parameters: {
      type: "object",
      properties: {
        draftKind: {
          type: "string",
          enum: ["task", "client_note", "client_message"],
          description: "Type of draft composer to stage.",
        },
        customerId: {
          type: "string",
          description: "Customer ID (required for client_note/client_message unless a customer is currently active on screen).",
        },
        title: { type: "string", description: "Optional pre-filled title (for task)." },
        body: { type: "string", description: "Optional pre-filled note, task description, or message body." },
        dueDate: { type: "string", description: "Optional due date in YYYY-MM-DD format (for task)." },
        visibility: {
          type: "string",
          enum: ["internal", "customer"],
          description: "Optional visibility for client notes.",
        },
        label: { type: "string", description: "Optional short label for the staged draft." },
      },
      required: ["draftKind"],
    },
    argsSchema: z.object({
      draftKind: z.enum(["task", "client_note", "client_message"]),
      customerId: z.string().trim().max(120).optional(),
      title: z.string().trim().max(200).optional(),
      body: z.string().trim().max(4000).optional(),
      dueDate: z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "dueDate must be YYYY-MM-DD")
        .optional(),
      visibility: z.enum(["internal", "customer"]).optional(),
      label: z.string().trim().max(120).optional(),
    }),
    execute: async (args, { db, ctx, addUiAction }) => {
      const draftKind = args.draftKind as "task" | "client_note" | "client_message";

      const hasRequiredModules =
        draftKind === "task"
          ? ctx.enabledModules.includes("tasks")
          : draftKind === "client_note"
            ? ctx.enabledModules.includes("crm")
            : ctx.enabledModules.includes("crm") && ctx.enabledModules.includes("portal");

      if (!hasRequiredModules) {
        return { error: `Required module is not enabled for ${draftKind}.` };
      }
      if (draftKind === "task" && !can(ctx.role, "task:write")) {
        return { error: `Your role (${ctx.role}) cannot create tasks.` };
      }

      const explicitCustomerId =
        typeof args.customerId === "string" && args.customerId.trim()
          ? args.customerId.trim()
          : null;
      const resolvedCustomerId =
        draftKind === "task"
          ? explicitCustomerId
          : explicitCustomerId ?? ctx.activeCustomer?.id ?? null;

      if ((draftKind === "client_note" || draftKind === "client_message") && !resolvedCustomerId) {
        return { error: "Specify a customerId or open a customer page first." };
      }

      let cust: { id: string; name: string } | undefined;
      if (resolvedCustomerId) {
        cust = await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(
            and(
              eq(clients.id, resolvedCustomerId),
              eq(clients.orgId, ctx.orgId),
              eq(clients.businessId, ctx.businessId),
              isNull(clients.deletedAt),
            ),
          )
          .get();
        if (!cust) {
          return { error: "Customer not found in this business." };
        }
      }

      const title = typeof args.title === "string" && args.title.trim() ? args.title.trim() : undefined;
      const body = typeof args.body === "string" && args.body.trim() ? args.body.trim() : undefined;
      const dueDate =
        typeof args.dueDate === "string" && args.dueDate.trim() ? args.dueDate.trim() : undefined;
      const visibility =
        args.visibility === "internal" || args.visibility === "customer"
          ? args.visibility
          : undefined;
      const label = typeof args.label === "string" && args.label.trim() ? args.label.trim() : undefined;

      addUiAction({
        type: "stage_draft",
        draftKind,
        ...(cust ? { customerId: cust.id, customerName: cust.name } : {}),
        ...(title ? { title } : {}),
        ...(body ? { body } : {}),
        ...(dueDate ? { dueDate } : {}),
        ...(visibility ? { visibility } : {}),
        ...(label ? { label } : {}),
      });

      return { ok: true, staged: draftKind, requiresUserConfirmation: true };
    },
  },

  {
    name: "list_repairs",
    description:
      "List bench repair captures for the active business (in-progress or completed), including device, fault, outcome, technician, and whether a content draft exists.",
    requiredModule: "publishing",
    requiredPermission: "repair:read",
    parameters: {
      type: "object",
      properties: {
        captureStatus: {
          type: "string",
          enum: ["in_progress", "completed", "all"],
          description: "Filter by bench capture status (default all).",
        },
        query: { type: "string", description: "Optional keyword filter across device or fault." },
        limit: { type: "integer", description: "Max rows to return (default 20, max 40)." },
      },
    },
    argsSchema: z.object({
      captureStatus: z.enum(["in_progress", "completed", "all"]).optional(),
      query: z.string().trim().max(160).optional(),
      limit: z.number().int().min(1).max(40).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const status = String(args.captureStatus ?? "all");
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      const limit = Math.min(40, Math.max(1, Number(args.limit ?? 20) || 20));

      const [rows, contents] = await Promise.all([
        db
          .select()
          .from(repairRecords)
          .where(
            and(
              eq(repairRecords.orgId, ctx.orgId),
              eq(repairRecords.businessId, ctx.businessId),
              status !== "all" ? eq(repairRecords.captureStatus, status) : undefined,
            ),
          )
          .orderBy(desc(repairRecords.updatedAt))
          .limit(60)
          .all(),
        db
          .select({ repairRecordId: contentItems.repairRecordId, status: contentItems.status, title: contentItems.title })
          .from(contentItems)
          .where(
            and(
              eq(contentItems.orgId, ctx.orgId),
              eq(contentItems.businessId, ctx.businessId),
            ),
          )
          .all(),
      ]);

      const contentByRepair = new Map(contents.map((ci) => [ci.repairRecordId, ci]));
      const filtered = q
        ? rows.filter(
            (r) =>
              r.manufacturer.toLowerCase().includes(q) ||
              r.model.toLowerCase().includes(q) ||
              r.reportedFault.toLowerCase().includes(q) ||
              r.diagnosedFault.toLowerCase().includes(q),
          )
        : rows;

      for (const r of filtered.slice(0, 6)) {
        addCitation({
          id: r.id,
          kind: "repair",
          label: `${r.manufacturer} ${r.model}`,
          sub: r.captureStatus === "in_progress" ? "In progress" : r.repairOutcome,
          href: `/capture?id=${r.id}`,
        });
      }

      return {
        total: filtered.length,
        repairs: filtered.slice(0, limit).map((r) => {
          const ci = contentByRepair.get(r.id);
          return {
            id: r.id,
            device: `${r.manufacturer} ${r.model}`,
            category: r.deviceCategory,
            captureStatus: r.captureStatus,
            reportedFault: r.reportedFault.slice(0, 180),
            diagnosedFault: r.diagnosedFault.slice(0, 180),
            outcome: r.repairOutcome,
            technician: r.technicianName,
            contentStatus: ci?.status ?? null,
            contentTitle: ci?.title ?? null,
            updatedAt: r.updatedAt.toISOString(),
          };
        }),
      };
    },
  },

  {
    name: "list_content_queue",
    description:
      "List repair gallery content items in Tavelle's publishing queue (draft, approved, scheduled, published, or rejected), including privacy review status.",
    requiredModule: "publishing",
    requiredPermission: "content:read",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["draft", "approved", "scheduled", "published", "rejected", "all"],
          description: "Filter by content status (default all).",
        },
        limit: { type: "integer", description: "Max items to return (default 20, max 40)." },
      },
    },
    argsSchema: z.object({
      status: z.enum(["draft", "approved", "scheduled", "published", "rejected", "all"]).optional(),
      limit: z.number().int().min(1).max(40).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const status = String(args.status ?? "all");
      const limit = Math.min(40, Math.max(1, Number(args.limit ?? 20) || 20));

      const rows = await db
        .select()
        .from(contentItems)
        .where(
          and(
            eq(contentItems.orgId, ctx.orgId),
            eq(contentItems.businessId, ctx.businessId),
            status !== "all" ? eq(contentItems.status, status) : undefined,
          ),
        )
        .orderBy(desc(contentItems.updatedAt))
        .limit(limit)
        .all();

      for (const ci of rows.slice(0, 6)) {
        addCitation({
          id: ci.id,
          kind: "content",
          label: ci.title,
          sub: ci.status,
          href: "/app/publishing",
        });
      }

      return {
        count: rows.length,
        items: rows.map((ci) => {
          const flags = parseJsonSafe<Array<{ resolved?: boolean }>>(ci.privacyFlags, []);
          return {
            id: ci.id,
            title: ci.title,
            slug: ci.slug,
            status: ci.status,
            summary: ci.summary.slice(0, 180),
            privacyReviewed: Boolean(ci.privacyReviewed),
            unresolvedPrivacyFlags: flags.filter((f) => !f.resolved).length,
            scheduledFor: ci.scheduledFor ? ci.scheduledFor.toISOString() : null,
            updatedAt: ci.updatedAt.toISOString(),
          };
        }),
      };
    },
  },

  {
    name: "get_website_analytics",
    description:
      "Retrieve website observability overview (measured pageviews, intent clicks, confirmed leads, estimated sessions, channels incl. AI assistants and unknown, top pages, and campaigns).",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        days: {
          type: "integer",
          description: "Lookback window in days (7, 30, or 90; default 30).",
        },
        device: {
          type: "string",
          description: "Optional device filter: all, mobile, tablet, or desktop.",
        },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
      device: z.enum(["all", "mobile", "tablet", "desktop"]).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const rangeDays: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      const scope = { orgId: ctx.orgId, businessId: ctx.businessId };
      const ocp = await getObservabilityOverview(db, scope, {
        days: rangeDays,
        device: typeof args.device === "string" ? args.device : undefined,
      });
      if (ocp.environments.length > 0 && ocp.measured.pageviews > 0) {
        return {
          source: "ocp",
          note: "Measured counts and estimated sessions are strictly separated. Zero customer PII included.",
          ...ocp,
        };
      }
      const biz = await db
        .select({ analyticsKey: businesses.analyticsKey })
        .from(businesses)
        .where(and(eq(businesses.id, ctx.businessId), eq(businesses.orgId, ctx.orgId)))
        .get();
      return {
        source: ocp.environments.length > 0 ? "ocp_empty" : "legacy",
        ...(await getWebsiteAnalyticsSummary(db, scope, {
          rangeDays: rangeDays === 7 ? 7 : 30,
          analyticsEnabled: Boolean(biz?.analyticsKey) || ocp.environments.length > 0,
        })),
      };
    },
  },

  {
    name: "get_visitor_journeys",
    description:
      "Read-only aggregate visitor journeys: top entry pages, exit pages, common multi-page sequences, and conversion funnel drop-off. Contains zero customer PII.",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (7, 30, or 90; default 30)." },
        device: { type: "string", description: "Optional filter: all, mobile, tablet, or desktop." },
        channel: { type: "string", description: "Optional channel filter (organic, ai_assistant, direct, social, paid, referral, unknown)." },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
      device: z.enum(["all", "mobile", "tablet", "desktop"]).optional(),
      channel: z.string().trim().max(40).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const days: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      return getVisitorJourneys(db, { orgId: ctx.orgId, businessId: ctx.businessId }, {
        days,
        device: typeof args.device === "string" ? args.device : undefined,
        channel: typeof args.channel === "string" ? args.channel : undefined,
      });
    },
  },

  {
    name: "get_page_engagement_and_heatmaps",
    description:
      "Read-only page engagement summary: scroll milestones (25/50/75/100%), section active viewing time & exits, top clicked semantic targets, frustration clicks, and non-interactive clicks.",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (7, 30, or 90; default 30)." },
        path: { type: "string", description: "Page path to inspect (defaults to /)." },
        device: { type: "string", description: "Optional device filter: all, mobile, tablet, or desktop." },
        viewportBucket: { type: "string", description: "Optional viewport bucket: xs, sm, md, lg, or xl." },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
      path: z.string().trim().max(200).optional(),
      device: z.enum(["all", "mobile", "tablet", "desktop"]).optional(),
      viewportBucket: z.enum(["all", "xs", "sm", "md", "lg", "xl"]).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const days: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      const report = await getHeatmapReport(db, { orgId: ctx.orgId, businessId: ctx.businessId }, {
        days,
        path: typeof args.path === "string" ? args.path : undefined,
        device: typeof args.device === "string" ? args.device : undefined,
        viewportBucket: typeof args.viewportBucket === "string" ? args.viewportBucket : undefined,
      });
      // Omit raw coordinate array from LLM context; keep semantic targets, scroll funnel & section metrics.
      const { grid: _grid, ...summary } = report;
      return { ...summary, totalHotspotCells: _grid.length };
    },
  },

  {
    name: "get_content_performance",
    description:
      "Read-only performance of published repair gallery cases and articles: views, organic views, attributed enquiries, device/manufacturer breakdown, and publish-date timeline. Never fabricates AI search impressions.",
    requiredModule: "publishing",
    requiredPermission: "content:read",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (7, 30, or 90; default 30)." },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const days: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      return getContentPerformance(db, { orgId: ctx.orgId, businessId: ctx.businessId }, { days });
    },
  },

  {
    name: "get_lead_attribution_summary",
    description:
      "Read-only aggregated attribution linking website channels, entry pages, and content slugs to enquiries, response times, won/lost deals, and (for owners/admins only) revenue. Contains zero customer names, emails, phones, or notes.",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (7, 30, or 90; default 30)." },
        channel: { type: "string", description: "Optional source channel filter." },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
      channel: z.string().trim().max(40).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const days: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      return getAttributionSummary(
        db,
        { orgId: ctx.orgId, businessId: ctx.businessId },
        { days, channel: typeof args.channel === "string" ? args.channel : undefined },
        {
          canSeeFinance: can(ctx.role, "finance:manage"),
          includeIdentifiers: false,
        },
      );
    },
  },

  {
    name: "get_website_health",
    description:
      "Read-only website health report: Core Web Vitals averages (LCP, INP, CLS), sanitised JS error and failed-request counts, and OCP environment ingestion status.",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (7, 30, or 90; default 30)." },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const days: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      return getWebsiteHealth(db, { orgId: ctx.orgId, businessId: ctx.businessId }, { days });
    },
  },

  {
    name: "get_ai_agent_activity",
    description:
      "Read-only report of AI agents and crawlers visiting connected websites (live user fetchers, search crawlers, training crawlers, and browser agents), kept separate from human pageviews and AI-referred human sessions.",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (7, 30, or 90; default 30)." },
        path: { type: "string", description: "Optional path prefix filter, e.g. /work or /repair." },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
      path: z.string().trim().max(200).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const days: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      return getAiAgentsReport(
        db,
        { orgId: ctx.orgId, businessId: ctx.businessId },
        { days, path: typeof args.path === "string" ? args.path : undefined },
      );
    },
  },

  {
    name: "get_website_events_and_releases",
    description:
      "Read-only report of structured custom events, media engagement milestones, recent deployment/handshake releases, and environment data-governance settings (origin locking, retention, handshake status).",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (7, 30, or 90; default 30)." },
        path: { type: "string", description: "Optional exact page path filter, e.g. /contact." },
      },
    },
    argsSchema: z.object({
      days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
      path: z.string().trim().max(200).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const days: 7 | 30 | 90 = args.days === 7 ? 7 : args.days === 90 ? 90 : 30;
      return getStructuredEventsAndReleases(
        db,
        { orgId: ctx.orgId, businessId: ctx.businessId },
        { days, path: typeof args.path === "string" ? args.path : undefined },
      );
    },
  },

  {
    name: "get_outreach_history",
    description:
      "Read recent SMS and email outreach messages sent from Tavelle (for a specific customer or across the business) and list available message templates.",
    requiredModule: "crm",
    requiredPermission: "client:read",
    parameters: {
      type: "object",
      properties: {
        customerId: {
          type: "string",
          description: "Optional customer ID (defaults to active customer on screen if any).",
        },
      },
    },
    argsSchema: z.object({
      customerId: z.string().trim().min(1).max(120).optional(),
    }),
    execute: async (args, { db, ctx, addCitation }) => {
      const customerId =
        typeof args.customerId === "string" && args.customerId.trim()
          ? args.customerId.trim()
          : ctx.activeCustomer?.id ?? null;

      const [msgs, tpls, custRows] = await Promise.all([
        db
          .select()
          .from(outreachMessages)
          .where(
            and(
              eq(outreachMessages.orgId, ctx.orgId),
              eq(outreachMessages.businessId, ctx.businessId),
              customerId ? eq(outreachMessages.clientId, customerId) : undefined,
            ),
          )
          .orderBy(desc(outreachMessages.createdAt))
          .limit(20)
          .all(),
        db
          .select({
            id: outreachTemplates.id,
            name: outreachTemplates.name,
            channel: outreachTemplates.channel,
            subject: outreachTemplates.subject,
          })
          .from(outreachTemplates)
          .where(
            and(
              eq(outreachTemplates.orgId, ctx.orgId),
              eq(outreachTemplates.businessId, ctx.businessId),
            ),
          )
          .all(),
        db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(
            and(
              eq(clients.orgId, ctx.orgId),
              eq(clients.businessId, ctx.businessId),
              isNull(clients.deletedAt),
            ),
          )
          .all(),
      ]);

      const clientNames = new Map(custRows.map((c) => [c.id, c.name]));
      for (const m of msgs.slice(0, 5)) {
        addCitation({
          id: m.id,
          kind: "outreach",
          label: `${m.channel.toUpperCase()} to ${clientNames.get(m.clientId) ?? m.recipient}`,
          sub: m.status,
          href: `/app/customers/${m.clientId}`,
        });
      }

      return {
        messages: msgs.map((m) => ({
          id: m.id,
          customerId: m.clientId,
          customerName: clientNames.get(m.clientId) ?? "Customer",
          channel: m.channel,
          recipient: m.recipient,
          subject: m.subject,
          body: m.body.slice(0, 220),
          status: m.status,
          sentAt: m.createdAt.toISOString(),
        })),
        templates: tpls,
      };
    },
  },

  {
    name: "remember_user_fact",
    description:
      "Save a lasting fact, preference, workflow rule, goal, or communication style note into this user's private persistent memory so you remember it in future chats.",
    requiredPermission: "note:write",
    parameters: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "Short, factual note to remember (e.g. 'Prefers short bullet summaries' or 'Focuses on iPod and console repairs').",
        },
        category: {
          type: "string",
          enum: ["preference", "fact", "workflow", "goal", "style"],
          description: "Category of memory (default preference).",
        },
        scope: {
          type: "string",
          enum: ["business", "personal"],
          description: "Use 'business' for active-business rules, 'personal' for cross-business preferences (default business).",
        },
        pinned: {
          type: "boolean",
          description: "Pin important standing instructions so they are always included first.",
        },
      },
      required: ["content"],
    },
    argsSchema: z.object({
      content: z.string().trim().min(1).max(400),
      category: AgentMemoryCategorySchema.optional(),
      scope: z.enum(["business", "personal"]).optional(),
      pinned: z.boolean().optional(),
    }),
    execute: async (args, { db, ctx, sessionId, addUiAction }) => {
      const mem = await upsertUserMemory(db, {
        orgId: ctx.orgId,
        userId: ctx.user.id,
        businessId: ctx.businessId,
        input: {
          content: String(args.content),
          category: (args.category as "preference" | "fact" | "workflow" | "goal" | "style") ?? "preference",
          scope: args.scope === "personal" ? "personal" : "business",
          pinned: typeof args.pinned === "boolean" ? args.pinned : undefined,
        },
        source: "agent",
        sourceSessionId: sessionId ?? null,
      });
      addUiAction({ type: "memory_saved", memoryId: mem.id, content: mem.content });
      return { ok: true, memory: mem };
    },
  },

  {
    name: "forget_user_fact",
    description: "Remove a saved memory belonging to the current user by its memory ID.",
    requiredPermission: "note:write",
    parameters: {
      type: "object",
      properties: {
        memoryId: { type: "string", description: "The ID of the memory to delete." },
      },
      required: ["memoryId"],
    },
    argsSchema: z.object({
      memoryId: z.string().trim().min(1).max(120),
    }),
    execute: async (args, { db, ctx }) => {
      const deleted = await deleteUserMemory(db, {
        orgId: ctx.orgId,
        userId: ctx.user.id,
        id: String(args.memoryId),
      });
      return deleted ? { ok: true, deletedId: args.memoryId } : { error: "Memory not found." };
    },
  },

  {
    name: "list_user_memories",
    description: "List all persistent memories currently saved for this user in the active business.",
    parameters: { type: "object", properties: {} },
    argsSchema: z.object({}),
    execute: async (_args, { db, ctx }) => {
      const memories = await listUserMemories(db, {
        orgId: ctx.orgId,
        userId: ctx.user.id,
        businessId: ctx.businessId,
        limit: 50,
      });
      return { count: memories.length, memories };
    },
  },

  {
    name: "set_reminder",
    description:
      "Create a personal reminder for the current user that will alert them and send a push notification when due. Use ISO 8601 timestamps (with timezone offset when possible).",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short reminder title." },
        dueAt: { type: "string", description: "ISO 8601 timestamp when the reminder should fire (e.g. 2026-12-23T09:00:00+10:00)." },
        notes: { type: "string", description: "Optional extra context." },
        href: { type: "string", description: "Optional Tavelle route to open when tapped." },
      },
      required: ["title", "dueAt"],
    },
    argsSchema: z.object({
      title: z.string().trim().min(1).max(200),
      dueAt: z.string().trim().min(1).max(64),
      notes: z.string().trim().max(1000).optional(),
      href: z.string().trim().max(400).optional(),
    }),
    execute: async (args, { db, ctx, addUiAction, addCitation }) => {
      const res = await createReminder(db, {
        orgId: ctx.orgId,
        businessId: ctx.businessId,
        userId: ctx.user.id,
        input: {
          title: String(args.title),
          dueAt: String(args.dueAt),
          notes: typeof args.notes === "string" ? args.notes : undefined,
          href: typeof args.href === "string" ? args.href : undefined,
        },
      });
      if (!res.ok) return { error: res.error };
      addUiAction({ type: "reminder_set", reminder: res.reminder });
      addCitation({
        id: res.reminder.id,
        kind: "reminder",
        label: res.reminder.title,
        sub: res.reminder.dueAt.slice(0, 16).replace("T", " "),
        href: res.reminder.href || "/app",
      });
      return { ok: true, reminder: res.reminder };
    },
  },

  {
    name: "list_reminders",
    description: "List the current user's personal reminders (open, notified, done, or all).",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["open", "pending", "notified", "done", "all"],
          description: "Filter reminders by status (default open).",
        },
      },
    },
    argsSchema: z.object({
      status: z.enum(["open", "pending", "notified", "done", "all"]).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const reminders = await listReminders(db, {
        orgId: ctx.orgId,
        businessId: ctx.businessId,
        userId: ctx.user.id,
        status: (args.status as "open" | "pending" | "notified" | "done" | "all") ?? "open",
      });
      return { count: reminders.length, reminders };
    },
  },

  {
    name: "update_reminder",
    description: "Mark a reminder done/dismissed or snooze it by a number of minutes.",
    parameters: {
      type: "object",
      properties: {
        reminderId: { type: "string", description: "Reminder ID to update." },
        status: {
          type: "string",
          enum: ["done", "dismissed", "pending"],
          description: "New status for the reminder.",
        },
        snoozeMinutes: { type: "integer", description: "Optional snooze duration in minutes (5..43200)." },
      },
      required: ["reminderId"],
    },
    argsSchema: z.object({
      reminderId: z.string().trim().min(1).max(120),
      status: z.enum(["done", "dismissed", "pending"]).optional(),
      snoozeMinutes: z.number().int().min(5).max(43200).optional(),
    }),
    execute: async (args, { db, ctx }) => {
      const res = await updateReminder(db, {
        orgId: ctx.orgId,
        businessId: ctx.businessId,
        userId: ctx.user.id,
        id: String(args.reminderId),
        input: {
          status: args.status as "done" | "dismissed" | "pending" | undefined,
          snoozeMinutes: typeof args.snoozeMinutes === "number" ? args.snoozeMinutes : undefined,
        },
      });
      return res.ok ? { ok: true, reminder: res.reminder } : { error: res.error };
    },
  },

  {
    name: "propose_action",
    description:
      "Propose a workspace mutation or customer message as an inline Approve/Dismiss card inside chat. NEVER mutates data until the user explicitly taps Approve. Strictly checked against the user's live role and enabled modules.",
    parameters: {
      type: "object",
      properties: {
        actionKind: {
          type: "string",
          enum: [
            "create_task",
            "set_reminder",
            "log_customer_note",
            "send_outreach",
            "move_deal_stage",
            "approve_content",
            "schedule_content",
            "create_calendar_event",
          ],
          description: "Kind of action to propose.",
        },
        title: { type: "string", description: "Short action card title (e.g. 'Create follow-up task for Luke')." },
        summary: { type: "string", description: "Concise 1-sentence summary explaining what approving will do." },
        payloadJson: {
          type: "string",
          description:
            "JSON object string matching the action kind: create_task{title,notes?,dueDate?,customerId?}, set_reminder{title,dueAt,notes?,href?}, log_customer_note{customerId,body,visibility}, send_outreach{customerId,channel,recipient,subject?,body}, move_deal_stage{opportunityId,stageName?,stageId?,status?}, approve_content{contentItemId,confirmPrivacy?}, schedule_content{contentItemId,scheduledFor,websiteConnectionId?}, create_calendar_event{title,day,startTime?,endTime?,notes?,place?,customerId?}.",
        },
      },
      required: ["actionKind", "title", "summary", "payloadJson"],
    },
    argsSchema: z.object({
      actionKind: AgentActionKindSchema,
      title: z.string().trim().min(1).max(160),
      summary: z.string().trim().min(1).max(400),
      payloadJson: z.string().trim().min(2).max(6000),
    }),
    execute: async (args, { db, ctx, sessionId, addUiAction }) => {
      let parsedPayload: unknown;
      try {
        parsedPayload = JSON.parse(String(args.payloadJson));
      } catch {
        return { error: "payloadJson must be a valid JSON object string." };
      }
      if (!parsedPayload || typeof parsedPayload !== "object" || Array.isArray(parsedPayload)) {
        return { error: "payloadJson must be a JSON object." };
      }

      const res = await createActionProposal(db, ctx, sessionId ?? null, {
        actionKind: args.actionKind as z.infer<typeof AgentActionKindSchema>,
        title: String(args.title),
        summary: String(args.summary),
        payload: parsedPayload as Record<string, unknown>,
      });
      if (!res.ok) return { error: res.error };

      addUiAction({ type: "action_proposal", proposal: res.proposal });
      return { ok: true, proposalId: res.proposal.id, requiresUserApproval: true };
    },
  },
];

export const toolArgsSchema = z.record(z.string(), z.unknown());
