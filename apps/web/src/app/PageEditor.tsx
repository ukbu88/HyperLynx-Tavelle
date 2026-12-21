import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Mention from "@tiptap/extension-mention";
import { Placeholder } from "@tiptap/extensions";
import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import {
  PAGE_KINDS,
  UNTITLED,
  clockLabel,
  docTaskItems,
  mentionRef,
  parseMentionRef,
  type Customer,
  type DocNode,
  type MentionKind,
  type Page,
  type PageKind,
  type Project,
  type Task,
} from "@tavelle/contracts";
import {
  archivePage,
  getPage,
  listCustomers,
  listProjects,
  listTasks,
  makePageTasks,
  updatePage,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { longDay } from "../lib/dates";
import { KIND_LABEL, NewPageMenu, updatedLabel } from "./PagesPages";
import { ConfirmDialog, Icon } from "./ui";

/* ——— Things a page can mention ——— */

type MentionItem = { id: string; label: string; kind: MentionKind; sub: string };

const MENTION_KIND_LABEL: Record<MentionKind, string> = {
  customer: "Customer",
  project: "Project",
  task: "Task",
};

/** A checklist item remembers the task it became. */
const LinkedTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      taskId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-task-id"),
        renderHTML: (attrs: { taskId?: string | null }) => (attrs.taskId ? { "data-task-id": attrs.taskId } : {}),
      },
    };
  },
});

type Suggest = {
  items: MentionItem[];
  rect: DOMRect | null;
  index: number;
  command: (item: MentionItem) => void;
};

/* ——— The menu that @ opens ——— */

function MentionMenu({ state, onPick }: { state: Suggest; onPick: (item: MentionItem) => void }) {
  if (!state.rect) return null;
  const top = state.rect.bottom + 6;
  const left = Math.min(state.rect.left, window.innerWidth - 296);
  return (
    <div
      className="mention-menu"
      role="listbox"
      aria-label="Mention"
      style={{ top, left: Math.max(8, left) }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {state.items.length === 0 ? (
        <p className="mention-menu__none">No customer, project or task by that name.</p>
      ) : (
        state.items.map((item, i) => (
          <button
            key={`${item.kind}:${item.id}`}
            type="button"
            role="option"
            aria-selected={i === state.index}
            className={i === state.index ? "mention-menu__item mention-menu__item--on" : "mention-menu__item"}
            onClick={() => onPick(item)}
          >
            <span className="mention-menu__name">{item.label}</span>
            <span className="mention-menu__sub">
              {MENTION_KIND_LABEL[item.kind]}
              {item.sub ? ` · ${item.sub}` : ""}
            </span>
          </button>
        ))
      )}
    </div>
  );
}

/* ——— Formatting ——— */

function Toolbar({ editor }: { editor: Editor }) {
  const [, force] = useState(0);
  useEffect(() => {
    const tick = () => force((n) => n + 1);
    editor.on("selectionUpdate", tick);
    editor.on("transaction", tick);
    return () => {
      editor.off("selectionUpdate", tick);
      editor.off("transaction", tick);
    };
  }, [editor]);

  const groups: Array<Array<{ label: string; title: string; active: boolean; style?: "bold" | "italic"; run: () => void }>> = [
    [
      {
        label: "H2",
        title: "Heading",
        active: editor.isActive("heading", { level: 2 }),
        run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
      },
      {
        label: "H3",
        title: "Subheading",
        active: editor.isActive("heading", { level: 3 }),
        run: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
      },
    ],
    [
      {
        label: "B",
        title: "Bold (⌘B)",
        active: editor.isActive("bold"),
        style: "bold",
        run: () => editor.chain().focus().toggleBold().run(),
      },
      {
        label: "I",
        title: "Italic (⌘I)",
        active: editor.isActive("italic"),
        style: "italic",
        run: () => editor.chain().focus().toggleItalic().run(),
      },
    ],
    [
      {
        label: "Bullets",
        title: "Bulleted list",
        active: editor.isActive("bulletList"),
        run: () => editor.chain().focus().toggleBulletList().run(),
      },
      {
        label: "1. List",
        title: "Numbered list",
        active: editor.isActive("orderedList"),
        run: () => editor.chain().focus().toggleOrderedList().run(),
      },
      {
        label: "Checklist",
        title: "Checklist",
        active: editor.isActive("taskList"),
        run: () => editor.chain().focus().toggleTaskList().run(),
      },
      {
        label: "Quote",
        title: "Quote",
        active: editor.isActive("blockquote"),
        run: () => editor.chain().focus().toggleBlockquote().run(),
      },
    ],
  ];

  return (
    <div className="ptools" role="toolbar" aria-label="Formatting">
      {groups.map((group, gi) => (
        <span key={gi} className="ptools__group">
          {group.map((t) => (
            <button
              key={t.label}
              type="button"
              title={t.title}
              aria-pressed={t.active}
              className={`ptools__btn${t.active ? " ptools__btn--on" : ""}${t.style ? ` ptools__btn--${t.style}` : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={t.run}
            >
              {t.label}
            </button>
          ))}
        </span>
      ))}
      <span className="ptools__group ptools__group--end">
        <button
          type="button"
          title="Mention a customer, project or task"
          className="ptools__btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().insertContent(" @").run()}
        >
          @ Mention
        </button>
      </span>
    </div>
  );
}

/* ——— The page ——— */

type Save = "idle" | "saving" | "saved" | "error";

export default function PageEditor() {
  const { id = "" } = useParams();
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPage(null);
    setError(null);
    void getPage(id).then((res) => {
      if (cancelled) return;
      if (res.ok) setPage(res.data.page);
      else setError(res.status === 404 ? "This page isn’t here. It may have been archived." : res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (error) {
    return (
      <div className="frame">
        <div className="frame__state">
          <p className="frame__state-title">The page didn’t open</p>
          <p>{error}</p>
          <Link className="btn btn--ghost" to="/app/pages">
            Back to Pages
          </Link>
        </div>
      </div>
    );
  }
  if (!page) {
    return (
      <div className="pdoc">
        <span className="skeleton" style={{ width: "50%", height: 32 }} />
      </div>
    );
  }
  // A fresh editor per page, so one page's history never leaks into the next.
  return <PageDoc key={page.id} initial={page} />;
}

function PageDoc({ initial }: { initial: Page }) {
  const { activeBusiness, notify } = useWorkspace();
  const navigate = useNavigate();
  const hasCustomers = activeBusiness.modules.includes("crm");
  const hasProjects = hasCustomers && activeBusiness.modules.includes("projects");
  const hasTasks = activeBusiness.modules.includes("tasks");

  const [page, setPage] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const [save, setSave] = useState<Save>("idle");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const [openToMake, setOpenToMake] = useState(0);
  const [making, setMaking] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [busy, setBusy] = useState(false);

  // What @ can find. Kept in a ref so the editor, made once, always sees the latest.
  const mentionables = useRef<MentionItem[]>([]);
  useEffect(() => {
    mentionables.current = [
      ...customers.map((c) => ({ id: c.id, label: c.name, kind: "customer" as const, sub: "" })),
      ...projects.map((p) => ({ id: p.id, label: p.name, kind: "project" as const, sub: p.customerName })),
      ...tasks
        .filter((t) => !t.done)
        .map((t) => ({ id: t.id, label: t.title, kind: "task" as const, sub: t.customerName ?? "" })),
    ];
  }, [customers, projects, tasks]);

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
    if (hasTasks) {
      void listTasks({}).then((res) => {
        if (!cancelled && res.ok) setTasks(res.data.tasks);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [hasCustomers, hasProjects, hasTasks]);

  /* ——— Saving ——— */

  const pending = useRef<{ title?: string; content?: DocNode }>({});
  const timer = useRef<number | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const change = pending.current;
    if (!change.title && change.title !== "" && !change.content) return true;
    pending.current = {};
    setSave("saving");
    const res = await updatePage(page.id, change);
    if (!res.ok) {
      // Keep what didn't save, so the next try sends it again.
      pending.current = { ...change, ...pending.current };
      setSave("error");
      return false;
    }
    setSave("saved");
    setPage((p) => ({ ...p, ...res.data.page, content: p.content }));
    return true;
  }, [page.id]);

  const queue = useCallback(
    (change: { title?: string; content?: DocNode }) => {
      pending.current = { ...pending.current, ...change };
      setSave("saving");
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 900);
    },
    [flush],
  );

  // Leaving the page saves what's still waiting.
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (timer.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      if (timer.current) void flush();
    };
  }, [flush]);

  /* ——— The editor ——— */

  const suggestRef = useRef<Suggest | null>(null);
  suggestRef.current = suggest;

  const countOpen = useCallback((doc: DocNode) => {
    setOpenToMake(docTaskItems(doc).filter((i) => !i.checked && !i.taskId && i.text.trim()).length);
  }, []);

  const extensions = useMemo(
    () => [
      StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false } }),
      TaskList,
      LinkedTaskItem.configure({ nested: true }),
      Placeholder.configure({
        placeholder: ({ node }) =>
          node.type.name === "heading" ? "Heading" : "Write, or type @ to mention a customer, project or task",
      }),
      Mention.configure({
        HTMLAttributes: { class: "mention" },
        renderText: ({ node }) => `@${node.attrs.label ?? ""}`,
        renderHTML: ({ node }) => {
          const ref = parseMentionRef(node.attrs.id);
          return [
            "span",
            {
              class: `mention mention--${ref?.kind ?? "gone"}`,
              "data-type": "mention",
              "data-id": node.attrs.id,
              role: "link",
              tabindex: "0",
            },
            `@${node.attrs.label ?? ""}`,
          ];
        },
        suggestion: {
          char: "@",
          items: ({ query }: { query: string }) => {
            const q = query.toLowerCase();
            return mentionables.current
              .filter((m) => !q || m.label.toLowerCase().includes(q))
              .sort((a, b) => Number(b.label.toLowerCase().startsWith(q)) - Number(a.label.toLowerCase().startsWith(q)))
              .slice(0, 8);
          },
          command: ({ editor, range, props }) => {
            const item = props as unknown as MentionItem;
            editor
              .chain()
              .focus()
              .insertContentAt(range, [
                { type: "mention", attrs: { id: mentionRef(item.kind, item.id), label: item.label } },
                { type: "text", text: " " },
              ])
              .run();
          },
          render: () => ({
            onStart: (props: SuggestionProps<MentionItem>) => {
              setSuggest({
                items: props.items,
                rect: props.clientRect?.() ?? null,
                index: 0,
                command: (item) => props.command(item as never),
              });
            },
            onUpdate: (props: SuggestionProps<MentionItem>) => {
              setSuggest({
                items: props.items,
                rect: props.clientRect?.() ?? null,
                index: 0,
                command: (item) => props.command(item as never),
              });
            },
            onKeyDown: ({ event }: SuggestionKeyDownProps) => {
              const s = suggestRef.current;
              if (!s) return false;
              if (event.key === "Escape") {
                setSuggest(null);
                return true;
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                const n = s.items.length || 1;
                const index = (s.index + (event.key === "ArrowDown" ? 1 : n - 1)) % n;
                setSuggest({ ...s, index });
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                const item = s.items[s.index];
                if (!item) return false;
                s.command(item);
                return true;
              }
              return false;
            },
            onExit: () => setSuggest(null),
          }),
        },
      }),
    ],
    [],
  );

  const editor = useEditor({
    extensions,
    content: initial.content,
    immediatelyRender: true,
    editorProps: { attributes: { class: "pdoc__body", "aria-label": "Page" } },
    onCreate: ({ editor }) => countOpen(editor.getJSON() as DocNode),
    onUpdate: ({ editor }) => {
      const doc = editor.getJSON() as DocNode;
      countOpen(doc);
      queue({ content: doc });
    },
  });

  /* ——— Following a mention ——— */

  function follow(target: HTMLElement | null) {
    const el = target?.closest<HTMLElement>("[data-type='mention']");
    const ref = parseMentionRef(el?.dataset.id);
    if (!ref) return false;
    if (ref.kind === "customer") navigate(`/app/customers/${ref.id}`);
    if (ref.kind === "task") navigate(`/app/tasks?who=all&task=${ref.id}`);
    if (ref.kind === "project") {
      const p = projects.find((x) => x.id === ref.id);
      navigate(p ? `/app/customers/${p.clientId}?tab=onboarding&show=projects` : "/app/projects");
    }
    return true;
  }

  function onBodyClick(e: ReactMouseEvent<HTMLDivElement>) {
    if (follow(e.target as HTMLElement)) e.preventDefault();
  }

  /* ——— Details ——— */

  async function setDetail(change: { kind?: PageKind; customerId?: string | null; projectId?: string | null }) {
    setBusy(true);
    const res = await updatePage(page.id, change);
    setBusy(false);
    if (!res.ok) return notify(`That wasn’t saved. ${res.error}`, "error");
    setPage((p) => ({ ...p, ...res.data.page, content: p.content }));
  }

  async function makeTasks() {
    if (!editor) return;
    setMaking(true);
    const saved = await flush();
    if (!saved) {
      setMaking(false);
      return notify("The page didn’t save, so no tasks were made. Try again.", "error");
    }
    const res = await makePageTasks(page.id);
    setMaking(false);
    if (!res.ok) return notify(`The tasks weren’t made. ${res.error}`, "error");
    editor.commands.setContent(res.data.page.content, { emitUpdate: false });
    countOpen(res.data.page.content);
    notify(res.data.made === 1 ? "1 task made" : `${res.data.made} tasks made`);
  }

  async function confirmArchive() {
    setBusy(true);
    if (timer.current) await flush();
    const res = await archivePage(page.id);
    setBusy(false);
    setArchiving(false);
    if (!res.ok) return notify(`The page wasn’t archived. ${res.error}`, "error");
    notify(`“${title || UNTITLED}” archived`);
    navigate(page.parentId ? `/app/pages/${page.parentId}` : "/app/pages");
  }

  const theirProjects = projects.filter((p) => !page.clientId || p.clientId === page.clientId);

  return (
    <article className="pdoc">
      <nav className="crumbs pdoc__crumbs" aria-label="Breadcrumb">
        <Link to="/app/pages" className="pdoc__back">
          <Icon name="chevronLeft" />
          Pages
        </Link>
        {page.parentId && (
          <>
            <span aria-hidden="true">/</span>
            <Link to={`/app/pages/${page.parentId}`} className="pdoc__crumb-link">
              {page.parentTitle || UNTITLED}
            </Link>
          </>
        )}
        <span className="pdoc__status" role="status" aria-live="polite">
          {save === "saving" ? "Saving…" : save === "saved" ? "Saved" : save === "error" ? "Not saved yet" : ""}
          {save === "error" && (
            <button type="button" className="link-btn link-btn--sm" onClick={() => void flush()}>
              Try again
            </button>
          )}
        </span>
      </nav>

      <div className="pdoc__sheet">
        <textarea
          className="pdoc__title"
          rows={1}
          maxLength={200}
          value={title}
          placeholder={UNTITLED}
          aria-label="Title"
          onChange={(e) => {
            setTitle(e.target.value);
            queue({ title: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              editor?.commands.focus("start");
            }
          }}
          ref={(el) => {
            if (el) {
              el.style.height = "auto";
              el.style.height = `${el.scrollHeight}px`;
            }
          }}
        />

        <div className="pdoc__facts">
          <label className="pfact">
            <span className="pfact__label">Kind</span>
            <select value={page.kind} disabled={busy} onChange={(e) => void setDetail({ kind: e.target.value as PageKind })}>
              {PAGE_KINDS.map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          {hasCustomers && (
            <label className="pfact">
              <span className="pfact__label">Customer</span>
              <select
                value={page.clientId ?? ""}
                disabled={busy}
                onChange={(e) => void setDetail({ customerId: e.target.value || null, projectId: null })}
              >
                <option value="">None</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {page.clientId && !customers.some((c) => c.id === page.clientId) && (
                  <option value={page.clientId}>{page.customerName ?? "This customer"}</option>
                )}
              </select>
            </label>
          )}
          {hasProjects && (
            <label className="pfact">
              <span className="pfact__label">Project</span>
              <select
                value={page.projectId ?? ""}
                disabled={busy}
                onChange={(e) => void setDetail({ projectId: e.target.value || null })}
              >
                <option value="">None</option>
                {theirProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                {page.projectId && !theirProjects.some((p) => p.id === page.projectId) && (
                  <option value={page.projectId}>{page.projectName ?? "This project"}</option>
                )}
              </select>
            </label>
          )}
          {page.event && (
            <Link className="pfact pfact--link" to={`/app/calendar?month=${page.event.day.slice(0, 7)}&event=${page.event.id}`}>
              <span className="pfact__label">Meeting</span>
              <span className="pfact__val">
                {longDay(page.event.day)}
                {page.event.startTime ? `, ${clockLabel(page.event.startTime)}` : ""}
              </span>
            </Link>
          )}
        </div>

        {editor && <Toolbar editor={editor} />}

        <div className="pdoc__editor" onClick={onBodyClick}>
          <EditorContent
            editor={editor}
            onKeyDown={(e) => {
              if (e.key === "Enter" && follow(e.target as HTMLElement)) e.preventDefault();
            }}
          />
        </div>
        {suggest && <MentionMenu state={suggest} onPick={(item) => suggest.command(item)} />}

        {hasTasks && openToMake > 0 && (
          <div className="pdoc__make">
            <p>
              {openToMake === 1 ? "1 checklist item isn’t a task yet." : `${openToMake} checklist items aren’t tasks yet.`}{" "}
              As tasks they get a due date, someone to do them, and a place on the calendar. Ticking one here
              ticks the task.
            </p>
            <button type="button" className="btn btn--ghost btn--sm" disabled={making} onClick={() => void makeTasks()}>
              <Icon name="tasks" />
              {making ? "Making tasks…" : openToMake === 1 ? "Make it a task" : `Make ${openToMake} tasks`}
            </button>
          </div>
        )}

        <section className="pdoc__children" aria-labelledby="pdoc-children">
          <div className="pdoc__children-head">
            <h2 id="pdoc-children" className="pdoc__children-title">
              Pages inside this one
            </h2>
            <NewPageMenu
              kinds={["note"]}
              parentId={page.id}
              customerId={page.clientId ?? undefined}
              projectId={page.projectId ?? undefined}
              label="Add sub-page"
              className="btn btn--ghost btn--sm"
              icon
            />
          </div>
          {page.children.length === 0 ? (
            <p className="dash__none">No sub-pages yet.</p>
          ) : (
            <ul className="pdoc__child-list">
              {page.children.map((c) => (
                <li key={c.id}>
                  <Link to={`/app/pages/${c.id}`} className="pdoc__child">
                    <Icon name="page" />
                    <span>{c.title || UNTITLED}</span>
                    <span className="pdoc__child-kind">{KIND_LABEL[c.kind]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="pdoc__foot">
          <span>
            Last changed {updatedLabel(page.updatedAt)}
            {page.updatedByName ? ` by ${page.updatedByName}` : ""}
          </span>
          <button type="button" className="btn btn--danger-ghost btn--sm" onClick={() => setArchiving(true)}>
            Archive page
          </button>
        </footer>
      </div>

      <ConfirmDialog
        open={archiving}
        title={`Archive “${title || UNTITLED}”?`}
        body={
          <p>
            It leaves Pages and stops showing on customers and projects.
            {page.children.length > 0 ? " The pages inside it move up a level and stay." : ""} Tasks made from its
            checklist stay as they are.
          </p>
        }
        confirmLabel="Archive page"
        busy={busy}
        onConfirm={() => void confirmArchive()}
        onCancel={() => setArchiving(false)}
      />
    </article>
  );
}
