import { describe, expect, it } from "vitest";
import {
  MODULE_CATALOG,
  MessageTurnIntoInputSchema,
  TaskCreateInputSchema,
  TaskSchema,
  TaskUpdateInputSchema,
  parseQuickTask,
  taskGroup,
} from "@tavelle/contracts";
import { serializeTask } from "./service.js";

// Friday 27 November 2026.
const today = "2026-11-27";

describe("writing a task quickly", () => {
  it("takes a due day off the end", () => {
    expect(parseQuickTask("Call Sam tomorrow", today)).toEqual({ title: "Call Sam", dueDate: "2026-11-28" });
    expect(parseQuickTask("Send the invoice today", today)).toEqual({ title: "Send the invoice", dueDate: today });
    expect(parseQuickTask("Chase deposit in 3 days", today)).toEqual({ title: "Chase deposit", dueDate: "2026-11-30" });
  });

  it("reads a weekday as the next one, never today", () => {
    expect(parseQuickTask("Review designs sat", today).dueDate).toBe("2026-11-28");
    expect(parseQuickTask("Review designs on Monday", today).dueDate).toBe("2026-11-30");
    // Today is Friday: "friday" means next week's.
    expect(parseQuickTask("Team catch-up friday", today).dueDate).toBe("2026-12-04");
  });

  it("reads next week as the coming Monday", () => {
    expect(parseQuickTask("Plan the launch next week", today)).toEqual({
      title: "Plan the launch",
      dueDate: "2026-11-30",
    });
  });

  it("reads a date, rolling into next year when it has passed", () => {
    expect(parseQuickTask("Renew hosting 12/12", today).dueDate).toBe("2026-12-12");
    expect(parseQuickTask("Tax return by 31 Jan", today).dueDate).toBe("2027-01-31");
    expect(parseQuickTask("Domain renewal 3rd March", today).dueDate).toBe("2027-03-03");
    expect(parseQuickTask("Odd date 31/2", today)).toEqual({ title: "Odd date 31/2", dueDate: null });
  });

  it("leaves everything else as written", () => {
    expect(parseQuickTask("Fix the gallery on mobile", today)).toEqual({
      title: "Fix the gallery on mobile",
      dueDate: null,
    });
    // A day on its own isn't a task.
    expect(parseQuickTask("tomorrow", today)).toEqual({ title: "tomorrow", dueDate: null });
    // Words that only look like days stay put.
    expect(parseQuickTask("Update the menu", today).dueDate).toBeNull();
    expect(parseQuickTask("  Call   Sam  tomorrow ", today).title).toBe("Call Sam");
  });
});

describe("where a task sits", () => {
  const at = (dueDate: string | null, done = false) => taskGroup({ dueDate, done }, today);

  it("goes by its due day", () => {
    expect(at("2026-11-26")).toBe("overdue");
    expect(at(today)).toBe("today");
    expect(at("2026-11-28")).toBe("week");
    expect(at("2026-12-04")).toBe("week");
    expect(at("2026-12-05")).toBe("later");
    expect(at(null)).toBe("someday");
  });

  it("is done once done, whatever its day", () => {
    expect(at("2026-11-01", true)).toBe("done");
  });
});

describe("task input", () => {
  it("needs something to do, and a real date if any", () => {
    expect(TaskCreateInputSchema.safeParse({ title: "Call Sam" }).success).toBe(true);
    expect(TaskCreateInputSchema.safeParse({ title: "  " }).success).toBe(false);
    expect(TaskCreateInputSchema.safeParse({ title: "Call Sam", dueDate: "2026-02-30" }).success).toBe(false);
    expect(TaskCreateInputSchema.safeParse({ title: "Call Sam", dueDate: "friday" }).success).toBe(false);
  });

  it("can be ticked off, or cleared of its day, but an edit has to change something", () => {
    expect(TaskUpdateInputSchema.safeParse({ done: true }).success).toBe(true);
    expect(TaskUpdateInputSchema.safeParse({ dueDate: null }).success).toBe(true);
    expect(TaskUpdateInputSchema.safeParse({}).success).toBe(false);
  });

  it("is a feature businesses can switch on, and a customer message can become one", () => {
    expect(MODULE_CATALOG.find((m) => m.key === "tasks")?.status).toBe("available");
    expect(MessageTurnIntoInputSchema.safeParse({ kind: "task" }).success).toBe(true);
  });
});

describe("what a task looks like", () => {
  it("is done when it has a finish time, and fits its schema", () => {
    const now = new Date("2026-11-27T01:00:00Z");
    const row = {
      id: "t1",
      orgId: "o1",
      businessId: "b1",
      title: "Call Sam",
      notes: "",
      dueDate: "2026-11-28",
      assigneeUserId: "u1",
      clientId: "c1",
      projectId: null,
      messageId: null,
      pageId: null,
      doneAt: null as Date | null,
      doneByUserId: null,
      createdByUserId: "u1",
      createdAt: now,
      updatedAt: now,
    };
    const open = serializeTask({ task: row, assigneeName: "Prince", customerName: "Coastal Cabinets", projectName: null });
    expect(open.done).toBe(false);
    expect(TaskSchema.safeParse(open).success).toBe(true);
    const done = serializeTask({ task: { ...row, doneAt: now }, assigneeName: null, customerName: null, projectName: null });
    expect(done).toMatchObject({ done: true, doneAt: "2026-11-27T01:00:00.000Z" });
  });
});
