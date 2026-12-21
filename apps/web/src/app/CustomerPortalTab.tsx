import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { Contact, PortalAccess } from "@tavelle/contracts";
import {
  invitePortalContact,
  listContacts,
  listPortalAccess,
  provisionPortalAccount,
  removePortalAccess,
  resendPortalInvite,
  resetPortalPassword,
  setPortalAccessStatus,
  type ProvisionedCredentials,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import {
  ClientLaunchWizard,
  CredentialsCard,
  generateClientPassword,
} from "./ClientLaunchWizard";
import { ConfirmDialog, Field, Icon, SlideOver, formatDate } from "./ui";

type Row = {
  key: string;
  name: string;
  email: string | null;
  phone: string | null;
  contact: Contact | null;
  access: PortalAccess | null;
};

type ProvisionTarget =
  | { mode: "new" }
  | { mode: "contact"; row: Row }
  | { mode: "reset"; row: Row };

/** Staff control over who at this customer can sign in, generate passwords, and launch their portal. */
export function CustomerPortalTab({
  customerId,
  customerName,
}: {
  customerId: string;
  customerName: string;
}) {
  const { canManage, notify } = useWorkspace();
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [access, setAccess] = useState<PortalAccess[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [link, setLink] = useState<{ name: string; url: string; emailed: boolean } | null>(null);
  const [creds, setCreds] = useState<ProvisionedCredentials | null>(null);
  const [removing, setRemoving] = useState<PortalAccess | null>(null);
  const [launching, setLaunching] = useState(false);
  const [provisioning, setProvisioning] = useState<ProvisionTarget | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const [contactsRes, accessRes] = await Promise.all([
      listContacts(customerId),
      listPortalAccess(customerId),
    ]);
    if (!contactsRes.ok) return setError(contactsRes.error);
    if (!accessRes.ok) return setError(accessRes.error);
    setContacts(contactsRes.data.contacts);
    setAccess(accessRes.data.access);
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo<Row[]>(() => {
    if (!contacts) return [];
    const used = new Set<string>();
    const fromContacts = contacts.map((ct) => {
      const match =
        access.find((a) => a.contactId === ct.id) ??
        access.find((a) => ct.email && a.email === ct.email.toLowerCase()) ??
        null;
      if (match) used.add(match.id);
      return {
        key: ct.id,
        name: ct.name,
        email: ct.email,
        phone: ct.phone,
        contact: ct,
        access: match,
      };
    });
    const orphans = access
      .filter((a) => !used.has(a.id))
      .map((a) => ({
        key: a.id,
        name: a.name,
        email: a.email,
        phone: null,
        contact: null,
        access: a,
      }));
    return [...fromContacts, ...orphans];
  }, [contacts, access]);

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      notify("Invite link copied");
    } catch {
      notify("Copy didn’t work. Select the link and copy it manually.", "error");
    }
  }

  async function invite(row: Row) {
    if (!row.contact) return;
    setBusyKey(row.key);
    const res = await invitePortalContact(customerId, row.contact.id);
    setBusyKey(null);
    if (!res.ok) return notify(`${row.name} wasn’t invited. ${res.error}`, "error");
    setCreds(null);
    setLink({ name: row.name, url: res.data.acceptUrl, emailed: Boolean(res.data.emailed) });
    await load();
  }

  async function newLink(row: Row) {
    if (!row.access) return;
    setBusyKey(row.key);
    const res = await resendPortalInvite(row.access.id);
    setBusyKey(null);
    if (!res.ok) return notify(`A new link wasn’t created. ${res.error}`, "error");
    setCreds(null);
    setLink({ name: row.name, url: res.data.acceptUrl, emailed: Boolean(res.data.emailed) });
    await load();
  }

  async function setStatus(row: Row, status: "active" | "suspended") {
    if (!row.access) return;
    setBusyKey(row.key);
    const res = await setPortalAccessStatus(row.access.id, status);
    setBusyKey(null);
    if (!res.ok) return notify(`${row.name} wasn’t changed. ${res.error}`, "error");
    notify(
      status === "suspended"
        ? `${row.name} can no longer sign in`
        : `${row.name} can sign in again`,
    );
    await load();
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusyKey(removing.id);
    const res = await removePortalAccess(removing.id);
    setBusyKey(null);
    const name = removing.name;
    setRemoving(null);
    if (!res.ok) return notify(`Access wasn’t removed. ${res.error}`, "error");
    notify(`Portal access removed for ${name}`);
    await load();
  }

  return (
    <div className="stack">
      <div className="section-bar">
        {canManage && (
          <>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setLaunching(true)}
            >
              Set up &amp; launch portal
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setProvisioning({ mode: "new" })}
            >
              <Icon name="plus" />
              Create login
            </button>
          </>
        )}
        <Link className="btn btn--ghost" to={`/portal?preview=${customerId}`}>
          Preview their portal
        </Link>
      </div>

      {creds && (
        <CredentialsCard
          creds={creds}
          customerId={customerId}
          onDone={() => setCreds(null)}
        />
      )}

      {link && (
        <div className="callout callout--flush">
          <p>
            Invite link ready for <strong>{link.name}</strong>
            {link.emailed
              ? " (emailed automatically — you can also copy and share it directly)."
              : ". Share this single-use link with them — it works for 7 days."}
          </p>
          <div className="callout__row">
            <code className="callout__code">{link.url}</code>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void copy(link.url)}
            >
              Copy link
            </button>
          </div>
        </div>
      )}

      <section className="frame" aria-label="Portal access">
        {error && (
          <div className="frame__state">
            <p>Portal access didn’t load. {error}</p>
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
        {contacts !== null && rows.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No portal logins yet</p>
            <p>Create a client login with an auto-generated password, or launch their full portal setup.</p>
            {canManage && (
              <div className="form__actions">
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => setLaunching(true)}
                >
                  Set up &amp; launch portal
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setProvisioning({ mode: "new" })}
                >
                  Create login only
                </button>
              </div>
            )}
          </div>
        )}
        {rows.length > 0 && (
          <ul className="contact-list">
            {rows.map((row) => {
              const a = row.access;
              const busy = busyKey === row.key || busyKey === a?.id;
              return (
                <li key={row.key} className="contact">
                  <div className="contact__main">
                    <span className="contact__name">{row.name}</span>
                    <span className="contact__sub">
                      {row.email ?? "No email address"}
                      {row.phone ? ` · ${row.phone}` : ""}
                    </span>
                    <span className={`access access--${a?.status ?? "none"}`}>
                      <span className="access__dot" aria-hidden="true" />
                      {!a && "No portal login"}
                      {a?.status === "invited" &&
                        `Invited, not accepted yet${a.inviteExpiresAt ? ` · link expires ${formatDate(a.inviteExpiresAt)}` : ""}`}
                      {a?.status === "active" &&
                        `Active login${a.acceptedAt ? ` · since ${formatDate(a.acceptedAt)}` : ""}`}
                      {a?.status === "suspended" && "Suspended, can’t sign in"}
                    </span>
                  </div>
                  {canManage && (
                    <div className="contact__actions">
                      {!a && (
                        <>
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            disabled={busy}
                            onClick={() => setProvisioning({ mode: "contact", row })}
                          >
                            Create login
                          </button>
                          {row.email && row.contact && (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              disabled={busy}
                              onClick={() => void invite(row)}
                            >
                              Send invite link
                            </button>
                          )}
                        </>
                      )}
                      {a?.status === "invited" && (
                        <>
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            disabled={busy}
                            onClick={() => setProvisioning({ mode: "contact", row })}
                          >
                            Generate password
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            disabled={busy}
                            onClick={() => void newLink(row)}
                          >
                            New link
                          </button>
                        </>
                      )}
                      {a?.status === "active" && (
                        <>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            disabled={busy}
                            onClick={() => setProvisioning({ mode: "reset", row })}
                          >
                            Reset password
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            disabled={busy}
                            onClick={() => void setStatus(row, "suspended")}
                          >
                            Suspend
                          </button>
                        </>
                      )}
                      {a?.status === "suspended" && (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={busy}
                          onClick={() => void setStatus(row, "active")}
                        >
                          Restore
                        </button>
                      )}
                      {a && (
                        <button
                          type="button"
                          className="btn btn--danger-ghost btn--sm"
                          disabled={busy}
                          onClick={() => setRemoving(a)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {!canManage && (
        <p className="settings__readonly">
          Only organisation owners and admins can change portal access.
        </p>
      )}

      <SlideOver
        open={launching}
        title={`Launch portal · ${customerName}`}
        onClose={() => setLaunching(false)}
      >
        {launching && (
          <ClientLaunchWizard
            customerId={customerId}
            customerName={customerName}
            onFinished={load}
            onClose={() => setLaunching(false)}
          />
        )}
      </SlideOver>

      <SlideOver
        open={provisioning !== null}
        title={
          provisioning?.mode === "reset"
            ? `Reset password · ${provisioning.row.name}`
            : provisioning?.mode === "contact"
              ? `Create login · ${provisioning.row.name}`
              : "Create portal login"
        }
        onClose={() => setProvisioning(null)}
      >
        {provisioning && (
          <ProvisionLoginForm
            customerId={customerId}
            target={provisioning}
            onCreated={async (created) => {
              setProvisioning(null);
              setLink(null);
              setCreds(created);
              notify(
                provisioning.mode === "reset"
                  ? `New password ready for ${created.access.name}`
                  : `Portal login active for ${created.access.name}`,
              );
              await load();
            }}
            onCancel={() => setProvisioning(null)}
          />
        )}
      </SlideOver>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove portal access for ${removing?.name ?? ""}?`}
        body={
          <p>
            Their login to this portal stops working straight away. The contact and
            everything on the customer record stay as they are, and you can create a
            login for them again later.
          </p>
        }
        confirmLabel={`Remove access for ${removing?.name ?? ""}`}
        busy={busyKey === removing?.id}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

/** Focused slide-over form to provision an instant client login or reset a client's password. */
function ProvisionLoginForm({
  customerId,
  target,
  onCreated,
  onCancel,
}: {
  customerId: string;
  target: ProvisionTarget;
  onCreated: (creds: ProvisionedCredentials) => Promise<void>;
  onCancel: () => void;
}) {
  const initialRow = target.mode === "new" ? null : target.row;
  const [name, setName] = useState(initialRow?.name ?? "");
  const [email, setEmail] = useState(initialRow?.email ?? "");
  const [phone, setPhone] = useState(initialRow?.phone ?? "");
  const [password, setPassword] = useState(() => generateClientPassword());
  const [sendEmail, setSendEmail] = useState(true);
  const [sendSms, setSendSms] = useState(Boolean(initialRow?.phone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.trim().length < 8) {
      return setError("Password must be at least 8 characters.");
    }
    setBusy(true);

    const res =
      target.mode === "reset" && target.row.access
        ? await resetPortalPassword(target.row.access.id, {
            password: password.trim(),
            sendEmail,
            sendSms: Boolean(sendSms && phone.trim()),
          })
        : await provisionPortalAccount(customerId, {
            ...(target.mode === "contact" && target.row.contact
              ? {
                  contactId: target.row.contact.id,
                  email: target.row.email ? undefined : email.trim(),
                  phone: phone.trim() || undefined,
                }
              : {
                  name: name.trim(),
                  email: email.trim(),
                  phone: phone.trim() || null,
                }),
            password: password.trim(),
            sendEmail,
            sendSms: Boolean(sendSms && phone.trim()),
          });

    setBusy(false);
    if (!res.ok) return setError(res.error);
    await onCreated(res.data);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      {target.mode === "new" && (
        <>
          <Field label="Client name">
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Sam Okafor"
            />
          </Field>
          <div className="form__pair">
            <Field label="Email">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="sam@business.com.au"
              />
            </Field>
            <Field label="Mobile (optional)">
              <input
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (e.target.value.trim()) setSendSms(true);
                }}
                placeholder="0412 345 678"
              />
            </Field>
          </div>
        </>
      )}

      {target.mode === "contact" && !target.row.email && (
        <Field label="Email address" hint="Saved to this contact so they can sign in.">
          <input
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="sam@business.com.au"
          />
        </Field>
      )}

      {target.mode === "contact" && target.row.email && (
        <p className="panel-context">
          Sign-in email: <strong>{target.row.email}</strong>
        </p>
      )}

      {target.mode === "reset" && (
        <p className="panel-context">
          Generates a new password for <strong>{target.row.email}</strong> and replaces their
          current password right away.
        </p>
      )}

      <Field
        label={target.mode === "reset" ? "New password" : "Password"}
        hint="Auto-generated and easy to type on a phone — edit or regenerate if you like."
      >
        <div className="pw-gen">
          <input
            type="text"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="pw-gen__input"
          />
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setPassword(generateClientPassword())}
          >
            Regenerate
          </button>
        </div>
      </Field>

      <div className="launch-checks">
        <label className="check">
          <input
            type="checkbox"
            checked={sendEmail}
            onChange={(e) => setSendEmail(e.target.checked)}
          />
          <span>Email login link &amp; password</span>
        </label>
        {phone.trim() && (
          <label className="check">
            <input
              type="checkbox"
              checked={sendSms}
              onChange={(e) => setSendSms(e.target.checked)}
            />
            <span>Also send via SMS to {phone}</span>
          </label>
        )}
      </div>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}

      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy
            ? "Saving…"
            : target.mode === "reset"
              ? "Save new password"
              : "Create login & activate"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
