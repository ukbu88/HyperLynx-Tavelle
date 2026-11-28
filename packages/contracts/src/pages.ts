import { z } from "zod";

/**
 * Pages: writing that belongs to the business. Meeting notes, project briefs,
 * how the business does things, and ideas. A page can sit on a customer, a
 * project or a meeting, can @mention customers, projects and tasks, and its
 * checklist items can become real tasks that tick themselves off. Internal:
 * customers never see pages.
 */

export const PageOps = {
  list: "pages.list",
  create: "pages.create",
  update: "pages.update",
  archive: "pages.archive",
  makeTasks: "pages.makeTasks",
} as const;

export const PageKindSchema = z.enum(["note", "meeting", "brief", "sop", "idea"]);
export type PageKind = z.infer<typeof PageKindSchema>;

export const PAGE_KINDS: ReadonlyArray<{ key: PageKind; label: string; plural: string }> = [
  { key: "note", label: "Page", plural: "Other pages" },
  { key: "meeting", label: "Meeting notes", plural: "Meeting notes" },
  { key: "brief", label: "Project brief", plural: "Briefs" },
  { key: "sop", label: "How we work", plural: "How we work" },
  { key: "idea", label: "Idea", plural: "Ideas" },
];

/* ——— The editor's document ——— */

/** One node of the editor's document, as JSON. */
export type DocNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
};

export const DocSchema: z.ZodType<DocNode> = z.lazy(() =>
  z.object({
    type: z.string().max(40),
    attrs: z.record(z.string(), z.unknown()).optional(),
    content: z.array(DocSchema).max(5000).optional(),
    text: z.string().max(20000).optional(),
    marks: z
      .array(z.object({ type: z.string().max(40), attrs: z.record(z.string(), z.unknown()).optional() }))
      .max(20)
      .optional(),
  }),
);

/** The largest document a page may hold, as stored JSON. */
export const MAX_PAGE_BYTES = 400_000;

export const EMPTY_DOC: DocNode = { type: "doc", content: [{ type: "paragraph" }] };

/** What an @mention points at. The editor stores it as "kind:id". */
export const MentionKindSchema = z.enum(["customer", "project", "task"]);
export type MentionKind = z.infer<typeof MentionKindSchema>;

export function mentionRef(kind: MentionKind, id: string) {
  return `${kind}:${id}`;
}

export function parseMentionRef(ref: unknown): { kind: MentionKind; id: string } | null {
  if (typeof ref !== "string") return null;
  const at = ref.indexOf(":");
  if (at < 1) return null;
  const kind = MentionKindSchema.safeParse(ref.slice(0, at));
  const id = ref.slice(at + 1);
  return kind.success && id ? { kind: kind.data, id } : null;
}

function walk(node: DocNode, visit: (n: DocNode) => void) {
  visit(node);
  for (const child of node.content ?? []) walk(child, visit);
}

/** The plain words of a node, mentions included as their names. */
export function nodeText(node: DocNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "mention") return `@${String(node.attrs?.label ?? "")}`;
  if (node.type === "hardBreak") return " ";
  return (node.content ?? []).map(nodeText).join("");
}

const BLOCKS = new Set(["paragraph", "heading", "blockquote", "listItem", "taskItem", "codeBlock"]);

/** The whole page as plain text, one block a line: for search and previews. */
export function docText(doc: DocNode): string {
  const lines: string[] = [];
  walk(doc, (n) => {
    if (n.type === "paragraph" || n.type === "heading" || n.type === "codeBlock") {
      const line = nodeText(n).trim();
      if (line) lines.push(line);
    }
  });
  return lines.join("\n");
}

/** Everything a page @mentions, once each. */
export function docMentions(doc: DocNode): Array<{ kind: MentionKind; id: string }> {
  const seen = new Map<string, { kind: MentionKind; id: string }>();
  walk(doc, (n) => {
    if (n.type !== "mention") return;
    const ref = parseMentionRef(n.attrs?.id);
    if (ref) seen.set(`${ref.kind}:${ref.id}`, ref);
  });
  return [...seen.values()];
}

/** A checklist item on a page. */
export type DocTaskItem = { text: string; checked: boolean; taskId: string | null };

export function docTaskItems(doc: DocNode): DocTaskItem[] {
  const items: DocTaskItem[] = [];
  walk(doc, (n) => {
    if (n.type !== "taskItem") return;
    // The item's own words: its first paragraph, not any list nested inside it.
    const first = (n.content ?? []).find((c) => c.type === "paragraph");
    items.push({
      text: first ? nodeText(first).trim() : "",
      checked: n.attrs?.checked === true,
      taskId: typeof n.attrs?.taskId === "string" && n.attrs.taskId ? (n.attrs.taskId as string) : null,
    });
  });
  return items;
}

/**
 * A copy of the document with each checklist item changed by `change`, which
 * gets the item and its position among all checklist items.
 */
export function mapTaskItems(
  doc: DocNode,
  change: (item: DocTaskItem, index: number) => Partial<Pick<DocTaskItem, "checked" | "taskId">> | null,
): DocNode {
  let index = 0;
  const copy = (n: DocNode): DocNode => {
    const next: DocNode = { ...n, ...(n.content ? { content: n.content.map(copy) } : {}) };
    if (n.type === "taskItem") {
      const first = (n.content ?? []).find((c) => c.type === "paragraph");
      const item: DocTaskItem = {
        text: first ? nodeText(first).trim() : "",
        checked: n.attrs?.checked === true,
        taskId: typeof n.attrs?.taskId === "string" && n.attrs.taskId ? (n.attrs.taskId as string) : null,
      };
      const patch = change(item, index);
      index += 1;
      if (patch) next.attrs = { ...n.attrs, ...patch };
    }
    return next;
  };
  return copy(doc);
}

/* ——— Starting points ——— */

const heading = (text: string, level = 2): DocNode => ({
  type: "heading",
  attrs: { level },
  content: [{ type: "text", text }],
});
const para = (text?: string): DocNode => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" });
const checklist = (): DocNode => ({
  type: "taskList",
  content: [{ type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] }],
});
const bullets = (): DocNode => ({
  type: "bulletList",
  content: [{ type: "listItem", content: [{ type: "paragraph" }] }],
});
const steps = (): DocNode => ({
  type: "orderedList",
  attrs: { start: 1 },
  content: [{ type: "listItem", content: [{ type: "paragraph" }] }],
});

/**
 * A short preview from a page's stored text, leaving out the headings its
 * template started with, so a list shows what was written, not the scaffolding.
 */
export function pagePreview(kind: PageKind, text: string): string {
  const scaffold = new Set(
    (pageTemplate(kind).content ?? []).filter((n) => n.type === "heading").map((n) => nodeText(n)),
  );
  return text
    .split("\n")
    .filter((line) => !scaffold.has(line))
    .join("; ")
    .slice(0, 200);
}

/** The headings a new page of each kind starts with. */
export function pageTemplate(kind: PageKind): DocNode {
  switch (kind) {
    case "meeting":
      return { type: "doc", content: [heading("Who was there"), bullets(), heading("What we covered"), para(), heading("Actions"), checklist()] };
    case "brief":
      return {
        type: "doc",
        content: [
          heading("Goal"),
          para(),
          heading("What’s included"),
          bullets(),
          heading("What we need from them"),
          checklist(),
          heading("Timeline"),
          para(),
          heading("Decisions"),
          bullets(),
        ],
      };
    case "sop":
      return { type: "doc", content: [heading("When to use this"), para(), heading("Steps"), steps(), heading("Check before you finish"), checklist()] };
    case "idea":
      return { type: "doc", content: [heading("The idea"), para(), heading("Why it matters"), para(), heading("Next steps"), checklist()] };
    default:
      return EMPTY_DOC;
  }
}

/* ——— What travels ——— */

export const PageSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: PageKindSchema,
  /** The opening words, for a list. */
  preview: z.string(),
  parentId: z.string().nullable(),
  clientId: z.string().nullable(),
  customerName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  eventId: z.string().nullable(),
  updatedAt: z.string(),
  updatedByName: z.string().nullable(),
});
export type PageSummary = z.infer<typeof PageSummarySchema>;

export const PageSchema = PageSummarySchema.extend({
  content: DocSchema,
  /** Pages that sit under this one. */
  children: z.array(z.object({ id: z.string(), title: z.string(), kind: PageKindSchema })),
  /** The page this one sits under, for the trail at the top. */
  parentTitle: z.string().nullable(),
  /** The meeting it is the notes for. */
  event: z.object({ id: z.string(), title: z.string(), day: z.string(), startTime: z.string().nullable() }).nullable(),
  createdAt: z.string(),
});
export type Page = z.infer<typeof PageSchema>;

export const PageCreateInputSchema = z.object({
  title: z.string().trim().max(200).default(""),
  kind: PageKindSchema.default("note"),
  parentId: z.string().min(1).nullable().optional(),
  customerId: z.string().min(1).nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
  /** Notes for this meeting: the page takes its customer, project and title from it. */
  eventId: z.string().min(1).nullable().optional(),
});
export type PageCreateInput = z.infer<typeof PageCreateInputSchema>;

export const PageUpdateInputSchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    kind: PageKindSchema.optional(),
    content: DocSchema.optional(),
    parentId: z.string().min(1).nullable().optional(),
    customerId: z.string().min(1).nullable().optional(),
    projectId: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type PageUpdateInput = z.infer<typeof PageUpdateInputSchema>;

/** What a page shows when it has no title yet. */
export const UNTITLED = "Untitled";
