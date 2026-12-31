import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import {
  businesses,
  clients,
  contacts,
  customerMessages,
  memberships,
  portalAccess,
  user,
  type TavelleDb,
} from "@tavelle/db";
import { messageTitle, type StaffNotificationKind } from "@tavelle/contracts";
import type { Env } from "../../env.js";
import type { PushUrgency } from "../../lib/webpush.js";
import { sendTransactionalEmail } from "../identity/email.js";
import { sendTransactionalSms } from "../identity/sms.js";
import { createStaffNotification } from "../intelligence/notifications.js";
import { portalPath } from "./notify.js";
import { getPortalSettings, type CustomerScope } from "./onboarding.js";

/** Messages unseen by the other party for this long trigger an SMS + Email nudge. */
export const UNSEEN_NUDGE_MS = 30 * 60 * 1000;

/**
 * Mark incoming messages in a thread as seen by `viewer`.
 * Calling this whenever staff or a customer opens/polls their Messages screen
 * prevents unnecessary 30-minute SMS/email nudges while actively chatting.
 */
export async function markMessagesSeen(
  db: TavelleDb,
  scope: CustomerScope,
  viewer: "staff" | "customer",
): Promise<void> {
  const fromKind = viewer === "staff" ? "customer" : "staff";
  await db
    .update(customerMessages)
    .set({ seenAt: new Date() })
    .where(
      and(
        eq(customerMessages.orgId, scope.orgId),
        eq(customerMessages.businessId, scope.businessId),
        eq(customerMessages.clientId, scope.clientId),
        eq(customerMessages.authorKind, fromKind),
        isNull(customerMessages.seenAt),
      ),
    );
}

/** Resolve who on the business side should receive staff alerts (email, mobile phone, user IDs). */
async function resolveStaffAlertTargets(
  db: TavelleDb,
  env: Env,
  scope: { orgId: string; businessId: string },
): Promise<{ emails: string[]; phones: string[]; userIds: string[] }> {
  const [settings, owners] = await Promise.all([
    getPortalSettings(db, scope.orgId, scope.businessId),
    db
      .select({ userId: memberships.userId, email: user.email, role: memberships.role })
      .from(memberships)
      .innerJoin(user, eq(user.id, memberships.userId))
      .where(
        and(
          eq(memberships.orgId, scope.orgId),
          eq(memberships.status, "active"),
          inArray(memberships.role, ["owner", "admin"]),
        ),
      )
      .all(),
  ]);

  const emailSet = new Set<string>();
  const phoneSet = new Set<string>();
  const userIdSet = new Set<string>();

  if (settings.issuer?.email?.trim()) emailSet.add(settings.issuer.email.trim().toLowerCase());
  if (settings.issuer?.phone?.trim()) phoneSet.add(settings.issuer.phone.trim());

  for (const m of owners) {
    if (m.email?.trim()) emailSet.add(m.email.trim().toLowerCase());
    if (m.userId?.trim()) userIdSet.add(m.userId.trim());
  }
  if (emailSet.size === 0 && env.PLATFORM_ADMIN_EMAILS) {
    const first = env.PLATFORM_ADMIN_EMAILS.split(",")[0]?.trim();
    if (first) emailSet.add(first.toLowerCase());
  }

  return { emails: [...emailSet], phones: [...phoneSet], userIds: [...userIdSet] };
}

/**
 * Instant alert to the business owner/admins when high-priority client actions
 * happen (new website leads, signing an agreement, accepting a quote, or marking an invoice paid).
 * Never throws so alerting never blocks the client action.
 */
export async function notifyStaffInstant(
  env: Env,
  db: TavelleDb,
  scope: CustomerScope,
  origin: string,
  event: {
    subject: string;
    summary: string;
    path: string;
    businessName?: string;
    kind?: StaffNotificationKind;
    dedupeKey?: string | null;
    agentPrompt?: string | null;
    includePush?: boolean;
    urgency?: PushUrgency;
  },
): Promise<{ emailed: number; texted: number; pushed: number }> {
  try {
    const [targets, bizRow] = await Promise.all([
      resolveStaffAlertTargets(db, env, scope),
      event.businessName?.trim()
        ? Promise.resolve(null)
        : db
            .select({ name: businesses.name })
            .from(businesses)
            .where(eq(businesses.id, scope.businessId))
            .get(),
    ]);
    const businessName = event.businessName?.trim() || bizRow?.name?.trim() || "Tavelle";
    const fromName = businessName === "Tavelle" ? "Tavelle" : `${businessName} via Tavelle`;
    const url = `${origin.replace(/\/$/, "")}${event.path}`;
    let emailed = 0;
    let texted = 0;
    let pushed = 0;

    for (const email of targets.emails) {
      const r = await sendTransactionalEmail(env, {
        to: email,
        fromName,
        subject: event.subject,
        text: `${event.summary}\n\nOpen in Tavelle: ${url}\n`,
      }).catch(() => "undelivered" as const);
      if (r === "sent") emailed += 1;
    }

    for (const phone of targets.phones) {
      const r = await sendTransactionalSms(env, {
        to: phone,
        body: `${event.subject} — ${event.summary}\n${url}`,
      }).catch(() => "undelivered" as const);
      if (r === "sent") texted += 1;
    }

    if (event.includePush !== false) {
      for (const userId of targets.userIds) {
        const res = await createStaffNotification(db, env, {
          orgId: scope.orgId,
          businessId: scope.businessId,
          userId,
          kind: event.kind ?? "proactive_nudge",
          dedupeKey: event.dedupeKey ?? null,
          title: event.subject,
          body: event.summary,
          href: event.path,
          agentPrompt: event.agentPrompt ?? null,
          allowPush: true,
          urgency: event.urgency ?? "high",
        }).catch(() => ({
          created: false,
          notificationId: null,
          pushed: false,
          pushedCount: 0,
        }));
        if (res.pushed) pushed += res.pushedCount || 1;
      }
    }

    console.info(
      JSON.stringify({
        type: "staff_notified",
        subject: event.subject,
        emailed,
        texted,
        pushed,
      }),
    );
    return { emailed, texted, pushed };
  } catch (err) {
    console.error(JSON.stringify({ type: "staff_notify_failed", message: String(err) }));
    return { emailed: 0, texted: 0, pushed: 0 };
  }
}

export type NudgeSweepResult = {
  checked: number;
  groupsNudged: number;
  emailed: number;
  texted: number;
};

/**
 * Sweeps all messages unseen for >= `minAgeMs` (default 30 minutes) that have
 * not yet been nudged, bundles consecutive messages per thread & direction into
 * one crisp SMS + Email alert, and stamps `nudged_at` so nothing fires twice.
 */
export async function processUnseenMessageNudges(
  env: Env,
  db: TavelleDb,
  opts: { minAgeMs?: number; now?: Date; origin?: string; orgId?: string } = {},
): Promise<NudgeSweepResult> {
  const now = opts.now ?? new Date();
  const minAgeMs = opts.minAgeMs ?? UNSEEN_NUDGE_MS;
  const cutoff = new Date(now.getTime() - minAgeMs);
  const origin = (opts.origin ?? env.BETTER_AUTH_URL ?? "http://127.0.0.1:5173").replace(/\/$/, "");

  const unseen = await db
    .select({
      id: customerMessages.id,
      orgId: customerMessages.orgId,
      businessId: customerMessages.businessId,
      clientId: customerMessages.clientId,
      authorKind: customerMessages.authorKind,
      authorName: customerMessages.authorName,
      body: customerMessages.body,
      fileId: customerMessages.fileId,
      createdAt: customerMessages.createdAt,
      businessName: businesses.name,
      customerName: clients.name,
    })
    .from(customerMessages)
    .innerJoin(businesses, eq(businesses.id, customerMessages.businessId))
    .innerJoin(clients, eq(clients.id, customerMessages.clientId))
    .where(
      and(
        opts.orgId ? eq(customerMessages.orgId, opts.orgId) : undefined,
        isNull(customerMessages.seenAt),
        isNull(customerMessages.nudgedAt),
        isNull(clients.deletedAt),
        lte(customerMessages.createdAt, cutoff),
      ),
    )
    .orderBy(asc(customerMessages.createdAt))
    .limit(250)
    .all();

  if (unseen.length === 0) {
    return { checked: 0, groupsNudged: 0, emailed: 0, texted: 0 };
  }

  // Group by (businessId, clientId, authorKind) so rapid back-to-back texts become 1 alert.
  const groups = new Map<string, typeof unseen>();
  for (const row of unseen) {
    const key = `${row.businessId}:${row.clientId}:${row.authorKind}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  let groupsNudged = 0;
  let emailed = 0;
  let texted = 0;

  for (const rows of groups.values()) {
    const first = rows[0]!;
    const latest = rows[rows.length - 1]!;
    const count = rows.length;
    const preview =
      messageTitle(latest.body, 110) || (latest.fileId ? "Sent a file" : "New message");

    if (first.authorKind === "staff") {
      // Staff sent message(s) that the client hasn't seen for 30+ min -> notify client.
      const [people, clientContacts] = await Promise.all([
        db
          .select({
            accessId: portalAccess.id,
            contactId: portalAccess.contactId,
            name: portalAccess.name,
            email: portalAccess.email,
          })
          .from(portalAccess)
          .where(
            and(
              eq(portalAccess.orgId, first.orgId),
              eq(portalAccess.businessId, first.businessId),
              eq(portalAccess.clientId, first.clientId),
              eq(portalAccess.status, "active"),
            ),
          )
          .all(),
        db
          .select({ id: contacts.id, email: contacts.email, phone: contacts.phone })
          .from(contacts)
          .where(
            and(
              eq(contacts.orgId, first.orgId),
              eq(contacts.businessId, first.businessId),
              eq(contacts.clientId, first.clientId),
            ),
          )
          .all(),
      ]);

      const phoneByContact = new Map(clientContacts.map((c) => [c.id, c.phone]));
      const phoneByEmail = new Map(
        clientContacts
          .filter((c): c is typeof c & { email: string } => Boolean(c.email))
          .map((c) => [c.email.toLowerCase(), c.phone]),
      );

      const subject =
        count === 1
          ? `New message from ${first.businessName}`
          : `${count} new messages from ${first.businessName}`;

      for (const person of people) {
        const portalUrl = `${origin}${portalPath(person.accessId, "messages")}`;
        if (person.email) {
          const r = await sendTransactionalEmail(env, {
            to: person.email,
            fromName: first.businessName || "Tavelle",
            subject,
            text: `${person.name ? `Hi ${person.name},` : "Hi,"}\n\n${subject}:\n“${preview}”\n\nReply in your portal: ${portalUrl}\n`,
          }).catch(() => "undelivered" as const);
          if (r === "sent") emailed += 1;
        }
        const phone =
          (person.contactId ? phoneByContact.get(person.contactId) : null) ??
          phoneByEmail.get(person.email.toLowerCase()) ??
          null;
        if (phone) {
          const r = await sendTransactionalSms(env, {
            to: phone,
            body: `${subject}: “${preview}”\n${portalUrl}`,
          }).catch(() => "undelivered" as const);
          if (r === "sent") texted += 1;
        }
      }
    } else {
      // Client sent message(s) that staff haven't seen for 30+ min -> notify business owner/admins.
      const targets = await resolveStaffAlertTargets(db, env, {
        orgId: first.orgId,
        businessId: first.businessId,
      });
      const staffUrl = `${origin}/app/customers/${first.clientId}?tab=portal`;
      const subject =
        count === 1
          ? `Unseen message from ${first.customerName}`
          : `${count} unseen messages from ${first.customerName}`;

      for (const email of targets.emails) {
        const r = await sendTransactionalEmail(env, {
          to: email,
          fromName: first.businessName ? `${first.businessName} via Tavelle` : "Tavelle",
          subject,
          text: `${subject} (${first.businessName}):\n“${preview}”\n\nReply in Tavelle: ${staffUrl}\n`,
        }).catch(() => "undelivered" as const);
        if (r === "sent") emailed += 1;
      }
      for (const phone of targets.phones) {
        const r = await sendTransactionalSms(env, {
          to: phone,
          body: `${subject}: “${preview}”\n${staffUrl}`,
        }).catch(() => "undelivered" as const);
        if (r === "sent") texted += 1;
      }
    }

    // Stamp nudged_at so this batch never fires a duplicate alert.
    await db
      .update(customerMessages)
      .set({ nudgedAt: now })
      .where(inArray(customerMessages.id, rows.map((r) => r.id)));
    groupsNudged += 1;
  }

  console.info(
    JSON.stringify({
      type: "unseen_message_nudges_swept",
      checked: unseen.length,
      groupsNudged,
      emailed,
      texted,
    }),
  );

  return { checked: unseen.length, groupsNudged, emailed, texted };
}
