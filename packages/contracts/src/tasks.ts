import { z } from "zod";

/**
 * Tasks: what someone in the business has to do. On its own, or about a
 * customer or one of their projects. Internal: customers never see them.
 */

export const TaskOps = {
  list: "tasks.list",
  create: "tasks.create",
  update: "tasks.update",
  complete: "tasks.complete",
  reopen: "tasks.reopen",
  remove: "tasks.remove",
} as const;

/** A calendar day, YYYY-MM-DD, that actually exists (no 30 February). */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01")
  .refine((v) => {
    const [y, m, d] = v.split("-").map(Number) as [number, number, number];
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  }, "That date doesn’t exist");

export const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string(),
  dueDate: z.string().nullable(),
  assigneeUserId: z.string().nullable(),
  assigneeName: z.string().nullable(),
  clientId: z.string().nullable(),
  customerName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  /** The customer message it was made from, if any. */
  messageId: z.string().nullable(),
  /** The page whose checklist it came from, if any. */
  pageId: z.string().nullable(),
  pageTitle: z.string().nullable(),
  done: z.boolean(),
  doneAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof TaskSchema>;

export const TaskCreateInputSchema = z.object({
  title: z.string().trim().min(1, "Say what needs doing").max(200),
  notes: z.string().trim().max(4000).default(""),
  dueDate: day.nullable().optional(),
  assigneeUserId: z.string().min(1).nullable().optional(),
  customerId: z.string().min(1).nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
});
export type TaskCreateInput = z.infer<typeof TaskCreateInputSchema>;

export const TaskUpdateInputSchema = z
  .object({
    title: z.string().trim().min(1, "Say what needs doing").max(200).optional(),
    notes: z.string().trim().max(4000).optional(),
    dueDate: day.nullable().optional(),
    assigneeUserId: z.string().min(1).nullable().optional(),
    customerId: z.string().min(1).nullable().optional(),
    projectId: z.string().min(1).nullable().optional(),
    done: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type TaskUpdateInput = z.infer<typeof TaskUpdateInputSchema>;

/* ——— Dates, as plain words ——— */

function parts(dayText: string) {
  const [y, m, d] = dayText.split("-").map(Number) as [number, number, number];
  return { y, m, d };
}

function dayOf(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate(),
  ).padStart(2, "0")}`;
}

function shift(dayText: string, days: number) {
  const { y, m, d } = parts(dayText);
  return dayOf(new Date(Date.UTC(y, m - 1, d + days)));
}

/** 0 for Sunday through 6 for Saturday. */
function weekday(dayText: string) {
  const { y, m, d } = parts(dayText);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

/** The next time this day of the month comes round, this year or next. */
function nextDate(today: string, month: number, date: number): string | null {
  const { y } = parts(today);
  for (const year of [y, y + 1]) {
    const candidate = new Date(Date.UTC(year, month - 1, date));
    if (candidate.getUTCMonth() !== month - 1) return null;
    const text = dayOf(candidate);
    if (text >= today) return text;
  }
  return null;
}

/**
 * Quick capture: a due day written at the end of a task, taken off the title.
 * "Call Sam tomorrow" is "Call Sam", due tomorrow. Understands today, tomorrow,
 * a weekday (the next one, never today), next week (the coming Monday), "in 3
 * days", and a date such as 12/12 or 12 Dec. Anything else is left as written.
 */
export function parseQuickTask(text: string, today: string): { title: string; dueDate: string | null } {
  const original = text.trim().replace(/\s+/g, " ");
  const lower = original.toLowerCase();
  const strip = (match: RegExpMatchArray) => original.slice(0, match.index).replace(/[\s,.-]+$/, "").trim();
  const done = (match: RegExpMatchArray, dueDate: string | null) => {
    const title = strip(match);
    return title && dueDate ? { title, dueDate } : { title: original, dueDate: null };
  };

  let m = lower.match(/\s(?:by |on |due )?(today|tonight)$/);
  if (m) return done(m, today);
  m = lower.match(/\s(?:by |on |due )?(tomorrow|tmrw|tmr)$/);
  if (m) return done(m, shift(today, 1));
  m = lower.match(/\s(?:by |on |due )?next week$/);
  if (m) {
    const ahead = ((8 - weekday(today)) % 7) || 7;
    return done(m, shift(today, ahead));
  }
  m = lower.match(/\sin (\d{1,2}) days?$/);
  if (m) return done(m, shift(today, Number(m[1])));
  m = lower.match(/\s(?:by |on |due |next )?([a-z]+)$/);
  if (m && WEEKDAYS[m[1]!] !== undefined) {
    const ahead = ((WEEKDAYS[m[1]!]! - weekday(today) + 7) % 7) || 7;
    return done(m, shift(today, ahead));
  }
  m = lower.match(/\s(?:by |on |due )?(\d{1,2})\/(\d{1,2})$/);
  if (m) return done(m, nextDate(today, Number(m[2]), Number(m[1])));
  m = lower.match(/\s(?:by |on |due )?(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)$/);
  if (m && MONTHS[m[2]!]) return done(m, nextDate(today, MONTHS[m[2]!]!, Number(m[1])));
  return { title: original, dueDate: null };
}

/** Where a task sits in a list of what's to do. */
export type TaskGroup = "overdue" | "today" | "week" | "later" | "someday" | "done";

export const TASK_GROUPS: ReadonlyArray<{ key: TaskGroup; label: string }> = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "week", label: "Next 7 days" },
  { key: "later", label: "Later" },
  { key: "someday", label: "No date" },
  { key: "done", label: "Done" },
];

export function taskGroup(task: { done: boolean; dueDate: string | null }, today: string): TaskGroup {
  if (task.done) return "done";
  if (!task.dueDate) return "someday";
  if (task.dueDate < today) return "overdue";
  if (task.dueDate === today) return "today";
  if (task.dueDate <= shift(today, 7)) return "week";
  return "later";
}
