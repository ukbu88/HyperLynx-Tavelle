import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { publications } from "@tavelle/db";
import {
  ContentBatchApproveInputSchema,
  ContentBatchScheduleInputSchema,
  ContentItemSchema,
  ContentLifecycleStatusSchema,
  ContentRejectInputSchema,
  ContentScheduleInputSchema,
  ContentUpdateInputSchema,
  PublicationSchema,
  PublishingOps,
  PublishRequestInputSchema,
  RepairCreateInputSchema,
  RepairMediaRoleSchema,
  RepairMediaSchema,
  RepairRecordSchema,
  RepairUpdateInputSchema,
  WebsiteConnectionCreateInputSchema,
  WebsiteConnectionSchema,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { allowsSeedTools } from "../../lib/runtime.js";
import { guardBusiness } from "../../middleware/guards.js";
import { requireSessionUser } from "../../middleware/session.js";
import { recordActivity } from "../activity/service.js";
import type { Permission } from "../permissions/can.js";
import { dispatchPublication, processScheduledPublications } from "./connector.js";
import {
  approveContentItem,
  batchApproveContentItems,
  batchScheduleContentItems,
  createRepairRecord,
  createWebsiteConnection,
  deleteRepairMedia,
  generateContentForRepair,
  getContentItemRow,
  getRepairMediaRow,
  getRepairRecordWithDetails,
  listContentItems,
  listPublications,
  listRepairRecords,
  listWebsiteConnections,
  rejectContentItem,
  revokeWebsiteConnection,
  scheduleContentItem,
  serializeConnection,
  serializeContent,
  serializeMedia,
  serializePublication,
  serializeRepair,
  storeRepairMedia,
  unscheduleContentItem,
  updateContentItem,
  updateRepairRecord,
} from "./service.js";

export const publishingRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const guard = (
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
) =>
  guardBusiness(c, {
    permission,
    modules: [
      {
        key: "publishing",
        message: "Repairs & publishing is turned off for this business.",
      },
    ],
  });

/* ——— Repairs & private media ——— */

publishingRoutes.get("/repairs", async (c) => {
  const g = guard(c, "repair:read");
  if ("status" in g) return c.json(g.body, g.status);
  const repairs = await listRepairRecords(getDb(c.env), g.tenant);
  return c.json({
    op: PublishingOps.repairsList,
    repairs: repairs.map((r) => RepairRecordSchema.parse(r)),
  });
});

publishingRoutes.post("/repairs", async (c) => {
  const g = guard(c, "repair:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = RepairCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const user = requireSessionUser(c);
  const db = getDb(c.env);
  const row = await createRepairRecord(db, g.tenant, user?.name || "Technician", parsed.data);
  await recordActivity(db, g.tenant, {
    action: PublishingOps.repairsCreate,
    entityType: "repair_record",
    entityId: row.id,
    metadata: {
      deviceCategory: row.deviceCategory,
      manufacturer: row.manufacturer,
      model: row.model,
      captureSource: row.captureSource,
      captureStatus: row.captureStatus,
      sourceSystem: row.sourceSystem,
    },
  });
  if (row.captureStatus === "completed") {
    const genWork = generateContentForRepair(c.env, db, g.tenant, row.id).catch((err) => {
      console.error("background_content_generate_failed", row.id, err);
    });
    try {
      c.executionCtx.waitUntil(genWork);
    } catch {
      void genWork;
    }
  }
  return c.json(
    {
      op: PublishingOps.repairsCreate,
      repair: RepairRecordSchema.parse(serializeRepair(row, { media: [] })),
    },
    201,
  );
});

publishingRoutes.patch("/repairs/:id", async (c) => {
  const g = guard(c, "repair:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = RepairUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const db = getDb(c.env);
  const updated = await updateRepairRecord(db, g.tenant, c.req.param("id"), parsed.data);
  if ("error" in updated) {
    return c.json({ error: "update_failed", message: updated.error }, updated.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.repairsUpdate,
    entityType: "repair_record",
    entityId: updated.repair.id,
    metadata: {
      captureStatus: updated.repair.captureStatus,
      justCompleted: updated.justCompleted,
    },
  });
  if (updated.justCompleted) {
    const genWork = generateContentForRepair(c.env, db, g.tenant, updated.repair.id).catch(
      (err) => {
        console.error("background_content_generate_failed", updated.repair.id, err);
      },
    );
    try {
      c.executionCtx.waitUntil(genWork);
    } catch {
      void genWork;
    }
  }
  const detail = await getRepairRecordWithDetails(db, g.tenant, updated.repair.id);
  return c.json({
    op: PublishingOps.repairsUpdate,
    repair: RepairRecordSchema.parse(detail?.repair ?? serializeRepair(updated.repair)),
    justCompleted: updated.justCompleted,
  });
});

publishingRoutes.get("/repairs/:id", async (c) => {
  const g = guard(c, "repair:read");
  if ("status" in g) return c.json(g.body, g.status);
  const detail = await getRepairRecordWithDetails(getDb(c.env), g.tenant, c.req.param("id"));
  if (!detail) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: PublishingOps.repairsGet,
    repair: RepairRecordSchema.parse(detail.repair),
    contentItems: detail.contentItems.map((ci) => ContentItemSchema.parse(ci)),
  });
});

publishingRoutes.post("/repairs/:id/media", async (c) => {
  const g = guard(c, "repair:write");
  if ("status" in g) return c.json(g.body, g.status);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "invalid_body", message: "Choose a photo to upload." }, 400);
  }
  const roleParsed = RepairMediaRoleSchema.catch("before").parse(form?.get("role"));
  const db = getDb(c.env);
  const result = await storeRepairMedia(db, c.env.FILES, g.tenant, {
    repairRecordId: c.req.param("id"),
    role: roleParsed,
    file,
  });
  if ("error" in result) {
    return c.json({ error: "upload_rejected", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.repairsMediaUpload,
    entityType: "repair_media",
    entityId: result.media.id,
    metadata: { repairRecordId: result.media.repairRecordId, role: result.media.role },
  });
  return c.json(
    {
      op: PublishingOps.repairsMediaUpload,
      media: RepairMediaSchema.parse(serializeMedia(result.media)),
    },
    201,
  );
});

publishingRoutes.get("/repairs/:id/media/:mediaId/view", async (c) => {
  const g = guard(c, "repair:read");
  if ("status" in g) return c.json(g.body, g.status);
  const media = await getRepairMediaRow(
    getDb(c.env),
    g.tenant,
    c.req.param("id"),
    c.req.param("mediaId"),
  );
  if (!media) return c.json({ error: "not_found" }, 404);
  const obj = await c.env.FILES.get(media.r2Key);
  if (!obj) return c.json({ error: "not_found" }, 404);
  // Original photos are served privately to authenticated, tenant-scoped staff only.
  return new Response(obj.body, {
    headers: {
      "Content-Type": media.contentType,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

publishingRoutes.delete("/repairs/:id/media/:mediaId", async (c) => {
  const g = guard(c, "repair:write");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const media = await getRepairMediaRow(
    db,
    g.tenant,
    c.req.param("id"),
    c.req.param("mediaId"),
  );
  if (!media) return c.json({ error: "not_found" }, 404);
  await deleteRepairMedia(db, c.env.FILES, media);
  await recordActivity(db, g.tenant, {
    action: PublishingOps.repairsMediaDelete,
    entityType: "repair_media",
    entityId: media.id,
    metadata: { repairRecordId: media.repairRecordId },
  });
  return c.json({ op: PublishingOps.repairsMediaDelete, id: media.id });
});

/* ——— Content drafts & approvals ——— */

publishingRoutes.get("/content", async (c) => {
  const g = guard(c, "content:read");
  if ("status" in g) return c.json(g.body, g.status);
  const statusParam = c.req.query("status");
  const status = statusParam
    ? ContentLifecycleStatusSchema.safeParse(statusParam).data
    : undefined;
  const rows = await listContentItems(getDb(c.env), g.tenant, status);
  return c.json({
    op: PublishingOps.contentList,
    items: rows.map((r) => ContentItemSchema.parse(serializeContent(r))),
  });
});

publishingRoutes.get("/content/:id", async (c) => {
  const g = guard(c, "content:read");
  if ("status" in g) return c.json(g.body, g.status);
  const row = await getContentItemRow(getDb(c.env), g.tenant, c.req.param("id"));
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.json({
    op: PublishingOps.contentGet,
    item: ContentItemSchema.parse(serializeContent(row)),
  });
});

publishingRoutes.post("/repairs/:id/generate-content", async (c) => {
  const g = guard(c, "content:write");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const result = await generateContentForRepair(c.env, db, g.tenant, c.req.param("id"));
  if ("error" in result) return c.json({ error: "not_found", message: result.error }, result.status);
  await recordActivity(db, g.tenant, {
    action: PublishingOps.contentGenerate,
    entityType: "content_item",
    entityId: result.content.id,
    metadata: {
      repairRecordId: result.content.repairRecordId,
      model: result.content.generatedByModel,
      version: result.content.version,
    },
  });
  return c.json(
    {
      op: PublishingOps.contentGenerate,
      item: ContentItemSchema.parse(serializeContent(result.content)),
    },
    201,
  );
});

publishingRoutes.patch("/content/:id", async (c) => {
  const g = guard(c, "content:write");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ContentUpdateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const db = getDb(c.env);
  const updated = await updateContentItem(db, g.tenant, c.req.param("id"), parsed.data);
  if (!updated) return c.json({ error: "not_found" }, 404);
  await recordActivity(db, g.tenant, {
    action: PublishingOps.contentUpdate,
    entityType: "content_item",
    entityId: updated.id,
    metadata: { version: updated.version, status: updated.status },
  });
  return c.json({
    op: PublishingOps.contentUpdate,
    item: ContentItemSchema.parse(serializeContent(updated)),
  });
});

publishingRoutes.post("/content/batch-approve", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ContentBatchApproveInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const db = getDb(c.env);
  const result = await batchApproveContentItems(db, g.tenant, parsed.data.contentItemIds);
  if (result.approved.length > 0) {
    await recordActivity(db, g.tenant, {
      action: PublishingOps.contentBatchApprove,
      entityType: "content_item",
      entityId: result.approved[0]!.id,
      metadata: { count: result.approved.length, skipped: result.skipped.length },
    });
  }
  return c.json({
    op: PublishingOps.contentBatchApprove,
    approved: result.approved.map((item) => ContentItemSchema.parse(serializeContent(item))),
    skipped: result.skipped,
  });
});

publishingRoutes.post("/content/batch-schedule", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ContentBatchScheduleInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const db = getDb(c.env);
  const result = await batchScheduleContentItems(db, g.tenant, parsed.data);
  if ("error" in result) {
    return c.json({ error: "schedule_failed", message: result.error }, result.status);
  }
  if (result.scheduled.length > 0) {
    await recordActivity(db, g.tenant, {
      action: PublishingOps.contentBatchSchedule,
      entityType: "content_item",
      entityId: result.scheduled[0]!.id,
      metadata: {
        count: result.scheduled.length,
        skipped: result.skipped.length,
        cadence: parsed.data.cadence,
      },
    });
  }
  return c.json({
    op: PublishingOps.contentBatchSchedule,
    scheduled: result.scheduled.map((item) => ContentItemSchema.parse(serializeContent(item))),
    skipped: result.skipped,
  });
});

publishingRoutes.post("/content/:id/schedule", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ContentScheduleInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: "Choose a website and publish date." }, 400);
  }
  const db = getDb(c.env);
  const result = await scheduleContentItem(db, g.tenant, c.req.param("id"), parsed.data);
  if ("error" in result) {
    return c.json({ error: "schedule_failed", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.contentSchedule,
    entityType: "content_item",
    entityId: result.content.id,
    metadata: {
      scheduledFor: result.content.scheduledFor?.toISOString() ?? null,
      websiteConnectionId: result.content.scheduledConnectionId,
    },
  });
  return c.json({
    op: PublishingOps.contentSchedule,
    item: ContentItemSchema.parse(serializeContent(result.content)),
  });
});

publishingRoutes.post("/content/:id/unschedule", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const result = await unscheduleContentItem(db, g.tenant, c.req.param("id"));
  if ("error" in result) {
    return c.json({ error: "unschedule_failed", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.contentUnschedule,
    entityType: "content_item",
    entityId: result.content.id,
  });
  return c.json({
    op: PublishingOps.contentUnschedule,
    item: ContentItemSchema.parse(serializeContent(result.content)),
  });
});

publishingRoutes.post("/publishing/run-scheduled", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const summary = await processScheduledPublications(c.env, db, {
    businessId: g.tenant.businessId,
  });
  return c.json({
    op: PublishingOps.publicationsRunScheduled,
    ...summary,
  });
});

publishingRoutes.post("/content/:id/approve", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const result = await approveContentItem(db, g.tenant, c.req.param("id"));
  if ("error" in result) {
    return c.json({ error: "approval_blocked", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.contentApprove,
    entityType: "content_item",
    entityId: result.content.id,
    metadata: { version: result.content.version },
  });
  return c.json({
    op: PublishingOps.contentApprove,
    item: ContentItemSchema.parse(serializeContent(result.content)),
  });
});

publishingRoutes.post("/content/:id/reject", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = ContentRejectInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: "Include a short reason for rejecting." }, 400);
  }
  const db = getDb(c.env);
  const result = await rejectContentItem(db, g.tenant, c.req.param("id"), parsed.data.reason);
  if ("error" in result) return c.json({ error: "not_found" }, result.status);
  await recordActivity(db, g.tenant, {
    action: PublishingOps.contentReject,
    entityType: "content_item",
    entityId: result.content.id,
    metadata: { reason: parsed.data.reason },
  });
  return c.json({
    op: PublishingOps.contentReject,
    item: ContentItemSchema.parse(serializeContent(result.content)),
  });
});

/* ——— Website connections ——— */

publishingRoutes.get("/website-connections", async (c) => {
  const g = guard(c, "content:read");
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listWebsiteConnections(getDb(c.env), g.tenant);
  return c.json({
    op: PublishingOps.connectorsList,
    connections: rows.map((r) => WebsiteConnectionSchema.parse(serializeConnection(r))),
    mockReceiverAvailable: allowsSeedTools(c.env),
  });
});

publishingRoutes.post("/website-connections", async (c) => {
  const g = guard(c, "connector:manage");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = WebsiteConnectionCreateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const db = getDb(c.env);
  const result = await createWebsiteConnection(c.env, db, g.tenant, parsed.data);
  if ("error" in result) {
    return c.json({ error: "invalid_endpoint", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.connectorsCreate,
    entityType: "website_connection",
    entityId: result.connection.id,
    metadata: { name: result.connection.name, endpointUrl: result.connection.endpointUrl },
  });
  return c.json(
    {
      op: PublishingOps.connectorsCreate,
      connection: WebsiteConnectionSchema.parse(serializeConnection(result.connection)),
      secret: result.secret,
    },
    201,
  );
});

publishingRoutes.post("/website-connections/:id/revoke", async (c) => {
  const g = guard(c, "connector:manage");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const updated = await revokeWebsiteConnection(db, g.tenant, c.req.param("id"));
  if (!updated) return c.json({ error: "not_found" }, 404);
  await recordActivity(db, g.tenant, {
    action: PublishingOps.connectorsRevoke,
    entityType: "website_connection",
    entityId: updated.id,
    metadata: { name: updated.name },
  });
  return c.json({
    op: PublishingOps.connectorsRevoke,
    connection: WebsiteConnectionSchema.parse(serializeConnection(updated)),
  });
});

/* ——— Publications ——— */

publishingRoutes.get("/publications", async (c) => {
  const g = guard(c, "content:read");
  if ("status" in g) return c.json(g.body, g.status);
  const rows = await listPublications(
    getDb(c.env),
    g.tenant,
    c.req.query("contentItemId") || undefined,
  );
  return c.json({
    op: PublishingOps.publicationsList,
    publications: rows.map((p) => PublicationSchema.parse(p)),
  });
});

publishingRoutes.post("/content/:id/publish", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = PublishRequestInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: "Choose a website connection." }, 400);
  }
  const db = getDb(c.env);
  const existingContent = await getContentItemRow(db, g.tenant, c.req.param("id"));
  if (!existingContent) return c.json({ error: "not_found" }, 404);
  const action = existingContent.status === "published" ? "update" : "publish";

  const result = await dispatchPublication(c.env, db, g.tenant, {
    contentItemId: existingContent.id,
    websiteConnectionId: parsed.data.websiteConnectionId,
    action,
  });
  if ("error" in result) {
    return c.json({ error: "publish_failed", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.publicationsPublish,
    entityType: "publication",
    entityId: result.publication.id,
    metadata: {
      contentItemId: result.content.id,
      websiteConnectionId: result.publication.websiteConnectionId,
      publishAction: action,
      liveUrl: result.publication.liveUrl,
    },
  });
  return c.json({
    op: PublishingOps.publicationsPublish,
    publication: PublicationSchema.parse(serializePublication(result.publication)),
    item: ContentItemSchema.parse(serializeContent(result.content)),
  });
});

publishingRoutes.post("/content/:id/unpublish", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const parsed = PublishRequestInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "invalid_body", message: "Choose a website connection." }, 400);
  }
  const db = getDb(c.env);
  const result = await dispatchPublication(c.env, db, g.tenant, {
    contentItemId: c.req.param("id"),
    websiteConnectionId: parsed.data.websiteConnectionId,
    action: "unpublish",
  });
  if ("error" in result) {
    return c.json({ error: "unpublish_failed", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.publicationsUnpublish,
    entityType: "publication",
    entityId: result.publication.id,
    metadata: {
      contentItemId: result.content.id,
      websiteConnectionId: result.publication.websiteConnectionId,
    },
  });
  return c.json({
    op: PublishingOps.publicationsUnpublish,
    publication: PublicationSchema.parse(serializePublication(result.publication)),
    item: ContentItemSchema.parse(serializeContent(result.content)),
  });
});

publishingRoutes.post("/publications/:id/retry", async (c) => {
  const g = guard(c, "content:approve");
  if ("status" in g) return c.json(g.body, g.status);
  const db = getDb(c.env);
  const pub = await db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.id, c.req.param("id")),
        eq(publications.orgId, g.tenant.orgId),
        eq(publications.businessId, g.tenant.businessId),
      ),
    )
    .get();
  if (!pub) return c.json({ error: "not_found" }, 404);
  if (pub.status !== "failed") {
    return c.json({ error: "invalid_state", message: "Only failed publications can be retried." }, 400);
  }
  const result = await dispatchPublication(c.env, db, g.tenant, {
    contentItemId: pub.contentItemId,
    websiteConnectionId: pub.websiteConnectionId,
    action: pub.action as "publish" | "update" | "unpublish",
    retryPublicationId: pub.id,
  });
  if ("error" in result) {
    return c.json({ error: "retry_failed", message: result.error }, result.status);
  }
  await recordActivity(db, g.tenant, {
    action: PublishingOps.publicationsRetry,
    entityType: "publication",
    entityId: result.publication.id,
    metadata: { attemptCount: result.publication.attemptCount },
  });
  return c.json({
    op: PublishingOps.publicationsRetry,
    publication: PublicationSchema.parse(serializePublication(result.publication)),
    item: ContentItemSchema.parse(serializeContent(result.content)),
  });
});
