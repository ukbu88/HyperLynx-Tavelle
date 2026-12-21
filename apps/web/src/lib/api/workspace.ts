import type {
  CalendarEvent,
  CalendarItem,
  DocNode,
  Page,
  PageKind,
  PageSummary,
  Task,
} from "@tavelle/contracts";
import { api } from "./core";

/* ——— Tasks ——— */

export type TaskInput = {
  title?: string;
  notes?: string;
  dueDate?: string | null;
  assigneeUserId?: string | null;
  customerId?: string | null;
  projectId?: string | null;
  done?: boolean;
};

/** for "me" is mine and nobody's; leave it out for everyone's. */
export function listTasks(filter: { for?: "me"; customerId?: string; done?: boolean } = {}) {
  const qs = new URLSearchParams();
  if (filter.for) qs.set("for", filter.for);
  if (filter.customerId) qs.set("customerId", filter.customerId);
  if (filter.done) qs.set("done", "1");
  return api<{ op: string; tasks: Task[] }>(`/api/tasks?${qs}`);
}

export function createTask(input: TaskInput & { title: string }) {
  return api<{ op: string; task: Task }>("/api/tasks", { method: "POST", body: JSON.stringify(input) });
}

export function updateTask(id: string, input: TaskInput) {
  return api<{ op: string; task: Task }>(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function removeTask(id: string) {
  return api<{ op: string; id: string }>(`/api/tasks/${id}`, { method: "DELETE" });
}

/* ——— Calendar ——— */

export type EventInput = {
  title?: string;
  notes?: string;
  day?: string;
  startTime?: string | null;
  endTime?: string | null;
  place?: string | null;
  customerId?: string | null;
  projectId?: string | null;
  customerVisible?: boolean;
};

/** Everything dated between two days, inclusive. Two months at most. */
export function getCalendar(from: string, to: string) {
  return api<{ op: string; items: CalendarItem[] }>(`/api/calendar?from=${from}&to=${to}`);
}

export function getCalendarEvent(id: string) {
  return api<{ event: CalendarEvent }>(`/api/calendar/events/${id}`);
}

export function createCalendarEvent(input: EventInput & { title: string; day: string }) {
  return api<{ op: string; event: CalendarEvent }>("/api/calendar/events", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateCalendarEvent(id: string, input: EventInput) {
  return api<{ op: string; event: CalendarEvent }>(`/api/calendar/events/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeCalendarEvent(id: string) {
  return api<{ op: string; id: string }>(`/api/calendar/events/${id}`, { method: "DELETE" });
}

/* ——— Pages ——— */

export function listPages(
  filter: { kind?: PageKind; customerId?: string; projectId?: string; top?: boolean; q?: string } = {},
) {
  const qs = new URLSearchParams();
  if (filter.kind) qs.set("kind", filter.kind);
  if (filter.customerId) qs.set("customerId", filter.customerId);
  if (filter.projectId) qs.set("projectId", filter.projectId);
  if (filter.top) qs.set("top", "1");
  if (filter.q) qs.set("q", filter.q);
  return api<{ op: string; pages: PageSummary[] }>(`/api/pages?${qs}`);
}

export function getPage(id: string) {
  return api<{ page: Page }>(`/api/pages/${id}`);
}

export function createPage(input: {
  title?: string;
  kind?: PageKind;
  parentId?: string | null;
  customerId?: string | null;
  projectId?: string | null;
  eventId?: string | null;
}) {
  return api<{ op: string; page: Page }>("/api/pages", { method: "POST", body: JSON.stringify(input) });
}

export function updatePage(
  id: string,
  input: {
    title?: string;
    kind?: PageKind;
    content?: DocNode;
    parentId?: string | null;
    customerId?: string | null;
    projectId?: string | null;
  },
) {
  return api<{ op: string; page: Page }>(`/api/pages/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

/** Open checklist items on the page become tasks. */
export function makePageTasks(id: string) {
  return api<{ op: string; made: number; page: Page }>(`/api/pages/${id}/tasks`, { method: "POST", body: "{}" });
}

export function archivePage(id: string) {
  return api<{ op: string; id: string }>(`/api/pages/${id}`, { method: "DELETE" });
}
