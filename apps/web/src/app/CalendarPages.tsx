import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  CALENDAR_KIND_LABEL,
  clockLabel,
  type CalendarEvent,
  type CalendarItem,
  type Customer,
  type Project,
  type Task,
} from "@tavelle/contracts";
import {
  createCalendarEvent,
  createPage,
  getCalendar,
  getCalendarEvent,
  listCustomers,
  listProjects,
  listTasks,
  removeCalendarEvent,
  updateCalendarEvent,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, setViewCache } from "../lib/view-cache";
import { longDay, timeRange, todayIso } from "../lib/dates";
import { TaskSlideOver } from "./TasksPages";
import { ConfirmDialog, Field, Icon, PageHeader, SegmentedControl, SlideOver } from "./ui";
import { PageGate } from "./PageGate";

/* ——— Days ——— */

function parts(day: string) {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return { y, m, d };
}

function iso(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function shiftDay(day: string, by: number) {
  const { y, m, d } = parts(day);
  return iso(new Date(Date.UTC(y, m - 1, d + by)));
}

/** 0 for Monday through 6 for Sunday: weeks here start on a Monday. */
function weekdayMon(day: string) {
  const { y, m, d } = parts(day);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function monthOfDay(day: string) {
  return day.slice(0, 7);
}

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1 + by, 1));
  return iso(date).slice(0, 7);
}

/** The weeks a month view shows: Monday before the 1st to Sunday after the last day. */
function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const start = shiftDay(first, -weekdayMon(first));
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = iso(new Date(Date.UTC(y, m, 0)));
  const end = shiftDay(last, 6 - weekdayMon(last));
  const weeks: string[][] = [];
  for (let day = start; day <= end; day = shiftDay(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => shiftDay(day, i)));
  }
  return weeks;
}

const MONTH = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
const SHORT_MONTH = new Intl.DateTimeFormat("en-AU", { month: "short", year: "numeric", timeZone: "UTC" });
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export { longDay, timeRange };

/** Where an item leads: the record it came from. Events and tasks open in place. */
function hrefFor(item: CalendarItem): string | null {
  switch (item.kind) {
    case "follow_up":
    case "expected_close":
      return item.clientId ? `/app/customers/${item.clientId}?tab=sales` : "/app/pipeline";
    case "project_due":
      return item.clientId ? `/app/customers/${item.clientId}?tab=onboarding&show=projects` : "/app/projects";
    case "invoice_due":
      return item.clientId ? `/app/customers/${item.clientId}?tab=portal&show=billing` : null;
    case "payment":
      return "/app/finance?show=recurring";
    default:
      return null;
  }
}

/* ——— One thing on a day ——— */

function ItemChip({
  item,
  compact,
  onOpenEvent,
  onOpenTask,
}: {
  item: CalendarItem;
  compact?: boolean;
  onOpenEvent: (id: string) => void;
  onOpenTask: (id: string) => void;
}) {
  const inner = (
    <>
      <span className={`cal-dot cal-dot--${item.kind}`} aria-hidden="true" />
      {item.startTime && <span className="cal-item__time num">{clockLabel(item.startTime)}</span>}
      <span className={item.done ? "cal-item__title cal-item__title--done" : "cal-item__title"}>{item.title}</span>
      {!compact && (
        <span className="cal-item__meta">
          {CALENDAR_KIND_LABEL[item.kind]}
          {item.customerName ? ` · ${item.customerName}` : ""}
        </span>
      )}
    </>
  );
  const className = compact ? "cal-item cal-item--compact" : "cal-item";
  const label = `${CALENDAR_KIND_LABEL[item.kind]}: ${item.title}${item.customerName ? `, ${item.customerName}` : ""}`;
  if (item.kind === "event") {
    return (
      <button type="button" className={className} aria-label={compact ? label : undefined} onClick={() => onOpenEvent(item.refId)}>
        {inner}
      </button>
    );
  }
  if (item.kind === "task") {
    return (
      <button type="button" className={className} aria-label={compact ? label : undefined} onClick={() => onOpenTask(item.refId)}>
        {inner}
      </button>
    );
  }
  const href = hrefFor(item);
  return href ? (
    <Link className={className} to={href} aria-label={compact ? label : undefined}>
      {inner}
    </Link>
  ) : (
    <span className={className}>{inner}</span>
  );
}

/* ——— The calendar ——— */

type Panel = { mode: "create"; day: string; customerId?: string } | { mode: "edit"; id: string } | null;

export function CalendarPage() {
  const { activeBusiness, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const today = todayIso();
  const month = /^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : monthOfDay(today);
  const view: "month" | "list" =
    params.get("view") === "list" || params.get("view") === "month"
      ? (params.get("view") as "month" | "list")
      : window.matchMedia("(max-width: 767.98px)").matches
        ? "list"
        : "month";
  const [selected, setSelected] = useState(today);
  const weeks = useMemo(() => monthWeeks(month), [month]);
  const from = weeks[0]![0]!;
  const to = weeks[weeks.length - 1]![6]!;

  const [items, setItems] = useState<CalendarItem[] | null>(
    () => getViewCache<CalendarItem[]>(activeBusiness.id, `calendar:${from}:${to}`) ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [openTask, setOpenTask] = useState<Task | null>(null);

  async function inspectTask(id: string) {
    const res = await listTasks({ done: true });
    if (!res.ok) return notify(`Couldn’t open that task. ${res.error}`, "error");
    const found = res.data.tasks.find((t) => t.id === id);
    if (found) setOpenTask(found);
  }

  const load = useCallback(
    async (force = false) => {
      setError(null);
      const key = `calendar:${from}:${to}`;
      const cached = getViewCache<CalendarItem[]>(activeBusiness.id, key);
      if (!force && cached) setItems(cached);
      const res = await fetchApiCached(activeBusiness.id, key, () => getCalendar(from, to), {
        force,
        map: (d) => d.items,
      });
      if (res.ok) {
        setItems(res.data.items);
        setViewCache(activeBusiness.id, key, res.data.items);
      } else setError(res.error);
    },
    [activeBusiness.id, from, to],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // The New menu lands here with ?new=1.
  const wantsNew = params.get("new") === "1";
  const wantEvent = params.get("event");
  useEffect(() => {
    if (!wantsNew && !wantEvent) return;
    const customer = params.get("customer") ?? undefined;
    setPanel(
      wantEvent
        ? { mode: "edit", id: wantEvent }
        : { mode: "create", day: selected >= today ? selected : today, customerId: customer },
    );
    const next = new URLSearchParams(params);
    next.delete("new");
    next.delete("event");
    next.delete("customer");
    setParams(next, { replace: true });
  }, [wantsNew, wantEvent, params, setParams, selected, today]);

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items ?? []) map.set(item.day, [...(map.get(item.day) ?? []), item]);
    return map;
  }, [items]);

  function go(next: { month?: string; view?: "month" | "list" }) {
    const p = new URLSearchParams(params);
    if (next.month) p.set("month", next.month);
    if (next.view) p.set("view", next.view);
    setParams(p, { replace: true });
  }

  const selectedItems = byDay.get(selected) ?? [];
  const listDays = weeks
    .flat()
    .filter((d) => monthOfDay(d) === month && ((byDay.get(d)?.length ?? 0) > 0 || d === today));

  return (
    <PageGate ready={items !== null || error !== null}>
      <PageHeader
        title="Calendar"
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setPanel({ mode: "create", day: selected >= today ? selected : today })}>
            <Icon name="plus" />
            New event
          </button>
        }
      />

      <div className="cal-bar">
        <div className="cal-bar__nav">
          <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => go({ month: shiftMonth(month, -1) })}>
            <Icon name="chevronLeft" />
          </button>
          <h2 className="cal-bar__month">
            <span className="hide-xs">{MONTH.format(new Date(`${month}-01T00:00:00Z`))}</span>
            <span className="show-xs">{SHORT_MONTH.format(new Date(`${month}-01T00:00:00Z`))}</span>
          </h2>
          <button type="button" className="icon-btn" aria-label="Next month" onClick={() => go({ month: shiftMonth(month, 1) })}>
            <Icon name="chevronRight" />
          </button>
          {month !== monthOfDay(today) && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setSelected(today);
                go({ month: monthOfDay(today) });
              }}
            >
              Today
            </button>
          )}
        </div>
        <SegmentedControl
          label="Calendar view"
          value={view}
          options={[
            { value: "month", label: "Month" },
            { value: "list", label: "List" },
          ]}
          onChange={(v) => go({ view: v })}
        />
      </div>

      {error && (
        <div className="frame">
          <div className="frame__state">
            <p>The calendar didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      )}

      {!error && view === "month" && (
        <div className="cal">
          <div className="frame cal-month" role="grid" aria-label={MONTH.format(new Date(`${month}-01T00:00:00Z`))}>
            <div className="cal-month__head" role="row">
              {WEEKDAYS.map((w) => (
                <span key={w} role="columnheader" className="cal-month__weekday">
                  {w}
                </span>
              ))}
            </div>
            {weeks.map((week) => (
              <div key={week[0]} className="cal-month__week" role="row">
                {week.map((day) => {
                  const dayItems = byDay.get(day) ?? [];
                  const shown = dayItems.slice(0, 3);
                  const classes = [
                    "cal-day",
                    monthOfDay(day) !== month ? "cal-day--outside" : "",
                    day === today ? "cal-day--today" : "",
                    day === selected ? "cal-day--selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <div key={day} role="gridcell" className={classes} aria-selected={day === selected}>
                      <button
                        type="button"
                        className="cal-day__num num"
                        aria-label={`${longDay(day)}${dayItems.length ? `, ${dayItems.length === 1 ? "1 thing" : `${dayItems.length} things`}` : ""}`}
                        onClick={() => setSelected(day)}
                      >
                        {parts(day).d}
                      </button>
                      <div className="cal-day__items">
                        {shown.map((item) => (
                          <ItemChip
                            key={item.key}
                            item={item}
                            compact
                            onOpenEvent={(id) => setPanel({ mode: "edit", id })}
                            onOpenTask={(id) => void inspectTask(id)}
                          />
                        ))}
                        {dayItems.length > shown.length && (
                          <button type="button" className="cal-day__more" onClick={() => setSelected(day)}>
                            {dayItems.length - shown.length} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {items === null && <div className="cal-month__loading" aria-hidden="true" />}
          </div>

          <section className="frame cal-side" aria-labelledby="cal-side-title">
            <div className="frame__head">
              <h2 id="cal-side-title" className="frame__title">
                {selected === today ? "Today" : longDay(selected)}
              </h2>
              <button type="button" className="link-btn link-btn--sm" onClick={() => setPanel({ mode: "create", day: selected })}>
                Add
              </button>
            </div>
            {selectedItems.length === 0 ? (
              <p className="dash__none dash__none--pad">Nothing on this day.</p>
            ) : (
              <ul className="cal-list">
                {selectedItems.map((item) => (
                  <li key={item.key}>
                    <ItemChip
                      item={item}
                      onOpenEvent={(id) => setPanel({ mode: "edit", id })}
                      onOpenTask={(id) => void inspectTask(id)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {!error && view === "list" && (
        <section className="frame cal-agenda" aria-label="This month, day by day">
          {items === null && (
            <div className="frame__state">
              <span className="skeleton" style={{ width: "45%" }} />
            </div>
          )}
          {items !== null && listDays.length === 0 && (
            <div className="frame__state">
              <p className="frame__state-title">Nothing this month</p>
              <p>Book a meeting or a reminder, or move to another month.</p>
            </div>
          )}
          {items !== null &&
            listDays.map((day) => (
              <div key={day} className={day === today ? "cal-agenda__day cal-agenda__day--today" : "cal-agenda__day"}>
                <h3 className="cal-agenda__date">
                  {day === today ? `Today · ${longDay(day)}` : longDay(day)}
                </h3>
                {(byDay.get(day) ?? []).length === 0 ? (
                  <p className="dash__none">Nothing today.</p>
                ) : (
                  <ul className="cal-list">
                    {(byDay.get(day) ?? []).map((item) => (
                      <li key={item.key}>
                        <ItemChip
                          item={item}
                          onOpenEvent={(id) => setPanel({ mode: "edit", id })}
                          onOpenTask={(id) => void inspectTask(id)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
        </section>
      )}

      <EventSlideOver
        panel={panel}
        onClose={() => setPanel(null)}
        onChanged={async (message) => {
          setPanel(null);
          notify(message);
          await load(true);
        }}
      />

      <TaskSlideOver
        task={openTask}
        onClose={() => setOpenTask(null)}
        onChanged={async (message) => {
          setOpenTask(null);
          notify(message);
          await load(true);
        }}
      />
    </PageGate>
  );
}

/* ——— Booking and editing ——— */

export function EventSlideOver({
  panel,
  customerId,
  onClose,
  onChanged,
}: {
  panel: Panel;
  /** Booking from a customer's record: they're already chosen. */
  customerId?: string;
  onClose: () => void;
  onChanged: (message: string) => void | Promise<void>;
}) {
  return (
    <SlideOver open={panel !== null} title={panel?.mode === "edit" ? "Event" : "New event"} onClose={onClose}>
      {panel && (
        <EventForm
          key={panel.mode === "edit" ? panel.id : `new-${panel.day}`}
          panel={panel}
          customerId={customerId}
          onCancel={onClose}
          onChanged={onChanged}
        />
      )}
    </SlideOver>
  );
}

function EventForm({
  panel,
  customerId: fixedCustomer,
  onCancel,
  onChanged,
}: {
  panel: NonNullable<Panel>;
  customerId?: string;
  onCancel: () => void;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const { activeBusiness } = useWorkspace();
  const navigate = useNavigate();
  const hasCustomers = activeBusiness.modules.includes("crm");
  const hasProjects = hasCustomers && activeBusiness.modules.includes("projects");
  const hasPortal = hasCustomers && activeBusiness.modules.includes("portal");
  const hasPages = activeBusiness.modules.includes("pages");
  const [existing, setExisting] = useState<CalendarEvent | null>(null);
  const [loading, setLoading] = useState(panel.mode === "edit");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  const [title, setTitle] = useState("");
  const [day, setDay] = useState(panel.mode === "create" ? panel.day : "");
  const [allDay, setAllDay] = useState(false);
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("10:00");
  const [place, setPlace] = useState("");
  const [customerId, setCustomerId] = useState(
    fixedCustomer ?? (panel.mode === "create" ? (panel.customerId ?? "") : ""),
  );
  const [projectId, setProjectId] = useState("");
  const [notes, setNotes] = useState("");
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (panel.mode === "edit") {
      void getCalendarEvent(panel.id).then((res) => {
        if (cancelled) return;
        setLoading(false);
        if (!res.ok) return setError(`The event didn’t load. ${res.error}`);
        const e = res.data.event;
        setExisting(e);
        setTitle(e.title);
        setDay(e.day);
        setAllDay(!e.startTime);
        setStart(e.startTime ?? "09:00");
        setEnd(e.endTime ?? "");
        setPlace(e.place ?? "");
        setCustomerId(e.clientId ?? "");
        setProjectId(e.projectId ?? "");
        setNotes(e.notes);
        setVisible(e.customerVisible);
      });
    }
    if (hasCustomers) {
      void listCustomers().then((res) => {
        if (!cancelled && res.ok) setCustomers(res.data.customers.filter((c) => c.status !== "archived"));
      });
    }
    if (hasProjects) {
      void listProjects().then((res) => {
        if (!cancelled && res.ok) setProjects(res.data.projects);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [panel, hasCustomers, hasProjects]);

  const theirProjects = projects.filter((p) => p.clientId === customerId && p.status !== "done");
  const customerName = customers.find((c) => c.id === customerId)?.name;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!allDay && end && end <= start) return setError("The end time has to be after the start.");
    setSaving(true);
    const input = {
      title: title.trim(),
      day,
      startTime: allDay ? null : start,
      endTime: allDay || !end ? null : end,
      place: place.trim() || null,
      notes: notes.trim(),
      ...(hasCustomers ? { customerId: customerId || null } : {}),
      ...(hasProjects ? { projectId: projectId || null } : {}),
      customerVisible: hasPortal && Boolean(customerId) && visible,
    };
    const res = existing ? await updateCalendarEvent(existing.id, input) : await createCalendarEvent(input);
    setSaving(false);
    if (!res.ok) return setError(`The event wasn’t saved. ${res.error}`);
    await onChanged(
      existing
        ? "Event saved"
        : input.customerVisible
          ? `Booked, and shown in ${customerName ?? "their"} portal`
          : "Booked",
    );
  }

  async function confirmRemove() {
    if (!existing) return;
    setSaving(true);
    const res = await removeCalendarEvent(existing.id);
    setSaving(false);
    setRemoving(false);
    if (!res.ok) return setError(`The event wasn’t deleted. ${res.error}`);
    await onChanged(`“${existing.title}” deleted`);
  }

  async function openNotes() {
    if (!existing) return;
    if (existing.pageId) return navigate(`/app/pages/${existing.pageId}`);
    setSaving(true);
    const res = await createPage({ eventId: existing.id });
    setSaving(false);
    if (!res.ok) return setError(`The notes page wasn’t made. ${res.error}`);
    navigate(`/app/pages/${res.data.page.id}`);
  }

  if (loading) return <span className="skeleton" style={{ width: "50%" }} />;

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="What it is">
        <input
          type="text"
          required
          maxLength={200}
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Drop-off, pickup or call"
        />
      </Field>
      <div className="form__pair">
        <Field label="Day">
          <input type="date" required value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <label className="check form__pair-check">
          <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
          <span>All day</span>
        </label>
      </div>
      {!allDay && (
        <div className="form__pair">
          <Field label="Starts">
            <input type="time" required step={300} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Ends" hint="Optional.">
            <input type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
      )}
      <Field label="Where" hint="Optional. An address, or a video call link.">
        <input
          type="text"
          maxLength={500}
          autoComplete="off"
          value={place}
          onChange={(e) => setPlace(e.target.value)}
          placeholder="https://meet.google.com/…"
        />
      </Field>
      {hasCustomers && !fixedCustomer && (
        <Field label="With a customer" hint="Optional.">
          <select
            value={customerId}
            onChange={(e) => {
              setCustomerId(e.target.value);
              setProjectId("");
              if (!e.target.value) setVisible(false);
            }}
          >
            <option value="">No one in particular</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {hasProjects && customerId && theirProjects.length > 0 && (
        <Field label="About a project">
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">None</option>
            {theirProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {hasPortal && customerId && (
        <label className="check">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
          <span>Show it in their portal, and let {customerName ?? "them"} know</span>
        </label>
      )}
      <Field label="Notes" hint="Optional. Only you and your team see these.">
        <textarea rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {existing && hasPages && (
        <button type="button" className="btn btn--ghost event__notes" disabled={saving} onClick={() => void openNotes()}>
          <Icon name="page" />
          {existing.pageId ? "Open the meeting notes" : "Write meeting notes"}
        </button>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving || !title.trim() || !day}>
          {saving ? "Saving…" : existing ? "Save event" : "Book it"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
        {existing && (
          <button type="button" className="btn btn--danger-ghost form__actions-end" onClick={() => setRemoving(true)}>
            Delete
          </button>
        )}
      </div>
      <ConfirmDialog
        open={removing}
        title={`Delete “${existing?.title ?? ""}”?`}
        body={
          <p>
            It comes off the calendar{existing?.customerVisible ? " and out of the customer’s portal" : ""}. Any
            meeting notes stay in Pages.
          </p>
        }
        confirmLabel="Delete event"
        busy={saving}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(false)}
      />
    </form>
  );
}

/* ——— A customer's meetings, on their record ——— */

export function CustomerMeetingsCard({ customerId }: { customerId: string }) {
  const { notify } = useWorkspace();
  const today = todayIso();
  const [items, setItems] = useState<CalendarItem[] | null>(null);
  const [panel, setPanel] = useState<Panel>(null);

  const load = useCallback(async () => {
    const res = await getCalendar(today, shiftDay(today, 60));
    if (res.ok) setItems(res.data.items.filter((i) => i.kind === "event" && i.clientId === customerId));
  }, [today, customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = (items ?? []).slice(0, 4);

  return (
    <section className="frame factcard" aria-labelledby="customer-meetings">
      <div className="frame__head">
        <h2 id="customer-meetings" className="frame__title">
          Meetings
        </h2>
        <button type="button" className="link-btn link-btn--sm" onClick={() => setPanel({ mode: "create", day: today })}>
          Book
        </button>
      </div>
      {items !== null && shown.length === 0 && <p className="dash__none dash__none--pad">Nothing booked with them.</p>}
      {shown.length > 0 && (
        <ul className="cal-list cal-list--card">
          {shown.map((m) => (
            <li key={m.key}>
              <button type="button" className="cal-item" onClick={() => setPanel({ mode: "edit", id: m.refId })}>
                <span className="cal-dot cal-dot--event" aria-hidden="true" />
                <span className="cal-item__title">{m.title}</span>
                <span className="cal-item__meta">
                  {m.day === today ? "Today" : longDay(m.day)}
                  {m.startTime ? `, ${clockLabel(m.startTime)}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <EventSlideOver
        panel={panel}
        customerId={customerId}
        onClose={() => setPanel(null)}
        onChanged={async (message) => {
          setPanel(null);
          notify(message);
          await load();
        }}
      />
    </section>
  );
}
