import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  TASK_GROUPS,
  parseQuickTask,
  taskGroup,
  type Customer,
  type Member,
  type Project,
  type Task,
  type TaskGroup,
} from "@tavelle/contracts";
import {
  createTask,
  listCustomers,
  listMembers,
  listProjects,
  listTasks,
  removeTask,
  updateTask,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, invalidateViewCache, setViewCache } from "../lib/view-cache";
import { formatDay, todayIso } from "../lib/dates";
import { ConfirmDialog, Field, Icon, PageHeader, SegmentedControl, SlideOver } from "./ui";
import { PageGate } from "./PageGate";

const WEEKDAY = new Intl.DateTimeFormat("en-AU", { weekday: "short" });

function shiftDay(day: string, by: number) {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d + by));
  return date.toISOString().slice(0, 10);
}

/** "Today", "Tomorrow", "Fri", or "12 Dec": the plainest way to say when. */
export function dueLabel(dueDate: string, today: string) {
  if (dueDate === today) return "Today";
  if (dueDate === shiftDay(today, 1)) return "Tomorrow";
  if (dueDate === shiftDay(today, -1)) return "Yesterday";
  if (dueDate > today && dueDate <= shiftDay(today, 6)) {
    return WEEKDAY.format(new Date(`${dueDate}T00:00:00`));
  }
  return formatDay(dueDate);
}

/** "today", "tomorrow", "Fri" or "12 Dec", to follow the word "due". */
export function friendlyDue(dueDate: string, today: string) {
  const label = dueLabel(dueDate, today);
  return label === "Today" || label === "Tomorrow" || label === "Yesterday" ? label.toLowerCase() : label;
}

/** The people a task can be given to. Empty when this person can't see the team. */
function useMembers() {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    let cancelled = false;
    void listMembers().then((res) => {
      if (!cancelled && res.ok) setMembers(res.data.members);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return members;
}

/**
 * The quick way in: type what needs doing, with a day on the end if it has
 * one ("Call Sam tomorrow"), and press Enter.
 */
export function TaskQuickAdd({
  customerId,
  placeholder = "Add a task, e.g. Order parts fri",
  onAdded,
  compact,
}: {
  customerId?: string;
  placeholder?: string;
  onAdded: (task: Task) => void | Promise<void>;
  compact?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = todayIso();
  const parsed = parseQuickTask(text, today);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!parsed.title || busy) return;
    setBusy(true);
    setError(null);
    const res = await createTask({
      title: parsed.title,
      dueDate: parsed.dueDate,
      ...(customerId ? { customerId } : {}),
    });
    setBusy(false);
    if (!res.ok) return setError(`The task wasn’t added. ${res.error}`);
    setText("");
    await onAdded(res.data.task);
  }

  return (
    <form className={compact ? "quickadd quickadd--compact" : "quickadd"} onSubmit={(e) => void onSubmit(e)}>
      <label className="quickadd__field">
        <Icon name="plus" className="quickadd__icon" />
        <span className="visually-hidden">New task</span>
        <input
          type="text"
          maxLength={200}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
        />
      </label>
      {parsed.dueDate && text.trim() && (
        <span className="quickadd__due" aria-live="polite">
          Due {friendlyDue(parsed.dueDate, today)}
        </span>
      )}
      <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !parsed.title}>
        {busy ? "Adding…" : "Add"}
      </button>
      {error && (
        <p className="form__error quickadd__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** One task in a list: tick it off, or expand/open it. */
export function TaskRow({
  task,
  today,
  showCustomer = true,
  showAssignee,
  expanded,
  onToggle,
  onOpen,
  onEdit,
}: {
  task: Task;
  today: string;
  showCustomer?: boolean;
  showAssignee?: boolean;
  /** When provided, clicking the row expands details inline instead of opening the side panel. */
  expanded?: boolean;
  onToggle: (task: Task) => void;
  onOpen: (task: Task) => void;
  onEdit?: (task: Task) => void;
}) {
  const overdue = !task.done && task.dueDate !== null && task.dueDate < today;
  return (
    <li
      className={task.done ? "task task--done" : expanded ? "task task--open" : "task"}
      data-intel-focus={`task:${task.id}`}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={task.done}
        className="task__check"
        aria-label={task.done ? `Mark “${task.title}” as not done` : `Mark “${task.title}” as done`}
        onClick={() => onToggle(task)}
      >
        <Icon name={task.done ? "check" : "circle"} />
      </button>
      <div className="task__col">
        <button
          type="button"
          className="task__main"
          aria-expanded={onEdit ? Boolean(expanded) : undefined}
          onClick={() => onOpen(task)}
        >
          <span className="task__title">{task.title}</span>
          <span className="task__meta">
            {task.dueDate && (
              <span className={overdue ? "task__due task__due--late" : "task__due"}>
                {overdue ? "Overdue · " : ""}
                {dueLabel(task.dueDate, today)}
              </span>
            )}
            {showCustomer && task.customerName && <span>{task.customerName}</span>}
            {!expanded && task.notes && (
              <span className="task__has-notes" aria-label="Has notes">
                Notes
              </span>
            )}
          </span>
        </button>
        {expanded && onEdit && (
          <div className="task__detail">
            {task.notes && <p className="task__notes">{task.notes}</p>}
            <div className="task__detail-meta">
              {task.clientId && task.customerName && (
                <Link className="link-btn link-btn--sm" to={`/app/customers/${task.clientId}`}>
                  {task.customerName}
                </Link>
              )}
              {task.projectName && <span>Project: {task.projectName}</span>}
              {showAssignee && task.assigneeName && <span>Assigned to {task.assigneeName}</span>}
            </div>
            <div className="task__detail-actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => onEdit(task)}
              >
                Edit details
              </button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/** Ticking a task off or back on, with the list updated straight away. */
function useTaskToggle(setTasks: (fn: (list: Task[] | null) => Task[] | null) => void) {
  const { notify } = useWorkspace();
  return useCallback(
    async (task: Task) => {
      const done = !task.done;
      setTasks((list) => (list ?? []).map((t) => (t.id === task.id ? { ...t, done } : t)));
      const res = await updateTask(task.id, { done });
      if (!res.ok) {
        setTasks((list) => (list ?? []).map((t) => (t.id === task.id ? task : t)));
        return notify(`“${task.title}” wasn’t changed. ${res.error}`, "error");
      }
      setTasks((list) => (list ?? []).map((t) => (t.id === task.id ? res.data.task : t)));
    },
    [notify, setTasks],
  );
}

/** The whole task: what, when, who, and what it is about. */
function TaskPanel({
  task,
  onSaved,
  onRemoved,
  onCancel,
}: {
  task: Task;
  onSaved: (task: Task) => void | Promise<void>;
  onRemoved: (task: Task) => void | Promise<void>;
  onCancel: () => void;
}) {
  const { activeBusiness } = useWorkspace();
  const hasCustomers = activeBusiness.modules.includes("crm");
  const hasProjects = hasCustomers && activeBusiness.modules.includes("projects");
  const members = useMembers();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [dueDate, setDueDate] = useState(task.dueDate ?? "");
  const [assignee, setAssignee] = useState(task.assigneeUserId ?? "");
  const [customerId, setCustomerId] = useState(task.clientId ?? "");
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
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
  }, [hasCustomers, hasProjects]);

  const theirProjects = projects.filter((p) => p.clientId === customerId && p.status !== "done");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await updateTask(task.id, {
      title: title.trim(),
      notes: notes.trim(),
      dueDate: dueDate || null,
      ...(members.length > 0 ? { assigneeUserId: assignee || null } : {}),
      ...(hasCustomers ? { customerId: customerId || null } : {}),
      ...(hasProjects ? { projectId: projectId || null } : {}),
    });
    setSaving(false);
    if (!res.ok) return setError(`The task wasn’t saved. ${res.error}`);
    await onSaved(res.data.task);
  }

  async function confirmRemove() {
    setSaving(true);
    const res = await removeTask(task.id);
    setSaving(false);
    setRemoving(false);
    if (!res.ok) return setError(`The task wasn’t deleted. ${res.error}`);
    await onRemoved(task);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="What needs doing">
        <input
          type="text"
          required
          maxLength={200}
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field label="Notes" hint="Optional. Only you and your team see this.">
        <textarea rows={4} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <div className="form__pair">
        <Field label="Due">
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        {members.length > 0 && (
          <Field label="Who’s doing it">
            <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Anyone</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.isYou ? `${m.name || m.email} (you)` : m.name || m.email}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {hasCustomers && (
        <Field label="Customer" hint="Optional. It shows on their record. They never see it.">
          <select
            value={customerId}
            onChange={(e) => {
              setCustomerId(e.target.value);
              setProjectId("");
            }}
          >
            <option value="">None</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {hasProjects && customerId && theirProjects.length > 0 && (
        <Field label="Project">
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
      {task.pageId && (
        <p className="task__from">
          From the checklist in{" "}
          <Link to={`/app/pages/${task.pageId}`}>{task.pageTitle || "a page"}</Link>. Ticking it here ticks it there.
        </p>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving || !title.trim()}>
          {saving ? "Saving…" : "Save task"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn--danger-ghost form__actions-end" onClick={() => setRemoving(true)}>
          Delete
        </button>
      </div>
      <ConfirmDialog
        open={removing}
        title={`Delete “${task.title}”?`}
        body={<p>It’s gone for good. To keep a record, tick it off instead.</p>}
        confirmLabel="Delete task"
        busy={saving}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(false)}
      />
    </form>
  );
}

/** Opens a task to edit it, from any list. */
export function TaskSlideOver({
  task,
  onClose,
  onChanged,
}: {
  task: Task | null;
  onClose: () => void;
  onChanged: (message: string) => void | Promise<void>;
}) {
  return (
    <SlideOver open={task !== null} title="Task" onClose={onClose}>
      {task && (
        <TaskPanel
          key={task.id}
          task={task}
          onCancel={onClose}
          onSaved={() => onChanged("Task saved")}
          onRemoved={(t) => onChanged(`“${t.title}” deleted`)}
        />
      )}
    </SlideOver>
  );
}

type Who = "me" | "all";

/** Everything to do in the business, in the order it needs doing. */
export function TasksPage() {
  const { activeBusiness, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const who: Who = params.get("who") === "all" ? "all" : "me";
  const [showDone, setShowDone] = useState(false);
  const [tasks, setTasks] = useState<Task[] | null>(
    () => getViewCache<Task[]>(activeBusiness.id, `tasks:${who}`) ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [open, setOpen] = useState<Task | null>(null);
  const today = todayIso();
  const addRef = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (force = false) => {
      setError(null);
      const cached = getViewCache<Task[]>(activeBusiness.id, `tasks:${who}`);
      if (!force && cached) setTasks(cached);
      const res = await fetchApiCached(
        activeBusiness.id,
        `tasks:${who}`,
        () => listTasks({ ...(who === "me" ? { for: "me" as const } : {}), done: true }),
        { force, map: (d) => d.tasks },
      );
      if (res.ok) {
        setTasks(res.data.tasks);
        setViewCache(activeBusiness.id, `tasks:${who}`, res.data.tasks);
      } else setError(res.error);
    },
    [activeBusiness.id, who],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = useTaskToggle(setTasks);

  // ?task= opens one (from the Overview); ?new=1 from the New menu puts the cursor in the box.
  const wantTask = params.get("task");
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!tasks || (!wantTask && !wantsNew)) return;
    if (wantTask) {
      const found = tasks.find((t) => t.id === wantTask);
      if (found) setExpandedId(found.id);
    }
    if (wantsNew) addRef.current?.querySelector("input")?.focus();
    const next = new URLSearchParams(params);
    next.delete("task");
    next.delete("new");
    next.delete("customer");
    setParams(next, { replace: true });
  }, [tasks, wantTask, wantsNew, params, setParams]);

  const groups = useMemo(() => {
    const by = new Map<TaskGroup, Task[]>();
    for (const t of tasks ?? []) {
      const g = taskGroup(t, today);
      by.set(g, [...(by.get(g) ?? []), t]);
    }
    return TASK_GROUPS.map((g) => ({ ...g, tasks: by.get(g.key) ?? [] }));
  }, [tasks, today]);
  const openCount = (tasks ?? []).filter((t) => !t.done).length;
  const doneCount = (tasks ?? []).filter((t) => t.done).length;

  return (
    <PageGate ready={tasks !== null || error !== null}>
      <PageHeader
        title="Tasks"
        actions={
          <SegmentedControl
            label="Whose tasks"
            value={who}
            options={[
              { value: "me", label: "Mine" },
              { value: "all", label: "Everyone’s" },
            ]}
            onChange={(v) => setParams(v === "me" ? {} : { who: v }, { replace: true })}
          />
        }
      />

      <section className="frame tasks" aria-label="Tasks">
        <div className="tasks__add" ref={addRef}>
          <TaskQuickAdd
            onAdded={async (t) => {
              notify(t.dueDate ? `Added, due ${friendlyDue(t.dueDate, today)}` : "Added");
              invalidateViewCache(activeBusiness.id, "overview:");
              await load(true);
            }}
          />
        </div>

        {error && (
          <div className="frame__state">
            <p>Tasks didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {tasks === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {tasks !== null && openCount === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">Nothing to do</p>
            <p>Add a task above — end with “tomorrow” or “fri” to set a due date.</p>
          </div>
        )}

        {groups
          .filter((g) => g.key !== "done" && g.tasks.length > 0)
          .map((g) => (
            <div key={g.key} className="tasks__group">
              <h2 className={g.key === "overdue" ? "tasks__heading tasks__heading--late" : "tasks__heading"}>
                {g.label}
                <span className="tasks__count num">{g.tasks.length}</span>
              </h2>
              <ul className="tasklist">
                {g.tasks.map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    today={today}
                    showAssignee={who === "all"}
                    expanded={expandedId === t.id}
                    onToggle={(x) => void toggle(x)}
                    onOpen={(x) => setExpandedId((cur) => (cur === x.id ? null : x.id))}
                    onEdit={setOpen}
                  />
                ))}
              </ul>
            </div>
          ))}

        {doneCount > 0 && (
          <div className="tasks__group tasks__group--done">
            <button
              type="button"
              className="link-btn link-btn--sm tasks__done-toggle"
              aria-expanded={showDone}
              onClick={() => setShowDone((v) => !v)}
            >
              {showDone ? "Hide" : "Show"} done in the last 30 days ({doneCount})
            </button>
            {showDone && (
              <ul className="tasklist">
                {(groups.find((g) => g.key === "done")?.tasks ?? []).map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    today={today}
                    showAssignee={who === "all"}
                    expanded={expandedId === t.id}
                    onToggle={(x) => void toggle(x)}
                    onOpen={(x) => setExpandedId((cur) => (cur === x.id ? null : x.id))}
                    onEdit={setOpen}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <TaskSlideOver
        task={open}
        onClose={() => setOpen(null)}
        onChanged={async (message) => {
          setOpen(null);
          notify(message);
          invalidateViewCache(activeBusiness.id, "overview:");
          await load(true);
        }}
      />
    </PageGate>
  );
}

/** A customer's open tasks, on their record, with a box to add one. */
export function CustomerTasksCard({
  customerId,
  refresh,
}: {
  customerId: string;
  /** Changes when something elsewhere on the page may have added a task. */
  refresh?: string;
}) {
  const { notify } = useWorkspace();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [open, setOpen] = useState<Task | null>(null);
  const today = todayIso();

  const load = useCallback(async () => {
    const res = await listTasks({ customerId });
    if (res.ok) setTasks(res.data.tasks);
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  const toggle = useTaskToggle(setTasks);
  const shown = (tasks ?? []).slice(0, 6);

  return (
    <section className="frame factcard" aria-labelledby="customer-tasks">
      <div className="frame__head">
        <h2 id="customer-tasks" className="frame__title">
          To do
        </h2>
        <Link className="link-btn link-btn--sm" to="/app/tasks?who=all">
          All tasks
        </Link>
      </div>
      {shown.length > 0 && (
        <ul className="tasklist tasklist--card">
          {shown.map((t) => (
            <TaskRow
              key={t.id}
              task={t}
              today={today}
              showCustomer={false}
              onToggle={(x) => void toggle(x)}
              onOpen={setOpen}
            />
          ))}
        </ul>
      )}
      {tasks !== null && tasks.length > shown.length && (
        <p className="frame__foot">And {tasks.length - shown.length} more.</p>
      )}
      <div className="factcard__add">
        <TaskQuickAdd compact customerId={customerId} placeholder="Add a task for them" onAdded={() => load()} />
      </div>
      <TaskSlideOver
        task={open}
        onClose={() => setOpen(null)}
        onChanged={async (message) => {
          setOpen(null);
          notify(message);
          await load();
        }}
      />
    </section>
  );
}
