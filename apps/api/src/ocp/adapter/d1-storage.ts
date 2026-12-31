import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import {
  businesses,
  clientNotes,
  ocpDailyAiAgentMetrics,
  ocpDailyCustomEvents,
  ocpDailyIntentMetrics,
  ocpDailyPageMetrics,
  ocpDailySectionMetrics,
  ocpDeployments,
  ocpEnvironments,
  ocpEventsRaw,
  ocpHandshakeReplays,
  ocpHeatmapBuckets,
  ocpLeadAttributions,
  ocpPackages,
  ocpSessions,
  opportunities,
  outreachMessages,
  websiteConnections,
  type TavelleDb,
} from "@tavelle/db";
import type { CapabilityKey, DeploymentEnv, EnvironmentKind, OcpEventAuthority, PlatformKind } from "@hyperlynx/ocp-contracts";
import {
  createAesGcmSecretManager,
  createOcpHost,
  type OcpCommercialOutcome,
  type OcpCommercialOutcomesAdapter,
  type OcpEnvironmentRecord,
  type OcpHost,
  type OcpLeadAttributionRecord,
  type OcpStorageAdapter,
} from "@hyperlynx/ocp-host";
import type { Env } from "../../env.js";
import { newId, newToken } from "../../lib/ids.js";
import { connectorEncryptionKey } from "../../modules/publishing/service.js";

function toEnvRecord(row: typeof ocpEnvironments.$inferSelect): OcpEnvironmentRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    businessId: row.businessId,
    appId: row.appId,
    name: row.name,
    kind: row.kind as EnvironmentKind,
    platform: row.platform as PlatformKind,
    environment: row.environment as DeploymentEnv,
    origin: row.origin,
    siteKey: row.siteKey,
    ingestKey: row.ingestKey ?? null,
    handshakeSecretCiphertext: row.handshakeSecretCiphertext ?? null,
    handshakeSecretPrefix: row.handshakeSecretPrefix ?? null,
    strictOrigin: row.strictOrigin !== false,
    connectionId: row.connectionId ?? null,
    appVersion: row.appVersion,
    sdkVersion: row.sdkVersion,
    protocolVersion: row.protocolVersion,
    capabilitiesJson: row.capabilitiesJson,
    privacyConfigJson: row.privacyConfigJson,
    manifestJson: row.manifestJson ?? null,
    retentionDays: row.retentionDays,
    status: row.status as "active" | "disabled",
    healthStatus: row.healthStatus as "pending" | "healthy" | "degraded" | "offline",
    lastHandshakeAt: row.lastHandshakeAt ?? null,
    lastEventAt: row.lastEventAt ?? null,
    lastError: row.lastError ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Cloudflare D1 / Drizzle implementation of `@hyperlynx/ocp-host`'s `OcpStorageAdapter`.
 */
export function createD1OcpStorageAdapter(db: TavelleDb): OcpStorageAdapter {
  return {
    async upsertPackages(packages, now) {
      for (const pkg of packages) {
        await db
          .insert(ocpPackages)
          .values({
            id: `pkg_${pkg.name.replace(/[^a-z0-9]+/gi, "_")}`,
            name: pkg.name,
            platform: pkg.platform,
            version: pkg.version,
            protocolVersion: pkg.protocolVersion,
            description: pkg.description,
            capabilitiesJson: JSON.stringify(pkg.capabilities),
            compatibilityJson: JSON.stringify(pkg.compatibility),
            docsPath: pkg.docsPath ?? null,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: ocpPackages.name,
            set: {
              version: pkg.version,
              protocolVersion: pkg.protocolVersion,
              description: pkg.description,
              capabilitiesJson: JSON.stringify(pkg.capabilities),
              compatibilityJson: JSON.stringify(pkg.compatibility),
              docsPath: pkg.docsPath ?? null,
              updatedAt: now,
            },
          });
      }
    },

    async listPackages() {
      const rows = await db.select().from(ocpPackages).orderBy(asc(ocpPackages.name)).all();
      return rows.map((p) => ({
        name: p.name,
        platform: p.platform as PlatformKind,
        version: p.version,
        protocolVersion: p.protocolVersion,
        description: p.description,
        capabilities: parseJsonArray<CapabilityKey>(p.capabilitiesJson),
        compatibility: (() => {
          try {
            return JSON.parse(p.compatibilityJson) as Record<string, string>;
          } catch {
            return {};
          }
        })(),
        ...(p.docsPath ? { docsPath: p.docsPath } : {}),
      }));
    },

    async listBusinessLabels(opts) {
      if (opts.scope === "platform" || !opts.orgId) {
        return db.select({ id: businesses.id, name: businesses.name }).from(businesses).all();
      }
      return db
        .select({ id: businesses.id, name: businesses.name })
        .from(businesses)
        .where(eq(businesses.orgId, opts.orgId))
        .all();
    },

    async listEnvironments(opts) {
      if (opts.scope === "business" && opts.orgId && opts.businessId) {
        const rows = await db
          .select()
          .from(ocpEnvironments)
          .where(
            and(
              eq(ocpEnvironments.orgId, opts.orgId),
              eq(ocpEnvironments.businessId, opts.businessId),
            ),
          )
          .orderBy(asc(ocpEnvironments.name), asc(ocpEnvironments.environment))
          .all();
        return rows.map(toEnvRecord);
      }
      if (opts.scope === "org" && opts.orgId) {
        const rows = await db
          .select()
          .from(ocpEnvironments)
          .where(eq(ocpEnvironments.orgId, opts.orgId))
          .orderBy(asc(ocpEnvironments.name))
          .all();
        return rows.map(toEnvRecord);
      }
      const rows = await db.select().from(ocpEnvironments).orderBy(asc(ocpEnvironments.name)).all();
      return rows.map(toEnvRecord);
    },

    async listActiveEnvironments() {
      const rows = await db
        .select()
        .from(ocpEnvironments)
        .where(eq(ocpEnvironments.status, "active"))
        .all();
      return rows.map(toEnvRecord);
    },

    async getEnvironmentById(scope, envId) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.id, envId),
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getEnvironmentByIngestKey(ingestKey) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(and(eq(ocpEnvironments.ingestKey, ingestKey), eq(ocpEnvironments.status, "active")))
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getEnvironmentBySiteKey(scope, siteKey) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
            eq(ocpEnvironments.siteKey, siteKey),
            eq(ocpEnvironments.status, "active"),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getFirstActiveEnvironment(scope) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
            eq(ocpEnvironments.status, "active"),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async getEnvironmentByAppEnv(scope, appId, environment) {
      const row = await db
        .select()
        .from(ocpEnvironments)
        .where(
          and(
            eq(ocpEnvironments.orgId, scope.orgId),
            eq(ocpEnvironments.businessId, scope.businessId),
            eq(ocpEnvironments.appId, appId),
            eq(ocpEnvironments.environment, environment),
          ),
        )
        .get();
      return row ? toEnvRecord(row) : null;
    },

    async insertEnvironment(record) {
      await db.insert(ocpEnvironments).values({
        id: record.id,
        orgId: record.orgId,
        businessId: record.businessId,
        appId: record.appId,
        name: record.name,
        kind: record.kind,
        platform: record.platform,
        environment: record.environment,
        origin: record.origin,
        siteKey: record.siteKey,
        ingestKey: record.ingestKey,
        handshakeSecretCiphertext: record.handshakeSecretCiphertext,
        handshakeSecretPrefix: record.handshakeSecretPrefix,
        strictOrigin: record.strictOrigin,
        connectionId: record.connectionId,
        appVersion: record.appVersion,
        sdkVersion: record.sdkVersion,
        protocolVersion: record.protocolVersion,
        capabilitiesJson: record.capabilitiesJson,
        privacyConfigJson: record.privacyConfigJson,
        manifestJson: record.manifestJson,
        retentionDays: record.retentionDays,
        status: record.status,
        healthStatus: record.healthStatus,
        lastHandshakeAt: record.lastHandshakeAt,
        lastEventAt: record.lastEventAt,
        lastError: record.lastError,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });
    },

    async updateEnvironment(envId, patch) {
      await db
        .update(ocpEnvironments)
        .set({
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
          ...(patch.platform !== undefined ? { platform: patch.platform } : {}),
          ...(patch.origin !== undefined ? { origin: patch.origin } : {}),
          ...(patch.ingestKey !== undefined ? { ingestKey: patch.ingestKey } : {}),
          ...(patch.handshakeSecretCiphertext !== undefined
            ? { handshakeSecretCiphertext: patch.handshakeSecretCiphertext }
            : {}),
          ...(patch.handshakeSecretPrefix !== undefined
            ? { handshakeSecretPrefix: patch.handshakeSecretPrefix }
            : {}),
          ...(patch.strictOrigin !== undefined ? { strictOrigin: patch.strictOrigin } : {}),
          ...(patch.connectionId !== undefined ? { connectionId: patch.connectionId } : {}),
          ...(patch.appVersion !== undefined ? { appVersion: patch.appVersion } : {}),
          ...(patch.sdkVersion !== undefined ? { sdkVersion: patch.sdkVersion } : {}),
          ...(patch.protocolVersion !== undefined ? { protocolVersion: patch.protocolVersion } : {}),
          ...(patch.capabilitiesJson !== undefined ? { capabilitiesJson: patch.capabilitiesJson } : {}),
          ...(patch.privacyConfigJson !== undefined ? { privacyConfigJson: patch.privacyConfigJson } : {}),
          ...(patch.manifestJson !== undefined ? { manifestJson: patch.manifestJson } : {}),
          ...(patch.retentionDays !== undefined ? { retentionDays: patch.retentionDays } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.healthStatus !== undefined ? { healthStatus: patch.healthStatus } : {}),
          ...(patch.lastHandshakeAt !== undefined ? { lastHandshakeAt: patch.lastHandshakeAt } : {}),
          ...(patch.lastEventAt !== undefined ? { lastEventAt: patch.lastEventAt } : {}),
          ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
          ...(patch.updatedAt !== undefined ? { updatedAt: patch.updatedAt } : {}),
        })
        .where(eq(ocpEnvironments.id, envId));
    },

    async purgeEnvironmentData(envId, scope, now) {
      await db.delete(ocpEventsRaw).where(eq(ocpEventsRaw.environmentId, envId));
      if (scope === "all") {
        await Promise.all([
          db.delete(ocpSessions).where(eq(ocpSessions.environmentId, envId)),
          db.delete(ocpDailyPageMetrics).where(eq(ocpDailyPageMetrics.environmentId, envId)),
          db.delete(ocpDailySectionMetrics).where(eq(ocpDailySectionMetrics.environmentId, envId)),
          db.delete(ocpHeatmapBuckets).where(eq(ocpHeatmapBuckets.environmentId, envId)),
          db.delete(ocpDailyAiAgentMetrics).where(eq(ocpDailyAiAgentMetrics.environmentId, envId)),
          db.delete(ocpDailyCustomEvents).where(eq(ocpDailyCustomEvents.environmentId, envId)),
          db.delete(ocpDailyIntentMetrics).where(eq(ocpDailyIntentMetrics.environmentId, envId)),
        ]);
        await db
          .update(ocpEnvironments)
          .set({
            lastEventAt: null,
            healthStatus: "pending",
            lastError: null,
            updatedAt: now,
          })
          .where(eq(ocpEnvironments.id, envId));
      }
    },

    async listActiveConnectorCredentials() {
      const rows = await db
        .select({
          id: websiteConnections.id,
          orgId: websiteConnections.orgId,
          businessId: websiteConnections.businessId,
          credentialCiphertext: websiteConnections.credentialCiphertext,
          status: websiteConnections.status,
        })
        .from(websiteConnections)
        .where(eq(websiteConnections.status, "active"))
        .all();
      return rows;
    },

    async reserveHandshakeReplay(record) {
      const inserted = await db
        .insert(ocpHandshakeReplays)
        .values({
          replayKey: record.replayKey,
          environmentId: record.environmentId,
          credentialScope: record.credentialScope,
          expiresAt: record.expiresAt,
          createdAt: record.createdAt,
        })
        .onConflictDoNothing()
        .returning({ replayKey: ocpHandshakeReplays.replayKey })
        .get();
      return Boolean(inserted);
    },

    async pruneExpiredHandshakeReplays(cutoff) {
      const removed = await db
        .delete(ocpHandshakeReplays)
        .where(lt(ocpHandshakeReplays.expiresAt, cutoff))
        .returning({ replayKey: ocpHandshakeReplays.replayKey })
        .all();
      return removed.length;
    },

    async getLatestDeployment(environmentId, opts) {
      const row = await db
        .select()
        .from(ocpDeployments)
        .where(
          opts?.appVersion
            ? and(
                eq(ocpDeployments.environmentId, environmentId),
                eq(ocpDeployments.appVersion, opts.appVersion),
              )
            : eq(ocpDeployments.environmentId, environmentId),
        )
        .orderBy(desc(ocpDeployments.deployedAt))
        .limit(1)
        .get();
      return row ?? null;
    },

    async listDeployments(scope, limit) {
      return db
        .select()
        .from(ocpDeployments)
        .where(
          and(
            eq(ocpDeployments.orgId, scope.orgId),
            eq(ocpDeployments.businessId, scope.businessId),
          ),
        )
        .orderBy(desc(ocpDeployments.deployedAt))
        .limit(limit)
        .all();
    },

    async insertDeployment(record) {
      await db.insert(ocpDeployments).values(record);
    },

    async insertRawEventIfAbsent(record) {
      const inserted = await db
        .insert(ocpEventsRaw)
        .values(record)
        .onConflictDoNothing()
        .returning({ id: ocpEventsRaw.id })
        .get();
      return Boolean(inserted);
    },

    async listRawErrors(scope, sinceDate) {
      const rows = await db
        .select()
        .from(ocpEventsRaw)
        .where(
          and(
            eq(ocpEventsRaw.orgId, scope.orgId),
            eq(ocpEventsRaw.businessId, scope.businessId),
            eq(ocpEventsRaw.eventType, "client_error"),
            gte(ocpEventsRaw.receivedAt, sinceDate),
          ),
        )
        .orderBy(desc(ocpEventsRaw.receivedAt))
        .all();
      return rows.map((r) => ({
        ...r,
        eventAuthority: r.eventAuthority as OcpEventAuthority,
      }));
    },

    async pruneExpiredRawEvents(environmentId, cutoff) {
      const removed = await db
        .delete(ocpEventsRaw)
        .where(
          and(
            eq(ocpEventsRaw.environmentId, environmentId),
            lt(ocpEventsRaw.receivedAt, cutoff),
          ),
        )
        .returning({ id: ocpEventsRaw.id })
        .all();
      return removed.length;
    },

    async getSession(environmentId, sessionKey) {
      const row = await db
        .select()
        .from(ocpSessions)
        .where(
          and(
            eq(ocpSessions.environmentId, environmentId),
            eq(ocpSessions.sessionKey, sessionKey),
          ),
        )
        .get();
      return row ?? null;
    },

    async insertSession(record) {
      await db.insert(ocpSessions).values(record);
    },

    async updateSession(sessionId, patch) {
      await db
        .update(ocpSessions)
        .set({
          ...(patch.exitPath !== undefined ? { exitPath: patch.exitPath } : {}),
          ...(patch.pageCount !== undefined ? { pageCount: patch.pageCount } : {}),
          ...(patch.pageSequenceJson !== undefined ? { pageSequenceJson: patch.pageSequenceJson } : {}),
          ...(patch.maxScrollPct !== undefined ? { maxScrollPct: patch.maxScrollPct } : {}),
          ...(patch.lastSectionId !== undefined ? { lastSectionId: patch.lastSectionId } : {}),
          ...(patch.intentCount !== undefined ? { intentCount: patch.intentCount } : {}),
          ...(patch.activeTimeMs !== undefined ? { activeTimeMs: patch.activeTimeMs } : {}),
          ...(patch.appVersion !== undefined ? { appVersion: patch.appVersion } : {}),
          ...(patch.experimentsJson !== undefined ? { experimentsJson: patch.experimentsJson } : {}),
          ...(patch.converted !== undefined ? { converted: patch.converted } : {}),
          ...(patch.lastSeenAt !== undefined ? { lastSeenAt: patch.lastSeenAt } : {}),
        })
        .where(eq(ocpSessions.id, sessionId));
    },

    async listSessions(scope, sinceDate, opts) {
      const conds = [
        eq(ocpSessions.orgId, scope.orgId),
        eq(ocpSessions.businessId, scope.businessId),
        gte(ocpSessions.startedAt, sinceDate),
      ];
      if (opts?.sourceChannel) conds.push(eq(ocpSessions.sourceChannel, opts.sourceChannel));
      const base = db.select().from(ocpSessions).where(and(...conds));
      return opts?.limit ? base.limit(opts.limit).all() : base.all();
    },

    async incrementDailyPageMetric(key, inc, now) {
      await db
        .insert(ocpDailyPageMetrics)
        .values({ ...key, ...inc, updatedAt: now })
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
    },

    async listDailyPageMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyPageMetrics)
        .where(
          and(
            eq(ocpDailyPageMetrics.orgId, scope.orgId),
            eq(ocpDailyPageMetrics.businessId, scope.businessId),
            gte(ocpDailyPageMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailySectionMetric(key, inc, now) {
      await db
        .insert(ocpDailySectionMetrics)
        .values({ ...key, ...inc, updatedAt: now })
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
    },

    async listDailySectionMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailySectionMetrics)
        .where(
          and(
            eq(ocpDailySectionMetrics.orgId, scope.orgId),
            eq(ocpDailySectionMetrics.businessId, scope.businessId),
            gte(ocpDailySectionMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyIntentMetric(key, now) {
      await db
        .insert(ocpDailyIntentMetrics)
        .values({ ...key, count: 1, updatedAt: now })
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
    },

    async listDailyIntentMetrics(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyIntentMetrics)
        .where(
          and(
            eq(ocpDailyIntentMetrics.orgId, scope.orgId),
            eq(ocpDailyIntentMetrics.businessId, scope.businessId),
            gte(ocpDailyIntentMetrics.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyCustomEvent(key, inc, maxDistinctPerDay, now) {
      const existing = await db
        .select({ id: ocpDailyCustomEvents.id })
        .from(ocpDailyCustomEvents)
        .where(
          and(
            eq(ocpDailyCustomEvents.environmentId, key.environmentId),
            eq(ocpDailyCustomEvents.day, key.day),
            eq(ocpDailyCustomEvents.eventName, key.eventName),
            eq(ocpDailyCustomEvents.path, key.path),
            eq(ocpDailyCustomEvents.deviceCategory, key.deviceCategory),
          ),
        )
        .get();
      if (existing) {
        await db
          .update(ocpDailyCustomEvents)
          .set({
            count: sql`${ocpDailyCustomEvents.count} + 1`,
            valueSum: sql`${ocpDailyCustomEvents.valueSum} + ${inc.valueInt}`,
            updatedAt: now,
          })
          .where(eq(ocpDailyCustomEvents.id, existing.id));
        return true;
      }

      const nameExists = await db
        .select({ id: ocpDailyCustomEvents.id })
        .from(ocpDailyCustomEvents)
        .where(
          and(
            eq(ocpDailyCustomEvents.environmentId, key.environmentId),
            eq(ocpDailyCustomEvents.day, key.day),
            eq(ocpDailyCustomEvents.eventName, key.eventName),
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
              eq(ocpDailyCustomEvents.environmentId, key.environmentId),
              eq(ocpDailyCustomEvents.day, key.day),
            ),
          )
          .get();
        if (Number(countRow?.cnt ?? 0) >= maxDistinctPerDay) return false;
      }

      await db
        .insert(ocpDailyCustomEvents)
        .values({
          ...key,
          count: 1,
          valueSum: inc.valueInt,
          propsSampleJson: inc.propsSampleJson,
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
            valueSum: sql`${ocpDailyCustomEvents.valueSum} + ${inc.valueInt}`,
            updatedAt: now,
          },
        });
      return true;
    },

    async listDailyCustomEvents(scope, sinceDay) {
      return db
        .select()
        .from(ocpDailyCustomEvents)
        .where(
          and(
            eq(ocpDailyCustomEvents.orgId, scope.orgId),
            eq(ocpDailyCustomEvents.businessId, scope.businessId),
            gte(ocpDailyCustomEvents.day, sinceDay),
          ),
        )
        .all();
    },

    async incrementDailyAiAgentMetric(key, inc, now) {
      await db
        .insert(ocpDailyAiAgentMetrics)
        .values({ ...key, hits: 1, jsHits: inc.jsHits, lastSeenAt: inc.occurredAt, updatedAt: now })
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
            jsHits: sql`${ocpDailyAiAgentMetrics.jsHits} + ${inc.jsHits}`,
            lastSeenAt: sql`CASE WHEN ${ocpDailyAiAgentMetrics.lastSeenAt} > ${inc.occurredAt.getTime()} THEN ${ocpDailyAiAgentMetrics.lastSeenAt} ELSE ${inc.occurredAt.getTime()} END`,
            updatedAt: now,
          },
        });
    },

    async listDailyAiAgentMetrics(scope, sinceDay, limit) {
      return db
        .select()
        .from(ocpDailyAiAgentMetrics)
        .where(
          and(
            eq(ocpDailyAiAgentMetrics.orgId, scope.orgId),
            eq(ocpDailyAiAgentMetrics.businessId, scope.businessId),
            gte(ocpDailyAiAgentMetrics.day, sinceDay),
          ),
        )
        .limit(limit)
        .all();
    },

    async incrementHeatmapBucket(key, inc, now) {
      await db
        .insert(ocpHeatmapBuckets)
        .values({
          ...key,
          clicks: 1,
          frustrationClicks: inc.frustration,
          nonInteractiveClicks: inc.nonInteractive,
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
            frustrationClicks: sql`${ocpHeatmapBuckets.frustrationClicks} + ${inc.frustration}`,
            nonInteractiveClicks: sql`${ocpHeatmapBuckets.nonInteractiveClicks} + ${inc.nonInteractive}`,
            updatedAt: now,
          },
        });
    },

    async listHeatmapBuckets(scope) {
      return db
        .select()
        .from(ocpHeatmapBuckets)
        .where(
          and(
            eq(ocpHeatmapBuckets.orgId, scope.orgId),
            eq(ocpHeatmapBuckets.businessId, scope.businessId),
          ),
        )
        .all();
    },

    async getLeadAttributionByExternalRef(scope, externalReference) {
      const row = await db
        .select()
        .from(ocpLeadAttributions)
        .where(
          and(
            eq(ocpLeadAttributions.orgId, scope.orgId),
            eq(ocpLeadAttributions.businessId, scope.businessId),
            eq(ocpLeadAttributions.externalReference, externalReference),
          ),
        )
        .get();
      return row ?? null;
    },

    async insertLeadAttribution(record) {
      await db.insert(ocpLeadAttributions).values(record);
    },

    async listLeadAttributions(scope, sinceDate) {
      return db
        .select()
        .from(ocpLeadAttributions)
        .where(
          and(
            eq(ocpLeadAttributions.orgId, scope.orgId),
            eq(ocpLeadAttributions.businessId, scope.businessId),
            gte(ocpLeadAttributions.submittedAt, sinceDate),
          ),
        )
        .orderBy(desc(ocpLeadAttributions.submittedAt))
        .all();
    },

    async anonymiseSubjectAttributions(scope, subjectId, now) {
      await db
        .update(ocpLeadAttributions)
        .set({ clientId: null, updatedAt: now })
        .where(
          and(
            eq(ocpLeadAttributions.orgId, scope.orgId),
            eq(ocpLeadAttributions.businessId, scope.businessId),
            eq(ocpLeadAttributions.clientId, subjectId),
          ),
        );
    },
  };
}

/**
 * Tavelle CRM implementation of `@hyperlynx/ocp-host`'s `OcpCommercialOutcomesAdapter`.
 * Joins OCP attributions with Tavelle opportunities, notes, outreach, and repair records.
 */
export function createTavelleOutcomesAdapter(db: TavelleDb): OcpCommercialOutcomesAdapter {
  return {
    async getOutcomes(scope, attributions: readonly OcpLeadAttributionRecord[]) {
      const result = new Map<string, OcpCommercialOutcome>();
      if (attributions.length === 0) return result;

      const [oppRows, noteRows, msgRows] = await Promise.all([
        db
          .select({
            id: opportunities.id,
            status: opportunities.status,
            valueCents: opportunities.valueCents,
          })
          .from(opportunities)
          .where(
            and(eq(opportunities.orgId, scope.orgId), eq(opportunities.businessId, scope.businessId)),
          )
          .all(),
        db
          .select({ clientId: clientNotes.clientId, createdAt: clientNotes.createdAt })
          .from(clientNotes)
          .where(
            and(eq(clientNotes.orgId, scope.orgId), eq(clientNotes.businessId, scope.businessId)),
          )
          .all(),
        db
          .select({ clientId: outreachMessages.clientId, createdAt: outreachMessages.createdAt })
          .from(outreachMessages)
          .where(
            and(
              eq(outreachMessages.orgId, scope.orgId),
              eq(outreachMessages.businessId, scope.businessId),
            ),
          )
          .all(),
      ]);

      const oppById = new Map(oppRows.map((o) => [o.id, o]));
      const responsesByClient = new Map<string, number[]>();
      for (const r of [...noteRows, ...msgRows]) {
        if (!r.clientId) continue;
        const list = responsesByClient.get(r.clientId) ?? [];
        list.push(r.createdAt.getTime());
        responsesByClient.set(r.clientId, list);
      }

      for (const attr of attributions) {
        const opp = attr.opportunityId ? oppById.get(attr.opportunityId) : undefined;
        const submittedMs = attr.submittedAt.getTime();
        const firstResp = attr.clientId
          ? (responsesByClient.get(attr.clientId) ?? [])
              .filter((ms) => ms >= submittedMs)
              .sort((x, y) => x - y)[0]
          : undefined;
        const responseMinutes =
          firstResp !== undefined ? Math.max(0, Math.round((firstResp - submittedMs) / 60_000)) : null;

        result.set(attr.id, {
          attributionId: attr.id,
          status: (opp?.status as "open" | "won" | "lost" | undefined) ?? null,
          valueCents: opp?.valueCents ?? 0,
          responseMinutes,
          linkedEntityCount: attr.repairRecordId ? 1 : 0,
        });
      }

      return result;
    },
  };
}

/** Creates a Tavelle-configured `@hyperlynx/ocp-host` instance backed by D1 and CRM outcomes. */
export function createTavelleOcpHost(db: TavelleDb, env?: Env): OcpHost {
  const keyMaterial = env ? connectorEncryptionKey(env) : "unconfigured-read-only-context";
  return createOcpHost({
    storage: createD1OcpStorageAdapter(db),
    secrets: createAesGcmSecretManager(keyMaterial),
    outcomes: createTavelleOutcomesAdapter(db),
    ids: { newId, newToken },
    journeyRoutes: {
      contentPrefixes: ["/repair/", "/work/", "/knowledge/", "/blog/", "/products/", "/solutions/"],
      conversionPaths: ["/book", "/contact", "/demo", "/quote"],
    },
  });
}
