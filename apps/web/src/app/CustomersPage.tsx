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
import {
  Field,
  Icon,
  PageHeader,
  SlideOver,
  StatusBadge,
  formatDate,
  statusLabel,
} from "./ui";

const PAGE_SIZE = 25;
const STATUSES: CustomerStatus[] = ["active", "inactive", "archived"];
type SortKey = "name" | "updatedAt";

export function CustomersPage() {
  const { activeBusiness } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<CustomerStatus[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({
    key: "updatedAt",
    dir: "desc",
  });
  const [page, setPage] = useState(1);
  const searchRef = useRef<HTMLInputElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const creating = params.get("new") === "1";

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

  useEffect(() => {
    if (!filtersOpen) return;
    function onPointer(e: PointerEvent) {
      if (!filtersRef.current?.contains(e.target as Node)) setFiltersOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setFiltersOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [filtersOpen]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = (customers ?? []).filter(
      (c) =>
        (q === "" || c.name.toLowerCase().includes(q)) &&
        (statusFilter.length === 0 || statusFilter.includes(c.status)),
    );
    const dir = sort.dir === "asc" ? 1 : -1;
    return rows.sort((a, b) =>
      sort.key === "name"
        ? a.name.localeCompare(b.name) * dir
        : (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0) * dir,
    );
  }, [customers, query, statusFilter, sort]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const filtering = query.trim() !== "" || statusFilter.length > 0;

  useEffect(() => {
    setPage(1);
  }, [query, statusFilter]);

  function toggleStatus(status: CustomerStatus) {
    setStatusFilter((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status],
    );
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
    setStatusFilter([]);
  }

  function setCreating(open: boolean) {
    setParams(open ? { new: "1" } : {}, { replace: true });
  }

  function sortAria(key: SortKey) {
    if (sort.key !== key) return "none" as const;
    return sort.dir === "asc" ? ("ascending" as const) : ("descending" as const);
  }

  return (
    <>
      <PageHeader
        title="Customers"
        description={`The businesses and people ${activeBusiness.name} works with.`}
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
            <Icon name="plus" />
            New customer
          </button>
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
            placeholder="Customer name"
            aria-label="Search customers"
          />
          <kbd className="search__kbd" aria-hidden="true">
            /
          </kbd>
        </label>
        <div className="popover-anchor" ref={filtersRef}>
          <button
            type="button"
            className="btn btn--ghost"
            aria-haspopup="true"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <Icon name="filter" />
            Filters
            {statusFilter.length > 0 && (
              <span className="btn__count">{statusFilter.length}</span>
            )}
          </button>
          {filtersOpen && (
            <div className="popover" role="group" aria-label="Filter by status">
              <p className="popover__title">Status</p>
              {STATUSES.map((s) => (
                <label key={s} className="check">
                  <input
                    type="checkbox"
                    checked={statusFilter.includes(s)}
                    onChange={() => toggleStatus(s)}
                  />
                  <span>{statusLabel(s)}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {statusFilter.length > 0 && (
        <div className="chips">
          {statusFilter.map((s) => (
            <button
              key={s}
              type="button"
              className="chip"
              onClick={() => toggleStatus(s)}
              aria-label={`Remove filter: status ${statusLabel(s)}`}
            >
              Status: {statusLabel(s)}
              <Icon name="close" />
            </button>
          ))}
          <button type="button" className="link-btn" onClick={clearFilters}>
            Clear all
          </button>
        </div>
      )}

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
                  Added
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
                  <td className="col-wide num">{formatDate(c.createdAt)}</td>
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
            <p>Nothing fits the current search and filters.</p>
            <button type="button" className="btn btn--ghost" onClick={clearFilters}>
              Clear search and filters
            </button>
          </div>
        )}

        <footer className="pager">
          <span className="pager__count">
            {visible.length === 0
              ? "0 customers"
              : `${(current - 1) * PAGE_SIZE + 1}–${Math.min(current * PAGE_SIZE, visible.length)} of ${visible.length}${filtering && customers ? ` (filtered from ${customers.length})` : ""}`}
          </span>
          <div className="pager__nav">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={current <= 1}
              onClick={() => setPage(current - 1)}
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
              onClick={() => setPage(current + 1)}
            >
              Next
            </button>
          </div>
        </footer>
      </section>

      <SlideOver open={creating} title="New customer" onClose={() => setCreating(false)}>
        <NewCustomerForm businessName={activeBusiness.name} onCancel={() => setCreating(false)} />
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
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await createCustomer({ name: name.trim() });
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
