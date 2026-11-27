import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { REQUEST_STATUS_LABEL, type MessageAboutKind, type PortalMessage } from "@tavelle/contracts";
import { Icon, formatBytes } from "./ui";

/**
 * The conversation between a business and a customer, as both of them see it.
 * The thread and the message box are shared; each side passes in who is
 * reading, where files download from, and what it can do with a message.
 */

export type About = { kind: MessageAboutKind; id: string; label: string };
export type Draft = { body: string; fileId?: string; about?: { kind: MessageAboutKind; id: string }; asRequest?: boolean };

/** Something that isn't a message but belongs in the thread, such as a posted update. */
export type ThreadNote = { id: string; body: string; createdAt: string; label: string };

const TIME = new Intl.DateTimeFormat("en-AU", { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-AU", { weekday: "long", day: "numeric", month: "long" });
const DAY_YEAR = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", year: "numeric" });

function dayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  if (dayKey(iso) === dayKey(now.toISOString())) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return "Yesterday";
  return (d.getFullYear() === now.getFullYear() ? DAY : DAY_YEAR).format(d);
}

type Item =
  | { type: "message"; at: string; message: PortalMessage }
  | { type: "note"; at: string; note: ThreadNote };

export function Thread<M extends PortalMessage>({
  messages,
  notes = [],
  viewer,
  staffName,
  fileHref,
  empty,
  actions,
}: {
  messages: M[];
  notes?: ThreadNote[];
  /** Whose side of the conversation sits on the right. */
  viewer: "customer" | "staff";
  /** What to call the business when a message of theirs carries no person's name. */
  staffName: string;
  /** Where a file downloads from. Left out, file names show without a link. */
  fileHref?: (fileId: string) => string;
  empty: ReactNode;
  /** What the reader can do with one message, shown under it. */
  actions?: (message: M) => ReactNode;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const count = messages.length + notes.length;

  // A conversation is read from the bottom: open there, and follow new messages.
  useEffect(() => {
    const box = boxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [count]);

  const items: Item[] = [
    ...messages.map((message) => ({ type: "message" as const, at: message.createdAt, message })),
    ...notes.map((note) => ({ type: "note" as const, at: note.createdAt, note })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  if (items.length === 0) return <div className="thread thread--empty">{empty}</div>;

  let lastDay = "";
  return (
    <div className="thread" ref={boxRef} role="log" aria-label="Conversation" tabIndex={0}>
      {items.map((item) => {
        const newDay = dayKey(item.at) !== lastDay;
        lastDay = dayKey(item.at);
        const mine = item.type === "message" && item.message.from === viewer;
        const m = item.type === "message" ? (item.message as M) : null;
        return (
          <div key={item.type === "message" ? item.message.id : `note-${item.note.id}`} className="thread__group">
            {newDay && <p className="thread__day">{dayLabel(item.at)}</p>}
            <div className={mine ? "msg msg--mine" : "msg"}>
              <p className="msg__meta">
                <span className="msg__who">
                  {item.type === "note"
                    ? item.note.label
                    : item.message.authorName || (item.message.from === "staff" ? staffName : "Customer")}
                </span>
                <time className="num" dateTime={item.at}>
                  {TIME.format(new Date(item.at))}
                </time>
              </p>
              <div className={item.type === "note" ? "msg__bubble msg__bubble--note" : "msg__bubble"}>
                {m?.about && <span className="msg__about">About: {m.about.label}</span>}
                {item.type === "note" ? (
                  <p className="msg__body">{item.note.body}</p>
                ) : (
                  item.message.body && <p className="msg__body">{item.message.body}</p>
                )}
                {m?.file &&
                  (fileHref ? (
                    <a className="msg__file" href={fileHref(m.file.id)}>
                      <Icon name="file" />
                      <span className="msg__file-name">{m.file.name}</span>
                      <span className="num">{formatBytes(m.file.size)}</span>
                    </a>
                  ) : (
                    <span className="msg__file">
                      <Icon name="file" />
                      <span className="msg__file-name">{m.file.name}</span>
                      <span className="num">{formatBytes(m.file.size)}</span>
                    </span>
                  ))}
              </div>
              {m?.requestStatus && (
                <p className={`msg__request msg__request--${m.requestStatus}`}>
                  Change request · {REQUEST_STATUS_LABEL[m.requestStatus]}
                </p>
              )}
              {m && actions && <div className="msg__actions">{actions(m)}</div>}
            </div>
          </div>
        );
      })}
      <div ref={endRef} />
    </div>
  );
}

/** The box a message is written in: words, one file, and what it is about. */
export function Composer({
  onSend,
  upload,
  about,
  onClearAbout,
  allowRequest,
  disabled,
  placeholder,
  sendLabel = "Send",
}: {
  /** Resolves to an error message, or nothing when the message went. */
  onSend: (draft: Draft) => Promise<string | void>;
  /** Stores a file and gives back its id. Left out, files can't be attached. */
  upload?: (file: File) => Promise<{ id: string } | { error: string }>;
  about?: About | null;
  onClearAbout?: () => void;
  /** Offer the "this is a change I want made" tick. */
  allowRequest?: boolean;
  disabled?: boolean;
  placeholder: string;
  sendLabel?: string;
}) {
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [asRequest, setAsRequest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Coming here to ask about something specific: the cursor goes straight to the box.
  useEffect(() => {
    if (about) textRef.current?.focus();
  }, [about]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (busy || disabled || (!text && !file)) return;
    setBusy(true);
    setError(null);
    let fileId: string | undefined;
    if (file && upload) {
      const stored = await upload(file);
      if ("error" in stored) {
        setBusy(false);
        return setError(`${file.name} wasn’t attached. ${stored.error}`);
      }
      fileId = stored.id;
    }
    const problem = await onSend({
      body: text,
      fileId,
      about: about ? { kind: about.kind, id: about.id } : undefined,
      asRequest: allowRequest && asRequest ? true : undefined,
    });
    setBusy(false);
    if (problem) return setError(problem);
    setBody("");
    setFile(null);
    setAsRequest(false);
    if (fileRef.current) fileRef.current.value = "";
    onClearAbout?.();
  }

  return (
    <form className="composer composer--chat" onSubmit={(e) => void submit(e)}>
      {about && (
        <p className="composer__chip">
          <span>About: {about.label}</span>
          <button type="button" className="composer__chip-x" aria-label={`Not about ${about.label}`} onClick={onClearAbout}>
            <Icon name="close" />
          </button>
        </p>
      )}
      <label className="field">
        <span className="visually-hidden">Your message</span>
        <textarea
          ref={textRef}
          rows={2}
          maxLength={4000}
          value={body}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends on a keyboard; Shift+Enter makes a new line.
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              window.matchMedia("(pointer: fine)").matches
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </label>
      {file && (
        <p className="composer__chip">
          <Icon name="file" />
          <span className="composer__chip-name">{file.name}</span>
          <button
            type="button"
            className="composer__chip-x"
            aria-label={`Remove ${file.name}`}
            onClick={() => {
              setFile(null);
              if (fileRef.current) fileRef.current.value = "";
            }}
          >
            <Icon name="close" />
          </button>
        </p>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="composer__bar">
        {upload && (
          <>
            <input
              ref={fileRef}
              type="file"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={disabled || busy}
              onClick={() => fileRef.current?.click()}
            >
              <Icon name="upload" />
              {file ? "Change file" : "Attach a file"}
            </button>
          </>
        )}
        {allowRequest && (
          <label className="check composer__request">
            <input
              type="checkbox"
              checked={asRequest}
              disabled={disabled}
              onChange={(e) => setAsRequest(e.target.checked)}
            />
            <span>This is a change I’d like made</span>
          </label>
        )}
        <button
          type="submit"
          className="btn btn--primary composer__send"
          disabled={disabled || busy || (!body.trim() && !file)}
        >
          {busy ? "Sending…" : sendLabel}
        </button>
      </div>
    </form>
  );
}
