import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type {
  ClientNote,
  Contact,
  Customer,
  CustomerStatus,
} from "@tavelle/contracts";
import {
  createClientNote,
  createContact,
  getCustomer,
  listClientNotes,
  listContacts,
  setClientNoteVisibility,
  updateContact,
  updateCustomer,
} from "../lib/api";
import { openRequestCounts } from "../lib/api";
import { CustomerPortalTab } from "./CustomerPortalTab";
import { OnboardingTab, RequestsTab } from "./CustomerWorkTabs";
import { useWorkspace } from "./AppLayout";
import {
  Field,
  Icon,
  PageHeader,
  SlideOver,
  StatusBadge,
  formatDate,
  formatDateTime,
  statusLabel,
} from "./ui";

type Tab = "notes" | "contacts" | "onboarding" | "requests" | "portal";
const TAB_LABEL: Record<Tab, string> = {
  notes: "Notes",
  contacts: "Contacts",
  onboarding: "Onboarding",
  requests: "Requests",
  portal: "Portal access",
};
const STATUSES: CustomerStatus[] = ["active", "inactive", "archived"];

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const { activeBusiness, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const hasPortal = activeBusiness.modules.includes("portal");
  const tabs: Tab[] = hasPortal
    ? ["notes", "contacts", "onboarding", "requests", "portal"]
    : ["notes", "contacts", "onboarding"];
  const wanted = params.get("tab") as Tab | null;
  const tab: Tab = wanted && tabs.includes(wanted) ? wanted : "notes";
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [counts, setCounts] = useState<Partial<Record<Tab, number>>>({});

  const load = useCallback(async () => {
    setError(null);
    const res = await getCustomer(id);
    if (res.ok) setCustomer(res.data.customer);
    else if (res.status === 404) setMissing(true);
    else setError(res.error);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const setCount = useCallback((key: Tab, n: number) => {
    setCounts((prev) => (prev[key] === n ? prev : { ...prev, [key]: n }));
  }, []);

  const onNotesCount = useCallback((n: number) => setCount("notes", n), [setCount]);
  const onContactsCount = useCallback(
    (n: number) => setCount("contacts", n),
    [setCount],
  );
  const onRequestsCount = useCallback(
    (n: number) => setCount("requests", n),
    [setCount],
  );

  // Open requests show on the tab before it is opened, so nothing waits unseen.
  useEffect(() => {
    if (!hasPortal || !id) return;
    let cancelled = false;
    void openRequestCounts([id]).then((res) => {
      if (!cancelled && res.ok) setCount("requests", res.data.counts[id] ?? 0);
    });
    return () => {
      cancelled = true;
    };
  }, [hasPortal, id, setCount]);

  const crumbs = (
    <>
      <Link to="/app/customers">Customers</Link>
      <Icon name="chevronRight" />
      <span aria-current="page">{customer?.name ?? "Customer"}</span>
    </>
  );

  if (missing) {
    return (
      <>
        <PageHeader title="Customer not found" crumbs={crumbs} />
        <div className="frame">
          <div className="frame__state">
            <p>
              This customer isn’t in {activeBusiness.name}. It may belong to another
              business, or the link is out of date.
            </p>
            <Link className="btn btn--ghost" to="/app/customers">
              Back to customers
            </Link>
          </div>
        </div>
      </>
    );
  }

  if (error && !customer) {
    return (
      <>
        <PageHeader title="Customer" crumbs={crumbs} />
        <div className="frame">
          <div className="frame__state">
            <p>This customer didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      </>
    );
  }

  if (!customer) {
    return (
      <>
        <PageHeader title="Loading…" crumbs={crumbs} />
        <div className="frame">
          <div className="frame__state">
            <span className="skeleton" style={{ width: "40%" }} />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={customer.name}
        crumbs={crumbs}
        meta={
          <>
            <StatusBadge status={customer.status} />
            <span>Added {formatDate(customer.createdAt)}</span>
            <span>Updated {formatDate(customer.updatedAt)}</span>
          </>
        }
        actions={
          <button type="button" className="btn btn--ghost" onClick={() => setEditing(true)}>
            Edit customer
          </button>
        }
      />

      <div className="tabs" role="tablist" aria-label="Customer sections">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`panel-${t}`}
            className={tab === t ? "tab tab--active" : "tab"}
            onClick={() => setParams(t === "notes" ? {} : { tab: t }, { replace: true })}
          >
            {TAB_LABEL[t]}
            {counts[t] !== undefined && (t !== "requests" || counts[t] !== 0) && (
              <span className={t === "requests" ? "tab__count tab__count--alert" : "tab__count"}>
                {counts[t]}
              </span>
            )}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="tabpanel">
        {tab === "notes" && (
          <NotesTab
            customerId={customer.id}
            customerName={customer.name}
            canShare={hasPortal}
            onCount={onNotesCount}
          />
        )}
        {tab === "contacts" && (
          <ContactsTab
            customerId={customer.id}
            customerName={customer.name}
            onCount={onContactsCount}
          />
        )}
        {tab === "onboarding" && (
          <OnboardingTab
            customerId={customer.id}
            customerName={customer.name}
            portalOn={hasPortal}
          />
        )}
        {tab === "requests" && (
          <RequestsTab
            customerId={customer.id}
            customerName={customer.name}
            onOpenCount={onRequestsCount}
          />
        )}
        {tab === "portal" && (
          <CustomerPortalTab customerId={customer.id} customerName={customer.name} />
        )}
      </div>

      <SlideOver open={editing} title="Edit customer" onClose={() => setEditing(false)}>
        <EditCustomerForm
          customer={customer}
          onCancel={() => setEditing(false)}
          onSaved={(next) => {
            setCustomer(next);
            setEditing(false);
            notify("Customer saved");
          }}
        />
      </SlideOver>
    </>
  );
}

/* ——— Notes ——— */

function NotesTab({
  customerId,
  customerName,
  canShare,
  onCount,
}: {
  customerId: string;
  customerName: string;
  /** Client portal is on for this business, so notes can be shared with the customer. */
  canShare: boolean;
  onCount: (n: number) => void;
}) {
  const { notify } = useWorkspace();
  const [share, setShare] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<ClientNote[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await listClientNotes(customerId);
    if (res.ok) {
      const sorted = [...res.data.notes].sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : -1,
      );
      setNotes(sorted);
      onCount(sorted.length);
    } else setError(res.error);
  }, [customerId, onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setSaving(true);
    setSaveError(null);
    const res = await createClientNote({
      clientId: customerId,
      body: body.trim(),
      visibility: canShare && share ? "customer" : "internal",
    });
    setSaving(false);
    if (!res.ok) {
      setSaveError(`The note wasn’t saved. ${res.error}`);
      return;
    }
    setBody("");
    setShare(false);
    await load();
  }

  async function toggleShared(note: ClientNote) {
    const next = note.visibility === "customer" ? "internal" : "customer";
    setBusyId(note.id);
    const res = await setClientNoteVisibility(note.id, next);
    setBusyId(null);
    if (!res.ok) {
      notify(`The note wasn’t changed. ${res.error}`, "error");
      return;
    }
    notify(
      next === "customer"
        ? `Shared with ${customerName} in their portal`
        : `No longer shared with ${customerName}`,
    );
    await load();
  }

  return (
    <div className="stack">
      <form className="composer" onSubmit={(e) => void onSubmit(e)}>
        <label className="field">
          <span className="field__label">Add a note</span>
          <textarea
            rows={3}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Call summary, next step, anything worth remembering"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        {saveError && (
          <p className="form__error" role="alert">
            {saveError}
          </p>
        )}
        <div className="composer__actions">
          {canShare && (
            <label className="check composer__share">
              <input
                type="checkbox"
                checked={share}
                onChange={(e) => setShare(e.target.checked)}
              />
              <span>Share with {customerName} in their portal</span>
            </label>
          )}
          <button type="submit" className="btn btn--primary" disabled={saving || !body.trim()}>
            {saving ? "Saving…" : "Save note"}
          </button>
        </div>
      </form>

      <section className="frame" aria-label="Notes">
        {error && (
          <div className="frame__state">
            <p>Notes didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {notes === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "55%" }} />
          </div>
        )}
        {notes !== null && notes.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No notes yet</p>
            <p>Notes you save appear here, newest first.</p>
          </div>
        )}
        {notes !== null && notes.length > 0 && (
          <ol className="timeline">
            {notes.map((n) => (
              <li key={n.id} className="timeline__item">
                <time className="timeline__time num" dateTime={n.createdAt}>
                  {formatDateTime(n.createdAt)}
                </time>
                <div className="timeline__content">
                  <p className="timeline__body">{n.body}</p>
                  {canShare && (
                    <div className="timeline__meta">
                      <span
                        className={
                          n.visibility === "customer" ? "tag tag--shared" : "tag tag--internal"
                        }
                      >
                        {n.visibility === "customer" ? "Shared with customer" : "Internal only"}
                      </span>
                      <button
                        type="button"
                        className="link-btn link-btn--sm"
                        disabled={busyId === n.id}
                        onClick={() => void toggleShared(n)}
                      >
                        {n.visibility === "customer" ? "Stop sharing" : "Share with customer"}
                      </button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/* ——— Contacts ——— */

function ContactsTab({
  customerId,
  customerName,
  onCount,
}: {
  customerId: string;
  customerName: string;
  onCount: (n: number) => void;
}) {
  const { notify } = useWorkspace();
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await listContacts(customerId);
    if (res.ok) {
      const sorted = [...res.data.contacts].sort(
        (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name),
      );
      setContacts(sorted);
      onCount(sorted.length);
    } else setError(res.error);
  }, [customerId, onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  async function makePrimary(contact: Contact) {
    setBusyId(contact.id);
    const res = await updateContact(contact.id, { isPrimary: true });
    setBusyId(null);
    if (!res.ok) {
      notify(`${contact.name} wasn’t made primary. ${res.error}`, "error");
      return;
    }
    notify(`${contact.name} is now the primary contact`);
    await load();
  }

  return (
    <div className="stack">
      <div className="section-bar">
        <p className="section-bar__text">People at {customerName} you deal with.</p>
        <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          Add contact
        </button>
      </div>

      <section className="frame" aria-label="Contacts">
        {error && (
          <div className="frame__state">
            <p>Contacts didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {contacts === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {contacts !== null && contacts.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No contacts yet</p>
            <p>Add the person you speak to most and mark them as primary.</p>
          </div>
        )}
        {contacts !== null && contacts.length > 0 && (
          <ul className="contact-list">
            {contacts.map((ct) => (
              <li key={ct.id} className="contact">
                <div className="contact__main">
                  <span className="contact__name">
                    {ct.name}
                    {ct.isPrimary && <span className="tag">Primary</span>}
                  </span>
                  <span className="contact__links">
                    {ct.email && (
                      <a className="contact__link" href={`mailto:${ct.email}`}>
                        <Icon name="mail" />
                        {ct.email}
                      </a>
                    )}
                    {ct.phone && (
                      <a className="contact__link" href={`tel:${ct.phone}`}>
                        <Icon name="phone" />
                        {ct.phone}
                      </a>
                    )}
                    {!ct.email && !ct.phone && (
                      <span className="contact__none">No email or phone</span>
                    )}
                  </span>
                </div>
                {!ct.isPrimary && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={busyId === ct.id}
                    onClick={() => void makePrimary(ct)}
                  >
                    Make primary
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <SlideOver open={adding} title="Add contact" onClose={() => setAdding(false)}>
        <AddContactForm
          customerId={customerId}
          firstContact={contacts !== null && contacts.length === 0}
          onCancel={() => setAdding(false)}
          onSaved={async (contact) => {
            setAdding(false);
            notify(`${contact.name} added`);
            await load();
          }}
        />
      </SlideOver>
    </div>
  );
}

function AddContactForm({
  customerId,
  firstContact,
  onCancel,
  onSaved,
}: {
  customerId: string;
  firstContact: boolean;
  onCancel: () => void;
  onSaved: (contact: Contact) => void | Promise<void>;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [isPrimary, setIsPrimary] = useState(firstContact);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await createContact({
      clientId: customerId,
      name: name.trim(),
      email: email.trim() || null,
      phone: phone.trim() || null,
      isPrimary,
    });
    setSaving(false);
    if (!res.ok) {
      setError(`The contact wasn’t added. ${res.error}`);
      return;
    }
    await onSaved(res.data.contact);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Name">
        <input
          type="text"
          required
          maxLength={200}
          autoFocus
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Email">
        <input
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="Phone">
        <input
          type="tel"
          maxLength={40}
          autoComplete="off"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </Field>
      <label className="check">
        <input
          type="checkbox"
          checked={isPrimary}
          onChange={(e) => setIsPrimary(e.target.checked)}
        />
        <span>Primary contact for this customer</span>
      </label>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Adding…" : "Add contact"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EditCustomerForm({
  customer,
  onCancel,
  onSaved,
}: {
  customer: Customer;
  onCancel: () => void;
  onSaved: (customer: Customer) => void;
}) {
  const [name, setName] = useState(customer.name);
  const [status, setStatus] = useState<CustomerStatus>(customer.status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await updateCustomer(customer.id, { name: name.trim(), status });
    setSaving(false);
    if (!res.ok) {
      setError(`The customer wasn’t saved. ${res.error}`);
      return;
    }
    onSaved(res.data.customer);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Customer name">
        <input
          type="text"
          required
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Status" hint="Archiving keeps the record and marks it as no longer current.">
        <select value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
      </Field>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Saving…" : "Save customer"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
