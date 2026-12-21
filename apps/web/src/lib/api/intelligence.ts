import type {
  IntelligenceMessage,
  IntelligenceSessionSummary,
  IntelligenceStreamEvent,
  IntelligenceTurnInput,
  IntelligenceTurnResponse,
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
