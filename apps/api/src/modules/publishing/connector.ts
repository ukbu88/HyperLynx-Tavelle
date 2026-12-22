import { and, asc, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import {
  contentItems,
  memberships,
  publications,
  repairMedia,
  websiteConnections,
  type TavelleDb,
} from "@tavelle/db";
import {
  CONNECTOR_PROTOCOL_VERSION,
  ConnectorResponseSchema,
  type ConnectorMediaPayload,
  type ConnectorPublishPayload,
  type ConnectorUnpublishPayload,
  type ContentType,
  type DeviceCategory,
  type PublicationAction,
  type RepairImageMimeType,
  type RepairMediaRole,
  type SelectedMedia,
} from "@tavelle/contracts";
import type { BusinessTenantContext, Env } from "../../env.js";
import { sha256Hex } from "../../lib/hash.js";
import { newId } from "../../lib/ids.js";
import { decryptSecret, signConnectorPayload } from "./crypto.js";
import { bytesToBase64, stripImageMetadata } from "./media-sanitize.js";
import { mockWebsiteRoutes } from "./mock-receiver.js";
import {
  connectorEncryptionKey,
  getContentItemRow,
  getWebsiteConnectionRow,
} from "./service.js";

const MAX_ATTEMPTS = 3;

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function sendSignedRequest(
  env: Env,
  url: string,
  secret: string,
  idempotencyKey: string,
  rawBody: string,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  const timestamp = new Date().toISOString();
  const signature = await signConnectorPayload(timestamp, rawBody, secret);
  const request = new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret}`,
      "X-Tavelle-Protocol-Version": CONNECTOR_PROTOCOL_VERSION,
      "X-Tavelle-Timestamp": timestamp,
      "X-Tavelle-Idempotency-Key": idempotencyKey,
      "X-Tavelle-Signature": signature,
    },
    body: rawBody,
  });

  // Route in-process when targeting the built-in local mock receiver so
  // Wrangler dev and Vitest work without loopback self-fetch restrictions.
  const parsed = new URL(url);
  if (!fetchImpl && parsed.pathname.startsWith("/api/mock-website/")) {
    const subUrl = new URL(parsed.pathname.replace(/^\/api/, "") + parsed.search, parsed.origin);
    const subReq = new Request(subUrl.toString(), {
      method: request.method,
      headers: request.headers,
      body: rawBody,
    });
    return mockWebsiteRoutes.fetch(subReq, env);
  }

  return (fetchImpl ?? fetch)(request);
}

async function buildPublicMediaPayloads(
  db: TavelleDb,
  bucket: R2Bucket,
  tenant: BusinessTenantContext,
  repairRecordId: string,
  selectedMedia: SelectedMedia[],
): Promise<ConnectorMediaPayload[]> {
  if (selectedMedia.length === 0) return [];
  const mediaRows = await db
    .select()
    .from(repairMedia)
    .where(
      and(
        eq(repairMedia.orgId, tenant.orgId),
        eq(repairMedia.businessId, tenant.businessId),
        eq(repairMedia.repairRecordId, repairRecordId),
      ),
    )
    .all();
  const byId = new Map(mediaRows.map((m) => [m.id, m]));

  const payloads: ConnectorMediaPayload[] = [];
  for (const sel of [...selectedMedia].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const row = byId.get(sel.mediaId);
    if (!row) continue;
    const obj = await bucket.get(row.r2Key);
    if (!obj) continue;
    const rawBytes = new Uint8Array(await obj.arrayBuffer());
    const contentType = row.contentType as RepairImageMimeType;
    // Always strip EXIF/XMP/comment metadata before sending to an external website.
    const cleanBytes = stripImageMetadata(rawBytes, contentType);
    payloads.push({
      id: row.id,
      role: sel.role as RepairMediaRole,
      fileName: row.fileName,
      contentType,
      caption: sel.caption,
      altText: sel.altText,
      sortOrder: sel.sortOrder,
      base64Data: bytesToBase64(cleanBytes),
    });
  }
  return payloads;
}

export async function dispatchPublication(
  env: Env,
  db: TavelleDb,
  tenant: BusinessTenantContext,
  opts: {
    contentItemId: string;
    websiteConnectionId: string;
    action: PublicationAction;
    retryPublicationId?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<
  | { publication: typeof publications.$inferSelect; content: typeof contentItems.$inferSelect }
  | { error: string; status: 400 | 404 | 502 }
> {
  const content = await getContentItemRow(db, tenant, opts.contentItemId);
  if (!content) return { error: "Content item not found.", status: 404 };

  const connection = await getWebsiteConnectionRow(db, tenant, opts.websiteConnectionId);
  if (!connection) return { error: "Website connection not found.", status: 404 };
  if (connection.status !== "active") {
    return { error: "That website connection has been revoked.", status: 400 };
  }

  // Enforce explicit approval before publishing or updating.
  if (
    (opts.action === "publish" || opts.action === "update") &&
    content.status !== "approved" &&
    content.status !== "scheduled" &&
    content.status !== "published"
  ) {
    return {
      error: "Content must be explicitly approved before publishing.",
      status: 400,
    };
  }

  let secret: string;
  try {
    secret = await decryptSecret(
      connection.credentialCiphertext,
      connectorEncryptionKey(env),
    );
  } catch {
    return { error: "Could not decrypt website connection credentials.", status: 400 };
  }

  const existingPub = opts.retryPublicationId
    ? await db
        .select()
        .from(publications)
        .where(
          and(
            eq(publications.id, opts.retryPublicationId),
            eq(publications.orgId, tenant.orgId),
            eq(publications.businessId, tenant.businessId),
          ),
        )
        .get()
    : null;

  const priorLive = await db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.orgId, tenant.orgId),
        eq(publications.businessId, tenant.businessId),
        eq(publications.contentItemId, content.id),
        eq(publications.websiteConnectionId, connection.id),
        eq(publications.status, "published"),
      ),
    )
    .orderBy(desc(publications.publishedAt))
    .get();

  const pubId = existingPub?.id ?? newId();
  const idempotencyKey =
    existingPub?.idempotencyKey ??
    `${content.id}:${connection.id}:${opts.action}:v${content.version}:${pubId.slice(0, 8)}`;

  const now = new Date();
  let targetUrl: string;
  let rawBody: string;

  if (opts.action === "unpublish") {
    targetUrl = `${connection.endpointUrl.replace(/\/+$/, "")}/unpublish`;
    const payload: ConnectorUnpublishPayload = {
      protocolVersion: CONNECTOR_PROTOCOL_VERSION,
      action: "unpublish",
      idempotencyKey,
      contentId: content.id,
      externalId: priorLive?.externalId ?? existingPub?.externalId ?? null,
      slug: content.slug,
      unpublishedAt: now.toISOString(),
    };
    rawBody = JSON.stringify(payload);
  } else {
    targetUrl = connection.endpointUrl;
    const selectedMedia = parseJson<SelectedMedia[]>(content.selectedMedia, []);
    const media = await buildPublicMediaPayloads(
      db,
      env.FILES,
      tenant,
      content.repairRecordId,
      selectedMedia,
    );
    // Strict public-only payload: NEVER includes technicianNotes, technicianUserId,
    // raw repair_records, or unselected private photos.
    const payload: ConnectorPublishPayload = {
      protocolVersion: CONNECTOR_PROTOCOL_VERSION,
      action: opts.action,
      idempotencyKey,
      contentId: content.id,
      contentType: ((content.contentType as ContentType) || "repair_case"),
      slug: content.slug,
      version: content.version,
      title: content.title,
      summary: content.summary || undefined,
      faultDescription: content.faultDescription,
      diagnosisSummary: content.diagnosisSummary || undefined,
      workSummary: content.workSummary,
      outcomeSummary: content.outcomeSummary,
      deviceCategory: content.deviceCategory as DeviceCategory,
      serviceCategories: parseJson<string[]>(content.serviceCategories, []),
      seo: {
        title: content.seoTitle,
        description: content.seoDescription,
        keywords: parseJson<string[]>(content.searchKeywords, []),
      },
      media,
      approvedAt: (content.approvedAt ?? now).toISOString(),
      publishedAt: now.toISOString(),
    };
    rawBody = JSON.stringify(payload);
  }

  const payloadHash = await sha256Hex(rawBody);
  if (!existingPub) {
    await db.insert(publications).values({
      id: pubId,
      orgId: tenant.orgId,
      businessId: tenant.businessId,
      contentItemId: content.id,
      websiteConnectionId: connection.id,
      action: opts.action,
      status: "pending",
      idempotencyKey,
      payloadHash,
      attemptCount: 0,
      publishedByUserId: tenant.actorUserId,
      createdAt: now,
      updatedAt: now,
    });
  }

  let attempts = existingPub?.attemptCount ?? 0;
  let lastHttpStatus: number | null = null;
  let lastError: string | null = null;
  let succeeded: {
    externalId: string | null;
    liveUrl: string | null;
  } | null = null;

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    attempts++;
    try {
      const res = await sendSignedRequest(
        env,
        targetUrl,
        secret,
        idempotencyKey,
        rawBody,
        opts.fetchImpl,
      );
      lastHttpStatus = res.status;
      if (res.ok) {
        const json: unknown = await res.json().catch(() => null);
        const parsed = ConnectorResponseSchema.safeParse(json);
        if (!parsed.success || !parsed.data.ok) {
          lastError = "Receiving website returned an invalid response payload.";
          break;
        }
        succeeded = {
          externalId: parsed.data.externalId ?? null,
          liveUrl: parsed.data.liveUrl ?? null,
        };
        lastError = null;
        break;
      }
      if (res.status === 413) {
        lastError =
          "Payload too large for destination website (HTTP 413). Select fewer photos or re-upload smaller images.";
        break;
      }
      const errText = await res.text().catch(() => "");
      lastError = `HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ""}`;
      // Do not retry non-transient 4xx errors other than 429.
      if (res.status < 500 && res.status !== 429) break;
    } catch (err) {
      lastHttpStatus = null;
      lastError = err instanceof Error ? err.message : "Network error";
    }
    if (i < MAX_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, 80 * (i + 1)));
    }
  }

  const finishedAt = new Date();
  if (succeeded) {
    const nextStatus = opts.action === "unpublish" ? "unpublished" : "published";
    await db
      .update(publications)
      .set({
        status: nextStatus,
        externalId: succeeded.externalId ?? priorLive?.externalId ?? null,
        liveUrl: opts.action === "unpublish" ? null : succeeded.liveUrl,
        attemptCount: attempts,
        lastAttemptAt: finishedAt,
        lastHttpStatus,
        lastError: null,
        publishedAt: opts.action === "unpublish" ? existingPub?.publishedAt ?? null : finishedAt,
        unpublishedAt: opts.action === "unpublish" ? finishedAt : null,
        updatedAt: finishedAt,
      })
      .where(eq(publications.id, pubId));

    await db
      .update(contentItems)
      .set({
        status: nextStatus,
        scheduledFor: null,
        scheduledConnectionId: null,
        updatedAt: finishedAt,
      })
      .where(eq(contentItems.id, content.id));

    await db
      .update(websiteConnections)
      .set({ lastSuccessAt: finishedAt, lastError: null, updatedAt: finishedAt })
      .where(eq(websiteConnections.id, connection.id));
  } else {
    await db
      .update(publications)
      .set({
        status: "failed",
        attemptCount: attempts,
        lastAttemptAt: finishedAt,
        lastHttpStatus,
        lastError: lastError ?? "Unknown publishing error",
        updatedAt: finishedAt,
      })
      .where(eq(publications.id, pubId));

    await db
      .update(websiteConnections)
      .set({ lastError: lastError ?? "Unknown publishing error", updatedAt: finishedAt })
      .where(eq(websiteConnections.id, connection.id));
  }

  const pubRow = (await db
    .select()
    .from(publications)
    .where(eq(publications.id, pubId))
    .get())!;
  const contentRow = (await getContentItemRow(db, tenant, content.id))!;

  if (!succeeded) {
    return {
      error: lastError ?? "Publishing failed.",
      status: 502,
    };
  }

  return { publication: pubRow, content: contentRow };
}

/**
 * Publishes any approved content items whose scheduled release time has arrived.
 * On failure, reverts status to "approved" and clears the schedule so the error
 * is visible in the Publications log without infinite cron retry loops.
 */
export async function processScheduledPublications(
  env: Env,
  db: TavelleDb,
  opts: { now?: Date; businessId?: string; limit?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ checked: number; published: number; failed: number }> {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 20;

  const due = await db
    .select()
    .from(contentItems)
    .where(
      and(
        eq(contentItems.status, "scheduled"),
        isNotNull(contentItems.scheduledFor),
        isNotNull(contentItems.scheduledConnectionId),
        lte(contentItems.scheduledFor, now),
        opts.businessId ? eq(contentItems.businessId, opts.businessId) : undefined,
      ),
    )
    .orderBy(asc(contentItems.scheduledFor))
    .limit(limit)
    .all();

  let published = 0;
  let failed = 0;

  for (const item of due) {
    const connId = item.scheduledConnectionId;
    if (!connId) continue;

    let actorUserId = item.approvedByUserId ?? "";
    let role: "owner" | "admin" = "admin";
    if (!actorUserId) {
      const managers = await db
        .select({ userId: memberships.userId, role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.orgId, item.orgId),
            eq(memberships.status, "active"),
            inArray(memberships.role, ["owner", "admin"]),
          ),
        )
        .all();
      const chosen = managers.find((m) => m.role === "owner") ?? managers[0];
      if (!chosen) {
        failed++;
        await db
          .update(contentItems)
          .set({
            status: "approved",
            scheduledFor: null,
            scheduledConnectionId: null,
            updatedAt: new Date(),
          })
          .where(eq(contentItems.id, item.id));
        continue;
      }
      actorUserId = chosen.userId;
      role = chosen.role as "owner" | "admin";
    }

    const tenant: BusinessTenantContext = {
      orgId: item.orgId,
      businessId: item.businessId,
      actorUserId,
      actorKind: "staff",
      role,
      modules: ["publishing"],
    };

    const res = await dispatchPublication(env, db, tenant, {
      contentItemId: item.id,
      websiteConnectionId: connId,
      action: "publish",
      fetchImpl: opts.fetchImpl,
    });

    if ("error" in res) {
      failed++;
      await db
        .update(contentItems)
        .set({
          status: "approved",
          scheduledFor: null,
          scheduledConnectionId: null,
          updatedAt: new Date(),
        })
        .where(eq(contentItems.id, item.id));
    } else {
      published++;
    }
  }

  return { checked: due.length, published, failed };
}
