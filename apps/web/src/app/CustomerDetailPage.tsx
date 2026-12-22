import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { Contact, Customer, CustomerJourney } from "@tavelle/contracts";
import {
  createContact,
  deleteContact,
  getCustomer,
  listContacts,
  listMembers,
  getJourney,
  unansweredCounts,
  updateContact,
} from "../lib/api";
import { CustomerEditForm, CustomerFacts } from "./CustomerEditForm";
import { TimelineTab } from "./CustomerTimelineTab";
import { CustomerSalesTab } from "./SalesPages";
import { CustomerPortalTab } from "./CustomerPortalTab";
import { ApprovalsSection, FilesSection } from "./CustomerSignoffs";
import { CustomerProjectsSection } from "./ProjectsPages";
import { CustomerTasksCard } from "./TasksPages";
import { LinkedPages } from "./PagesPages";
import { CustomerMeetingsCard } from "./CalendarPages";
import { CustomerMoneyCard } from "./FinancePages";
import { BillingSection } from "./CustomerBilling";
import { JourneyStrip, LockInPanel } from "./CustomerJourney";
import { MessagesTab } from "./CustomerMessages";
import { CustomerOutreachTab } from "./CustomerOutreachTab";
import { OnboardingTab } from "./CustomerWorkTabs";
import { useWorkspace } from "./AppLayout";
import {
  ConfirmDialog,
  Field,
  Icon,
  PageHeader,
  SlideOver,
  StatusBadge,
  formatDate,
} from "./ui";

type Tab = "notes" | "outreach" | "contacts" | "sales" | "onboarding" | "portal";
/** What goes back and forth through the customer's portal. */
const PORTAL_VIEWS = [
  { key: "requests", label: "Messages" },
  { key: "approvals", label: "Approvals" },
  { key: "files", label: "Files" },
  { key: "billing", label: "Billing" },
  { key: "access", label: "Access" },
] as const;
type PortalView = (typeof PORTAL_VIEWS)[number]["key"];

const TAB_LABEL: Record<Tab, string> = {
  notes: "Timeline",
  outreach: "Outreach",
  contacts: "Contacts",
  sales: "Sales",
  onboarding: "Onboarding",
  portal: "Portal",
};

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const { activeBusiness, canManage, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const hasPortal = activeBusiness.modules.includes("portal");
  const hasSales = activeBusiness.modules.includes("sales");
  const hasProjects = activeBusiness.modules.includes("projects");
  const showMoney = canManage && activeBusiness.modules.includes("financials");
  // Invoices are money, so the same people who see the ledger see them.
  const canBill = showMoney;
  const tabs: Tab[] = [
    "notes",
    "outreach",
    "contacts",
    ...(hasSales ? (["sales"] as const) : []),
    "onboarding",
    ...(hasPortal ? (["portal"] as const) : []),
  ];
  // Requests used to be a tab of their own; old links still land in the right place.
  const requested = params.get("tab");
  const wanted = (requested === "requests" ? "portal" : requested) as Tab | null;
  const tab: Tab = wanted && tabs.includes(wanted) ? wanted : "notes";
  // With Projects on, the Onboarding tab becomes Work: the checklist and the projects.
  const workView: "onboarding" | "projects" =
    hasProjects && params.get("show") === "projects" ? "projects" : "onboarding";
  const portalView: PortalView =
    PORTAL_VIEWS.find((v) => v.key === params.get("show"))?.key ?? "requests";
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [journey, setJourney] = useState<CustomerJourney | null>(null);
  const [lockingIn, setLockingIn] = useState(false);
  // Counts up after a lock-in, so the tabs below start afresh with what it created.
  const [epoch, setEpoch] = useState(0);

  const loadJourney = useCallback(async () => {
    if (!id) return;
    const res = await getJourney(id);
    if (res.ok) setJourney(res.data.journey);
  }, [id]);

  useEffect(() => {
    setJourney(null);
    void loadJourney();
  }, [loadJourney]);

  const refreshJourney = useCallback(() => void loadJourney(), [loadJourney]);

  // Ticking off setup steps or sending things can move them along, so look again on each tab.
  const currentTab = params.get("tab");
  useEffect(() => {
    void loadJourney();
  }, [currentTab, loadJourney]);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const ownerUserId = customer?.ownerUserId ?? null;

  useEffect(() => {
    if (!ownerUserId) return setOwnerName(null);
    let cancelled = false;
    void listMembers().then((res) => {
      if (cancelled || !res.ok) return;
      const owner = res.data.members.find((m) => m.userId === ownerUserId);
      setOwnerName(owner ? owner.name || owner.email : null);
    });
    return () => {
      cancelled = true;
    };
  }, [ownerUserId]);
  const [counts, setCounts] = useState<Partial<Record<Tab, number>>>({});
  // Contacts are loaded once here: the Contacts tab and the side panel share them.
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [contactsError, setContactsError] = useState<string | null>(null);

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
  const onOutreachCount = useCallback((n: number) => setCount("outreach", n), [setCount]);
  const loadContacts = useCallback(async () => {
    setContactsError(null);
    const res = await listContacts(id);
    if (!res.ok) return setContactsError(res.error);
    const sorted = [...res.data.contacts].sort(
      (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name),
    );
    setContacts(sorted);
    setCount("contacts", sorted.length);
  }, [id, setCount]);

  useEffect(() => {
    setContacts(null);
    void loadContacts();
  }, [loadContacts]);
  const onRequestsCount = useCallback((n: number) => setCount("portal", n), [setCount]);
  const onSalesCount = useCallback((n: number) => setCount("sales", n), [setCount]);

  // Open requests show on the tab before it is opened, so nothing waits unseen.
  useEffect(() => {
    if (!hasPortal || !id) return;
    let cancelled = false;
    void unansweredCounts([id]).then((res) => {
      if (!cancelled && res.ok) setCount("portal", res.data.counts[id] ?? 0);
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
          <>
            {journey?.stage === "lead" && (
              <button type="button" className="btn btn--primary" onClick={() => setLockingIn(true)}>
                Lock in
              </button>
            )}
            {hasPortal && (
              <Link className="btn btn--ghost" to={`/portal?preview=${customer.id}`}>
                Preview portal
              </Link>
            )}
            <button type="button" className="btn btn--ghost" onClick={() => setEditing(true)}>
              Edit customer
            </button>
          </>
        }
      />

      {journey && <JourneyStrip journey={journey} />}

      <div className="record">
        <aside className="record__rail" aria-label={`About ${customer.name}`}>
          <PrimaryContactCard
            contacts={contacts}
            error={contactsError}
            onOpenContacts={() => setParams({ tab: "contacts" }, { replace: true })}
          />
          {activeBusiness.modules.includes("tasks") && <CustomerTasksCard customerId={customer.id} refresh={currentTab ?? "notes"} />}
          <details className="rail-more">
            <summary className="rail-more__toggle">
              <span>More details</span>
              <Icon name="chevronDown" className="rail-more__chev" />
            </summary>
            <div className="rail-more__body">
              <CustomerFacts
                customer={customer}
                ownerName={ownerName}
                onEdit={() => setEditing(true)}
              />
              {activeBusiness.modules.includes("calendar") && <CustomerMeetingsCard customerId={customer.id} />}
              {activeBusiness.modules.includes("pages") && <LinkedPages customerId={customer.id} />}
              {showMoney && <CustomerMoneyCard customerId={customer.id} />}
            </div>
          </details>
        </aside>

        <div className="record__main">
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
                {t === "onboarding" && hasProjects ? "Work" : TAB_LABEL[t]}
                {counts[t] !== undefined && (t !== "portal" || counts[t] !== 0) && (
                  <span className={t === "portal" ? "tab__count tab__count--alert" : "tab__count"}>
                    {counts[t]}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div
            role="tabpanel"
            id={`panel-${tab}`}
            aria-labelledby={`tab-${tab}`}
            className="tabpanel"
            key={`${tab}:${epoch}`}
          >
            {tab === "notes" && (
              <TimelineTab
                customerId={customer.id}
                customerName={customer.name}
                canShare={hasPortal}
                onCount={onNotesCount}
              />
            )}
            {tab === "outreach" && (
              <CustomerOutreachTab
                customerId={customer.id}
                customerName={customer.name}
                businessName={activeBusiness.name}
                contacts={contacts ?? []}
                onCount={onOutreachCount}
              />
            )}
            {tab === "contacts" && (
              <ContactsTab
                customerId={customer.id}
                customerName={customer.name}
                contacts={contacts}
                error={contactsError}
                reload={loadContacts}
              />
            )}
            {tab === "onboarding" && (
              <div className="stack">
                {hasProjects && (
                  <div className="views views--inline" role="group" aria-label="Work sections">
                    {(["onboarding", "projects"] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={workView === v}
                        className={workView === v ? "view view--active" : "view"}
                        onClick={() =>
                          setParams(
                            v === "onboarding"
                              ? { tab: "onboarding" }
                              : { tab: "onboarding", show: v },
                            { replace: true },
                          )
                        }
                      >
                        {v === "onboarding" ? "Onboarding" : "Projects"}
                      </button>
                    ))}
                  </div>
                )}
                {workView === "onboarding" && (
                  <OnboardingTab
                    customerId={customer.id}
                    customerName={customer.name}
                    portalOn={hasPortal}
                    onWorkChanged={refreshJourney}
                  />
                )}
                {workView === "projects" && (
                  <CustomerProjectsSection
                    customerId={customer.id}
                    customerName={customer.name}
                    onWorkChanged={refreshJourney}
                  />
                )}
              </div>
            )}
            {tab === "sales" && (
              <CustomerSalesTab
                customerId={customer.id}
                customerName={customer.name}
                onCount={onSalesCount}
              />
            )}
            {tab === "portal" && (
              <div className="stack">
                <div className="views views--inline" role="group" aria-label="Portal sections">
                  {PORTAL_VIEWS.filter((v) => v.key !== "billing" || canBill).map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      aria-pressed={portalView === v.key}
                      className={portalView === v.key ? "view view--active" : "view"}
                      onClick={() =>
                        setParams(
                          v.key === "requests" ? { tab: "portal" } : { tab: "portal", show: v.key },
                          { replace: true },
                        )
                      }
                    >
                      {v.label}
                      {v.key === "requests" && Boolean(counts.portal) && (
                        <span className="view__count">{counts.portal}</span>
                      )}
                    </button>
                  ))}
                </div>
                {portalView === "requests" && (
                  <MessagesTab
                    customerId={customer.id}
                    customerName={customer.name}
                    onUnanswered={onRequestsCount}
                  />
                )}
                {portalView === "approvals" && (
                  <ApprovalsSection customerId={customer.id} customerName={customer.name} />
                )}
                {portalView === "files" && (
                  <FilesSection customerId={customer.id} customerName={customer.name} />
                )}
                {portalView === "billing" && canBill && (
                  <BillingSection customerId={customer.id} customerName={customer.name} />
                )}
                {portalView === "access" && (
                  <CustomerPortalTab customerId={customer.id} customerName={customer.name} />
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <SlideOver
        open={lockingIn}
        title={journey?.stage === "lead" ? `Lock in ${customer.name}` : `${customer.name} is locked in`}
        onClose={() => setLockingIn(false)}
      >
        {lockingIn && (
          <LockInPanel
            customer={customer}
            contacts={contacts ?? []}
            onCancel={() => setLockingIn(false)}
            onLocked={async () => {
              setEpoch((n) => n + 1);
              await Promise.all([load(), loadContacts(), loadJourney()]);
            }}
            onClose={() => setLockingIn(false)}
          />
        )}
      </SlideOver>

      <SlideOver open={editing} title="Edit customer" onClose={() => setEditing(false)}>
        <CustomerEditForm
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

/* ——— Side panel: who to talk to ——— */

function PrimaryContactCard({
  contacts,
  error,
  onOpenContacts,
}: {
  contacts: Contact[] | null;
  error: string | null;
  onOpenContacts: () => void;
}) {
  const contact = contacts?.find((c) => c.isPrimary) ?? contacts?.[0] ?? null;
  const others = contacts ? contacts.length - 1 : 0;
  return (
    <section className="frame" aria-labelledby="primary-contact-heading">
      <div className="frame__head">
        <h2 id="primary-contact-heading" className="frame__title">
          {contact && !contact.isPrimary ? "Contact" : "Primary contact"}
        </h2>
        {others > 0 && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenContacts}>
            See all {others + 1}
          </button>
        )}
      </div>
      <div className="facts">
        {contacts === null && !error && <span className="skeleton" style={{ width: "60%" }} />}
        {contacts === null && error && <p className="facts__none">Contacts didn’t load.</p>}
        {contacts !== null && !contact && (
          <>
            <p className="facts__none">No contacts yet. Add the person you speak to most.</p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenContacts}>
              Add a contact
            </button>
          </>
        )}
        {contact && (
          <div className="contact__main">
            <span className="contact__name">{contact.name}</span>
            {contact.role && <span className="contact__sub">{contact.role}</span>}
            <span className="contact__links contact__links--stacked">
              {contact.email && (
                <a className="contact__link" href={`mailto:${contact.email}`}>
                  <Icon name="mail" />
                  {contact.email}
                </a>
              )}
              {contact.phone && (
                <a className="contact__link" href={`tel:${contact.phone}`}>
                  <Icon name="phone" />
                  {contact.phone}
                </a>
              )}
              {!contact.email && !contact.phone && (
                <span className="contact__none">No email or phone</span>
              )}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

/* ——— Contacts ——— */

function ContactsTab({
  customerId,
  customerName,
  contacts,
  error,
  reload,
}: {
  customerId: string;
  customerName: string;
  contacts: Contact[] | null;
  error: string | null;
  reload: () => Promise<void>;
}) {
  const { notify } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [removing, setRemoving] = useState<Contact | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const load = reload;

  async function confirmRemove() {
    if (!removing) return;
    setBusyId(removing.id);
    const res = await deleteContact(removing.id);
    setBusyId(null);
    const name = removing.name;
    setRemoving(null);
    if (!res.ok) return notify(`${name} wasn’t removed. ${res.error}`, "error");
    notify(`${name} removed`);
    await load();
  }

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
                  {ct.role && <span className="contact__sub">{ct.role}</span>}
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
                <div className="contact__actions">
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
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setEditingContact(ct)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn--danger-ghost btn--sm"
                    onClick={() => setRemoving(ct)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SlideOver open={adding} title="Add contact" onClose={() => setAdding(false)}>
        <ContactForm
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

      <SlideOver
        open={editingContact !== null}
        title="Edit contact"
        onClose={() => setEditingContact(null)}
      >
        {editingContact && (
          <ContactForm
            key={editingContact.id}
            customerId={customerId}
            contact={editingContact}
            firstContact={false}
            onCancel={() => setEditingContact(null)}
            onSaved={async (contact) => {
              setEditingContact(null);
              notify(`${contact.name} saved`);
              await load();
            }}
          />
        )}
      </SlideOver>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? ""}?`}
        body={
          <p>
            They leave {customerName}’s contacts. If they have a portal login, it keeps
            working until you remove it on the Portal access tab.
          </p>
        }
        confirmLabel={`Remove ${removing?.name ?? ""}`}
        busy={busyId === removing?.id}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

/** Add a contact, or edit one when `contact` is given. */
function ContactForm({
  customerId,
  contact,
  firstContact,
  onCancel,
  onSaved,
}: {
  customerId: string;
  contact?: Contact;
  firstContact: boolean;
  onCancel: () => void;
  onSaved: (contact: Contact) => void | Promise<void>;
}) {
  const [name, setName] = useState(contact?.name ?? "");
  const [role, setRole] = useState(contact?.role ?? "");
  const [email, setEmail] = useState(contact?.email ?? "");
  const [phone, setPhone] = useState(contact?.phone ?? "");
  const [isPrimary, setIsPrimary] = useState(contact ? contact.isPrimary : firstContact);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const fields = {
      name: name.trim(),
      role: role.trim() || null,
      email: email.trim() || null,
      phone: phone.trim() || null,
    };
    const res = contact
      ? await updateContact(contact.id, {
          ...fields,
          // Primary can be given here but only taken away by choosing someone else.
          ...(isPrimary && !contact.isPrimary ? { isPrimary: true } : {}),
        })
      : await createContact({ clientId: customerId, ...fields, isPrimary });
    setSaving(false);
    if (!res.ok) {
      setError(`The contact wasn’t ${contact ? "saved" : "added"}. ${res.error}`);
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
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Role" hint="What they do there, such as Owner or Office manager.">
        <input
          type="text"
          maxLength={120}
          autoComplete="off"
          value={role}
          onChange={(e) => setRole(e.target.value)}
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
          disabled={Boolean(contact?.isPrimary)}
          onChange={(e) => setIsPrimary(e.target.checked)}
        />
        <span>
          Primary contact for this customer
          {contact?.isPrimary ? " (make someone else primary to change this)" : ""}
        </span>
      </label>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Saving…" : contact ? "Save contact" : "Add contact"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
