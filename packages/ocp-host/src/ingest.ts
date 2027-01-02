import {
  OCP_PROTOCOL_VERSION,
  OCP_SUPPORTED_EVENT_SCHEMA_VERSIONS,
  OcpPublicEventBatchInputSchema,
  isReservedConversionCustomEventName,
  isSupportedEventSchemaVersion,
  resolveIntentCategory,
  type OcpEventAuthority,
  type OcpEventBatchInput,
  type OcpEventItem,
  type OcpPublicEventBatchInput,
  type OcpSourceChannel,
  type OcpStructuredError,
} from "@hyperlynx/ocp-contracts";
import {
  defaultOcpClock,
  defaultOcpIdGenerator,
  type OcpEdgeGeo,
  type OcpEnvironmentRecord,
  type OcpHostDeps,
} from "./adapters.js";
import {
  classifyAcquisition,
  isOriginAllowedForEnvironment,
  parseManifestIntents,
  sanitizeErrorMessage,
  sanitizeEventPath,
} from "./classify.js";

const DEFAULT_MAX_DISTINCT_CUSTOM_EVENTS_PER_DAY = 100;
const LATE_EVENT_THRESHOLD_MS = 5 * 60 * 1000;
const MAX_SESSION_SUMMARY_ITEMS = 40;

interface SessionEventsSummary {
  sections: string[];
  ctaImpressions: string[];
  ctaClicks: string[];
  navDestinations: string[];
  intents: string[];
  formStarts: string[];
  formAttempts: string[];
  mediaPlays: string[];
  customEvents: string[];
}

function emptySessionSummary(): SessionEventsSummary {
  return {
    sections: [],
    ctaImpressions: [],
    ctaClicks: [],
    navDestinations: [],
    intents: [],
    formStarts: [],
    formAttempts: [],
    mediaPlays: [],
    customEvents: [],
  };
}

function parseSessionSummary(raw: string | null | undefined): SessionEventsSummary {
  if (!raw) return emptySessionSummary();
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof SessionEventsSummary, unknown>>;
    const arr = (v: unknown) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === "string").slice(0, MAX_SESSION_SUMMARY_ITEMS)
        : [];
    return {
      sections: arr(parsed.sections),
      ctaImpressions: arr(parsed.ctaImpressions),
      ctaClicks: arr(parsed.ctaClicks),
      navDestinations: arr(parsed.navDestinations),
      intents: arr(parsed.intents),
      formStarts: arr(parsed.formStarts),
      formAttempts: arr(parsed.formAttempts),
      mediaPlays: arr(parsed.mediaPlays),
      customEvents: arr(parsed.customEvents),
    };
  } catch {
    return emptySessionSummary();
  }
}

function appendUniqueCapped(list: string[], value: string | null | undefined): void {
  if (!value) return;
  const clean = value.trim();
  if (!clean) return;
  if (list.includes(clean)) return;
  if (list.length < MAX_SESSION_SUMMARY_ITEMS) {
    list.push(clean);
  }
}

function updateSessionSummaryForEvent(summary: SessionEventsSummary, ev: OcpEventItem): boolean {
  let changed = false;
  const push = (key: keyof SessionEventsSummary, value: string | null | undefined) => {
    const before = summary[key].length;
    appendUniqueCapped(summary[key], value);
    if (summary[key].length !== before) changed = true;
  };
  if (ev.type === "section_engagement") {
    push("sections", ev.sectionId.slice(0, 80));
  } else if (ev.type === "cta_impression") {
    push("ctaImpressions", ev.targetId.slice(0, 120));
  } else if (ev.type === "interaction_click" && ev.isInteractive && ev.semanticTarget) {
    push("ctaClicks", ev.semanticTarget.slice(0, 120));
  } else if (ev.type === "navigation_click") {
    push("navDestinations", sanitizeEventPath(ev.destinationPath));
  } else if (ev.type === "conversion_intent") {
    push("intents", ev.intent.slice(0, 64));
  } else if (ev.type === "form_interaction") {
    if (ev.action === "start") push("formStarts", ev.formId.slice(0, 64));
    if (ev.action === "submit_attempt") push("formAttempts", ev.formId.slice(0, 64));
  } else if (ev.type === "media_progress" && ev.milestone === "play") {
    push("mediaPlays", ev.mediaId.slice(0, 80));
  } else if (ev.type === "custom_event") {
    push("customEvents", ev.name.slice(0, 64));
  }
  return changed;
}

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

function hasUnauthorisedPublicEvent(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const events = (body as { events?: unknown }).events;
  if (!Array.isArray(events)) return false;
  for (const item of events) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const ev = item as { type?: unknown; name?: unknown; intent?: unknown };
    if (ev.type === "conversion_confirmed") return true;
    if (
      ev.type === "custom_event" &&
      typeof ev.name === "string" &&
      isReservedConversionCustomEventName(ev.name)
    ) {
      return true;
    }
    if (
      ev.type === "conversion_intent" &&
      typeof ev.intent === "string" &&
      isReservedConversionCustomEventName(ev.intent)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates an untrusted public event batch (`ocp_pub_*` write-only endpoint).
 * Strictly enforces event authority (HLX-SEC-010) and schema version compatibility.
 */
export function validatePublicEventBatch(
  body: unknown,
):
  | { ok: true; data: OcpPublicEventBatchInput }
  | { ok: false; status: 400; body: OcpStructuredError } {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const rawSchemaVersion = (body as { schemaVersion?: unknown }).schemaVersion;
    if (typeof rawSchemaVersion === "string" && !isSupportedEventSchemaVersion(rawSchemaVersion)) {
      return {
        ok: false,
        status: 400,
        body: {
          ok: false,
          error: "unsupported_schema_version",
          message: `Unsupported OCP event schema version "${rawSchemaVersion}".`,
          protocolVersion: OCP_PROTOCOL_VERSION,
          supportedProtocolVersions: [...OCP_SUPPORTED_EVENT_SCHEMA_VERSIONS],
        },
      };
    }
  }

  if (hasUnauthorisedPublicEvent(body)) {
    return {
      ok: false,
      status: 400,
      body: {
        ok: false,
        error: "unauthorised_event_type",
        message:
          "Authoritative conversion events cannot be submitted via a public write-only ingest key.",
        protocolVersion: OCP_PROTOCOL_VERSION,
      },
    };
  }

  const parsed = OcpPublicEventBatchInputSchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      body: {
        ok: false,
        error: "invalid_body",
        message: parsed.error.issues[0]?.message ?? "Invalid event batch.",
        protocolVersion: OCP_PROTOCOL_VERSION,
      },
    };
  }

  return { ok: true, data: parsed.data };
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
  if (ev.type === "cta_impression") {
    return {
      ...ev,
      path: cleanPath,
      targetId: sanitizeErrorMessage(ev.targetId).slice(0, 120),
      label: ev.label ? sanitizeErrorMessage(ev.label).slice(0, 120) : ev.label,
    };
  }
  if (ev.type === "navigation_click") {
    return {
      ...ev,
      path: cleanPath,
      destinationPath: sanitizeEventPath(ev.destinationPath),
      targetId: ev.targetId ? sanitizeErrorMessage(ev.targetId).slice(0, 120) : ev.targetId,
      label: ev.label ? sanitizeErrorMessage(ev.label).slice(0, 120) : ev.label,
    };
  }
  return { ...ev, path: cleanPath };
}

export interface IngestBatchResult {
  ok: true;
  accepted: number;
  deduplicated: number;
  dropped?: number;
  dropReason?: string;
}

interface NormalizedEdgeGeo {
  countryCode: string;
  regionCode: string;
  regionName: string;
  city: string;
  postalCode: string;
}

function sanitizeEdgeGeo(raw?: OcpEdgeGeo | null): NormalizedEdgeGeo | null {
  if (!raw) return null;
  const countryCode = (raw.countryCode ?? "").trim().toUpperCase().slice(0, 8);
  const regionCode = (raw.regionCode ?? "").trim().toUpperCase().slice(0, 16);
  const regionName = (raw.regionName ?? "").trim().slice(0, 80);
  const city = (raw.city ?? "").trim().slice(0, 80);
  const postalCode = (raw.postalCode ?? "").trim().slice(0, 20);
  if (!countryCode && !regionCode && !regionName && !city) return null;
  return {
    countryCode: countryCode || "UNKNOWN",
    regionCode,
    regionName,
    city,
    postalCode,
  };
}

/**
 * Ingests an OCP event batch idempotently through the host storage adapter.
 * Enforces origin guards, event authority boundaries, PII redaction, and
 * generic daily/monthly rollups.
 */
export async function ingestOcpEventBatch(
  deps: OcpHostDeps,
  envRow: OcpEnvironmentRecord,
  batch: OcpEventBatchInput,
  originHost?: string | null,
  opts?: { authority?: OcpEventAuthority; edgeGeo?: OcpEdgeGeo | null },
): Promise<IngestBatchResult> {
  const clock = deps.clock ?? defaultOcpClock;
  const ids = deps.ids ?? defaultOcpIdGenerator;
  const maxCustomPerDay =
    deps.maxDistinctCustomEventsPerDay ?? DEFAULT_MAX_DISTINCT_CUSTOM_EVENTS_PER_DAY;
  const authority: OcpEventAuthority = opts?.authority ?? "browser_observed";
  const edgeGeo = sanitizeEdgeGeo(opts?.edgeGeo);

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

  const now = clock.now();
  const manifestIntents = parseManifestIntents(envRow.manifestJson);
  let accepted = 0;
  let deduplicated = 0;
  let dropped = 0;

  let sessionRow = null as Awaited<ReturnType<typeof deps.storage.getSession>>;
  let sessionLoaded = false;
  let resolvedDeploymentId: string | null = batch.deploymentId?.trim() || null;
  let deploymentLookedUp = Boolean(resolvedDeploymentId);

  for (const ev of batch.events) {
    // Defense in depth (HLX-SEC-010).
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
    const isLate = now.getTime() - occurredAt.getTime() > LATE_EVENT_THRESHOLD_MS;
    const sanitizedEvent = sanitizeEventForStorage(ev, path);

    const inserted = await deps.storage.insertRawEventIfAbsent({
      id: ids.newId(),
      orgId: envRow.orgId,
      businessId: envRow.businessId,
      environmentId: envRow.id,
      eventId: ev.eventId,
      sessionKey: batch.sessionId,
      eventType: ev.type,
      eventAuthority: authority,
      path,
      payloadJson: JSON.stringify(sanitizedEvent),
      isLate,
      occurredAt,
      receivedAt: now,
    });

    if (!inserted) {
      deduplicated += 1;
      continue;
    }
    accepted += 1;

    if (sanitizedEvent.type === "ai_agent_hit") {
      await deps.storage.incrementDailyAiAgentMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day: dayKey(occurredAt),
          path,
          agentName: sanitizedEvent.agentName,
          agentOperator: sanitizedEvent.agentOperator,
          agentClass: sanitizedEvent.agentClass,
          detectionMethod: sanitizedEvent.detectionMethod,
          confidence: sanitizedEvent.confidence,
        },
        { jsHits: sanitizedEvent.isJsRuntime ? 1 : 0, occurredAt },
        now,
      );
      continue;
    }

    if (!sessionLoaded) {
      sessionLoaded = true;
      sessionRow = await deps.storage.getSession(envRow.id, batch.sessionId);
    }

    if (!sessionRow && (ev.type === "web_vital" || ev.type === "session_end")) {
      continue;
    }

    if (!deploymentLookedUp) {
      deploymentLookedUp = true;
      if (batch.siteVersion && batch.siteVersion !== "local") {
        const matchedDeploy = await deps.storage.getLatestDeployment(envRow.id, {
          appVersion: batch.siteVersion,
        });
        resolvedDeploymentId = matchedDeploy?.id ?? null;
      }
    }

    const acq =
      ev.type === "pageview"
        ? classifyAcquisition({ referrer: ev.referrer, originHost, utm: ev.utm })
        : {
            referrerHost: sessionRow?.referrerHost ?? "direct",
            sourceChannel: (sessionRow?.sourceChannel ?? "direct") as OcpSourceChannel,
          };

    const isNewSession = !sessionRow;
    if (!sessionRow) {
      const summary = emptySessionSummary();
      updateSessionSummaryForEvent(summary, sanitizedEvent);
      const newSession = {
        id: ids.newId(),
        orgId: envRow.orgId,
        businessId: envRow.businessId,
        environmentId: envRow.id,
        sessionKey: batch.sessionId,
        entryPath: path,
        exitPath: path,
        pageCount: ev.type === "pageview" ? 1 : 0,
        pageSequenceJson: JSON.stringify([path]),
        referrerHost: acq.referrerHost,
        sourceChannel: acq.sourceChannel,
        utmSource: ev.type === "pageview" ? ev.utm?.source ?? null : null,
        utmMedium: ev.type === "pageview" ? ev.utm?.medium ?? null : null,
        utmCampaign: ev.type === "pageview" ? ev.utm?.campaign ?? null : null,
        deviceCategory: batch.deviceCategory,
        browserFamily: batch.browserFamily ?? null,
        viewportBucket: batch.viewportBucket,
        countryCode: edgeGeo?.countryCode ?? null,
        regionCode: edgeGeo?.regionCode || null,
        regionName: edgeGeo?.regionName || null,
        city: edgeGeo?.city || null,
        postalCode: edgeGeo?.postalCode || null,
        maxScrollPct: 0,
        lastSectionId: null,
        intentCount: 0,
        activeTimeMs: 0,
        appVersion: batch.siteVersion && batch.siteVersion !== "local" ? batch.siteVersion : null,
        deploymentId: resolvedDeploymentId,
        eventsSummaryJson: JSON.stringify(summary),
        experimentsJson: batch.experiments ? JSON.stringify(batch.experiments) : null,
        converted: authority === "host_confirmed" && ev.type === "conversion_confirmed",
        startedAt: occurredAt,
        lastSeenAt: occurredAt,
      };
      await deps.storage.insertSession(newSession);
      sessionRow = newSession;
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
      const nextDeploymentId = sessionRow.deploymentId ?? resolvedDeploymentId;
      const summary = parseSessionSummary(sessionRow.eventsSummaryJson);
      const summaryChanged = updateSessionSummaryForEvent(summary, sanitizedEvent);
      const nextEventsSummaryJson = summaryChanged
        ? JSON.stringify(summary)
        : (sessionRow.eventsSummaryJson ?? JSON.stringify(summary));
      const nextExperimentsJson =
        sessionRow.experimentsJson ?? (batch.experiments ? JSON.stringify(batch.experiments) : null);
      const nextConverted =
        sessionRow.converted ||
        (authority === "host_confirmed" && ev.type === "conversion_confirmed");

      const patch = {
        exitPath: path,
        pageCount: nextPageCount,
        pageSequenceJson: JSON.stringify(seq),
        countryCode: sessionRow.countryCode || edgeGeo?.countryCode || null,
        regionCode: sessionRow.regionCode || edgeGeo?.regionCode || null,
        regionName: sessionRow.regionName || edgeGeo?.regionName || null,
        city: sessionRow.city || edgeGeo?.city || null,
        postalCode: sessionRow.postalCode || edgeGeo?.postalCode || null,
        maxScrollPct: nextMaxScroll,
        lastSectionId: nextLastSection,
        intentCount: nextIntentCount,
        activeTimeMs: nextActiveTimeMs,
        appVersion: nextAppVersion,
        deploymentId: nextDeploymentId,
        eventsSummaryJson: nextEventsSummaryJson,
        experimentsJson: nextExperimentsJson,
        converted: nextConverted,
        lastSeenAt: occurredAt,
      };
      await deps.storage.updateSession(sessionRow.id, patch);
      sessionRow = { ...sessionRow, ...patch };
    }

    const day = dayKey(occurredAt);
    const channel = sessionRow.sourceChannel || acq.sourceChannel;
    const device = batch.deviceCategory;
    const isConfirmedConversion =
      authority === "host_confirmed" && sanitizedEvent.type === "conversion_confirmed";

    await deps.storage.incrementDailyPageMetric(
      {
        id: ids.newId(),
        orgId: envRow.orgId,
        businessId: envRow.businessId,
        environmentId: envRow.id,
        day,
        path,
        deviceCategory: device,
        sourceChannel: channel,
      },
      {
        pageviews: sanitizedEvent.type === "pageview" ? 1 : 0,
        sessions: isNewSession ? 1 : 0,
        entries: isNewSession && sanitizedEvent.type === "pageview" ? 1 : 0,
        exits: sanitizedEvent.type === "session_end" ? 1 : 0,
        scroll25: sanitizedEvent.type === "scroll_milestone" && sanitizedEvent.depthPct === 25 ? 1 : 0,
        scroll50: sanitizedEvent.type === "scroll_milestone" && sanitizedEvent.depthPct === 50 ? 1 : 0,
        scroll75: sanitizedEvent.type === "scroll_milestone" && sanitizedEvent.depthPct === 75 ? 1 : 0,
        scroll100: sanitizedEvent.type === "scroll_milestone" && sanitizedEvent.depthPct === 100 ? 1 : 0,
        maxScrollSum: sanitizedEvent.type === "session_end" ? sanitizedEvent.maxScrollPct : 0,
        callClicks: sanitizedEvent.type === "conversion_intent" && sanitizedEvent.intent === "call_click" ? 1 : 0,
        whatsappClicks: sanitizedEvent.type === "conversion_intent" && sanitizedEvent.intent === "whatsapp_click" ? 1 : 0,
        bookingClicks: sanitizedEvent.type === "conversion_intent" && sanitizedEvent.intent === "booking_click" ? 1 : 0,
        formStarts: sanitizedEvent.type === "conversion_intent" && sanitizedEvent.intent === "form_start" ? 1 : 0,
        enquiries:
          isConfirmedConversion &&
          (sanitizedEvent.kind === "enquiry_submitted" || sanitizedEvent.kind === "lead_created")
            ? 1
            : 0,
        bookings:
          isConfirmedConversion &&
          (sanitizedEvent.kind === "booking_submitted" ||
            sanitizedEvent.kind === "confirmed_booking" ||
            sanitizedEvent.kind === "conversion_completed" ||
            sanitizedEvent.kind === "deal_won")
            ? 1
            : 0,
        lcpSumMs: sanitizedEvent.type === "web_vital" && sanitizedEvent.metric === "LCP" ? Math.round(sanitizedEvent.value) : 0,
        lcpCount: sanitizedEvent.type === "web_vital" && sanitizedEvent.metric === "LCP" ? 1 : 0,
        inpSumMs: sanitizedEvent.type === "web_vital" && sanitizedEvent.metric === "INP" ? Math.round(sanitizedEvent.value) : 0,
        inpCount: sanitizedEvent.type === "web_vital" && sanitizedEvent.metric === "INP" ? 1 : 0,
        clsSumMilli: sanitizedEvent.type === "web_vital" && sanitizedEvent.metric === "CLS" ? Math.round(sanitizedEvent.value * 1000) : 0,
        clsCount: sanitizedEvent.type === "web_vital" && sanitizedEvent.metric === "CLS" ? 1 : 0,
        jsErrors:
          sanitizedEvent.type === "client_error" &&
          (sanitizedEvent.errorKind === "js_error" || sanitizedEvent.errorKind === "unhandled_rejection")
            ? 1
            : 0,
        failedRequests:
          sanitizedEvent.type === "client_error" &&
          (sanitizedEvent.errorKind === "failed_request" || sanitizedEvent.errorKind === "nav_error")
            ? 1
            : 0,
      },
      now,
    );

    const geoForRollup: NormalizedEdgeGeo | null =
      edgeGeo ??
      (sessionRow.countryCode
        ? {
            countryCode: sessionRow.countryCode,
            regionCode: sessionRow.regionCode ?? "",
            regionName: sessionRow.regionName ?? "",
            city: sessionRow.city ?? "",
            postalCode: sessionRow.postalCode ?? "",
          }
        : null);
    if (geoForRollup && deps.storage.incrementDailyGeoMetric) {
      const geoSessions = isNewSession ? 1 : 0;
      const geoPageviews = sanitizedEvent.type === "pageview" ? 1 : 0;
      const geoIntents = sanitizedEvent.type === "conversion_intent" ? 1 : 0;
      const geoConversions = isConfirmedConversion ? 1 : 0;
      if (geoSessions || geoPageviews || geoIntents || geoConversions) {
        await deps.storage.incrementDailyGeoMetric({
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          countryCode: geoForRollup.countryCode,
          regionCode: geoForRollup.regionCode,
          regionName: geoForRollup.regionName,
          city: geoForRollup.city,
          postalCode: geoForRollup.postalCode,
          sessions: geoSessions,
          pageviews: geoPageviews,
          intentClicks: geoIntents,
          conversions: geoConversions,
          updatedAt: now,
        });
      }
    }

    if (sanitizedEvent.type === "conversion_intent") {
      const category = resolveIntentCategory(
        sanitizedEvent.intent,
        manifestIntents,
        sanitizedEvent.intentCategory,
      );
      await deps.storage.incrementDailyIntentMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          intentCategory: category.slice(0, 40),
          intentName: sanitizedEvent.intent.slice(0, 64),
          path,
          deviceCategory: device,
        },
        now,
      );
    }

    if (isConfirmedConversion && sanitizedEvent.type === "conversion_confirmed") {
      await deps.storage.incrementDailyIntentMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          intentCategory: "conversion_event",
          intentName: (sanitizedEvent.conversionName ?? sanitizedEvent.kind).slice(0, 64),
          path,
          deviceCategory: device,
        },
        now,
      );
    }

    if (sanitizedEvent.type === "section_engagement") {
      await deps.storage.incrementDailySectionMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          path,
          sectionId: sanitizedEvent.sectionId.slice(0, 80),
          deviceCategory: device,
        },
        {
          impressions: 1,
          activeViewMsSum: sanitizedEvent.activeViewMs,
          exitsAfter: sanitizedEvent.exitedAfter ? 1 : 0,
          ctaClicks: 0,
        },
        now,
      );
    }

    if (sanitizedEvent.type === "cta_impression") {
      await deps.storage.incrementDailyCtaMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          targetId: sanitizedEvent.targetId.slice(0, 120),
          sectionId: (sanitizedEvent.sectionId ?? "").slice(0, 80),
          intent: (sanitizedEvent.intent ?? "").slice(0, 64),
          path,
          deviceCategory: device,
        },
        { impressions: 1, clicks: 0 },
        now,
      );
    }

    if (sanitizedEvent.type === "navigation_click") {
      await deps.storage.incrementDailyNavigationMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          fromPath: path,
          toPath: sanitizeEventPath(sanitizedEvent.destinationPath),
          navRegion: sanitizedEvent.navRegion ?? "inline",
          label: (sanitizedEvent.label ?? "").slice(0, 120),
          deviceCategory: device,
        },
        now,
      );
    }

    if (sanitizedEvent.type === "form_interaction") {
      await deps.storage.incrementDailyFormMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          formId: sanitizedEvent.formId.slice(0, 64),
          path,
          deviceCategory: device,
        },
        {
          starts: sanitizedEvent.action === "start" ? 1 : 0,
          submitAttempts: sanitizedEvent.action === "submit_attempt" ? 1 : 0,
          validationErrors: sanitizedEvent.action === "validation_error" ? 1 : 0,
          abandons: sanitizedEvent.action === "abandon" ? 1 : 0,
          lastFocusedField: sanitizedEvent.lastFocusedField ?? null,
          errorFields: sanitizedEvent.errorFields ?? [],
        },
        now,
      );
    }

    if (sanitizedEvent.type === "interaction_click") {
      if (sanitizedEvent.isInteractive && sanitizedEvent.semanticTarget) {
        await deps.storage.incrementDailyCtaMetric(
          {
            id: ids.newId(),
            orgId: envRow.orgId,
            businessId: envRow.businessId,
            environmentId: envRow.id,
            day,
            targetId: sanitizedEvent.semanticTarget.slice(0, 120),
            sectionId: (sanitizedEvent.sectionId ?? "").slice(0, 80),
            intent: "",
            path,
            deviceCategory: device,
          },
          { impressions: 0, clicks: 1 },
          now,
        );
      }
      if (sanitizedEvent.sectionId) {
        await deps.storage.incrementDailySectionMetric(
          {
            id: ids.newId(),
            orgId: envRow.orgId,
            businessId: envRow.businessId,
            environmentId: envRow.id,
            day,
            path,
            sectionId: sanitizedEvent.sectionId.slice(0, 80),
            deviceCategory: device,
          },
          {
            impressions: 0,
            activeViewMsSum: 0,
            exitsAfter: 0,
            ctaClicks: sanitizedEvent.isInteractive ? 1 : 0,
          },
          now,
        );
      }
      if (sanitizedEvent.gridX !== undefined && sanitizedEvent.gridY !== undefined) {
        await deps.storage.incrementHeatmapBucket(
          {
            id: ids.newId(),
            orgId: envRow.orgId,
            businessId: envRow.businessId,
            environmentId: envRow.id,
            month: monthKey(occurredAt),
            path,
            pageVersion: sanitizedEvent.pageVersion ?? batch.siteVersion ?? "v1",
            viewportBucket: batch.viewportBucket,
            sectionId: (sanitizedEvent.sectionId ?? "").slice(0, 80),
            semanticTarget: (sanitizedEvent.semanticTarget ?? "").slice(0, 120),
            gridX: sanitizedEvent.gridX,
            gridY: sanitizedEvent.gridY,
          },
          {
            frustration: sanitizedEvent.frustration ? 1 : 0,
            nonInteractive: sanitizedEvent.isInteractive ? 0 : 1,
          },
          now,
        );
      }
    }

    if (sanitizedEvent.type === "custom_event") {
      const ok = await deps.storage.incrementDailyCustomEvent(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          eventName: sanitizedEvent.name.slice(0, 64),
          category: (sanitizedEvent.category ?? "general").slice(0, 40),
          path,
          deviceCategory: device,
        },
        {
          valueInt: sanitizedEvent.value !== undefined ? Math.round(sanitizedEvent.value) : 0,
          propsSampleJson: sanitizedEvent.props ? JSON.stringify(sanitizedEvent.props) : null,
        },
        maxCustomPerDay,
        now,
      );
      if (!ok) dropped += 1;
    }

    if (sanitizedEvent.type === "media_progress") {
      await deps.storage.incrementDailyMediaMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          mediaId: sanitizedEvent.mediaId.slice(0, 80),
          sectionId: (sanitizedEvent.sectionId ?? "").slice(0, 80),
          path,
          deviceCategory: device,
        },
        {
          plays: sanitizedEvent.milestone === "play" ? 1 : 0,
          progress25: sanitizedEvent.milestone === 25 ? 1 : 0,
          progress50: sanitizedEvent.milestone === 50 ? 1 : 0,
          progress75: sanitizedEvent.milestone === 75 ? 1 : 0,
          progress100: sanitizedEvent.milestone === 100 ? 1 : 0,
        },
        now,
      );
      await deps.storage.incrementDailyIntentMetric(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          intentCategory: "media_engagement",
          intentName: `media_${sanitizedEvent.milestone}`,
          path,
          deviceCategory: device,
        },
        now,
      );
      const ok = await deps.storage.incrementDailyCustomEvent(
        {
          id: ids.newId(),
          orgId: envRow.orgId,
          businessId: envRow.businessId,
          environmentId: envRow.id,
          day,
          eventName: `media:${sanitizedEvent.mediaId.slice(0, 48)}:${sanitizedEvent.milestone}`,
          category: "media",
          path,
          deviceCategory: device,
        },
        {
          valueInt: 0,
          propsSampleJson: JSON.stringify({
            mediaId: sanitizedEvent.mediaId,
            milestone: String(sanitizedEvent.milestone),
          }),
        },
        maxCustomPerDay,
        now,
      );
      if (!ok) dropped += 1;
    }
  }

  if (accepted > 0) {
    const cleanVersion =
      batch.siteVersion && batch.siteVersion !== "local" ? batch.siteVersion : undefined;
    await deps.storage.updateEnvironment(envRow.id, {
      lastEventAt: now,
      healthStatus: "healthy",
      ...(cleanVersion ? { appVersion: cleanVersion } : {}),
      updatedAt: now,
    });
  }

  return { ok: true, accepted, deduplicated, ...(dropped > 0 ? { dropped } : {}) };
}

/**
 * Deletes hot raw OCP event rows older than each environment's configured TTL
 * while preserving compact aggregated daily/monthly rollups.
 */
export async function pruneExpiredOcpRawEvents(
  deps: OcpHostDeps,
  now?: Date,
): Promise<number> {
  const refNow = now ?? (deps.clock ?? defaultOcpClock).now();
  const envs = await deps.storage.listEnvironments({ scope: "platform" });
  let deletedTotal = 0;
  for (const envRow of envs) {
    const days = Math.max(7, Math.min(365, envRow.retentionDays || 30));
    const cutoff = new Date(refNow.getTime() - days * 86_400_000);
    deletedTotal += await deps.storage.pruneExpiredRawEvents(envRow.id, cutoff);
  }
  return deletedTotal;
}
