import { z } from "zod";

/**
 * Tavelle Intelligence: presentation-independent operational agent contracts.
 * Powers the native workspace assistant and future voice / spatial / MCP surfaces.
 */

export const IntelligenceOps = {
  turn: "intelligence.turn",
  listSessions: "intelligence.sessions.list",
  getSession: "intelligence.sessions.get",
  deleteSession: "intelligence.sessions.delete",
} as const;

export const UiContextSnapshotSchema = z.object({
  pathname: z.string().max(400),
  search: z.string().max(400).optional(),
  env: z.enum(["business", "org", "platform"]).optional(),
  customerId: z.string().max(120).nullable().optional(),
  pageId: z.string().max(120).nullable().optional(),
  activeTab: z.string().max(60).optional(),
  activeFilter: z.string().max(60).optional(),
  focusedRecord: z.string().max(160).optional(),
});
export type UiContextSnapshot = z.infer<typeof UiContextSnapshotSchema>;

export const IntelligenceCitationKindSchema = z.enum([
  "customer",
  "opportunity",
  "project",
  "task",
  "meeting",
  "page",
  "signoff",
  "invoice",
  "message",
  "document",
]);
export type IntelligenceCitationKind = z.infer<typeof IntelligenceCitationKindSchema>;

export const IntelligenceCitationSchema = z.object({
  id: z.string(),
  kind: IntelligenceCitationKindSchema,
  label: z.string(),
  sub: z.string().optional(),
  href: z.string(),
});
export type IntelligenceCitation = z.infer<typeof IntelligenceCitationSchema>;

export const IntelligenceFocusKindSchema = z.enum([
  "customer",
  "invoice",
  "task",
  "opportunity",
  "project",
  "signoff",
  "message",
  "page",
]);
export type IntelligenceFocusKind = z.infer<typeof IntelligenceFocusKindSchema>;

export const IntelligenceDraftKindSchema = z.enum([
  "task",
  "client_note",
  "client_message",
]);
export type IntelligenceDraftKind = z.infer<typeof IntelligenceDraftKindSchema>;

export const IntelligenceUiActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("navigate"),
    to: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    type: z.literal("preview_portal"),
    customerId: z.string(),
    customerName: z.string().optional(),
  }),
  z.object({
    type: z.literal("switch_business"),
    businessId: z.string(),
    businessName: z.string().optional(),
  }),
  z.object({
    type: z.literal("focus_record"),
    kind: IntelligenceFocusKindSchema,
    id: z.string().min(1).max(120),
    to: z.string().max(400).optional(),
    label: z.string().max(120).optional(),
  }),
  z.object({
    type: z.literal("stage_draft"),
    draftKind: IntelligenceDraftKindSchema,
    label: z.string().max(120).optional(),
    customerId: z.string().max(120).optional(),
    customerName: z.string().max(120).optional(),
    title: z.string().max(200).optional(),
    body: z.string().max(4000).optional(),
    dueDate: z.string().max(20).optional(),
    visibility: z.enum(["internal", "customer"]).optional(),
  }),
]);
export type IntelligenceUiAction = z.infer<typeof IntelligenceUiActionSchema>;

export const IntelligenceMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  citations: z.array(IntelligenceCitationSchema),
  uiActions: z.array(IntelligenceUiActionSchema),
  usedTools: z.array(z.string()),
  createdAt: z.string(),
});
export type IntelligenceMessage = z.infer<typeof IntelligenceMessageSchema>;

export const IntelligenceSessionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  updatedAt: z.string(),
  messageCount: z.number().int().nonnegative().optional(),
  preview: z.string().max(160).optional(),
});
export type IntelligenceSessionSummary = z.infer<typeof IntelligenceSessionSummarySchema>;

export const IntelligenceTurnInputSchema = z.object({
  sessionId: z.string().min(1).max(120).optional(),
  message: z.string().trim().min(1, "Ask a question or give an instruction.").max(4000),
  uiContext: UiContextSnapshotSchema.optional(),
  imageBase64: z.string().max(6_000_000).optional(),
  imageMimeType: z
    .enum(["image/jpeg", "image/png", "image/webp", "application/pdf"])
    .optional(),
});
export type IntelligenceTurnInput = z.infer<typeof IntelligenceTurnInputSchema>;

export const IntelligenceTurnResponseSchema = z.object({
  op: z.string(),
  sessionId: z.string(),
  sessionTitle: z.string(),
  reply: z.string(),
  citations: z.array(IntelligenceCitationSchema),
  uiActions: z.array(IntelligenceUiActionSchema),
  usedTools: z.array(z.string()),
  model: z.string(),
});
export type IntelligenceTurnResponse = z.infer<typeof IntelligenceTurnResponseSchema>;

export const IntelligenceStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("status"),
    phase: z.enum(["thinking", "tool"]),
    label: z.string(),
    tool: z.string().optional(),
  }),
  z.object({
    type: z.literal("delta"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("ui_action"),
    action: IntelligenceUiActionSchema,
  }),
  z.object({
    type: z.literal("done"),
    sessionId: z.string(),
    sessionTitle: z.string(),
    reply: z.string(),
    citations: z.array(IntelligenceCitationSchema),
    uiActions: z.array(IntelligenceUiActionSchema),
    usedTools: z.array(z.string()),
    model: z.string(),
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
]);
export type IntelligenceStreamEvent = z.infer<typeof IntelligenceStreamEventSchema>;

export const IntelligenceVisualToneSchema = z.enum(["default", "signal", "ok", "danger", "warn"]);
export type IntelligenceVisualTone = z.infer<typeof IntelligenceVisualToneSchema>;

export const IntelligenceVisualSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("metrics"),
    title: z.string().max(80).optional(),
    items: z
      .array(
        z.object({
          label: z.string().max(48),
          value: z.string().max(32),
          sub: z.string().max(64).optional(),
          tone: IntelligenceVisualToneSchema.optional(),
          href: z.string().max(200).optional(),
        }),
      )
      .min(1)
      .max(6),
  }),
  z.object({
    type: z.literal("bar"),
    title: z.string().max(80),
    subtitle: z.string().max(64).optional(),
    items: z
      .array(
        z.object({
          label: z.string().max(64),
          value: z.number().finite().nonnegative(),
          display: z.string().max(32).optional(),
          meta: z.string().max(48).optional(),
          tone: IntelligenceVisualToneSchema.optional(),
          href: z.string().max(200).optional(),
        }),
      )
      .min(1)
      .max(10),
  }),
  z.object({
    type: z.literal("line"),
    title: z.string().max(80),
    subtitle: z.string().max(64).optional(),
    points: z
      .array(
        z.object({
          label: z.string().max(32),
          value: z.number().finite(),
          display: z.string().max(32).optional(),
        }),
      )
      .min(2)
      .max(24),
  }),
  z.object({
    type: z.literal("donut"),
    title: z.string().max(80),
    centerLabel: z.string().max(32).optional(),
    centerSub: z.string().max(40).optional(),
    segments: z
      .array(
        z.object({
          label: z.string().max(48),
          value: z.number().finite().nonnegative(),
          display: z.string().max(32).optional(),
          tone: IntelligenceVisualToneSchema.optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
  z.object({
    type: z.literal("timeline"),
    title: z.string().max(80),
    items: z
      .array(
        z.object({
          date: z.string().max(28),
          title: z.string().max(80),
          sub: z.string().max(80).optional(),
          status: z.enum(["overdue", "now", "upcoming", "done"]).optional(),
          href: z.string().max(200).optional(),
        }),
      )
      .min(1)
      .max(12),
  }),
]);
export type IntelligenceVisual = z.infer<typeof IntelligenceVisualSchema>;

/** Safely parse a `tavelle-viz` fenced JSON block, returning null if malformed or incomplete. */
export function parseIntelligenceVisual(raw: string): IntelligenceVisual | null {
  try {
    const json = JSON.parse(raw);
    const parsed = IntelligenceVisualSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
