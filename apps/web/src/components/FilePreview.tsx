import { useEffect, useId, useRef, useState } from "react";
import { fileExtension, type FileKind } from "@tavelle/contracts";
import { Icon, useAnimatedDialog } from "../app/ui";

/** The short type on a file's chip: PDF, JPG, DOCX. */
function chipText(name: string) {
  const ext = fileExtension(name);
  return ext ? ext.slice(0, 4).toUpperCase() : "FILE";
}

export function FileChip({ name, kind }: { name: string; kind: FileKind }) {
  return (
    <span className={`fchip fchip--${kind}`} aria-hidden="true">
      {chipText(name)}
    </span>
  );
}

export type Viewing = { name: string; kind: FileKind; view: string; download: string };

/** Images and PDFs open here; Tavelle serves them locked down, so they can only be looked at. */
export function FileViewer({ file, onClose }: { file: Viewing | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [broken, setBroken] = useState(false);
  const cachedFile = useRef<Viewing | null>(file);
  if (file) cachedFile.current = file;
  const { rendered, state } = useAnimatedDialog(ref, file !== null, 200);
  const shown = file ?? cachedFile.current;

  useEffect(() => {
    setBroken(false);
  }, [file]);

  return (
    <dialog
      ref={ref}
      className="viewer"
      data-state={state}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {rendered && shown && (
        <div className="viewer__panel">
          <div className="viewer__head">
            <h2 id={titleId} className="viewer__title">
              {shown.name}
            </h2>
            <a className="btn btn--ghost btn--sm" href={shown.download}>
              <Icon name="download" />
              Download
            </a>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close" autoFocus>
              <Icon name="close" />
            </button>
          </div>
          <div className={shown.kind === "pdf" ? "viewer__body viewer__body--pdf" : "viewer__body"}>
            {broken ? (
              <p className="viewer__broken">
                This file can’t be shown here. <a href={shown.download}>Download it</a> to open it.
              </p>
            ) : shown.kind === "pdf" ? (
              <iframe className="viewer__pdf" title={shown.name} src={shown.view} />
            ) : (
              <img className="viewer__img" src={shown.view} alt={shown.name} onError={() => setBroken(true)} />
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
