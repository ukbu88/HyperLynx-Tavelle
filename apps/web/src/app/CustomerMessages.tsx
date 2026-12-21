import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  REQUEST_STATUS_LABEL,
  unansweredCount,
  type Message,
  type MessageLinkKind,
  type MessageRequestStatus,
} from "@tavelle/contracts";
import {
  listMessages,
  sendMessage,
  setMessageRequest,
  staffFileUrl,
  turnMessageInto,
  uploadCustomerFile,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Composer, Thread } from "./Conversation";

const STATUSES: MessageRequestStatus[] = ["open", "in_progress", "done"];

/**
 * The conversation with one customer, from the business's side. Besides
 * replying, a message can be tracked as a change request or turned into an
 * opportunity or a project that keeps a way back to it.
 */
export function MessagesTab({
  customerId,
  customerName,
  onUnanswered,
}: {
  customerId: string;
  customerName: string;
  onUnanswered: (n: number) => void;
}) {
  const { notify, activeBusiness, activeOrg } = useWorkspace();
  // Viewers read the conversation; the server refuses anything more from them.
  const canWrite = activeOrg.role !== "viewer";
  const hasSales = activeBusiness.modules.includes("sales");
  const hasProjects = activeBusiness.modules.includes("projects");
  const hasTasks = activeBusiness.modules.includes("tasks");
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const chatRef = useRef<HTMLElement>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setError(null);
      const res = await listMessages(customerId);
      if (!res.ok) {
        if (!silent) setError(res.error);
        return;
      }
      setMessages(res.data.messages);
      onUnanswered(unansweredCount(res.data.messages));
    },
    [customerId, onUnanswered],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the thread in sync while open (10s background poll + refresh on tab focus).
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  /** Swap one message for its newer self without reloading the thread. */
  const replace = (next: Message) =>
    setMessages((list) => (list ?? []).map((m) => (m.id === next.id ? next : m)));

  async function setRequest(m: Message, status: MessageRequestStatus | null) {
    setBusyId(m.id);
    const res = await setMessageRequest(m.id, status);
    setBusyId(null);
    if (!res.ok) return notify(`That didn’t save. ${res.error}`, "error");
    replace(res.data.message);
    if (status) notify(`${customerName} now sees this as “${REQUEST_STATUS_LABEL[status]}”`);
  }

  async function turnInto(m: Message, kind: MessageLinkKind) {
    setBusyId(m.id);
    const res = await turnMessageInto(m.id, kind);
    setBusyId(null);
    if (!res.ok) {
      return notify(`The ${kind} wasn’t created. ${res.error}`, "error");
    }
    replace(res.data.message);
    notify(
      kind === "opportunity"
        ? "Opportunity added to the pipeline"
        : kind === "task"
          ? "Task added for you"
          : "Project created, hidden from the customer for now",
    );
  }

  // What the conversation has touched on, so a long thread can be narrowed to one subject.
  const subjects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of messages ?? []) {
      if (m.about) seen.set(`${m.about.kind}:${m.about.id}`, m.about.label);
    }
    return [...seen].map(([key, label]) => ({ key, label }));
  }, [messages]);
  const shown = (messages ?? []).filter((m) => {
    if (filter === "all") return true;
    if (filter === "requests") return m.requestStatus !== null;
    return m.about ? `${m.about.kind}:${m.about.id}` === filter : false;
  });
  const sortedShown = useMemo(
    () =>
      [...shown].sort((a, b) =>
        a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
      ),
    [shown],
  );
  const hasRequests = (messages ?? []).some((m) => m.requestStatus !== null);

  // Thread renders `.msg` rows internally in createdAt order without a row-attr hook;
  // tag each rendered `.msg` with `data-intel-focus="message:<id>"` so focus actions land on it.
  useEffect(() => {
    const root = chatRef.current;
    if (!root) return;
    const nodes = root.querySelectorAll<HTMLElement>(".thread__group > .msg");
    nodes.forEach((node, index) => {
      const msg = sortedShown[index];
      if (msg) node.setAttribute("data-intel-focus", `message:${msg.id}`);
      else node.removeAttribute("data-intel-focus");
    });
  }, [sortedShown]);

  return (
    <div className="stack">
      {(subjects.length > 0 || hasRequests) && (
        <div className="section-bar">
          <label className="inline-select">
            <span className="inline-select__label">Show</span>
            <select className="select-inline" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">Everything</option>
              {hasRequests && <option value="requests">Change requests</option>}
              {subjects.map((s) => (
                <option key={s.key} value={s.key}>
                  About: {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <section ref={chatRef} className="frame chat" aria-label={`Conversation with ${customerName}`}>
        {error && (
          <div className="frame__state">
            <p>The conversation didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {messages === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {messages !== null && (
          <>
            <Thread
              messages={shown}
              viewer="staff"
              staffName={activeBusiness.name}
              fileHref={staffFileUrl}
              empty={
                filter === "all" ? (
                  <>
                    <p className="thread__empty-title">Nothing said yet</p>
                    <p>Write to {customerName} below. It appears in their portal straight away.</p>
                  </>
                ) : (
                  <p>Nothing in the conversation matches that.</p>
                )
              }
              actions={
                canWrite
                  ? (m) => (
                      <MessageActions
                        message={m}
                        busy={busyId === m.id}
                        customerId={customerId}
                        hasSales={hasSales}
                        hasProjects={hasProjects}
                        hasTasks={hasTasks}
                        onRequest={(status) => void setRequest(m, status)}
                        onTurnInto={(kind) => void turnInto(m, kind)}
                      />
                    )
                  : undefined
              }
            />
            {canWrite && (
              <Composer
                placeholder={`Write to ${customerName}`}
                upload={async (file) => {
                  // A file sent in the conversation is one the customer can see.
                  const res = await uploadCustomerFile(customerId, file, true);
                  return res.ok ? { id: res.data.file.id } : { error: res.error };
                }}
                onSend={async (draft) => {
                  const res = await sendMessage(customerId, draft);
                  if (!res.ok) return `Your message wasn’t sent. ${res.error}`;
                  await load();
                }}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** What the business can do with one message. Only the customer's messages become work. */
function MessageActions({
  message,
  busy,
  customerId,
  hasSales,
  hasProjects,
  hasTasks,
  onRequest,
  onTurnInto,
}: {
  message: Message;
  busy: boolean;
  customerId: string;
  hasSales: boolean;
  hasProjects: boolean;
  hasTasks: boolean;
  onRequest: (status: MessageRequestStatus | null) => void;
  onTurnInto: (kind: MessageLinkKind) => void;
}) {
  if (message.from !== "customer") return null;
  return (
    <>
      {message.requestStatus ? (
        <label className="inline-select msg__status">
          <span className="visually-hidden">Change request status</span>
          <select
            className="select-inline select-inline--sm"
            value={message.requestStatus}
            disabled={busy}
            onChange={(e) =>
              onRequest(e.target.value === "none" ? null : (e.target.value as MessageRequestStatus))
            }
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {REQUEST_STATUS_LABEL[s]}
              </option>
            ))}
            <option value="none">Not a change request</option>
          </select>
        </label>
      ) : (
        <button type="button" className="link-btn link-btn--sm" disabled={busy} onClick={() => onRequest("open")}>
          Track as a change request
        </button>
      )}
      {message.linked ? (
        <Link
          className="link-btn link-btn--sm"
          to={
            message.linked.kind === "opportunity"
              ? `/app/customers/${customerId}?tab=sales`
              : message.linked.kind === "task"
                ? `/app/tasks?who=all&task=${message.linked.id}`
                : `/app/customers/${customerId}?tab=onboarding&show=projects`
          }
        >
          {message.linked.kind === "opportunity"
            ? "Open the opportunity"
            : message.linked.kind === "task"
              ? "Open the task"
              : "Open the project"}
        </Link>
      ) : (
        <>
          {hasTasks && (
            <button type="button" className="link-btn link-btn--sm" disabled={busy} onClick={() => onTurnInto("task")}>
              Make a task
            </button>
          )}
          {hasSales && (
            <button type="button" className="link-btn link-btn--sm" disabled={busy} onClick={() => onTurnInto("opportunity")}>
              Make an opportunity
            </button>
          )}
          {hasProjects && (
            <button type="button" className="link-btn link-btn--sm" disabled={busy} onClick={() => onTurnInto("project")}>
              Make a project
            </button>
          )}
        </>
      )}
    </>
  );
}
