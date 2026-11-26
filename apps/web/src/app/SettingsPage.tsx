import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  MODULE_CATALOG,
  PORTAL_SECTIONS,
  type BusinessKind,
  type OnboardingTemplate,
  type OrgOverview,
  type PortalSettings,
} from "@tavelle/contracts";
import {
  configureBusinessModules,
  createOrg,
  getOrgOverview,
  getPortalSettings,
  listTemplates,
  removeTemplate,
  savePortalSettings,
  seedDemoOrgs,
  seedHyperlynx,
  updateBusiness,
} from "../lib/api";
import { useOrgWorkspace, useWorkspace } from "./AppLayout";
import {
  ConfirmDialog,
  Field,
  Icon,
  PageHeader,
  Switch,
  kindLabel,
} from "./ui";

type OrgBusiness = OrgOverview["businesses"][number];

const AVAILABLE = MODULE_CATALOG.filter((m) => m.status === "available");
const PLANNED = MODULE_CATALOG.filter((m) => m.status === "planned");
const KINDS: BusinessKind[] = ["service", "software", "custom"];

/** Business settings for the business you are working in. */
export function SettingsPage() {
  const { activeBusiness } = useWorkspace();
  return <BusinessSettings businessId={activeBusiness.id} scope="business" />;
}

/** The same settings, reached from organisation management for any business. */
export function OrgBusinessPage() {
  const { id = "" } = useParams();
  return <BusinessSettings businessId={id} scope="org" />;
}

function BusinessSettings({
  businessId,
  scope,
}: {
  businessId: string;
  scope: "business" | "org";
}) {
  const { canManage, refreshMe, notify, orgName } = useOrgWorkspace();
  const [business, setBusiness] = useState<OrgBusiness | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await getOrgOverview();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const found = res.data.businesses.find((b) => b.id === businessId) ?? null;
    setBusiness(found);
    setMissing(!found);
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  const crumbs =
    scope === "org" ? (
      <>
        <Link to="/app/org/businesses">Businesses</Link>
        <Icon name="chevronRight" />
        <span aria-current="page">{business?.name ?? "Business"}</span>
      </>
    ) : undefined;

  if (missing || (error && !business) || !business) {
    return (
      <>
        <PageHeader title={missing ? "Business not found" : "Settings"} crumbs={crumbs} />
        <div className="frame">
          <div className="frame__state">
            {missing && <p>This business isn’t in {orgName}.</p>}
            {error && !missing && (
              <>
                <p>Settings didn’t load. {error}</p>
                <button type="button" className="btn btn--ghost" onClick={() => void load()}>
                  Try again
                </button>
              </>
            )}
            {!missing && !error && <span className="skeleton" style={{ width: "40%" }} />}
          </div>
        </div>
      </>
    );
  }

  const archived = business.status !== "active";
  const afterChange = async (next: OrgBusiness, message: string) => {
    setBusiness(next);
    notify(message);
    await refreshMe();
  };

  return (
    <>
      <PageHeader
        title={scope === "org" ? business.name : "Settings"}
        crumbs={crumbs}
        description={
          scope === "org"
            ? undefined
            : `How ${business.name} is set up. People and other businesses are managed under ${orgName}.`
        }
        meta={
          scope === "org" ? (
            <>
              <span className={`badge badge--${archived ? "archived" : "active"}`}>
                <span className="badge__dot" aria-hidden="true" />
                {archived ? "Archived" : "Active"}
              </span>
              <span>{kindLabel(business.kind)}</span>
              <span>
                {business.customerCount} {business.customerCount === 1 ? "customer" : "customers"}
              </span>
            </>
          ) : undefined
        }
      />

      <div className="settings">
        <nav className="settings__nav" aria-label="Settings sections">
          <a href="#details" className="settings__nav-link">
            Details
          </a>
          <a href="#features" className="settings__nav-link">
            Features
          </a>
          {business.modules.includes("portal") && (
            <a href="#portal" className="settings__nav-link">
              Customer portal
            </a>
          )}
          {scope === "business" && (
            <a href="#templates" className="settings__nav-link">
              Onboarding templates
            </a>
          )}
          {canManage && (
            <a href="#archive" className="settings__nav-link">
              {archived ? "Restore" : "Archive"}
            </a>
          )}
        </nav>

        <div className="settings__body">
          {!canManage && (
            <p className="settings__readonly">
              Only organisation owners and admins can change these settings.
            </p>
          )}
          <DetailsSection
            business={business}
            canManage={canManage}
            onSaved={(b) => afterChange({ ...business, ...b }, "Business saved")}
          />
          <FeaturesSection
            business={business}
            canManage={canManage && !archived}
            onChanged={(modules, message) => afterChange({ ...business, modules }, message)}
          />
          {business.modules.includes("portal") && (
            <PortalSection business={business} canManage={canManage && !archived} />
          )}
          {scope === "business" && <TemplatesSection businessName={business.name} />}
          {canManage && (
            <ArchiveSection
              business={business}
              onChanged={(status, message) => afterChange({ ...business, status }, message)}
            />
          )}
        </div>
      </div>
    </>
  );
}

function DetailsSection({
  business,
  canManage,
  onSaved,
}: {
  business: OrgBusiness;
  canManage: boolean;
  onSaved: (patch: { name: string; kind: BusinessKind }) => void | Promise<void>;
}) {
  const [name, setName] = useState(business.name);
  const [kind, setKind] = useState<BusinessKind>(business.kind);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = name.trim() !== business.name || kind !== business.kind;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await updateBusiness(business.id, { name: name.trim(), kind });
    setSaving(false);
    if (!res.ok) {
      setError(`The business wasn’t saved. ${res.error}`);
      return;
    }
    await onSaved({ name: res.data.business.name, kind: res.data.business.kind });
  }

  return (
    <section id="details" className="settings__section">
      <h2 className="settings__title">Details</h2>
      <p className="settings__desc">The name your team sees in the workspace switcher.</p>
      <form className="form form--narrow" onSubmit={(e) => void onSubmit(e)}>
        <Field label="Business name">
          <input
            type="text"
            required
            maxLength={120}
            disabled={!canManage}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Type" hint="A label for how the business earns. It doesn’t limit which features you can use.">
          <select
            disabled={!canManage}
            value={kind}
            onChange={(e) => setKind(e.target.value as BusinessKind)}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </select>
        </Field>
        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
        {canManage && (
          <div className="form__actions">
            <button type="submit" className="btn btn--primary" disabled={saving || !dirty}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}

function FeaturesSection({
  business,
  canManage,
  onChanged,
}: {
  business: OrgBusiness;
  canManage: boolean;
  onChanged: (modules: string[], message: string) => void | Promise<void>;
}) {
  const { notify } = useOrgWorkspace();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  async function toggle(key: string, name: string, enabled: boolean) {
    setBusyKey(key);
    const res = await configureBusinessModules(business.id, { [key]: enabled });
    setBusyKey(null);
    if (!res.ok) {
      notify(`${name} wasn’t changed. ${res.error}`, "error");
      return;
    }
    await onChanged(
      res.data.business.modules,
      `${name} turned ${enabled ? "on" : "off"} for ${business.name}`,
    );
  }

  return (
    <section id="features" className="settings__section">
      <h2 className="settings__title">Features</h2>
      <p className="settings__desc">
        What {business.name} uses. Turning a feature off hides it and closes it for
        this business; its records are kept.
      </p>
      <ul className="feature-list">
        {AVAILABLE.map((m) => (
          <li key={m.key} className="feature">
            <span className="feature__text">
              <span className="feature__name">{m.name}</span>
              <span className="feature__desc">{m.description}</span>
            </span>
            <Switch
              label={`${m.name} for ${business.name}`}
              checked={business.modules.includes(m.key)}
              disabled={!canManage || busyKey === m.key}
              onChange={(next) => void toggle(m.key, m.name, next)}
            />
          </li>
        ))}
        {PLANNED.map((m) => (
          <li key={m.key} className="feature feature--planned">
            <span className="feature__text">
              <span className="feature__name">{m.name}</span>
              <span className="feature__desc">{m.description}</span>
            </span>
            <span className="tag">Not built yet</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PortalSection({
  business,
  canManage,
}: {
  business: OrgBusiness;
  canManage: boolean;
}) {
  const { notify } = useOrgWorkspace();
  const [settings, setSettings] = useState<PortalSettings | null>(null);
  const [welcome, setWelcome] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getPortalSettings(business.id).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setSettings(res.data.settings);
        setWelcome(res.data.settings.welcome);
      } else setError(res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [business.id]);

  async function save(next: PortalSettings, key: string, message: string) {
    setBusy(key);
    const res = await savePortalSettings(business.id, next);
    setBusy(null);
    if (!res.ok) return notify(`Portal settings weren’t saved. ${res.error}`, "error");
    setSettings(res.data.settings);
    setWelcome(res.data.settings.welcome);
    notify(message);
  }

  return (
    <section id="portal" className="settings__section">
      <h2 className="settings__title">Customer portal</h2>
      <p className="settings__desc">
        What {business.name}’s customers see when they sign in. Who can sign in is set
        on each customer’s record.
      </p>
      {error && <p className="form__error">Portal settings didn’t load. {error}</p>}
      {!settings && !error && <span className="skeleton" style={{ width: "40%" }} />}
      {settings && (
        <>
          <form
            className="form form--wide"
            onSubmit={(e) => {
              e.preventDefault();
              void save({ ...settings, welcome: welcome.trim() }, "welcome", "Welcome message saved");
            }}
          >
            <Field
              label="Welcome message"
              hint="Shown at the top of the portal. Leave empty for none."
            >
              <textarea
                rows={3}
                maxLength={600}
                disabled={!canManage}
                value={welcome}
                onChange={(e) => setWelcome(e.target.value)}
              />
            </Field>
            {canManage && (
              <div className="form__actions">
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={busy === "welcome" || welcome.trim() === settings.welcome}
                >
                  {busy === "welcome" ? "Saving…" : "Save message"}
                </button>
              </div>
            )}
          </form>

          <h3 className="settings__subtitle">Sections customers can see</h3>
          <ul className="feature-list">
            {PORTAL_SECTIONS.map((sec) => (
              <li key={sec.key} className="feature">
                <span className="feature__text">
                  <span className="feature__name">{sec.name}</span>
                  <span className="feature__desc">{sec.description}</span>
                </span>
                <Switch
                  label={`${sec.name} in ${business.name}’s portal`}
                  checked={settings.sections[sec.key]}
                  disabled={!canManage || busy === sec.key}
                  onChange={(next) =>
                    void save(
                      { ...settings, sections: { ...settings.sections, [sec.key]: next } },
                      sec.key,
                      `${sec.name} ${next ? "shown to" : "hidden from"} customers`,
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function TemplatesSection({ businessName }: { businessName: string }) {
  const { notify } = useOrgWorkspace();
  const [templates, setTemplates] = useState<OnboardingTemplate[] | null>(null);
  const [removing, setRemoving] = useState<OnboardingTemplate | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await listTemplates();
    setTemplates(res.ok ? res.data.templates : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirmRemove() {
    if (!removing) return;
    setBusy(true);
    const res = await removeTemplate(removing.id);
    setBusy(false);
    const name = removing.name;
    setRemoving(null);
    if (!res.ok) return notify(`The template wasn’t removed. ${res.error}`, "error");
    notify(`Template “${name}” removed`);
    await load();
  }

  return (
    <section id="templates" className="settings__section">
      <h2 className="settings__title">Onboarding templates</h2>
      <p className="settings__desc">
        Reusable checklists for {businessName}. To make one, build the checklist on a
        customer’s Onboarding tab and choose “Save as template”.
      </p>
      {templates === null && <span className="skeleton" style={{ width: "40%" }} />}
      {templates !== null && templates.length === 0 && (
        <p className="settings__readonly">No templates yet.</p>
      )}
      {templates !== null && templates.length > 0 && (
        <ul className="feature-list">
          {templates.map((t) => (
            <li key={t.id} className="feature">
              <span className="feature__text">
                <span className="feature__name">{t.name}</span>
                <span className="feature__desc">
                  {t.steps.length} {t.steps.length === 1 ? "step" : "steps"}:{" "}
                  {t.steps
                    .slice(0, 3)
                    .map((s) => s.title)
                    .join(", ")}
                  {t.steps.length > 3 ? "…" : ""}
                </span>
              </span>
              <button
                type="button"
                className="btn btn--danger-ghost btn--sm"
                onClick={() => setRemoving(t)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove the template “${removing?.name ?? ""}”?`}
        body={<p>Checklists already started from it stay exactly as they are.</p>}
        confirmLabel="Remove template"
        busy={busy}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}

function ArchiveSection({
  business,
  onChanged,
}: {
  business: OrgBusiness;
  onChanged: (status: string, message: string) => void | Promise<void>;
}) {
  const { notify } = useOrgWorkspace();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const archived = business.status !== "active";

  async function setStatus(status: "active" | "archived") {
    setBusy(true);
    const res = await updateBusiness(business.id, { status });
    setBusy(false);
    setConfirming(false);
    if (!res.ok) {
      notify(
        `${business.name} wasn’t ${status === "archived" ? "archived" : "restored"}. ${res.error}`,
        "error",
      );
      return;
    }
    await onChanged(
      status,
      status === "archived" ? `${business.name} archived` : `${business.name} restored`,
    );
  }

  return (
    <section id="archive" className="settings__section settings__section--danger">
      <h2 className="settings__title">{archived ? "Restore business" : "Archive business"}</h2>
      <p className="settings__desc">
        {archived
          ? `${business.name} is archived. Restoring it puts it back in the workspace switcher with everything intact.`
          : `Archiving removes ${business.name} from the workspace switcher. Its customers and records are kept and you can restore it at any time.`}
      </p>
      {archived ? (
        <button
          type="button"
          className="btn btn--ghost"
          disabled={busy}
          onClick={() => void setStatus("active")}
        >
          {busy ? "Restoring…" : `Restore ${business.name}`}
        </button>
      ) : (
        <button type="button" className="btn btn--danger-ghost" onClick={() => setConfirming(true)}>
          Archive {business.name}
        </button>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Archive ${business.name}?`}
        body={
          <p>
            It leaves the workspace switcher for everyone. Nothing is deleted, and
            you can restore it from Businesses.
          </p>
        }
        confirmLabel={`Archive ${business.name}`}
        busy={busy}
        onConfirm={() => void setStatus("archived")}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}

/* ——— Platform administration (Tavelle itself, not an organisation) ——— */

export function PlatformPage() {
  const { me, notify, refreshMe } = useOrgWorkspace();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!me.isPlatformAdmin) {
    return (
      <>
        <PageHeader title="Platform administration" />
        <div className="frame">
          <div className="frame__state">
            <p>This area is for Tavelle platform admins.</p>
            <Link className="btn btn--ghost" to="/app">
              Back to your workspace
            </Link>
          </div>
        </div>
      </>
    );
  }

  async function run(
    key: string,
    fn: () => Promise<{ ok: boolean; error?: string }>,
    done: string,
  ) {
    setBusy(key);
    setError(null);
    const res = await fn();
    setBusy(null);
    if (!res.ok) {
      setError(res.error ?? "Something went wrong.");
      return false;
    }
    notify(done);
    await refreshMe();
    return true;
  }

  async function onProvision(e: FormEvent) {
    e.preventDefault();
    const ok = await run(
      "provision",
      () => createOrg({ name: name.trim(), slug: slug.trim(), displayName: name.trim() }),
      `${name.trim()} created`,
    );
    if (ok) {
      setName("");
      setSlug("");
    }
  }

  return (
    <>
      <PageHeader
        title="Platform administration"
        description="Tavelle itself: creating organisations and loading sample data. Separate from any organisation’s own settings."
      />
      <div className="settings">
        <nav className="settings__nav" aria-label="Platform sections">
          <a href="#organisations" className="settings__nav-link">
            Organisations
          </a>
          <a href="#sample-data" className="settings__nav-link">
            Sample data
          </a>
        </nav>
        <div className="settings__body">
          <section id="organisations" className="settings__section">
            <h2 className="settings__title">Create an organisation</h2>
            <p className="settings__desc">
              Tavelle is invite-only, so organisations are created here. You become
              its owner.
            </p>
            <form className="form form--row" onSubmit={(e) => void onProvision(e)}>
              <Field label="Name">
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field label="Short name" hint="Lowercase letters, numbers and hyphens.">
                <input
                  type="text"
                  required
                  pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
                  minLength={2}
                  maxLength={64}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                />
              </Field>
              <button type="submit" className="btn btn--primary" disabled={busy !== null}>
                {busy === "provision" ? "Creating…" : "Create organisation"}
              </button>
            </form>
          </section>

          <section id="sample-data" className="settings__section">
            <h2 className="settings__title">Sample data</h2>
            <p className="settings__desc">
              For local and staging environments. Both are safe to run more than
              once and are blocked in production.
            </p>
            <div className="settings__actions">
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy !== null}
                onClick={() =>
                  void run("hyperlynx", seedHyperlynx, "HyperLynx businesses are set up")
                }
              >
                {busy === "hyperlynx" ? "Setting up…" : "Set up HyperLynx businesses"}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy !== null}
                onClick={() => void run("demo", seedDemoOrgs, "Demo organisation added")}
              >
                {busy === "demo" ? "Adding…" : "Add a demo organisation"}
              </button>
            </div>
            {error && (
              <p className="form__error" role="alert">
                {error}
              </p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
