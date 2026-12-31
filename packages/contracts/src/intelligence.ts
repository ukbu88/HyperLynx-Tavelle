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
  listMemories: "intelligence.memories.list",
  createMemory: "intelligence.memories.create",
  updateMemory: "intelligence.memories.update",
  deleteMemory: "intelligence.memories.delete",
  listProposals: "intelligence.proposals.list",
  approveProposal: "intelligence.proposals.approve",
  dismissProposal: "intelligence.proposals.dismiss",
  listReminders: "intelligence.reminders.list",
  createReminder: "intelligence.reminders.create",
  updateReminder: "intelligence.reminders.update",
  deleteReminder: "intelligence.reminders.delete",
  listNotifications: "notifications.list",
  markNotificationRead: "notifications.read",
  markAllNotificationsRead: "notifications.readAll",
  getNotificationPrefs: "notifications.prefs.get",
  updateNotificationPrefs: "notifications.prefs.update",
  checkNotificationsNow: "notifications.checkNow",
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
  "repair",
  "content",
  "outreach",
  "reminder",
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

export const AgentMemoryCategorySchema = z.enum([
  "preference",
  "fact",
  "workflow",
  "goal",
  "style",
]);
export type AgentMemoryCategory = z.infer<typeof AgentMemoryCategorySchema>;

export const AgentMemorySchema = z.object({
  id: z.string(),
  orgId: z.string(),
  userId: z.string(),
  businessId: z.string().nullable(),
  category: AgentMemoryCategorySchema,
  content: z.string(),
  pinned: z.boolean(),
  source: z.enum(["agent", "user"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentMemory = z.infer<typeof AgentMemorySchema>;

export const AgentMemoryCreateInputSchema = z.object({
  content: z.string().trim().min(1, "Enter what should be remembered.").max(400),
  category: AgentMemoryCategorySchema.default("preference"),
  scope: z.enum(["business", "personal"]).default("business"),
  pinned: z.boolean().optional(),
});
export type AgentMemoryCreateInput = z.infer<typeof AgentMemoryCreateInputSchema>;

export const AgentMemoryUpdateInputSchema = z.object({
  content: z.string().trim().min(1).max(400).optional(),
  category: AgentMemoryCategorySchema.optional(),
  pinned: z.boolean().optional(),
});
export type AgentMemoryUpdateInput = z.infer<typeof AgentMemoryUpdateInputSchema>;

export const AgentActionKindSchema = z.enum([
  "create_task",
  "set_reminder",
  "log_customer_note",
  "send_outreach",
  "move_deal_stage",
  "approve_content",
  "schedule_content",
  "create_calendar_event",
]);
export type AgentActionKind = z.infer<typeof AgentActionKindSchema>;

export const AgentProposalStatusSchema = z.enum([
  "pending",
  "executed",
  "dismissed",
  "failed",
  "expired",
]);
export type AgentProposalStatus = z.infer<typeof AgentProposalStatusSchema>;

export const AgentActionProposalSchema = z.object({
  id: z.string(),
  actionKind: AgentActionKindSchema,
  title: z.string(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()),
  status: AgentProposalStatusSchema,
  resultSummary: z.string().nullable(),
  resultHref: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
});
export type AgentActionProposal = z.infer<typeof AgentActionProposalSchema>;

export const AgentReminderStatusSchema = z.enum([
  "pending",
  "notified",
  "done",
  "dismissed",
]);
export type AgentReminderStatus = z.infer<typeof AgentReminderStatusSchema>;

export const AgentReminderSchema = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string().nullable(),
  dueAt: z.string(),
  status: AgentReminderStatusSchema,
  entityKind: z.string().nullable(),
  entityId: z.string().nullable(),
  href: z.string().nullable(),
  notifiedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AgentReminder = z.infer<typeof AgentReminderSchema>;

export const AgentReminderCreateInputSchema = z.object({
  title: z.string().trim().min(1, "Enter what to be reminded about.").max(200),
  dueAt: z.string().trim().min(1, "Choose a reminder time."),
  notes: z.string().trim().max(1000).optional(),
  entityKind: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(120).optional(),
  href: z.string().trim().max(400).optional(),
});
export type AgentReminderCreateInput = z.infer<typeof AgentReminderCreateInputSchema>;

export const AgentReminderUpdateInputSchema = z.object({
  status: z.enum(["done", "dismissed", "pending"]).optional(),
  snoozeMinutes: z.number().int().min(5).max(43200).optional(),
  dueAt: z.string().trim().optional(),
});
export type AgentReminderUpdateInput = z.infer<typeof AgentReminderUpdateInputSchema>;

export const StaffNotificationKindSchema = z.enum([
  "new_lead",
  "reminder",
  "enquiry_unanswered",
  "content_review",
  "followup_overdue",
  "task_overdue",
  "invoice_overdue",
  "proactive_nudge",
]);
export type StaffNotificationKind = z.infer<typeof StaffNotificationKindSchema>;

export const StaffNotificationSchema = z.object({
  id: z.string(),
  businessId: z.string(),
  kind: StaffNotificationKindSchema,
  title: z.string(),
  body: z.string(),
  href: z.string(),
  agentPrompt: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type StaffNotification = z.infer<typeof StaffNotificationSchema>;

export const StaffNotificationPrefsSchema = z.object({
  proactiveEnabled: z.boolean(),
  pushEnabled: z.boolean(),
  remindUnansweredEnquiries: z.boolean(),
  remindContentReview: z.boolean(),
  remindOverdueItems: z.boolean(),
  quietStartHour: z.number().int().min(0).max(23).nullable(),
  quietEndHour: z.number().int().min(0).max(23).nullable(),
  timezone: z.string().min(1).max(80),
});
export type StaffNotificationPrefs = z.infer<typeof StaffNotificationPrefsSchema>;

export const StaffNotificationPrefsUpdateSchema = StaffNotificationPrefsSchema.partial();
export type StaffNotificationPrefsUpdate = z.infer<typeof StaffNotificationPrefsUpdateSchema>;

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
  z.object({
    type: z.literal("action_proposal"),
    proposal: AgentActionProposalSchema,
  }),
  z.object({
    type: z.literal("memory_saved"),
    memoryId: z.string(),
    content: z.string(),
  }),
  z.object({
    type: z.literal("reminder_set"),
    reminder: AgentReminderSchema,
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
