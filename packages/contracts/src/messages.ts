import { z } from "zod";

/**
 * The running conversation between a business and one of its customers.
 * One thread per customer. A message can carry a file, say what it is about,
 * and be a change request with a status the customer can follow.
 */

export const MessageOps = {
  list: "messages.list",
  send: "messages.send",
  setRequest: "messages.setRequest",
  turnInto: "messages.turnInto",
  customerSend: "messages.customerSend",
} as const;

export const MessageAuthorSchema = z.enum(["customer", "staff"]);
export type MessageAuthor = z.infer<typeof MessageAuthorSchema>;

export const MessageRequestStatusSchema = z.enum(["open", "in_progress", "done"]);
export type MessageRequestStatus = z.infer<typeof MessageRequestStatusSchema>;

/** What a customer reads on a change request. */
export const REQUEST_STATUS_LABEL: Record<MessageRequestStatus, string> = {
  open: "Sent",
  in_progress: "In progress",
  done: "Done",
};

export const MessageAboutKindSchema = z.enum(["project", "signoff"]);
export type MessageAboutKind = z.infer<typeof MessageAboutKindSchema>;

/** What staff can turn a message into. */
export const MessageLinkKindSchema = z.enum(["opportunity", "project", "task"]);
export type MessageLinkKind = z.infer<typeof MessageLinkKindSchema>;

const MessageFileSchema = z.object({ id: z.string(), name: z.string(), size: z.number() });
const MessageAboutSchema = z.object({
  kind: MessageAboutKindSchema,
  id: z.string(),
  label: z.string(),
});

/** The customer's view: no trace of what staff turned the message into. */
export const PortalMessageSchema = z.object({
  id: z.string(),
  from: MessageAuthorSchema,
  authorName: z.string(),
  body: z.string(),
  file: MessageFileSchema.nullable(),
  about: MessageAboutSchema.nullable(),
  requestStatus: MessageRequestStatusSchema.nullable(),
  createdAt: z.string(),
});
export type PortalMessage = z.infer<typeof PortalMessageSchema>;

/** The staff view. */
export const MessageSchema = PortalMessageSchema.extend({
  clientId: z.string(),
  linked: z.object({ kind: MessageLinkKindSchema, id: z.string() }).nullable(),
});
export type Message = z.infer<typeof MessageSchema>;

export const MessageSendInputSchema = z
  .object({
    body: z.string().trim().max(4000).default(""),
    /** One of this customer's files, uploaded first. */
    fileId: z.string().min(1).nullable().optional(),
    about: z.object({ kind: MessageAboutKindSchema, id: z.string().min(1) }).nullable().optional(),
    /** From a customer: this is a change they want made, so track it. */
    asRequest: z.boolean().optional(),
  })
  .refine((v) => v.body.length > 0 || Boolean(v.fileId), {
    message: "Write a message or attach a file.",
    path: ["body"],
  });
export type MessageSendInput = z.infer<typeof MessageSendInputSchema>;

/** Staff: make a message a change request, move it along, or (null) make it a plain message again. */
export const MessageUpdateInputSchema = z.object({
  requestStatus: MessageRequestStatusSchema.nullable(),
});
export type MessageUpdateInput = z.infer<typeof MessageUpdateInputSchema>;

export const MessageTurnIntoInputSchema = z.object({ kind: MessageLinkKindSchema });
export type MessageTurnIntoInput = z.infer<typeof MessageTurnIntoInputSchema>;

/** A message cut down to a title: its first line, kept short. Used when it becomes other work. */
export function messageTitle(body: string, max = 80): string {
  const line = body.split("\n").find((l) => l.trim().length > 0)?.trim() ?? "";
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * How many of the customer's messages have had no answer: the ones since the
 * business last wrote. Zero means the ball is with the customer, or nobody.
 */
export function unansweredCount(messages: Array<{ from: MessageAuthor }>): number {
  let count = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]!.from !== "customer") break;
    count += 1;
  }
  return count;
}
