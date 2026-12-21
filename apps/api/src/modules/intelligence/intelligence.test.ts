import { describe, expect, it } from "vitest";
import {
  IntelligenceSessionSummarySchema,
  IntelligenceStreamEventSchema,
  parseIntelligenceVisual,
} from "@tavelle/contracts";
import { inferUiIds } from "./context.js";
import {
  extractSseFrames,
  parseSseDataPayload,
  resolveCandidateModels,
  resolveTimeoutMs,
} from "./gemini.js";
import {
  INTELLIGENCE_TOOLS,
  isAllowedRoute,
  isToolAuthorised,
  validateToolArgs,
} from "./tools.js";

describe("Tavelle Intelligence permissions and routing guardrails", () => {
  it("resolves customerId and pageId cleanly from workspace URLs", () => {
    expect(inferUiIds({ pathname: "/app/customers/cust_123" })).toEqual({
      customerId: "cust_123",
      pageId: null,
    });
    expect(inferUiIds({ pathname: "/app/pages/pg_456" })).toEqual({
      customerId: null,
      pageId: "pg_456",
    });
    expect(inferUiIds({ pathname: "/portal", search: "?preview=cust_789" })).toEqual({
      customerId: "cust_789",
      pageId: null,
    });
  });

  it("enforces module flags and role permissions on intelligence tools", () => {
    const financeTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_financial_overview")!;
    const dailyTool = INTELLIGENCE_TOOLS.find((t) => t.name === "get_daily_priorities")!;
    const salesTool = INTELLIGENCE_TOOLS.find((t) => t.name === "list_pipeline_deals")!;

    expect(
      isToolAuthorised(financeTool, { enabledModules: ["crm", "financials"], role: "owner" }),
    ).toBe(true);
    expect(
      isToolAuthorised(financeTool, { enabledModules: ["crm", "financials"], role: "member" }),
    ).toBe(false);
    expect(
      isToolAuthorised(financeTool, { enabledModules: ["crm"], role: "owner" }),
    ).toBe(false);
    expect(isToolAuthorised(dailyTool, { enabledModules: ["crm"], role: "viewer" })).toBe(true);
    expect(isToolAuthorised(salesTool, { enabledModules: ["crm"], role: "owner" })).toBe(false);
  });

  it("allows valid workspace routes and blocks external or protocol-relative redirects", () => {
    expect(isAllowedRoute("/app/customers/abc?tab=portal")).toBe(true);
    expect(isAllowedRoute("/app/pipeline?new=1")).toBe(true);
    expect(isAllowedRoute("/portal?preview=abc")).toBe(true);
    expect(isAllowedRoute("//evil.example")).toBe(false);
    expect(isAllowedRoute("https://evil.example")).toBe(false);
    expect(isAllowedRoute("/api/customers")).toBe(false);
  });
});

describe("Tavelle Intelligence SSE frame parsing and stream contracts", () => {
  it("extracts CRLFCRLF and LFLF SSE frames and preserves incomplete buffers", () => {
    const chunk1 = 'data: {"a":1}\r\n\r\ndata: {"a":2}\n\ndata: {"a":';
    const first = extractSseFrames(chunk1);
    expect(first.frames).toEqual(['data: {"a":1}', 'data: {"a":2}']);
    expect(first.rest).toBe('data: {"a":');

    const second = extractSseFrames(`${first.rest}3}\r\n\r\n`);
    expect(second.frames).toEqual(['data: {"a":3}']);
    expect(second.rest).toBe("");
  });

  it("extracts single and multi-line data payloads from SSE frames", () => {
    expect(parseSseDataPayload('data: {"text":"hello"}')).toBe('{"text":"hello"}');
    expect(parseSseDataPayload("event: message\ndata: line1\ndata:line2")).toBe("line1\nline2");
    expect(parseSseDataPayload(": keep-alive")).toBeNull();
  });

  it("validates status, delta, done, and error stream events", () => {
    expect(
      IntelligenceStreamEventSchema.parse({
        type: "status",
        phase: "tool",
        label: "Auditing quotes & invoices…",
        tool: "get_financial_overview",
      }),
    ).toEqual({
      type: "status",
      phase: "tool",
      label: "Auditing quotes & invoices…",
      tool: "get_financial_overview",
    });

    expect(IntelligenceStreamEventSchema.parse({ type: "delta", text: "**Summary**" })).toEqual({
      type: "delta",
      text: "**Summary**",
    });

    expect(
      IntelligenceStreamEventSchema.parse({
        type: "done",
        sessionId: "sess_1",
        sessionTitle: "Daily check",
        reply: "**All caught up**",
        citations: [],
        uiActions: [],
        usedTools: ["get_daily_priorities"],
        model: "gemini-3.5-flash-lite",
      }),
    ).toMatchObject({ type: "done", sessionId: "sess_1" });

    expect(IntelligenceStreamEventSchema.parse({ type: "error", message: "Rate limit" })).toEqual({
      type: "error",
      message: "Rate limit",
    });
  });

  it("parses valid tavelle-viz specs across all 5 types and rejects malformed inputs", () => {
    expect(
      parseIntelligenceVisual(
        JSON.stringify({
          type: "metrics",
          title: "Snapshot",
          items: [{ label: "Overdue", value: "$2,600", tone: "danger", href: "/app/finance" }],
        }),
      ),
    ).toMatchObject({ type: "metrics" });

    expect(
      parseIntelligenceVisual(
        JSON.stringify({
          type: "bar",
          title: "Open deals",
          items: [{ label: "Harbourline", value: 2400, display: "$2,400", tone: "signal" }],
        }),
      ),
    ).toMatchObject({ type: "bar" });

    expect(
      parseIntelligenceVisual(
        JSON.stringify({
          type: "line",
          title: "Monthly revenue",
          points: [
            { label: "Oct", value: 4200 },
            { label: "Nov", value: 6800 },
          ],
        }),
      ),
    ).toMatchObject({ type: "line" });

    expect(
      parseIntelligenceVisual(
        JSON.stringify({
          type: "donut",
          title: "Invoices",
          centerLabel: "$12.4k",
          segments: [{ label: "Paid", value: 9800, tone: "ok" }],
        }),
      ),
    ).toMatchObject({ type: "donut" });

    expect(
      parseIntelligenceVisual(
        JSON.stringify({
          type: "timeline",
          title: "Upcoming",
          items: [{ date: "Dec 14", title: "Follow up", status: "now" }],
        }),
      ),
    ).toMatchObject({ type: "timeline" });

    expect(parseIntelligenceVisual("{not json")).toBeNull();
    expect(parseIntelligenceVisual(JSON.stringify({ type: "bar", title: "Empty", items: [] }))).toBeNull();
    expect(parseIntelligenceVisual(JSON.stringify({ type: "unknown", data: [] }))).toBeNull();
  });

  it("validates enriched session summary fields with optional messageCount and preview", () => {
    expect(
      IntelligenceSessionSummarySchema.parse({
        id: "sess_abc",
        title: "Pipeline priorities",
        updatedAt: "2026-12-14T10:00:00.000Z",
        messageCount: 4,
        preview: "Martino Projects and Aleila Developments lead cold outreach.",
      }),
    ).toEqual({
      id: "sess_abc",
      title: "Pipeline priorities",
      updatedAt: "2026-12-14T10:00:00.000Z",
      messageCount: 4,
      preview: "Martino Projects and Aleila Developments lead cold outreach.",
    });

    expect(
      IntelligenceSessionSummarySchema.parse({
        id: "sess_min",
        title: "Minimal",
        updatedAt: "2026-12-14T10:00:00.000Z",
      }),
    ).toEqual({
      id: "sess_min",
      title: "Minimal",
      updatedAt: "2026-12-14T10:00:00.000Z",
    });
  });

  it("validates ui_action stream events for focus_record and stage_draft", () => {
    expect(
      IntelligenceStreamEventSchema.parse({
        type: "ui_action",
        action: {
          type: "focus_record",
          kind: "invoice",
          id: "inv_123",
          to: "/app/customers/cust_1?tab=billing",
          label: "INV-0042",
        },
      }),
    ).toEqual({
      type: "ui_action",
      action: {
        type: "focus_record",
        kind: "invoice",
        id: "inv_123",
        to: "/app/customers/cust_1?tab=billing",
        label: "INV-0042",
      },
    });

    expect(
      IntelligenceStreamEventSchema.parse({
        type: "ui_action",
        action: {
          type: "stage_draft",
          draftKind: "client_message",
          customerId: "cust_1",
          customerName: "Coastal Cabinets",
          body: "Hi team, checking in on your approval.",
        },
      }),
    ).toEqual({
      type: "ui_action",
      action: {
        type: "stage_draft",
        draftKind: "client_message",
        customerId: "cust_1",
        customerName: "Coastal Cabinets",
        body: "Hi team, checking in on your approval.",
      },
    });
  });
});

describe("Tavelle Intelligence model resolution, role gating, and tool arg validation", () => {
  it("resolves deduplicated candidate models from defaults, GEMINI_MODEL, and GEMINI_FALLBACK_MODELS", () => {
    expect(resolveCandidateModels({})).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      "gemini-3.5-flash",
    ]);

    expect(
      resolveCandidateModels({
        GEMINI_MODEL: "gemini-3.8-flash",
        GEMINI_FALLBACK_MODELS: " gemini-3.5-pro , gemini-3.8-flash , , gemini-3.5-flash ",
      }),
    ).toEqual([
      "gemini-3.8-flash",
      "gemini-3.5-pro",
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
    ]);
  });

  it("clamps and defaults Gemini timeout configuration", () => {
    expect(resolveTimeoutMs({})).toBe(25000);
    expect(resolveTimeoutMs({ GEMINI_TIMEOUT_MS: "invalid" })).toBe(25000);
    expect(resolveTimeoutMs({ GEMINI_TIMEOUT_MS: "500" })).toBe(3000);
    expect(resolveTimeoutMs({ GEMINI_TIMEOUT_MS: "90000" })).toBe(60000);
    expect(resolveTimeoutMs({ GEMINI_TIMEOUT_MS: "15000" })).toBe(15000);
  });

  it("rejects viewer for ui_stage_draft and permits member and owner", () => {
    const stageDraftTool = INTELLIGENCE_TOOLS.find((t) => t.name === "ui_stage_draft")!;
    expect(isToolAuthorised(stageDraftTool, { enabledModules: ["crm", "tasks"], role: "viewer" })).toBe(false);
    expect(isToolAuthorised(stageDraftTool, { enabledModules: ["crm", "tasks"], role: "member" })).toBe(true);
    expect(isToolAuthorised(stageDraftTool, { enabledModules: ["crm", "tasks"], role: "owner" })).toBe(true);
  });

  it("validates tool args and rejects invalid kind, draftKind, or dueDate", () => {
    const focusTool = INTELLIGENCE_TOOLS.find((t) => t.name === "ui_focus_record")!;
    const stageDraftTool = INTELLIGENCE_TOOLS.find((t) => t.name === "ui_stage_draft")!;

    expect(validateToolArgs(focusTool, { kind: "invoice", id: "inv_1", label: "INV-01" })).toEqual({
      ok: true,
      data: { kind: "invoice", id: "inv_1", label: "INV-01" },
    });

    const badKind = validateToolArgs(focusTool, { kind: "unknown_kind", id: "x_1" });
    expect(badKind.ok).toBe(false);

    expect(
      validateToolArgs(stageDraftTool, {
        draftKind: "task",
        title: "Follow up Coastal Cabinets",
        dueDate: "2026-12-20",
      }),
    ).toEqual({
      ok: true,
      data: {
        draftKind: "task",
        title: "Follow up Coastal Cabinets",
        dueDate: "2026-12-20",
      },
    });

    const badDraftKind = validateToolArgs(stageDraftTool, { draftKind: "invoice_send" });
    expect(badDraftKind.ok).toBe(false);

    const badDueDate = validateToolArgs(stageDraftTool, {
      draftKind: "task",
      dueDate: "20/12/2026",
    });
    expect(badDueDate.ok).toBe(false);
  });
});
