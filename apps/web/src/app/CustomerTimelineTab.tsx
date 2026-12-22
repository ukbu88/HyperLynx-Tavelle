import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { ClientNote, CustomerActivityItem } from "@tavelle/contracts";
import {
  createClientNote,
  deleteClientNote,
  listClientNotes,
  listCustomerActivity,
  setClientNoteVisibility,
  updateClientNote,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { getViewCache, setViewCache } from "../lib/view-cache";
import { ConfirmDialog, SegmentedControl, formatDateTime } from "./ui";

type ParsedNote = {
  kind: "booking" | "enquiry" | "repair" | "other";
  badge: string;
  reference: string | null;
  submittedLabel: string | null;
  fields: Array<{ label: string; value: string }>;
  body: string;
};

const STRUCTURED_KEYS = new Map<string, string>([
  ["reference", "Reference"],
  ["type", "Type"],
  ["device", "Device"],
  ["submitted", "Submitted"],
  ["symptoms", "Fault / issue"],
  ["logistics", "Logistics"],
  ["suburb", "Suburb"],
  ["outcome", "Outcome"],
  ["repair id", "Repair ID"],
  ["landing page", "Page"],
  ["referrer", "Referrer"],
]);

/** Parses inbound webhook booking/enquiry notes and logged repair notes into crisp cards. */
function parseStructuredNote(raw: string): ParsedNote | null {
  const lines = raw.split(/\r?\n/);
  const kv: Array<{ key: string; label: string; value: string }> = [];
  const rest: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon > 0) {
      const k = trimmed.slice(0, colon).trim().toLowerCase();
      const label = STRUCTURED_KEYS.get(k);
      if (label) {
        const value = trimmed.slice(colon + 1).trim();
        if (value) kv.push({ key: k, label, value });
        continue;
      }
    }
    rest.push(trimmed);
  }

  const hasTypeOrRef = kv.some((x) => x.key === "type" || x.key === "reference");
  if (!hasTypeOrRef || kv.length < 2) return null;

  const typeVal = kv.find((x) => x.key === "type")?.value.toLowerCase() ?? "";
  let kind: ParsedNote["kind"] = "other";
  let badge = "Submission";
  if (typeVal.includes("booking")) {
    kind = "booking";
    badge = typeVal.includes("confirmed") ? "Confirmed booking" : "Booking request";
  } else if (typeVal.includes("repair")) {
    kind = "repair";
    badge = "Repair logged";
  } else if (typeVal.includes("enquiry") || kv.some((x) => x.key === "device")) {
    kind = "enquiry";
    badge = "Enquiry";
  }

  const reference = kv.find((x) => x.key === "reference")?.value ?? null;
  const rawSubmitted = kv.find((x) => x.key === "submitted")?.value ?? null;
  let submittedLabel: string | null = null;
  if (rawSubmitted) {
    const parsedDate = new Date(rawSubmitted);
    submittedLabel = Number.isNaN(parsedDate.getTime())
      ? rawSubmitted
      : formatDateTime(parsedDate.toISOString());
  }

  const fields = kv
    .filter((x) => !["reference", "type", "submitted", "landing page", "referrer", "repair id"].includes(x.key))
    .map((x) => ({
      label: x.label,
      value: x.key === "logistics" ? x.value.charAt(0).toUpperCase() + x.value.slice(1) : x.value,
    }));

  return {
    kind,
    badge,
    reference,
    submittedLabel,
    fields,
    body: rest.join("\n"),
  };
}

/**
 * A readable sentence for one recorded event. Notes are a different kind of
 * thing (something a person wrote) and are rendered separately, so a note being
 * created is not repeated here.
 */
export function describeActivity(item: CustomerActivityItem): string | null {
  const m = item.metadata ?? {};
  const text = (key: string) => (typeof m[key] === "string" ? (m[key] as string) : "");
  const named = (prefix: string, key = "name") => (text(key) ? `${prefix}: ${text(key)}` : prefix);

  switch (item.action) {
    case "clientNotes.create":
      return null;
    case "customers.create":
      return "Customer record created";
    case "outreach.send":
      return `${text("channel") === "sms" ? "SMS" : "Email"} sent to ${text("recipient") || "customer"} (${text("status") || "logged"})`;
    case "customers.update": {
      if (text("status") === "archived") return "Customer archived";
      if (text("previousStatus") === "archived") return "Customer restored from the archive";
      if (text("status")) return `Status changed to ${text("status")}`;
      return "Customer details updated";
    }
    case "contacts.create":
      return named("Contact added");
    case "contacts.update":
      return named("Contact updated");
    case "contacts.remove":
      return named("Contact removed");
    case "clientNotes.update":
      return "A note was edited";
    case "clientNotes.remove":
      return m.wasShared ? "A shared note was deleted" : "A note was deleted";
    case "clientNotes.setVisibility":
      return text("visibility") === "customer"
        ? "A note was shared with the customer"
        : "A note was made internal again";
    case "portal.access.invite":
      return named("Portal invite created for").replace(": ", " ");
    case "portal.access.setStatus":
      return `Portal access ${text("status") === "suspended" ? "suspended" : "restored"}${text("name") ? ` for ${text("name")}` : ""}`;
    case "portal.access.remove":
      return `Portal access removed${text("name") ? ` for ${text("name")}` : ""}`;
    case "onboarding.steps.create":
      return named("Onboarding step added", "title");
    case "onboarding.steps.update":
      return named(
        text("status") === "done" ? "Onboarding step completed" : "Onboarding step reopened",
        "title",
      );
    case "onboarding.steps.remove":
      return named("Onboarding step removed", "title");
    case "onboarding.applyTemplate":
      return "Onboarding steps added from a template";
    case "onboarding.steps.customerComplete":
      return named("Customer completed a step", "title");
    case "onboarding.steps.customerUpload":
      return text("fileName")
        ? `Customer uploaded ${text("fileName")}`
        : "Customer uploaded a file";
    case "opportunities.create":
      return named("Opportunity added", "title");
    case "opportunities.moveStage":
      return `${text("title") || "Opportunity"} moved to ${text("to") || "a new stage"}`;
    case "opportunities.markWon":
      return named("Opportunity won", "title");
    case "opportunities.markLost":
      return `${named("Opportunity lost", "title")}${text("reason") ? ` (${text("reason")})` : ""}`;
    case "opportunities.reopen":
      return named("Opportunity reopened", "title");
    case "opportunities.update":
      return named("Opportunity updated", "title");
    case "projects.create":
      return named("Project started");
    case "projects.moveStage":
      return `${text("name") || "Project"} moved to ${text("to") || "a new stage"}`;
    case "projects.setStatus":
      return `${text("name") || "Project"} ${
        text("status") === "done"
          ? "finished"
          : text("status") === "on_hold"
            ? "put on hold"
            : "back in progress"
      }`;
    case "projects.update":
      return named("Project updated");
    case "projects.remove":
      return named("Project removed");
    case "files.staffUpload":
      return text("fileName")
        ? `File added: ${text("fileName")}${m.shared === true ? " (shared with customer)" : ""}`
        : "File added";
    case "files.setShared":
      return `${text("fileName") || "A file"} ${m.shared === true ? "shared with" : "hidden from"} the customer`;
    case "files.remove":
      return named("File removed", "fileName");
    case "files.customerUpload":
      return named("Customer sent a file", "fileName");
    case "signoffs.request":
      return named(
        text("kind") === "signature"
          ? "Sent for signature"
          : text("kind") === "quote"
            ? "Quote sent"
            : "Sent for approval",
        "title",
      );
    case "signoffs.withdraw":
      return named("Request withdrawn", "title");
    case "signoffs.customerApprove":
      return named("Customer approved", "title");
    case "signoffs.customerSign":
      return named("Customer signed", "title");
    case "signoffs.customerAcceptQuote":
      return named("Customer accepted the quote", "title");
    case "signoffs.customerRequestChanges":
      return named("Customer asked for changes", "title");
    case "requests.customerCreate":
      return "Customer sent a request";
    case "requests.reply":
      return "A request was answered";
    case "requests.setStatus":
      return text("status") === "closed" ? "A request was closed" : "A request was reopened";
    case "tasks.create":
      return named("Task added", "title");
    case "tasks.complete":
      return named("Task done", "title");
    case "tasks.reopen":
      return named("Task reopened", "title");
    case "calendar.events.create":
      return named("Meeting booked", "title");
    case "pages.create":
      return named(text("kind") === "meeting" ? "Meeting notes started" : text("kind") === "brief" ? "Brief started" : "Page started", "title");
    case "projects.finish":
      return named(
        text("ending") === "managed"
          ? "Project finished, and kept on to manage"
          : "Project finished and handed over",
        "name",
      );
    case "projects.finalInvoiceDone":
      return named("Final invoice reminder cleared", "name");
    case "customers.lockIn": {
      const did = [
        item.metadata?.invited ? "invited to the portal" : "",
        item.metadata?.agreement ? "agreement sent" : "",
        item.metadata?.project ? "project started" : "",
        Number(item.metadata?.steps) > 0 ? `${String(item.metadata?.steps)} setup steps added` : "",
      ].filter(Boolean);
      return did.length > 0 ? `Locked in: ${did.join(", ")}` : "Locked in";
    }
    case "onboarding.steps.customerAnswer":
      return named("Customer answered", "title");
    case "customers.depositDone":
      return "Deposit reminder cleared";
    case "invoices.add":
      return named("Invoice added", "title");
    case "invoices.markPaid":
      return named("Marked as paid", "title");
    case "invoices.markDue":
      return named("Marked as not paid", "title");
    case "invoices.void":
      return named("Voided", "title");
    case "invoices.remove":
      return named("Removed", "title");
    case "invoices.customerSaysPaid":
      return named("Customer says they’ve paid", "title");
    case "messages.customerSend":
      return named("Customer asked for a change", "title");
    case "messages.setRequest":
      return named(
        text("status") === "done"
          ? "Change request finished"
          : text("status") === "in_progress"
            ? "Change request started"
            : text("status") === "open"
              ? "Marked as a change request"
              : "No longer a change request",
        "title",
      );
    case "messages.turnInto":
      return named(
        text("into") === "opportunity"
          ? "Message turned into an opportunity"
          : text("into") === "task"
            ? "Message turned into a task"
            : "Message turned into a project",
        "title",
      );
    default:
      return item.action;
  }
}

type Entry =
  | { kind: "note"; at: string; note: ClientNote }
  | { kind: "event"; at: string; event: CustomerActivityItem; text: string };

/** Notes people wrote and events the system recorded, in one history, kept visibly distinct. */
export function TimelineTab({
  customerId,
  customerName,
  canShare,
  onCount,
  initialNotes,
  initialEvents,
}: {
  customerId: string;
  customerName: string;
  /** Client portal is on for this business, so notes can be shared with the customer. */
  canShare: boolean;
  onCount: (n: number) => void;
  initialNotes?: ClientNote[] | null;
  initialEvents?: CustomerActivityItem[];
}) {
  const { activeBusiness, notify } = useWorkspace();
  const cachedTimeline = getViewCache<{ notes: ClientNote[]; activity: CustomerActivityItem[] }>(
    activeBusiness.id,
    `customer:${customerId}:timeline`,
  );
  const [notes, setNotes] = useState<ClientNote[] | null>(
    () => initialNotes ?? cachedTimeline?.notes ?? null,
  );
  const [events, setEvents] = useState<CustomerActivityItem[]>(
    () => initialEvents ?? cachedTimeline?.activity ?? [],
  );
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<"all" | "notes">("all");
  const [body, setBody] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);
  const [share, setShare] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [removing, setRemoving] = useState<ClientNote | null>(null);

  useEffect(() => {
    if (initialNotes) setNotes(initialNotes);
  }, [initialNotes]);

  useEffect(() => {
    if (initialEvents) setEvents(initialEvents);
  }, [initialEvents]);

  const load = useCallback(async () => {
    setError(null);
    const [notesRes, activityRes] = await Promise.all([
      listClientNotes(customerId),
      listCustomerActivity(customerId),
    ]);
    if (!notesRes.ok) return setError(notesRes.error);
    const loadedNotes = notesRes.data.notes;
    const loadedEvents = activityRes.ok ? activityRes.data.activity : [];
    setNotes(loadedNotes);
    setEvents(loadedEvents);
    setViewCache(activeBusiness.id, `customer:${customerId}:timeline`, {
      notes: loadedNotes,
      activity: loadedEvents,
    });
    const visibleEvents = loadedEvents.filter((e) => describeActivity(e) !== null).length;
    onCount(loadedNotes.length + visibleEvents);
  }, [activeBusiness.id, customerId, onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = (notes ?? []).map((note) => ({ kind: "note", at: note.createdAt, note }));
    if (show === "all") {
      for (const event of events) {
        const text = describeActivity(event);
        if (text) out.push({ kind: "event", at: event.createdAt, event, text });
      }
    }
    return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }, [notes, events, show]);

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
    if (!res.ok) return setSaveError(`The note wasn’t saved. ${res.error}`);
    setBody("");
    setShare(false);
    setComposerOpen(false);
    await load();
  }

  async function toggleShared(note: ClientNote) {
    const next = note.visibility === "customer" ? "internal" : "customer";
    setBusyId(note.id);
    const res = await setClientNoteVisibility(note.id, next);
    setBusyId(null);
    if (!res.ok) return notify(`The note wasn’t changed. ${res.error}`, "error");
    notify(
      next === "customer"
        ? `Shared with ${customerName} in their portal`
        : `No longer shared with ${customerName}`,
    );
    await load();
  }

  async function saveEdit() {
    if (!editing || !editing.body.trim()) return;
    setBusyId(editing.id);
    const res = await updateClientNote(editing.id, editing.body.trim());
    setBusyId(null);
    if (!res.ok) return notify(`The note wasn’t saved. ${res.error}`, "error");
    setEditing(null);
    await load();
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusyId(removing.id);
    const res = await deleteClientNote(removing.id);
    setBusyId(null);
    setRemoving(null);
    if (!res.ok) return notify(`The note wasn’t deleted. ${res.error}`, "error");
    notify("Note deleted");
    await load();
  }

  return (
    <div className="stack">
      <form
        className={composerOpen || body ? "composer composer--open" : "composer composer--compact"}
        onSubmit={(e) => void onSubmit(e)}
      >
        <label className="field">
          <span className="visually-hidden">Add a note</span>
          <textarea
            rows={composerOpen || body ? 3 : 1}
            maxLength={4000}
            value={body}
            onFocus={() => setComposerOpen(true)}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Add a note…"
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
        {(composerOpen || body) && (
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
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setBody("");
                setComposerOpen(false);
              }}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn--primary btn--sm" disabled={saving || !body.trim()}>
              {saving ? "Saving…" : "Save note"}
            </button>
          </div>
        )}
      </form>

      <div className="activity-toolbar">
        <SegmentedControl
          label="Show in activity"
          value={show}
          options={[
            { value: "all", label: "Everything" },
            { value: "notes", label: "Notes only" },
          ]}
          onChange={setShow}
        />
      </div>

      <section className="frame" aria-label="Timeline">
        {error && (
          <div className="frame__state">
            <p>The timeline didn’t load. {error}</p>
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
        {notes !== null && entries.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">Nothing here yet</p>
            <p>Notes you save and changes to this customer build up a history here.</p>
          </div>
        )}
        {entries.length > 0 && (
          <ol className="timeline">
            {entries.map((entry) =>
              entry.kind === "event" ? (
                <li key={`e-${entry.event.id}`} className="timeline__item timeline__item--event">
                  <time className="timeline__time num" dateTime={entry.at}>
                    {formatDateTime(entry.at)}
                  </time>
                  <p className="timeline__event">
                    {entry.text}
                    {entry.event.actorName && (
                      <span className="timeline__actor"> · {entry.event.actorName}</span>
                    )}
                  </p>
                </li>
              ) : (
                <li key={`n-${entry.note.id}`} className="timeline__item">
                  <time className="timeline__time num" dateTime={entry.at}>
                    {formatDateTime(entry.at)}
                  </time>
                  <div className="timeline__content">
                    {editing?.id === entry.note.id ? (
                      <div className="timeline__edit">
                        <label className="field">
                          <span className="field__label">Edit note</span>
                          <textarea
                            rows={3}
                            maxLength={4000}
                            value={editing.body}
                            autoFocus
                            onChange={(e) => setEditing({ id: editing.id, body: e.target.value })}
                          />
                        </label>
                        <div className="request__actions">
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            disabled={busyId === entry.note.id || !editing.body.trim()}
                            onClick={() => void saveEdit()}
                          >
                            Save note
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => setEditing(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (() => {
                      const structured = parseStructuredNote(entry.note.body);
                      return (
                        <>
                          {structured ? (
                            <div className={`booking-card booking-card--${structured.kind}`}>
                              <div className="booking-card__head">
                                <span className={`booking-card__badge booking-card__badge--${structured.kind}`}>
                                  {structured.badge}
                                </span>
                                {structured.reference && (
                                  <span className="booking-card__ref num">{structured.reference}</span>
                                )}
                                {structured.submittedLabel && (
                                  <span className="booking-card__when num">{structured.submittedLabel}</span>
                                )}
                              </div>
                              {structured.fields.length > 0 && (
                                <dl className="booking-card__grid">
                                  {structured.fields.map((f) => (
                                    <div key={f.label} className="booking-card__field">
                                      <dt>{f.label}</dt>
                                      <dd>{f.value}</dd>
                                    </div>
                                  ))}
                                </dl>
                              )}
                              {structured.body && (
                                <p className="booking-card__body">{structured.body}</p>
                              )}
                            </div>
                          ) : (
                            <p className="timeline__body">{entry.note.body}</p>
                          )}
                          <div className="timeline__meta">
                            {canShare && (
                              <span
                                className={
                                  entry.note.visibility === "customer"
                                    ? "tag tag--shared"
                                    : "tag tag--internal"
                                }
                              >
                                {entry.note.visibility === "customer"
                                  ? "Shared with customer"
                                  : "Internal only"}
                              </span>
                            )}
                            {canShare && (
                              <button
                                type="button"
                                className="link-btn link-btn--sm"
                                disabled={busyId === entry.note.id}
                                onClick={() => void toggleShared(entry.note)}
                              >
                                {entry.note.visibility === "customer"
                                  ? "Stop sharing"
                                  : "Share with customer"}
                              </button>
                            )}
                            <button
                              type="button"
                              className="link-btn link-btn--sm"
                              onClick={() => setEditing({ id: entry.note.id, body: entry.note.body })}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="link-btn link-btn--sm link-btn--danger"
                              onClick={() => setRemoving(entry.note)}
                            >
                              Delete
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </li>
              ),
            )}
          </ol>
        )}
      </section>

      <ConfirmDialog
        open={removing !== null}
        title="Delete this note?"
        body={
          <p>
            The note is removed for good
            {removing?.visibility === "customer"
              ? `, including from ${customerName}’s portal.`
              : "."}{" "}
            The timeline keeps a line saying a note was deleted, without its text.
          </p>
        }
        confirmLabel="Delete note"
        busy={busyId === removing?.id}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
