import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import {
  staffNotificationPrefs,
  staffNotifications,
  type TavelleDb,
} from "@tavelle/db";
import type {
  StaffNotification,
  StaffNotificationKind,
  StaffNotificationPrefs,
  StaffNotificationPrefsUpdate,
} from "@tavelle/contracts";
import type { Env } from "../../env.js";
import { newId } from "../../lib/ids.js";
import type { PushUrgency } from "../../lib/webpush.js";
import { sendPush, vapidKeys } from "../portal/notify.js";

export const DEFAULT_PREFS: StaffNotificationPrefs = {
  proactiveEnabled: true,
  pushEnabled: true,
  remindUnansweredEnquiries: true,
  remindContentReview: true,
  remindOverdueItems: true,
  quietStartHour: 21,
  quietEndHour: 7,
  timezone: "Australia/Brisbane",
};

export function serializeNotification(
  row: typeof staffNotifications.$inferSelect,
): StaffNotification {
  return {
    id: row.id,
    businessId: row.businessId,
    kind: row.kind as StaffNotificationKind,
    title: row.title,
    body: row.body,
    href: row.href,
    agentPrompt: row.agentPrompt ?? null,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getOrDefaultPrefs(
  db: TavelleDb,
  userId: string,
): Promise<StaffNotificationPrefs> {
  const row = await db
    .select()
    .from(staffNotificationPrefs)
    .where(eq(staffNotificationPrefs.userId, userId))
    .get();
  if (!row) return { ...DEFAULT_PREFS };
  return {
    proactiveEnabled: Boolean(row.proactiveEnabled),
    pushEnabled: Boolean(row.pushEnabled),
    remindUnansweredEnquiries: Boolean(row.remindUnansweredEnquiries),
    remindContentReview: Boolean(row.remindContentReview),
    remindOverdueItems: Boolean(row.remindOverdueItems),
    quietStartHour: row.quietStartHour ?? null,
    quietEndHour: row.quietEndHour ?? null,
    timezone: row.timezone || DEFAULT_PREFS.timezone,
  };
}

export async function updatePrefs(
  db: TavelleDb,
  userId: string,
  patch: StaffNotificationPrefsUpdate,
): Promise<StaffNotificationPrefs> {
  const current = await getOrDefaultPrefs(db, userId);
  const next: StaffNotificationPrefs = {
    proactiveEnabled: patch.proactiveEnabled ?? current.proactiveEnabled,
    pushEnabled: patch.pushEnabled ?? current.pushEnabled,
    remindUnansweredEnquiries:
      patch.remindUnansweredEnquiries ?? current.remindUnansweredEnquiries,
    remindContentReview: patch.remindContentReview ?? current.remindContentReview,
    remindOverdueItems: patch.remindOverdueItems ?? current.remindOverdueItems,
    quietStartHour:
      patch.quietStartHour === undefined ? current.quietStartHour : patch.quietStartHour,
    quietEndHour:
      patch.quietEndHour === undefined ? current.quietEndHour : patch.quietEndHour,
    timezone: patch.timezone ?? current.timezone,
  };

  const now = new Date();
  await db
    .insert(staffNotificationPrefs)
    .values({
      userId,
      proactiveEnabled: next.proactiveEnabled,
      pushEnabled: next.pushEnabled,
      remindUnansweredEnquiries: next.remindUnansweredEnquiries,
      remindContentReview: next.remindContentReview,
      remindOverdueItems: next.remindOverdueItems,
      quietStartHour: next.quietStartHour,
      quietEndHour: next.quietEndHour,
      timezone: next.timezone,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: staffNotificationPrefs.userId,
      set: {
        proactiveEnabled: next.proactiveEnabled,
        pushEnabled: next.pushEnabled,
        remindUnansweredEnquiries: next.remindUnansweredEnquiries,
        remindContentReview: next.remindContentReview,
        remindOverdueItems: next.remindOverdueItems,
        quietStartHour: next.quietStartHour,
        quietEndHour: next.quietEndHour,
        timezone: next.timezone,
        updatedAt: now,
      },
    });

  return next;
}

/**
 * Create a staff notification idempotently using `dedupeKey`, optionally waking
 * the user's subscribed devices with zero-payload Web Push.
 */
export async function createStaffNotification(
  db: TavelleDb,
  env: Env,
  input: {
    orgId: string;
    businessId: string;
    userId: string;
    kind: StaffNotificationKind;
    dedupeKey?: string | null;
    title: string;
    body: string;
    href: string;
    agentPrompt?: string | null;
    allowPush?: boolean;
    urgency?: PushUrgency;
  },
): Promise<{ created: boolean; notificationId: string | null; pushed: boolean; pushedCount: number }> {
  const id = newId();
  const now = new Date();

  const inserted = await db
    .insert(staffNotifications)
    .values({
      id,
      orgId: input.orgId,
      businessId: input.businessId,
      userId: input.userId,
      kind: input.kind,
      dedupeKey: input.dedupeKey ?? null,
      title: input.title,
      body: input.body,
      href: input.href,
      agentPrompt: input.agentPrompt ?? null,
      readAt: null,
      pushedAt: null,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: staffNotifications.id })
    .get();

  if (!inserted) {
    return { created: false, notificationId: null, pushed: false, pushedCount: 0 };
  }

  let pushedCount = 0;
  if (input.allowPush !== false) {
    const prefs = await getOrDefaultPrefs(db, input.userId);
    const origin = env.BETTER_AUTH_URL || "https://tavelle.ukbu88.workers.dev";
    const keys = prefs.pushEnabled ? vapidKeys(env, origin) : null;
    if (keys) {
      pushedCount = await sendPush(db, keys, [input.userId], {
        urgency: input.urgency,
      }).catch(() => 0);
      if (pushedCount > 0) {
        await db
          .update(staffNotifications)
          .set({ pushedAt: new Date() })
          .where(eq(staffNotifications.id, id));
      }
    }
  }

  return { created: true, notificationId: id, pushed: pushedCount > 0, pushedCount };
}

export async function listStaffNotifications(
  db: TavelleDb,
  opts: { orgId: string; businessId: string; userId: string; limit?: number },
): Promise<{ notifications: StaffNotification[]; unreadCount: number }> {
  const [rows, unread] = await Promise.all([
    db
      .select()
      .from(staffNotifications)
      .where(
        and(
          eq(staffNotifications.orgId, opts.orgId),
          eq(staffNotifications.businessId, opts.businessId),
          eq(staffNotifications.userId, opts.userId),
        ),
      )
      .orderBy(desc(staffNotifications.createdAt))
      .limit(Math.min(50, Math.max(1, opts.limit ?? 25)))
      .all(),
    db
      .select({ count: sql<number>`count(*)` })
      .from(staffNotifications)
      .where(
        and(
          eq(staffNotifications.orgId, opts.orgId),
          eq(staffNotifications.businessId, opts.businessId),
          eq(staffNotifications.userId, opts.userId),
          isNull(staffNotifications.readAt),
        ),
      )
      .get(),
  ]);

  return {
    notifications: rows.map(serializeNotification),
    unreadCount: Number(unread?.count ?? 0),
  };
}

export async function markNotificationRead(
  db: TavelleDb,
  userId: string,
  id: string,
): Promise<boolean> {
  const updated = await db
    .update(staffNotifications)
    .set({ readAt: new Date() })
    .where(and(eq(staffNotifications.id, id), eq(staffNotifications.userId, userId)))
    .returning({ id: staffNotifications.id })
    .get();
  return Boolean(updated);
}

export async function markAllNotificationsRead(
  db: TavelleDb,
  opts: { orgId: string; businessId: string; userId: string },
): Promise<number> {
  const rows = await db
    .update(staffNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(staffNotifications.orgId, opts.orgId),
        eq(staffNotifications.businessId, opts.businessId),
        eq(staffNotifications.userId, opts.userId),
        isNull(staffNotifications.readAt),
      ),
    )
    .returning({ id: staffNotifications.id })
    .all();
  return rows.length;
}

/** Newest unread staff notification in the last 24h for Service Worker zero-payload fetch. */
export async function latestStaffNotificationForUser(
  db: TavelleDb,
  userId: string,
  now: Date = new Date(),
): Promise<{ id: string; title: string; body: string; url: string } | null> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const row = await db
    .select()
    .from(staffNotifications)
    .where(
      and(
        eq(staffNotifications.userId, userId),
        isNull(staffNotifications.readAt),
        gte(staffNotifications.createdAt, since),
      ),
    )
    .orderBy(desc(staffNotifications.createdAt))
    .get();
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    url: row.href || "/app",
  };
}
