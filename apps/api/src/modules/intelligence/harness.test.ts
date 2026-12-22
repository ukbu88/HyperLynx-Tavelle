import { describe, expect, it } from "vitest";
import {
  AgentActionProposalSchema,
  AgentMemoryCreateInputSchema,
  AgentReminderCreateInputSchema,
  StaffNotificationPrefsSchema,
  can,
  type AgentMemory,
  type StaffNotificationPrefs,
} from "@tavelle/contracts";
import { formatMemoriesForPrompt } from "./memory.js";
import { ACTION_REQUIREMENTS } from "./proposals.js";
import { isInQuietHours } from "./watcher.js";
import { INTELLIGENCE_TOOLS, isAllowedRoute, isToolAuthorised } from "./tools.js";

describe("agent harness tool permissions and routes", () => {
  it("allows /app/publishing and /capture routes", () => {
    expect(isAllowedRoute("/app/publishing")).toBe(true);
    expect(isAllowedRoute("/capture")).toBe(true);
    expect(isAllowedRoute("/capture?id=rep_123")).toBe(true);
  });

  it("gates new Husky read tools by module and role permission", () => {
    const repairsTool = INTELLIGENCE_TOOLS.find((t) => t.name === "list_repairs")!;
    const contentTool = INTELLIGENCE_TOOLS.find((t) => t.name === "list_content_queue")!;
    const analyticsTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_website_analytics")!;
    const outreachTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_outreach_history")!;

    expect(isToolAuthorised(repairsTool, { enabledModules: ["publishing"], role: "member" })).toBe(true);
    expect(isToolAuthorised(repairsTool, { enabledModules: ["crm"], role: "owner" })).toBe(false);
    expect(isToolAuthorised(contentTool, { enabledModules: ["publishing"], role: "viewer" })).toBe(true);
    expect(isToolAuthorised(contentTool, { enabledModules: ["crm"], role: "owner" })).toBe(false);
    expect(isToolAuthorised(analyticsTool, { enabledModules: ["crm"], role: "viewer" })).toBe(true);
    expect(isToolAuthorised(analyticsTool, { enabledModules: ["publishing"], role: "owner" })).toBe(false);
    expect(isToolAuthorised(outreachTool, { enabledModules: ["crm"], role: "member" })).toBe(true);
  });

  it("registers all harness tools (memory, reminders, propose_action)", () => {
    const names = new Set(INTELLIGENCE_TOOLS.map((t) => t.name));
    for (const expected of [
      "list_repairs",
      "list_content_queue",
      "get_website_analytics",
      "get_outreach_history",
      "remember_user_fact",
      "forget_user_fact",
      "list_user_memories",
      "set_reminder",
      "list_reminders",
      "update_reminder",
      "propose_action",
    ]) {
      expect(names.has(expected)).toBe(true);
    }
  });
});

describe("action proposal permission matrix", () => {
  it("blocks members and viewers from content approval & scheduling proposals", () => {
    expect(can("owner", ACTION_REQUIREMENTS.approve_content.permission)).toBe(true);
    expect(can("admin", ACTION_REQUIREMENTS.approve_content.permission)).toBe(true);
    expect(can("member", ACTION_REQUIREMENTS.approve_content.permission)).toBe(false);
    expect(can("viewer", ACTION_REQUIREMENTS.approve_content.permission)).toBe(false);

    expect(can("owner", ACTION_REQUIREMENTS.schedule_content.permission)).toBe(true);
    expect(can("member", ACTION_REQUIREMENTS.schedule_content.permission)).toBe(false);
    expect(can("viewer", ACTION_REQUIREMENTS.create_task.permission)).toBe(false);
    expect(can("member", ACTION_REQUIREMENTS.create_task.permission)).toBe(true);
    expect(can("viewer", ACTION_REQUIREMENTS.send_outreach.permission)).toBe(false);
    expect(can("member", ACTION_REQUIREMENTS.send_outreach.permission)).toBe(true);
    expect(can("viewer", ACTION_REQUIREMENTS.set_reminder.permission)).toBe(true);
  });

  it("validates proposal, memory, reminder, and notification pref contracts", () => {
    expect(
      AgentMemoryCreateInputSchema.parse({ content: "Prefers short bullet points" }),
    ).toMatchObject({ category: "preference", scope: "business" });

    expect(
      AgentReminderCreateInputSchema.parse({
        title: "Call Luke",
        dueAt: "2026-12-23T09:00:00+10:00",
      }),
    ).toMatchObject({ title: "Call Luke" });

    expect(
      AgentActionProposalSchema.parse({
        id: "prop_1",
        actionKind: "create_task",
        title: "Follow up on iPod",
        summary: "Create a task due tomorrow.",
        payload: { title: "Follow up on iPod" },
        status: "pending",
        resultSummary: null,
        resultHref: null,
        errorMessage: null,
        createdAt: "2026-12-22T07:00:00.000Z",
        resolvedAt: null,
      }).status,
    ).toBe("pending");

    expect(
      StaffNotificationPrefsSchema.parse({
        proactiveEnabled: true,
        pushEnabled: true,
        remindUnansweredEnquiries: true,
        remindContentReview: true,
        remindOverdueItems: true,
        quietStartHour: 21,
        quietEndHour: 7,
        timezone: "Australia/Brisbane",
      }).timezone,
    ).toBe("Australia/Brisbane");
  });
});

describe("persistent memory prompt formatting", () => {
  it("groups pinned, business, and personal memories concisely", () => {
    const sample: AgentMemory[] = [
      {
        id: "m1",
        orgId: "o1",
        userId: "u1",
        businessId: "b1",
        category: "preference",
        content: "Keep replies concise.",
        pinned: true,
        source: "user",
        createdAt: "2026-12-22T00:00:00.000Z",
        updatedAt: "2026-12-22T00:00:00.000Z",
      },
      {
        id: "m2",
        orgId: "o1",
        userId: "u1",
        businessId: "b1",
        category: "workflow",
        content: "Schedule repair cases for weekends.",
        pinned: false,
        source: "agent",
        createdAt: "2026-12-22T00:00:00.000Z",
        updatedAt: "2026-12-22T00:00:00.000Z",
      },
      {
        id: "m3",
        orgId: "o1",
        userId: "u1",
        businessId: null,
        category: "style",
        content: "Avoid jargon.",
        pinned: false,
        source: "agent",
        createdAt: "2026-12-22T00:00:00.000Z",
        updatedAt: "2026-12-22T00:00:00.000Z",
      },
    ];
    const formatted = formatMemoriesForPrompt(sample);
    expect(formatted).toContain("Pinned:");
    expect(formatted).toContain("This business:");
    expect(formatted).toContain("Personal:");
    expect(formatted).toContain("Keep replies concise.");
    expect(formatted).toContain("Schedule repair cases for weekends.");
    expect(formatted).toContain("Avoid jargon.");
    expect(formatMemoriesForPrompt([])).toBe("");
  });
});

describe("proactive watcher quiet hours", () => {
  const basePrefs: StaffNotificationPrefs = {
    proactiveEnabled: true,
    pushEnabled: true,
    remindUnansweredEnquiries: true,
    remindContentReview: true,
    remindOverdueItems: true,
    quietStartHour: 21,
    quietEndHour: 7,
    timezone: "Australia/Brisbane",
  };

  it("handles overnight wraparound windows in Australia/Brisbane (UTC+10)", () => {
    // 22:00 AEST = 12:00 UTC -> quiet
    expect(isInQuietHours(new Date("2026-12-22T12:00:00Z"), basePrefs)).toBe(true);
    // 06:00 AEST = 20:00 UTC prev day -> quiet
    expect(isInQuietHours(new Date("2026-12-21T20:00:00Z"), basePrefs)).toBe(true);
    // 09:00 AEST = 23:00 UTC prev day -> active
    expect(isInQuietHours(new Date("2026-12-21T23:00:00Z"), basePrefs)).toBe(false);
    // 20:00 AEST = 10:00 UTC -> active
    expect(isInQuietHours(new Date("2026-12-22T10:00:00Z"), basePrefs)).toBe(false);
    // Disabled quiet hours
    expect(
      isInQuietHours(new Date("2026-12-22T12:00:00Z"), {
        ...basePrefs,
        quietStartHour: null,
        quietEndHour: null,
      }),
    ).toBe(false);
  });
});
