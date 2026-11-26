import { useEffect, useState, type FormEvent } from "react";
import {
  createOrg,
  getBusinessModules,
  inviteStaff,
  seedDemoOrgs,
  seedHyperlynx,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Field, PageHeader, monogram } from "./ui";

const MODULE_NAMES: Record<string, string> = {
  crm: "Customers",
};

type ModuleMap = Record<string, Array<{ moduleKey: string; enabled: boolean }> | "error">;

export function SettingsPage() {
  const { me, activeOrg, activeBusiness } = useWorkspace();
  const orgName = activeOrg.displayName ?? activeOrg.orgName;

  const sections = [
    { id: "businesses", label: "Businesses" },
    { id: "team", label: "Team" },
    ...(me.isPlatformAdmin ? [{ id: "platform", label: "Platform tools" }] : []),
  ];

  return (
    <>
      <PageHeader title="Settings" description={`How ${orgName} is set up in Tavelle.`} />

      <div className="settings">
        <nav className="settings__nav" aria-label="Settings sections">
          {sections.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="settings__nav-link">
              {s.label}
            </a>
          ))}
        </nav>

        <div className="settings__body">
          <BusinessesSection
            businesses={me.businesses}
            activeBusinessId={activeBusiness.id}
            orgName={orgName}
          />
          <TeamSection orgName={orgName} />
          {me.isPlatformAdmin && <PlatformSection />}
        </div>
      </div>
    </>
  );
}

function BusinessesSection({
  businesses,
  activeBusinessId,
  orgName,
}: {
  businesses: Array<{ id: string; name: string; slug: string }>;
  activeBusinessId: string;
  orgName: string;
}) {
  const [modules, setModules] = useState<ModuleMap>({});

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      businesses.map(async (b) => {
        const res = await getBusinessModules(b.id);
        return [b.id, res.ok ? res.data.modules : "error"] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setModules(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [businesses]);

  return (
    <section id="businesses" className="settings__section">
      <h2 className="settings__title">Businesses</h2>
      <p className="settings__desc">
        Each business in {orgName} keeps its own customers and has its own set of
        features turned on.
      </p>
      <ul className="biz-list">
        {businesses.map((b) => {
          const mods = modules[b.id];
          return (
            <li key={b.id} className="biz">
              <span className="plate" aria-hidden="true">
                {monogram(b.name)}
              </span>
              <div className="biz__text">
                <span className="biz__name">
                  {b.name}
                  {b.id === activeBusinessId && <span className="tag">Current</span>}
                </span>
                <span className="biz__mods">
                  {mods === undefined && "Loading features…"}
                  {mods === "error" && "Features didn’t load"}
                  {Array.isArray(mods) &&
                    (mods.length === 0
                      ? "No features turned on"
                      : mods
                          .map(
                            (m) =>
                              `${MODULE_NAMES[m.moduleKey] ?? m.moduleKey} ${m.enabled ? "on" : "off"}`,
                          )
                          .join(", "))}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TeamSection({ orgName }: { orgName: string }) {
  const { notify } = useWorkspace();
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
    setEmail("");
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      notify("Invite link copied");
    } catch {
      notify("Copy didn’t work. Select the link and copy it manually.", "error");
    }
  }

  return (
    <section id="team" className="settings__section">
      <h2 className="settings__title">Team</h2>
      <p className="settings__desc">
        Tavelle is invite-only. Invite someone to {orgName} and they get access to
        every business in it.
      </p>
      <form className="form form--row" onSubmit={(e) => void onSubmit(e)}>
        <Field label="Email">
          <input
            type="email"
            required
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Role">
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="admin">Admin</option>
            <option value="member">Member</option>
            <option value="viewer">Viewer</option>
          </select>
        </Field>
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Creating…" : "Create invite"}
        </button>
      </form>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      {invite && (
        <div className="callout">
          <p>
            Invite created for <strong>{invite.email}</strong>. Email isn’t connected
            yet, so send them this link yourself.
          </p>
          <div className="callout__row">
            <code className="callout__code">{invite.url}</code>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void copy(invite.url)}
            >
              Copy link
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function PlatformSection() {
  const { notify, refreshMe } = useWorkspace();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<{ ok: boolean; error?: string }>, done: string) {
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
    <section id="platform" className="settings__section">
      <h2 className="settings__title">Platform tools</h2>
      <p className="settings__desc">
        Only platform admins see this. Use it to create organisations and load
        sample data outside production.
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

      <h3 className="settings__subtitle">Create an organisation</h3>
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
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
