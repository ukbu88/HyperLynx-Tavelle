import { useRef, useState, type FormEvent } from "react";
import type { PortalHome } from "@tavelle/contracts";
import {
  completePortalStep,
  createPortalRequest,
  portalFileUrl,
  uploadPortalFile,
} from "../lib/api";
import { Icon, Progress, formatBytes, formatDateTime } from "./ui";

type Step = NonNullable<PortalHome["onboarding"]>["steps"][number];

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

  return (
    <div className="portal-home">
      <header className="portal-home__head">
        <h1 className="portal-home__title">{home.customer.name}</h1>
        <p className="portal-home__lede">Your account with {business}.</p>
        {home.welcome && <p className="portal-home__welcome">{home.welcome}</p>}
      </header>

      {home.onboarding && home.onboarding.total > 0 && (
        <section className="portal-section" aria-labelledby="portal-steps">
          <h2 id="portal-steps" className="portal-section__title">
            Getting set up
          </h2>
          <Progress done={home.onboarding.done} total={home.onboarding.total} label="Progress" />
          <div className="frame">
            <ul className="steps">
              {home.onboarding.steps.map((s) => (
                <PortalStep key={s.id} step={s} accessId={accessId} onChanged={onChanged} business={business} />
              ))}
            </ul>
          </div>
        </section>
      )}

      {home.updates && (
        <section className="portal-section" aria-labelledby="portal-updates">
          <h2 id="portal-updates" className="portal-section__title">
            Updates from {business}
          </h2>
          <div className="frame">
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
          </div>
        </section>
      )}

      {home.requests && (
        <section className="portal-section" aria-labelledby="portal-requests">
          <h2 id="portal-requests" className="portal-section__title">
            Ask {business} for an update
          </h2>
          <RequestForm accessId={accessId} onChanged={onChanged} live={live} business={business} />
          {home.requests.length > 0 && (
            <div className="frame">
              <ul className="requests">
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
            </div>
          )}
        </section>
      )}

      {home.documents && home.documents.length > 0 && (
        <section className="portal-section" aria-labelledby="portal-docs">
          <h2 id="portal-docs" className="portal-section__title">
            Files you’ve sent
          </h2>
          <div className="frame">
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
                    {formatBytes(f.size)} · {formatDateTime(f.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {home.contacts && home.contacts.length > 0 && (
        <section className="portal-section" aria-labelledby="portal-people">
          <h2 id="portal-people" className="portal-section__title">
            People on your account
          </h2>
          <div className="frame">
            <ul className="contact-list">
              {home.contacts.map((ct, i) => (
                <li key={`${ct.name}-${i}`} className="contact">
                  <div className="contact__main">
                    <span className="contact__name">
                      {ct.name}
                      {ct.isPrimary && <span className="tag">Primary</span>}
                    </span>
                    <span className="contact__links">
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
          </div>
        </section>
      )}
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
