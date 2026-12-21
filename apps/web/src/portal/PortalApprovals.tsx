import { useState, type FormEvent } from "react";
import { formatAud } from "@tavelle/contracts";
import type { About } from "../app/Conversation";
import { QuoteLines } from "../components/QuoteLines";
import { linkHost, quoteDay } from "../lib/dates";
import { Icon, formatDateTime } from "../app/ui";
import { portalFileUrl, portalFileViewUrl, respondToSignoff } from "../lib/api";
import { AgreementSigningView } from "./AgreementSigningView";
import { ASK, shortDate, type PortalApprovalItem, type Refresh } from "./shared";

/** Something to approve or sign, as one line that opens to show it in full. */
export function NeedApproval({
  item,
  open,
  onToggle,
  accessId,
  onChanged,
  business,
  onAsk,
}: {
  item: PortalApprovalItem;
  open: boolean;
  onToggle: () => void;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
  onAsk?: (subject: About) => void;
}) {
  const signing = item.kind === "signature";
  const bodyId = `need-${item.id}`;
  return (
    <li className={open ? "need need--open" : "need"}>
      <div className="need__row">
        <span className="need__stack">
          <span className="need__title">{item.title}</span>
          <span className="need__sub">
            {item.quote
              ? `Quote · ${formatAud(item.quote.totalCents)}${
                  item.quote.validUntil
                    ? item.quote.expired
                      ? " · ran out"
                      : ` · valid until ${quoteDay(item.quote.validUntil)}`
                    : ""
                }`
              : `${ASK[item.kind].todo}${item.version > 1 ? ` · version ${item.version}` : ""} · sent ${shortDate(item.createdAt)}`}
          </span>
        </span>
        <button
          type="button"
          className={open ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm"}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          {open ? "Close" : item.kind === "quote" ? "Review quote" : signing ? "Review and sign" : "Review"}
        </button>
      </div>
      {open && (
        <div className="need__body" id={bodyId}>
          <ApprovalDetail
            item={item}
            accessId={accessId}
            onChanged={onChanged}
            business={business}
            onAsk={onAsk}
          />
        </div>
      )}
    </li>
  );
}

/** One thing to approve or sign, with the customer's answer once given. */
export function PortalApproval({
  item,
  accessId,
  onChanged,
  business,
}: {
  item: PortalApprovalItem;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  return (
    <li className="request">
      <div className="request__head">
        <span className="request__who">{item.title}</span>
        {item.version > 1 && <span className="tag">Version {item.version}</span>}
        <time className="request__time num" dateTime={item.createdAt}>
          {formatDateTime(item.createdAt)}
        </time>
        <span className={`tag request__status signoff-status--${item.status}`}>
          {item.status === "pending"
            ? ASK[item.kind].todo
            : item.status === "approved"
              ? ASK[item.kind].done
              : "Changes requested"}
        </span>
      </div>
      <ApprovalDetail item={item} accessId={accessId} onChanged={onChanged} business={business} />
    </li>
  );
}

/** What is being approved or signed, the answer once given, and the way to answer. */
export function ApprovalDetail({
  item,
  accessId,
  onChanged,
  business,
  onAsk,
}: {
  item: PortalApprovalItem;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
  /** Lets them ask a question about this before answering it. */
  onAsk?: (subject: About) => void;
}) {
  // A signature and a quote are both commitments: each takes a typed name and a tick.
  const signing = item.kind !== "approval";
  const quoting = item.kind === "quote";
  const expired = Boolean(item.quote?.expired);
  const [mode, setMode] = useState<"answer" | "changes">("answer");
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(input: Parameters<typeof respondToSignoff>[2]) {
    if (!accessId) return;
    setBusy(true);
    setError(null);
    const res = await respondToSignoff(accessId, item.id, input);
    setBusy(false);
    if (!res.ok) return setError(`That didn’t go through. ${res.error}`);
    await onChanged?.();
  }

  function onSign(e: FormEvent) {
    e.preventDefault();
    void send({ decision: "approve", signedName: name.trim(), agree });
  }

  function onChanges(e: FormEvent) {
    e.preventDefault();
    void send({ decision: "changes", note: note.trim() });
  }

  // Structured agreements use the interactive reader + business details + drawn signature pad.
  if (item.agreement) {
    return (
      <AgreementSigningView
        agreement={item.agreement}
        status={item.status}
        businessName={business}
        respondedByName={item.respondedByName}
        respondedAt={item.respondedAt}
        responseNote={item.responseNote}
        signedName={item.signedName}
        fileName={item.file?.name ?? null}
        downloadUrl={item.file && accessId ? portalFileUrl(accessId, item.file.id) : null}
        previewUrl={item.file && accessId ? portalFileViewUrl(accessId, item.file.id) : null}
        readOnly={!accessId}
        onSubmit={async (input) => {
          if (!accessId) return "Preview mode is read-only.";
          const res = await respondToSignoff(accessId, item.id, input);
          if (!res.ok) return `That didn’t go through. ${res.error}`;
          await onChanged?.();
          return null;
        }}
        onAsk={
          onAsk
            ? () => onAsk({ kind: "signoff", id: item.id, label: item.title })
            : undefined
        }
      />
    );
  }

  return (
    <>
      {item.body && <p className="request__body">{item.body}</p>}
      {item.quote && <QuoteLines quote={item.quote} />}
      {(item.linkUrl || item.file) && (
        <div className="signoff__attached">
          {item.linkUrl && (
            <a
              className="contact__link"
              href={item.linkUrl}
              target="_blank"
              rel="noreferrer noopener"
            >
              <Icon name="chevronRight" />
              Open {linkHost(item.linkUrl)}
            </a>
          )}
          {item.file &&
            (accessId ? (
              <a className="filelist__link" href={portalFileUrl(accessId, item.file.id)}>
                {item.file.name}
              </a>
            ) : (
              <span className="filelist__link">{item.file.name}</span>
            ))}
        </div>
      )}

      {item.status === "approved" && (
        <div className="request__reply">
          <span className="request__reply-label">
            {ASK[item.kind].done} by {item.respondedByName}
            {item.respondedAt ? ` · ${formatDateTime(item.respondedAt)}` : ""}
          </span>
          {signing && (
            <p>
              {quoting ? "Accepted" : "Signed"} as “{item.signedName}”
            </p>
          )}
        </div>
      )}
      {item.status === "changes_requested" && (
        <div className="request__reply">
          <span className="request__reply-label">
            {item.respondedByName} asked for changes
            {item.respondedAt ? ` · ${formatDateTime(item.respondedAt)}` : ""}
          </span>
          <p>{item.responseNote}</p>
          <p className="signoff__evidence">{business} will send a new version.</p>
        </div>
      )}

      {item.status === "pending" && mode === "answer" && expired && (
        <div className="request__reply">
          <p>
            This quote has run out, so it can’t be accepted as it is. Ask {business} for a new one.
          </p>
        </div>
      )}
      {item.status === "pending" && mode === "answer" && signing && !expired && (
        <form className="signoff__sign" onSubmit={onSign}>
          <label className="field">
            <span className="field__label">
              Type your full name to {quoting ? "accept" : "sign"}
            </span>
            <input
              type="text"
              required
              minLength={2}
              maxLength={200}
              autoComplete="name"
              disabled={!accessId}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              required
              disabled={!accessId}
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
            />
            <span>
              {quoting
                ? `I accept this quote from ${business}${
                    item.quote ? ` for ${formatAud(item.quote.totalCents)}` : ""
                  }.`
                : `I have read “${item.title}” and I agree to it.`}
            </span>
          </label>
          <div className="request__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!accessId || busy || name.trim().length < 2 || !agree}
            >
              {busy ? (quoting ? "Accepting…" : "Signing…") : quoting ? "Accept quote" : "Sign and accept"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={!accessId || busy}
              onClick={() => setMode("changes")}
            >
              Ask for changes
            </button>
          </div>
        </form>
      )}
      {item.status === "pending" && mode === "answer" && !signing && (
        <div className="request__actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={!accessId || busy}
            onClick={() => void send({ decision: "approve" })}
          >
            {busy ? "Approving…" : "Approve"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={!accessId || busy}
            onClick={() => setMode("changes")}
          >
            Ask for changes
          </button>
        </div>
      )}
      {item.status === "pending" && mode === "changes" && (
        <form className="request__form" onSubmit={onChanges}>
          <label className="field">
            <span className="field__label">What would you like changed?</span>
            <textarea
              rows={3}
              required
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="request__actions">
            <button type="submit" className="btn btn--primary" disabled={busy || !note.trim()}>
              {busy ? "Sending…" : "Send to " + business}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => setMode("answer")}
            >
              Back
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      {onAsk && item.status === "pending" && mode === "answer" && (
        <button
          type="button"
          className="btn btn--ghost btn--sm request__ask"
          onClick={() => onAsk({ kind: "signoff", id: item.id, label: item.title })}
        >
          <Icon name="message" />
          Ask a question first
        </button>
      )}
    </>
  );
}
