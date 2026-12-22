import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  BUSINESS_KIND_PRESETS,
  MODULE_CATALOG,
  type BusinessKind,
  type Member,
  type OrgOverview,
  type PendingInvite,
} from "@tavelle/contracts";
import {
  createBusiness,
  getOrgOverview,
  inviteStaff,
  listMembers,
  updateMemberBusinesses,
  updateMemberRole,
} from "../lib/api";
import { useOrgWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, setViewCache } from "../lib/view-cache";
import { PageGate } from "./PageGate";
import {
  Field,
  Icon,
  PAGE_SIZE,
  PageHeader,
  Pager,
  SlideOver,
  formatDate,
  kindLabel,
  moduleSummary,
  monogram,
} from "./ui";

type OrgBusiness = OrgOverview["businesses"][number];

function useOrgOverview() {
  const { activeOrg } = useOrgWorkspace();
  const scopeKey = `org:${activeOrg.orgId}`;
  const [data, setData] = useState<OrgOverview | null>(
    () => getViewCache<OrgOverview>(scopeKey, "overview") ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (force = false) => {
      setError(null);
      const res = await fetchApiCached(scopeKey, "overview", getOrgOverview, { force });
      if (res.ok) {
        setData(res.data);
        setViewCache(scopeKey, "overview", res.data);
      } else setError(res.error);
    },
    [scopeKey],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, load };
}

/* ——— Organisation overview (Dashboard) ——— */

export function OrgOverviewPage() {
  const { orgName, openBusiness } = useOrgWorkspace();
  const { data, error, load } = useOrgOverview();
  const navigate = useNavigate();
  const active = data?.businesses.filter((b) => b.status === "active") ?? [];
  const customers = active.reduce((sum, b) => sum + b.customerCount, 0);
  const figure = (n: number | undefined) => (n === undefined ? "–" : String(n));

  async function open(business: OrgBusiness) {
    if (await openBusiness(business.id)) navigate("/app");
  }

  return (
    <PageGate ready={data !== null || error !== null}>
      <PageHeader title={orgName} />

      <dl className="kpis kpis--compact">
        <div className="kpi">
          <dt>Businesses</dt>
          <dd className="num">{figure(data ? active.length : undefined)}</dd>
        </div>
        <div className="kpi">
          <dt>People</dt>
          <dd className="num">{figure(data?.memberCount)}</dd>
        </div>
        <div className="kpi">
          <dt>Customers</dt>
          <dd className="num">{figure(data ? customers : undefined)}</dd>
        </div>
      </dl>

      <section className="frame" aria-labelledby="org-biz-heading">
        <div className="frame__head">
          <h2 id="org-biz-heading" className="frame__title">
            Businesses
          </h2>
          <Link className="link-btn" to="/app/org/businesses">
            Manage businesses
          </Link>
        </div>
        {error && (
          <div className="frame__state">
            <p>The organisation overview didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {!data && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "50%" }} />
          </div>
        )}
        {data && active.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No businesses yet</p>
            <p>Add the first business to start keeping customers in it.</p>
            <Link className="btn btn--primary" to="/app/org/businesses?new=1">
              <Icon name="plus" />
              New business
            </Link>
          </div>
        )}
        {active.length > 0 && (
          <ul className="rows">
            {active.map((b) => (
              <li key={b.id}>
                <button type="button" className="rows__link rows__link--biz" onClick={() => void open(b)}>
                  <span className="plate" aria-hidden="true">
                    {monogram(b.name)}
                  </span>
                  <span className="rows__stack">
                    <span className="rows__name">{b.name}</span>
                    <span className="rows__sub">
                      {kindLabel(b.kind)} · {moduleSummary(b.modules)}
                    </span>
                  </span>
                  <span className="rows__date num">
                    {b.customerCount} {b.customerCount === 1 ? "customer" : "customers"}
                  </span>
                  <span className="rows__open">
                    Open
                    <Icon name="chevronRight" className="row-link__chev" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageGate>
  );
}

/* ——— Businesses (List / Index) ——— */

export function OrgBusinessesPage() {
  const { orgName, canManage } = useOrgWorkspace();
  const { data, error, load } = useOrgOverview();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const searchRef = useRef<HTMLInputElement>(null);
  const creating = params.get("new") === "1" && canManage;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.businesses ?? [])
      .filter((b) => q === "" || b.name.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          Number(a.status !== "active") - Number(b.status !== "active") ||
          a.name.localeCompare(b.name),
      );
  }, [data, query]);

  useEffect(() => setPage(1), [query]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const setCreating = (open: boolean) => setParams(open ? { new: "1" } : {}, { replace: true });

  return (
    <>
      <PageHeader
        title="Businesses"
        actions={
          canManage && (
            <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New business
            </button>
          )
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
            placeholder="Business name"
            aria-label="Search businesses"
          />
        </label>
      </div>

      <section className="frame" aria-label="Business list">
        <div className="frame__scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col" className="col-wide">
                  Type
                </th>
                <th scope="col" className="col-wide">
                  Features
                </th>
                <th scope="col">Customers</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {!data &&
                !error &&
                [0, 1].map((i) => (
                  <tr key={i} aria-hidden="true">
                    <td colSpan={5}>
                      <span className="skeleton" style={{ width: `${40 - i * 8}%` }} />
                    </td>
                  </tr>
                ))}
              {rows.map((b) => (
                <tr key={b.id} className="table__row">
                  <th scope="row">
                    <Link className="row-link" to={`/app/org/businesses/${b.id}`}>
                      <span className="plate plate--sm" aria-hidden="true">
                        {monogram(b.name)}
                      </span>
                      {b.name}
                      <Icon name="chevronRight" className="row-link__chev" />
                    </Link>
                  </th>
                  <td className="col-wide">{kindLabel(b.kind)}</td>
                  <td className="col-wide">{moduleSummary(b.modules)}</td>
                  <td className="num">{b.customerCount}</td>
                  <td>
                    <span className={`badge badge--${b.status === "active" ? "active" : "archived"}`}>
                      <span className="badge__dot" aria-hidden="true" />
                      {b.status === "active" ? "Active" : "Archived"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {error && (
          <div className="frame__state">
            <p>Businesses didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {data && data.businesses.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No businesses yet</p>
            <p>Add the first business to start keeping customers in it.</p>
            {canManage && (
              <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
                <Icon name="plus" />
                New business
              </button>
            )}
          </div>
        )}
        {data && data.businesses.length > 0 && visible.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No businesses match</p>
            <button type="button" className="btn btn--ghost" onClick={() => setQuery("")}>
              Clear search
            </button>
          </div>
        )}
        <Pager total={visible.length} page={current} onPage={setPage} noun="business" />
      </section>

      <SlideOver open={creating} title="New business" onClose={() => setCreating(false)}>
        <NewBusinessForm onCancel={() => setCreating(false)} />
      </SlideOver>
    </>
  );
}

const KINDS: Array<{ kind: BusinessKind; label: string; hint: string }> = [
  { kind: "service", label: "Service business", hint: "Sells work: projects, retainers, delivery." },
  { kind: "software", label: "Software business", hint: "Sells a product: licences, subscriptions, support." },
  { kind: "custom", label: "Custom", hint: "Start with customers only and add features as you go." },
];

const AVAILABLE = MODULE_CATALOG.filter((m) => m.status === "available");
const PLANNED = MODULE_CATALOG.filter((m) => m.status === "planned");

function presetFor(kind: BusinessKind) {
  return AVAILABLE.filter((m) => BUSINESS_KIND_PRESETS[kind].includes(m.key)).map((m) => m.key);
}

function NewBusinessForm({ onCancel }: { onCancel: () => void }) {
  const { notify, refreshMe, orgName } = useOrgWorkspace();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<BusinessKind>("service");
  const [modules, setModules] = useState<string[]>(() => presetFor("service"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function chooseKind(next: BusinessKind) {
    setKind(next);
    setModules(presetFor(next));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await createBusiness({ name: name.trim(), kind, modules });
    if (!res.ok) {
      setSaving(false);
      setError(`The business wasn’t created. ${res.error}`);
      return;
    }
    await refreshMe();
    notify(`${res.data.business.name} added to ${orgName}`);
    navigate(`/app/org/businesses/${res.data.business.id}`);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Business name">
        <input
          type="text"
          required
          maxLength={120}
          autoFocus
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>

      <fieldset className="form__group">
        <legend>Type</legend>
        <p className="form__note">
          A starting point for which features are on. You can change either later.
        </p>
        {KINDS.map((k) => (
          <label key={k.kind} className="choice">
            <input
              type="radio"
              name="kind"
              checked={kind === k.kind}
              onChange={() => chooseKind(k.kind)}
            />
            <span className="choice__text">
              <span className="choice__label">{k.label}</span>
              <span className="choice__hint">{k.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset className="form__group">
        <legend>Features</legend>
        {AVAILABLE.map((m) => (
          <label key={m.key} className="choice">
            <input
              type="checkbox"
              checked={modules.includes(m.key)}
              onChange={(e) =>
                setModules((prev) =>
                  e.target.checked ? [...prev, m.key] : prev.filter((k) => k !== m.key),
                )
              }
            />
            <span className="choice__text">
              <span className="choice__label">{m.name}</span>
              <span className="choice__hint">{m.description}</span>
            </span>
          </label>
        ))}
        <p className="form__note">
          Not built yet: {PLANNED.map((m) => m.name).join(", ")}.
        </p>
      </fieldset>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Creating…" : "Create business"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ——— People (List / Index) ——— */

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  viewer: "Viewer",
};

export function OrgPeoplePage() {
  const { me, orgName, canManage, notify } = useOrgWorkspace();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [inviting, setInviting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingAccess, setEditingAccess] = useState<Member | null>(null);
  const [accessDraft, setAccessDraft] = useState<string[]>([]);
  const orgBusinesses = me.businesses;
  const showAccessCol = orgBusinesses.length > 1;

  const load = useCallback(async () => {
    setError(null);
    const res = await listMembers();
    if (res.ok) {
      setMembers(res.data.members);
      setInvites(res.data.invites);
    } else setError(res.error);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (members ?? []).filter(
      (m) => q === "" || m.email.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
    );
  }, [members, query]);

  useEffect(() => setPage(1), [query]);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  async function changeRole(member: Member, role: string) {
    setBusyId(member.id);
    const res = await updateMemberRole(member.id, role as "admin" | "member" | "viewer");
    setBusyId(null);
    if (!res.ok) {
      notify(`${member.email} wasn’t changed. ${res.error}`, "error");
      return;
    }
    notify(`${member.email} is now ${ROLE_LABEL[role]?.toLowerCase() ?? role}`);
    await load();
  }

  function openAccessEditor(member: Member) {
    setEditingAccess(member);
    setAccessDraft(member.businessIds ?? []);
  }

  function toggleBusinessAccess(businessId: string) {
    setAccessDraft((prev) =>
      prev.includes(businessId) ? prev.filter((id) => id !== businessId) : [...prev, businessId],
    );
  }

  async function saveBusinessAccess(e: FormEvent) {
    e.preventDefault();
    if (!editingAccess) return;
    setBusyId(editingAccess.id);
    const res = await updateMemberBusinesses(editingAccess.id, accessDraft);
    setBusyId(null);
    if (!res.ok) {
      notify(`Business access wasn’t saved. ${res.error}`, "error");
      return;
    }
    notify(`Updated business access for ${editingAccess.email}`);
    setEditingAccess(null);
    await load();
  }

  function formatMemberAccess(m: Member): string {
    if (m.role === "owner" || !m.businessIds || m.businessIds.length === 0) {
      return "All businesses";
    }
    const names = m.businessIds
      .map((id) => orgBusinesses.find((b) => b.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    return names.length > 0 ? names.join(", ") : `${m.businessIds.length} assigned`;
  }

  return (
    <>
      <PageHeader
        title="People"
        actions={
          canManage && (
            <button type="button" className="btn btn--primary" onClick={() => setInviting(true)}>
              <Icon name="plus" />
              Invite person
            </button>
          )
        }
      />

      <div className="toolbar">
        <label className="search">
          <Icon name="search" />
          <span className="search__label">Search</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name or email"
            aria-label="Search people"
          />
        </label>
      </div>

      <section className="frame" aria-label="People">
        <div className="frame__scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Role</th>
                {showAccessCol && <th scope="col">Access</th>}
                <th scope="col" className="col-wide">
                  Joined
                </th>
              </tr>
            </thead>
            <tbody>
              {members === null && !error && (
                <tr aria-hidden="true">
                  <td colSpan={showAccessCol ? 4 : 3}>
                    <span className="skeleton" style={{ width: "40%" }} />
                  </td>
                </tr>
              )}
              {rows.map((m) => {
                const editable = canManage && !m.isYou && m.role !== "owner";
                return (
                  <tr key={m.id}>
                    <th scope="row">
                      <span className="person">
                        <span className="person__name">
                          {m.name || m.email}
                          {m.isYou && <span className="tag">You</span>}
                        </span>
                        {m.name && <span className="person__email">{m.email}</span>}
                      </span>
                    </th>
                    <td>
                      {editable ? (
                        <select
                          className="select-inline"
                          aria-label={`Role for ${m.email}`}
                          value={m.role}
                          disabled={busyId === m.id}
                          onChange={(e) => void changeRole(m, e.target.value)}
                        >
                          <option value="admin">Admin</option>
                          <option value="member">Member</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      ) : (
                        ROLE_LABEL[m.role]
                      )}
                    </td>
                    {showAccessCol && (
                      <td>
                        {editable ? (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => openAccessEditor(m)}
                          >
                            {formatMemberAccess(m)}
                          </button>
                        ) : (
                          <span>{formatMemberAccess(m)}</span>
                        )}
                      </td>
                    )}
                    <td className="col-wide num">{formatDate(m.joinedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {error && (
          <div className="frame__state">
            <p>People didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {members !== null && members.length > 0 && visible.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">Nobody matches</p>
            <button type="button" className="btn btn--ghost" onClick={() => setQuery("")}>
              Clear search
            </button>
          </div>
        )}
        <Pager total={visible.length} page={current} onPage={setPage} noun="person" />
      </section>

      {invites.length > 0 && (
        <section className="frame frame--spaced" aria-labelledby="invites-heading">
          <div className="frame__head frame__head--plain">
            <h2 id="invites-heading" className="frame__title">
              Invites waiting to be accepted
            </h2>
          </div>
          <ul className="rows">
            {invites.map((i) => (
              <li key={i.id} className="rows__static">
                <span className="rows__name">{i.email}</span>
                <span>{ROLE_LABEL[i.role] ?? i.role}</span>
                <span className="rows__date num">Expires {formatDate(i.expiresAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <SlideOver open={inviting} title="Invite person" onClose={() => setInviting(false)}>
        <InviteForm orgName={orgName} onDone={() => void load()} onClose={() => setInviting(false)} />
      </SlideOver>

      <SlideOver
        open={editingAccess !== null}
        title={editingAccess ? `Business access — ${editingAccess.name || editingAccess.email}` : "Business access"}
        onClose={() => setEditingAccess(null)}
      >
        {editingAccess && (
          <form className="form" onSubmit={(e) => void saveBusinessAccess(e)}>
            <p className="panel-context">
              Leave all unchecked to allow access to every business in {orgName}.
              Select specific businesses to restrict this user’s app and AI twin.
            </p>
            <div className="org-access-list">
              {orgBusinesses.map((b) => (
                <label key={b.id} className="org-access-option">
                  <input
                    type="checkbox"
                    checked={accessDraft.includes(b.id)}
                    onChange={() => toggleBusinessAccess(b.id)}
                  />
                  <span>{b.name}</span>
                </label>
              ))}
            </div>
            <div className="form__actions">
              <button type="submit" className="btn btn--primary" disabled={busyId === editingAccess.id}>
                {busyId === editingAccess.id ? "Saving…" : "Save access"}
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setEditingAccess(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </SlideOver>
    </>
  );
}

function InviteForm({
  orgName,
  onDone,
  onClose,
}: {
  orgName: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const { notify } = useOrgWorkspace();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ email: string; url: string } | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await inviteStaff({ email: email.trim(), role });
    setSaving(false);
    if (!res.ok) {
      setError(`The invite wasn’t created. ${res.error}`);
      return;
    }
    setInvite({ email: res.data.email, url: res.data.acceptUrl });
    onDone();
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      notify("Invite link copied");
    } catch {
      notify("Copy didn’t work. Select the link and copy it manually.", "error");
    }
  }

  if (invite) {
    return (
      <div className="form">
        <p>
          Invite created for <strong>{invite.email}</strong>. Email isn’t connected
          yet, so send them this link yourself. It works for 72 hours.
        </p>
        <code className="callout__code callout__code--block">{invite.url}</code>
        <div className="form__actions">
          <button type="button" className="btn btn--primary" onClick={() => void copy(invite.url)}>
            Copy link
          </button>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Email" hint={`They join ${orgName} when they open the link and sign in with this address.`}>
        <input
          type="email"
          required
          autoFocus
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="Role" hint="Admins manage businesses and people. Viewers can only read.">
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="admin">Admin</option>
          <option value="member">Member</option>
          <option value="viewer">Viewer</option>
        </select>
      </Field>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Creating…" : "Create invite"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
