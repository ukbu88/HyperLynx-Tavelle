import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { PAGE_KINDS, UNTITLED, type PageKind, type PageSummary } from "@tavelle/contracts";
import { createPage, listPages } from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Icon, PageHeader } from "./ui";

export const KIND_LABEL: Record<PageKind, string> = Object.fromEntries(
  PAGE_KINDS.map((k) => [k.key, k.label]),
) as Record<PageKind, string>;

/** The order templates are offered in: what gets written most comes first. */
const TEMPLATE_ORDER: PageKind[] = ["meeting", "brief", "sop", "idea", "note"];

const UPDATED = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short" });
const UPDATED_TIME = new Intl.DateTimeFormat("en-AU", { hour: "numeric", minute: "2-digit" });

export function updatedLabel(at: string) {
  const date = new Date(at);
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? `Today, ${UPDATED_TIME.format(date).replace(" ", "")}`
    : UPDATED.format(date);
}

/* ——— Starting a page ——— */

export function NewPageMenu({
  kinds = TEMPLATE_ORDER,
  customerId,
  projectId,
  parentId,
  label = "New page",
  className = "btn btn--primary",
  icon = true,
}: {
  kinds?: PageKind[];
  customerId?: string;
  projectId?: string;
  parentId?: string;
  label?: string;
  className?: string;
  icon?: boolean;
}) {
  const navigate = useNavigate();
  const { notify } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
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

  async function start(kind: PageKind) {
    setOpen(false);
    setBusy(true);
    const res = await createPage({ kind, customerId, projectId, parentId });
    setBusy(false);
    if (!res.ok) return notify(`The page wasn’t made. ${res.error}`, "error");
    navigate(`/app/pages/${res.data.page.id}`);
  }

  return (
    <div className="popover-anchor" ref={ref}>
      <button
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => (kinds.length === 1 ? void start(kinds[0]!) : setOpen(!open))}
      >
        {icon && <Icon name="plus" />}
        {busy ? "Starting…" : label}
      </button>
      {open && (
        <div className="switcher__menu barmenu__menu pages-menu" role="menu" aria-label="Start from">
          {kinds.map((k) => (
            <button key={k} type="button" role="menuitem" className="switcher__item" onClick={() => void start(k)}>
              <span className="switcher__item-name">{KIND_LABEL[k]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ——— One page in a list ——— */

const KIND_CHIP: Record<PageKind, string> = {
  meeting: "MEET",
  brief: "BRIEF",
  sop: "SOP",
  idea: "IDEA",
  note: "NOTE",
};

function cleanPreview(text: string) {
  return text.replace(/(^|\s)@(?=\S)/g, "$1").trim();
}

export function PageRow({ page, showLinks = true }: { page: PageSummary; showLinks?: boolean }) {
  const about = [page.customerName, page.projectName].filter(Boolean).join(" · ");
  const snippet = page.preview ? cleanPreview(page.preview) : "";
  return (
    <li>
      <Link className="prow" to={`/app/pages/${page.id}`}>
        <span className={`pchip pchip--${page.kind}`} aria-hidden="true">
          {KIND_CHIP[page.kind]}
        </span>
        <span className="prow__stack">
          <span className={page.title ? "prow__title" : "prow__title prow__title--empty"}>
            {page.title || UNTITLED}
          </span>
          <span className="prow__sub">
            {KIND_LABEL[page.kind]}
            {showLinks && about ? ` · ${about}` : ""}
            {snippet ? ` · ${snippet}` : ""}
          </span>
        </span>
        <span className="prow__when num">{updatedLabel(page.updatedAt)}</span>
      </Link>
    </li>
  );
}

/* ——— All pages ——— */

type View = "all" | PageKind;

export function PagesPage() {
  const { activeBusiness, notify } = useWorkspace();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = (params.get("kind") as View | null) ?? "all";
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [pages, setPages] = useState<PageSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Searching waits for a pause in typing.
  useEffect(() => {
    const t = window.setTimeout(() => setQ(query.trim()), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  const load = useCallback(async () => {
    setError(null);
    const res = await listPages({
      kind: view === "all" ? undefined : view,
      top: !q,
      q: q || undefined,
    });
    if (res.ok) setPages(res.data.pages);
    else setError(res.error);
  }, [view, q]);

  useEffect(() => {
    void load();
  }, [load]);

  // The New menu lands here with ?new=1: start a page straight away.
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!wantsNew) return;
    const customerId = params.get("customer") ?? undefined;
    const next = new URLSearchParams(params);
    next.delete("new");
    next.delete("customer");
    setParams(next, { replace: true });
    void createPage({ kind: "note", customerId }).then((res) => {
      if (res.ok) navigate(`/app/pages/${res.data.page.id}`);
      else notify(`The page wasn’t made. ${res.error}`, "error");
    });
  }, [wantsNew, params, setParams, navigate, notify]);

  function pick(next: View) {
    const p = new URLSearchParams(params);
    if (next === "all") p.delete("kind");
    else p.set("kind", next);
    setParams(p, { replace: true });
  }

  const views: Array<{ key: View; label: string }> = [
    { key: "all", label: "All" },
    ...TEMPLATE_ORDER.map((k) => ({ key: k, label: PAGE_KINDS.find((p) => p.key === k)!.plural })),
  ];

  return (
    <>
      <PageHeader
        title="Pages"
        actions={<NewPageMenu kinds={view === "all" ? TEMPLATE_ORDER : [view]} />}
      />

      <div className="toolbar">
        <label className="search">
          <Icon name="search" />
          <span className="visually-hidden">Search pages</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pages…"
            aria-label="Search pages"
          />
        </label>
      </div>

      <div className="views" role="tablist" aria-label="Kinds of page">
        {views.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={view === v.key ? "view view--active" : "view"}
            onClick={() => pick(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      <section className="frame" aria-label="Pages">
        {error && (
          <div className="frame__state">
            <p>Pages didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {!error && pages === null && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {!error && pages !== null && pages.length === 0 && (
          <div className="frame__state">
            {q ? (
              <>
                <p className="frame__state-title">Nothing matches “{q}”</p>
                <p>Try fewer words, or look in another kind of page.</p>
              </>
            ) : (
              <>
                <p className="frame__state-title">
                  {view === "all" ? "No pages yet" : `No ${PAGE_KINDS.find((p) => p.key === view)!.plural.toLowerCase()} yet`}
                </p>
                <p>Start from a template. Checklists in a page can become tasks.</p>
                <div className="pages-starts">
                  {(view === "all" ? TEMPLATE_ORDER : [view]).map((k) => (
                    <NewPageMenu key={k} kinds={[k]} label={KIND_LABEL[k]} className="btn btn--ghost btn--sm" />
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {!error && pages !== null && pages.length > 0 && (
          <ul className="rows">
            {pages.map((p) => (
              <PageRow key={p.id} page={p} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/* ——— Pages on a customer or project ——— */

export function LinkedPages({
  customerId,
  projectId,
  projectCustomerId,
  title = "Pages",
  kinds = ["meeting", "brief", "note"],
}: {
  customerId?: string;
  projectId?: string;
  /** A project's customer: new pages go on them too, but the list stays the project's. */
  projectCustomerId?: string;
  title?: string;
  kinds?: PageKind[];
}) {
  const [pages, setPages] = useState<PageSummary[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listPages({ customerId, projectId }).then((res) => {
      if (!cancelled && res.ok) setPages(res.data.pages);
    });
    return () => {
      cancelled = true;
    };
  }, [customerId, projectId]);

  return (
    <section className={customerId && !projectId ? "frame factcard" : "frame"} aria-label={title}>
      <div className="frame__head">
        <h2 className="frame__title">{title}</h2>
        <NewPageMenu
          kinds={kinds}
          customerId={customerId ?? projectCustomerId}
          projectId={projectId}
          label="Write"
          className="link-btn link-btn--sm"
          icon={false}
        />
      </div>
      {pages === null ? (
        <p className="dash__none dash__none--pad">
          <span className="skeleton" style={{ width: "40%" }} />
        </p>
      ) : pages.length === 0 ? (
        <p className="dash__none dash__none--pad">
          {projectId ? "No brief or notes for this project yet." : "No notes, briefs or pages about them yet."}
        </p>
      ) : (
        <ul className="rows">
          {pages.slice(0, 6).map((p) => (
            <PageRow key={p.id} page={p} showLinks={!customerId} />
          ))}
        </ul>
      )}
    </section>
  );
}
