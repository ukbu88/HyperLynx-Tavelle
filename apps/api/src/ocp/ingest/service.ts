import { and, eq, lt, sql } from "drizzle-orm";
import {
  ocpDailyAiAgentMetrics,
  ocpDailyCustomEvents,
  ocpDailyIntentMetrics,
  ocpDailyPageMetrics,
  ocpDailySectionMetrics,
  ocpEnvironments,
  ocpEventsRaw,
  ocpHeatmapBuckets,
  ocpSessions,
  type TavelleDb,
} from "@tavelle/db";
import {
  isReservedConversionCustomEventName,
  resolveIntentCategory,
  type OcpEventAuthority,
  type OcpEventBatchInput,
  type OcpEventItem,
  type OcpIntentDeclaration,
} from "@hyperlynx/ocp-contracts";
import { newId } from "../../lib/ids.js";
import {
  classifyAcquisition,
  isOriginAllowedForEnvironment,
  sanitizeErrorMessage,
  sanitizeEventPath,
} from "./classify.js";

const MAX_DISTINCT_CUSTOM_EVENTS_PER_DAY = 100;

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
  dropped?: number;
  dropReason?: string;
};

/**
 * Ingests a validated OCP event batch idempotently:
 * 1. Guards production environments against localhost / mismatched origins.
 * 2. Deduplicates each event against `ocp_events_raw(environment_id, event_id)`.
 * 3. Scrubs PII and incrementally updates pseudonymous `ocp_sessions`, daily page/section/
 *    custom-event rollups, and monthly aggregated heatmap grid buckets.
 */
function parseManifestIntents(manifestJson: string | null | undefined): OcpIntentDeclaration[] {
  if (!manifestJson) return [];
  try {
    const parsed = JSON.parse(manifestJson) as { intents?: unknown };
    if (!Array.isArray(parsed?.intents)) return [];
    return parsed.intents.filter(
      (i): i is OcpIntentDeclaration =>
        Boolean(i && typeof i === "object" && typeof (i as OcpIntentDeclaration).id === "string" && typeof (i as OcpIntentDeclaration).category === "string"),
    );
  } catch {
    return [];
  }
}

export async function ingestOcpEventBatch(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  batch: OcpEventBatchInput,
  originHost?: string | null,
  opts?: { authority?: OcpEventAuthority },
): Promise<IngestBatchResult> {
  const authority: OcpEventAuthority = opts?.authority ?? "browser_observed";
  const allEventsAreAiAgents =
    batch.events.length > 0 && batch.events.every((e) => e.type === "ai_agent_hit");
  if (
    authority !== "host_confirmed" &&
    !isOriginAllowedForEnvironment(envRow, originHost, {
      allEventsAreAiAgents,
      batchEnvironment: batch.environment,
    })
  ) {
    return {
      ok: true,
      accepted: 0,
      deduplicated: 0,
      dropped: batch.events.length,
      dropReason: "origin_mismatch",
    };
  }

  const now = new Date();
  const manifestIntents = parseManifestIntents(envRow.manifestJson);
  let accepted = 0;
  let deduplicated = 0;
  let dropped = 0;

  // Load or initialize session lazily only when a human/non-agent event is processed.
  let sessionRow: typeof ocpSessions.$inferSelect | undefined;
  let sessionLoaded = false;

  for (const ev of batch.events) {
    // Defense in depth (HLX-SEC-010): never accept authoritative outcomes without host_confirmed authority.
    if (ev.type === "conversion_confirmed" && authority !== "host_confirmed") {
      dropped += 1;
      continue;
    }
    if (
      ev.type === "custom_event" &&
      authority !== "host_confirmed" &&
      isReservedConversionCustomEventName(ev.name)
    ) {
      dropped += 1;
      continue;
    }
    if (
      ev.type === "conversion_intent" &&
      authority !== "host_confirmed" &&
      isReservedConversionCustomEventName(ev.intent)
    ) {
      dropped += 1;
      continue;
    }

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
        eventAuthority: authority,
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

    if (!sessionRow && (ev.type === "web_vital" || ev.type === "session_end")) {
      continue;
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
        activeTimeMs: 0,
        appVersion: batch.siteVersion && batch.siteVersion !== "local" ? batch.siteVersion : null,
        experimentsJson: batch.experiments ? JSON.stringify(batch.experiments) : null,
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
      const nextActiveTimeMs =
        ev.type === "session_end" && ev.activeTimeMs !== undefined
          ? Math.max(sessionRow.activeTimeMs ?? 0, ev.activeTimeMs)
          : ev.type === "section_engagement"
            ? Math.max(sessionRow.activeTimeMs ?? 0, (sessionRow.activeTimeMs ?? 0) + ev.activeViewMs)
            : (sessionRow.activeTimeMs ?? 0);
      const nextAppVersion =
        sessionRow.appVersion ??
        (batch.siteVersion && batch.siteVersion !== "local" ? batch.siteVersion : null);
      const nextExperimentsJson =
        sessionRow.experimentsJson ?? (batch.experiments ? JSON.stringify(batch.experiments) : null);
      const nextConverted =
        sessionRow.converted ||
        (authority === "host_confirmed" && ev.type === "conversion_confirmed");

      await db
        .update(ocpSessions)
        .set({
          exitPath: path,
          pageCount: nextPageCount,
          pageSequenceJson: JSON.stringify(seq),
          maxScrollPct: nextMaxScroll,
          lastSectionId: nextLastSection,
          intentCount: nextIntentCount,
          activeTimeMs: nextActiveTimeMs,
          appVersion: nextAppVersion,
          experimentsJson: nextExperimentsJson,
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
        activeTimeMs: nextActiveTimeMs,
        appVersion: nextAppVersion,
        experimentsJson: nextExperimentsJson,
        converted: nextConverted,
        lastSeenAt: occurredAt,
      };
    }

    const day = dayKey(occurredAt);
    const channel = sessionRow?.sourceChannel ?? acq.sourceChannel;
    const device = batch.deviceCategory;

    await upsertDailyPageMetric(
      db,
      envRow,
      day,
      path,
      device,
      channel,
      sanitizedEvent,
      isNewSession,
      authority,
      now,
    );

    if (sanitizedEvent.type === "conversion_intent") {
      const category = resolveIntentCategory(
        sanitizedEvent.intent,
        manifestIntents,
        sanitizedEvent.intentCategory,
      );
      await upsertDailyIntentMetric(
        db,
        envRow,
        day,
        category,
        sanitizedEvent.intent,
        path,
        device,
        now,
      );
    }

    if (sanitizedEvent.type === "conversion_confirmed" && authority === "host_confirmed") {
      await upsertDailyIntentMetric(
        db,
        envRow,
        day,
        "conversion_event",
        sanitizedEvent.conversionName ?? sanitizedEvent.kind,
        path,
        device,
        now,
      );
    }

    if (sanitizedEvent.type === "section_engagement") {
      await upsertDailySectionMetric(db, envRow, day, path, sanitizedEvent.sectionId, device, {
        impressions: 1,
        activeViewMsSum: sanitizedEvent.activeViewMs,
        exitsAfter: sanitizedEvent.exitedAfter ? 1 : 0,
        ctaClicks: 0,
      }, now);
    }

    if (sanitizedEvent.type === "interaction_click") {
      if (sanitizedEvent.sectionId) {
        await upsertDailySectionMetric(db, envRow, day, path, sanitizedEvent.sectionId, device, {
          impressions: 0,
          activeViewMsSum: 0,
          exitsAfter: 0,
          ctaClicks: sanitizedEvent.isInteractive ? 1 : 0,
        }, now);
      }
      if (sanitizedEvent.gridX !== undefined && sanitizedEvent.gridY !== undefined) {
        await upsertHeatmapBucket(db, envRow, monthKey(occurredAt), path, sanitizedEvent, batch, now);
      }
    }

    if (sanitizedEvent.type === "custom_event") {
      const ok = await upsertDailyCustomEvent(
        db,
        envRow,
        day,
        sanitizedEvent.name,
        sanitizedEvent.category ?? "general",
        path,
        device,
        sanitizedEvent.value !== undefined ? Math.round(sanitizedEvent.value) : 0,
        sanitizedEvent.props ?? null,
        now,
      );
      if (!ok) dropped += 1;
    }

    if (sanitizedEvent.type === "media_progress") {
      await upsertDailyIntentMetric(
        db,
        envRow,
        day,
        "media_engagement",
        `media_${sanitizedEvent.milestone}`,
        path,
        device,
        now,
      );
      const ok = await upsertDailyCustomEvent(
        db,
        envRow,
        day,
        `media:${sanitizedEvent.mediaId.slice(0, 48)}:${sanitizedEvent.milestone}`,
        "media",
        path,
        device,
        0,
        { mediaId: sanitizedEvent.mediaId, milestone: String(sanitizedEvent.milestone) },
        now,
      );
      if (!ok) dropped += 1;
    }
  }

  if (accepted > 0) {
    const cleanVersion =
      batch.siteVersion && batch.siteVersion !== "local" ? batch.siteVersion : undefined;
    await db
      .update(ocpEnvironments)
      .set({
        lastEventAt: now,
        healthStatus: "healthy",
        ...(cleanVersion ? { appVersion: cleanVersion } : {}),
        updatedAt: now,
      })
      .where(eq(ocpEnvironments.id, envRow.id));
  }

  return { ok: true, accepted, deduplicated, ...(dropped > 0 ? { dropped } : {}) };
}

function sanitizeProps(
  props: Record<string, string | number | boolean> | undefined,
): Record<string, string | number | boolean> | undefined {
  if (!props) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(props).slice(0, 12)) {
    out[k] = typeof v === "string" ? sanitizeErrorMessage(v).slice(0, 80) : v;
  }
  return out;
}

function sanitizeEventForStorage(ev: OcpEventItem, cleanPath: string): OcpEventItem {
  if (ev.type === "client_error") {
    return { ...ev, path: cleanPath, message: sanitizeErrorMessage(ev.message) };
  }
  if (ev.type === "interaction_click") {
    return {
      ...ev,
      path: cleanPath,
      label: ev.label ? sanitizeErrorMessage(ev.label).slice(0, 120) : ev.label,
      semanticTarget: ev.semanticTarget
        ? sanitizeErrorMessage(ev.semanticTarget).slice(0, 120)
        : ev.semanticTarget,
    };
  }
  if (ev.type === "conversion_intent") {
    return {
      ...ev,
      path: cleanPath,
      label: ev.label ? sanitizeErrorMessage(ev.label).slice(0, 120) : ev.label,
    };
  }
  if (ev.type === "custom_event") {
    return {
      ...ev,
      path: cleanPath,
      category: ev.category ? sanitizeErrorMessage(ev.category).slice(0, 40) : undefined,
      props: sanitizeProps(ev.props),
    };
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

async function upsertDailyCustomEvent(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  day: string,
  eventName: string,
  category: string,
  path: string,
  deviceCategory: string,
  valueInt: number,
  propsSample: Record<string, string | number | boolean> | null,
  now: Date,
): Promise<boolean> {
  const existing = await db
    .select({ id: ocpDailyCustomEvents.id })
    .from(ocpDailyCustomEvents)
    .where(
      and(
        eq(ocpDailyCustomEvents.environmentId, envRow.id),
        eq(ocpDailyCustomEvents.day, day),
        eq(ocpDailyCustomEvents.eventName, eventName),
        eq(ocpDailyCustomEvents.path, path),
        eq(ocpDailyCustomEvents.deviceCategory, deviceCategory),
      ),
    )
    .get();

  if (existing) {
    await db
      .update(ocpDailyCustomEvents)
      .set({
        count: sql`${ocpDailyCustomEvents.count} + 1`,
        valueSum: sql`${ocpDailyCustomEvents.valueSum} + ${valueInt}`,
        updatedAt: now,
      })
      .where(eq(ocpDailyCustomEvents.id, existing.id));
    return true;
  }

  // Enforce per-(environment, day) distinct event_name cardinality cap.
  const nameExists = await db
    .select({ id: ocpDailyCustomEvents.id })
    .from(ocpDailyCustomEvents)
    .where(
      and(
        eq(ocpDailyCustomEvents.environmentId, envRow.id),
        eq(ocpDailyCustomEvents.day, day),
        eq(ocpDailyCustomEvents.eventName, eventName),
      ),
    )
    .limit(1)
    .get();

  if (!nameExists) {
    const countRow = await db
      .select({ cnt: sql<number>`count(distinct ${ocpDailyCustomEvents.eventName})` })
      .from(ocpDailyCustomEvents)
      .where(
        and(
          eq(ocpDailyCustomEvents.environmentId, envRow.id),
          eq(ocpDailyCustomEvents.day, day),
        ),
      )
      .get();
    if (Number(countRow?.cnt ?? 0) >= MAX_DISTINCT_CUSTOM_EVENTS_PER_DAY) {
      return false;
    }
  }

  await db
    .insert(ocpDailyCustomEvents)
    .values({
      id: newId(),
      orgId: envRow.orgId,
      businessId: envRow.businessId,
      environmentId: envRow.id,
      day,
      eventName: eventName.slice(0, 64),
      category: category.slice(0, 40),
      path,
      deviceCategory,
      count: 1,
      valueSum: valueInt,
      propsSampleJson: propsSample ? JSON.stringify(propsSample) : null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        ocpDailyCustomEvents.environmentId,
        ocpDailyCustomEvents.day,
        ocpDailyCustomEvents.eventName,
        ocpDailyCustomEvents.path,
        ocpDailyCustomEvents.deviceCategory,
      ],
      set: {
        count: sql`${ocpDailyCustomEvents.count} + 1`,
        valueSum: sql`${ocpDailyCustomEvents.valueSum} + ${valueInt}`,
        updatedAt: now,
      },
    });
  return true;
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

async function upsertDailyIntentMetric(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect,
  day: string,
  intentCategory: string,
  intentName: string,
  path: string,
  deviceCategory: string,
  now: Date,
) {
  await db
    .insert(ocpDailyIntentMetrics)
    .values({
      id: newId(),
      orgId: envRow.orgId,
      businessId: envRow.businessId,
      environmentId: envRow.id,
      day,
      intentCategory: intentCategory.slice(0, 40),
      intentName: intentName.slice(0, 64),
      path,
      deviceCategory,
      count: 1,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        ocpDailyIntentMetrics.environmentId,
        ocpDailyIntentMetrics.day,
        ocpDailyIntentMetrics.intentCategory,
        ocpDailyIntentMetrics.intentName,
        ocpDailyIntentMetrics.path,
        ocpDailyIntentMetrics.deviceCategory,
      ],
      set: {
        count: sql`${ocpDailyIntentMetrics.count} + 1`,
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
  authority: OcpEventAuthority,
  now: Date,
) {
  const isConfirmedConversion =
    authority === "host_confirmed" && ev.type === "conversion_confirmed";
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
    enquiries:
      isConfirmedConversion &&
      (ev.kind === "enquiry_submitted" || ev.kind === "lead_created")
        ? 1
        : 0,
    bookings:
      isConfirmedConversion &&
      (ev.kind === "booking_submitted" ||
        ev.kind === "confirmed_booking" ||
        ev.kind === "conversion_completed" ||
        ev.kind === "deal_won")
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
