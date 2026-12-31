import type {
  AgentActionProposal,
  AgentMemory,
  AgentMemoryCreateInput,
  AgentMemoryUpdateInput,
  AgentProposalStatus,
  AgentReminder,
  AgentReminderCreateInput,
  AgentReminderUpdateInput,
  IntelligenceMessage,
  IntelligenceSessionSummary,
  IntelligenceStreamEvent,
  IntelligenceTurnInput,
  IntelligenceTurnResponse,
  PushSubscribeInput,
  StaffNotification,
  StaffNotificationPrefs,
  StaffNotificationPrefsUpdate,
} from "@tavelle/contracts";
import { api } from "./core";

export function listIntelligenceSessions() {
  return api<{ op: string; sessions: IntelligenceSessionSummary[] }>("/api/intelligence/sessions");
}

export function getIntelligenceSession(sessionId: string) {
  return api<{
    op: string;
    session: IntelligenceSessionSummary;
    messages: IntelligenceMessage[];
  }>(`/api/intelligence/sessions/${sessionId}`);
}

export function deleteIntelligenceSession(sessionId: string) {
  return api<{ op: string; id: string }>(`/api/intelligence/sessions/${sessionId}`, {
    method: "DELETE",
  });
}

export function askIntelligence(input: IntelligenceTurnInput) {
  return api<IntelligenceTurnResponse>("/api/intelligence/turn", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

function parseFrameEvent(frame: string): IntelligenceStreamEvent | null {
  const dataLines: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    let payload = line.slice(5);
    if (payload.startsWith(" ")) payload = payload.slice(1);
    dataLines.push(payload);
  }
  if (dataLines.length === 0) return null;
  const raw = dataLines.join("\n").trim();
  if (!raw || raw === "[DONE]") return null;
  try {
    return JSON.parse(raw) as IntelligenceStreamEvent;
  } catch {
    return null;
  }
}

export async function streamIntelligence(
  input: IntelligenceTurnInput,
  opts: {
    signal?: AbortSignal;
    onEvent: (event: IntelligenceStreamEvent) => void;
  },
): Promise<{ ok: true } | { ok: false; error: string; aborted?: boolean }> {
  let res: Response;
  try {
    res = await fetch("/api/intelligence/turn/stream", {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify(input),
      signal: opts.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, error: "Cancelled", aborted: true };
    }
    return { ok: false, error: "Network error while contacting Tavelle Intelligence." };
  }

  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    return {
      ok: false,
      error: body.message ?? body.error ?? `HTTP ${res.status}`,
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const emitFrame = (frame: string) => {
    const ev = parseFrameEvent(frame);
    if (ev) opts.onEvent(ev);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const frame of parts) emitFrame(frame);
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const frame of buffer.split(/\r?\n\r?\n/)) {
        emitFrame(frame);
      }
    }
    return { ok: true };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, error: "Cancelled", aborted: true };
    }
    return { ok: false, error: "Stream interrupted while receiving response." };
  }
}

/* ——— Persistent per-user memory ——— */

export function listAgentMemories() {
  return api<{ op: string; memories: AgentMemory[] }>("/api/intelligence/memories");
}

export function createAgentMemory(input: AgentMemoryCreateInput) {
  return api<{ op: string; memory: AgentMemory }>("/api/intelligence/memories", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAgentMemory(id: string, patch: AgentMemoryUpdateInput) {
  return api<{ op: string; memory: AgentMemory }>(`/api/intelligence/memories/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteAgentMemory(id: string) {
  return api<{ op: string; id: string }>(`/api/intelligence/memories/${id}`, {
    method: "DELETE",
  });
}

/* ——— Inline action proposals ——— */

export function listAgentProposals(opts: { sessionId?: string; status?: AgentProposalStatus } = {}) {
  const params = new URLSearchParams();
  if (opts.sessionId) params.set("sessionId", opts.sessionId);
  if (opts.status) params.set("status", opts.status);
  const qs = params.toString();
  return api<{ op: string; proposals: AgentActionProposal[] }>(
    `/api/intelligence/proposals${qs ? `?${qs}` : ""}`,
  );
}

export function approveAgentProposal(id: string) {
  return api<{ op: string; proposal: AgentActionProposal }>(
    `/api/intelligence/proposals/${id}/approve`,
    { method: "POST", body: "{}" },
  );
}

export function dismissAgentProposal(id: string) {
  return api<{ op: string; proposal: AgentActionProposal }>(
    `/api/intelligence/proposals/${id}/dismiss`,
    { method: "POST", body: "{}" },
  );
}

/* ——— Personal reminders ——— */

export function listAgentReminders(status: "open" | "all" | "done" = "all") {
  return api<{ op: string; reminders: AgentReminder[] }>(
    `/api/intelligence/reminders?status=${encodeURIComponent(status)}`,
  );
}

export function createAgentReminder(input: AgentReminderCreateInput) {
  return api<{ op: string; reminder: AgentReminder }>("/api/intelligence/reminders", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAgentReminder(id: string, input: AgentReminderUpdateInput) {
  return api<{ op: string; reminder: AgentReminder }>(`/api/intelligence/reminders/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteAgentReminder(id: string) {
  return api<{ op: string; id: string }>(`/api/intelligence/reminders/${id}`, {
    method: "DELETE",
  });
}

/* ——— Staff notifications, Web Push & proactive check ——— */

export function listStaffNotifications() {
  return api<{ op: string; notifications: StaffNotification[]; unreadCount: number }>(
    "/api/notifications",
  );
}

export function markStaffNotificationRead(id: string) {
  return api<{ op: string; id: string }>(`/api/notifications/${id}/read`, {
    method: "POST",
    body: "{}",
  });
}

export function markAllStaffNotificationsRead() {
  return api<{ op: string; count: number }>("/api/notifications/read-all", {
    method: "POST",
    body: "{}",
  });
}

export function getStaffNotificationPrefs() {
  return api<{ op: string; prefs: StaffNotificationPrefs }>("/api/notifications/prefs");
}

export function updateStaffNotificationPrefs(patch: StaffNotificationPrefsUpdate) {
  return api<{ op: string; prefs: StaffNotificationPrefs }>("/api/notifications/prefs", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function checkStaffNotificationsNow() {
  return api<{
    op: string;
    summary: { remindersDelivered: number; proactiveCreated: number; pushed: number };
    notifications: StaffNotification[];
    unreadCount: number;
  }>("/api/notifications/check-now", {
    method: "POST",
    body: "{}",
  });
}

export function getStaffPushKey() {
  return api<{ publicKey: string | null }>("/api/notifications/push/key");
}

export function subscribeStaffPush(input: PushSubscribeInput) {
  return api<{ ok: boolean }>("/api/notifications/push/subscribe", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function unsubscribeStaffPush(endpoint: string) {
  return api<{ ok: boolean }>("/api/notifications/push/unsubscribe", {
    method: "POST",
    body: JSON.stringify({ endpoint }),
  });
}

export function sendTestStaffNotification(input?: { includeEmail?: boolean }) {
  return api<{
    ok: boolean;
    vapidConfigured: boolean;
    subscriptions: number;
    pushed: number;
    emailed: boolean;
    notificationId: string | null;
  }>("/api/notifications/push/test", {
    method: "POST",
    body: JSON.stringify(input ?? { includeEmail: true }),
  });
}
