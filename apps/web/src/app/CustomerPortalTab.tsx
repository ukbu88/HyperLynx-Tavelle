import { useCallback, useEffect, useMemo, useState } from "react";
import type { Contact, PortalAccess, PortalHome } from "@tavelle/contracts";
import {
  invitePortalContact,
  listContacts,
  listPortalAccess,
  previewPortal,
  removePortalAccess,
  resendPortalInvite,
  setPortalAccessStatus,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { PortalHomeView } from "./PortalHomeView";
import { ConfirmDialog, SlideOver, formatDate } from "./ui";

type Row = {
  key: string;
  name: string;
  email: string | null;
  contact: Contact | null;
  access: PortalAccess | null;
};

/** Staff control over who at this customer can sign in, and a preview of what they see. */
export function CustomerPortalTab({
  customerId,
  customerName,
}: {
  customerId: string;
  customerName: string;
}) {
  const { canManage, notify, activeBusiness } = useWorkspace();
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [access, setAccess] = useState<PortalAccess[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [removing, setRemoving] = useState<PortalAccess | null>(null);
  const [preview, setPreview] = useState<PortalHome | "loading" | null>(null);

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
      return { key: ct.id, name: ct.name, email: ct.email, contact: ct, access: match };
    });
    // Access whose contact was later removed still needs to be visible and controllable.
    const orphans = access
      .filter((a) => !used.has(a.id))
      .map((a) => ({ key: a.id, name: a.name, email: a.email, contact: null, access: a }));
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
    setLink({ name: row.name, url: res.data.acceptUrl });
    await load();
  }

  async function newLink(row: Row) {
    if (!row.access) return;
    setBusyKey(row.key);
    const res = await resendPortalInvite(row.access.id);
    setBusyKey(null);
    if (!res.ok) return notify(`A new link wasn’t created. ${res.error}`, "error");
    setLink({ name: row.name, url: res.data.acceptUrl });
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

  async function openPreview() {
    setPreview("loading");
    const res = await previewPortal(customerId);
    if (!res.ok) {
      setPreview(null);
      return notify(`The preview didn’t load. ${res.error}`, "error");
    }
    setPreview(res.data.home);
  }

  return (
    <div className="stack">
      <div className="section-bar">
        <p className="section-bar__text">
          Who at {customerName} can sign in to their {activeBusiness.name} portal. They
          only see what you share.
        </p>
        <button type="button" className="btn btn--ghost" onClick={() => void openPreview()}>
          Preview their portal
        </button>
      </div>

      {link && (
        <div className="callout callout--flush">
          <p>
            Invite ready for <strong>{link.name}</strong>. Email isn’t connected yet, so
            send them this link yourself. It works once, for 7 days.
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
            <p className="frame__state-title">No one to invite yet</p>
            <p>Add a contact with an email address, then give them portal access here.</p>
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
                    <span className="contact__sub">{row.email ?? "No email address"}</span>
                    <span className={`access access--${a?.status ?? "none"}`}>
                      <span className="access__dot" aria-hidden="true" />
                      {!a && "No portal access"}
                      {a?.status === "invited" &&
                        `Invited, not accepted yet${a.inviteExpiresAt ? ` · link expires ${formatDate(a.inviteExpiresAt)}` : ""}`}
                      {a?.status === "active" &&
                        `Can sign in${a.acceptedAt ? ` · since ${formatDate(a.acceptedAt)}` : ""}`}
                      {a?.status === "suspended" && "Suspended, can’t sign in"}
                    </span>
                  </div>
                  {canManage && (
                    <div className="contact__actions">
                      {!a && row.email && (
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          disabled={busy}
                          onClick={() => void invite(row)}
                        >
                          Give portal access
                        </button>
                      )}
                      {!a && !row.email && (
                        <span className="contact__none">Add an email to invite</span>
                      )}
                      {a?.status === "invited" && (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={busy}
                          onClick={() => void newLink(row)}
                        >
                          Create new link
                        </button>
                      )}
                      {a?.status === "active" && (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={busy}
                          onClick={() => void setStatus(row, "suspended")}
                        >
                          Suspend
                        </button>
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

      <ConfirmDialog
        open={removing !== null}
        title={`Remove portal access for ${removing?.name ?? ""}?`}
        body={
          <p>
            Their login to this portal stops working straight away. The contact and
            everything on the customer record stay as they are, and you can invite
            them again later.
          </p>
        }
        confirmLabel={`Remove access for ${removing?.name ?? ""}`}
        busy={busyKey === removing?.id}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />

      <SlideOver
        open={preview !== null}
        title={`What ${customerName} sees`}
        onClose={() => setPreview(null)}
      >
        {preview === "loading" && <span className="skeleton" style={{ width: "50%" }} />}
        {preview && preview !== "loading" && (
          <>
            <p className="preview-note">
              A read-only preview of their portal. They see only what you’ve shared,
              in the sections this business has switched on.
            </p>
            <PortalHomeView home={preview} />
          </>
        )}
      </SlideOver>
    </div>
  );
}
