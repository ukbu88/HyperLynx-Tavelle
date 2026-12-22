import { and, eq, lt, sql } from "drizzle-orm";
import {
  ocpDailyAiAgentMetrics,
  ocpDailyPageMetrics,
  ocpDailySectionMetrics,
  ocpEnvironments,
  ocpEventsRaw,
  ocpHeatmapBuckets,
  ocpSessions,
  type TavelleDb,
} from "@tavelle/db";
import type { OcpEventBatchInput, OcpEventItem } from "@hyperlynx/ocp-contracts";
import { newId } from "../../lib/ids.js";
import { classifyAcquisition, sanitizeErrorMessage, sanitizeEventPath } from "./classify.js";

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

function parsePageSequence(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export type IngestBatchResult = {
  ok: true;
  accepted: number;
  deduplicated: number;
};

/**
 * Ingests a validated OCP event batch idempotently:
 * 1. Deduplicates each event against `ocp_events_raw(environment_id, event_id)`.
 * 2. Incrementally updates pseudonymous `ocp_sessions`, daily page/section rollups,
 *    and monthly aggregated heatmap grid buckets.
 */
export async function ingestOcpEventBatch(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  batch: OcpEventBatchInput,
  originHost?: string | null,
): Promise<IngestBatchResult> {
  const now = new Date();
  let accepted = 0;
  let deduplicated = 0;

  // Load or initialize session lazily only when a human/non-agent event is processed.
  let sessionRow: typeof ocpSessions.$inferSelect | undefined;
  let sessionLoaded = false;

  for (const ev of batch.events) {
    const path = sanitizeEventPath(ev.path);
    const occurredMs = ev.occurredAt ? Date.parse(ev.occurredAt) : NaN;
    const occurredAt = Number.isNaN(occurredMs) ? now : new Date(occurredMs);
    const sanitizedEvent = sanitizeEventForStorage(ev, path);

    const inserted = await db
      .insert(ocpEventsRaw)
      .values({
        id: newId(),
        orgId: envRow.orgId,
        businessId: envRow.businessId,
        environmentId: envRow.id,
        eventId: ev.eventId,
        sessionKey: batch.sessionId,
        eventType: ev.type,
        path,
        payloadJson: JSON.stringify(sanitizedEvent),
        occurredAt,
        receivedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: ocpEventsRaw.id })
      .get();

    if (!inserted) {
      deduplicated += 1;
      continue;
    }
    accepted += 1;

    // Keep AI agent & crawler hits strictly separate from human sessions and pageviews.
    if (ev.type === "ai_agent_hit") {
      await upsertDailyAiAgentMetric(db, envRow, dayKey(occurredAt), path, ev, occurredAt, now);
      continue;
    }

    if (!sessionLoaded) {
      sessionLoaded = true;
      sessionRow = await db
        .select()
        .from(ocpSessions)
        .where(
          and(
            eq(ocpSessions.environmentId, envRow.id),
            eq(ocpSessions.sessionKey, batch.sessionId),
          ),
        )
        .get();
    }

    const acq =
      ev.type === "pageview"
        ? classifyAcquisition({ referrer: ev.referrer, originHost, utm: ev.utm })
        : {
            referrerHost: sessionRow?.referrerHost ?? "direct",
            sourceChannel: (sessionRow?.sourceChannel ?? "direct") as
              | "direct"
              | "organic"
              | "social"
              | "paid"
              | "ai_assistant"
              | "referral"
              | "unknown",
          };

    const isNewSession = !sessionRow;
    if (!sessionRow) {
      const seq = [path];
      const newSessionId = newId();
      await db.insert(ocpSessions).values({
        id: newSessionId,
        orgId: envRow.orgId,
        businessId: envRow.businessId,
        environmentId: envRow.id,
        sessionKey: batch.sessionId,
        entryPath: path,
        exitPath: path,
        pageCount: ev.type === "pageview" ? 1 : 0,
        pageSequenceJson: JSON.stringify(seq),
        referrerHost: acq.referrerHost,
        sourceChannel: acq.sourceChannel,
        utmSource: ev.type === "pageview" ? ev.utm?.source ?? null : null,
        utmMedium: ev.type === "pageview" ? ev.utm?.medium ?? null : null,
        utmCampaign: ev.type === "pageview" ? ev.utm?.campaign ?? null : null,
        deviceCategory: batch.deviceCategory,
        browserFamily: batch.browserFamily ?? null,
        viewportBucket: batch.viewportBucket,
        maxScrollPct: 0,
        lastSectionId: null,
        intentCount: 0,
        converted: false,
        startedAt: occurredAt,
        lastSeenAt: occurredAt,
      });
      sessionRow = await db
        .select()
        .from(ocpSessions)
        .where(eq(ocpSessions.id, newSessionId))
        .get();
    } else {
      const seq = parsePageSequence(sessionRow.pageSequenceJson);
      let nextPageCount = sessionRow.pageCount;
      if (ev.type === "pageview") {
        nextPageCount += 1;
        if (seq[seq.length - 1] !== path && seq.length < 20) {
          seq.push(path);
        }
      }
      const nextMaxScroll =
        ev.type === "scroll_milestone"
          ? Math.max(sessionRow.maxScrollPct, ev.depthPct)
          : ev.type === "session_end"
            ? Math.max(sessionRow.maxScrollPct, ev.maxScrollPct)
            : sessionRow.maxScrollPct;
      const nextLastSection =
        ev.type === "section_engagement"
          ? ev.sectionId
          : ev.type === "session_end" && ev.lastSectionId
            ? ev.lastSectionId
            : sessionRow.lastSectionId;
      const nextIntentCount =
        ev.type === "conversion_intent" ? sessionRow.intentCount + 1 : sessionRow.intentCount;
      const nextConverted = sessionRow.converted || ev.type === "conversion_confirmed";

      await db
        .update(ocpSessions)
        .set({
          exitPath: path,
          pageCount: nextPageCount,
          pageSequenceJson: JSON.stringify(seq),
          maxScrollPct: nextMaxScroll,
          lastSectionId: nextLastSection,
          intentCount: nextIntentCount,
          converted: nextConverted,
          lastSeenAt: occurredAt,
        })
        .where(eq(ocpSessions.id, sessionRow.id));

      sessionRow = {
        ...sessionRow,
        exitPath: path,
        pageCount: nextPageCount,
        pageSequenceJson: JSON.stringify(seq),
        maxScrollPct: nextMaxScroll,
        lastSectionId: nextLastSection,
        intentCount: nextIntentCount,
        converted: nextConverted,
        lastSeenAt: occurredAt,
      };
    }

    const day = dayKey(occurredAt);
    const channel = sessionRow?.sourceChannel ?? acq.sourceChannel;
    const device = batch.deviceCategory;

    await upsertDailyPageMetric(db, envRow, day, path, device, channel, ev, isNewSession, now);

    if (ev.type === "section_engagement") {
      await upsertDailySectionMetric(db, envRow, day, path, ev.sectionId, device, {
        impressions: 1,
        activeViewMsSum: ev.activeViewMs,
        exitsAfter: ev.exitedAfter ? 1 : 0,
        ctaClicks: 0,
      }, now);
    }

    if (ev.type === "interaction_click") {
      if (ev.sectionId) {
        await upsertDailySectionMetric(db, envRow, day, path, ev.sectionId, device, {
          impressions: 0,
          activeViewMsSum: 0,
          exitsAfter: 0,
          ctaClicks: ev.isInteractive ? 1 : 0,
        }, now);
      }
      if (ev.gridX !== undefined && ev.gridY !== undefined) {
        await upsertHeatmapBucket(db, envRow, monthKey(occurredAt), path, ev, batch, now);
      }
    }
  }

  if (accepted > 0) {
    await db
      .update(ocpEnvironments)
      .set({
        lastEventAt: now,
        healthStatus: "healthy",
        ...(batch.siteVersion ? { appVersion: batch.siteVersion } : {}),
        updatedAt: now,
      })
      .where(eq(ocpEnvironments.id, envRow.id));
  }

  return { ok: true, accepted, deduplicated };
}

function sanitizeEventForStorage(ev: OcpEventItem, cleanPath: string): OcpEventItem {
  if (ev.type === "client_error") {
    return { ...ev, path: cleanPath, message: sanitizeErrorMessage(ev.message) };
  }
  if (ev.type === "ai_agent_hit") {
    return {
      ...ev,
      path: cleanPath,
      signatureAgent: ev.signatureAgent ? sanitizeErrorMessage(ev.signatureAgent).slice(0, 120) : null,
      userAgentSnippet: ev.userAgentSnippet
        ? sanitizeErrorMessage(ev.userAgentSnippet).slice(0, 120)
        : null,
    };
  }
  return { ...ev, path: cleanPath };
}

async function upsertDailyAiAgentMetric(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  day: string,
  path: string,
  ev: Extract<OcpEventItem, { type: "ai_agent_hit" }>,
  occurredAt: Date,
  now: Date,
) {
  const jsInc = ev.isJsRuntime ? 1 : 0;
  await db
    .insert(ocpDailyAiAgentMetrics)
    .values({
      id: newId(),
      orgId: envRow.orgId,
      businessId: envRow.businessId,
      environmentId: envRow.id,
      day,
      path,
      agentName: ev.agentName,
      agentOperator: ev.agentOperator,
      agentClass: ev.agentClass,
      detectionMethod: ev.detectionMethod,
      confidence: ev.confidence,
      hits: 1,
      jsHits: jsInc,
      lastSeenAt: occurredAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        ocpDailyAiAgentMetrics.environmentId,
        ocpDailyAiAgentMetrics.day,
        ocpDailyAiAgentMetrics.path,
        ocpDailyAiAgentMetrics.agentName,
        ocpDailyAiAgentMetrics.agentClass,
        ocpDailyAiAgentMetrics.detectionMethod,
      ],
      set: {
        hits: sql`${ocpDailyAiAgentMetrics.hits} + 1`,
        jsHits: sql`${ocpDailyAiAgentMetrics.jsHits} + ${jsInc}`,
        lastSeenAt: sql`CASE WHEN ${ocpDailyAiAgentMetrics.lastSeenAt} > ${occurredAt.getTime()} THEN ${ocpDailyAiAgentMetrics.lastSeenAt} ELSE ${occurredAt.getTime()} END`,
        updatedAt: now,
      },
    });
}

async function upsertDailyPageMetric(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  day: string,
  path: string,
  deviceCategory: string,
  sourceChannel: string,
  ev: OcpEventItem,
  isNewSession: boolean,
  now: Date,
) {
  const inc = {
    pageviews: ev.type === "pageview" ? 1 : 0,
    sessions: isNewSession ? 1 : 0,
    entries: isNewSession && ev.type === "pageview" ? 1 : 0,
    exits: ev.type === "session_end" ? 1 : 0,
    scroll25: ev.type === "scroll_milestone" && ev.depthPct === 25 ? 1 : 0,
    scroll50: ev.type === "scroll_milestone" && ev.depthPct === 50 ? 1 : 0,
    scroll75: ev.type === "scroll_milestone" && ev.depthPct === 75 ? 1 : 0,
    scroll100: ev.type === "scroll_milestone" && ev.depthPct === 100 ? 1 : 0,
    maxScrollSum: ev.type === "session_end" ? ev.maxScrollPct : 0,
    callClicks: ev.type === "conversion_intent" && ev.intent === "call_click" ? 1 : 0,
    whatsappClicks: ev.type === "conversion_intent" && ev.intent === "whatsapp_click" ? 1 : 0,
    bookingClicks: ev.type === "conversion_intent" && ev.intent === "booking_click" ? 1 : 0,
    formStarts: ev.type === "conversion_intent" && ev.intent === "form_start" ? 1 : 0,
    enquiries: ev.type === "conversion_confirmed" && ev.kind === "enquiry_submitted" ? 1 : 0,
    bookings:
      ev.type === "conversion_confirmed" &&
      (ev.kind === "booking_submitted" || ev.kind === "confirmed_booking")
        ? 1
        : 0,
    lcpSumMs: ev.type === "web_vital" && ev.metric === "LCP" ? Math.round(ev.value) : 0,
    lcpCount: ev.type === "web_vital" && ev.metric === "LCP" ? 1 : 0,
    inpSumMs: ev.type === "web_vital" && ev.metric === "INP" ? Math.round(ev.value) : 0,
    inpCount: ev.type === "web_vital" && ev.metric === "INP" ? 1 : 0,
    clsSumMilli: ev.type === "web_vital" && ev.metric === "CLS" ? Math.round(ev.value * 1000) : 0,
    clsCount: ev.type === "web_vital" && ev.metric === "CLS" ? 1 : 0,
    jsErrors:
      ev.type === "client_error" &&
      (ev.errorKind === "js_error" || ev.errorKind === "unhandled_rejection")
        ? 1
        : 0,
    failedRequests:
      ev.type === "client_error" &&
      (ev.errorKind === "failed_request" || ev.errorKind === "nav_error")
        ? 1
        : 0,
  };

  await db
    .insert(ocpDailyPageMetrics)
    .values({
      id: newId(),
      orgId: envRow.orgId,
      businessId: envRow.businessId,
      environmentId: envRow.id,
      day,
      path,
      deviceCategory,
      sourceChannel,
      ...inc,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        ocpDailyPageMetrics.environmentId,
        ocpDailyPageMetrics.day,
        ocpDailyPageMetrics.path,
        ocpDailyPageMetrics.deviceCategory,
        ocpDailyPageMetrics.sourceChannel,
      ],
      set: {
        pageviews: sql`${ocpDailyPageMetrics.pageviews} + ${inc.pageviews}`,
        sessions: sql`${ocpDailyPageMetrics.sessions} + ${inc.sessions}`,
        entries: sql`${ocpDailyPageMetrics.entries} + ${inc.entries}`,
        exits: sql`${ocpDailyPageMetrics.exits} + ${inc.exits}`,
        scroll25: sql`${ocpDailyPageMetrics.scroll25} + ${inc.scroll25}`,
        scroll50: sql`${ocpDailyPageMetrics.scroll50} + ${inc.scroll50}`,
        scroll75: sql`${ocpDailyPageMetrics.scroll75} + ${inc.scroll75}`,
        scroll100: sql`${ocpDailyPageMetrics.scroll100} + ${inc.scroll100}`,
        maxScrollSum: sql`${ocpDailyPageMetrics.maxScrollSum} + ${inc.maxScrollSum}`,
        callClicks: sql`${ocpDailyPageMetrics.callClicks} + ${inc.callClicks}`,
        whatsappClicks: sql`${ocpDailyPageMetrics.whatsappClicks} + ${inc.whatsappClicks}`,
        bookingClicks: sql`${ocpDailyPageMetrics.bookingClicks} + ${inc.bookingClicks}`,
        formStarts: sql`${ocpDailyPageMetrics.formStarts} + ${inc.formStarts}`,
        enquiries: sql`${ocpDailyPageMetrics.enquiries} + ${inc.enquiries}`,
        bookings: sql`${ocpDailyPageMetrics.bookings} + ${inc.bookings}`,
        lcpSumMs: sql`${ocpDailyPageMetrics.lcpSumMs} + ${inc.lcpSumMs}`,
        lcpCount: sql`${ocpDailyPageMetrics.lcpCount} + ${inc.lcpCount}`,
        inpSumMs: sql`${ocpDailyPageMetrics.inpSumMs} + ${inc.inpSumMs}`,
        inpCount: sql`${ocpDailyPageMetrics.inpCount} + ${inc.inpCount}`,
        clsSumMilli: sql`${ocpDailyPageMetrics.clsSumMilli} + ${inc.clsSumMilli}`,
        clsCount: sql`${ocpDailyPageMetrics.clsCount} + ${inc.clsCount}`,
        jsErrors: sql`${ocpDailyPageMetrics.jsErrors} + ${inc.jsErrors}`,
        failedRequests: sql`${ocpDailyPageMetrics.failedRequests} + ${inc.failedRequests}`,
        updatedAt: now,
      },
    });
}

async function upsertDailySectionMetric(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  day: string,
  path: string,
  sectionId: string,
  deviceCategory: string,
  inc: { impressions: number; activeViewMsSum: number; exitsAfter: number; ctaClicks: number },
  now: Date,
) {
  await db
    .insert(ocpDailySectionMetrics)
    .values({
      id: newId(),
      orgId: envRow.orgId,
      businessId: envRow.businessId,
      environmentId: envRow.id,
      day,
      path,
      sectionId: sectionId.slice(0, 80),
      deviceCategory,
      ...inc,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        ocpDailySectionMetrics.environmentId,
        ocpDailySectionMetrics.day,
        ocpDailySectionMetrics.path,
        ocpDailySectionMetrics.sectionId,
        ocpDailySectionMetrics.deviceCategory,
      ],
      set: {
        impressions: sql`${ocpDailySectionMetrics.impressions} + ${inc.impressions}`,
        activeViewMsSum: sql`${ocpDailySectionMetrics.activeViewMsSum} + ${inc.activeViewMsSum}`,
        exitsAfter: sql`${ocpDailySectionMetrics.exitsAfter} + ${inc.exitsAfter}`,
        ctaClicks: sql`${ocpDailySectionMetrics.ctaClicks} + ${inc.ctaClicks}`,
        updatedAt: now,
      },
    });
}

async function upsertHeatmapBucket(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  month: string,
  path: string,
  ev: Extract<OcpEventItem, { type: "interaction_click" }>,
  batch: OcpEventBatchInput,
  now: Date,
) {
  const frustration = ev.frustration ? 1 : 0;
  const nonInteractive = ev.isInteractive ? 0 : 1;
  await db
    .insert(ocpHeatmapBuckets)
    .values({
      id: newId(),
      orgId: envRow.orgId,
      businessId: envRow.businessId,
      environmentId: envRow.id,
      month,
      path,
      pageVersion: ev.pageVersion ?? batch.siteVersion ?? "v1",
      viewportBucket: batch.viewportBucket,
      sectionId: (ev.sectionId ?? "").slice(0, 80),
      semanticTarget: (ev.semanticTarget ?? "").slice(0, 120),
      gridX: ev.gridX ?? 0,
      gridY: ev.gridY ?? 0,
      clicks: 1,
      frustrationClicks: frustration,
      nonInteractiveClicks: nonInteractive,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        ocpHeatmapBuckets.environmentId,
        ocpHeatmapBuckets.month,
        ocpHeatmapBuckets.path,
        ocpHeatmapBuckets.pageVersion,
        ocpHeatmapBuckets.viewportBucket,
        ocpHeatmapBuckets.sectionId,
        ocpHeatmapBuckets.semanticTarget,
        ocpHeatmapBuckets.gridX,
        ocpHeatmapBuckets.gridY,
      ],
      set: {
        clicks: sql`${ocpHeatmapBuckets.clicks} + 1`,
        frustrationClicks: sql`${ocpHeatmapBuckets.frustrationClicks} + ${frustration}`,
        nonInteractiveClicks: sql`${ocpHeatmapBuckets.nonInteractiveClicks} + ${nonInteractive}`,
        updatedAt: now,
      },
    });
}

/**
 * Deletes hot raw OCP event rows older than each environment's configured TTL
 * (default 30 days) while preserving compact aggregated daily/monthly rollups.
 */
export async function pruneExpiredOcpRawEvents(
  db: TavelleDb,
  now: Date = new Date(),
): Promise<number> {
  const envs = await db
    .select({ id: ocpEnvironments.id, retentionDays: ocpEnvironments.retentionDays })
    .from(ocpEnvironments)
    .all();

  let deletedTotal = 0;
  for (const envRow of envs) {
    const days = Math.max(7, Math.min(365, envRow.retentionDays || 30));
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    const removed = await db
      .delete(ocpEventsRaw)
      .where(
        and(
          eq(ocpEventsRaw.environmentId, envRow.id),
          lt(ocpEventsRaw.receivedAt, cutoff),
        ),
      )
      .returning({ id: ocpEventsRaw.id })
      .all();
    deletedTotal += removed.length;
  }
  return deletedTotal;
}
