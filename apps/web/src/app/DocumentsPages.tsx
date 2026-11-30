import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  FILE_ACCEPT,
  MAX_UPLOAD_BYTES,
  fileExtension,
  fileKindOf,
  fileTypeBlocker,
  type Customer,
  type DocumentItem,
  type DocumentView,
  type FileKind,
  type Project,
} from "@tavelle/contracts";
import {
  documentUrls,
  listCustomers,
  listDocuments,
  listProjects,
  removeCustomerFile,
  removeLibraryFile,
  setFileProject,
  setFileShared,
  uploadCustomerFile,
  uploadLibraryFile,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { ConfirmDialog, Field, Icon, PageHeader, SlideOver, formatBytes } from "./ui";

const DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short" });
const DAY_YEAR = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" });

function addedLabel(iso: string) {
  const date = new Date(iso);
  return date.getFullYear() === new Date().getFullYear() ? DAY.format(date) : DAY_YEAR.format(date);
}

/** Coastal Cabinets’ portal, Sam’s portal. */
function possessive(name: string) {
  return /s$/i.test(name) ? `${name}’` : `${name}’s`;
}

/** The short type on a file's chip: PDF, JPG, DOCX. */
function chipText(name: string) {
  const ext = fileExtension(name);
  return ext ? ext.slice(0, 4).toUpperCase() : "FILE";
}

function FileChip({ name, kind }: { name: string; kind: FileKind }) {
  return (
    <span className={`fchip fchip--${kind}`} aria-hidden="true">
      {chipText(name)}
    </span>
  );
}

/** Where a file sits and who can see it, said once. */
function stateOf(doc: DocumentItem): { label: string; tone: "shared" | "private" | "theirs" | "library" } {
  if (doc.source === "library") return { label: "Library", tone: "library" };
  if (doc.from === "customer") return { label: "From them", tone: "theirs" };
  return doc.shared ? { label: "Shared", tone: "shared" } : { label: "Private", tone: "private" };
}

/* ——— Looking at a file ——— */

export type Viewing = { name: string; kind: FileKind; view: string; download: string };

/** Images and PDFs open here; Tavelle serves them locked down, so they can only be looked at. */
export function FileViewer({ file, onClose }: { file: Viewing | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (file && !el.open) el.showModal();
    if (!file && el.open) el.close();
    setBroken(false);
  }, [file]);

  return (
    <dialog
      ref={ref}
      className="viewer"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {file && (
        <div className="viewer__panel">
          <div className="viewer__head">
            <h2 id={titleId} className="viewer__title">
              {file.name}
            </h2>
            <a className="btn btn--ghost btn--sm" href={file.download}>
              <Icon name="download" />
              Download
            </a>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close" autoFocus>
              <Icon name="close" />
            </button>
          </div>
          <div className={file.kind === "pdf" ? "viewer__body viewer__body--pdf" : "viewer__body"}>
            {broken ? (
              <p className="viewer__broken">
                This file can’t be shown here. <a href={file.download}>Download it</a> to open it.
              </p>
            ) : file.kind === "pdf" ? (
              <iframe className="viewer__pdf" title={file.name} src={file.view} />
            ) : (
              <img className="viewer__img" src={file.view} alt={file.name} onError={() => setBroken(true)} />
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}

/* ——— One file in a list ——— */

type RowAction = { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean };

function RowMenu({ name, actions }: { name: string; actions: RowAction[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function away(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="popover-anchor drow__more" ref={ref}>
      <button
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More for ${name}`}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" strokeWidth={2.4} />
      </button>
      {open && (
        <div className="switcher__menu barmenu__menu drow__menu" role="menu" aria-label={name}>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              className={a.danger ? "switcher__item drow__menu-danger" : "switcher__item"}
              disabled={a.disabled}
              onClick={() => {
                setOpen(false);
                a.onSelect();
              }}
            >
              <span className="switcher__item-name">{a.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DocRow({
  doc,
  showCustomer = true,
  showProject = true,
  actions,
  onView,
}: {
  doc: DocumentItem;
  showCustomer?: boolean;
  showProject?: boolean;
  actions: RowAction[];
  onView: (doc: DocumentItem) => void;
}) {
  const urls = documentUrls(doc);
  const state = stateOf(doc);
  const where = [
    showCustomer && doc.customerId ? (
      <Link key="c" to={`/app/customers/${doc.customerId}`} className="drow__link">
        {doc.customerName}
      </Link>
    ) : null,
    showProject && doc.projectName ? <span key="p">{doc.projectName}</span> : null,
  ].filter(Boolean);

  return (
    <li className="drow">
      <FileChip name={doc.name} kind={doc.kind} />
      <div className="drow__stack">
        {doc.preview ? (
          <button type="button" className="drow__name" onClick={() => onView(doc)}>
            {doc.name}
          </button>
        ) : (
          <a className="drow__name" href={urls.download}>
            {doc.name}
          </a>
        )}
        <span className="drow__sub num">
          {where.map((w, i) => (
            <span key={i}>
              {w}
              {" · "}
            </span>
          ))}
          {formatBytes(doc.size)}
          {doc.byName && doc.from === "business" ? ` · ${doc.byName}` : ""}
          <span className="drow__when-inline"> · {addedLabel(doc.createdAt)}</span>
        </span>
      </div>
      <span className={`drow__state drow__state--${state.tone}`}>{state.label}</span>
      <span className="drow__when num">{addedLabel(doc.createdAt)}</span>
      <RowMenu name={doc.name} actions={actions} />
    </li>
  );
}

/* ——— What can be done to a file ——— */

/**
 * The actions a file offers, and the dialogs they open. Shared by the
 * Documents page and the project panel so a file behaves the same anywhere.
 */
export function useDocActions({ reload, hasProjects, hasPortal }: { reload: () => Promise<void>; hasProjects: boolean; hasPortal: boolean }) {
  const { notify } = useWorkspace();
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [removing, setRemoving] = useState<DocumentItem | null>(null);
  const [moving, setMoving] = useState<DocumentItem | null>(null);
  const [busy, setBusy] = useState(false);

  function view(doc: DocumentItem) {
    const urls = documentUrls(doc);
    setViewing({ name: doc.name, kind: doc.kind, view: urls.view, download: urls.download });
  }

  async function share(doc: DocumentItem, next: boolean) {
    const res = await setFileShared(doc.id, next);
    if (!res.ok) return notify(`${doc.name} wasn’t changed. ${res.error}`, "error");
    notify(
      next
        ? `${doc.name} is now in ${doc.customerName ? possessive(doc.customerName) : "their"} portal`
        : `${doc.name} is hidden from ${doc.customerName ?? "them"}`,
    );
    await reload();
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusy(true);
    const res = removing.source === "library" ? await removeLibraryFile(removing.id) : await removeCustomerFile(removing.id);
    setBusy(false);
    const name = removing.name;
    setRemoving(null);
    if (!res.ok) return notify(`${name} wasn’t removed. ${res.error}`, "error");
    notify(`${name} removed`);
    await reload();
  }

  function actionsFor(doc: DocumentItem): RowAction[] {
    const urls = documentUrls(doc);
    const list: RowAction[] = [];
    if (doc.preview) list.push({ label: "Open", onSelect: () => view(doc) });
    list.push({ label: "Download", onSelect: () => window.location.assign(urls.download) });
    if (doc.source === "customer" && doc.from === "business" && hasPortal) {
      list.push(
        doc.shared
          ? { label: "Hide from their portal", onSelect: () => void share(doc, false), disabled: doc.locked }
          : { label: "Show in their portal", onSelect: () => void share(doc, true) },
      );
    }
    if (doc.source === "customer" && hasProjects) {
      list.push({ label: doc.projectId ? "Move to another project" : "Put on a project", onSelect: () => setMoving(doc) });
    }
    list.push({ label: "Remove", onSelect: () => setRemoving(doc), danger: true, disabled: doc.locked });
    return list;
  }

  const dialogs = (
    <>
      <FileViewer file={viewing} onClose={() => setViewing(null)} />
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? ""}?`}
        body={
          <p>
            {removing?.source === "library"
              ? "The file is deleted from your library. This can’t be undone."
              : `The file is deleted for your team${removing?.shared ? ` and for ${removing.customerName ?? "the customer"}` : ""}. This can’t be undone.`}
          </p>
        }
        confirmLabel="Remove file"
        busy={busy}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
      <MoveDialog
        doc={moving}
        onClose={() => setMoving(null)}
        onMoved={async (message) => {
          setMoving(null);
          notify(message);
          await reload();
        }}
      />
    </>
  );

  return { actionsFor, view, dialogs };
}

/** Put a customer's file on one of their projects, or take it off. */
function MoveDialog({
  doc,
  onClose,
  onMoved,
}: {
  doc: DocumentItem | null;
  onClose: () => void;
  onMoved: (message: string) => Promise<void>;
}) {
  const { notify } = useWorkspace();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (doc && !el.open) el.showModal();
    if (!doc && el.open) el.close();
    if (!doc?.customerId) return;
    setChoice(doc.projectId ?? "");
    setProjects(null);
    let cancelled = false;
    void listProjects({ customerId: doc.customerId }).then((res) => {
      if (!cancelled) setProjects(res.ok ? res.data.projects : []);
    });
    return () => {
      cancelled = true;
    };
  }, [doc]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!doc) return;
    setSaving(true);
    const res = await setFileProject(doc.id, choice || null);
    setSaving(false);
    if (!res.ok) return notify(`${doc.name} wasn’t moved. ${res.error}`, "error");
    const project = projects?.find((p) => p.id === choice);
    await onMoved(project ? `${doc.name} is on ${project.name}` : `${doc.name} is off its project`);
  }

  return (
    <dialog ref={ref} className="confirm" aria-labelledby={titleId} onClose={onClose}>
      {doc && (
        <form className="confirm__panel" onSubmit={save}>
          <h2 id={titleId} className="confirm__title">
            {doc.projectId ? "Move to another project" : "Put on a project"}
          </h2>
          <div className="confirm__body">
            {projects === null ? (
              <span className="skeleton" style={{ width: "60%" }} />
            ) : projects.length === 0 ? (
              <p>{doc.customerName ?? "This customer"} has no projects yet.</p>
            ) : (
              <Field label={`${doc.customerName ?? "Their"} projects`}>
                <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.status === "done" ? " (finished)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          <div className="confirm__actions">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={saving || !projects || projects.length === 0 || choice === (doc.projectId ?? "")}
            >
              {saving ? "Moving…" : "Move file"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/* ——— Choosing files ——— */

type Picked = { file: File; problem: string | null };

function checkFile(file: File): Picked {
  const tooBig = file.size > MAX_UPLOAD_BYTES ? `Over ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.` : null;
  const empty = file.size === 0 ? "This file is empty." : null;
  return { file, problem: fileTypeBlocker(file.name) ?? empty ?? tooBig };
}

/** A drop area that is also a file button. Shows what was picked and why any can't go. */
export function FilePicker({
  picked,
  onChange,
  disabled,
}: {
  picked: Picked[];
  onChange: (next: Picked[]) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function add(files: FileList | null) {
    if (!files) return;
    const next = [...picked];
    for (const f of Array.from(files)) {
      if (!next.some((p) => p.file.name === f.name && p.file.size === f.size)) next.push(checkFile(f));
    }
    onChange(next);
    if (inputRef.current) inputRef.current.value = "";
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    if (!disabled) add(e.dataTransfer.files);
  }

  return (
    <div className="fpick">
      <label
        className={over ? "fpick__zone fpick__zone--over" : "fpick__zone"}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={FILE_ACCEPT}
          className="visually-hidden"
          disabled={disabled}
          onChange={(e) => add(e.target.files)}
        />
        <Icon name="upload" />
        <span className="fpick__lead">Choose files, or drop them here</span>
        <span className="fpick__hint">Documents, images, design files, video and .zip, up to 20 MB each.</span>
      </label>
      {picked.length > 0 && (
        <ul className="fpick__list">
          {picked.map((p, i) => (
            <li key={`${p.file.name}-${i}`} className={p.problem ? "fpick__item fpick__item--bad" : "fpick__item"}>
              <FileChip name={p.file.name} kind={fileKindOf(p.file.name)} />
              <span className="fpick__name">
                {p.file.name}
                <span className="fpick__meta num">{p.problem ?? formatBytes(p.file.size)}</span>
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Take ${p.file.name} off`}
                disabled={disabled}
                onClick={() => onChange(picked.filter((_, j) => j !== i))}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ——— Adding files ——— */

type Preset = { customerId?: string; projectId?: string; library?: boolean };

function UploadForm({
  preset,
  customers,
  onDone,
  onCancel,
}: {
  preset: Preset;
  customers: Customer[];
  onDone: (where: { customerId: string | null }) => Promise<void>;
  onCancel: () => void;
}) {
  const { activeBusiness, notify } = useWorkspace();
  const hasProjects = activeBusiness.modules.includes("projects");
  const hasPortal = activeBusiness.modules.includes("portal");
  const [chooseLibrary, setToLibrary] = useState(Boolean(preset.library));
  // With no customers (or before they've loaded), the library is the only place files can go.
  const toLibrary = chooseLibrary || customers.length === 0;
  const [customerId, setCustomerId] = useState(preset.customerId ?? "");
  const [projectId, setProjectId] = useState(preset.projectId ?? "");
  const [projects, setProjects] = useState<Project[]>([]);
  const [shared, setShared] = useState(false);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasProjects || !customerId) return setProjects([]);
    let cancelled = false;
    void listProjects({ customerId }).then((res) => {
      if (!cancelled && res.ok) setProjects(res.data.projects);
    });
    return () => {
      cancelled = true;
    };
  }, [hasProjects, customerId]);

  const good = picked.filter((p) => !p.problem);
  const customerName = customers.find((c) => c.id === customerId)?.name;
  const ready = good.length > 0 && (toLibrary || customerId);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setError(null);
    const failed: string[] = [];
    let done = 0;
    setSending({ done, total: good.length });
    for (const p of good) {
      const res = toLibrary
        ? await uploadLibraryFile(p.file)
        : await uploadCustomerFile(customerId, p.file, hasPortal && shared, projectId || null);
      if (!res.ok) failed.push(`${p.file.name}: ${res.error}`);
      done += 1;
      setSending({ done, total: good.length });
    }
    setSending(null);
    const added = good.length - failed.length;
    if (failed.length > 0) {
      setPicked(picked.filter((p) => failed.some((f) => f.startsWith(`${p.file.name}:`))));
      setError(`${failed.length === 1 ? "One file wasn’t" : `${failed.length} files weren’t`} added. ${failed.join(" ")}`);
    }
    if (added > 0) {
      const files = added === 1 ? good[0]!.file.name : `${added} files`;
      notify(
        toLibrary
          ? `${files} added to your library`
          : shared && hasPortal
            ? `${files} shared with ${customerName ?? "them"}`
            : `${files} added to ${customerName ?? "the customer"}, private to your team`,
      );
      if (failed.length === 0) await onDone({ customerId: toLibrary ? null : customerId });
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      {customers.length > 0 && (
        <fieldset className="dest">
          <legend className="field__label">Where they go</legend>
          <label className="check">
            <input type="radio" name="dest" checked={!toLibrary} onChange={() => setToLibrary(false)} />
            <span>A customer</span>
          </label>
          <label className="check">
            <input type="radio" name="dest" checked={toLibrary} onChange={() => setToLibrary(true)} />
            <span>Your library: templates, brand files and anything not for one customer</span>
          </label>
        </fieldset>
      )}
      {!toLibrary && (
        <>
          <Field label="Customer">
            <select
              required
              value={customerId}
              onChange={(e) => {
                setCustomerId(e.target.value);
                setProjectId("");
              }}
            >
              <option value="">Choose a customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          {hasProjects && customerId && projects.length > 0 && (
            <Field label="Project" hint="Optional.">
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">No project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {hasPortal && customerId && (
            <label className="check">
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
              <span>Show them in {customerName ? possessive(customerName) : "their"} portal</span>
            </label>
          )}
        </>
      )}
      <FilePicker picked={picked} onChange={setPicked} disabled={sending !== null} />
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={!ready || sending !== null}>
          {sending
            ? `Uploading ${Math.min(sending.done + 1, sending.total)} of ${sending.total}…`
            : good.length > 1
              ? `Upload ${good.length} files`
              : "Upload"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ——— All documents ——— */

const VIEWS: Array<{ key: DocumentView; label: string }> = [
  { key: "all", label: "All" },
  { key: "from_customers", label: "From customers" },
  { key: "shared", label: "Shared" },
  { key: "private", label: "Private" },
  { key: "library", label: "Library" },
];

const EMPTY: Record<DocumentView, { title: string; body: string }> = {
  all: {
    title: "No files yet",
    body: "Upload a proposal, a brand guide or a template. Files customers send from their portal land here too.",
  },
  from_customers: { title: "Nothing from customers yet", body: "Files customers send from their portal appear here." },
  shared: { title: "Nothing shared yet", body: "Files you show in a customer’s portal appear here." },
  private: { title: "No private files", body: "Files you keep on a customer without showing them appear here." },
  library: {
    title: "Your library is empty",
    body: "Keep templates, brand files and price lists here. Customers never see the library.",
  },
};

export function DocumentsPage() {
  const { activeBusiness } = useWorkspace();
  const hasProjects = activeBusiness.modules.includes("projects");
  const hasPortal = activeBusiness.modules.includes("portal");
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find((v) => v.key === params.get("view"))?.key ?? "all") as DocumentView;
  const customerId = params.get("customer") ?? "";
  const projectId = params.get("project") ?? "";
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [docs, setDocs] = useState<DocumentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [upload, setUpload] = useState<Preset | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(query.trim()), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    void listCustomers().then((res) => {
      if (res.ok) setCustomers(res.data.customers.filter((c) => c.status !== "archived"));
    });
  }, []);

  useEffect(() => {
    if (!hasProjects || !customerId) return setProjects([]);
    let cancelled = false;
    void listProjects({ customerId }).then((res) => {
      if (!cancelled && res.ok) setProjects(res.data.projects);
    });
    return () => {
      cancelled = true;
    };
  }, [hasProjects, customerId]);

  const load = useCallback(async () => {
    setError(null);
    const res = await listDocuments({
      view,
      customerId: customerId || undefined,
      projectId: projectId || undefined,
      q: q || undefined,
    });
    if (res.ok) setDocs(res.data.documents);
    else setError(res.error);
  }, [view, customerId, projectId, q]);

  useEffect(() => {
    void load();
  }, [load]);

  // The New menu lands here with ?upload=1 (and the open customer, if any).
  useEffect(() => {
    if (params.get("upload") !== "1") return;
    setUpload({ customerId: params.get("customer") ?? undefined, library: view === "library" });
    const next = new URLSearchParams(params);
    next.delete("upload");
    setParams(next, { replace: true });
  }, [params, setParams, view]);

  function setParam(key: string, value: string) {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    if (key === "customer") p.delete("project");
    // The library belongs to no customer: picking one leaves the library view.
    if ((key === "customer" || key === "project") && value && p.get("view") === "library") p.delete("view");
    setParams(p, { replace: true });
  }

  const { actionsFor, view: openDoc, dialogs } = useDocActions({ reload: load, hasProjects, hasPortal });
  const filtered = Boolean(q || customerId || projectId);
  const customerName = customers.find((c) => c.id === customerId)?.name;

  return (
    <>
      <PageHeader
        title="Documents"
        description="Every file across your customers, and your own library. Customers only see what you show in their portal."
        actions={
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setUpload({ customerId: customerId || undefined, projectId: projectId || undefined, library: view === "library" })}
          >
            <Icon name="upload" />
            Upload
          </button>
        }
      />

      <div className="toolbar docs-toolbar">
        <label className="search">
          <Icon name="search" />
          <span className="search__label">Search</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="File names"
            aria-label="Search documents"
          />
        </label>
        {view !== "library" && customers.length > 0 && (
          <label className="docs-filter">
            <span className="visually-hidden">Customer</span>
            <select className="select-inline" value={customerId} onChange={(e) => setParam("customer", e.target.value)} aria-label="Customer">
              <option value="">All customers</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {view !== "library" && customerId && projects.length > 0 && (
          <label className="docs-filter">
            <span className="visually-hidden">Project</span>
            <select className="select-inline" value={projectId} onChange={(e) => setParam("project", e.target.value)} aria-label="Project">
              <option value="">All their files</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="views" role="tablist" aria-label="Which files">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={view === v.key ? "view view--active" : "view"}
            onClick={() => {
              const p = new URLSearchParams(params);
              if (v.key === "all") p.delete("view");
              else p.set("view", v.key);
              if (v.key === "library") {
                p.delete("customer");
                p.delete("project");
              }
              setParams(p, { replace: true });
            }}
          >
            {v.label}
          </button>
        ))}
      </div>

      <section className="frame docs-frame" aria-label="Documents">
        {error && (
          <div className="frame__state">
            <p>Documents didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {!error && docs === null && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {!error && docs !== null && docs.length === 0 && (
          <div className="frame__state">
            {filtered ? (
              <>
                <p className="frame__state-title">
                  {q ? `Nothing matches “${q}”` : `No files here for ${customerName ?? "this customer"}`}
                </p>
                <p>{q ? "Try part of the file name." : "Upload one, or look in another view."}</p>
              </>
            ) : (
              <>
                <p className="frame__state-title">{EMPTY[view].title}</p>
                <p>{EMPTY[view].body}</p>
              </>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setUpload({ customerId: customerId || undefined, projectId: projectId || undefined, library: view === "library" })}
            >
              <Icon name="upload" />
              Upload
            </button>
          </div>
        )}
        {!error && docs !== null && docs.length > 0 && (
          <ul className="rows drows">
            {docs.map((d) => (
              <DocRow
                key={`${d.source}-${d.id}`}
                doc={d}
                showCustomer={!customerId}
                showProject={!projectId}
                actions={actionsFor(d)}
                onView={openDoc}
              />
            ))}
          </ul>
        )}
      </section>

      <SlideOver open={upload !== null} title="Upload files" onClose={() => setUpload(null)}>
        {upload && (
          <UploadForm
            preset={upload}
            customers={customers}
            onCancel={() => setUpload(null)}
            onDone={async () => {
              setUpload(null);
              await load();
            }}
          />
        )}
      </SlideOver>
      {dialogs}
    </>
  );
}

/* ——— A project's files ——— */

/** The files on one project, inside the project panel. New files go on the project's customer. */
export function ProjectFiles({
  projectId,
  customerId,
  customerName,
  customerVisible,
}: {
  projectId: string;
  customerId: string;
  customerName: string;
  /** Whether the project itself shows in their portal. */
  customerVisible: boolean;
}) {
  const { activeBusiness, notify } = useWorkspace();
  const hasPortal = activeBusiness.modules.includes("portal");
  const [docs, setDocs] = useState<DocumentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [shared, setShared] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const res = await listDocuments({ projectId });
    if (res.ok) setDocs(res.data.documents);
    else setError(res.error);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const { actionsFor, view, dialogs } = useDocActions({ reload: load, hasProjects: true, hasPortal });
  const good = picked.filter((p) => !p.problem);

  async function send() {
    setSending(true);
    const failed: string[] = [];
    for (const p of good) {
      const res = await uploadCustomerFile(customerId, p.file, hasPortal && shared, projectId);
      if (!res.ok) failed.push(`${p.file.name}: ${res.error}`);
    }
    setSending(false);
    const added = good.length - failed.length;
    setPicked(picked.filter((p) => failed.some((f) => f.startsWith(`${p.file.name}:`))));
    if (failed.length > 0) notify(`${failed.join(" ")}`, "error");
    if (added > 0) {
      notify(
        `${added === 1 ? good[0]!.file.name : `${added} files`} added${shared && hasPortal ? `, shared with ${customerName}` : ""}`,
      );
      await load();
    }
  }

  return (
    <section className="project__files" aria-label="Files">
      <h3 className="project__files-title">Files</h3>
      {error && <p className="form__error">Files didn’t load. {error}</p>}
      {docs === null && !error && <span className="skeleton" style={{ width: "40%" }} />}
      {docs !== null && docs.length === 0 && <p className="project__files-none">No files on this project yet.</p>}
      {docs !== null && docs.length > 0 && (
        <ul className="rows drows drows--compact">
          {docs.map((d) => (
            <DocRow key={d.id} doc={d} showCustomer={false} showProject={false} actions={actionsFor(d)} onView={view} />
          ))}
        </ul>
      )}
      <FilePicker picked={picked} onChange={setPicked} disabled={sending} />
      {good.length > 0 && (
        <div className="project__files-send">
          {hasPortal && (
            <label className="check">
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
              <span>
                Show in {possessive(customerName)} portal
                {!customerVisible ? " (the project itself is hidden from them)" : ""}
              </span>
            </label>
          )}
          <button type="button" className="btn btn--primary btn--sm" disabled={sending} onClick={() => void send()}>
            {sending ? "Uploading…" : good.length > 1 ? `Add ${good.length} files` : "Add file"}
          </button>
        </div>
      )}
      {dialogs}
    </section>
  );
}
