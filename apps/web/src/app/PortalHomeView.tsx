import { useRef, useState, type FormEvent } from "react";
import type { PortalHome } from "@tavelle/contracts";
import {
  completePortalStep,
  createPortalRequest,
  portalFileUrl,
  respondToSignoff,
  uploadPortalDocument,
  uploadPortalFile,
} from "../lib/api";
import { linkHost } from "./CustomerSignoffs";
import { StageTrack } from "./ProjectsPages";
import { formatDay } from "./SalesPages";
import { Icon, Progress, formatBytes, formatDateTime } from "./ui";

type Step = NonNullable<PortalHome["onboarding"]>["steps"][number];
type Approval = NonNullable<PortalHome["approvals"]>[number];

/**
 * What a customer sees. Rendered by the customer portal and by the staff
 * preview from the same data, so the two cannot drift apart.
 * With no `accessId` it is a read-only preview: actions are shown but disabled.
 */
export function PortalHomeView({
  home,
  accessId,
  onChanged,
}: {
  home: PortalHome;
  accessId?: string;
  onChanged?: () => void | Promise<void>;
}) {
  const live = Boolean(accessId);
  const business = home.business.name;
  const hasSteps = Boolean(home.onboarding && home.onboarding.total > 0);
  // The files card is there whenever files are switched on, so there is always somewhere to send one.
  const hasFiles = home.documents !== null;
  const hasPeople = Boolean(home.contacts && home.contacts.length > 0);
  const approvals = home.approvals ?? [];
  const waiting = approvals.filter((a) => a.status === "pending").length;
  const projects = home.projects ?? [];
  const hasMain =
    hasSteps ||
    projects.length > 0 ||
    approvals.length > 0 ||
    Boolean(home.updates) ||
    Boolean(home.requests);
  const hasRail = hasFiles || hasPeople;

  const people = hasPeople && home.contacts && (
    <section className="frame" aria-labelledby="portal-people">
      <div className="frame__head">
        <h2 id="portal-people" className="frame__title">
          People on your account
        </h2>
      </div>
      <ul className="contact-list">
        {home.contacts.map((ct, i) => (
          <li key={`${ct.name}-${i}`} className="contact">
            <div className="contact__main">
              <span className="contact__name">
                {ct.name}
                {ct.isPrimary && <span className="tag">Primary</span>}
              </span>
              <span className="contact__links contact__links--stacked">
                {ct.email && (
                  <span className="contact__link">
                    <Icon name="mail" />
                    {ct.email}
                  </span>
                )}
                {ct.phone && (
                  <span className="contact__link">
                    <Icon name="phone" />
                    {ct.phone}
                  </span>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );

  const files = home.documents && (
    <section className="frame" aria-labelledby="portal-docs">
      <div className="frame__head">
        <h2 id="portal-docs" className="frame__title">
          Files
        </h2>
      </div>
      {home.documents.length === 0 ? (
        <p className="portal-home__none">
          Nothing here yet. Files {business} shares with you, and files you send, appear here.
        </p>
      ) : (
        <ul className="filelist filelist--rows">
          {home.documents.map((f) => (
            <li key={f.id}>
              {accessId ? (
                <a className="filelist__link" href={portalFileUrl(accessId, f.id)}>
                  {f.name}
                </a>
              ) : (
                <span className="filelist__link">{f.name}</span>
              )}
              <span className="filelist__meta num">
                {f.from === "business" ? `From ${business}` : "Sent by you"} ·{" "}
                {formatBytes(f.size)} · {formatDateTime(f.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <SendFile accessId={accessId} onChanged={onChanged} business={business} />
    </section>
  );

  // Anything waiting on them comes first; once answered, it sits under the projects.
  const approvalsCard = approvals.length > 0 && (
    <section className="frame" aria-labelledby="portal-approvals">
      <div className="frame__head">
        <h2 id="portal-approvals" className="frame__title">
          For you to approve or sign
        </h2>
        {waiting > 0 && (
          <span className="tag signoff-status--pending">
            {waiting} waiting on you
          </span>
        )}
      </div>
      <ul className="requests">
        {approvals.map((a) => (
          <PortalApproval
            key={a.id}
            item={a}
            accessId={accessId}
            onChanged={onChanged}
            business={business}
          />
        ))}
      </ul>
    </section>
  );

  return (
    <div className="portal-home">
      <header className="portal-home__head">
        <h1 className="portal-home__title">{home.customer.name}</h1>
        <p className="portal-home__lede">Your account with {business}.</p>
      </header>

      {/* With nothing else in the main column, the welcome stands on its own. */}
      {home.welcome && !hasMain && <p className="portal-home__welcome">{home.welcome}</p>}

      <div
        className={
          hasMain && hasRail ? "portal-home__grid portal-home__grid--split" : "portal-home__grid"
        }
      >
        {hasMain && (
          <div className="portal-home__main">
            {home.welcome && <p className="portal-home__welcome">{home.welcome}</p>}
            {waiting > 0 && approvalsCard}

            {projects.map((p) => (
              <section key={p.id} className="frame" aria-label={p.name}>
                <div className="frame__head">
                  <h2 className="frame__title">{p.name}</h2>
                  <span
                    className={`tag project-status--${p.status}`}
                  >
                    {p.status === "done"
                      ? "Finished"
                      : p.status === "on_hold"
                        ? "On hold"
                        : "In progress"}
                  </span>
                </div>
                <div className="projectcard">
                  {p.summary && <p className="projectcard__summary">{p.summary}</p>}
                  <StageTrack stages={p.stages} />
                  {p.dueDate && p.status !== "done" && (
                    <p className="projectcard__due">Due {formatDay(p.dueDate)}</p>
                  )}
                </div>
              </section>
            ))}

            {waiting === 0 && approvalsCard}

            {hasSteps && home.onboarding && (
              <section className="frame" aria-labelledby="portal-steps">
                <div className="frame__head">
                  <h2 id="portal-steps" className="frame__title">
                    Getting set up
                  </h2>
                </div>
                <div className="portal-home__block">
                  <Progress
                    done={home.onboarding.done}
                    total={home.onboarding.total}
                    label="Progress"
                  />
                </div>
                <ul className="steps steps--ruled">
                  {home.onboarding.steps.map((s) => (
                    <PortalStep
                      key={s.id}
                      step={s}
                      accessId={accessId}
                      onChanged={onChanged}
                      business={business}
                    />
                  ))}
                </ul>
              </section>
            )}

            {home.updates && (
              <section className="frame" aria-labelledby="portal-updates">
                <div className="frame__head">
                  <h2 id="portal-updates" className="frame__title">
                    Updates from {business}
                  </h2>
                </div>
                {home.updates.length === 0 ? (
                  <div className="frame__state">
                    <p className="frame__state-title">No updates yet</p>
                    <p>Anything {business} shares with you will appear here.</p>
                  </div>
                ) : (
                  <ol className="timeline">
                    {home.updates.map((u) => (
                      <li key={u.id} className="timeline__item">
                        <time className="timeline__time num" dateTime={u.createdAt}>
                          {formatDateTime(u.createdAt)}
                        </time>
                        <p className="timeline__body">{u.body}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}

            {home.requests && (
              <section className="frame" aria-labelledby="portal-requests">
                <div className="frame__head">
                  <h2 id="portal-requests" className="frame__title">
                    Ask {business} for an update
                  </h2>
                </div>
                <div className="portal-home__block">
                  <RequestForm
                    accessId={accessId}
                    onChanged={onChanged}
                    live={live}
                    business={business}
                  />
                </div>
                {home.requests.length > 0 && (
                  <ul className="requests requests--ruled">
                    {home.requests.map((r) => (
                      <li key={r.id} className="request">
                        <div className="request__head">
                          <span className="request__who">{r.authorName}</span>
                          <time className="request__time num" dateTime={r.createdAt}>
                            {formatDateTime(r.createdAt)}
                          </time>
                          <span className={`tag request__status request__status--${r.status}`}>
                            {r.status === "open"
                              ? "Sent"
                              : r.status === "answered"
                                ? "Answered"
                                : "Closed"}
                          </span>
                        </div>
                        <p className="request__body">{r.body}</p>
                        {r.reply && (
                          <div className="request__reply">
                            <span className="request__reply-label">
                              {business} replied
                              {r.repliedAt ? ` · ${formatDateTime(r.repliedAt)}` : ""}
                            </span>
                            <p>{r.reply}</p>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}

        {hasRail && (
          <aside className="portal-home__rail" aria-label="Your account">
            {people}
            {files}
          </aside>
        )}
      </div>
    </div>
  );
}

function PortalStep({
  step,
  accessId,
  onChanged,
  business,
}: {
  step: Step;
  accessId?: string;
  onChanged?: () => void | Promise<void>;
  business: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const done = step.status === "done";
  const mine = step.assignee === "customer";

  async function complete() {
    if (!accessId) return;
    setBusy(true);
    setError(null);
    const res = await completePortalStep(accessId, step.id);
    setBusy(false);
    if (!res.ok) return setError(`That didn’t save. ${res.error}`);
    await onChanged?.();
  }

  async function upload(file: File | undefined) {
    if (!accessId || !file) return;
    setBusy(true);
    setError(null);
    const res = await uploadPortalFile(accessId, step.id, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) return setError(`${file.name} wasn’t uploaded. ${res.error}`);
    await onChanged?.();
  }

  return (
    <li className={done ? "step step--done" : "step"}>
      <span className={done ? "step__mark step__mark--done" : "step__mark"} aria-hidden="true">
        {done && <Icon name="check" />}
      </span>
      <div className="step__main">
        <span className="step__title">{step.title}</span>
        <span className="step__meta">
          <span className="step__who">
            {done ? "Done" : mine ? "For you to do" : `${business} is doing this`}
          </span>
        </span>
        {step.description && <p className="step__desc">{step.description}</p>}
        {step.files.length > 0 && (
          <ul className="filelist">
            {step.files.map((f) => (
              <li key={f.id}>
                {accessId ? (
                  <a className="filelist__link" href={portalFileUrl(accessId, f.id)}>
                    {f.name}
                  </a>
                ) : (
                  <span className="filelist__link">{f.name}</span>
                )}
                <span className="filelist__meta num">{formatBytes(f.size)}</span>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
      </div>
      {mine && (
        <div className="step__actions">
          {step.kind === "check" && !done && (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={!accessId || busy}
              onClick={() => void complete()}
            >
              {busy ? "Saving…" : "Mark as done"}
            </button>
          )}
          {step.kind === "upload" && (
            <>
              <input
                ref={fileRef}
                type="file"
                className="visually-hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => void upload(e.target.files?.[0])}
              />
              <button
                type="button"
                className={done ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm"}
                disabled={!accessId || busy}
                onClick={() => fileRef.current?.click()}
              >
                {busy ? "Uploading…" : done ? "Upload another file" : "Upload file"}
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function RequestForm({
  accessId,
  onChanged,
  live,
  business,
}: {
  accessId?: string;
  onChanged?: () => void | Promise<void>;
  live: boolean;
  business: string;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!accessId || !body.trim()) return;
    setBusy(true);
    setError(null);
    setSent(false);
    const res = await createPortalRequest(accessId, body.trim());
    setBusy(false);
    if (!res.ok) return setError(`Your request wasn’t sent. ${res.error}`);
    setBody("");
    setSent(true);
    await onChanged?.();
  }

  return (
    <form className="composer" onSubmit={(e) => void onSubmit(e)}>
      <label className="field">
        <span className="field__label">Your request</span>
        <textarea
          rows={2}
          maxLength={2000}
          value={body}
          disabled={!live}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Where are things up to? Anything you need from us?"
        />
      </label>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      {sent && (
        <p className="form__ok" role="status">
          Request sent. {business}’s reply will appear below.
        </p>
      )}
      <div className="composer__actions">
        <button type="submit" className="btn btn--primary" disabled={!live || busy || !body.trim()}>
          {busy ? "Sending…" : "Send request"}
        </button>
      </div>
    </form>
  );
}

/** One thing to approve or sign, with the customer's answer once given. */
function PortalApproval({
  item,
  accessId,
  onChanged,
  business,
}: {
  item: Approval;
  accessId?: string;
  onChanged?: () => void | Promise<void>;
  business: string;
}) {
  const signing = item.kind === "signature";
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

  return (
    <li className="request">
      <div className="request__head">
        <span className="request__who">{item.title}</span>
        <time className="request__time num" dateTime={item.createdAt}>
          {formatDateTime(item.createdAt)}
        </time>
        <span className={`tag request__status signoff-status--${item.status}`}>
          {item.status === "pending"
            ? signing
              ? "To sign"
              : "To approve"
            : item.status === "approved"
              ? signing
                ? "Signed"
                : "Approved"
              : "Changes requested"}
        </span>
      </div>
      {item.body && <p className="request__body">{item.body}</p>}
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
            {signing ? "Signed" : "Approved"} by {item.respondedByName}
            {item.respondedAt ? ` · ${formatDateTime(item.respondedAt)}` : ""}
          </span>
          {signing && <p>Signed as “{item.signedName}”</p>}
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

      {item.status === "pending" && mode === "answer" && signing && (
        <form className="signoff__sign" onSubmit={onSign}>
          <label className="field">
            <span className="field__label">Type your full name to sign</span>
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
            <span>I have read “{item.title}” and I agree to it.</span>
          </label>
          <div className="request__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!accessId || busy || name.trim().length < 2 || !agree}
            >
              {busy ? "Signing…" : "Sign and accept"}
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
    </li>
  );
}

/** Send the business a file at any time, outside the checklist. */
function SendFile({
  accessId,
  onChanged,
  business,
}: {
  accessId?: string;
  onChanged?: () => void | Promise<void>;
  business: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!accessId || !file) return;
    setBusy(true);
    setError(null);
    const res = await uploadPortalDocument(accessId, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) return setError(`${file.name} wasn’t sent. ${res.error}`);
    await onChanged?.();
  }

  return (
    <div className="portal-home__send">
      <input
        ref={fileRef}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void upload(e.target.files?.[0])}
      />
      <button
        type="button"
        className="btn btn--ghost btn--block"
        disabled={!accessId || busy}
        onClick={() => fileRef.current?.click()}
      >
        {busy ? "Sending…" : `Send ${business} a file`}
      </button>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
