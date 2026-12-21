import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { formatAud, type PublicQuote } from "@tavelle/contracts";
import { QuoteLines } from "../components/QuoteLines";
import { linkHost, quoteDay } from "../lib/dates";
import { Icon, formatDateTime } from "../app/ui";
import { fetchPublicQuote, publicQuoteFileUrl, respondToPublicQuote } from "../lib/api";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";
import "../app/app.css";

/**
 * Unauthenticated shareable quote page (`/quote/:token`) so a prospect can
 * review, accept, or ask for changes before they have a portal login.
 */
export function PublicQuotePage() {
  const { token = "" } = useParams();
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"answer" | "changes">("answer");
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useAmbient(2);

  const load = useCallback(async () => {
    if (!token) {
      setError("This quote link isn’t valid.");
      return;
    }
    setError(null);
    const res = await fetchPublicQuote(token);
    if (res.ok) setQuote(res.data.quote);
    else setError(res.status === 404 ? "This quote couldn’t be found or was withdrawn." : res.error);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(input: Parameters<typeof respondToPublicQuote>[1]) {
    setBusy(true);
    setSubmitError(null);
    const res = await respondToPublicQuote(token, input);
    setBusy(false);
    if (!res.ok) return setSubmitError(`That didn’t go through. ${res.error}`);
    await load();
  }

  function onAccept(e: FormEvent) {
    e.preventDefault();
    void send({ decision: "approve", signedName: name.trim(), agree });
  }

  function onChanges(e: FormEvent) {
    e.preventDefault();
    void send({ decision: "changes", note: note.trim(), signedName: name.trim() || undefined });
  }

  if (error) {
    return (
      <Splash>
        <h1 className="splash__title">Quote unavailable</h1>
        <p>{error}</p>
      </Splash>
    );
  }

  if (!quote) {
    return <Splash>Loading quote…</Splash>;
  }

  const expired = quote.quote.expired;

  return (
    <div className="portal">
      <header className="portal__bar">
        <div className="portal__brand">
          <span className="tavelle-mark" aria-hidden="true" />
          <span className="portal__business">{quote.businessName}</span>
        </div>
        <div className="portal__account">
          <span className="portal__email">Prepared for {quote.customerName}</span>
        </div>
      </header>
      <main className="portal__main">
        <div className="portal-home">
          <header className="portal-home__head">
            <h1 className="portal-home__title">{quote.title}</h1>
            <p className="portal-home__lede">
              Quote from {quote.businessName} for {quote.customerName}
              {quote.version > 1 ? ` · Version ${quote.version}` : ""}
              {quote.quote.validUntil
                ? expired
                  ? " · Expired"
                  : ` · Valid until ${quoteDay(quote.quote.validUntil)}`
                : ""}
            </p>
          </header>

          <section className="frame" aria-label="Quote details">
            <div className="frame__head">
              <h2 className="frame__title">{formatAud(quote.quote.totalCents)}</h2>
              <span className={`tag signoff-status--${quote.status}`}>
                {quote.status === "pending"
                  ? "To accept"
                  : quote.status === "approved"
                    ? "Accepted"
                    : "Changes requested"}
              </span>
            </div>

            <div className="portal-home__block">
              {quote.body && <p className="request__body">{quote.body}</p>}
              <QuoteLines quote={quote.quote} />
              {(quote.linkUrl || quote.file) && (
                <div className="signoff__attached">
                  {quote.linkUrl && (
                    <a
                      className="contact__link"
                      href={quote.linkUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      <Icon name="chevronRight" />
                      Open {linkHost(quote.linkUrl)}
                    </a>
                  )}
                  {quote.file && (
                    <a className="filelist__link" href={publicQuoteFileUrl(token)}>
                      {quote.file.name}
                    </a>
                  )}
                </div>
              )}

              {quote.status === "approved" && (
                <div className="request__reply">
                  <span className="request__reply-label">
                    Accepted by {quote.respondedByName}
                    {quote.respondedAt ? ` · ${formatDateTime(quote.respondedAt)}` : ""}
                  </span>
                  <p>Accepted as “{quote.signedName}”. Thank you — {quote.businessName} has been notified.</p>
                </div>
              )}

              {quote.status === "changes_requested" && (
                <div className="request__reply">
                  <span className="request__reply-label">
                    Changes requested
                    {quote.respondedAt ? ` · ${formatDateTime(quote.respondedAt)}` : ""}
                  </span>
                  <p>{quote.responseNote}</p>
                  <p className="signoff__evidence">{quote.businessName} will send a new version.</p>
                </div>
              )}

              {quote.status === "pending" && mode === "answer" && expired && (
                <div className="request__reply">
                  <p>
                    This quote has run out, so it can’t be accepted as it is. Ask {quote.businessName} for a new one.
                  </p>
                </div>
              )}

              {quote.status === "pending" && mode === "answer" && !expired && (
                <form className="signoff__sign" onSubmit={onAccept}>
                  <label className="field">
                    <span className="field__label">Type your full name to accept</span>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={200}
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      required
                      checked={agree}
                      onChange={(e) => setAgree(e.target.checked)}
                    />
                    <span>
                      I accept this quote from {quote.businessName} for {formatAud(quote.quote.totalCents)}.
                    </span>
                  </label>
                  <div className="request__actions">
                    <button
                      type="submit"
                      className="btn btn--primary"
                      disabled={busy || name.trim().length < 2 || !agree}
                    >
                      {busy ? "Accepting…" : "Accept quote"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      disabled={busy}
                      onClick={() => setMode("changes")}
                    >
                      Ask for changes
                    </button>
                  </div>
                </form>
              )}

              {quote.status === "pending" && mode === "changes" && (
                <form className="request__form" onSubmit={onChanges}>
                  <label className="field">
                    <span className="field__label">Your name (optional)</span>
                    <input
                      type="text"
                      maxLength={200}
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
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
                      {busy ? "Sending…" : `Send to ${quote.businessName}`}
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

              {submitError && (
                <p className="form__error" role="alert">
                  {submitError}
                </p>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
