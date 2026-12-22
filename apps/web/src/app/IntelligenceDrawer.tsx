import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type {
  AgentActionProposal,
  AgentMemory,
  AgentMemoryCategory,
  AgentReminder,
  IntelligenceCitation,
  IntelligenceMessage,
  IntelligenceSessionSummary,
  IntelligenceStreamEvent,
  IntelligenceUiAction,
  UiContextSnapshot,
} from "@tavelle/contracts";
import {
  approveAgentProposal,
  createAgentMemory,
  createAgentReminder,
  deleteAgentMemory,
  deleteAgentReminder,
  deleteIntelligenceSession,
  dismissAgentProposal,
  getIntelligenceSession,
  listAgentMemories,
  listAgentProposals,
  listAgentReminders,
  listIntelligenceSessions,
  streamIntelligence,
  updateAgentMemory,
  updateAgentReminder,
} from "../lib/api";
import { MarkdownContent } from "./MarkdownContent";
import { Icon, formatDate, useMediaQuery } from "./ui";

const DOCK_EXIT_MS = 230;

const STARTER_PROMPTS = [
  "Today’s priorities",
  "Waiting on replies",
  "Open jobs",
  "Recent enquiries",
] as const;

const COMBOB_VERBS = [
  "Combobulating…",
  "Discombobulating…",
  "Recombobulating…",
  "Cross-referencing…",
  "Connecting dots…",
  "Weighing priorities…",
  "Checking the ledger…",
] as const;

type StreamDonePayload = Extract<IntelligenceStreamEvent, { type: "done" }>;

type StreamState = {
  messageId: string;
  phase: "thinking" | "tool";
  statusLabel: string | null;
};

type Attachment = {
  name: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
  base64: string;
};

type PersistedSessionState = {
  sessionId: string | null;
  lastActiveAt: number;
};

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike | undefined;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: Event) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function uiActionLabel(act: IntelligenceUiAction): string {
  switch (act.type) {
    case "navigate":
      return act.label || `Opened ${act.to}`;
    case "preview_portal":
      return `Preview ${act.customerName || "portal"}`;
    case "switch_business":
      return `Switch to ${act.businessName || "business"}`;
    case "focus_record":
      return act.label || `Focus ${act.kind}`;
    case "stage_draft":
      return act.label || `Open staged ${act.draftKind.replace("_", " ")}`;
    case "action_proposal":
      return act.proposal.title;
    case "memory_saved":
      return `Remembered: ${act.content}`;
    case "reminder_set":
      return `Reminder set: ${act.reminder.title}`;
  }
}

const ACTION_KIND_LABEL: Record<AgentActionProposal["actionKind"], string> = {
  create_task: "Task",
  set_reminder: "Reminder",
  log_customer_note: "Note",
  send_outreach: "Outreach",
  move_deal_stage: "Pipeline",
  approve_content: "Content",
  schedule_content: "Schedule",
  create_calendar_event: "Calendar",
};

function ProposalCard({
  proposal,
  onApprove,
  onDismiss,
  busy,
  onNavigate,
}: {
  proposal: AgentActionProposal;
  onApprove: (id: string) => void;
  onDismiss: (id: string) => void;
  busy: boolean;
  onNavigate?: () => void;
}) {
  const payloadBody =
    typeof proposal.payload?.body === "string" ? proposal.payload.body : null;
  const payloadRecipient =
    typeof proposal.payload?.recipient === "string" ? proposal.payload.recipient : null;
  const payloadChannel =
    typeof proposal.payload?.channel === "string" ? proposal.payload.channel.toUpperCase() : null;

  return (
    <div className={`intel-proposal intel-proposal--${proposal.status}`}>
      <div className="intel-proposal__top">
        <span className="intel-proposal__kind">
          {payloadChannel ? `${payloadChannel}` : ACTION_KIND_LABEL[proposal.actionKind]}
        </span>
        {proposal.status === "executed" && (
          <span className="intel-proposal__state intel-proposal__state--ok">Approved</span>
        )}
        {proposal.status === "dismissed" && (
          <span className="intel-proposal__state">Dismissed</span>
        )}
        {proposal.status === "failed" && (
          <span className="intel-proposal__state intel-proposal__state--err">Failed</span>
        )}
      </div>
      <p className="intel-proposal__title">{proposal.title}</p>
      <p className="intel-proposal__summary">{proposal.summary}</p>
      {(payloadRecipient || payloadBody) && proposal.status === "pending" && (
        <div className="intel-proposal__preview">
          {payloadRecipient && <span className="intel-proposal__to">To: {payloadRecipient}</span>}
          {payloadBody && <p className="intel-proposal__body">{payloadBody}</p>}
        </div>
      )}
      {proposal.status === "pending" && (
        <div className="intel-proposal__btns">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy}
            onClick={() => onApprove(proposal.id)}
          >
            {busy ? "Running…" : "Approve"}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={busy}
            onClick={() => onDismiss(proposal.id)}
          >
            Dismiss
          </button>
        </div>
      )}
      {proposal.status === "executed" && proposal.resultSummary && (
        <div className="intel-proposal__result">
          <span>{proposal.resultSummary}</span>
          {proposal.resultHref && (
            <Link to={proposal.resultHref} className="intel-proposal__link" onClick={onNavigate}>
              Open →
            </Link>
          )}
        </div>
      )}
      {proposal.status === "failed" && proposal.errorMessage && (
        <p className="intel-proposal__err">{proposal.errorMessage}</p>
      )}
    </div>
  );
}

function MicIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" />
      <path d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2M5.5 14.25h5" />
    </svg>
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function sessionStorageKey(businessId: string): string {
  return `tavelle:intel:session:${businessId}`;
}

function readSessionState(businessId: string): PersistedSessionState | null {
  try {
    const raw = window.localStorage.getItem(sessionStorageKey(businessId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSessionState>;
    if (typeof parsed.lastActiveAt !== "number") return null;
    return {
      sessionId: typeof parsed.sessionId === "string" && parsed.sessionId ? parsed.sessionId : null,
      lastActiveAt: parsed.lastActiveAt,
    };
  } catch {
    return null;
  }
}

function writeSessionState(businessId: string, state: PersistedSessionState) {
  try {
    window.localStorage.setItem(sessionStorageKey(businessId), JSON.stringify(state));
  } catch {
    // Ignore storage unavailability.
  }
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function formatRelativeAge(iso: string): string {
  const diffMs = Math.max(0, Date.now() - Date.parse(iso));
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return formatDate(iso);
}

type SessionGroup = {
  label: "Today" | "Yesterday" | "This week" | "Earlier";
  items: IntelligenceSessionSummary[];
};

function groupSessionsByRecency(sessions: IntelligenceSessionSummary[]): SessionGroup[] {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const startWeek = startToday - 6 * 86_400_000;

  const buckets: Record<SessionGroup["label"], IntelligenceSessionSummary[]> = {
    Today: [],
    Yesterday: [],
    "This week": [],
    Earlier: [],
  };

  for (const s of sessions) {
    const t = Date.parse(s.updatedAt);
    if (Number.isNaN(t) || t >= startToday) {
      buckets.Today.push(s);
    } else if (t >= startYesterday) {
      buckets.Yesterday.push(s);
    } else if (t >= startWeek) {
      buckets["This week"].push(s);
    } else {
      buckets.Earlier.push(s);
    }
  }

  return (["Today", "Yesterday", "This week", "Earlier"] as const)
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, items: buckets[label] }));
}

function Combobulating({
  phase,
  statusLabel,
  compact = false,
}: {
  phase: "thinking" | "tool";
  statusLabel: string | null;
  compact?: boolean;
}) {
  const [verbIdx, setVerbIdx] = useState(0);

  useEffect(() => {
    if (phase !== "thinking") return;
    setVerbIdx(0);
    const id = window.setInterval(() => {
      setVerbIdx((i) => (i + 1) % COMBOB_VERBS.length);
    }, 2200);
    return () => window.clearInterval(id);
  }, [phase]);

  const text =
    phase === "tool" && statusLabel
      ? statusLabel
      : statusLabel && statusLabel !== "Combobulating…" && verbIdx === 0
        ? statusLabel
        : (COMBOB_VERBS[verbIdx] ?? "Combobulating…");

  return (
    <div
      className={compact ? "intel__combob intel__combob--compact" : "intel__combob"}
      role="status"
      aria-live="polite"
    >
      <svg className="intel__glyph" viewBox="0 0 24 24" aria-hidden="true">
        <g className="intel__glyph-orbit">
          <circle
            cx="12"
            cy="12"
            r="9.25"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeDasharray="18 8 4 8"
            strokeLinecap="round"
            opacity="0.48"
          />
        </g>
        <path
          className="intel__glyph-core"
          d="M12 5.2L13.65 10.35L18.8 12L13.65 13.65L12 18.8L10.35 13.65L5.2 12L10.35 10.35Z"
          fill="currentColor"
        />
      </svg>
      <span key={text} className="intel__combob-label">
        {text}
      </span>
    </div>
  );
}

function CitationList({
  citations,
  onNavigate,
}: {
  citations: IntelligenceCitation[];
  onNavigate?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? citations : citations.slice(0, 4);
  const hiddenCount = citations.length - visible.length;

  return (
    <div className="intel__cites" aria-label="Verified records">
      {visible.map((c) => (
        <Link
          key={`${c.kind}:${c.id}`}
          to={c.href}
          className="intel__cite"
          onClick={onNavigate}
        >
          <span className="intel__cite-kind">{c.kind}</span>
          <span className="intel__cite-label">{c.label}</span>
        </Link>
      ))}
      {hiddenCount > 0 && (
        <button
          type="button"
          className="intel__cite intel__cite-more"
          onClick={() => setExpanded(true)}
        >
          +{hiddenCount} more
        </button>
      )}
    </div>
  );
}

/**
 * Native Tavelle Intelligence sidecar: persistent right-hand docked rail on desktop,
 * smooth slide-over on narrow viewports, consistent per-session state with 30m idle
 * rollover, and organised Past Chats.
 */
export function IntelligenceDrawer({
  open,
  origin,
  onClose,
  businessId,
  businessName,
  uiContext,
  onExecuteUiActions,
  queuedPrompt,
  onConsumeQueuedPrompt,
}: {
  open: boolean;
  origin?: { x: number; y: number; r: number; maxR: number } | null;
  onClose: () => void;
  businessId: string;
  businessName: string;
  uiContext: UiContextSnapshot;
  onExecuteUiActions: (actions: IntelligenceUiAction[]) => void | Promise<void>;
  queuedPrompt?: { id: number; text: string } | null;
  onConsumeQueuedPrompt?: () => void;
}) {
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [rendered, setRendered] = useState(open);
  const [dockState, setDockState] = useState<"opening" | "open" | "closing">(
    open && !prefersReducedMotion() ? "opening" : open ? "open" : "closing",
  );
  const [dockSettled, setDockSettled] = useState(open && prefersReducedMotion());
  const [view, setView] = useState<"chat" | "history">("chat");
  const [hubTab, setHubTab] = useState<"chats" | "memory" | "reminders">("chats");
  const [sessions, setSessions] = useState<IntelligenceSessionSummary[]>([]);
  const [memories, setMemories] = useState<AgentMemory[]>([]);
  const [memDraft, setMemDraft] = useState("");
  const [memCategory, setMemCategory] = useState<AgentMemoryCategory>("preference");
  const [memScope, setMemScope] = useState<"business" | "personal">("business");
  const [reminders, setReminders] = useState<AgentReminder[]>([]);
  const [remTitle, setRemTitle] = useState("");
  const [remDue, setRemDue] = useState("");
  const [proposalMap, setProposalMap] = useState<Record<string, AgentActionProposal>>({});
  const [proposalBusyId, setProposalBusyId] = useState<string | null>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<IntelligenceMessage[]>([]);
  const [restoring, setRestoring] = useState(false);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState(false);
  const [streamState, setStreamState] = useState<StreamState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [vvBox, setVvBox] = useState<{ top: number; height: number; keyboardOpen: boolean } | null>(
    null,
  );

  const speechRecognitionCtor = useMemo(() => getSpeechRecognitionCtor(), []);

  const dockRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechBaseInputRef = useRef("");
  const wasOpenRef = useRef(false);
  const inputValRef = useRef("");

  inputValRef.current = input;

  function stopVoiceInput(opts?: { abort?: boolean; focus?: boolean }) {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (opts?.abort) rec.abort();
        else rec.stop();
      } catch {
        // Ignore stop/abort errors if recognition already ended.
      }
    }
    setListening(false);
    if (opts?.focus) {
      inputRef.current?.focus();
    }
  }

  function toggleVoiceInput() {
    if (listening) {
      stopVoiceInput({ focus: true });
      return;
    }
    if (!speechRecognitionCtor || busy) return;

    const rec = new speechRecognitionCtor();
    rec.lang = "en-AU";
    rec.interimResults = true;
    rec.continuous = false;
    speechBaseInputRef.current = inputValRef.current.trim();

    rec.onresult = (ev) => {
      if (recognitionRef.current !== rec) return;
      let transcript = "";
      for (let i = 0; i < ev.results.length; i++) {
        const piece = ev.results[i]?.[0]?.transcript;
        if (piece) transcript += piece;
      }
      const trimmed = transcript.trim();
      const prefix = speechBaseInputRef.current;
      setInput(prefix && trimmed ? `${prefix} ${trimmed}` : trimmed || prefix);
    };

    rec.onerror = () => {
      if (recognitionRef.current !== rec) return;
      recognitionRef.current = null;
      setListening(false);
    };

    rec.onend = () => {
      if (recognitionRef.current !== rec) return;
      recognitionRef.current = null;
      setListening(false);
      inputRef.current?.focus();
    };

    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
    }
  }

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopVoiceInput({ abort: true });
    };
  }, []);

  useEffect(() => {
    if (!open) {
      stopVoiceInput({ abort: true });
    }
  }, [open]);

  // Match smooth 300ms circle expand / 220ms collapse; defer heavy live blur until settled.
  useEffect(() => {
    if (open) {
      setRendered(true);
      if (prefersReducedMotion()) {
        setDockState("open");
        setDockSettled(true);
        return;
      }
      setDockSettled(false);
      setDockState("opening");
      let raf2 = 0;
      let settleTimer = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setDockState("open");
          settleTimer = window.setTimeout(() => setDockSettled(true), 310);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
        if (settleTimer) window.clearTimeout(settleTimer);
      };
    }

    setDockSettled(false);
    if (prefersReducedMotion()) {
      setDockState("closing");
      setRendered(false);
      return;
    }

    setDockState("closing");
    const timer = window.setTimeout(() => setRendered(false), DOCK_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Focus composer smoothly on desktop only — avoids an unwanted keyboard jump on mobile open.
  useEffect(() => {
    if (!open || view !== "chat" || !isDesktop) return;
    let cancelled = false;
    const id = requestAnimationFrame(() => {
      if (!cancelled) inputRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(id);
    };
  }, [open, view, isDesktop]);

  // Lock page scroll and track window.visualViewport on mobile so only the composer rises
  // above the software keyboard while the header and underlying site stay pinned.
  useEffect(() => {
    if (!open || isDesktop) {
      setVvBox(null);
      return;
    }

    const scrollY = window.scrollY;
    const root = document.documentElement;
    const body = document.body;
    const prev = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
    };

    root.classList.add("intel-mobile-lock");
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";

    const preventBodyBounce = (e: TouchEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest(".intel__stream, .intel-hist__scroll")) {
        return;
      }
      e.preventDefault();
    };
    document.addEventListener("touchmove", preventBodyBounce, { passive: false });

    const vv = window.visualViewport;
    let raf = 0;
    const syncViewport = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!vv) {
          setVvBox({ top: 0, height: window.innerHeight, keyboardOpen: false });
          return;
        }
        const height = Math.round(vv.height);
        const top = Math.max(0, Math.round(vv.offsetTop));
        const keyboardOpen = height < window.innerHeight - 100;
        setVvBox({ top, height, keyboardOpen });
        if (keyboardOpen) {
          window.scrollTo(0, 0);
          endRef.current?.scrollIntoView({ block: "end" });
        }
      });
    };

    syncViewport();
    vv?.addEventListener("resize", syncViewport);
    vv?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
    const inputEl = inputRef.current;
    inputEl?.addEventListener("focus", syncViewport);
    inputEl?.addEventListener("blur", syncViewport);

    return () => {
      cancelAnimationFrame(raf);
      vv?.removeEventListener("resize", syncViewport);
      vv?.removeEventListener("scroll", syncViewport);
      window.removeEventListener("resize", syncViewport);
      inputEl?.removeEventListener("focus", syncViewport);
      inputEl?.removeEventListener("blur", syncViewport);
      document.removeEventListener("touchmove", preventBodyBounce);
      root.classList.remove("intel-mobile-lock");
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.left = prev.left;
      body.style.right = prev.right;
      body.style.width = prev.width;
      body.style.overflow = prev.overflow;
      window.scrollTo(0, scrollY);
      setVvBox(null);
    };
  }, [open, isDesktop]);

  // Restore the last active chat unconditionally so conversations persist across visits.
  useEffect(() => {
    let cancelled = false;
    const saved = readSessionState(businessId);
    void listIntelligenceSessions().then((res) => {
      if (!cancelled && res.ok) setSessions(res.data.sessions);
    });

    if (saved?.sessionId) {
      setRestoring(true);
      void getIntelligenceSession(saved.sessionId).then((res) => {
        if (cancelled) return;
        setRestoring(false);
        if (res.ok) {
          setSessionId(res.data.session.id);
          setMessages(res.data.messages);
        } else {
          writeSessionState(businessId, { sessionId: null, lastActiveAt: Date.now() });
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [businessId]);

  // Hydrate persisted proposal statuses whenever sessionId changes.
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void listAgentProposals({ sessionId }).then((res) => {
      if (cancelled || !res.ok) return;
      setProposalMap((prev) => {
        const next = { ...prev };
        for (const p of res.data.proposals) next[p.id] = p;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const refreshHub = () => {
    void listIntelligenceSessions().then((res) => {
      if (res.ok) setSessions(res.data.sessions);
    });
    void listAgentMemories().then((res) => {
      if (res.ok) setMemories(res.data.memories);
    });
    void listAgentReminders("all").then((res) => {
      if (res.ok) setReminders(res.data.reminders);
    });
  };

  // Silently refresh saved chat history whenever the sheet opens.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      refreshHub();
    }
    wasOpenRef.current = open;
  }, [open]);

  // Execute a prompt queued from a proactive alert's "Ask" button.
  useEffect(() => {
    if (!open || !queuedPrompt || busy) return;
    const text = queuedPrompt.text;
    onConsumeQueuedPrompt?.();
    setView("chat");
    void send(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, queuedPrompt?.id, busy]);

  // Escape steps back from Past Chats to Chat, or closes (always on overlay, or when focused in docked panel).
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const insideDock = dockRef.current?.contains(document.activeElement) ?? false;
      if (isDesktop && !insideDock) return;
      e.preventDefault();
      if (view === "history") {
        setView("chat");
      } else {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, isDesktop, view, onClose]);

  useEffect(() => {
    if (view === "chat") {
      endRef.current?.scrollIntoView({ behavior: streamState ? "auto" : "smooth" });
    }
  }, [messages, busy, streamState, view]);

  const activeSessionTitle = useMemo(() => {
    if (!sessionId) return null;
    return sessions.find((s) => s.id === sessionId)?.title ?? null;
  }, [sessionId, sessions]);

  const groupedHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    const filtered = q
      ? sessions.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            (s.preview ?? "").toLowerCase().includes(q),
        )
      : sessions;
    return groupSessionsByRecency(filtered);
  }, [sessions, historyQuery]);

  function startNewChat() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setStreamState(null);
    setSessionId(null);
    setMessages([]);
    setError(null);
    setView("chat");
    writeSessionState(businessId, { sessionId: null, lastActiveAt: Date.now() });
  }

  async function pickSession(id: string) {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setStreamState(null);
    setError(null);

    if (!id) {
      startNewChat();
      return;
    }

    const res = await getIntelligenceSession(id);
    if (res.ok) {
      setSessionId(res.data.session.id);
      setMessages(res.data.messages);
      setView("chat");
      writeSessionState(businessId, { sessionId: res.data.session.id, lastActiveAt: Date.now() });
    }
  }

  async function onApproveProposal(id: string) {
    setProposalBusyId(id);
    const res = await approveAgentProposal(id);
    setProposalBusyId(null);
    if (res.ok) {
      setProposalMap((prev) => ({ ...prev, [id]: res.data.proposal }));
    } else {
      setError(res.error);
      if (sessionId) {
        void listAgentProposals({ sessionId }).then((r) => {
          if (!r.ok) return;
          setProposalMap((prev) => {
            const next = { ...prev };
            for (const p of r.data.proposals) next[p.id] = p;
            return next;
          });
        });
      }
    }
  }

  async function onDismissProposal(id: string) {
    setProposalBusyId(id);
    const res = await dismissAgentProposal(id);
    setProposalBusyId(null);
    if (res.ok) {
      setProposalMap((prev) => ({ ...prev, [id]: res.data.proposal }));
    }
  }

  async function onAddMemory(e: FormEvent) {
    e.preventDefault();
    const content = memDraft.trim();
    if (!content) return;
    const res = await createAgentMemory({
      content,
      category: memCategory,
      scope: memScope,
    });
    if (res.ok) {
      setMemDraft("");
      setMemories((prev) => [res.data.memory, ...prev.filter((m) => m.id !== res.data.memory.id)]);
    }
  }

  async function onTogglePinMemory(m: AgentMemory) {
    const res = await updateAgentMemory(m.id, { pinned: !m.pinned });
    if (res.ok) {
      setMemories((prev) =>
        prev
          .map((item) => (item.id === m.id ? res.data.memory : item))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned)),
      );
    }
  }

  async function onDeleteMemory(id: string) {
    const res = await deleteAgentMemory(id);
    if (res.ok) setMemories((prev) => prev.filter((m) => m.id !== id));
  }

  async function onAddReminder(e: FormEvent) {
    e.preventDefault();
    const title = remTitle.trim();
    if (!title || !remDue) return;
    const iso = new Date(remDue).toISOString();
    const res = await createAgentReminder({ title, dueAt: iso });
    if (res.ok) {
      setRemTitle("");
      setRemDue("");
      setReminders((prev) => [res.data.reminder, ...prev]);
    }
  }

  async function onUpdateReminder(id: string, patch: { status?: "done" | "dismissed" | "pending"; snoozeMinutes?: number }) {
    const res = await updateAgentReminder(id, patch);
    if (res.ok) {
      setReminders((prev) => prev.map((r) => (r.id === id ? res.data.reminder : r)));
    }
  }

  async function onRemoveReminder(id: string) {
    const res = await deleteAgentReminder(id);
    if (res.ok) setReminders((prev) => prev.filter((r) => r.id !== id));
  }

  async function removeSession(id: string) {
    const res = await deleteIntelligenceSession(id);
    if (!res.ok) return;
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (sessionId === id) {
      setSessionId(null);
      setMessages([]);
      writeSessionState(businessId, { sessionId: null, lastActiveAt: Date.now() });
    }
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 4_000_000) {
      setError("Keep attachments under 4 MB.");
      return;
    }
    const mime = file.type as Attachment["mimeType"];
    if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(mime)) {
      setError("Use a JPG, PNG, WebP image, or PDF.");
      return;
    }
    const base64 = await readAsBase64(file);
    setAttachment({ name: file.name, mimeType: mime, base64 });
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;

    stopVoiceInput({ abort: true });

    const now = Date.now();
    setView("chat");

    const userMsgId = `local-${now}`;
    const streamMsgId = `asst-${now}`;

    const optimisticUser: IntelligenceMessage = {
      id: userMsgId,
      role: "user",
      content: clean,
      citations: [],
      uiActions: [],
      usedTools: [],
      createdAt: new Date(now).toISOString(),
    };
    const streamingPlaceholder: IntelligenceMessage = {
      id: streamMsgId,
      role: "assistant",
      content: "",
      citations: [],
      uiActions: [],
      usedTools: [],
      createdAt: new Date(now + 1).toISOString(),
    };

    const controller = new AbortController();
    abortRef.current = controller;

    setMessages((prev) => [...prev, optimisticUser, streamingPlaceholder]);
    setInput("");
    const currentAttachment = attachment;
    setAttachment(null);
    setError(null);
    setBusy(true);
    setStreamState({ messageId: streamMsgId, phase: "thinking", statusLabel: "Combobulating…" });

    let donePayload: StreamDonePayload | null = null;
    let streamError: string | null = null;
    const executedDuringStream = new Set<string>();

    const res = await streamIntelligence(
      {
        ...(sessionId ? { sessionId } : {}),
        message: clean,
        uiContext,
        ...(currentAttachment
          ? {
              imageBase64: currentAttachment.base64,
              imageMimeType: currentAttachment.mimeType,
            }
          : {}),
      },
      {
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev.type === "status") {
            setStreamState({
              messageId: streamMsgId,
              phase: ev.phase,
              statusLabel: ev.label,
            });
            return;
          }

          if (ev.type === "delta") {
            setStreamState((prev) =>
              prev?.messageId === streamMsgId
                ? { ...prev, phase: "thinking", statusLabel: "Combobulating…" }
                : prev,
            );
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId ? { ...m, content: `${m.content}${ev.text}` } : m,
              ),
            );
            return;
          }

          if (ev.type === "ui_action") {
            if (ev.action.type === "action_proposal") {
              const p = ev.action.proposal;
              setProposalMap((prev) => ({ ...prev, [p.id]: p }));
            }
            const key = JSON.stringify(ev.action);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId && !m.uiActions.some((a) => JSON.stringify(a) === key)
                  ? { ...m, uiActions: [...m.uiActions, ev.action] }
                  : m,
              ),
            );
            if (
              ev.action.type !== "action_proposal" &&
              ev.action.type !== "memory_saved" &&
              ev.action.type !== "reminder_set" &&
              !executedDuringStream.has(key)
            ) {
              executedDuringStream.add(key);
              void onExecuteUiActions([ev.action]);
            }
            return;
          }

          if (ev.type === "done") {
            donePayload = ev;
            const doneAt = Date.now();
            setSessionId(ev.sessionId);
            writeSessionState(businessId, { sessionId: ev.sessionId, lastActiveAt: doneAt });
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId
                  ? {
                      ...m,
                      content: ev.reply,
                      citations: ev.citations,
                      uiActions: ev.uiActions,
                      usedTools: ev.usedTools,
                    }
                  : m,
              ),
            );
            const cleanPreview = ev.reply
              .replace(/```[\s\S]*?```/g, " ")
              .replace(/[*_`>#~]+/g, "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 110);
            setSessions((prev) => {
              const existing = prev.find((s) => s.id === ev.sessionId);
              const next = prev.filter((s) => s.id !== ev.sessionId);
              return [
                {
                  id: ev.sessionId,
                  title: ev.sessionTitle,
                  updatedAt: new Date(doneAt).toISOString(),
                  messageCount: (existing?.messageCount ?? 0) + 2,
                  ...(cleanPreview ? { preview: cleanPreview } : {}),
                },
                ...next,
              ];
            });
            return;
          }

          if (ev.type === "error") {
            streamError = ev.message;
          }
        },
      },
    );

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setStreamState(null);
    setBusy(false);

    if (streamError || !res.ok || !donePayload) {
      setMessages((prev) =>
        prev.filter((m) => !(m.id === streamMsgId && m.content.trim().length === 0)),
      );
      if (streamError) {
        setError(streamError);
      } else if (!res.ok && !res.aborted) {
        setError(res.error);
      }
      return;
    }

    const done = donePayload as StreamDonePayload;
    for (const act of done.uiActions) {
      if (act.type === "action_proposal") {
        setProposalMap((prev) => ({ ...prev, [act.proposal.id]: act.proposal }));
      }
      if (act.type === "memory_saved" || act.type === "reminder_set") {
        refreshHub();
      }
    }
    const remainingActions = done.uiActions.filter(
      (act) =>
        act.type !== "action_proposal" &&
        act.type !== "memory_saved" &&
        act.type !== "reminder_set" &&
        !executedDuringStream.has(JSON.stringify(act)),
    );
    if (remainingActions.length > 0) {
      await onExecuteUiActions(remainingActions);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    stopVoiceInput({ abort: true });
    void send(input);
  }

  const onLinkNavigate = isDesktop ? undefined : onClose;
  const dockStyle = !isDesktop
    ? ({
        ...(origin
          ? {
              "--ai-ox": `${origin.x}px`,
              "--ai-oy": `${origin.y}px`,
              "--ai-or": `${origin.r}px`,
              "--ai-rmax": `${origin.maxR}px`,
            }
          : {}),
        ...(vvBox
          ? {
              top: `${vvBox.top}px`,
              height: `${vvBox.height}px`,
              bottom: "auto",
            }
          : {}),
      } as CSSProperties)
    : undefined;

  function handleClose() {
    if (!isDesktop && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    onClose();
  }

  if (!rendered && !open) return null;

  return (
    <>
      {!isDesktop && (
        <div
          className="intel-scrim"
          data-state={dockState}
        data-settled={dockSettled ? "1" : undefined}
          aria-hidden="true"
          onClick={handleClose}
        />
      )}

      <aside
        ref={dockRef}
        className="intel-dock"
        style={dockStyle}
        data-state={dockState}
        data-settled={dockSettled ? "1" : undefined}
        data-mode={isDesktop ? "docked" : "overlay"}
        data-kb={vvBox?.keyboardOpen ? "1" : undefined}
        aria-label="Tavelle Intelligence"
        aria-hidden={!open}
      >
        <div className="slideover__panel">
          <div className="slideover__head intel-dock__head">
            <div className="intel-dock__left">
              {view === "history" ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setView("chat")}
                >
                  <Icon name="chevronLeftSm" />
                  Back
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn"
                  title="Chat history"
                  aria-label="Chat history"
                  onClick={() => {
                    setView("history");
                    refreshHub();
                  }}
                >
                  <Icon name="history" />
                </button>
              )}
            </div>

            <h2 className="intel-dock__title">
              {view === "history"
                ? hubTab === "memory"
                  ? "Memory"
                  : hubTab === "reminders"
                    ? "Reminders"
                    : "Chats"
                : activeSessionTitle || "Tavelle"}
            </h2>

            <div className="intel-dock__tools">
              <button
                type="button"
                className="icon-btn"
                title="New chat"
                aria-label="New chat"
                onClick={startNewChat}
              >
                <Icon name="plus" />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={handleClose}
                aria-label="Close Tavelle AI chat"
              >
                <Icon name="close" />
              </button>
            </div>
          </div>

          <div className="slideover__body intel-dock__body">
            {view === "history" ? (
              <div className="intel-hist">
                <div className="intel-hub-tabs" role="tablist" aria-label="Assistant hub">
                  {(["chats", "memory", "reminders"] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={hubTab === tab}
                      className={
                        hubTab === tab
                          ? "intel-hub-tabs__btn intel-hub-tabs__btn--active"
                          : "intel-hub-tabs__btn"
                      }
                      onClick={() => setHubTab(tab)}
                    >
                      {tab === "chats" ? "Chats" : tab === "memory" ? "Memory" : "Reminders"}
                    </button>
                  ))}
                </div>

                {hubTab === "chats" && (
                  <>
                    <div className="intel-hist__top-bar">
                      <label className="search intel-hist__search">
                        <Icon name="search" />
                        <span className="visually-hidden">Search chats</span>
                        <input
                          type="search"
                          value={historyQuery}
                          onChange={(e) => setHistoryQuery(e.target.value)}
                          placeholder="Search chats…"
                        />
                      </label>
                      <button
                        type="button"
                        className="btn btn--primary btn--sm intel-hist__new"
                        onClick={startNewChat}
                      >
                        <Icon name="plus" /> New
                      </button>
                    </div>

                    <div className="intel-hist__scroll">
                      {groupedHistory.length === 0 ? (
                        <p className="intel__lead">
                          {sessions.length === 0
                            ? "No saved chats yet."
                            : "No chats match that search."}
                        </p>
                      ) : (
                        groupedHistory.map((group) => (
                          <section key={group.label} className="intel-hist__group">
                            <h3 className="intel-hist__group-title">{group.label}</h3>
                            <ul className="intel-hist__list">
                              {group.items.map((s) => {
                                const active = s.id === sessionId;
                                return (
                                  <li key={s.id} className={active ? "intel-hist__row intel-hist__row--active" : "intel-hist__row"}>
                                    <button
                                      type="button"
                                      className="intel-hist__item"
                                      onClick={() => void pickSession(s.id)}
                                    >
                                      <div className="intel-hist__top">
                                        <span className="intel-hist__title">
                                          {active && <span className="intel-hist__dot" aria-hidden="true" />}
                                          <span className="intel-hist__title-text">{s.title}</span>
                                        </span>
                                        <span className="intel-hist__time">{formatRelativeAge(s.updatedAt)}</span>
                                      </div>
                                      {s.preview && <p className="intel-hist__preview">{s.preview}</p>}
                                      {typeof s.messageCount === "number" && s.messageCount > 0 && (
                                        <span className="intel-hist__meta">
                                          {s.messageCount} {s.messageCount === 1 ? "message" : "messages"}
                                        </span>
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn intel-hist__del"
                                      aria-label={`Delete ${s.title}`}
                                      title="Delete chat"
                                      onClick={() => void removeSession(s.id)}
                                    >
                                      <Icon name="trash" />
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          </section>
                        ))
                      )}
                    </div>
                  </>
                )}

                {hubTab === "memory" && (
                  <div className="intel-hist__scroll">
                    <form className="intel-hub-form" onSubmit={(e) => void onAddMemory(e)}>
                      <input
                        type="text"
                        value={memDraft}
                        onChange={(e) => setMemDraft(e.target.value)}
                        placeholder="Add something to remember…"
                        maxLength={400}
                      />
                      <div className="intel-hub-form__row">
                        <select
                          aria-label="Memory category"
                          value={memCategory}
                          onChange={(e) => setMemCategory(e.target.value as AgentMemoryCategory)}
                        >
                          <option value="preference">Preference</option>
                          <option value="workflow">Workflow</option>
                          <option value="fact">Fact</option>
                          <option value="goal">Goal</option>
                          <option value="style">Style</option>
                        </select>
                        <select
                          aria-label="Memory scope"
                          value={memScope}
                          onChange={(e) => setMemScope(e.target.value as "business" | "personal")}
                        >
                          <option value="business">{businessName}</option>
                          <option value="personal">Personal</option>
                        </select>
                        <button type="submit" className="btn btn--primary btn--sm" disabled={!memDraft.trim()}>
                          Save
                        </button>
                      </div>
                    </form>

                    {memories.length === 0 ? (
                      <p className="intel__lead">
                        Nothing saved yet. Tell Tavelle your preferences in chat or add one above.
                      </p>
                    ) : (
                      <ul className="intel-mem-list">
                        {memories.map((m) => (
                          <li key={m.id} className="intel-mem-item">
                            <div className="intel-mem-item__body">
                              <div className="intel-mem-item__meta">
                                <span className="tag">{m.category}</span>
                                <span className="tag">
                                  {m.businessId === null ? "Personal" : businessName}
                                </span>
                              </div>
                              <p className="intel-mem-item__text">{m.content}</p>
                            </div>
                            <div className="intel-mem-item__actions">
                              <button
                                type="button"
                                className={m.pinned ? "icon-btn intel-pin--active" : "icon-btn"}
                                title={m.pinned ? "Unpin" : "Pin"}
                                aria-label={m.pinned ? "Unpin memory" : "Pin memory"}
                                onClick={() => void onTogglePinMemory(m)}
                              >
                                <Icon name="bookmark" />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title="Delete memory"
                                aria-label="Delete memory"
                                onClick={() => void onDeleteMemory(m.id)}
                              >
                                <Icon name="trash" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {hubTab === "reminders" && (
                  <div className="intel-hist__scroll">
                    <form className="intel-hub-form" onSubmit={(e) => void onAddReminder(e)}>
                      <input
                        type="text"
                        value={remTitle}
                        onChange={(e) => setRemTitle(e.target.value)}
                        placeholder="Remind me to…"
                        maxLength={200}
                      />
                      <div className="intel-hub-form__row">
                        <input
                          type="datetime-local"
                          aria-label="Reminder time"
                          value={remDue}
                          onChange={(e) => setRemDue(e.target.value)}
                        />
                        <button
                          type="submit"
                          className="btn btn--primary btn--sm"
                          disabled={!remTitle.trim() || !remDue}
                        >
                          Add
                        </button>
                      </div>
                    </form>

                    {reminders.length === 0 ? (
                      <p className="intel__lead">
                        No reminders yet. Ask Tavelle to remind you about anything, anytime.
                      </p>
                    ) : (
                      <ul className="intel-mem-list">
                        {reminders.map((r) => {
                          const isDone = r.status === "done" || r.status === "dismissed";
                          return (
                            <li key={r.id} className={isDone ? "intel-mem-item intel-rem--done" : "intel-mem-item"}>
                              <div className="intel-mem-item__body">
                                <div className="intel-mem-item__meta">
                                  <span className="tag">{r.status}</span>
                                  <span className="intel-hist__time">
                                    {new Date(r.dueAt).toLocaleString("en-AU", {
                                      day: "numeric",
                                      month: "short",
                                      hour: "numeric",
                                      minute: "2-digit",
                                    })}
                                  </span>
                                </div>
                                <p className="intel-mem-item__text">{r.title}</p>
                              </div>
                              <div className="intel-mem-item__actions">
                                {!isDone && (
                                  <>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      title="Snooze 1 hour"
                                      aria-label="Snooze 1 hour"
                                      onClick={() => void onUpdateReminder(r.id, { snoozeMinutes: 60 })}
                                    >
                                      <Icon name="clock" />
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      title="Mark done"
                                      aria-label="Mark reminder done"
                                      onClick={() => void onUpdateReminder(r.id, { status: "done" })}
                                    >
                                      <Icon name="check" />
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="Delete reminder"
                                  aria-label="Delete reminder"
                                  onClick={() => void onRemoveReminder(r.id)}
                                >
                                  <Icon name="trash" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="intel">
                <div className="intel__stream">
                  {restoring && messages.length === 0 ? (
                    <div className="intel__empty intel__empty--center">
                      <span className="skeleton" style={{ width: "55%" }} />
                      <span className="skeleton" style={{ width: "40%" }} />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="intel__empty intel__empty--center">
                      <div className="intel__emblem" aria-hidden="true">
                        <Icon name="spark" />
                      </div>
                      <h3 className="intel__greeting">What can I help with?</h3>
                      <div className="intel__chips">
                        {STARTER_PROMPTS.map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            className="intel__chip"
                            disabled={busy}
                            onClick={() => void send(prompt)}
                          >
                            {prompt}
                          </button>
                        ))}
                        {uiContext.pathname.startsWith("/app/customers/") && (
                          <button
                            type="button"
                            className="intel__chip"
                            disabled={busy}
                            onClick={() =>
                              void send("Brief me on this customer and what needs attention.")
                            }
                          >
                            Brief me on this customer
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <ul className="intel__msgs">
                      {messages.map((m) => {
                        const isStreamingThis = streamState?.messageId === m.id;
                        const showThinkingOnly = isStreamingThis && m.content.length === 0;
                        return (
                          <li
                            key={m.id}
                            className={
                              m.role === "user"
                                ? "intel__msg intel__msg--user"
                                : "intel__msg intel__msg--assistant"
                            }
                          >
                            <div
                              className={
                                showThinkingOnly
                                  ? "intel__bubble intel__bubble--thinking"
                                  : "intel__bubble"
                              }
                            >
                              {m.role === "user" ? (
                                <p className="intel__text">{m.content}</p>
                              ) : showThinkingOnly ? (
                                <Combobulating
                                  phase={streamState.phase}
                                  statusLabel={streamState.statusLabel}
                                />
                              ) : (
                                <>
                                  <MarkdownContent
                                    content={m.content}
                                    onNavigate={onLinkNavigate}
                                    streaming={isStreamingThis}
                                  />
                                  {isStreamingThis && streamState.phase === "tool" && (
                                    <Combobulating
                                      phase={streamState.phase}
                                      statusLabel={streamState.statusLabel}
                                      compact
                                    />
                                  )}
                                </>
                              )}
                              {m.uiActions.length > 0 && (
                                <div className="intel__actions">
                                  {m.uiActions.map((act, idx) => {
                                    if (act.type === "action_proposal") {
                                      const liveProposal = proposalMap[act.proposal.id] ?? act.proposal;
                                      return (
                                        <ProposalCard
                                          key={liveProposal.id}
                                          proposal={liveProposal}
                                          busy={proposalBusyId === liveProposal.id}
                                          onApprove={(id) => void onApproveProposal(id)}
                                          onDismiss={(id) => void onDismissProposal(id)}
                                          onNavigate={onLinkNavigate}
                                        />
                                      );
                                    }
                                    if (act.type === "memory_saved") {
                                      return (
                                        <span key={idx} className="intel__note-pill">
                                          <Icon name="bookmark" />
                                          Remembered: {act.content}
                                        </span>
                                      );
                                    }
                                    if (act.type === "reminder_set") {
                                      return (
                                        <span key={idx} className="intel__note-pill">
                                          <Icon name="clock" />
                                          Reminder set: {act.reminder.title}
                                        </span>
                                      );
                                    }
                                    return (
                                      <button
                                        key={idx}
                                        type="button"
                                        className="btn btn--ghost btn--sm"
                                        onClick={() => void onExecuteUiActions([act])}
                                      >
                                        <Icon name="chevronRight" />
                                        {uiActionLabel(act)}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              {m.citations.length > 0 && (
                                <CitationList citations={m.citations} onNavigate={onLinkNavigate} />
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <div ref={endRef} />
                </div>

                {error && (
                  <p className="form__error" role="alert">
                    {error}
                  </p>
                )}

                <form className="intel__composer" onSubmit={onSubmit}>
                  {attachment && (
                    <div className="intel__attach-pill">
                      <Icon name="file" />
                      <span>{attachment.name}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Remove attachment"
                        onClick={() => setAttachment(null)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  )}
                  <div className="intel__input-row">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="visually-hidden"
                      onChange={(e) => void onPickFile(e.target.files?.[0])}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      title="Attach image or PDF"
                      aria-label="Attach image or PDF"
                      disabled={busy}
                      onClick={() => fileRef.current?.click()}
                    >
                      <Icon name="upload" />
                    </button>
                    <input
                      ref={inputRef}
                      type="text"
                      className="intel__input"
                      value={input}
                      placeholder="Message Tavelle"
                      disabled={busy}
                      onChange={(e) => setInput(e.target.value)}
                    />
                    {speechRecognitionCtor && (
                      <button
                        type="button"
                        className={listening ? "icon-btn intel__mic-btn--active" : "icon-btn"}
                        aria-pressed={listening}
                        title={listening ? "Stop listening" : "Voice input"}
                        aria-label={listening ? "Stop voice input" : "Start voice input"}
                        disabled={busy}
                        onClick={toggleVoiceInput}
                      >
                        <MicIcon />
                      </button>
                    )}
                    {busy ? (
                      <button
                        type="button"
                        className="intel__send intel__send--stop"
                        aria-label="Stop"
                        onClick={() => abortRef.current?.abort()}
                      >
                        <span className="intel__stop-sq" aria-hidden="true" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="intel__send"
                        aria-label="Send message"
                        disabled={!input.trim()}
                      >
                        <Icon name="arrowUp" />
                      </button>
                    )}
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
