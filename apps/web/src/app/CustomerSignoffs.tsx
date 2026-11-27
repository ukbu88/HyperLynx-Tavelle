import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CustomerFile, Signoff, SignoffKind } from "@tavelle/contracts";
import {
  createSignoff,
  listCustomerFiles,
  listSignoffs,
  removeCustomerFile,
  setFileShared,
  staffFileUrl,
  uploadCustomerFile,
  withdrawSignoff,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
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
};

function statusLabel(s: Signoff) {
  if (s.status === "pending") return "Waiting on customer";
  if (s.status === "approved") return s.kind === "signature" ? "Signed" : "Approved";
  if (s.status === "changes_requested") return "Changes requested";
  return "Withdrawn";
}

/** Where a link goes, without the clutter of the full address. */
export function linkHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type Draft = { kind: SignoffKind; title: string; body: string; linkUrl: string };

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

  const blank = (kind: SignoffKind): Draft => ({ kind, title: "", body: "", linkUrl: "" });

  return (
    <div className="stack">
      <div className="section-bar">
        <p className="section-bar__text">
          What you’ve sent {customerName} to approve or sign. They answer in their portal.
        </p>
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
            {signoffs.map((s) => (
              <li key={s.id} className="request">
                <div className="request__head">
                  <span className="request__who">{s.title}</span>
                  <span className="tag">{KIND_LABEL[s.kind]}</span>
                  <time className="request__time num" dateTime={s.createdAt}>
                    Sent {formatDateTime(s.createdAt)}
                  </time>
                  <span className={`tag request__status signoff-status--${s.status}`}>
                    {statusLabel(s)}
                  </span>
                </div>
                {s.body && <p className="request__body">{s.body}</p>}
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
                      {s.kind === "signature" ? "Signed" : "Approved"} by {s.respondedByName}
                      {s.respondedAt ? ` · ${formatDateTime(s.respondedAt)}` : ""}
                    </span>
                    {s.kind === "signature" && (
                      <>
                        <p>Signed as “{s.signedName}”</p>
                        <p className="signoff__evidence num">
                          {s.signedIp ? `From ${s.signedIp}` : "Address not recorded"}
                          {s.signedFileSha256
                            ? ` · File fingerprint ${s.signedFileSha256.slice(0, 16)}…`
                            : ""}
                        </p>
                      </>
                    )}
                    {s.responseNote && <p>{s.responseNote}</p>}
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
                          kind: s.kind,
                          title: s.title,
                          body: s.body ?? "",
                          linkUrl: s.linkUrl ?? "",
                        })
                      }
                    >
                      Send a new version
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <SlideOver
        open={draft !== null}
        title={draft?.kind === "signature" ? "Send for signature" : "Send for approval"}
        onClose={() => setDraft(null)}
      >
        {draft && (
          <SignoffForm
            key={`${draft.kind}-${draft.title}`}
            customerId={customerId}
            customerName={customerName}
            initial={draft}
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
  onCancel,
  onSent,
}: {
  customerId: string;
  customerName: string;
  initial: Draft;
  onCancel: () => void;
  onSent: (signoff: Signoff) => void | Promise<void>;
}) {
  const signing = initial.kind === "signature";
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [linkUrl, setLinkUrl] = useState(initial.linkUrl);
  const [files, setFiles] = useState<CustomerFile[]>([]);
  const [fileId, setFileId] = useState("");
  const [newFile, setNewFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listCustomerFiles(customerId).then((res) => {
      if (!cancelled && res.ok) setFiles(res.data.files);
    });
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (signing && !body.trim() && !fileId && !newFile) {
      setError("Attach the document to sign, or write the terms.");
      return;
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
      <Field label={signing ? "What needs signing" : "What needs approving"}>
        <input
          type="text"
          required
          maxLength={200}
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={signing ? "Service agreement" : "Homepage design"}
        />
      </Field>
      <Field
        label={signing ? "Terms" : "Details"}
        hint={
          signing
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

      {signing && (
        <p className="form__note">
          {customerName} signs by typing their full name and ticking that they agree. Tavelle
          keeps who signed, when, and a fingerprint of the file they were shown.
        </p>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Sending…" : signing ? "Send for signature" : "Send for approval"}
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
        <p className="section-bar__text">
          Files you’ve added and files {customerName} has sent. Only shared files appear in
          their portal.
        </p>
        <div className="section-bar__actions">
          <input
            ref={inputRef}
            type="file"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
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
                    <a className="filelist__link filerow__name" href={staffFileUrl(f.id)}>
                      {f.name}
                    </a>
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
    </div>
  );
}
