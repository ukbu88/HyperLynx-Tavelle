import { describe, expect, it } from "vitest";
import {
  PageCreateInputSchema,
  PageUpdateInputSchema,
  docMentions,
  docTaskItems,
  docText,
  mapTaskItems,
  mentionRef,
  pagePreview,
  pageTemplate,
  parseMentionRef,
  type DocNode,
} from "@tavelle/contracts";
import { parseDoc } from "./service.js";

const text = (t: string): DocNode => ({ type: "text", text: t });
const mention = (kind: string, id: string, label: string): DocNode => ({ type: "mention", attrs: { id: `${kind}:${id}`, label } });
const item = (words: string, checked = false, taskId?: string): DocNode => ({
  type: "taskItem",
  attrs: { checked, ...(taskId ? { taskId } : {}) },
  content: [{ type: "paragraph", content: [text(words)] }],
});

const doc: DocNode = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [text("Kick-off with "), mention("customer", "c1", "Coastal Cabinets")] },
    { type: "paragraph", content: [text("They want the gallery first. See "), mention("project", "p1", "Showroom website")] },
    {
      type: "taskList",
      content: [item("Send the photo checklist"), item("Book the shoot", true), item("Chase logo files", false, "t9"), item("")],
    },
    { type: "paragraph", content: [mention("customer", "c1", "Coastal Cabinets"), text(" again")] },
  ],
};

describe("reading a page", () => {
  it("keeps its plain words, one block a line, mentions by name", () => {
    expect(docText(doc).split("\n")).toEqual([
      "Kick-off with @Coastal Cabinets",
      "They want the gallery first. See @Showroom website",
      "Send the photo checklist",
      "Book the shoot",
      "Chase logo files",
      "@Coastal Cabinets again",
    ]);
  });

  it("lists what it mentions, once each, and ignores anything malformed", () => {
    const withJunk: DocNode = {
      type: "doc",
      content: [...(doc.content ?? []), { type: "mention", attrs: { id: "invoice:x" } }, { type: "mention", attrs: { id: 7 } }],
    };
    expect(docMentions(withJunk)).toEqual([
      { kind: "customer", id: "c1" },
      { kind: "project", id: "p1" },
    ]);
  });

  it("finds its checklist, with what is ticked and what is already a task", () => {
    expect(docTaskItems(doc)).toEqual([
      { text: "Send the photo checklist", checked: false, taskId: null },
      { text: "Book the shoot", checked: true, taskId: null },
      { text: "Chase logo files", checked: false, taskId: "t9" },
      { text: "", checked: false, taskId: null },
    ]);
  });

  it("can mark checklist items without touching anything else", () => {
    const next = mapTaskItems(doc, (i, index) => (index === 0 ? { taskId: "t1" } : i.taskId === "t9" ? { checked: true } : null));
    expect(docTaskItems(next).map((i) => [i.taskId, i.checked])).toEqual([
      ["t1", false],
      [null, true],
      ["t9", true],
      [null, false],
    ]);
    // The original is left alone.
    expect(docTaskItems(doc)[0]!.taskId).toBeNull();
    expect(docText(next)).toBe(docText(doc));
  });

  it("falls back to an empty page if what was stored can't be read", () => {
    expect(parseDoc("{not json").type).toBe("doc");
    expect(parseDoc(JSON.stringify({ type: "paragraph" })).type).toBe("doc");
  });
});

describe("a page in a list", () => {
  it("previews what was written, not the headings its template started with", () => {
    const stored = "Who was there\nSam\nWhat we covered\nGallery layout\nActions\nSend the photo checklist";
    expect(pagePreview("meeting", stored)).toBe("Sam; Gallery layout; Send the photo checklist");
    // A plain page has no template, so a heading someone wrote stays in.
    expect(pagePreview("note", "Actions\nCall Sam")).toBe("Actions; Call Sam");
  });
});

describe("mentions", () => {
  it("are stored as kind and id, and only for things a page can point at", () => {
    expect(mentionRef("task", "t1")).toBe("task:t1");
    expect(parseMentionRef("project:p1")).toEqual({ kind: "project", id: "p1" });
    expect(parseMentionRef("invoice:i1")).toBeNull();
    expect(parseMentionRef("customer:")).toBeNull();
    expect(parseMentionRef(null)).toBeNull();
  });
});

describe("starting a page", () => {
  it("gives meeting notes somewhere to put actions as a checklist", () => {
    const meeting = pageTemplate("meeting");
    expect(docText(meeting)).toContain("Actions");
    expect(docTaskItems(meeting)).toHaveLength(1);
  });

  it("gives every kind a starting point, and a plain page nothing to clear away", () => {
    for (const kind of ["brief", "sop", "idea"] as const) expect(docText(pageTemplate(kind)).length).toBeGreaterThan(0);
    expect(docText(pageTemplate("note"))).toBe("");
  });

  it("needs nothing to be created, and an edit has to change something", () => {
    expect(PageCreateInputSchema.parse({})).toMatchObject({ title: "", kind: "note" });
    expect(PageCreateInputSchema.safeParse({ kind: "diary" }).success).toBe(false);
    expect(PageUpdateInputSchema.safeParse({}).success).toBe(false);
    expect(PageUpdateInputSchema.safeParse({ content: doc }).success).toBe(true);
  });
});
