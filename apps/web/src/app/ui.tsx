import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type SVGProps,
} from "react";
import {
  MODULE_CATALOG,
  type BusinessKind,
  type CustomerStatus,
} from "@tavelle/contracts";

/* ——— Icons (16px grid, 1.5 stroke) ——— */

const PATHS = {
  menu: "M2 4.5h12M2 8h12M2 11.5h12",
  tasks: "M2.5 3.5h3v3h-3zM2.5 9.5h3v3h-3zM8 5h5.5M8 11h5.5",
  calendar: "M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3",
  page: "M4 1.5h5L12.5 5v9.5H4zM9 1.5V5h3.5M6 8h4.5M6 10.5h4.5",
  chevronLeftSm: "M10 3.5L5.5 8 10 12.5",
  circle: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z",
  close: "M3.5 3.5l9 9M12.5 3.5l-9 9",
  search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.6 10.6L14 14",
  plus: "M8 3v10M3 8h10",
  chevronRight: "M6 3.5L10.5 8 6 12.5",
  chevronDown: "M3.5 6L8 10.5 12.5 6",
  chevronLeft: "M10 3.5L5.5 8 10 12.5",
  message: "M2.5 3h11v8H7.5l-3 2.5V11h-2z",
  upload: "M8 10.5v-8M4.5 6L8 2.5 11.5 6M2.5 10.5v3h11v-3",
  file: "M4 1.5h5L12.5 5v9.5H4zM9 1.5V5h3.5",
  check: "M3 8.5l3.2 3.2L13 4.8",
  overview: "M2.5 2.5h4.5v6H2.5zM9 2.5h4.5v3.5H9zM9 8h4.5v5.5H9zM2.5 10.5h4.5v3H2.5z",
  customers:
    "M6 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1.5 13.5c0-2.2 2-3.8 4.5-3.8s4.5 1.6 4.5 3.8M11 7.2a2.2 2.2 0 0 0 0-4.4M12.2 9.9c1.4.5 2.3 1.8 2.3 3.6",
  settings:
    "M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7M10.5 6.2a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM5.5 13.2a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z",
  filter: "M2 3.5h12M4.5 8h7M6.5 12.5h3",
  mail: "M2 3.5h12v9H2zM2 4l6 5 6-5",
  phone:
    "M3.2 2.5h2.6l1 3-1.6 1.1a8 8 0 0 0 3.2 3.2l1.1-1.6 3 1v2.6c0 .6-.5 1.2-1.2 1.2C6.6 13 3 9.4 2 4.7c0-.7.5-1.2 1.2-1.2z",
  signOut: "M6 2.5H3v11h3M10 5l3 3-3 3M13 8H6.5",
  businesses: "M2.5 13.5v-8h5v8M7.5 13.5v-11h6v11M1.5 13.5h13M4.5 8h1M4.5 10.5h1M10 5.5h1M10 8h1M10 10.5h1",
  people:
    "M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c0-2.3 2.2-4 5-4s5 1.7 5 4",
  pipeline: "M2.5 2.5h3v11h-3zM6.5 2.5h3v7h-3zM10.5 2.5h3v9h-3z",
  projects: "M2.5 3.5h11M2.5 8h6.5M2.5 12.5h4M10 11l1.5 1.5 2.5-3",
  finance: "M2.5 13.5h11M4 11V7.5M8 11V3.5M12 11V6",
  arrowUp: "M8 13V3M4 7l4-4 4 4",
  arrowDown: "M8 3v10M4 9l4 4 4-4",
  shield: "M8 1.8l5 1.9v3.8c0 3.1-2.1 5.5-5 6.7-2.9-1.2-5-3.6-5-6.7V3.7z",
  documents: "M1.5 3.5h4.5l1.5 1.5h7v8.5h-13zM1.5 7h13",
  download: "M8 2.5v8M4.5 7L8 10.5 11.5 7M2.5 13.5h11",
  more: "M3 8a.75.75 0 1 0 1.5 0A.75.75 0 0 0 3 8zm4.25 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0zm4.25 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0z",
  spark: "M8 1.5l1.7 4.8L14.5 8l-4.8 1.7L8 14.5l-1.7-4.8L1.5 8l4.8-1.7z",
  history: "M8 14A6 6 0 1 0 2 8M2 8l-1.5-1.5M2 8l2-1.5M8 4.8V8l2.2 1.5",
  trash: "M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5",
  camera: "M2 5.5h2.2l1-1.8h5.6l1 1.8H14v7.5H2zM8 11.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z",
  globe: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM2.2 8h11.6M8 2c1.8 1.6 2.6 3.7 2.6 6S9.8 12.4 8 14C6.2 12.4 5.4 10.3 5.4 8S6.2 3.6 8 2z",
  bell: "M8 2a4 4 0 0 0-4 4v2.6L2.5 11h11L12 8.6V6a4 4 0 0 0-4-4zM6.5 12.5a1.5 1.5 0 0 0 3 0",
  clock: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 4.8V8l2.2 1.4",
  bookmark: "M4 2.5h8v11L8 10.8 4 13.5z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  ...rest
}: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/* ——— Formatting ——— */

const DATE = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const DATE_TIME = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** True while a CSS media query matches. For layout that changes what is rendered, not just how. */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export function formatDate(iso: string) {
  return DATE.format(new Date(iso));
}

export function formatDateTime(iso: string) {
  return DATE_TIME.format(new Date(iso));
}

/** Two-letter monogram for a business or organisation plate. */
export function monogram(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "–";
  const first = words[0] ?? "";
  if (words.length === 1) {
    const caps = first.replace(/[^A-Z]/g, "");
    return (caps.length >= 2 ? caps.slice(0, 2) : first.slice(0, 2)).toUpperCase();
  }
  return ((first[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase();
}

/* ——— Status ——— */

const STATUS_LABEL: Record<CustomerStatus, string> = {
  prospect: "Prospect",
  active: "Active",
  inactive: "Inactive",
  archived: "Archived",
};

export function statusLabel(status: CustomerStatus) {
  return STATUS_LABEL[status];
}

export function StatusBadge({ status }: { status: CustomerStatus }) {
  return (
    <span className={`badge badge--${status}`}>
      <span className="badge__dot" aria-hidden="true" />
      {STATUS_LABEL[status]}
    </span>
  );
}

/* ——— Page header ——— */

export function PageHeader({
  title,
  description,
  crumbs,
  meta,
  actions,
}: {
  title: string;
  description?: string;
  crumbs?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head__text">
        {crumbs && <nav className="crumbs" aria-label="Breadcrumb">{crumbs}</nav>}
        <h1 className="page-head__title">{title}</h1>
        {description && <p className="page-head__desc">{description}</p>}
        {meta && <div className="page-head__meta">{meta}</div>}
      </div>
      {actions && <div className="page-head__actions">{actions}</div>}
    </header>
  );
}

/* ——— Animated native dialog hook (smooth enter + exit without snapping shut) ——— */

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function useAnimatedDialog(
  ref: React.RefObject<HTMLDialogElement | null>,
  open: boolean,
  exitMs: number,
  onAfterOpen?: (el: HTMLDialogElement) => void,
) {
  const [rendered, setRendered] = useState(open);
  const [state, setState] = useState<"opening" | "open" | "closing">(
    open && !prefersReducedMotion() ? "opening" : open ? "open" : "closing",
  );
  const afterOpenRef = useRef(onAfterOpen);
  afterOpenRef.current = onAfterOpen;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (open) {
      setRendered(true);
      if (!el.open) {
        el.showModal();
        afterOpenRef.current?.(el);
      }
      if (prefersReducedMotion()) {
        setState("open");
        return;
      }
      setState("opening");
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setState("open"));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    if (!el.open) {
      setRendered(false);
      return;
    }

    if (prefersReducedMotion()) {
      el.close();
      setRendered(false);
      setState("closing");
      return;
    }

    setState("closing");
    const timer = window.setTimeout(() => {
      if (el.open) el.close();
      setRendered(false);
    }, exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs, ref]);

  return { rendered, state };
}

/* ——— Slide-over (native dialog: focus trap, Esc, inert background) ——— */

export function SlideOver({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const cachedTitle = useRef(title);
  const cachedChildren = useRef(children);
  if (open) {
    cachedTitle.current = title;
    cachedChildren.current = children;
  }

  const { rendered, state } = useAnimatedDialog(ref, open, 190, (el) => {
    // showModal focuses the first focusable (the close button); start in the form instead.
    el.querySelector<HTMLElement>(
      ".slideover__body input, .slideover__body select, .slideover__body textarea",
    )?.focus();
  });

  return (
    <dialog
      ref={ref}
      className="slideover"
      data-state={state}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself) closes.
        if (e.target === ref.current) onClose();
      }}
    >
      {rendered && (
        <div className="slideover__panel">
          <div className="sheet-grabber" aria-hidden="true" />
          <div className="slideover__head">
            <h2 id={titleId} className="slideover__title">
              {open ? title : cachedTitle.current}
            </h2>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="slideover__body">{open ? children : cachedChildren.current}</div>
        </div>
      )}
    </dialog>
  );
}

/* ——— Centered modal (native dialog: focus trap, Esc, inert background) ——— */

export function CenterModal({
  open,
  title,
  headerActions,
  footer,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  headerActions?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const cachedTitle = useRef(title);
  const cachedActions = useRef(headerActions);
  const cachedFooter = useRef(footer);
  const cachedChildren = useRef(children);
  if (open) {
    cachedTitle.current = title;
    cachedActions.current = headerActions;
    cachedFooter.current = footer;
    cachedChildren.current = children;
  }

  const { rendered, state } = useAnimatedDialog(ref, open, 190);

  const activeFooter = open ? footer : cachedFooter.current;
  const activeActions = open ? headerActions : cachedActions.current;

  return (
    <dialog
      ref={ref}
      className="cmodal"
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
      {rendered && (
        <div className="cmodal__panel">
          <div className="sheet-grabber" aria-hidden="true" />
          <div className="cmodal__head">
            <h2 id={titleId} className="cmodal__title">
              {open ? title : cachedTitle.current}
            </h2>
            <div className="cmodal__head-actions">
              {activeActions}
              <button
                type="button"
                className="icon-btn"
                onClick={onClose}
                aria-label="Close"
              >
                <Icon name="close" />
              </button>
            </div>
          </div>
          <div className="cmodal__body">{open ? children : cachedChildren.current}</div>
          {activeFooter && <div className="cmodal__foot">{activeFooter}</div>}
        </div>
      )}
    </dialog>
  );
}

/* ——— Field ——— */

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  );
}

/* ——— Business vocabulary ——— */

const KIND_LABEL: Record<BusinessKind, string> = {
  service: "Service business",
  software: "Software business",
  custom: "Custom business",
};

export function kindLabel(kind: BusinessKind) {
  return KIND_LABEL[kind];
}

export function moduleName(key: string) {
  return MODULE_CATALOG.find((m) => m.key === key)?.name ?? key;
}

/** "Customers, Sales pipeline" or a plain fallback when nothing is on. */
export function moduleSummary(keys: readonly string[]) {
  return keys.length === 0 ? "No features on" : keys.map(moduleName).join(", ");
}

/* ——— Pager ——— */

export const PAGE_SIZE = 25;

export function Pager({
  total,
  page,
  onPage,
  noun,
  note,
}: {
  total: number;
  page: number;
  onPage: (page: number) => void;
  /** Singular noun, e.g. "customer". */
  noun: string;
  note?: string;
}) {
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pageCount <= 1 && !note) return null;
  const current = Math.min(page, pageCount);
  const from = (current - 1) * PAGE_SIZE + 1;
  const to = Math.min(current * PAGE_SIZE, total);
  return (
    <footer className="pager">
      <span className="pager__count">
        {total === 0 ? `0 ${noun}s` : `${from}–${to} of ${total}`}
        {note ? ` ${note}` : ""}
      </span>
      {pageCount > 1 && (
        <div className="pager__nav">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={current <= 1}
            onClick={() => onPage(current - 1)}
          >
            Previous
          </button>
          <span className="pager__page">
            Page {current} of {pageCount}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={current >= pageCount}
            onClick={() => onPage(current + 1)}
          >
            Next
          </button>
        </div>
      )}
    </footer>
  );
}

/* ——— Switch ——— */

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="switch"
      onClick={() => onChange(!checked)}
    >
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      <span className="switch__state" aria-hidden="true">
        {checked ? "On" : "Off"}
      </span>
    </button>
  );
}

/* ——— Confirm dialog ——— */

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  /** Names the action and its object, e.g. "Archive NexRail". */
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const cached = useRef({ title, body, confirmLabel });
  if (open) cached.current = { title, body, confirmLabel };
  const { rendered, state } = useAnimatedDialog(ref, open, 190);
  const shown = open ? { title, body, confirmLabel } : cached.current;

  return (
    <dialog
      ref={ref}
      className="confirm"
      data-state={state}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onCancel();
      }}
    >
      {rendered && (
        <div className="confirm__panel">
          <h2 id={titleId} className="confirm__title">
            {shown.title}
          </h2>
          <div className="confirm__body">{shown.body}</div>
          <div className="confirm__actions">
            <button type="button" className="btn btn--ghost" onClick={onCancel} autoFocus>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--danger"
              disabled={busy}
              onClick={onConfirm}
            >
              {shown.confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** 1.2 MB, 340 KB, 12 B */
export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className="progress">
      <div className="progress__text">
        <span className="progress__label">{label}</span>
        <span className="num">
          {done} of {total} done
        </span>
      </div>
      <div
        className="progress__track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div className="progress__bar" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/* ——— Frosted sliding segmented control ——— */

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; count?: number }>;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  return (
    <div
      className={className ? `seg ${className}` : "seg"}
      role="group"
      aria-label={label}
      data-pos={String(activeIdx)}
      style={
        {
          "--seg-count": options.length,
          "--seg-pos": activeIdx,
        } as CSSProperties
      }
    >
      <span className="seg__thumb" aria-hidden="true" />
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={opt.value === value}
          className={opt.value === value ? "seg__btn seg__btn--active" : "seg__btn"}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
          {opt.count !== undefined && <span className="seg__count num">{opt.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Strips inbound bracket prefixes like "[Booking] " into a clean display badge + title. */
export function splitJobTitle(raw: string): { kind: string | null; title: string } {
  const match = /^\[(Booking|Confirmed|Enquiry)\]\s*(.+)$/i.exec(raw.trim());
  if (!match) return { kind: null, title: raw.trim() };
  return { kind: match[1]!, title: match[2]!.trim() };
}
