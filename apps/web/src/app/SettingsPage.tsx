import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useParams } from "react-router-dom";
import {
  MODULE_CATALOG,
  NO_PAYMENT_DETAILS,
  PORTAL_SECTIONS,
  type BusinessKind,
  type PaymentDetails,
  MAX_STAGES,
  type OnboardingTemplate,
  type OrgOverview,
  type Pipeline,
  type PortalSettings,
} from "@tavelle/contracts";
import {
  configureBusinessModules,
  createOrg,
  getOrgOverview,
  createPipeline,
  getPortalSettings,
  listPipelines,
  listTemplates,
  removeTemplate,
  savePortalSettings,
  seedDemoOrgs,
  seedHyperlynx,
  updateBusiness,
  updatePipeline,
} from "../lib/api";
import { useOrgWorkspace, useWorkspace } from "./AppLayout";
import {
  ConfirmDialog,
  Field,
  Icon,
  PageHeader,
  SlideOver,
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
        <SettingsNav
          label="Settings sections"
          items={[
            { id: "details", label: "Details" },
            { id: "features", label: "Features" },
            ...(business.modules.includes("portal")
              ? [{ id: "portal", label: "Customer portal" }]
              : []),
            ...(scope === "business" && business.modules.includes("sales")
              ? [{ id: "pipelines", label: "Pipelines" }]
              : []),
            ...(scope === "business" ? [{ id: "templates", label: "Onboarding templates" }] : []),
            ...(canManage ? [{ id: "archive", label: archived ? "Restore" : "Archive" }] : []),
          ]}
        />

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
          {scope === "business" && business.modules.includes("sales") && (
            <PipelinesSection businessName={business.name} canManage={canManage && !archived} />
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

/** The section list beside the settings. It marks the section you are reading. */
function SettingsNav({ label, items }: { label: string; items: { id: string; label: string }[] }) {
  const ids = items.map((i) => i.id).join(" ");
  const [active, setActive] = useState(items[0]?.id ?? "");

  useEffect(() => {
    const list = ids.split(" ").filter(Boolean);
    let frame = 0;
    const measure = () => {
      frame = 0;
      const atEnd =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      // A section counts as the one you are reading once it passes a third of the way up.
      const line = window.innerHeight * 0.33;
      let current = list[0] ?? "";
      for (const id of list) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) current = id;
      }
      // The last sections can be too short to ever reach the top of the screen.
      if (atEnd && window.scrollY > 0) current = list[list.length - 1] ?? current;
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [ids]);

  return (
    <nav className="settings__nav" aria-label={label}>
      {items.map((item) => (
        <a
          key={item.id}
          href={`#${item.id}`}
          className="settings__nav-link"
          aria-current={active === item.id ? "true" : undefined}
        >
          {item.label}
        </a>
      ))}
    </nav>
  );
}

/** One settings card: a heading, what it is for, then its blocks and lists. */
function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="settings__section" aria-labelledby={`${id}-title`}>
      <header className="settings__head">
        <h2 id={`${id}-title`} className="settings__title">
          {title}
        </h2>
        {description && <p className="settings__desc">{description}</p>}
      </header>
      {children}
    </section>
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
    <SettingsSection
      id="details"
      title="Details"
      description="The name your team sees in the workspace switcher."
    >
      <div className="settings__block">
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
      </div>
    </SettingsSection>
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
    <SettingsSection
      id="features"
      title="Features"
      description={`What ${business.name} uses. Turning a feature off hides it and closes it for this business; its records are kept.`}
    >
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
    </SettingsSection>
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
  const [payment, setPayment] = useState<PaymentDetails>(NO_PAYMENT_DETAILS);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const hasBilling = business.modules.includes("financials");

  useEffect(() => {
    let cancelled = false;
    void getPortalSettings(business.id).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setSettings(res.data.settings);
        setWelcome(res.data.settings.welcome);
        setPayment(res.data.settings.payment);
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
    setPayment(res.data.settings.payment);
    notify(message);
  }

  return (
    <SettingsSection
      id="portal"
      title="Customer portal"
      description={`What ${business.name}’s customers see when they sign in. Who can sign in is set on each customer’s record.`}
    >
      {error && (
        <div className="settings__block">
          <p className="form__error">Portal settings didn’t load. {error}</p>
        </div>
      )}
      {!settings && !error && (
        <div className="settings__block">
          <span className="skeleton" style={{ width: "40%" }} />
        </div>
      )}
      {settings && (
        <>
          <div className="settings__block">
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
          </div>

          {hasBilling && (
            <>
              <h3 className="settings__subhead">How customers pay you</h3>
              <div className="settings__block">
                <form
                  className="form form--wide"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save({ ...settings, payment }, "payment", "Payment details saved");
                  }}
                >
                  <p className="form__note">
                    Shown on every unpaid invoice in the portal. Fill in a PayID, or a BSB and
                    account number, or both.
                  </p>
                  <Field label="Account name">
                    <input
                      type="text"
                      maxLength={120}
                      autoComplete="off"
                      disabled={!canManage}
                      value={payment.accountName}
                      onChange={(e) => setPayment({ ...payment, accountName: e.target.value })}
                    />
                  </Field>
                  <div className="form__pair">
                    <Field label="BSB">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={12}
                        autoComplete="off"
                        className="num"
                        disabled={!canManage}
                        value={payment.bsb}
                        onChange={(e) => setPayment({ ...payment, bsb: e.target.value })}
                      />
                    </Field>
                    <Field label="Account number">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={24}
                        autoComplete="off"
                        className="num"
                        disabled={!canManage}
                        value={payment.accountNumber}
                        onChange={(e) => setPayment({ ...payment, accountNumber: e.target.value })}
                      />
                    </Field>
                  </div>
                  <Field label="PayID" hint="An email address, phone number or ABN registered as your PayID.">
                    <input
                      type="text"
                      maxLength={120}
                      autoComplete="off"
                      disabled={!canManage}
                      value={payment.payId}
                      onChange={(e) => setPayment({ ...payment, payId: e.target.value })}
                    />
                  </Field>
                  <Field label="Note" hint="Optional. Anything else they should know when paying.">
                    <input
                      type="text"
                      maxLength={300}
                      autoComplete="off"
                      disabled={!canManage}
                      value={payment.note}
                      onChange={(e) => setPayment({ ...payment, note: e.target.value })}
                    />
                  </Field>
                  {canManage && (
                    <div className="form__actions">
                      <button
                        type="submit"
                        className="btn btn--primary"
                        disabled={
                          busy === "payment" ||
                          JSON.stringify(payment) === JSON.stringify(settings.payment)
                        }
                      >
                        {busy === "payment" ? "Saving…" : "Save payment details"}
                      </button>
                    </div>
                  )}
                </form>
              </div>
            </>
          )}

          <h3 className="settings__subhead">Sections customers can see</h3>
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
    </SettingsSection>
  );
}

type StageDraft = { key: string; id?: string; name: string };

function PipelinesSection({
  businessName,
  canManage,
}: {
  businessName: string;
  canManage: boolean;
}) {
  const { notify } = useOrgWorkspace();
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(null);
  const [editing, setEditing] = useState<Pipeline | null>(null);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await listPipelines();
    setPipelines(res.ok ? res.data.pipelines : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    const res = await createPipeline(newName.trim());
    setBusy(false);
    if (!res.ok) return notify(`The pipeline wasn’t created. ${res.error}`, "error");
    notify(`${res.data.pipeline.name} pipeline created`);
    setNewName("");
    await load();
  }

  return (
    <SettingsSection
      id="pipelines"
      title="Pipelines"
      description={`The sales processes ${businessName} runs and the stages each one moves through. Won and lost are outcomes, so they aren’t stages.`}
    >
      {pipelines === null && (
        <div className="settings__block">
          <span className="skeleton" style={{ width: "40%" }} />
        </div>
      )}
      {pipelines !== null && (
        <ul className="feature-list">
          {pipelines.map((p) => (
            <li key={p.id} className="feature">
              <span className="feature__text">
                <span className="feature__name">{p.name}</span>
                <span className="feature__desc">{p.stages.map((s) => s.name).join(" → ")}</span>
              </span>
              {canManage && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setEditing(p)}
                >
                  Edit stages
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <div className="settings__block">
          <form className="form form--row form--pipeline" onSubmit={(e) => void onCreate(e)}>
            <Field label="New pipeline" hint="Starts with the standard stages; edit them after.">
              <input
                type="text"
                maxLength={80}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Automation services"
              />
            </Field>
            <button type="submit" className="btn btn--ghost" disabled={busy || !newName.trim()}>
              Create pipeline
            </button>
          </form>
        </div>
      )}

      <SlideOver
        open={editing !== null}
        title={editing ? `Edit ${editing.name}` : "Edit pipeline"}
        onClose={() => setEditing(null)}
      >
        {editing && (
          <StageEditor
            key={editing.id}
            pipeline={editing}
            onCancel={() => setEditing(null)}
            onSaved={async (p) => {
              setEditing(null);
              notify(`${p.name} pipeline saved`);
              await load();
            }}
          />
        )}
      </SlideOver>
    </SettingsSection>
  );
}

function StageEditor({
  pipeline,
  onCancel,
  onSaved,
}: {
  pipeline: Pipeline;
  onCancel: () => void;
  onSaved: (pipeline: Pipeline) => void | Promise<void>;
}) {
  const [name, setName] = useState(pipeline.name);
  const [stages, setStages] = useState<StageDraft[]>(() =>
    pipeline.stages.map((s) => ({ key: s.id, id: s.id, name: s.name })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextKey = useRef(0);

  function move(index: number, by: -1 | 1) {
    setStages((list) => {
      const to = index + by;
      if (to < 0 || to >= list.length) return list;
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(to, 0, item!);
      return next;
    });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await updatePipeline(pipeline.id, {
      name: name.trim(),
      stages: stages.map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name.trim() })),
    });
    setSaving(false);
    if (!res.ok) return setError(`The pipeline wasn’t saved. ${res.error}`);
    await onSaved(res.data.pipeline);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Pipeline name">
        <input
          type="text"
          required
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <fieldset className="form__group">
        <legend>Stages, in order</legend>
        <ol className="stage-editor">
          {stages.map((s, i) => (
            <li key={s.key} className="stage-editor__row">
              <input
                type="text"
                required
                maxLength={60}
                aria-label={`Stage ${i + 1} name`}
                value={s.name}
                onChange={(e) =>
                  setStages((list) =>
                    list.map((x) => (x.key === s.key ? { ...x, name: e.target.value } : x)),
                  )
                }
              />
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move ${s.name || "stage"} earlier`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <Icon name="arrowUp" />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move ${s.name || "stage"} later`}
                disabled={i === stages.length - 1}
                onClick={() => move(i, 1)}
              >
                <Icon name="arrowDown" />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove ${s.name || "stage"}`}
                disabled={stages.length === 1}
                onClick={() => setStages((list) => list.filter((x) => x.key !== s.key))}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={stages.length >= MAX_STAGES}
          onClick={() =>
            setStages((list) => [...list, { key: `new-${nextKey.current++}`, name: "" }])
          }
        >
          <Icon name="plus" />
          Add stage
        </button>
        <p className="form__note">
          A stage with open opportunities in it can’t be removed until they’re moved.
        </p>
      </fieldset>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Saving…" : "Save pipeline"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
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
    <SettingsSection
      id="templates"
      title="Onboarding templates"
      description={`Reusable checklists for ${businessName}. To make one, build the checklist on a customer’s Onboarding tab and choose “Save as template”.`}
    >
      {templates === null && (
        <div className="settings__block">
          <span className="skeleton" style={{ width: "40%" }} />
        </div>
      )}
      {templates !== null && templates.length === 0 && (
        <div className="settings__block">
          <p className="settings__empty">No templates yet.</p>
        </div>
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
    </SettingsSection>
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
    <SettingsSection
      id="archive"
      title={archived ? "Restore business" : "Archive business"}
      description={
        archived
          ? `${business.name} is archived. Restoring it puts it back in the workspace switcher with everything intact.`
          : `Archiving removes ${business.name} from the workspace switcher. Its customers and records are kept and you can restore it at any time.`
      }
    >
      <div className="settings__block">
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
      </div>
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
    </SettingsSection>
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
        <SettingsNav
          label="Platform sections"
          items={[
            { id: "organisations", label: "Organisations" },
            { id: "sample-data", label: "Sample data" },
          ]}
        />
        <div className="settings__body">
          <SettingsSection
            id="organisations"
            title="Create an organisation"
            description="Tavelle is invite-only, so organisations are created here. You become its owner."
          >
            <div className="settings__block">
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
            </div>
          </SettingsSection>

          <SettingsSection
            id="sample-data"
            title="Sample data"
            description="For local and staging environments. Both are safe to run more than once and are blocked in production."
          >
            <div className="settings__block">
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
            </div>
          </SettingsSection>
        </div>
      </div>
    </>
  );
}
