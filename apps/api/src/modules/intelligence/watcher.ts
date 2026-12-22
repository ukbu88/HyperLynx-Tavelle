import { and, asc, eq, gte, isNull, lt, lte } from "drizzle-orm";
import {
  agentReminders,
  businesses,
  clientNotes,
  clients,
  contentItems,
  customerInvoices,
  memberships,
  opportunities,
  outreachMessages,
  tasks,
  type TavelleDb,
} from "@tavelle/db";
import { can, type StaffNotificationPrefs, type StaffRole } from "@tavelle/contracts";
import type { Env } from "../../env.js";
import {
  enabledModulesByBusiness,
  isBusinessAllowedForUser,
} from "../businesses/service.js";
import { createStaffNotification, getOrDefaultPrefs } from "./notifications.js";

function localHourInTimezone(now: Date, timeZone: string): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hour12: false,
      timeZone,
    }).format(now);
    const parsed = Number.parseInt(formatted, 10);
    return Number.isNaN(parsed) ? now.getUTCHours() : parsed % 24;
  } catch {
    return now.getUTCHours();
  }
}

export function isInQuietHours(now: Date, prefs: StaffNotificationPrefs): boolean {
  const start = prefs.quietStartHour;
  const end = prefs.quietEndHour;
  if (start === null || end === null || start === end) return false;
  const hour = localHourInTimezone(now, prefs.timezone);
  if (start < end) {
    return hour >= start && hour < end;
  }
  // Wraparound window (e.g. 21:00 -> 07:00)
  return hour >= start || hour < end;
}

function todayIsoInTimezone(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone,
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export type WatcherSummary = {
  remindersDelivered: number;
  proactiveCreated: number;
  pushed: number;
};

/**
 * Proactive background watcher executed on Cloudflare Cron (every 5 min) or
 * on-demand via POST /api/notifications/check-now.
 *
 * Strictly filters every alert by each user's live role, permissions, and
 * business access allowlist so no user is ever notified about data they cannot view.
 */
export async function processAgentWatcher(
  env: Env,
  db: TavelleDb,
  opts: { now?: Date; onlyUserId?: string; onlyBusinessId?: string } = {},
): Promise<WatcherSummary> {
  const now = opts.now ?? new Date();
  let remindersDelivered = 0;
  let proactiveCreated = 0;
  let pushed = 0;

  // 1. Explicit personal reminders due now (always delivered even in quiet hours).
  const dueReminders = await db
    .select()
    .from(agentReminders)
    .where(
      and(
        eq(agentReminders.status, "pending"),
        lte(agentReminders.dueAt, now),
        opts.onlyUserId ? eq(agentReminders.userId, opts.onlyUserId) : undefined,
        opts.onlyBusinessId ? eq(agentReminders.businessId, opts.onlyBusinessId) : undefined,
      ),
    )
    .orderBy(asc(agentReminders.dueAt))
    .limit(50)
    .all();

  for (const r of dueReminders) {
    const res = await createStaffNotification(db, env, {
      orgId: r.orgId,
      businessId: r.businessId,
      userId: r.userId,
      kind: "reminder",
      dedupeKey: `reminder:${r.id}`,
      title: `Reminder: ${r.title}`,
      body: r.notes || "Set in Tavelle Intelligence.",
      href: r.href || "/app",
      agentPrompt: `Remind me about "${r.title}" and help me handle it.`,
    });
    if (res.created) {
      remindersDelivered += 1;
      if (res.pushed) pushed += 1;
    }
    await db
      .update(agentReminders)
      .set({ status: "notified", notifiedAt: now, updatedAt: now })
      .where(eq(agentReminders.id, r.id));
  }

  // 2. Permission-aware proactive checks per active business.
  const activeBusinesses = await db
    .select({ id: businesses.id, orgId: businesses.orgId, name: businesses.name })
    .from(businesses)
    .where(
      and(
        eq(businesses.status, "active"),
        opts.onlyBusinessId ? eq(businesses.id, opts.onlyBusinessId) : undefined,
      ),
    )
    .all();

  if (activeBusinesses.length === 0) {
    return { remindersDelivered, proactiveCreated, pushed };
  }

  const orgIds = [...new Set(activeBusinesses.map((b) => b.orgId))];
  const modulesByOrg = new Map<string, Map<string, string[]>>();
  for (const orgId of orgIds) {
    modulesByOrg.set(orgId, await enabledModulesByBusiness(db, orgId));
  }

  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const seventyTwoHoursAgo = new Date(now.getTime() - 72 * 60 * 60 * 1000);
  const thirtyMinutesAgo = new Date(now.getTime() - 30 * 60 * 1000);
  const isManualCheck = Boolean(opts.onlyUserId);

  for (const biz of activeBusinesses) {
    const modules = modulesByOrg.get(biz.orgId)?.get(biz.id) ?? [];
    const orgMembers = await db
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.orgId, biz.orgId),
          eq(memberships.status, "active"),
          opts.onlyUserId ? eq(memberships.userId, opts.onlyUserId) : undefined,
        ),
      )
      .all();

    if (orgMembers.length === 0) continue;

    // Fetch candidate signals once per business to keep D1 queries minimal.
    const hasCrm = modules.includes("crm");
    const hasSales = hasCrm && modules.includes("sales");
    const hasTasks = modules.includes("tasks");
    const hasFinance = hasCrm && modules.includes("financials");
    const hasPublishing = modules.includes("publishing");

    const [recentLeads, draftItems, openTasks, openOpps, dueInvoices] = await Promise.all([
      hasCrm
        ? db
            .select({ id: clients.id, name: clients.name, createdAt: clients.createdAt })
            .from(clients)
            .where(
              and(
                eq(clients.orgId, biz.orgId),
                eq(clients.businessId, biz.id),
                eq(clients.status, "lead"),
                isNull(clients.deletedAt),
                gte(clients.createdAt, seventyTwoHoursAgo),
                lte(clients.createdAt, twoHoursAgo),
              ),
            )
            .limit(20)
            .all()
        : Promise.resolve([]),
      hasPublishing
        ? db
            .select({ id: contentItems.id, title: contentItems.title })
            .from(contentItems)
            .where(
              and(
                eq(contentItems.orgId, biz.orgId),
                eq(contentItems.businessId, biz.id),
                eq(contentItems.status, "draft"),
                lte(contentItems.createdAt, thirtyMinutesAgo),
              ),
            )
            .limit(20)
            .all()
        : Promise.resolve([]),
      hasTasks
        ? db
            .select({ id: tasks.id, dueDate: tasks.dueDate })
            .from(tasks)
            .where(
              and(
                eq(tasks.orgId, biz.orgId),
                eq(tasks.businessId, biz.id),
                isNull(tasks.doneAt),
              ),
            )
            .limit(100)
            .all()
        : Promise.resolve([]),
      hasSales
        ? db
            .select({ id: opportunities.id, nextFollowUp: opportunities.nextFollowUp })
            .from(opportunities)
            .where(
              and(
                eq(opportunities.orgId, biz.orgId),
                eq(opportunities.businessId, biz.id),
                eq(opportunities.status, "open"),
              ),
            )
            .limit(100)
            .all()
        : Promise.resolve([]),
      hasFinance
        ? db
            .select({
              id: customerInvoices.id,
              dueOn: customerInvoices.dueOn,
              amountCents: customerInvoices.amountCents,
            })
            .from(customerInvoices)
            .where(
              and(
                eq(customerInvoices.orgId, biz.orgId),
                eq(customerInvoices.businessId, biz.id),
                eq(customerInvoices.status, "due"),
              ),
            )
            .limit(100)
            .all()
        : Promise.resolve([]),
    ]);

    // Filter leads down to those with zero outreach and zero notes.
    const unansweredLeads: Array<{ id: string; name: string }> = [];
    for (const lead of recentLeads) {
      const [anyOutreach, anyNote] = await Promise.all([
        db
          .select({ id: outreachMessages.id })
          .from(outreachMessages)
          .where(eq(outreachMessages.clientId, lead.id))
          .get(),
        db
          .select({ id: clientNotes.id })
          .from(clientNotes)
          .where(eq(clientNotes.clientId, lead.id))
          .get(),
      ]);
      if (!anyOutreach && !anyNote) {
        unansweredLeads.push({ id: lead.id, name: lead.name });
      }
    }

    for (const member of orgMembers) {
      const allowed = await isBusinessAllowedForUser(
        db,
        biz.orgId,
        member.id,
        member.role,
        biz.id,
      );
      if (!allowed) continue;

      const prefs = await getOrDefaultPrefs(db, member.userId);
      if (!prefs.proactiveEnabled) continue;
      if (!isManualCheck && isInQuietHours(now, prefs)) continue;

      const role = member.role as StaffRole;
      const dayKey = todayIsoInTimezone(now, prefs.timezone);

      // 2a. Unanswered leads (requires client:read)
      if (prefs.remindUnansweredEnquiries && can(role, "client:read") && unansweredLeads.length > 0) {
        for (const lead of unansweredLeads.slice(0, 3)) {
          const res = await createStaffNotification(db, env, {
            orgId: biz.orgId,
            businessId: biz.id,
            userId: member.userId,
            kind: "enquiry_unanswered",
            dedupeKey: `enquiry_unanswered:${lead.id}:${dayKey}`,
            title: `Unanswered enquiry: ${lead.name}`,
            body: `No reply or note logged yet in ${biz.name}.`,
            href: `/app/customers/${lead.id}`,
            agentPrompt: `Brief me on ${lead.name} and propose a quick follow-up message or call task.`,
            allowPush: !isManualCheck,
          });
          if (res.created) {
            proactiveCreated += 1;
            if (res.pushed) pushed += 1;
          }
        }
      }

      // 2b. Repair content drafts ready for approval (ONLY users with content:approve!)
      if (prefs.remindContentReview && can(role, "content:approve") && draftItems.length > 0) {
        const count = draftItems.length;
        const first = draftItems[0]!;
        const res = await createStaffNotification(db, env, {
          orgId: biz.orgId,
          businessId: biz.id,
          userId: member.userId,
          kind: "content_review",
          dedupeKey: `content_review:${biz.id}:${dayKey}`,
          title: `${count} repair ${count === 1 ? "draft" : "drafts"} waiting for review`,
          body: count === 1 ? first.title : `Including “${first.title}”.`,
          href: "/app/publishing",
          agentPrompt: "List the repair content drafts waiting for review and help me approve or schedule them.",
          allowPush: !isManualCheck,
        });
        if (res.created) {
          proactiveCreated += 1;
          if (res.pushed) pushed += 1;
        }
      }

      // 2c. Overdue tasks & follow-ups
      if (prefs.remindOverdueItems) {
        const overdueTasksCount = can(role, "client:read")
          ? openTasks.filter((t) => t.dueDate && t.dueDate < dayKey).length
          : 0;
        const overdueOppsCount = can(role, "client:read")
          ? openOpps.filter((o) => o.nextFollowUp && o.nextFollowUp < dayKey).length
          : 0;
        if (overdueTasksCount + overdueOppsCount > 0) {
          const parts: string[] = [];
          if (overdueTasksCount > 0) {
            parts.push(`${overdueTasksCount} overdue ${overdueTasksCount === 1 ? "task" : "tasks"}`);
          }
          if (overdueOppsCount > 0) {
            parts.push(`${overdueOppsCount} overdue ${overdueOppsCount === 1 ? "follow-up" : "follow-ups"}`);
          }
          const res = await createStaffNotification(db, env, {
            orgId: biz.orgId,
            businessId: biz.id,
            userId: member.userId,
            kind: overdueTasksCount > 0 ? "task_overdue" : "followup_overdue",
            dedupeKey: `overdue_work:${biz.id}:${dayKey}`,
            title: `${parts.join(" & ")}`,
            body: `Needs attention in ${biz.name}.`,
            href: overdueTasksCount > 0 ? "/app/tasks" : "/app/pipeline",
            agentPrompt: "Show me my overdue tasks and follow-ups and propose what to handle first.",
            allowPush: !isManualCheck,
          });
          if (res.created) {
            proactiveCreated += 1;
            if (res.pushed) pushed += 1;
          }
        }

        // 2d. Overdue invoices (ONLY users with finance:manage!)
        if (can(role, "finance:manage")) {
          const overdueInvoices = dueInvoices.filter((i) => i.dueOn < dayKey);
          if (overdueInvoices.length > 0) {
            const totalCents = overdueInvoices.reduce((s, i) => s + i.amountCents, 0);
            const totalAud = `$${(totalCents / 100).toLocaleString("en-AU", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
            const res = await createStaffNotification(db, env, {
              orgId: biz.orgId,
              businessId: biz.id,
              userId: member.userId,
              kind: "invoice_overdue",
              dedupeKey: `overdue_invoices:${biz.id}:${dayKey}`,
              title: `${overdueInvoices.length} overdue ${overdueInvoices.length === 1 ? "invoice" : "invoices"} (${totalAud})`,
              body: `Due invoices past date in ${biz.name}.`,
              href: "/app/finance",
              agentPrompt: "Summarize our overdue invoices and suggest who to follow up first.",
              allowPush: !isManualCheck,
            });
            if (res.created) {
              proactiveCreated += 1;
              if (res.pushed) pushed += 1;
            }
          }
        }
      }
    }
  }

  return { remindersDelivered, proactiveCreated, pushed };
}
