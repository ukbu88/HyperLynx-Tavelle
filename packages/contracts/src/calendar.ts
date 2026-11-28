import { z } from "zod";

/**
 * The calendar: meetings and reminders the business books, shown alongside
 * every date Tavelle already knows about (tasks, follow-ups, project due
 * dates, invoices and recurring payments). Times are local clock times.
 */

export const CalendarOps = {
  feed: "calendar.feed",
  create: "calendar.events.create",
  update: "calendar.events.update",
  remove: "calendar.events.remove",
} as const;

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01")
  .refine((v) => {
    const [y, m, d] = v.split("-").map(Number) as [number, number, number];
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, "That date doesn’t exist");

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 09:30");

const link = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v ? v : null));

export const CalendarEventSchema = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string(),
  day: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  place: z.string().nullable(),
  clientId: z.string().nullable(),
  customerName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  customerVisible: z.boolean(),
  /** The notes page written for it, if there is one. */
  pageId: z.string().nullable(),
  createdAt: z.string(),
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;

const eventShape = {
  title: z.string().trim().min(1, "Give it a title").max(200),
  notes: z.string().trim().max(4000).default(""),
  day,
  startTime: clock.nullable().optional(),
  endTime: clock.nullable().optional(),
  place: link.nullable().optional(),
  customerId: z.string().min(1).nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
  customerVisible: z.boolean().default(false),
};

/** An end time needs a start, and comes after it. */
function timesMakeSense(v: { startTime?: string | null; endTime?: string | null }) {
  if (v.endTime && !v.startTime) return false;
  if (v.startTime && v.endTime && v.endTime <= v.startTime) return false;
  return true;
}

export const CalendarEventCreateInputSchema = z
  .object(eventShape)
  .refine(timesMakeSense, { message: "The end time has to be after the start.", path: ["endTime"] })
  .refine((v) => !v.customerVisible || Boolean(v.customerId), {
    message: "Choose the customer it’s with to show it to them.",
    path: ["customerVisible"],
  });
export type CalendarEventCreateInput = z.infer<typeof CalendarEventCreateInputSchema>;

export const CalendarEventUpdateInputSchema = z
  .object({
    title: eventShape.title.optional(),
    notes: z.string().trim().max(4000).optional(),
    day: day.optional(),
    startTime: clock.nullable().optional(),
    endTime: clock.nullable().optional(),
    place: link.nullable().optional(),
    customerId: z.string().min(1).nullable().optional(),
    projectId: z.string().min(1).nullable().optional(),
    customerVisible: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type CalendarEventUpdateInput = z.infer<typeof CalendarEventUpdateInputSchema>;

/** Everything that can show on a day. */
export const CalendarItemKindSchema = z.enum([
  "event",
  "task",
  "follow_up",
  "expected_close",
  "project_due",
  "invoice_due",
  "payment",
]);
export type CalendarItemKind = z.infer<typeof CalendarItemKindSchema>;

export const CALENDAR_KIND_LABEL: Record<CalendarItemKind, string> = {
  event: "Meeting",
  task: "Task",
  follow_up: "Follow-up",
  expected_close: "Expected to close",
  project_due: "Project due",
  invoice_due: "Invoice due",
  payment: "Recurring payment",
};

export const CalendarItemSchema = z.object({
  /** Unique across kinds: the kind and the record's id. */
  key: z.string(),
  kind: CalendarItemKindSchema,
  /** The record it is: the event, task, opportunity, project, invoice or recurring item. */
  refId: z.string(),
  day: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  title: z.string(),
  clientId: z.string().nullable(),
  customerName: z.string().nullable(),
  /** Finished tasks stay on the day they were due, marked done. */
  done: z.boolean(),
});
export type CalendarItem = z.infer<typeof CalendarItemSchema>;

/** The longest stretch the calendar asks for at once: a month view with its spill-over weeks. */
export const MAX_CALENDAR_RANGE_DAYS = 62;

export const CalendarRangeSchema = z
  .object({ from: day, to: day })
  .refine((v) => v.from <= v.to, { message: "The range ends before it starts." })
  .refine(
    (v) => (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86400000 <= MAX_CALENDAR_RANGE_DAYS,
    { message: "Ask for two months at most." },
  );

/** Timed things first in clock order, then all-day ones; ties keep their kind order. */
export function sortCalendarItems<T extends { day: string; startTime: string | null; kind: string; title: string }>(
  items: T[],
): T[] {
  const kinds = CalendarItemKindSchema.options as readonly string[];
  return [...items].sort((a, b) => {
    if (a.day !== b.day) return a.day < b.day ? -1 : 1;
    if (a.startTime !== b.startTime) {
      if (a.startTime === null) return 1;
      if (b.startTime === null) return -1;
      return a.startTime < b.startTime ? -1 : 1;
    }
    const k = kinds.indexOf(a.kind) - kinds.indexOf(b.kind);
    return k !== 0 ? k : a.title.localeCompare(b.title);
  });
}

/** "9:30am", "12pm", "4:15pm". */
export function clockLabel(time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  const suffix = h >= 12 ? "pm" : "am";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${hour}${suffix}` : `${hour}:${String(m).padStart(2, "0")}${suffix}`;
}

/** What a meeting with a customer looks like to them in their portal. */
export const PortalMeetingSchema = z.object({
  id: z.string(),
  title: z.string(),
  day: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  place: z.string().nullable(),
});
export type PortalMeeting = z.infer<typeof PortalMeetingSchema>;
