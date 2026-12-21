import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  FILE_ACCEPT,
  MAX_QUOTE_ITEMS,
  fileKindOf,
  formatAud,
  parseAudInput,
  quoteTotals,
  type AgreementTemplate,
  type CustomerFile,
  type Opportunity,
  type QuoteView,
  type Signoff,
  type SignoffKind,
} from "@tavelle/contracts";
import {
  createSignoff,
  ensureQuoteShareLink,
  listAgreementTemplates,
  listCustomerFiles,
  listOpportunities,
  listSignoffs,
  removeCustomerFile,
  setFileShared,
  staffFileUrl,
  staffFileViewUrl,
  uploadCustomerFile,
  withdrawSignoff,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { FileViewer, type Viewing } from "../components/FilePreview";
import { QuoteLines } from "../components/QuoteLines";
import { linkHost, quoteDay } from "../lib/dates";
import {
  ConfirmDialog,
  Field,
  Icon,
  SlideOver,
  Switch,
  formatBytes,
  formatDateTime,
} from "./ui";

const KIND_LABEL: Record<SignoffKind, string> = {
  approval: "Approval",
  signature: "Signature",
  quote: "Quote",
};

/** The word for a yes, by what was asked. */
const AGREED: Record<SignoffKind, string> = {
  approval: "Approved",
  signature: "Signed",
  quote: "Accepted",
};

const SEND_LABEL: Record<SignoffKind, string> = {
  approval: "Send for approval",
  signature: "Send for signature",
  quote: "Send quote",
};

function statusLabel(s: Signoff) {
  if (s.status === "pending") return s.quote?.expired ? "Ran out unanswered" : "Waiting on customer";
  if (s.status === "approved") return AGREED[s.kind];
  if (s.status === "changes_requested") return "Changes requested";
  return "Withdrawn";
}

export { linkHost, quoteDay, QuoteLines };

type DraftLine = { description: string; amount: string };
type Draft = {
  kind: SignoffKind;
  title: string;
  body: string;
  linkUrl: string;
  /** Quotes only. */
  lines: DraftLine[];
  gstIncluded: boolean;
  validUntil: string;
  opportunityId: string;
  startProject: boolean;
  /** The one this replaces, when it is a new version. */
  previousId: string;
};

/* ——— Approvals and signatures ——— */

export function ApprovalsSection({
  customerId,
  customerName,
}: {
  customerId: string;
  customerName: string;
}) {
  const { notify } = useWorkspace();
  const [signoffs, setSignoffs] = useState<Signoff[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [withdrawing, setWithdrawing] = useState<Signoff | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const res = await listSignoffs(customerId);
    if (res.ok) setSignoffs(res.data.signoffs);
    else setError(res.error);
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirmWithdraw() {
    if (!withdrawing) return;
    setBusy(true);
    const res = await withdrawSignoff(withdrawing.id);
    setBusy(false);
    const title = withdrawing.title;
    setWithdrawing(null);
    if (!res.ok) return notify(`“${title}” wasn’t withdrawn. ${res.error}`, "error");
    notify(`“${title}” withdrawn`);
    await load();
  }

  const { activeBusiness } = useWorkspace();
  const hasSales = activeBusiness.modules.includes("sales");
  const hasProjects = activeBusiness.modules.includes("projects");
  const blank = (kind: SignoffKind): Draft => ({
    kind,
    title: "",
    body: "",
    linkUrl: "",
    lines: [{ description: "", amount: "" }],
    gstIncluded: true,
    validUntil: "",
    opportunityId: "",
    startProject: hasProjects,
    previousId: "",
  });

  async function copyShareLink(signoff: Signoff) {
    let token = signoff.publicToken ?? null;
    if (!token) {
      const res = await ensureQuoteShareLink(signoff.id);
      if (!res.ok) return notify(`Couldn’t get share link. ${res.error}`, "error");
      token = res.data.publicToken;
      await load();
    }
    const isAgreement = Boolean(signoff.agreement);
    const url = `${window.location.origin}/${isAgreement ? "sign" : "quote"}/${token}`;
    await navigator.clipboard?.writeText(url);
    notify(
      isAgreement
        ? "Signing link copied — leads can fill details, draw their signature, and sign"
        : "Public quote link copied — send it even before inviting them to the portal",
    );
  }

  // Each thing sent shows once, as its newest version; what it replaced sits underneath.
  const current = (signoffs ?? []).filter((s) => !s.replaced);
  const earlierOf = (s: Signoff) => {
    const chain: Signoff[] = [];
    let previousId = s.previousId;
    while (previousId) {
      const previous = (signoffs ?? []).find((x) => x.id === previousId);
      if (!previous || chain.includes(previous)) break;
      chain.push(previous);
      previousId = previous.previousId;
    }
    return chain;
  };

  return (
    <div className="stack">
      <div className="section-bar">
        <div className="section-bar__actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setDraft(blank("approval"))}
          >
            Send for approval
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setDraft(blank("signature"))}
          >
            Send for signature
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setDraft(blank("quote"))}>
            Send a quote
          </button>
        </div>
      </div>

      <section className="frame" aria-label="Approvals and signatures">
        {error && (
          <div className="frame__state">
            <p>Approvals didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {signoffs === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {signoffs !== null && signoffs.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">Nothing sent yet</p>
            <p>
              Send a design, a preview link or a quote for approval, or an agreement for
              signature. {customerName} answers from their portal.
            </p>
          </div>
        )}
        {signoffs !== null && signoffs.length > 0 && (
          <ul className="requests">
            {current.map((s) => (
              <li key={s.id} className="request" data-intel-focus={`signoff:${s.id}`}>
                <div className="request__head">
                  <span className="request__who">{s.title}</span>
                  <span className="tag">{s.agreement ? s.agreement.ref : KIND_LABEL[s.kind]}</span>
                  {s.version > 1 && <span className="tag">Version {s.version}</span>}
                  <time className="request__time num" dateTime={s.createdAt}>
                    Sent {formatDateTime(s.createdAt)}
                  </time>
                  <span className={`tag request__status signoff-status--${s.status}`}>
                    {statusLabel(s)}
                  </span>
                </div>
                {s.body && <p className="request__body">{s.body}</p>}
                {s.quote && <QuoteLines quote={s.quote} />}
                {(s.linkUrl || s.file) && (
                  <div className="signoff__attached">
                    {s.linkUrl && (
                      <a
                        className="contact__link"
                        href={s.linkUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                      >
                        <Icon name="chevronRight" />
                        {linkHost(s.linkUrl)}
                      </a>
                    )}
                    {s.file && (
                      <a className="filelist__link" href={staffFileUrl(s.file.id)}>
                        {s.file.name}
                      </a>
                    )}
                  </div>
                )}

                {s.status === "approved" && (
                  <div className="request__reply">
                    <span className="request__reply-label">
                      {AGREED[s.kind]} by {s.respondedByName}
                      {s.respondedAt ? ` · ${formatDateTime(s.respondedAt)}` : ""}
                    </span>
                    {s.kind !== "approval" && (
                      <>
                        <p>
                          {s.kind === "quote" ? "Accepted" : "Signed"} as “{s.signedName}”
                        </p>
                        <p className="signoff__evidence num">
                          {s.signedIp ? `From ${s.signedIp}` : "Address not recorded"}
                          {s.signedFileSha256
                            ? ` · File fingerprint ${s.signedFileSha256.slice(0, 16)}…`
                            : ""}
                        </p>
                      </>
                    )}
                    {s.responseNote && <p>{s.responseNote}</p>}
                    {s.quote && (s.quote.opportunityId || s.quote.projectId) && (
                      <p className="signoff__next">
                        {s.quote.opportunityId && (
                          <Link className="link-btn link-btn--sm" to={`/app/customers/${customerId}?tab=sales`}>
                            Opportunity won
                          </Link>
                        )}
                        {s.quote.projectId && (
                          <Link
                            className="link-btn link-btn--sm"
                            to={`/app/customers/${customerId}?tab=onboarding&show=projects`}
                          >
                            Project started
                          </Link>
                        )}
                      </p>
                    )}
                  </div>
                )}
                {s.status === "changes_requested" && (
                  <div className="request__reply">
                    <span className="request__reply-label">
                      {s.respondedByName} asked for changes
                      {s.respondedAt ? ` · ${formatDateTime(s.respondedAt)}` : ""}
                    </span>
                    <p>{s.responseNote}</p>
                  </div>
                )}

                {s.status === "pending" && (
                  <div className="request__actions">
                    {(s.kind === "quote" || Boolean(s.agreement)) && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => void copyShareLink(s)}
                      >
                        {s.agreement ? "Copy signing link" : "Copy quote link"}
                      </button>
                    )}
                    {s.agreement && s.publicToken && (
                      <a
                        className="btn btn--ghost btn--sm"
                        href={`/sign/${s.publicToken}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open signing page
                      </a>
                    )}
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setWithdrawing(s)}
                    >
                      Withdraw
                    </button>
                  </div>
                )}
                {(s.status === "changes_requested" || s.status === "withdrawn") && (
                  <div className="request__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() =>
                        setDraft({
                          ...blank(s.kind),
                          previousId: s.id,
                          title: s.title,
                          body: s.body ?? "",
                          linkUrl: s.linkUrl ?? "",
                          ...(s.quote
                            ? {
                                lines: s.quote.items.map((i) => ({
                                  description: i.description,
                                  amount: String(i.amountCents / 100),
                                })),
                                gstIncluded: s.quote.gstIncluded,
                                opportunityId: s.quote.opportunityId ?? "",
                                startProject: s.quote.startProject,
                              }
                            : {}),
                        })
                      }
                    >
                      Send a new version
                    </button>
                  </div>
                )}
                {earlierOf(s).length > 0 && (
                  <details className="versions">
                    <summary>
                      Earlier {earlierOf(s).length === 1 ? "version" : `versions (${earlierOf(s).length})`}
                    </summary>
                    <ol className="versions__list">
                      {earlierOf(s).map((v) => (
                        <li key={v.id}>
                          <span className="versions__head">
                            Version {v.version} · {statusLabel(v)} ·{" "}
                            <time dateTime={v.createdAt}>{formatDateTime(v.createdAt)}</time>
                          </span>
                          {v.responseNote && (
                            <span className="versions__note">
                              {v.respondedByName}: {v.responseNote}
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <SlideOver
        open={draft !== null}
        title={
          draft
            ? draft.previousId
              ? "Send a new version"
              : draft.kind === "quote"
                ? "Send a quote"
                : SEND_LABEL[draft.kind]
            : ""
        }
        onClose={() => setDraft(null)}
      >
        {draft && (
          <SignoffForm
            key={`${draft.kind}-${draft.title}`}
            customerId={customerId}
            customerName={customerName}
            initial={draft}
            hasSales={hasSales}
            hasProjects={hasProjects}
            onCancel={() => setDraft(null)}
            onSent={async (s) => {
              setDraft(null);
              notify(`“${s.title}” sent to ${customerName}’s portal`);
              await load();
            }}
          />
        )}
      </SlideOver>

      <ConfirmDialog
        open={withdrawing !== null}
        title={`Withdraw “${withdrawing?.title ?? ""}”?`}
        body={
          <p>
            It disappears from {customerName}’s portal and they can no longer answer it.
            You can send a new version afterwards.
          </p>
        }
        confirmLabel="Withdraw request"
        busy={busy}
        onConfirm={() => void confirmWithdraw()}
        onCancel={() => setWithdrawing(null)}
      />
    </div>
  );
}

function SignoffForm({
  customerId,
  customerName,
  initial,
  hasSales,
  hasProjects,
  onCancel,
  onSent,
}: {
  customerId: string;
  customerName: string;
  initial: Draft;
  hasSales: boolean;
  hasProjects: boolean;
  onCancel: () => void;
  onSent: (signoff: Signoff) => void | Promise<void>;
}) {
  const signing = initial.kind === "signature";
  const quoting = initial.kind === "quote";
  const [lines, setLines] = useState<DraftLine[]>(initial.lines);
  const [gstIncluded, setGstIncluded] = useState(initial.gstIncluded);
  const [validUntil, setValidUntil] = useState(initial.validUntil);
  const [opportunityId, setOpportunityId] = useState(initial.opportunityId);
  const [startProject, setStartProject] = useState(initial.startProject);
  const [opps, setOpps] = useState<Opportunity[]>([]);

  useEffect(() => {
    if (!quoting || !hasSales) return;
    let cancelled = false;
    void listOpportunities({ customerId }).then((res) => {
      if (!cancelled && res.ok) setOpps(res.data.opportunities.filter((o) => o.status === "open"));
    });
    return () => {
      cancelled = true;
    };
  }, [quoting, hasSales, customerId]);

  // Lines someone has started on. A blank row at the bottom is not a mistake.
  const filled = lines.filter((l) => l.description.trim() || l.amount.trim());
  const priced = filled.map((l) => ({
    description: l.description.trim(),
    amountCents: parseAudInput(l.amount),
  }));
  const totals = quoteTotals(
    priced.map((p) => ({ amountCents: p.amountCents ?? 0 })),
    gstIncluded,
  );
  const setLine = (i: number, patch: Partial<DraftLine>) =>
    setLines((list) => list.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [linkUrl, setLinkUrl] = useState(initial.linkUrl);
  const [files, setFiles] = useState<CustomerFile[]>([]);
  const [fileId, setFileId] = useState("");
  const [newFile, setNewFile] = useState<File | null>(null);
  const [templates, setTemplates] = useState<AgreementTemplate[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listCustomerFiles(customerId).then((res) => {
      if (!cancelled && res.ok) setFiles(res.data.files);
    });
    if (signing) {
      void listAgreementTemplates().then((res) => {
        if (!cancelled && res.ok) {
          setTemplates(res.data.templates);
          // Default to the first agreement template (e.g. DS-MSA-001) on fresh signature requests.
          const first = res.data.templates[0];
          if (first && !initial.title && !initial.body) {
            setTemplateId(first.id);
            setTitle(`${first.name} (${first.code})`);
          }
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [customerId, signing, initial.title, initial.body]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (signing && !templateId && !body.trim() && !fileId && !newFile) {
      setError("Pick an agreement template, attach a file, or write the terms.");
      return;
    }
    if (quoting) {
      if (priced.length === 0) return setError("Add at least one line with a price.");
      const bad = priced.find((p) => !p.description || p.amountCents === null);
      if (bad) {
        return setError(
          bad.description
            ? `“${bad.description}” needs a price, such as 1200 or 1,200.50.`
            : "Every priced line needs a description.",
        );
      }
    }
    setSaving(true);
    let attach = fileId || null;
    if (newFile) {
      const up = await uploadCustomerFile(customerId, newFile, true);
      if (!up.ok) {
        setSaving(false);
        setError(`${newFile.name} wasn’t uploaded. ${up.error}`);
        return;
      }
      attach = up.data.file.id;
    }
    const res = await createSignoff(customerId, {
      kind: initial.kind,
      title: title.trim(),
      body: body.trim() || null,
      linkUrl: linkUrl.trim() || null,
      fileId: attach,
      previousId: initial.previousId || null,
      ...(signing && templateId ? { agreementTemplateId: templateId } : {}),
      ...(quoting
        ? {
            items: priced.map((p) => ({ description: p.description, amountCents: p.amountCents ?? 0 })),
            gstIncluded,
            validUntil: validUntil || null,
            opportunityId: opportunityId || null,
            startProject: hasProjects && startProject,
          }
        : {}),
    });
    setSaving(false);
    if (!res.ok) {
      setError(`It wasn’t sent. ${res.error}`);
      return;
    }
    await onSent(res.data.signoff);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      {initial.previousId && (
        <p className="form__note">
          This goes to {customerName} as the next version. The earlier one stays on record underneath
          it, with what they asked for.
        </p>
      )}
      {signing && templates.length > 0 && (
        <Field
          label="Agreement template"
          hint="Tavelle pre-fills your business details, lets the client fill theirs + draw their signature, and saves the signed PDF."
        >
          <select
            value={templateId}
            onChange={(e) => {
              const id = e.target.value;
              setTemplateId(id);
              const tpl = templates.find((t) => t.id === id);
              if (tpl) setTitle(`${tpl.name} (${tpl.code})`);
            }}
          >
            <option value="">Custom terms / uploaded file only</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.code} · {t.name} (v{t.version})
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label={quoting ? "What the quote is for" : signing ? "What needs signing" : "What needs approving"}>
        <input
          type="text"
          required
          maxLength={200}
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={quoting ? "Online booking system" : signing ? "Service agreement" : "Homepage design"}
        />
      </Field>

      {quoting && (
        <fieldset className="form__group">
          <legend>What it costs</legend>
          <ul className="quote-lines">
            {lines.map((line, i) => (
              <li key={i} className="quote-lines__row">
                <label className="field">
                  <span className={i === 0 ? "field__label" : "visually-hidden"}>Description</span>
                  <input
                    type="text"
                    maxLength={200}
                    autoComplete="off"
                    value={line.description}
                    onChange={(e) => setLine(i, { description: e.target.value })}
                    placeholder={i === 0 ? "Booking page and calendar sync" : ""}
                  />
                </label>
                <label className="field">
                  <span className={i === 0 ? "field__label" : "visually-hidden"}>Price ($)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className="num"
                    value={line.amount}
                    onChange={(e) => setLine(i, { amount: e.target.value })}
                    placeholder={i === 0 ? "1,200" : ""}
                  />
                </label>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove line ${i + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((list) => list.filter((_, j) => j !== i))}
                >
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
          {lines.length < MAX_QUOTE_ITEMS && (
            <button
              type="button"
              className="link-btn quote-lines__add"
              onClick={() => setLines((list) => [...list, { description: "", amount: "" }])}
            >
              Add a line
            </button>
          )}
          <label className="check">
            <input type="checkbox" checked={gstIncluded} onChange={(e) => setGstIncluded(e.target.checked)} />
            <span>These prices include GST</span>
          </label>
          <p className="quote-lines__total" aria-live="polite">
            <span>Total {customerName} pays</span>
            <strong className="num">{formatAud(totals.totalCents)}</strong>
            <span className="quote-lines__gst">
              {gstIncluded ? "includes" : "with"} {formatAud(totals.gstCents)} GST
            </span>
          </p>
          <Field label="Valid until" hint="Optional. After this day it can no longer be accepted.">
            <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          </Field>
        </fieldset>
      )}

      <Field
        label={quoting ? "What’s included" : signing ? "Terms" : "Details"}
        hint={
          quoting
            ? "Optional. Scope, timing, payment terms, anything they should know before accepting."
            : signing
              ? "What they’re agreeing to, if it isn’t all in the file."
              : "What you’d like them to check before they approve."
        }
      >
        <textarea
          rows={signing ? 6 : 3}
          maxLength={4000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </Field>
      <Field label="Link" hint="Optional. A preview site, a design or a hosted document.">
        <input
          type="url"
          inputMode="url"
          maxLength={500}
          autoComplete="off"
          value={linkUrl}
          onChange={(e) => setLinkUrl(e.target.value)}
          placeholder="https://"
        />
      </Field>

      <fieldset className="form__group">
        <legend>File</legend>
        {files.length > 0 && (
          <Field label="Use a file already on this customer">
            <select
              value={fileId}
              disabled={newFile !== null}
              onChange={(e) => setFileId(e.target.value)}
            >
              <option value="">No file</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field
          label={files.length > 0 ? "Or upload a new one" : "Upload a file"}
          hint={`Optional. Sending a file shares it with ${customerName}.`}
        >
          <input
            type="file"
            className="file-input"
            onChange={(e) => setNewFile(e.target.files?.[0] ?? null)}
          />
        </Field>
      </fieldset>

      {quoting && (hasSales || hasProjects) && (
        <fieldset className="form__group">
          <legend>When they accept</legend>
          {hasSales && (
            <Field
              label="Mark this opportunity as won"
              hint={
                opps.length === 0
                  ? `${customerName} has no open opportunities.`
                  : "Its value is set to the quote’s total."
              }
            >
              <select
                value={opportunityId}
                disabled={opps.length === 0}
                onChange={(e) => setOpportunityId(e.target.value)}
              >
                <option value="">None</option>
                {opps.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {hasProjects && (
            <label className="check">
              <input
                type="checkbox"
                checked={startProject}
                onChange={(e) => setStartProject(e.target.checked)}
              />
              <span>Start a project for this work</span>
            </label>
          )}
        </fieldset>
      )}

      {signing && (
        <p className="form__note">
          {customerName} signs by typing their full name and ticking that they agree. Tavelle
          keeps who signed, when, and a fingerprint of the file they were shown.
        </p>
      )}
      {quoting && (
        <p className="form__note">
          {customerName} accepts by typing their full name and ticking that they accept. Tavelle
          keeps who accepted, when, and from where.
        </p>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Sending…" : SEND_LABEL[initial.kind]}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ——— Files, both ways ——— */

export function FilesSection({
  customerId,
  customerName,
}: {
  customerId: string;
  customerName: string;
}) {
  const { notify } = useWorkspace();
  const [files, setFiles] = useState<CustomerFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState<CustomerFile | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shareNext = useRef(true);
  const [viewing, setViewing] = useState<Viewing | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await listCustomerFiles(customerId);
    if (res.ok) setFiles(res.data.files);
    else setError(res.error);
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  function choose(shared: boolean) {
    shareNext.current = shared;
    inputRef.current?.click();
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    const res = await uploadCustomerFile(customerId, file, shareNext.current);
    setUploading(false);
    if (inputRef.current) inputRef.current.value = "";
    if (!res.ok) return notify(`${file.name} wasn’t uploaded. ${res.error}`, "error");
    notify(
      shareNext.current
        ? `${res.data.file.name} shared with ${customerName}`
        : `${res.data.file.name} added, private to your team`,
    );
    await load();
  }

  async function toggleShared(file: CustomerFile, next: boolean) {
    setBusyId(file.id);
    const res = await setFileShared(file.id, next);
    setBusyId(null);
    if (!res.ok) return notify(`${file.name} wasn’t changed. ${res.error}`, "error");
    notify(next ? `${file.name} shared with ${customerName}` : `${file.name} hidden from ${customerName}`);
    await load();
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusyId(removing.id);
    const res = await removeCustomerFile(removing.id);
    setBusyId(null);
    const name = removing.name;
    setRemoving(null);
    if (!res.ok) return notify(`${name} wasn’t removed. ${res.error}`, "error");
    notify(`${name} removed`);
    await load();
  }

  return (
    <div className="stack">
      <div className="section-bar">
        <div className="section-bar__actions">
          <input
            ref={inputRef}
            type="file"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            accept={FILE_ACCEPT}
            onChange={(e) => void upload(e.target.files?.[0])}
          />
          <button
            type="button"
            className="btn btn--primary"
            disabled={uploading}
            onClick={() => choose(true)}
          >
            {uploading ? "Uploading…" : "Share a file"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={uploading}
            onClick={() => choose(false)}
          >
            Add a private file
          </button>
        </div>
      </div>

      <section className="frame" aria-label="Files">
        {error && (
          <div className="frame__state">
            <p>Files didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {files === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {files !== null && files.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No files yet</p>
            <p>
              Share a proposal, a brand guide or a handover document, or keep working files
              here privately. Anything {customerName} uploads shows up here too.
            </p>
          </div>
        )}
        {files !== null && files.length > 0 && (
          <ul className="contact-list">
            {files.map((f) => {
              const fromCustomer = f.uploadedByKind === "customer";
              return (
                <li key={f.id} className="contact">
                  <div className="contact__main">
                    {f.preview ? (
                      <button
                        type="button"
                        className="filelist__link filerow__name filerow__open"
                        onClick={() =>
                          setViewing({
                            name: f.name,
                            kind: fileKindOf(f.name),
                            view: staffFileViewUrl(f.id),
                            download: staffFileUrl(f.id),
                          })
                        }
                      >
                        {f.name}
                      </button>
                    ) : (
                      <a className="filelist__link filerow__name" href={staffFileUrl(f.id)}>
                        {f.name}
                      </a>
                    )}
                    <span className="contact__sub num">
                      {formatBytes(f.size)} · {formatDateTime(f.createdAt)} ·{" "}
                      {fromCustomer
                        ? f.stepId
                          ? "Sent by the customer for a checklist step"
                          : "Sent by the customer"
                        : "Added by your team"}
                    </span>
                  </div>
                  <div className="contact__actions">
                    {fromCustomer ? (
                      <span className="tag">From customer</span>
                    ) : (
                      <span className="filerow__share">
                        <span className="filerow__share-label">Shared with customer</span>
                        <Switch
                          label={`Share ${f.name} with ${customerName}`}
                          checked={f.sharedWithCustomer}
                          disabled={busyId === f.id}
                          onChange={(next) => void toggleShared(f, next)}
                        />
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      disabled={busyId === f.id}
                      onClick={() => setRemoving(f)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? ""}?`}
        body={
          <p>
            The file is deleted for your team and for {customerName}. This can’t be undone.
          </p>
        }
        confirmLabel="Remove file"
        busy={busyId === removing?.id}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
      <FileViewer file={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
