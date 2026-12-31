import { and, desc, eq, gte, inArray } from "drizzle-orm";
import {
  businesses,
  contacts,
  customerNotifications,
  portalAccess,
  pushSubscriptions,
  type TavelleDb,
} from "@tavelle/db";
import {
  clockLabel,
  formatAud,
  messageTitle,
  type NotificationKind,
  type NotificationView,
  type PushSubscribeInput,
} from "@tavelle/contracts";
import type { Env } from "../../env.js";
import { newId } from "../../lib/ids.js";
import { sendEmptyPush, type PushUrgency, type VapidKeys } from "../../lib/webpush.js";
import { sendTransactionalEmail } from "../identity/email.js";
import { sendTransactionalSms } from "../identity/sms.js";
import type { CustomerScope } from "./onboarding.js";

/**
 * The one place that tells a customer something is waiting for them.
 *
 * Everything that should reach a customer goes through tellCustomer(): it
 * records what happened, then hands it to each channel. Phone notifications
 * work today. Email and WhatsApp are the two functions marked below: fill
 * them in and every kind of notice starts going out that way too.
 */

/** Something that has just happened that a customer should hear about. */
export type CustomerEvent =
  | { kind: "approval" | "signature"; title: string }
  | { kind: "quote"; title: string; totalCents: number }
  | { kind: "message"; body: string; hasFile: boolean }
  | { kind: "invoice"; number: string; amountCents: number; dueOn: string }
  | { kind: "revision"; title: string; version: number }
  | { kind: "project_stage"; project: string; stage: string; position: number; total: number }
  | { kind: "project_hold"; project: string }
  | { kind: "project_done"; project: string }
  | { kind: "project_ended"; project: string; ending: "handover" | "managed" }
  | { kind: "meeting"; title: string; day: string; startTime: string | null };

/** What a notice says, whichever channel carries it. */
export type Notice = {
  kind: NotificationKind;
  title: string;
  body: string;
  view: NotificationView;
};

const DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });
const DAY_LONG = new Intl.DateTimeFormat("en-AU", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** The words for an event. Plain, and it says who it is from. */
export function describeEvent(business: string, event: CustomerEvent): Notice {
  switch (event.kind) {
    case "approval":
      return {
        kind: event.kind,
        title: `${business} needs your approval`,
        body: event.title,
        view: "home",
      };
    case "signature":
      return {
        kind: event.kind,
        title: `${business} sent you something to sign`,
        body: event.title,
        view: "home",
      };
    case "quote":
      return {
        kind: event.kind,
        title: `${business} sent you a quote`,
        body: `${event.title} · ${formatAud(event.totalCents)}`,
        view: "home",
      };
    case "message":
      return {
        kind: event.kind,
        title: `New message from ${business}`,
        body: messageTitle(event.body, 120) || (event.hasFile ? "Sent you a file" : ""),
        view: "messages",
      };
    case "revision":
      return {
        kind: "revision",
        title: `${business} sent a new version`,
        body: `${event.title} · version ${event.version}`,
        view: "home",
      };
    case "project_stage":
      return {
        kind: "project",
        title: `${event.project} is now at ${event.stage}`,
        body: `Stage ${event.position} of ${event.total} with ${business}.`,
        view: "home",
      };
    case "project_hold":
      return {
        kind: "project",
        title: `${event.project} is on hold`,
        body: `${business} has paused it for now.`,
        view: "home",
      };
    case "project_done":
      return {
        kind: "project",
        title: `${event.project} is finished`,
        body: `${business} has marked it complete.`,
        view: "home",
      };
    case "meeting":
      return {
        kind: "meeting",
        title: `${business} booked a meeting with you`,
        body: `${event.title} · ${DAY_LONG.format(new Date(`${event.day}T00:00:00Z`)).replace(",", "")}${
          event.startTime ? `, ${clockLabel(event.startTime)}` : ""
        }`,
        view: "home",
      };
    case "project_ended":
      return event.ending === "handover"
        ? {
            kind: "project",
            title: `${event.project} is finished and handed over`,
            body: `${business} has shared what you need to run it.`,
            view: "home",
          }
        : {
            kind: "project",
            title: `${event.project} is finished`,
            body: `${business} will keep looking after it for you.`,
            view: "home",
          };
    case "invoice":
      return {
        kind: event.kind,
        title: `New invoice from ${business}`,
        body: `Invoice ${event.number} · ${formatAud(event.amountCents)} · due ${DAY.format(
          new Date(`${event.dueOn}T00:00:00Z`),
        )}`,
        view: "billing",
      };
  }
}

/** A person on the customer's account who can be told. */
type Recipient = { userId: string | null; name: string; email: string; phone?: string | null };

/* ——— Channels ——— */

/**
 * EMAIL: sends `notice` via transactional email when EMAIL_API_KEY + EMAIL_FROM
 * are configured. Returns true once accepted by the provider.
 */
async function sendEmail(
  env: Env,
  person: Recipient,
  notice: Notice,
  portalUrl: string,
  businessName: string,
): Promise<boolean> {
  if (!env.EMAIL_API_KEY || !env.EMAIL_FROM || !person.email) return false;
  const lines = [
    person.name ? `Hi ${person.name},` : "Hi,",
    "",
    notice.title,
    notice.body ? notice.body : null,
    "",
    `Open your portal: ${portalUrl}`,
  ].filter((line): line is string => line !== null);
  const res = await sendTransactionalEmail(env, {
    to: person.email,
    fromName: businessName,
    subject: notice.title,
    text: `${lines.join("\n")}\n`,
  });
  return res === "sent";
}

/**
 * SMS: sends a short text via Twilio when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN,
 * and TWILIO_FROM are configured and the contact has a valid mobile number.
 */
async function sendSms(
  env: Env,
  person: Recipient,
  notice: Notice,
  portalUrl: string,
): Promise<boolean> {
  if (!person.phone) return false;
  const body = `${notice.title}${notice.body ? ` — ${notice.body}` : ""}\n${portalUrl}`;
  const res = await sendTransactionalSms(env, { to: person.phone, body });
  return res === "sent";
}

export function vapidKeys(env: Env, fallbackSubject: string): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? "";
  if (!publicKey || !privateKey) return null;
  const subject = env.VAPID_SUBJECT?.trim() || fallbackSubject;
  return { publicKey, privateKey, subject };
}

/** Wakes every phone and browser these people have allowed. Returns how many it reached. */
export async function sendPush(
  db: TavelleDb,
  keys: VapidKeys,
  userIds: string[],
  opts?: { urgency?: PushUrgency },
): Promise<number> {
  if (userIds.length === 0) return 0;
  const subs = await db
    .select()
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, userIds))
    .all();
  let sent = 0;
  const gone: string[] = [];
  await Promise.all(
    subs.map(async (sub) => {
      const result = await sendEmptyPush(sub.endpoint, keys, fetch, opts?.urgency ?? "normal");
      if (result === "sent") sent += 1;
      if (result === "gone") gone.push(sub.id);
    }),
  );
  if (gone.length > 0) {
    await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
  }
  return sent;
}

/**
 * Tells everyone on a customer's account that something is waiting. It never
 * throws: failing to notify must not undo the thing that was just sent.
 */
export async function tellCustomer(
  env: Env,
  db: TavelleDb,
  scope: CustomerScope,
  event: CustomerEvent,
  origin: string,
) {
  try {
    const business = await db
      .select({ name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, scope.businessId))
      .get();
    const notice = describeEvent(business?.name ?? "Tavelle", event);
    await db.insert(customerNotifications).values({
      id: newId(),
      ...scope,
      kind: notice.kind,
      title: notice.title,
      body: notice.body,
      view: notice.view,
      createdAt: new Date(),
    });

    const [people, clientContacts] = await Promise.all([
      db
        .select({
          accessId: portalAccess.id,
          contactId: portalAccess.contactId,
          userId: portalAccess.userId,
          name: portalAccess.name,
          email: portalAccess.email,
        })
        .from(portalAccess)
        .where(
          and(
            eq(portalAccess.orgId, scope.orgId),
            eq(portalAccess.businessId, scope.businessId),
            eq(portalAccess.clientId, scope.clientId),
            eq(portalAccess.status, "active"),
          ),
        )
        .all(),
      db
        .select({
          id: contacts.id,
          email: contacts.email,
          phone: contacts.phone,
        })
        .from(contacts)
        .where(
          and(
            eq(contacts.orgId, scope.orgId),
            eq(contacts.businessId, scope.businessId),
            eq(contacts.clientId, scope.clientId),
          ),
        )
        .all(),
    ]);

    const phoneByContactId = new Map(clientContacts.map((c) => [c.id, c.phone]));
    const phoneByEmail = new Map(
      clientContacts
        .filter((c): c is typeof c & { email: string } => Boolean(c.email))
        .map((c) => [c.email.toLowerCase(), c.phone]),
    );

    const keys = vapidKeys(env, origin);
    const userIds = people.map((p) => p.userId).filter((id): id is string => Boolean(id));
    const pushed = keys ? await sendPush(db, keys, userIds) : 0;

    let emailed = 0;
    let messaged = 0;
    // Chat messages defer Email + SMS to the 30-minute unseen nudge sweep so active
    // back-and-forth chats don't spam; push + in-app notices still fire immediately.
    if (event.kind !== "message") {
      for (const person of people) {
        const phone =
          (person.contactId ? phoneByContactId.get(person.contactId) : null) ??
          phoneByEmail.get(person.email.toLowerCase()) ??
          null;
        const recipient: Recipient = { ...person, phone };
        const portalUrl = `${origin}${portalPath(person.accessId, notice.view)}`;
        if (
          await sendEmail(env, recipient, notice, portalUrl, business?.name ?? "Tavelle").catch(
            () => false,
          )
        ) {
          emailed += 1;
        }
        if (await sendSms(env, recipient, notice, portalUrl).catch(() => false)) messaged += 1;
      }
    }
    // Counts only: who was told, and what they were told, stay out of the logs.
    console.info(
      JSON.stringify({ type: "customer_told", kind: notice.kind, people: people.length, pushed, emailed, messaged }),
    );
  } catch (error) {
    console.error(JSON.stringify({ type: "customer_tell_failed", message: String(error) }));
  }
}

/** The address inside the portal that a notice leads to, for one account. */
export function portalPath(accessId: string, view: NotificationView): string {
  const params = new URLSearchParams({ account: accessId });
  if (view !== "home") params.set("view", view);
  return `/portal?${params}`;
}

/* ——— A person's phones and browsers ——— */

export async function savePushSubscription(db: TavelleDb, userId: string, input: PushSubscribeInput) {
  // A phone belongs to whoever is signed in on it now.
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, input.endpoint));
  await db.insert(pushSubscriptions).values({
    id: newId(),
    userId,
    endpoint: input.endpoint,
    p256dh: input.keys.p256dh,
    auth: input.keys.auth,
    createdAt: new Date(),
  });
}

export async function removePushSubscription(db: TavelleDb, userId: string, endpoint: string) {
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)));
}

/**
 * The newest thing this person has been told about, across the accounts they
 * can open, if it is recent enough to be what a push was for.
 */
export async function latestNotificationFor(
  db: TavelleDb,
  accounts: Array<{ accessId: string; businessId: string; clientId: string }>,
  now: Date = new Date(),
) {
  if (accounts.length === 0) return null;
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const rows = await db
    .select()
    .from(customerNotifications)
    .where(
      and(
        inArray(
          customerNotifications.clientId,
          accounts.map((a) => a.clientId),
        ),
        gte(customerNotifications.createdAt, since),
      ),
    )
    .orderBy(desc(customerNotifications.createdAt))
    .limit(20)
    .all();
  // The client id alone isn't enough: it has to be one of their accounts in that business.
  for (const row of rows) {
    const account = accounts.find(
      (a) => a.clientId === row.clientId && a.businessId === row.businessId,
    );
    if (account) {
      return {
        id: row.id,
        title: row.title,
        body: row.body,
        url: portalPath(account.accessId, row.view as NotificationView),
      };
    }
  }
  return null;
}

/** What has happened to a customer's projects lately, in their own portal's words. */
export async function projectHappenings(db: TavelleDb, scope: CustomerScope) {
  const rows = await db
    .select()
    .from(customerNotifications)
    .where(
      and(
        eq(customerNotifications.orgId, scope.orgId),
        eq(customerNotifications.businessId, scope.businessId),
        eq(customerNotifications.clientId, scope.clientId),
        eq(customerNotifications.kind, "project"),
      ),
    )
    .orderBy(desc(customerNotifications.createdAt))
    .limit(20)
    .all();
  return rows.map((r) => ({ id: r.id, text: `${r.title}.`, createdAt: r.createdAt.toISOString() }));
}
