import { useRef, useState } from "react";
import { FILE_ACCEPT, fileKindOf } from "@tavelle/contracts";
import { FileChip, FileViewer, type Viewing } from "../components/FilePreview";
import { Icon, formatBytes } from "../app/ui";
import { portalFileUrl, portalFileViewUrl, uploadPortalDocument } from "../lib/api";
import { PortalApproval } from "./PortalApprovals";
import {
  PortalLink,
  Screen,
  docGroups,
  shortDate,
  type PortalApprovalItem,
  type PortalDoc,
  type Refresh,
} from "./shared";

/** The "Send a file" link: it opens the file picker straight away. */
export function SendFileLink({
  accessId,
  onChanged,
  business,
}: {
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!accessId || !file) return;
    setBusy(true);
    setNote(null);
    const res = await uploadPortalDocument(accessId, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) return setNote({ text: `${file.name} wasn’t sent. ${res.error}`, bad: true });
    setNote({ text: `Sent ${file.name}`, bad: false });
    await onChanged?.();
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        accept={FILE_ACCEPT}
        onChange={(e) => void upload(e.target.files?.[0])}
      />
      <PortalLink
        icon="upload"
        label="Send a file"
        sub={busy ? "Sending…" : (note?.text ?? `Photos, logos, anything ${business} needs`)}
        alert={note?.bad}
        disabled={!accessId || busy}
        onClick={() => fileRef.current?.click()}
      />
    </>
  );
}

/** Send the business a file at any time, outside the checklist. */
export function SendFile({
  accessId,
  onChanged,
  business,
  compact = false,
  onError,
}: {
  accessId?: string;
  onChanged?: Refresh;
  business: string;
  compact?: boolean;
  onError?: (err: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!accessId || !file) return;
    setBusy(true);
    setError(null);
    onError?.(null);
    const res = await uploadPortalDocument(accessId, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) {
      const msg = `${file.name} wasn’t sent. ${res.error}`;
      setError(msg);
      onError?.(msg);
      return;
    }
    await onChanged?.();
  }

  if (compact) {
    return (
      <>
        <input
          ref={fileRef}
          type="file"
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          accept={FILE_ACCEPT}
          onChange={(e) => void upload(e.target.files?.[0])}
        />
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={!accessId || busy}
          onClick={() => fileRef.current?.click()}
        >
          <Icon name="upload" />
          {busy ? "Sending…" : "Upload file"}
        </button>
      </>
    );
  }

  return (
    <div className="portal-home__send">
      <input
        ref={fileRef}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        accept={FILE_ACCEPT}
        onChange={(e) => void upload(e.target.files?.[0])}
      />
      <button
        type="button"
        className="btn btn--ghost btn--block"
        disabled={!accessId || busy}
        onClick={() => fileRef.current?.click()}
      >
        <Icon name="upload" />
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

export function PortalDocumentsScreen({
  documents,
  answered,
  replacedOnes,
  business,
  accessId,
  onChanged,
  titleRef,
  onBack,
}: {
  documents: PortalDoc[] | null;
  answered: PortalApprovalItem[];
  replacedOnes: PortalApprovalItem[];
  business: string;
  accessId?: string;
  onChanged?: Refresh;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  onBack: () => void;
}) {
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  return (
    <Screen title="Documents" titleRef={titleRef} onBack={onBack}>
      {documents && (
        <section className="frame" aria-labelledby="portal-docs">
          <div className="frame__head">
            <h2 id="portal-docs" className="frame__title">
              Files
            </h2>
            {accessId && (
              <SendFile
                accessId={accessId}
                onChanged={onChanged}
                business={business}
                compact
                onError={setUploadError}
              />
            )}
          </div>
          {uploadError && (
            <p className="form__error pdocs__error" role="alert">
              {uploadError}
            </p>
          )}
          {documents.length === 0 ? (
            <p className="portal-home__none portal-home__none--pad">
              Nothing here yet. Files {business} shares with you, and files you send, appear here.
            </p>
          ) : (
            docGroups(documents).map((group) => (
              <div key={group.key} className="pdocs">
                {group.name && <h3 className="pdocs__title">{group.name}</h3>}
                <ul className="pdoc-list">
                  {group.files.map((f) => {
                    const kind = fileKindOf(f.name);
                    return (
                      <li key={f.id} className="pdoc-row">
                        <FileChip name={f.name} kind={kind} />
                        <div className="pdoc-row__stack">
                          {accessId && f.preview ? (
                            <button
                              type="button"
                              className="pdoc-row__name"
                              onClick={() =>
                                setViewing({
                                  name: f.name,
                                  kind,
                                  view: portalFileViewUrl(accessId, f.id),
                                  download: portalFileUrl(accessId, f.id),
                                })
                              }
                            >
                              {f.name}
                            </button>
                          ) : accessId ? (
                            <a className="pdoc-row__name" href={portalFileUrl(accessId, f.id)}>
                              {f.name}
                            </a>
                          ) : (
                            <span className="pdoc-row__name pdoc-row__name--static">{f.name}</span>
                          )}
                          <span className="pdoc-row__meta num">
                            {f.from === "business" ? `From ${business}` : "Sent by you"} · {formatBytes(f.size)} ·{" "}
                            {shortDate(f.createdAt)}
                          </span>
                        </div>
                        {accessId && (
                          <a
                            className="icon-btn pdoc-row__dl"
                            href={portalFileUrl(accessId, f.id)}
                            aria-label={`Download ${f.name}`}
                            title="Download"
                          >
                            <Icon name="download" />
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
          <FileViewer file={viewing} onClose={() => setViewing(null)} />
        </section>
      )}

      {(answered.length > 0 || replacedOnes.length > 0) && (
        <section className="frame" aria-labelledby="portal-answered">
          <div className="frame__head">
            <h2 id="portal-answered" className="frame__title">
              Quotes, approvals and signatures
            </h2>
          </div>
          <ul className="requests">
            {answered.map((a) => (
              <PortalApproval key={a.id} item={a} accessId={accessId} onChanged={onChanged} business={business} />
            ))}
          </ul>
          {replacedOnes.length > 0 && (
            <details className="versions versions--foot">
              <summary>
                Earlier versions ({replacedOnes.length}), since replaced
              </summary>
              <ul className="requests">
                {replacedOnes.map((a) => (
                  <PortalApproval key={a.id} item={a} accessId={accessId} onChanged={onChanged} business={business} />
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </Screen>
  );
}
