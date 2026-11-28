import { z } from "zod";

/**
 * Telling a customer that something is waiting for them. One event can go out
 * on several channels (their phone, email, WhatsApp); this is what it says.
 */

export const NotificationKindSchema = z.enum([
  "approval",
  "signature",
  "quote",
  "message",
  "invoice",
  "project",
  "revision",
  "meeting",
]);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

/** Where in the portal a notification leads. */
export const NotificationViewSchema = z.enum(["home", "messages", "billing"]);
export type NotificationView = z.infer<typeof NotificationViewSchema>;

/** What a phone shows, and where tapping it goes. */
export const PortalNotificationSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
});
export type PortalNotification = z.infer<typeof PortalNotificationSchema>;

/** The companies that deliver web notifications to phones and browsers. */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  ".push.apple.com",
  ".notify.windows.com",
  ".push.services.mozilla.com",
];

/**
 * Whether an address really belongs to a push service. The server sends a
 * request to whatever address a browser registers, so it only accepts the
 * known services over https, never an arbitrary address.
 */
export function isPushServiceUrl(raw: string): boolean {
  // https only, a plain host name, no user:password@, and no port but the usual one.
  const match = /^https:\/\/([a-z0-9.-]+)(?::(\d+))?(?:[/?#]|$)/i.exec(raw.trim());
  if (!match) return false;
  if (match[2] && match[2] !== "443") return false;
  const host = match[1]!.toLowerCase();
  return PUSH_HOSTS.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h));
}

export const PushSubscribeInputSchema = z.object({
  endpoint: z.string().max(2000).refine(isPushServiceUrl, "That isn’t a notification service."),
  keys: z
    .object({
      p256dh: z.string().max(200).default(""),
      auth: z.string().max(100).default(""),
    })
    .default({ p256dh: "", auth: "" }),
});
export type PushSubscribeInput = z.infer<typeof PushSubscribeInputSchema>;

export const PushUnsubscribeInputSchema = z.object({ endpoint: z.string().max(2000) });
