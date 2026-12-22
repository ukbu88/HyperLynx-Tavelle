import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { Customer, CustomerStatus } from "@tavelle/contracts";
import { createClientNote, createContact, createCustomer, listCustomers } from "../lib/api";
import { fetchApiCached, getViewCache, invalidateViewCache, setViewCache } from "../lib/view-cache";
import { useWorkspace } from "./AppLayout";
import { LeadForm } from "./CustomerJourney";
import { CustomersImportForm } from "./CustomersImport";
import { PageGate } from "./PageGate";
import {
  Field,
  Icon,
  PAGE_SIZE,
  PageHeader,
  Pager,
  SegmentedControl,
  SlideOver,
  StatusBadge,
  formatDate,
  splitJobTitle,
} from "./ui";

type View = "all" | "prospect" | "active" | "archived";
const VIEWS: Array<{ key: View; label: string }> = [
  { key: "all", label: "All" },
  { key: "prospect", label: "New" },
  { key: "active", label: "Active" },
  { key: "archived", label: "Archived" },
];

function normalizeView(raw: string | null): View {
  if (raw === "current" || !raw) return "all";
  return VIEWS.some((v) => v.key === raw) ? (raw as View) : "all";
}

function inView(status: CustomerStatus, view: View) {
  if (view === "all") return status !== "archived";
  return status === view;
}

const NOISE_TAGS = new Set(["website", "enquiry", "booking-request", "confirmed-booking"]);

function pickTags(tags: string[]): string[] {
  const clean = tags.filter((t) => !NOISE_TAGS.has(t.toLowerCase()));
  return (clean.length > 0 ? clean : tags).slice(0, 2);
}

type SortKey = "name" | "updatedAt";

export function CustomersPage() {
  const { activeBusiness, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const [customers, setCustomers] = useState<Customer[] | null>(
    () => getViewCache<Customer[]>(activeBusiness.id, "customers") ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const view = normalizeView(params.get("view"));
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({
    key: "updatedAt",
    dir: "desc",
  });
  const [page, setPage] = useState(1);
  const searchRef = useRef<HTMLInputElement>(null);
  const creating = params.get("new") === "1";
  const addingLead = params.get("new") === "lead";
  const [importing, setImporting] = useState(false);
  const navigate = useNavigate();

  const load = useCallback(
    async (force = false) => {
      setError(null);
      const res = await fetchApiCached(activeBusiness.id, "customers", listCustomers, {
        force,
        map: (d) => d.customers,
      });
      if (res.ok) {
        setCustomers(res.data.customers);
        setViewCache(activeBusiness.id, "customers", res.data.customers);
      } else setError(res.error);
    },
    [activeBusiness.id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // "/" focuses search unless the user is already typing somewhere.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      searchRef.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = (customers ?? []).filter((c) => {
      if (!inView(c.status, view)) return false;
      if (q === "") return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.primaryPhone ?? "").toLowerCase().includes(q) ||
        (c.primaryEmail ?? "").toLowerCase().includes(q) ||
        (c.openJobTitle ?? "").toLowerCase().includes(q) ||
        (c.openJobStage ?? "").toLowerCase().includes(q) ||
        (c.externalId ?? "").toLowerCase().includes(q) ||
        (c.source ?? "").toLowerCase().includes(q) ||
        (c.industry ?? "").toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    const dir = sort.dir === "asc" ? 1 : -1;
    return rows.sort((a, b) =>
      sort.key === "name"
        ? a.name.localeCompare(b.name) * dir
        : (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0) * dir,
    );
  }, [customers, query, view, sort]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const filtering = query.trim() !== "" || view !== "all";
  const counts = useMemo(() => {
    const out = {} as Record<View, number>;
    for (const v of VIEWS) out[v.key] = (customers ?? []).filter((c) => inView(c.status, v.key)).length;
    return out;
  }, [customers]);

  useEffect(() => {
    setPage(1);
  }, [query, view]);

  function setView(next: View) {
    setParams(next === "all" ? {} : { view: next }, { replace: true });
  }

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "name" ? "asc" : "desc" },
    );
  }

  function clearFilters() {
    setQuery("");
    setView("all");
  }

  function setCreating(open: boolean) {
    const next: Record<string, string> = view === "all" ? {} : { view };
    if (open) next.new = "1";
    setParams(next, { replace: true });
  }

  function sortAria(key: SortKey) {
    if (sort.key !== key) return "none" as const;
    return sort.dir === "asc" ? ("ascending" as const) : ("descending" as const);
  }

  return (
    <PageGate ready={customers !== null || error !== null}>
      <PageHeader
        title="Customers"
        actions={
          <div className="section-bar__actions">
            <button
              type="button"
              className="btn btn--ghost hide-xs"
              onClick={() => setImporting(true)}
            >
              Import CSV
            </button>
            <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New<span className="hide-xs"> customer</span>
            </button>
          </div>
        }
      />

      <div className="toolbar">
        <label className="search">
          <Icon name="search" />
          <span className="search__label">Search</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, phone, device or ref"
            aria-label="Search customers"
          />
          <kbd className="search__kbd" aria-hidden="true">
            /
          </kbd>
        </label>
      </div>

      <div className="views views--fit" role="tablist" aria-label="Customer views">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={view === v.key ? "view view--active" : "view"}
            onClick={() => setView(v.key)}
          >
            {v.label}
            {customers !== null && <span className="view__count">{counts[v.key]}</span>}
          </button>
        ))}
      </div>

      <section className="frame" aria-label="Customer list">
        <div className="frame__scroll">
          <table className="table table--cards cust-table">
            <thead>
              <tr>
                <th scope="col" aria-sort={sortAria("name")}>
                  <button type="button" className="th-btn" onClick={() => toggleSort("name")}>
                    Customer
                    <SortMark active={sort.key === "name"} dir={sort.dir} />
                  </button>
                </th>
                <th scope="col" className="col-wide">
                  Contact
                </th>
                <th scope="col">Status</th>
                <th scope="col" aria-sort={sortAria("updatedAt")}>
                  <button
                    type="button"
                    className="th-btn"
                    onClick={() => toggleSort("updatedAt")}
                  >
                    Updated
                    <SortMark active={sort.key === "updatedAt"} dir={sort.dir} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {customers === null &&
                !error &&
                [0, 1, 2, 3].map((i) => (
                  <tr key={i} aria-hidden="true">
                    <td colSpan={4}>
                      <span className="skeleton" style={{ width: `${42 - i * 6}%` }} />
                    </td>
                  </tr>
                ))}
              {rows.map((c) => {
                const job = c.openJobTitle ? splitJobTitle(c.openJobTitle) : null;
                const displayTags = pickTags(c.tags);
                return (
                  <tr key={c.id} className="table__row cust-row">
                    <th scope="row">
                      <Link className="cust-row__main" to={`/app/customers/${c.id}`}>
                        <span className="cust-row__title">
                          <span className="cust-row__name">{c.name}</span>
                          <Icon name="chevronRight" className="row-link__chev" />
                        </span>
                        {job ? (
                          <span className="cust-row__sub">
                            <span className="cust-row__job">{job.title}</span>
                            {c.openJobStage && (
                              <span className="cust-row__stage">{c.openJobStage}</span>
                            )}
                            {c.openJobCount > 1 && (
                              <span className="muted">+{c.openJobCount - 1}</span>
                            )}
                          </span>
                        ) : c.primaryPhone || c.primaryEmail ? (
                          <span className="cust-row__sub">
                            <span>{c.primaryPhone ?? c.primaryEmail}</span>
                          </span>
                        ) : null}
                      </Link>
                    </th>
                    <td className="col-wide">
                      <div className="cust-row__contact">
                        {c.primaryPhone && (
                          <a
                            className="cust-row__phone num"
                            href={`tel:${c.primaryPhone}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Icon name="phone" />
                            {c.primaryPhone}
                          </a>
                        )}
                        {!c.primaryPhone && c.primaryEmail && (
                          <span className="cust-row__email">{c.primaryEmail}</span>
                        )}
                        {displayTags.length > 0 && (
                          <span className="taglist">
                            {displayTags.map((t) => (
                              <span key={t} className="tag">
                                {t}
                              </span>
                            ))}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="cust-row__status">
                      <StatusBadge status={c.status} />
                      {c.primaryPhone && (
                        <a
                          className="cust-call-btn"
                          href={`tel:${c.primaryPhone}`}
                          aria-label={`Call ${c.name}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Icon name="phone" />
                        </a>
                      )}
                    </td>
                    <td className="num table__meta-cell">{formatDate(c.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {error && (
          <div className="frame__state">
            <p>The customer list didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {customers !== null && !error && customers.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No customers in {activeBusiness.name} yet</p>
            <p>Add the first customer to track enquiries, messages and repairs.</p>
            <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New customer
            </button>
          </div>
        )}
        {customers !== null && customers.length > 0 && visible.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No customers match</p>
            <p>Nothing fits the current search and view.</p>
            <button type="button" className="btn btn--ghost" onClick={clearFilters}>
              Show all customers
            </button>
          </div>
        )}

        <Pager
          total={visible.length}
          page={current}
          onPage={setPage}
          noun="customer"
          note={
            filtering && customers && visible.length !== customers.length
              ? `(of ${customers.length} in total)`
              : undefined
          }
        />
      </section>

      <SlideOver open={addingLead} title="New lead" onClose={() => setCreating(false)}>
        {addingLead && (
          <LeadForm
            onCancel={() => setCreating(false)}
            onAdded={(customerId) => {
              invalidateViewCache(activeBusiness.id, "customers");
              invalidateViewCache(activeBusiness.id, "overview:");
              notify("Lead added");
              navigate(`/app/customers/${customerId}`);
            }}
          />
        )}
      </SlideOver>

      <SlideOver open={creating} title="New customer" onClose={() => setCreating(false)}>
        <NewCustomerForm businessName={activeBusiness.name} onCancel={() => setCreating(false)} />
      </SlideOver>

      <SlideOver open={importing} title="Import customers from CSV" onClose={() => setImporting(false)}>
        {importing && (
          <CustomersImportForm
            onCancel={() => setImporting(false)}
            onImported={async (count) => {
              setImporting(false);
              invalidateViewCache(activeBusiness.id, "overview:");
              notify(`Imported ${count} ${count === 1 ? "customer" : "customers"}`);
              await load(true);
            }}
          />
        )}
      </SlideOver>
    </PageGate>
  );
}

function SortMark({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  return (
    <span className={active ? "sort-mark sort-mark--active" : "sort-mark"} aria-hidden="true">
      {active && dir === "asc" ? "↑" : "↓"}
    </span>
  );
}

function NewCustomerForm({
  businessName,
  onCancel,
}: {
  businessName: string;
  onCancel: () => void;
}) {
  const { notify } = useWorkspace();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<CustomerStatus>("prospect");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;
    setSaving(true);
    setError(null);
    const res = await createCustomer({
      name: cleanName,
      status,
      customerType: "individual",
    });
    if (!res.ok) {
      setSaving(false);
      setError(`The customer wasn’t added. ${res.error}`);
      return;
    }
    const customer = res.data.customer;
    if (phone.trim() || email.trim()) {
      const contactRes = await createContact({
        clientId: customer.id,
        name: cleanName,
        email: email.trim() || null,
        phone: phone.trim() || null,
        isPrimary: true,
      });
      if (!contactRes.ok) {
        notify(`${customer.name} was added, but contact details weren’t saved.`, "error");
      }
    }
    if (note.trim()) {
      await createClientNote({
        clientId: customer.id,
        body: note.trim(),
        visibility: "internal",
      });
    }
    notify(`${customer.name} added to ${businessName}`);
    navigate(`/app/customers/${customer.id}`);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Name">
        <input
          type="text"
          required
          maxLength={200}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Jordan Lee"
        />
      </Field>

      <div className="form__pair">
        <Field label="Phone">
          <input
            type="tel"
            inputMode="tel"
            maxLength={40}
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0412 345 678"
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="jordan@email.com"
          />
        </Field>
      </div>

      <div className="field">
        <span className="field__label">Status</span>
        <SegmentedControl
          label="Customer status"
          value={status}
          options={[
            { value: "prospect", label: "New" },
            { value: "active", label: "Active" },
          ]}
          onChange={(v) => setStatus(v)}
        />
      </div>

      <Field label="Device or note (optional)">
        <textarea
          rows={3}
          maxLength={4000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="iPhone 15 — cracked screen, wants pickup"
        />
      </Field>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}

      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving || !name.trim()}>
          {saving ? "Adding…" : "Add customer"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
