import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type {
  IntelligenceCitation,
  IntelligenceMessage,
  IntelligenceSessionSummary,
  IntelligenceStreamEvent,
  IntelligenceUiAction,
  UiContextSnapshot,
} from "@tavelle/contracts";
import {
  deleteIntelligenceSession,
  getIntelligenceSession,
  listIntelligenceSessions,
  streamIntelligence,
} from "../lib/api";
import { MarkdownContent } from "./MarkdownContent";
import { Icon, formatDate, useMediaQuery } from "./ui";

const IDLE_ROLLOVER_MS = 30 * 60 * 1000;
const DOCK_EXIT_MS = 260;

const STARTER_PROMPTS = [
  "What do I need to do today?",
  "Who am I waiting on right now?",
  "Which pipeline deals should I prioritise?",
  "What revenue and invoices are outstanding?",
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

function hasSpeechSynthesisSupport(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function cancelSpeechReply() {
  if (!hasSpeechSynthesisSupport()) return;
  window.speechSynthesis.cancel();
}

function cleanReplyForSpeech(reply: string): string {
  return reply
    .replace(/```tavelle-viz[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function speakReply(reply: string) {
  if (!hasSpeechSynthesisSupport() || typeof SpeechSynthesisUtterance === "undefined") {
    return;
  }
  const text = cleanReplyForSpeech(reply);
  if (!text) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-AU";
  window.speechSynthesis.speak(utterance);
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
  }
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

function SpeakerIcon({ active }: { active: boolean }) {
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
      <path d="M2.5 6.25h2.4L8.5 3.5v9l-3.6-2.75H2.5z" />
      {active ? (
        <path d="M11 5.75a3.2 3.2 0 0 1 0 4.5M12.9 4a5.7 5.7 0 0 1 0 8" />
      ) : (
        <path d="M11 6l3 4M14 6l-3 4" />
      )}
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

function contextLabel(pathname: string, businessName: string) {
  if (/^\/app\/customers\/[^/]+/.test(pathname)) return `${businessName} · Viewing customer`;
  if (/^\/app\/pages\/[^/]+/.test(pathname)) return `${businessName} · Page editor`;
  if (pathname.startsWith("/app/pipeline")) return `${businessName} · Pipeline`;
  if (pathname.startsWith("/app/projects")) return `${businessName} · Projects`;
  if (pathname.startsWith("/app/finance")) return `${businessName} · Finances`;
  if (pathname.startsWith("/app/documents")) return `${businessName} · Documents`;
  if (pathname.startsWith("/app/calendar")) return `${businessName} · Calendar`;
  if (pathname.startsWith("/app/tasks")) return `${businessName} · Tasks`;
  return `${businessName} · Overview`;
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
  onClose,
  businessId,
  businessName,
  uiContext,
  onExecuteUiActions,
}: {
  open: boolean;
  onClose: () => void;
  businessId: string;
  businessName: string;
  uiContext: UiContextSnapshot;
  onExecuteUiActions: (actions: IntelligenceUiAction[]) => void | Promise<void>;
}) {
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [rendered, setRendered] = useState(open);
  const [dockState, setDockState] = useState<"opening" | "open" | "closing">(
    open && !prefersReducedMotion() ? "opening" : open ? "open" : "closing",
  );
  const [view, setView] = useState<"chat" | "history">("chat");
  const [sessions, setSessions] = useState<IntelligenceSessionSummary[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<IntelligenceMessage[]>([]);
  const [restoring, setRestoring] = useState(false);
  const [rolledOverId, setRolledOverId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState(false);
  const [streamState, setStreamState] = useState<StreamState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceReplies, setVoiceReplies] = useState(false);

  const speechRecognitionCtor = useMemo(() => getSpeechRecognitionCtor(), []);
  const speechSynthesisSupported = useMemo(() => hasSpeechSynthesisSupport(), []);

  const dockRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechBaseInputRef = useRef("");
  const mountedRef = useRef(true);
  const lastActivityRef = useRef<number>(0);
  const wasOpenRef = useRef(false);
  const busyRef = useRef(false);
  const sessionIdRef = useRef<string | null>(null);
  const inputValRef = useRef("");
  const voiceRepliesRef = useRef(false);

  busyRef.current = busy;
  sessionIdRef.current = sessionId;
  inputValRef.current = input;
  voiceRepliesRef.current = voiceReplies;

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

    cancelSpeechReply();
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
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      stopVoiceInput({ abort: true });
      cancelSpeechReply();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      stopVoiceInput({ abort: true });
      cancelSpeechReply();
    }
  }, [open]);

  // Match SlideOver's smooth 320ms enter / 260ms exit transform glide cleanly.
  useEffect(() => {
    if (open) {
      setRendered(true);
      if (prefersReducedMotion()) {
        setDockState("open");
        return;
      }
      setDockState("opening");
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setDockState("open"));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    if (prefersReducedMotion()) {
      setDockState("closing");
      setRendered(false);
      return;
    }

    setDockState("closing");
    const timer = window.setTimeout(() => setRendered(false), DOCK_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Focus composer smoothly when opening into chat view without scrolling the transform container.
  useEffect(() => {
    if (!open || view !== "chat") return;
    let cancelled = false;
    const id = requestAnimationFrame(() => {
      if (!cancelled) inputRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(id);
    };
  }, [open, view]);

  // Restore active session on mount unless it crossed the 30-minute idle threshold.
  useEffect(() => {
    let cancelled = false;
    const saved = readSessionState(businessId);
    void listIntelligenceSessions().then((res) => {
      if (!cancelled && res.ok) setSessions(res.data.sessions);
    });

    if (saved?.sessionId) {
      const idleMs = Date.now() - saved.lastActiveAt;
      if (idleMs < IDLE_ROLLOVER_MS) {
        lastActivityRef.current = saved.lastActiveAt;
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
      } else {
        setRolledOverId(saved.sessionId);
        writeSessionState(businessId, { sessionId: null, lastActiveAt: Date.now() });
      }
    }

    return () => {
      cancelled = true;
    };
  }, [businessId]);

  // Refresh Past Chats & check 30-minute idle rollover when reopening or returning to a stale tab.
  useEffect(() => {
    function checkIdleRollover() {
      if (
        !busyRef.current &&
        sessionIdRef.current &&
        lastActivityRef.current > 0 &&
        !inputValRef.current.trim() &&
        Date.now() - lastActivityRef.current >= IDLE_ROLLOVER_MS
      ) {
        setRolledOverId(sessionIdRef.current);
        setSessionId(null);
        setMessages([]);
        setError(null);
        setView("chat");
        lastActivityRef.current = Date.now();
        writeSessionState(businessId, { sessionId: null, lastActiveAt: lastActivityRef.current });
      }
    }

    if (open && !wasOpenRef.current) {
      checkIdleRollover();
      void listIntelligenceSessions().then((res) => {
        if (res.ok) setSessions(res.data.sessions);
      });
    }
    wasOpenRef.current = open;

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        checkIdleRollover();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [open, businessId]);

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

  const contextTag = useMemo(
    () => contextLabel(uiContext.pathname, businessName),
    [uiContext.pathname, businessName],
  );

  const rolledOverSummary = useMemo(
    () => (rolledOverId ? sessions.find((s) => s.id === rolledOverId) ?? null : null),
    [rolledOverId, sessions],
  );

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
    cancelSpeechReply();
    setBusy(false);
    setStreamState(null);
    setSessionId(null);
    setMessages([]);
    setRolledOverId(null);
    setError(null);
    setView("chat");
    const now = Date.now();
    lastActivityRef.current = now;
    writeSessionState(businessId, { sessionId: null, lastActiveAt: now });
  }

  async function pickSession(id: string) {
    abortRef.current?.abort();
    abortRef.current = null;
    cancelSpeechReply();
    setBusy(false);
    setStreamState(null);
    setError(null);

    if (!id) {
      startNewChat();
      return;
    }

    const res = await getIntelligenceSession(id);
    if (res.ok) {
      const now = Date.now();
      lastActivityRef.current = now;
      setSessionId(res.data.session.id);
      setMessages(res.data.messages);
      setRolledOverId(null);
      setView("chat");
      writeSessionState(businessId, { sessionId: res.data.session.id, lastActiveAt: now });
    }
  }

  async function removeSession(id: string) {
    const res = await deleteIntelligenceSession(id);
    if (!res.ok) return;
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (rolledOverId === id) setRolledOverId(null);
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
    cancelSpeechReply();

    const now = Date.now();
    lastActivityRef.current = now;
    setRolledOverId(null);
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
            const key = JSON.stringify(ev.action);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId && !m.uiActions.some((a) => JSON.stringify(a) === key)
                  ? { ...m, uiActions: [...m.uiActions, ev.action] }
                  : m,
              ),
            );
            if (!executedDuringStream.has(key)) {
              executedDuringStream.add(key);
              void onExecuteUiActions([ev.action]);
            }
            return;
          }

          if (ev.type === "done") {
            donePayload = ev;
            const doneAt = Date.now();
            lastActivityRef.current = doneAt;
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
    const remainingActions = done.uiActions.filter(
      (act) => !executedDuringStream.has(JSON.stringify(act)),
    );
    if (remainingActions.length > 0) {
      await onExecuteUiActions(remainingActions);
    }
    if (mountedRef.current && voiceRepliesRef.current) {
      speakReply(done.reply);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    stopVoiceInput({ abort: true });
    void send(input);
  }

  const onLinkNavigate = isDesktop ? undefined : onClose;

  if (!rendered && !open) return null;

  return (
    <>
      {!isDesktop && (
        <div
          className="intel-scrim"
          data-state={dockState}
          aria-hidden="true"
          onClick={onClose}
        />
      )}

      <aside
        ref={dockRef}
        className="intel-dock"
        data-state={dockState}
        data-mode={isDesktop ? "docked" : "overlay"}
        aria-label="Tavelle Intelligence"
        aria-hidden={!open}
      >
        <div className="slideover__panel">
          <div className="slideover__head intel-dock__head">
            <div className="intel-dock__brand">
              {view === "history" ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setView("chat")}
                >
                  <Icon name="chevronLeftSm" />
                  Chat
                </button>
              ) : (
                <>
                  <Icon name="spark" className="intel-dock__spark" />
                  <h2 className="slideover__title">Tavelle</h2>
                </>
              )}
            </div>

            <div className="intel-dock__tools">
              {speechSynthesisSupported && (
                <button
                  type="button"
                  className={voiceReplies ? "icon-btn intel-dock__tool--on" : "icon-btn"}
                  aria-pressed={voiceReplies}
                  title="Read replies aloud"
                  aria-label={voiceReplies ? "Mute voice replies" : "Read replies aloud"}
                  onClick={() => {
                    setVoiceReplies((prev) => {
                      const next = !prev;
                      if (!next) cancelSpeechReply();
                      return next;
                    });
                  }}
                >
                  <SpeakerIcon active={voiceReplies} />
                </button>
              )}
              <button
                type="button"
                className={view === "history" ? "btn btn--ghost btn--sm intel-dock__tool--on" : "btn btn--ghost btn--sm"}
                aria-pressed={view === "history"}
                title="Past chats"
                onClick={() => {
                  setView((v) => (v === "history" ? "chat" : "history"));
                  void listIntelligenceSessions().then((res) => {
                    if (res.ok) setSessions(res.data.sessions);
                  });
                }}
              >
                <Icon name="history" />
                <span>Past</span>
                {sessions.length > 0 && <span className="intel-dock__badge">{sessions.length}</span>}
              </button>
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
                onClick={onClose}
                aria-label="Close Tavelle Intelligence"
              >
                <Icon name="close" />
              </button>
            </div>
          </div>

          <div className="slideover__body intel-dock__body">
            {view === "history" ? (
              <div className="intel-hist">
                <label className="search intel-hist__search">
                  <Icon name="search" />
                  <span className="visually-hidden">Search past chats</span>
                  <input
                    type="search"
                    value={historyQuery}
                    onChange={(e) => setHistoryQuery(e.target.value)}
                    placeholder="Search past chats…"
                  />
                </label>

                <div className="intel-hist__scroll">
                  {groupedHistory.length === 0 ? (
                    <p className="intel__lead">
                      {sessions.length === 0
                        ? "No past chats yet. Ask a question and your conversations will live here."
                        : "No past chats match that search."}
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
                                      {s.title}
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
              </div>
            ) : (
              <div className="intel">
                <div className="intel__bar">
                  <span className="intel__ctx" title={uiContext.pathname}>
                    <Icon name="spark" />
                    <span>{contextTag}</span>
                  </span>
                  {isDesktop && <span className="intel__mode-pill">Docked</span>}
                </div>

                {rolledOverId && messages.length === 0 && (
                  <div className="intel__rollover" role="status">
                    <span className="intel__rollover-text">
                      Idle chat archived to Past{rolledOverSummary ? `: ${rolledOverSummary.title}` : ""}
                    </span>
                    <div className="intel__rollover-actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => void pickSession(rolledOverId)}
                      >
                        Resume
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Dismiss"
                        onClick={() => setRolledOverId(null)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="intel__stream">
                  {restoring && messages.length === 0 ? (
                    <div className="intel__empty">
                      <span className="skeleton" style={{ width: "70%" }} />
                      <span className="skeleton" style={{ width: "45%" }} />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="intel__empty">
                      <p className="intel__lead">
                        Ask anything across {businessName}’s customers, pipeline, projects, docs, or finances — or tell me what to open beside you.
                      </p>
                      <div className="intel__prompts">
                        {STARTER_PROMPTS.map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            className="intel__prompt"
                            disabled={busy}
                            onClick={() => void send(prompt)}
                          >
                            {prompt}
                          </button>
                        ))}
                        {uiContext.pathname.startsWith("/app/customers/") && (
                          <button
                            type="button"
                            className="intel__prompt"
                            disabled={busy}
                            onClick={() =>
                              void send("Give me a full briefing on this customer and what needs attention.")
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
                            className={m.role === "user" ? "intel__msg intel__msg--user" : "intel__msg"}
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
                                  {m.uiActions.map((act, idx) => (
                                    <button
                                      key={idx}
                                      type="button"
                                      className="btn btn--ghost btn--sm"
                                      onClick={() => void onExecuteUiActions([act])}
                                    >
                                      <Icon name="chevronRight" />
                                      {uiActionLabel(act)}
                                    </button>
                                  ))}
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
                      title="Attach screenshot, business card photo, or PDF"
                      aria-label="Attach image or PDF"
                      disabled={busy}
                      onClick={() => fileRef.current?.click()}
                    >
                      <Icon name="upload" />
                    </button>
                    {speechRecognitionCtor && (
                      <button
                        type="button"
                        className={listening ? "icon-btn intel__mic-btn--active" : "icon-btn"}
                        aria-pressed={listening}
                        title={listening ? "Stop listening" : "Speak to Tavelle"}
                        aria-label={listening ? "Stop voice input" : "Start voice input"}
                        disabled={busy}
                        onClick={toggleVoiceInput}
                      >
                        <MicIcon />
                      </button>
                    )}
                    <input
                      ref={inputRef}
                      type="text"
                      className="intel__input"
                      value={input}
                      placeholder="Ask Tavelle anything or say 'open…'"
                      disabled={busy}
                      onChange={(e) => setInput(e.target.value)}
                    />
                    {busy ? (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => abortRef.current?.abort()}
                      >
                        Stop
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="btn btn--primary btn--sm"
                        disabled={!input.trim()}
                      >
                        Ask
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
