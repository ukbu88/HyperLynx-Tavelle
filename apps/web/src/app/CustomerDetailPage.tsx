import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  formatAud,
  type ClientNote,
  type Contact,
  type Customer,
  type CustomerActivityItem,
  type CustomerJourney,
  type CustomerStatus,
  type Opportunity,
  type Pipeline,
} from "@tavelle/contracts";
import {
  createContact,
  deleteContact,
  getCustomer,
  getJourney,
  listClientNotes,
  listContacts,
  listCustomerActivity,
  listMembers,
  listOpportunities,
  listPipelines,
  unansweredCounts,
  updateContact,
  updateCustomer,
  updateOpportunity,
} from "../lib/api";
import { fetchApiCached, getViewCache, invalidateViewCache, setViewCache } from "../lib/view-cache";
import { CustomerEditForm, CustomerFacts } from "./CustomerEditForm";
import { TimelineTab, describeActivity } from "./CustomerTimelineTab";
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
import { PageGate } from "./PageGate";
import { RepairCaptureForm } from "./RepairCaptureForm";
import { OnboardingTab } from "./CustomerWorkTabs";
import { useWorkspace } from "./AppLayout";
import {
  ConfirmDialog,
  Field,
  Icon,
  PageHeader,
  SlideOver,
  formatDate,
  splitJobTitle,
  statusLabel,
  useMediaQuery,
} from "./ui";

type Tab = "notes" | "outreach" | "sales" | "details" | "contacts" | "onboarding" | "portal";

const STATUS_OPTIONS: CustomerStatus[] = ["prospect", "active", "inactive", "archived"];

/** What goes back and forth through the customer's portal. */
const PORTAL_VIEWS = [
  { key: "requests", label: "Messages" },
  { key: "approvals", label: "Approvals" },
  { key: "files", label: "Files" },
  { key: "billing", label: "Billing" },
  { key: "access", label: "Access" },
] as const;
type PortalView = (typeof PORTAL_VIEWS)[number]["key"];

type CustomerDetailSnapshot = {
  customer: Customer;
  contacts: Contact[];
  pipelines: Pipeline[];
  opportunities: Opportunity[];
  journey: CustomerJourney | null;
  ownerName: string | null;
  notes: ClientNote[];
  activity: CustomerActivityItem[];
  portalUnanswered?: number;
  hydrated: true;
};

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const { activeBusiness, canManage, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const phone = useMediaQuery("(max-width: 767.98px)");

  const hasPortal = activeBusiness.modules.includes("portal");
  const hasSales = activeBusiness.modules.includes("sales");
  const hasProjects = activeBusiness.modules.includes("projects");
  const hasPublishing = activeBusiness.modules.includes("publishing");
  const isAgency = hasPortal || hasProjects;
  const showMoney = canManage && activeBusiness.modules.includes("financials");
  const canBill = showMoney;

  const cached = getViewCache<CustomerDetailSnapshot>(activeBusiness.id, `customer:${id}`);

  const [customer, setCustomer] = useState<Customer | null>(() => cached?.customer ?? null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState<boolean>(() => Boolean(cached?.hydrated));
  const [editing, setEditing] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [addingContact, setAddingContact] = useState(false);
  const [journey, setJourney] = useState<CustomerJourney | null>(() => cached?.journey ?? null);
  const [lockingIn, setLockingIn] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [focusSms, setFocusSms] = useState(false);

  // Opportunities & pipelines for the inline Active Job Strip.
  const [pipelines, setPipelines] = useState<Pipeline[]>(() => cached?.pipelines ?? []);
  const [opportunities, setOpportunities] = useState<Opportunity[]>(
    () => cached?.opportunities ?? [],
  );
  const [movingOppId, setMovingOppId] = useState<string | null>(null);
  const [savingStatus, setSavingStatus] = useState(false);

  const [ownerName, setOwnerName] = useState<string | null>(() => cached?.ownerName ?? null);
  const [notes, setNotes] = useState<ClientNote[] | null>(() => cached?.notes ?? null);
  const [activity, setActivity] = useState<CustomerActivityItem[]>(() => cached?.activity ?? []);
  const [counts, setCounts] = useState<Partial<Record<Tab, number>>>(() => {
    if (!cached) return {};
    const visibleEvents = cached.activity.filter((e) => describeActivity(e) !== null).length;
    return {
      contacts: cached.contacts.length,
      sales: cached.opportunities.filter((o) => o.status === "open").length,
      notes: cached.notes.length + visibleEvents,
      ...(cached.portalUnanswered !== undefined ? { portal: cached.portalUnanswered } : {}),
    };
  });
  const [contacts, setContacts] = useState<Contact[] | null>(() => cached?.contacts ?? null);
  const [contactsError, setContactsError] = useState<string | null>(null);

  const showContactsTab = (contacts?.length ?? 0) > 1;

  const tabs: Tab[] = [
    "notes",
    "outreach",
    ...(hasSales ? (["sales"] as const) : []),
    ...(phone ? (["details"] as const) : []),
    ...(showContactsTab ? (["contacts"] as const) : []),
    ...(isAgency ? (["onboarding"] as const) : []),
    ...(hasPortal ? (["portal"] as const) : []),
  ];

  const tabLabel = (t: Tab): string => {
    switch (t) {
      case "notes":
        return "Activity";
      case "outreach":
        return "Messages";
      case "sales":
        return isAgency ? "Sales" : "Jobs";
      case "details":
        return "Details";
      case "contacts":
        return "Contacts";
      case "onboarding":
        return hasProjects ? "Work" : "Onboarding";
      case "portal":
        return "Portal";
    }
  };

  // Requests used to be a tab of their own; old links still land in the right place.
  const requested = params.get("tab");
  const wanted = (requested === "requests" ? "portal" : requested) as Tab | null;
  const tab: Tab =
    wanted === "contacts" && !showContactsTab && !phone
      ? "notes"
      : wanted === "contacts" && !showContactsTab && phone
        ? "details"
        : wanted && tabs.includes(wanted)
          ? wanted
          : "notes";

  const workView: "onboarding" | "projects" =
    hasProjects && params.get("show") === "projects" ? "projects" : "onboarding";
  const portalView: PortalView =
    PORTAL_VIEWS.find((v) => v.key === params.get("show"))?.key ?? "requests";

  const patchDetailCache = useCallback(
    (patch: Partial<CustomerDetailSnapshot>) => {
      const cur = getViewCache<CustomerDetailSnapshot>(activeBusiness.id, `customer:${id}`);
      if (cur) setViewCache(activeBusiness.id, `customer:${id}`, { ...cur, ...patch });
    },
    [activeBusiness.id, id],
  );

  const loadJourney = useCallback(async () => {
    if (!id || !isAgency) return;
    const res = await getJourney(id);
    if (res.ok) {
      setJourney(res.data.journey);
      patchDetailCache({ journey: res.data.journey });
    }
  }, [id, isAgency, patchDetailCache]);

  const refreshJourney = useCallback(() => void loadJourney(), [loadJourney]);

  const currentTab = params.get("tab");

  const loadJobs = useCallback(async () => {
    if (!hasSales || !id) return;
    const [pRes, oRes] = await Promise.all([
      fetchApiCached(activeBusiness.id, "jobs:pipelines", listPipelines, {
        map: (d) => d.pipelines,
      }),
      listOpportunities({ customerId: id }),
    ]);
    if (pRes.ok) {
      setPipelines(pRes.data.pipelines);
      patchDetailCache({ pipelines: pRes.data.pipelines });
    }
    if (oRes.ok) {
      setOpportunities(oRes.data.opportunities);
      patchDetailCache({ opportunities: oRes.data.opportunities });
      setViewCache(activeBusiness.id, `customer:${id}:sales`, oRes.data.opportunities);
      const openCount = oRes.data.opportunities.filter((o) => o.status === "open").length;
      setCounts((prev) => (prev.sales === openCount ? prev : { ...prev, sales: openCount }));
    }
  }, [activeBusiness.id, hasSales, id, patchDetailCache]);

  const load = useCallback(async () => {
    setError(null);
    const res = await getCustomer(id);
    if (res.ok) {
      setCustomer(res.data.customer);
      patchDetailCache({ customer: res.data.customer });
    } else if (res.status === 404) setMissing(true);
    else setError(res.error);
  }, [id, patchDetailCache]);

  const setCount = useCallback((key: Tab, n: number) => {
    setCounts((prev) => (prev[key] === n ? prev : { ...prev, [key]: n }));
  }, []);

  const onNotesCount = useCallback((n: number) => setCount("notes", n), [setCount]);
  const onOutreachCount = useCallback((n: number) => setCount("outreach", n), [setCount]);
  const onRequestsCount = useCallback((n: number) => setCount("portal", n), [setCount]);
  const onSalesCount = useCallback((n: number) => setCount("sales", n), [setCount]);

  const loadContacts = useCallback(async () => {
    setContactsError(null);
    const res = await listContacts(id);
    if (!res.ok) return setContactsError(res.error);
    const sorted = [...res.data.contacts].sort(
      (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name),
    );
    setContacts(sorted);
    patchDetailCache({ contacts: sorted });
    setCount("contacts", sorted.length);
  }, [id, patchDetailCache, setCount]);

  // Fetch hero customer data, contacts, active jobs, journey, owner, notes,
  // activity, and portal count in ONE atomic batch so nothing inserts late.
  useEffect(() => {
    if (!id) return;
    const bid = activeBusiness.id;
    const cachedSnap = getViewCache<CustomerDetailSnapshot>(bid, `customer:${id}`);
    if (cachedSnap) {
      setCustomer(cachedSnap.customer);
      setContacts(cachedSnap.contacts);
      setPipelines(cachedSnap.pipelines);
      setOpportunities(cachedSnap.opportunities);
      setJourney(cachedSnap.journey);
      setOwnerName(cachedSnap.ownerName);
      setNotes(cachedSnap.notes);
      setActivity(cachedSnap.activity);
      setHydrated(true);
    } else {
      setHydrated(false);
    }
    setMissing(false);
    setError(null);

    let cancelled = false;
    void Promise.all([
      getCustomer(id),
      listContacts(id),
      hasSales
        ? fetchApiCached(bid, "jobs:pipelines", listPipelines, { map: (d) => d.pipelines })
        : Promise.resolve(null),
      hasSales ? listOpportunities({ customerId: id }) : Promise.resolve(null),
      isAgency ? getJourney(id) : Promise.resolve(null),
      fetchApiCached(bid, "org:members", listMembers, { map: (d) => d.members }),
      listClientNotes(id),
      listCustomerActivity(id),
      hasPortal ? unansweredCounts([id]) : Promise.resolve(null),
    ]).then(([cRes, contactsRes, pRes, oRes, jRes, mRes, nRes, aRes, uRes]) => {
      if (cancelled) return;
      if (!cRes.ok) {
        if (cRes.status === 404) setMissing(true);
        else setError(cRes.error);
        setHydrated(true);
        return;
      }

      const nextCustomer = cRes.data.customer;
      const nextContacts = contactsRes.ok
        ? [...contactsRes.data.contacts].sort(
            (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name),
          )
        : [];
      const nextPipelines = pRes?.ok ? pRes.data.pipelines : [];
      const nextOpps = oRes?.ok ? oRes.data.opportunities : [];
      const nextJourney = jRes?.ok ? jRes.data.journey : null;
      const nextOwnerName =
        nextCustomer.ownerUserId && mRes.ok
          ? (() => {
              const owner = mRes.data.members.find((m) => m.userId === nextCustomer.ownerUserId);
              return owner ? owner.name || owner.email : null;
            })()
          : null;
      const nextNotes = nRes.ok ? nRes.data.notes : [];
      const nextActivity = aRes.ok ? aRes.data.activity : [];
      const portalUnanswered = uRes?.ok ? (uRes.data.counts[id] ?? 0) : undefined;

      setCustomer(nextCustomer);
      setContacts(nextContacts);
      setContactsError(contactsRes.ok ? null : contactsRes.error);
      setPipelines(nextPipelines);
      setOpportunities(nextOpps);
      setJourney(nextJourney);
      setOwnerName(nextOwnerName);
      setNotes(nextNotes);
      setActivity(nextActivity);

      const visibleEvents = nextActivity.filter((e) => describeActivity(e) !== null).length;
      setCounts((prev) => ({
        ...prev,
        contacts: nextContacts.length,
        ...(hasSales ? { sales: nextOpps.filter((o) => o.status === "open").length } : {}),
        notes: nextNotes.length + visibleEvents,
        ...(portalUnanswered !== undefined ? { portal: portalUnanswered } : {}),
      }));

      setViewCache(bid, `customer:${id}:timeline`, { notes: nextNotes, activity: nextActivity });
      if (hasSales) setViewCache(bid, `customer:${id}:sales`, nextOpps);
      setViewCache<CustomerDetailSnapshot>(bid, `customer:${id}`, {
        customer: nextCustomer,
        contacts: nextContacts,
        pipelines: nextPipelines,
        opportunities: nextOpps,
        journey: nextJourney,
        ownerName: nextOwnerName,
        notes: nextNotes,
        activity: nextActivity,
        ...(portalUnanswered !== undefined ? { portalUnanswered } : {}),
        hydrated: true,
      });
      setHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, [activeBusiness.id, id, hasSales, isAgency, hasPortal]);

  const primaryContact = useMemo(
    () => contacts?.find((c) => c.isPrimary) ?? contacts?.[0] ?? null,
    [contacts],
  );
  const openOpportunities = useMemo(
    () => opportunities.filter((o) => o.status === "open"),
    [opportunities],
  );

  async function onStatusChange(next: CustomerStatus) {
    if (!customer || next === customer.status) return;
    const prev = customer;
    setSavingStatus(true);
    setCustomer({ ...customer, status: next });
    const res = await updateCustomer(customer.id, { status: next });
    setSavingStatus(false);
    if (!res.ok) {
      setCustomer(prev);
      notify(`Status wasn’t updated. ${res.error}`, "error");
      return;
    }
    setCustomer(res.data.customer);
    patchDetailCache({ customer: res.data.customer });
    invalidateViewCache(activeBusiness.id, "customers");
    invalidateViewCache(activeBusiness.id, "overview:");
    notify(`Status set to ${statusLabel(next)}`);
  }

  async function onMoveStage(opp: Opportunity, stageId: string) {
    if (stageId === opp.stageId) return;
    const prev = opportunities;
    setMovingOppId(opp.id);
    setOpportunities((list) => list.map((o) => (o.id === opp.id ? { ...o, stageId } : o)));
    const res = await updateOpportunity(opp.id, { stageId });
    setMovingOppId(null);
    if (!res.ok) {
      setOpportunities(prev);
      notify(`Stage wasn’t updated. ${res.error}`, "error");
      return;
    }
    const pipeline = pipelines.find((p) => p.id === opp.pipelineId);
    const stageName = pipeline?.stages.find((s) => s.id === stageId)?.name ?? "new stage";
    const updatedOpps = opportunities.map((o) => (o.id === opp.id ? res.data.opportunity : o));
    setOpportunities(updatedOpps);
    patchDetailCache({ opportunities: updatedOpps });
    setViewCache(activeBusiness.id, `customer:${id}:sales`, updatedOpps);
    invalidateViewCache(activeBusiness.id, "jobs:opps:");
    invalidateViewCache(activeBusiness.id, "jobs:allOpps");
    invalidateViewCache(activeBusiness.id, "customers");
    invalidateViewCache(activeBusiness.id, "overview:");
    setEpoch((n) => n + 1);
    notify(`Moved to ${stageName}`);
  }

  function openMessagesComposer() {
    setFocusSms(true);
    setParams({ tab: "outreach" }, { replace: true });
  }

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

  if (!hydrated && !missing && !error) {
    return <PageGate ready={false}>{null}</PageGate>;
  }

  if (!customer) {
    return null;
  }

  const railCards = (
    <>
      <PrimaryContactCard
        contacts={contacts}
        error={contactsError}
        onAdd={() => setAddingContact(true)}
        onEdit={(c) => setEditingContact(c)}
        onOpenAll={
          showContactsTab ? () => setParams({ tab: "contacts" }, { replace: true }) : undefined
        }
      />
      {activeBusiness.modules.includes("tasks") && (
        <CustomerTasksCard customerId={customer.id} refresh={currentTab ?? "notes"} />
      )}
      <CustomerFacts
        customer={customer}
        ownerName={ownerName}
        onEdit={() => setEditing(true)}
      />
      {activeBusiness.modules.includes("calendar") && (
        <CustomerMeetingsCard customerId={customer.id} />
      )}
      {activeBusiness.modules.includes("pages") && <LinkedPages customerId={customer.id} />}
      {showMoney && <CustomerMoneyCard customerId={customer.id} />}
    </>
  );

  return (
    <PageGate ready={hydrated}>
      <section className="cust-hero">
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs}
        </nav>

        <div className="cust-hero__row">
          <div className="cust-hero__id">
            <div className="cust-hero__title-line">
              <h1 className="page-head__title">{customer.name}</h1>
              <label className="status-select-wrap">
                <span className="visually-hidden">Customer status</span>
                <select
                  className={`status-select status-select--${customer.status}`}
                  value={customer.status}
                  disabled={savingStatus}
                  onChange={(e) => void onStatusChange(e.target.value as CustomerStatus)}
                >
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="cust-hero__meta">
              {primaryContact?.phone && (
                <a className="cust-hero__contact num" href={`tel:${primaryContact.phone}`}>
                  {primaryContact.phone}
                </a>
              )}
              {primaryContact?.email && (
                <a className="cust-hero__contact" href={`mailto:${primaryContact.email}`}>
                  {primaryContact.email}
                </a>
              )}
              {!primaryContact?.phone && !primaryContact?.email && (
                <span className="muted">Added {formatDate(customer.createdAt)}</span>
              )}
            </div>
          </div>

          <div className="cust-hero__desktop-actions">
            {isAgency && journey?.stage === "lead" && (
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
              Edit
            </button>
          </div>
        </div>

        <div className="cust-actions" role="group" aria-label="Quick actions">
          {primaryContact?.phone ? (
            <a className="cust-action" href={`tel:${primaryContact.phone}`}>
              <Icon name="phone" />
              <span>Call</span>
            </a>
          ) : (
            <button type="button" className="cust-action" disabled>
              <Icon name="phone" />
              <span>Call</span>
            </button>
          )}

          <button type="button" className="cust-action" onClick={openMessagesComposer}>
            <Icon name="message" />
            <span>SMS</span>
          </button>

          {hasPublishing ? (
            <button type="button" className="cust-action" onClick={() => setCapturing(true)}>
              <Icon name="camera" />
              <span>Log repair</span>
            </button>
          ) : (
            <Link className="cust-action" to={`/app/pipeline?new=1&customer=${encodeURIComponent(customer.id)}`}>
              <Icon name="plus" />
              <span>{isAgency ? "New deal" : "New job"}</span>
            </Link>
          )}

          <button type="button" className="cust-action cust-action--mobile-only" onClick={() => setEditing(true)}>
            <Icon name="settings" />
            <span>Edit</span>
          </button>
        </div>
      </section>

      {isAgency && journey && <JourneyStrip journey={journey} />}

      {hasSales && openOpportunities.length > 0 && (
        <section className="job-strip" aria-label={isAgency ? "Open deals" : "Active jobs"}>
          {openOpportunities.map((opp) => {
            const pipeline = pipelines.find((p) => p.id === opp.pipelineId);
            const parsed = splitJobTitle(opp.title);
            return (
              <div key={opp.id} className="job-strip__item">
                <div className="job-strip__info">
                  {parsed.kind && (
                    <span className="job-strip__kind">{parsed.kind}</span>
                  )}
                  <span className="job-strip__title">{parsed.title}</span>
                  {opp.valueCents > 0 && (
                    <span className="job-strip__val num">{formatAud(opp.valueCents)}</span>
                  )}
                </div>
                {pipeline && pipeline.stages.length > 0 && (
                  <label className="job-strip__stage-wrap">
                    <span className="visually-hidden">Stage for {parsed.title}</span>
                    <select
                      className="job-strip__stage"
                      value={opp.stageId}
                      disabled={movingOppId === opp.id}
                      onChange={(e) => void onMoveStage(opp, e.target.value)}
                    >
                      {pipeline.stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            );
          })}
        </section>
      )}

      <div className={phone ? "record record--single" : "record"}>
        {!phone && (
          <aside className="record__rail" aria-label={`About ${customer.name}`}>
            {railCards}
          </aside>
        )}

        <div className="record__main">
          <div className="tabs tabs--fit" role="tablist" aria-label="Customer sections">
            {tabs.map((t) => {
              const showCount =
                counts[t] !== undefined &&
                counts[t] !== 0 &&
                (t === "portal" || t === "sales" || t === "outreach");
              return (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  id={`tab-${t}`}
                  aria-selected={tab === t}
                  aria-controls={`panel-${t}`}
                  className={tab === t ? "tab tab--active" : "tab"}
                  onClick={() => {
                    if (t !== "outreach") setFocusSms(false);
                    setParams(t === "notes" ? {} : { tab: t }, { replace: true });
                  }}
                >
                  {tabLabel(t)}
                  {showCount && (
                    <span className={t === "portal" ? "tab__count tab__count--alert" : "tab__count"}>
                      {counts[t]}
                    </span>
                  )}
                </button>
              );
            })}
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
                initialNotes={notes}
                initialEvents={activity}
              />
            )}
            {tab === "outreach" && (
              <CustomerOutreachTab
                customerId={customer.id}
                customerName={customer.name}
                businessName={activeBusiness.name}
                contacts={contacts ?? []}
                onCount={onOutreachCount}
                autoFocusBody={focusSms}
              />
            )}
            {tab === "sales" && (
              <CustomerSalesTab
                customerId={customer.id}
                customerName={customer.name}
                onCount={onSalesCount}
                onChanged={() => void loadJobs()}
                initialPipelines={pipelines}
                initialOpportunities={opportunities}
              />
            )}
            {tab === "details" && <div className="stack">{railCards}</div>}
            {tab === "contacts" && (
              <ContactsTab
                customerId={customer.id}
                customerName={customer.name}
                contacts={contacts}
                error={contactsError}
                reload={loadContacts}
              />
            )}
            {isAgency && tab === "onboarding" && (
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
            {hasPortal && tab === "portal" && (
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

      {isAgency && (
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
      )}

      {hasPublishing && (
        <SlideOver open={capturing} title="Capture repair" onClose={() => setCapturing(false)}>
          {capturing && (
            <RepairCaptureForm
              embedded
              customerId={customer.id}
              customerName={customer.name}
              onCancel={() => setCapturing(false)}
              onSaved={() => setEpoch((n) => n + 1)}
            />
          )}
        </SlideOver>
      )}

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

      <SlideOver open={addingContact} title="Add contact" onClose={() => setAddingContact(false)}>
        <ContactForm
          customerId={customer.id}
          firstContact={contacts !== null && contacts.length === 0}
          onCancel={() => setAddingContact(false)}
          onSaved={async (contact) => {
            setAddingContact(false);
            notify(`${contact.name} added`);
            await loadContacts();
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
            customerId={customer.id}
            contact={editingContact}
            firstContact={false}
            onCancel={() => setEditingContact(null)}
            onSaved={async (contact) => {
              setEditingContact(null);
              notify(`${contact.name} saved`);
              await loadContacts();
            }}
          />
        )}
      </SlideOver>
    </PageGate>
  );
}

/* ——— Side panel / Details tab: who to talk to ——— */

function PrimaryContactCard({
  contacts,
  error,
  onAdd,
  onEdit,
  onOpenAll,
}: {
  contacts: Contact[] | null;
  error: string | null;
  onAdd: () => void;
  onEdit: (contact: Contact) => void;
  onOpenAll?: () => void;
}) {
  const contact = contacts?.find((c) => c.isPrimary) ?? contacts?.[0] ?? null;
  const others = contacts ? contacts.length - 1 : 0;
  return (
    <section className="frame" aria-labelledby="primary-contact-heading">
      <div className="frame__head">
        <h2 id="primary-contact-heading" className="frame__title">
          Contact
        </h2>
        <div className="contact-head-actions">
          {others > 0 && onOpenAll && (
            <button type="button" className="link-btn link-btn--sm" onClick={onOpenAll}>
              See all {others + 1}
            </button>
          )}
          {contact ? (
            <button type="button" className="link-btn link-btn--sm" onClick={() => onEdit(contact)}>
              Edit
            </button>
          ) : (
            <button type="button" className="link-btn link-btn--sm" onClick={onAdd}>
              Add
            </button>
          )}
        </div>
      </div>
      <div className="facts">
        {contacts === null && !error && <span className="skeleton" style={{ width: "60%" }} />}
        {contacts === null && error && <p className="facts__none">Contact didn’t load.</p>}
        {contacts !== null && !contact && (
          <p className="facts__none">No phone or email saved yet.</p>
        )}
        {contact && (
          <div className="contact__main">
            <span className="contact__name">{contact.name}</span>
            {contact.role && <span className="contact__sub">{contact.role}</span>}
            <span className="contact__links contact__links--stacked">
              {contact.phone && (
                <a className="contact__link num" href={`tel:${contact.phone}`}>
                  <Icon name="phone" />
                  {contact.phone}
                </a>
              )}
              {contact.email && (
                <a className="contact__link" href={`mailto:${contact.email}`}>
                  <Icon name="mail" />
                  {contact.email}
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

/* ——— Contacts (shown for companies or multi-contact customers) ——— */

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
      <div className="form__pair">
        <Field label="Phone">
          <input
            type="tel"
            maxLength={40}
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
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
      </div>
      <Field label="Role (optional)" hint="Only needed for companies, e.g. Office manager.">
        <input
          type="text"
          maxLength={120}
          autoComplete="off"
          value={role}
          onChange={(e) => setRole(e.target.value)}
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
          Primary contact
          {contact?.isPrimary ? " (pick someone else to change this)" : ""}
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
