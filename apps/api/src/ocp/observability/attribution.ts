import { and, desc, eq } from "drizzle-orm";
import {
  ocpDeployments,
  ocpEnvironments,
  ocpLeadAttributions,
  ocpSessions,
  type TavelleDb,
} from "@tavelle/db";
import type { LeadCreateInput } from "@tavelle/contracts";
import { OCP_EVENT_SCHEMA_VERSION } from "@hyperlynx/ocp-contracts";
import { newId } from "../../lib/ids.js";
import { classifyAcquisition, sanitizeEventPath } from "../ingest/classify.js";
import { ingestOcpEventBatch } from "../ingest/service.js";

export type RecordLeadAttributionInput = {
  orgId: string;
  businessId: string;
  clientId: string;
  opportunityId?: string | null;
  repairRecordId?: string | null;
  externalReference?: string | null;
  leadKind?: LeadCreateInput["leadKind"];
  referrer?: string | null;
  landingPage?: string | null;
  submittedAt?: string | null;
  ocpAttribution?: LeadCreateInput["ocpAttribution"];
};

function sanitizeEventId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 56);
  return `lead_${cleaned || newId().slice(0, 20)}`.slice(0, 64);
}

function parseExperiments(raw: string | null | undefined): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    let count = 0;
    for (const [k, v] of Object.entries(parsed)) {
      if (count >= 8) break;
      if (typeof k === "string" && typeof v === "string" && k.trim() && v.trim()) {
        out[k.trim().slice(0, 40)] = v.trim().slice(0, 40);
        count += 1;
      }
    }
    return count > 0 ? out : null;
  } catch {
    return null;
  }
}

/**
 * Records an explicit, non-fingerprinted attribution link between an inbound
 * website lead/booking and the pseudonymous OCP session, experiments, release
 * version, and touched content slugs.
 * Also emits an authoritative `host_confirmed` `conversion_confirmed` event so
 * confirmed leads are strictly separated from untrusted browser clicks.
 *
 * Honest-null policy: missing entryPath / conversionPath remain `null` and are
 * never defaulted to vertical-specific paths such as `/book`.
 */
export async function recordLeadAttribution(
  db: TavelleDb,
  input: RecordLeadAttributionInput,
): Promise<{ recorded: boolean; id: string | null }> {
  const now = new Date();
  const submittedMs = input.submittedAt ? Date.parse(input.submittedAt) : NaN;
  const submittedAt = Number.isNaN(submittedMs) ? now : new Date(submittedMs);

  // Idempotency guard when an external reference is supplied.
  if (input.externalReference) {
    const existing = await db
      .select({ id: ocpLeadAttributions.id })
      .from(ocpLeadAttributions)
      .where(
        and(
          eq(ocpLeadAttributions.orgId, input.orgId),
          eq(ocpLeadAttributions.businessId, input.businessId),
          eq(ocpLeadAttributions.externalReference, input.externalReference),
        ),
      )
      .get();
    if (existing) {
      return { recorded: false, id: existing.id };
    }
  }

  const attr = input.ocpAttribution ?? null;

  // Resolve matching active OCP environment for this business.
  let envRow: typeof ocpEnvironments.$inferSelect | undefined;
  if (attr?.websiteKey) {
    envRow = await db
      .select()
      .from(ocpEnvironments)
      .where(
        and(
          eq(ocpEnvironments.orgId, input.orgId),
          eq(ocpEnvironments.businessId, input.businessId),
          eq(ocpEnvironments.siteKey, attr.websiteKey),
          eq(ocpEnvironments.status, "active"),
        ),
      )
      .get();
  }
  if (!envRow) {
    envRow = await db
      .select()
      .from(ocpEnvironments)
      .where(
        and(
          eq(ocpEnvironments.orgId, input.orgId),
          eq(ocpEnvironments.businessId, input.businessId),
          eq(ocpEnvironments.status, "active"),
        ),
      )
      .get();
  }

  // If the session exists in OCP, fill in any missing entry/referrer/UTM/experiment fields from it.
  let sessionRow: typeof ocpSessions.$inferSelect | undefined;
  if (envRow && attr?.sessionId) {
    sessionRow = await db
      .select()
      .from(ocpSessions)
      .where(
        and(
          eq(ocpSessions.environmentId, envRow.id),
          eq(ocpSessions.sessionKey, attr.sessionId),
        ),
      )
      .get();
  }

  const utmSource = attr?.utm?.source ?? sessionRow?.utmSource ?? undefined;
  const utmMedium = attr?.utm?.medium ?? sessionRow?.utmMedium ?? undefined;
  const utmCampaign = attr?.utm?.campaign ?? sessionRow?.utmCampaign ?? undefined;

  const rawRefForClassify =
    attr?.referrerHost && attr.referrerHost !== "direct"
      ? attr.referrerHost === "unknown"
        ? "opaque"
        : attr.referrerHost.includes("://")
          ? attr.referrerHost
          : `https://${attr.referrerHost}`
      : sessionRow?.referrerHost && sessionRow.referrerHost !== "direct"
        ? sessionRow.referrerHost === "unknown"
          ? "opaque"
          : `https://${sessionRow.referrerHost}`
        : input.referrer ?? null;

  const acq = classifyAcquisition({
    referrer: rawRefForClassify,
    utm:
      utmSource || utmMedium || utmCampaign
        ? { source: utmSource, medium: utmMedium, campaign: utmCampaign }
        : null,
  });

  const entryPath = attr?.entryPath
    ? sanitizeEventPath(attr.entryPath)
    : sessionRow?.entryPath ?? (input.landingPage ? sanitizeEventPath(input.landingPage) : null);
  const conversionPath = attr?.conversionPath
    ? sanitizeEventPath(attr.conversionPath)
    : input.landingPage
      ? sanitizeEventPath(input.landingPage)
      : null;

  const experiments =
    attr?.experiments && Object.keys(attr.experiments).length > 0
      ? attr.experiments
      : parseExperiments(sessionRow?.experimentsJson);
  const experimentsJson = experiments ? JSON.stringify(experiments) : null;

  const appVersion =
    attr?.appVersion ?? sessionRow?.appVersion ?? envRow?.appVersion ?? null;

  let deploymentId: string | null = attr?.deploymentId ?? null;
  if (!deploymentId && envRow) {
    if (appVersion) {
      const matchedDeploy = await db
        .select({ id: ocpDeployments.id })
        .from(ocpDeployments)
        .where(
          and(
            eq(ocpDeployments.environmentId, envRow.id),
            eq(ocpDeployments.appVersion, appVersion),
          ),
        )
        .orderBy(desc(ocpDeployments.deployedAt))
        .limit(1)
        .get();
      deploymentId = matchedDeploy?.id ?? null;
    }
    if (!deploymentId) {
      const latestDeploy = await db
        .select({ id: ocpDeployments.id })
        .from(ocpDeployments)
        .where(eq(ocpDeployments.environmentId, envRow.id))
        .orderBy(desc(ocpDeployments.deployedAt))
        .limit(1)
        .get();
      deploymentId = latestDeploy?.id ?? null;
    }
  }

  const touchedSlugs = (attr?.touchedContentSlugs ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);

  const id = newId();
  await db.insert(ocpLeadAttributions).values({
    id,
    orgId: input.orgId,
    businessId: input.businessId,
    environmentId: envRow?.id ?? null,
    clientId: input.clientId,
    opportunityId: input.opportunityId ?? null,
    repairRecordId: input.repairRecordId ?? null,
    externalReference: input.externalReference ?? null,
    sessionKey: attr?.sessionId ?? null,
    entryPath,
    conversionPath,
    referrerHost: sessionRow?.referrerHost ?? acq.referrerHost,
    sourceChannel: sessionRow?.sourceChannel ?? acq.sourceChannel,
    utmSource: utmSource ?? null,
    utmMedium: utmMedium ?? null,
    utmCampaign: utmCampaign ?? null,
    experimentsJson,
    appVersion,
    deploymentId,
    touchedContentSlugsJson: JSON.stringify(touchedSlugs),
    submittedAt,
    createdAt: now,
    updatedAt: now,
  });

  // Mark matching session converted and record authoritative host-confirmed conversion event.
  if (envRow) {
    if (sessionRow) {
      await db
        .update(ocpSessions)
        .set({
          converted: true,
          experimentsJson: sessionRow.experimentsJson ?? experimentsJson,
          appVersion: sessionRow.appVersion ?? appVersion,
          lastSeenAt: now,
        })
        .where(eq(ocpSessions.id, sessionRow.id));
    }

    const conversionKind: "enquiry_submitted" | "booking_submitted" | "confirmed_booking" =
      input.leadKind === "confirmed_booking"
        ? "confirmed_booking"
        : input.leadKind === "booking_request"
          ? "booking_submitted"
          : "enquiry_submitted";

    const safeSessionId =
      attr?.sessionId && /^[a-zA-Z0-9_-]{8,64}$/.test(attr.sessionId)
        ? attr.sessionId
        : `srv_${input.clientId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}`;

    await ingestOcpEventBatch(
      db,
      envRow,
      {
        schemaVersion: OCP_EVENT_SCHEMA_VERSION,
        sessionId: safeSessionId,
        siteVersion: appVersion ?? undefined,
        deviceCategory:
          (sessionRow?.deviceCategory as "mobile" | "tablet" | "desktop" | "unknown") ?? "unknown",
        browserFamily: sessionRow?.browserFamily ?? undefined,
        viewportBucket: (sessionRow?.viewportBucket as "xs" | "sm" | "md" | "lg" | "xl") ?? "md",
        experiments: experiments ?? undefined,
        authority: "host_confirmed",
        sentAt: now.toISOString(),
        events: [
          {
            eventId: sanitizeEventId(input.externalReference ?? input.clientId),
            occurredAt: submittedAt.toISOString(),
            type: "conversion_confirmed",
            path: conversionPath ?? entryPath ?? "/_unattributed",
            kind: conversionKind,
            reference: input.externalReference ?? null,
            authority: "host_confirmed",
          },
        ],
      },
      null,
      { authority: "host_confirmed" },
    );
  }

  return { recorded: true, id };
}

/**
 * Unlinks personal CRM identity from stored attribution rows upon customer erasure
 * while preserving anonymous aggregate acquisition counts.
 */
export async function anonymiseClientAttribution(
  db: TavelleDb,
  scope: { orgId: string; businessId: string },
  clientId: string,
): Promise<void> {
  await db
    .update(ocpLeadAttributions)
    .set({ clientId: null, updatedAt: new Date() })
    .where(
      and(
        eq(ocpLeadAttributions.orgId, scope.orgId),
        eq(ocpLeadAttributions.businessId, scope.businessId),
        eq(ocpLeadAttributions.clientId, clientId),
      ),
    );
}
