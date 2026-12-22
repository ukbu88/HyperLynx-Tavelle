import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { agentReminders, type TavelleDb } from "@tavelle/db";
import type {
  AgentReminder,
  AgentReminderCreateInput,
  AgentReminderStatus,
  AgentReminderUpdateInput,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";

const ALLOWED_REMINDER_PREFIXES = [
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
  "/capture",
  "/app/settings",
  "/app/org",
  "/portal",
] as const;

function sanitizeHref(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  const clean = trimmed.split("?")[0] ?? trimmed;
  return ALLOWED_REMINDER_PREFIXES.some((p) => clean === p || clean.startsWith(`${p}/`))
    ? trimmed
    : null;
}

export function serializeReminder(row: typeof agentReminders.$inferSelect): AgentReminder {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes ?? null,
    dueAt: row.dueAt.toISOString(),
    status: row.status as AgentReminderStatus,
    entityKind: row.entityKind ?? null,
    entityId: row.entityId ?? null,
    href: row.href ?? null,
    notifiedAt: row.notifiedAt ? row.notifiedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createReminder(
  db: TavelleDb,
  opts: {
    orgId: string;
    businessId: string;
    userId: string;
    input: AgentReminderCreateInput;
  },
): Promise<{ ok: true; reminder: AgentReminder } | { ok: false; error: string }> {
  const parsedMs = Date.parse(opts.input.dueAt);
  if (Number.isNaN(parsedMs)) {
    return { ok: false, error: "Invalid reminder date/time. Use an ISO timestamp like 2026-12-23T09:00:00+10:00." };
  }

  const now = new Date();
  const id = newId();
  await db.insert(agentReminders).values({
    id,
    orgId: opts.orgId,
    businessId: opts.businessId,
    userId: opts.userId,
    title: opts.input.title.trim(),
    notes: opts.input.notes?.trim() || null,
    dueAt: new Date(parsedMs),
    status: "pending",
    entityKind: opts.input.entityKind ?? null,
    entityId: opts.input.entityId ?? null,
    href: sanitizeHref(opts.input.href),
    notifiedAt: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
  });

  const saved = await db
    .select()
    .from(agentReminders)
    .where(eq(agentReminders.id, id))
    .get();
  return { ok: true, reminder: serializeReminder(saved!) };
}

export async function listReminders(
  db: TavelleDb,
  opts: {
    orgId: string;
    businessId: string;
    userId: string;
    status?: "open" | "pending" | "notified" | "done" | "dismissed" | "all";
    dueBefore?: Date;
    limit?: number;
  },
): Promise<AgentReminder[]> {
  const status = opts.status ?? "open";
  const statusCond =
    status === "all"
      ? undefined
      : status === "open"
        ? inArray(agentReminders.status, ["pending", "notified"])
        : eq(agentReminders.status, status);

  const rows = await db
    .select()
    .from(agentReminders)
    .where(
      and(
        eq(agentReminders.orgId, opts.orgId),
        eq(agentReminders.businessId, opts.businessId),
        eq(agentReminders.userId, opts.userId),
        statusCond,
        opts.dueBefore ? lte(agentReminders.dueAt, opts.dueBefore) : undefined,
      ),
    )
    .orderBy(asc(agentReminders.dueAt))
    .limit(Math.min(100, Math.max(1, opts.limit ?? 50)))
    .all();

  return rows.map(serializeReminder);
}

export async function updateReminder(
  db: TavelleDb,
  opts: {
    orgId: string;
    businessId: string;
    userId: string;
    id: string;
    input: AgentReminderUpdateInput;
  },
): Promise<{ ok: true; reminder: AgentReminder } | { ok: false; error: string; status: 400 | 404 }> {
  const existing = await db
    .select()
    .from(agentReminders)
    .where(
      and(
        eq(agentReminders.id, opts.id),
        eq(agentReminders.orgId, opts.orgId),
        eq(agentReminders.businessId, opts.businessId),
        eq(agentReminders.userId, opts.userId),
      ),
    )
    .get();
  if (!existing) return { ok: false, error: "Reminder not found.", status: 404 };

  const now = new Date();
  let nextDueAt = existing.dueAt;
  let nextStatus = existing.status;
  let nextNotifiedAt = existing.notifiedAt;
  let nextCompletedAt = existing.completedAt;

  if (typeof opts.input.snoozeMinutes === "number") {
    const baseMs = Math.max(Date.now(), existing.dueAt.getTime());
    nextDueAt = new Date(baseMs + opts.input.snoozeMinutes * 60_000);
    nextStatus = "pending";
    nextNotifiedAt = null;
    nextCompletedAt = null;
  } else if (opts.input.dueAt) {
    const ms = Date.parse(opts.input.dueAt);
    if (Number.isNaN(ms)) {
      return { ok: false, error: "Invalid reminder date/time.", status: 400 };
    }
    nextDueAt = new Date(ms);
    nextStatus = "pending";
    nextNotifiedAt = null;
    nextCompletedAt = null;
  }

  if (opts.input.status) {
    nextStatus = opts.input.status;
    if (opts.input.status === "done") {
      nextCompletedAt = now;
    } else if (opts.input.status === "pending") {
      nextCompletedAt = null;
      nextNotifiedAt = null;
    } else if (opts.input.status === "dismissed") {
      nextCompletedAt = now;
    }
  }

  await db
    .update(agentReminders)
    .set({
      dueAt: nextDueAt,
      status: nextStatus,
      notifiedAt: nextNotifiedAt,
      completedAt: nextCompletedAt,
      updatedAt: now,
    })
    .where(eq(agentReminders.id, existing.id));

  const updated = await db
    .select()
    .from(agentReminders)
    .where(eq(agentReminders.id, existing.id))
    .get();
  return { ok: true, reminder: serializeReminder(updated!) };
}

export async function deleteReminder(
  db: TavelleDb,
  opts: { orgId: string; businessId: string; userId: string; id: string },
): Promise<boolean> {
  const deleted = await db
    .delete(agentReminders)
    .where(
      and(
        eq(agentReminders.id, opts.id),
        eq(agentReminders.orgId, opts.orgId),
        eq(agentReminders.businessId, opts.businessId),
        eq(agentReminders.userId, opts.userId),
      ),
    )
    .returning({ id: agentReminders.id })
    .get();
  return Boolean(deleted);
}
