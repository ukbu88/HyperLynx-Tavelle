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
import { createContact, createCustomer, listCustomers } from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { LeadForm } from "./CustomerJourney";
import { CustomersImportForm } from "./CustomersImport";
import {
  Field,
  Icon,
  PAGE_SIZE,
  PageHeader,
  Pager,
  SlideOver,
  StatusBadge,
  formatDate,
} from "./ui";

type View = "current" | "prospect" | "active" | "archived" | "all";
const VIEWS: Array<{ key: View; label: string }> = [
  { key: "current", label: "Current" },
  { key: "prospect", label: "Prospects" },
  { key: "active", label: "Active" },
  { key: "archived", label: "Archived" },
  { key: "all", label: "All" },
];

function inView(status: CustomerStatus, view: View) {
  if (view === "all") return true;
  if (view === "current") return status !== "archived";
  return status === view;
}
type SortKey = "name" | "updatedAt";

export function CustomersPage() {
  const { activeBusiness, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const view: View = VIEWS.some((v) => v.key === params.get("view"))
    ? (params.get("view") as View)
    : "current";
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

  const load = useCallback(async () => {
    setError(null);
    const res = await listCustomers();
    if (res.ok) setCustomers(res.data.customers);
    else setError(res.error);
  }, []);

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
    const rows = (customers ?? []).filter(
      (c) =>
        inView(c.status, view) &&
        (q === "" ||
          c.name.toLowerCase().includes(q) ||
          (c.priority ?? "").toLowerCase().includes(q) ||
          (c.website ?? "").toLowerCase().includes(q) ||
          c.instagram.some((h) => h.toLowerCase().includes(q)) ||
          c.tags.some((t) => t.toLowerCase().includes(q)) ||
          (c.industry ?? "").toLowerCase().includes(q)),
    );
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
    setParams(next === "current" ? {} : { view: next }, { replace: true });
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
    const next: Record<string, string> = view === "current" ? {} : { view };
    if (open) next.new = "1";
    setParams(next, { replace: true });
  }

  function sortAria(key: SortKey) {
    if (sort.key !== key) return "none" as const;
    return sort.dir === "asc" ? ("ascending" as const) : ("descending" as const);
  }

  return (
    <>
      <PageHeader
        title="Customers"
        actions={
          <div className="section-bar__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setImporting(true)}>
              Import CSV
            </button>
            <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New customer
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
            placeholder="Name, tag or industry"
            aria-label="Search customers"
          />
          <kbd className="search__kbd" aria-hidden="true">
            /
          </kbd>
        </label>
      </div>

      <div className="views" role="tablist" aria-label="Customer views">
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
          <table className="table">
            <thead>
              <tr>
                <th scope="col" aria-sort={sortAria("name")}>
                  <button type="button" className="th-btn" onClick={() => toggleSort("name")}>
                    Name
                    <SortMark active={sort.key === "name"} dir={sort.dir} />
                  </button>
                </th>
                <th scope="col">Status</th>
                <th scope="col" className="col-wide">
                  Tags
                </th>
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
              {rows.map((c) => (
                <tr key={c.id} className="table__row">
                  <th scope="row">
                    <Link className="row-link" to={`/app/customers/${c.id}`}>
                      {c.name}
                      <Icon name="chevronRight" className="row-link__chev" />
                    </Link>
                  </th>
                  <td>
                    <StatusBadge status={c.status} />
                  </td>
                  <td className="col-wide">
                    {!c.priority && c.tags.length === 0 ? (
                      <span className="muted">–</span>
                    ) : (
                      <span className="taglist">
                        {c.priority && <span className="tag tag--priority">{c.priority}</span>}
                        {c.tags.slice(0, c.priority ? 2 : 3).map((t) => (
                          <span key={t} className="tag">
                            {t}
                          </span>
                        ))}
                        {c.tags.length > (c.priority ? 2 : 3) && (
                          <span className="muted">+{c.tags.length - (c.priority ? 2 : 3)}</span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="num">{formatDate(c.updatedAt)}</td>
                </tr>
              ))}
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
            <p>Add the first one to start a record of contacts and notes.</p>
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
              notify(`Imported ${count} ${count === 1 ? "customer" : "customers"}`);
              await load();
            }}
          />
        )}
      </SlideOver>
    </>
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
  const [status, setStatus] = useState<CustomerStatus>("prospect");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await createCustomer({ name: name.trim(), status });
    if (!res.ok) {
      setSaving(false);
      setError(`The customer wasn’t added. ${res.error}`);
      return;
    }
    const customer = res.data.customer;
    if (contactName.trim()) {
      const contactRes = await createContact({
        clientId: customer.id,
        name: contactName.trim(),
        email: contactEmail.trim() || null,
        phone: contactPhone.trim() || null,
        isPrimary: true,
      });
      if (!contactRes.ok) {
        notify(`${customer.name} was added, but the contact wasn’t saved. Add it from the record.`, "error");
        navigate(`/app/customers/${customer.id}?tab=contacts`);
        return;
      }
    }
    notify(`${customer.name} added to ${businessName}`);
    navigate(`/app/customers/${customer.id}`);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Customer name" hint="The company or person you do business with.">
        <input
          type="text"
          required
          maxLength={200}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>

      <fieldset className="form__group">
        <legend>Where the relationship stands</legend>
        <label className="choice">
          <input
            type="radio"
            name="status"
            checked={status === "prospect"}
            onChange={() => setStatus("prospect")}
          />
          <span className="choice__text">
            <span className="choice__label">Prospect</span>
            <span className="choice__hint">Someone you’re talking to who isn’t a customer yet.</span>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="status"
            checked={status === "active"}
            onChange={() => setStatus("active")}
          />
          <span className="choice__text">
            <span className="choice__label">Customer</span>
            <span className="choice__hint">Already working with {businessName}.</span>
          </span>
        </label>
      </fieldset>

      <fieldset className="form__group">
        <legend>Primary contact (optional)</legend>
        <Field label="Contact name">
          <input
            type="text"
            maxLength={200}
            autoComplete="off"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            autoComplete="off"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
          />
        </Field>
        <Field label="Phone">
          <input
            type="tel"
            maxLength={40}
            autoComplete="off"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
          />
        </Field>
      </fieldset>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}

      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Adding…" : "Add customer"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
