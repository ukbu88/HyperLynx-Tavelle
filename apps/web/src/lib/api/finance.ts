import type {
  Direction,
  FinanceEntry,
  FinanceSummary,
  Frequency,
  Recurring,
} from "@tavelle/contracts";
import { api } from "./core";

export type FinanceEntryInput = {
  date: string;
  direction: Direction;
  amountCents: number;
  gstIncluded: boolean;
  category: string;
  description: string;
  customerId: string | null;
  projectId: string | null;
};

export function listFinanceEntries(filter: { from?: string; to?: string; customerId?: string }) {
  const qs = new URLSearchParams();
  if (filter.from) qs.set("from", filter.from);
  if (filter.to) qs.set("to", filter.to);
  if (filter.customerId) qs.set("customerId", filter.customerId);
  return api<{ op: string; entries: FinanceEntry[] }>(`/api/finance/entries?${qs}`);
}

export function createFinanceEntry(input: FinanceEntryInput) {
  return api<{ op: string; entry: FinanceEntry }>("/api/finance/entries", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFinanceEntry(id: string, input: Partial<FinanceEntryInput>) {
  return api<{ op: string; entry: FinanceEntry }>(`/api/finance/entries/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeFinanceEntry(id: string) {
  return api<{ op: string; id: string }>(`/api/finance/entries/${id}`, { method: "DELETE" });
}

export type RecurringInput = {
  name: string;
  direction: Direction;
  amountCents: number;
  gstIncluded: boolean;
  category: string;
  frequency: Frequency;
  nextDue: string;
  customerId: string | null;
};

export function listRecurring() {
  return api<{ op: string; recurring: Recurring[] }>("/api/finance/recurring");
}

export function createRecurring(input: RecurringInput) {
  return api<{ op: string; recurring: Recurring }>("/api/finance/recurring", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateRecurring(id: string, input: Partial<RecurringInput> & { active?: boolean }) {
  return api<{ op: string; recurring: Recurring }>(`/api/finance/recurring/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeRecurring(id: string) {
  return api<{ op: string; id: string }>(`/api/finance/recurring/${id}`, { method: "DELETE" });
}

export function recordRecurring(id: string, input: { date: string; amountCents?: number }) {
  return api<{ op: string; entry: FinanceEntry; nextDue: string }>(
    `/api/finance/recurring/${id}/record`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

/** `today` is the viewer's own date, so "this month" matches their calendar. */
export function getFinanceSummary(today: string, months = 6) {
  return api<{ op: string; summary: FinanceSummary }>(
    `/api/finance/summary?today=${today}&months=${months}`,
  );
}
