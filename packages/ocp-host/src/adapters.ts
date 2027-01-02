import type {
  DeploymentEnv,
  EnvironmentKind,
  HyperlynxPackageManifest,
  OcpCausalStrength,
  OcpDecisionStatus,
  OcpEvaluationMethodology,
  OcpEvaluationVerdict,
  OcpEventAuthority,
  OcpExecutionMode,
  OcpExperimentStatus,
  OcpGovernedActionType,
  OcpInvestigationStatus,
  OcpKnowledgeEpistemicStatus,
  OcpKnowledgeScope,
  OcpMonitoringCadence,
  OcpMonitoringJobStatus,
  OcpProviderMode,
  OcpResearchSourceItem,
  OcpResearchTopic,
  OcpSignalCategory,
  OcpSignalDirection,
  OcpSignalLifecycleStatus,
  OcpSignalScopeKind,
  OcpSignalSeverity,
  OcpSystem1Assessment,
  OcpSystem1Classification,
  OcpSystem1Input,
  OcpSystem2OutcomeKind,
  OcpSystem2Result,
  PlatformKind,
} from "@hyperlynx/ocp-contracts";

export interface OcpTenantScope {
  orgId: string;
  businessId: string;
}

export interface OcpClock {
  now(): Date;
}

export const defaultOcpClock: OcpClock = {
  now: () => new Date(),
};

export interface OcpIdGenerator {
  newId(): string;
  newToken(bytes?: number): string;
}

export const defaultOcpIdGenerator: OcpIdGenerator = {
  newId: () => crypto.randomUUID(),
  newToken: (bytes = 20) => {
    const buf = crypto.getRandomValues(new Uint8Array(bytes));
    return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
  },
};

export interface OcpSecretManager {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

export interface OcpBackgroundScheduler {
  schedule(work: Promise<unknown>): void;
}

export interface OcpNotificationEvent {
  kind: string;
  scope: OcpTenantScope;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface OcpNotificationAdapter {
  notify(event: OcpNotificationEvent): Promise<void>;
}

export interface OcpAuthPolicy {
  canReadFinance?: boolean;
  includeIdentifiers?: boolean;
  allowedBusinessIds?: readonly string[] | null;
}

export interface OcpJourneyRouteConfig {
  /** Path prefixes considered content/service exploration (e.g. ["/work/", "/knowledge/", "/products/"]). */
  contentPrefixes?: readonly string[];
  /** Paths considered conversion-page visits (e.g. ["/contact", "/book", "/demo"]). */
  conversionPaths?: readonly string[];
}

export const DEFAULT_JOURNEY_ROUTE_CONFIG: Required<OcpJourneyRouteConfig> = {
  contentPrefixes: ["/products/", "/solutions/", "/work/", "/knowledge/", "/blog/", "/case-studies/"],
  conversionPaths: ["/contact", "/demo", "/book", "/quote", "/signup"],
};

/* ——— Storage Records (DB-agnostic) ——— */

export interface OcpEnvironmentRecord {
  id: string;
  orgId: string;
  businessId: string;
  appId: string;
  name: string;
  kind: EnvironmentKind;
  platform: PlatformKind;
  environment: DeploymentEnv;
  origin: string;
  siteKey: string;
  ingestKey: string | null;
  handshakeSecretCiphertext: string | null;
  handshakeSecretPrefix: string | null;
  strictOrigin: boolean;
  connectionId: string | null;
  appVersion: string;
  sdkVersion: string;
  protocolVersion: string;
  capabilitiesJson: string;
  privacyConfigJson: string;
  manifestJson: string | null;
  retentionDays: number;
  status: "active" | "disabled";
  healthStatus: "pending" | "healthy" | "degraded" | "offline";
  lastHandshakeAt: Date | null;
  lastEventAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpConnectorCredentialRecord {
  id: string;
  orgId: string;
  businessId: string;
  credentialCiphertext: string;
  status: string;
}

export interface OcpHandshakeReplayRecord {
  replayKey: string;
  environmentId: string | null;
  credentialScope: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface OcpDeploymentRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  appVersion: string;
  sdkVersion: string;
  gitSha: string | null;
  manifestHash: string | null;
  blueprintId?: string | null;
  blueprintHash?: string | null;
  source: string;
  deployedAt: Date;
}

export interface OcpRawEventRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  eventId: string;
  sessionKey: string;
  eventType: string;
  eventAuthority: OcpEventAuthority;
  path: string;
  payloadJson: string;
  isLate?: boolean;
  occurredAt: Date;
  receivedAt: Date;
}

export interface OcpEdgeGeo {
  countryCode?: string | null;
  regionCode?: string | null;
  regionName?: string | null;
  city?: string | null;
  postalCode?: string | null;
}

export interface OcpDailyGeoMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  countryCode: string;
  regionCode: string;
  regionName: string;
  city: string;
  postalCode: string;
  sessions: number;
  pageviews: number;
  intentClicks: number;
  conversions: number;
  updatedAt: Date;
}

export interface OcpDailyGeoMetricDelta {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  countryCode: string;
  regionCode: string;
  regionName: string;
  city: string;
  postalCode: string;
  sessions: number;
  pageviews: number;
  intentClicks: number;
  conversions: number;
  updatedAt: Date;
}

export interface OcpSessionRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  sessionKey: string;
  entryPath: string;
  exitPath: string;
  pageCount: number;
  pageSequenceJson: string;
  referrerHost: string;
  sourceChannel: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  deviceCategory: string;
  browserFamily: string | null;
  viewportBucket: string;
  countryCode?: string | null;
  regionCode?: string | null;
  regionName?: string | null;
  city?: string | null;
  postalCode?: string | null;
  maxScrollPct: number;
  lastSectionId: string | null;
  intentCount: number;
  activeTimeMs: number;
  appVersion: string | null;
  deploymentId?: string | null;
  eventsSummaryJson?: string | null;
  experimentsJson: string | null;
  converted: boolean;
  startedAt: Date;
  lastSeenAt: Date;
}

export interface OcpDailyPageMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  path: string;
  deviceCategory: string;
  sourceChannel: string;
  pageviews: number;
  sessions: number;
  entries: number;
  exits: number;
  scroll25: number;
  scroll50: number;
  scroll75: number;
  scroll100: number;
  maxScrollSum: number;
  callClicks: number;
  whatsappClicks: number;
  bookingClicks: number;
  formStarts: number;
  enquiries: number;
  bookings: number;
  lcpSumMs: number;
  lcpCount: number;
  inpSumMs: number;
  inpCount: number;
  clsSumMilli: number;
  clsCount: number;
  jsErrors: number;
  failedRequests: number;
  updatedAt: Date;
}

export interface OcpDailyPageMetricIncrement {
  pageviews: number;
  sessions: number;
  entries: number;
  exits: number;
  scroll25: number;
  scroll50: number;
  scroll75: number;
  scroll100: number;
  maxScrollSum: number;
  callClicks: number;
  whatsappClicks: number;
  bookingClicks: number;
  formStarts: number;
  enquiries: number;
  bookings: number;
  lcpSumMs: number;
  lcpCount: number;
  inpSumMs: number;
  inpCount: number;
  clsSumMilli: number;
  clsCount: number;
  jsErrors: number;
  failedRequests: number;
}

export interface OcpDailySectionMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  path: string;
  sectionId: string;
  deviceCategory: string;
  impressions: number;
  activeViewMsSum: number;
  exitsAfter: number;
  ctaClicks: number;
  updatedAt: Date;
}

export interface OcpDailyIntentMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  intentCategory: string;
  intentName: string;
  path: string;
  deviceCategory: string;
  count: number;
  updatedAt: Date;
}

export interface OcpDailyCustomEventRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  eventName: string;
  category: string;
  path: string;
  deviceCategory: string;
  count: number;
  valueSum: number;
  propsSampleJson: string | null;
  updatedAt: Date;
}

export interface OcpDailyAiAgentMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  path: string;
  agentName: string;
  agentOperator: string;
  agentClass: string;
  detectionMethod: string;
  confidence: string;
  hits: number;
  jsHits: number;
  lastSeenAt: Date;
  updatedAt: Date;
}

export interface OcpHeatmapBucketRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  month: string;
  path: string;
  pageVersion: string;
  viewportBucket: string;
  sectionId: string;
  semanticTarget: string;
  gridX: number;
  gridY: number;
  clicks: number;
  frustrationClicks: number;
  nonInteractiveClicks: number;
  updatedAt: Date;
}

export interface OcpLeadAttributionRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string | null;
  clientId: string | null;
  opportunityId: string | null;
  repairRecordId: string | null;
  externalReference: string | null;
  sessionKey: string | null;
  entryPath: string | null;
  conversionPath: string | null;
  referrerHost: string;
  sourceChannel: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  experimentsJson: string | null;
  appVersion: string | null;
  deploymentId: string | null;
  touchedContentSlugsJson: string;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpBlueprintRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  appId: string;
  appVersion: string;
  gitSha: string | null;
  schemaVersion: string;
  contentHash: string;
  blueprintJson: string;
  summaryJson: string;
  pageCount: number;
  sectionCount: number;
  interactionCount: number;
  funnelCount: number;
  createdAt: Date;
}

export interface OcpDailyFormMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  formId: string;
  path: string;
  deviceCategory: string;
  starts: number;
  submitAttempts: number;
  validationErrors: number;
  abandons: number;
  lastFocusedFieldsJson: string;
  errorFieldsJson: string;
  updatedAt: Date;
}

export interface OcpDailyFormMetricIncrement {
  starts: number;
  submitAttempts: number;
  validationErrors: number;
  abandons: number;
  lastFocusedField?: string | null;
  errorFields?: readonly string[];
}

export interface OcpDailyCtaMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  targetId: string;
  sectionId: string;
  intent: string;
  path: string;
  deviceCategory: string;
  impressions: number;
  clicks: number;
  updatedAt: Date;
}

export interface OcpDailyMediaMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  mediaId: string;
  sectionId: string;
  path: string;
  deviceCategory: string;
  plays: number;
  progress25: number;
  progress50: number;
  progress75: number;
  progress100: number;
  updatedAt: Date;
}

export interface OcpDailyNavigationMetricRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  day: string;
  fromPath: string;
  toPath: string;
  navRegion: string;
  label: string;
  deviceCategory: string;
  clicks: number;
  updatedAt: Date;
}

export interface OcpBusinessContextRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string;
  contextJson: string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpCommercialOutcome {
  attributionId: string;
  status: "open" | "won" | "lost" | null;
  valueCents: number | null;
  responseMinutes: number | null;
  linkedEntityCount?: number;
  qualified?: boolean;
  opportunityId?: string | null;
  pipelineName?: string | null;
  stageName?: string | null;
  confirmedBooking?: boolean;
  wonCustomer?: boolean;
}

export interface OcpCommercialOutcomesAdapter {
  getOutcomes(
    scope: OcpTenantScope,
    attributions: readonly OcpLeadAttributionRecord[],
  ): Promise<Map<string, OcpCommercialOutcome>>;
}

export interface OcpStorageAdapter {
  // Packages & workspace labels
  upsertPackages(packages: readonly HyperlynxPackageManifest[], now: Date): Promise<void>;
  listPackages(): Promise<HyperlynxPackageManifest[]>;
  listBusinessLabels(opts: { scope: "platform" | "org"; orgId?: string }): Promise<Array<{ id: string; name: string }>>;

  // Environments
  listEnvironments(opts: { scope: "platform" | "org" | "business"; orgId?: string; businessId?: string }): Promise<OcpEnvironmentRecord[]>;
  listActiveEnvironments(): Promise<OcpEnvironmentRecord[]>;
  getEnvironmentById(scope: OcpTenantScope, envId: string): Promise<OcpEnvironmentRecord | null>;
  getEnvironmentByIngestKey(ingestKey: string): Promise<OcpEnvironmentRecord | null>;
  getEnvironmentBySiteKey(scope: OcpTenantScope, siteKey: string): Promise<OcpEnvironmentRecord | null>;
  getFirstActiveEnvironment(scope: OcpTenantScope): Promise<OcpEnvironmentRecord | null>;
  getEnvironmentByAppEnv(scope: OcpTenantScope, appId: string, environment: DeploymentEnv): Promise<OcpEnvironmentRecord | null>;
  insertEnvironment(record: OcpEnvironmentRecord): Promise<void>;
  updateEnvironment(envId: string, patch: Partial<OcpEnvironmentRecord>): Promise<void>;
  purgeEnvironmentData(envId: string, scope: "all" | "raw", now: Date): Promise<void>;

  // Optional legacy connector credentials
  listActiveConnectorCredentials(): Promise<OcpConnectorCredentialRecord[]>;

  // Atomic handshake replay ledger
  reserveHandshakeReplay(record: OcpHandshakeReplayRecord): Promise<boolean>;
  pruneExpiredHandshakeReplays(cutoff: Date): Promise<number>;

  // Deployments
  getLatestDeployment(environmentId: string, opts?: { appVersion?: string | null }): Promise<OcpDeploymentRecord | null>;
  listDeployments(scope: OcpTenantScope, limit: number): Promise<OcpDeploymentRecord[]>;
  insertDeployment(record: OcpDeploymentRecord): Promise<void>;
  updateDeployment?(deploymentId: string, patch: Partial<Pick<OcpDeploymentRecord, "blueprintId" | "blueprintHash">>): Promise<void>;

  // Blueprints
  getBlueprintByHash(environmentId: string, contentHash: string): Promise<OcpBlueprintRecord | null>;
  getBlueprintById(scope: OcpTenantScope, blueprintId: string): Promise<OcpBlueprintRecord | null>;
  getLatestBlueprint(environmentId: string): Promise<OcpBlueprintRecord | null>;
  listBlueprints(scope: OcpTenantScope, opts?: { environmentId?: string; limit?: number }): Promise<OcpBlueprintRecord[]>;
  insertBlueprint(record: OcpBlueprintRecord): Promise<void>;

  // Raw events
  insertRawEventIfAbsent(record: OcpRawEventRecord): Promise<boolean>;
  listRawErrors(scope: OcpTenantScope, sinceDate: Date): Promise<OcpRawEventRecord[]>;
  listRawEventsSummary(scope: OcpTenantScope, sinceDate: Date): Promise<{ total: number; lateCount: number }>;
  pruneExpiredRawEvents(environmentId: string, cutoff: Date): Promise<number>;

  // Sessions
  getSession(environmentId: string, sessionKey: string): Promise<OcpSessionRecord | null>;
  insertSession(record: OcpSessionRecord): Promise<void>;
  updateSession(sessionId: string, patch: Partial<OcpSessionRecord>): Promise<void>;
  listSessions(scope: OcpTenantScope, sinceDate: Date, opts?: { sourceChannel?: string; limit?: number }): Promise<OcpSessionRecord[]>;

  // Rollups
  incrementDailyPageMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; path: string; deviceCategory: string; sourceChannel: string },
    inc: OcpDailyPageMetricIncrement,
    now: Date,
  ): Promise<void>;
  listDailyPageMetrics(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailyPageMetricRecord[]>;

  incrementDailySectionMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; path: string; sectionId: string; deviceCategory: string },
    inc: { impressions: number; activeViewMsSum: number; exitsAfter: number; ctaClicks: number },
    now: Date,
  ): Promise<void>;
  listDailySectionMetrics(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailySectionMetricRecord[]>;

  incrementDailyIntentMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; intentCategory: string; intentName: string; path: string; deviceCategory: string },
    now: Date,
  ): Promise<void>;
  listDailyIntentMetrics(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailyIntentMetricRecord[]>;

  incrementDailyCustomEvent(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; eventName: string; category: string; path: string; deviceCategory: string },
    inc: { valueInt: number; propsSampleJson: string | null },
    maxDistinctPerDay: number,
    now: Date,
  ): Promise<boolean>;
  listDailyCustomEvents(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailyCustomEventRecord[]>;

  incrementDailyAiAgentMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; path: string; agentName: string; agentOperator: string; agentClass: string; detectionMethod: string; confidence: string },
    inc: { jsHits: number; occurredAt: Date },
    now: Date,
  ): Promise<void>;
  listDailyAiAgentMetrics(scope: OcpTenantScope, sinceDay: string, limit: number): Promise<OcpDailyAiAgentMetricRecord[]>;

  incrementHeatmapBucket(
    key: { id: string; orgId: string; businessId: string; environmentId: string; month: string; path: string; pageVersion: string; viewportBucket: string; sectionId: string; semanticTarget: string; gridX: number; gridY: number },
    inc: { frustration: number; nonInteractive: number },
    now: Date,
  ): Promise<void>;
  listHeatmapBuckets(scope: OcpTenantScope): Promise<OcpHeatmapBucketRecord[]>;

  incrementDailyFormMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; formId: string; path: string; deviceCategory: string },
    inc: OcpDailyFormMetricIncrement,
    now: Date,
  ): Promise<void>;
  listDailyFormMetrics(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailyFormMetricRecord[]>;

  incrementDailyCtaMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; targetId: string; sectionId: string; intent: string; path: string; deviceCategory: string },
    inc: { impressions: number; clicks: number },
    now: Date,
  ): Promise<void>;
  listDailyCtaMetrics(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailyCtaMetricRecord[]>;

  incrementDailyMediaMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; mediaId: string; sectionId: string; path: string; deviceCategory: string },
    inc: { plays: number; progress25: number; progress50: number; progress75: number; progress100: number },
    now: Date,
  ): Promise<void>;
  listDailyMediaMetrics(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailyMediaMetricRecord[]>;

  incrementDailyNavigationMetric(
    key: { id: string; orgId: string; businessId: string; environmentId: string; day: string; fromPath: string; toPath: string; navRegion: string; label: string; deviceCategory: string },
    now: Date,
  ): Promise<void>;
  listDailyNavigationMetrics(scope: OcpTenantScope, sinceDay: string): Promise<OcpDailyNavigationMetricRecord[]>;

  // Privacy-safe edge geolocation rollups (optional for backwards compatibility)
  incrementDailyGeoMetric?(delta: OcpDailyGeoMetricDelta): Promise<void>;
  listDailyGeoMetrics?(
    scope: OcpTenantScope,
    opts: { sinceDay: string; environmentId?: string },
  ): Promise<OcpDailyGeoMetricRecord[]>;

  // Business context
  getBusinessContext(scope: OcpTenantScope, environmentId: string): Promise<OcpBusinessContextRecord | null>;
  upsertBusinessContext(record: OcpBusinessContextRecord): Promise<void>;

  // Attributions
  getLeadAttributionByExternalRef(scope: OcpTenantScope, externalReference: string): Promise<OcpLeadAttributionRecord | null>;
  insertLeadAttribution(record: OcpLeadAttributionRecord): Promise<void>;
  listLeadAttributions(scope: OcpTenantScope, sinceDate: Date): Promise<OcpLeadAttributionRecord[]>;
  anonymiseSubjectAttributions(scope: OcpTenantScope, subjectId: string, now: Date): Promise<void>;

  // Phase 05: Business clusters
  listBusinessClusters(orgId: string): Promise<OcpBusinessClusterRecord[]>;
  upsertBusinessCluster(record: OcpBusinessClusterRecord): Promise<void>;
  deleteBusinessCluster(orgId: string, clusterId: string): Promise<void>;

  // Phase 05: Monitoring configs
  getMonitoringConfig(
    orgId: string,
    scopeKind: OcpSignalScopeKind,
    scopeTargetId: string,
  ): Promise<OcpMonitoringConfigRecord | null>;
  listMonitoringConfigs(orgId: string): Promise<OcpMonitoringConfigRecord[]>;
  upsertMonitoringConfig(record: OcpMonitoringConfigRecord): Promise<void>;

  // Phase 05: Signals
  getSignalById(orgId: string, signalId: string): Promise<OcpSignalStorageRecord | null>;
  getSignalByFingerprint(
    orgId: string,
    scopeKind: OcpSignalScopeKind,
    scopeTargetId: string,
    fingerprint: string,
  ): Promise<OcpSignalStorageRecord | null>;
  listSignals(
    orgId: string,
    opts?: OcpListSignalsOptions,
  ): Promise<OcpSignalStorageRecord[]>;
  upsertSignal(record: OcpSignalStorageRecord): Promise<void>;

  // Phase 05: Signal groups
  listSignalGroups(
    orgId: string,
    opts?: { status?: OcpSignalLifecycleStatus; limit?: number },
  ): Promise<OcpSignalGroupStorageRecord[]>;
  upsertSignalGroup(record: OcpSignalGroupStorageRecord): Promise<void>;

  // Phase 05: Investigations
  getInvestigationById(orgId: string, id: string): Promise<OcpInvestigationStorageRecord | null>;
  getInvestigationByTriggeringSignal(
    orgId: string,
    signalId: string,
  ): Promise<OcpInvestigationStorageRecord | null>;
  listInvestigations(
    orgId: string,
    opts?: { status?: OcpInvestigationStatus; limit?: number },
  ): Promise<OcpInvestigationStorageRecord[]>;
  upsertInvestigation(record: OcpInvestigationStorageRecord): Promise<void>;

  // Phase 05: Monitoring jobs
  claimOrCreateMonitoringJob(
    record: OcpMonitoringJobStorageRecord,
  ): Promise<{ claimed: boolean; job: OcpMonitoringJobStorageRecord }>;
  updateMonitoringJob(
    jobId: string,
    patch: Partial<OcpMonitoringJobStorageRecord>,
  ): Promise<void>;
  listMonitoringJobs(
    orgId: string,
    opts?: {
      scopeKind?: OcpSignalScopeKind;
      scopeTargetId?: string;
      cadence?: OcpMonitoringCadence;
      limit?: number;
    },
  ): Promise<OcpMonitoringJobStorageRecord[]>;

  // Phase 05: System 1 cache & inference usage
  getSystem1Cache(
    orgId: string,
    evidenceHash: string,
    provider: string,
    model: string,
    now: Date,
  ): Promise<OcpSystem1CacheRecord | null>;
  setSystem1Cache(record: OcpSystem1CacheRecord): Promise<void>;
  incrementInferenceUsage(
    key: { id: string; orgId: string; businessId: string; day: string },
    inc: OcpInferenceUsageIncrement,
    now: Date,
  ): Promise<void>;
  listInferenceUsage(
    orgId: string,
    opts?: { sinceDay?: string; businessId?: string },
  ): Promise<OcpInferenceUsageDailyRecord[]>;

  // Phase 06: Research cache & tenant-scoped research records
  getResearchCache(queryHash: string, now: Date): Promise<OcpResearchCacheRecord | null>;
  setResearchCache(record: OcpResearchCacheRecord): Promise<void>;
  insertResearchRecord(record: OcpResearchStorageRecord): Promise<void>;
  listResearchRecords(
    orgId: string,
    opts?: { investigationId?: string; limit?: number },
  ): Promise<OcpResearchStorageRecord[]>;

  // Phase 06: System 2 runs
  getSystem2RunByInputHash(
    orgId: string,
    inputHash: string,
  ): Promise<OcpSystem2RunStorageRecord | null>;
  insertSystem2Run(record: OcpSystem2RunStorageRecord): Promise<void>;
  listSystem2Runs(
    orgId: string,
    opts?: { investigationId?: string; limit?: number },
  ): Promise<OcpSystem2RunStorageRecord[]>;

  // Phase 07: Decisions & execution receipts
  getDecisionById(orgId: string, id: string): Promise<OcpDecisionStorageRecord | null>;
  listDecisions(
    orgId: string,
    opts?: { businessId?: string; status?: OcpDecisionStatus; limit?: number },
  ): Promise<OcpDecisionStorageRecord[]>;
  upsertDecision(record: OcpDecisionStorageRecord): Promise<void>;
  getDecisionExecutionByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<OcpDecisionExecutionStorageRecord | null>;
  getDecisionExecutionById(
    orgId: string,
    id: string,
  ): Promise<OcpDecisionExecutionStorageRecord | null>;
  listDecisionExecutions(
    orgId: string,
    opts?: { decisionId?: string; limit?: number },
  ): Promise<OcpDecisionExecutionStorageRecord[]>;
  insertDecisionExecution(record: OcpDecisionExecutionStorageRecord): Promise<void>;
  updateDecisionExecution(
    id: string,
    patch: Partial<OcpDecisionExecutionStorageRecord>,
  ): Promise<void>;

  // Phase 08: Experiments & exposures
  getExperimentById(orgId: string, id: string): Promise<OcpExperimentStorageRecord | null>;
  listExperiments(
    orgId: string,
    opts?: { businessId?: string; status?: OcpExperimentStatus; limit?: number },
  ): Promise<OcpExperimentStorageRecord[]>;
  upsertExperiment(record: OcpExperimentStorageRecord): Promise<void>;
  upsertExperimentExposure(record: OcpExperimentExposureStorageRecord): Promise<void>;
  listExperimentExposures(
    orgId: string,
    experimentId: string,
  ): Promise<OcpExperimentExposureStorageRecord[]>;

  // Phase 08: Outcome evaluations
  insertOutcomeEvaluation(record: OcpOutcomeEvaluationStorageRecord): Promise<void>;
  listOutcomeEvaluations(
    orgId: string,
    opts?: { decisionId?: string; businessId?: string; limit?: number },
  ): Promise<OcpOutcomeEvaluationStorageRecord[]>;

  // Phase 08: Business knowledge memory
  getBusinessKnowledgeById(
    orgId: string,
    id: string,
  ): Promise<OcpBusinessKnowledgeStorageRecord | null>;
  listBusinessKnowledge(
    orgId: string,
    opts?: {
      businessId?: string;
      scope?: OcpKnowledgeScope;
      includePortfolioAnonymized?: boolean;
      epistemicStatus?: OcpKnowledgeEpistemicStatus;
      limit?: number;
    },
  ): Promise<OcpBusinessKnowledgeStorageRecord[]>;
  upsertBusinessKnowledge(record: OcpBusinessKnowledgeStorageRecord): Promise<void>;

  // Phase 06: Non-secret provider configs
  getProviderConfig(
    orgId: string,
    provider: string,
  ): Promise<OcpProviderConfigStorageRecord | null>;
  listProviderConfigs(orgId: string): Promise<OcpProviderConfigStorageRecord[]>;
  upsertProviderConfig(record: OcpProviderConfigStorageRecord): Promise<void>;
}

/* ——— Phase 05 Storage Records & System 1 Provider ——— */

export interface OcpBusinessClusterRecord {
  id: string;
  orgId: string;
  name: string;
  slug: string;
  description: string | null;
  criteriaJson: string;
  minCohortSize: number;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpMonitoringConfigRecord {
  id: string;
  orgId: string;
  scopeKind: OcpSignalScopeKind;
  scopeTargetId: string;
  enabled: boolean;
  cadencesJson: string;
  notificationPolicyJson: string;
  budgetJson: string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpSignalStorageRecord {
  id: string;
  orgId: string;
  scopeKind: OcpSignalScopeKind;
  scopeTargetId: string;
  businessId: string | null;
  environmentId: string | null;
  clusterId: string | null;
  signalCode: string;
  fingerprint: string;
  evidenceHash: string;
  category: OcpSignalCategory;
  direction: OcpSignalDirection;
  severity: OcpSignalSeverity;
  status: OcpSignalLifecycleStatus;
  priorityScore: number;
  commercialRelevance: number;
  confidence: number;
  urgency: number;
  estimatedImpact: number;
  humanEffortRequired: number;
  title: string;
  summary: string;
  observationWindowJson: string;
  evidenceJson: string;
  dataQualityJson: string;
  groupId: string | null;
  isNewIssue: boolean;
  investigationEligible: boolean;
  system1SummaryJson: string | null;
  dismissalReason: string | null;
  suppressionReason: string | null;
  snoozedUntil: Date | null;
  occurrenceCount: number;
  materialChangeCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
  updatedAt: Date;
}

export interface OcpListSignalsOptions {
  businessId?: string;
  status?: OcpSignalLifecycleStatus;
  statuses?: readonly OcpSignalLifecycleStatus[];
  severity?: OcpSignalSeverity;
  category?: OcpSignalCategory;
  groupId?: string;
  limit?: number;
}

export interface OcpSignalGroupStorageRecord {
  id: string;
  orgId: string;
  groupKey: string;
  title: string;
  summary: string;
  category: OcpSignalCategory;
  severity: OcpSignalSeverity;
  priorityScore: number;
  affectedBusinessIdsJson: string;
  affectedBusinessNamesJson: string;
  signalIdsJson: string;
  memberCount: number;
  status: OcpSignalLifecycleStatus;
  firstSeenAt: Date;
  lastSeenAt: Date;
  updatedAt: Date;
}

export interface OcpInvestigationStorageRecord {
  id: string;
  orgId: string;
  triggeringSignalId: string | null;
  groupId: string | null;
  status: OcpInvestigationStatus;
  priorityScore: number;
  title: string;
  summary: string;
  affectedBusinessIdsJson: string;
  affectedWebsiteIdsJson: string;
  supportingMetricsJson: string;
  observationPeriodJson: string;
  relevantBlueprintContentJson: string;
  relevantBusinessObjectivesJson: string;
  dataLimitationsJson: string;
  relatedFindingIdsJson: string;
  suggestedQuestionsJson: string;
  externalResearchUseful: boolean;
  externalResearchTopicsJson: string;
  recommendedSystem2Provider: string;
  system1Classification: OcpSystem1Classification | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpMonitoringJobStorageRecord {
  id: string;
  orgId: string;
  dedupeKey: string;
  scopeKind: OcpSignalScopeKind;
  scopeTargetId: string;
  cadence: OcpMonitoringCadence;
  status: OcpMonitoringJobStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: Date | null;
  checkpointJson: string;
  checksRun: number;
  signalsDetected: number;
  modelCalls: number;
  cacheHits: number;
  deterministicSkips: number;
  errorMessage: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpSystem1CacheRecord {
  id: string;
  orgId: string;
  evidenceHash: string;
  provider: string;
  model: string;
  assessmentJson: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface OcpInferenceUsageDailyRecord {
  id: string;
  orgId: string;
  businessId: string;
  day: string;
  modelCalls: number;
  cacheHits: number;
  deterministicSkips: number;
  fallbackCalls: number;
  budgetBlockedCalls: number;
  tokensUsed: number;
  estimatedCostMicroUsd: number;
  updatedAt: Date;
}

export interface OcpInferenceUsageIncrement {
  modelCalls?: number;
  cacheHits?: number;
  deterministicSkips?: number;
  fallbackCalls?: number;
  budgetBlockedCalls?: number;
  tokensUsed?: number;
  estimatedCostMicroUsd?: number;
}

export interface OcpSystem1ProviderResult {
  assessment: OcpSystem1Assessment;
  tokensUsed: number;
  estimatedCostMicroUsd: number;
}

export interface OcpSystem1Provider {
  readonly name: string;
  readonly model: string;
  assess(input: OcpSystem1Input): Promise<OcpSystem1ProviderResult>;
}

/* ——— Phase 06/07/08 Storage Records & Provider References ——— */

export interface OcpResearchCacheRecord {
  queryHash: string;
  sanitizedQuery: string;
  topic: OcpResearchTopic;
  sourcesJson: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface OcpResearchStorageRecord {
  id: string;
  orgId: string;
  businessId: string | null;
  investigationId: string | null;
  provider: string;
  queryHash: string;
  sanitizedQuery: string;
  topic: OcpResearchTopic;
  searchDepth: "basic" | "advanced";
  sourcesJson: string;
  cacheHit: boolean;
  latencyMs: number;
  estimatedCostMicroUsd: number;
  expiresAt: Date;
  createdAt: Date;
}

export interface OcpSystem2RunStorageRecord {
  id: string;
  orgId: string;
  investigationId: string;
  provider: string;
  model: string;
  inputHash: string;
  outcomeKind: OcpSystem2OutcomeKind;
  resultJson: string;
  researchUsed: boolean;
  researchRecordIdsJson: string;
  tokensIn: number;
  tokensOut: number;
  estimatedCostMicroUsd: number;
  latencyMs: number;
  cached: boolean;
  createdAt: Date;
}

export interface OcpDecisionStorageRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string | null;
  investigationId: string | null;
  system2RunId: string | null;
  title: string;
  summary: string;
  status: OcpDecisionStatus;
  actionType: OcpGovernedActionType;
  targetId: string | null;
  proposedPayloadJson: string;
  executionScope: string;
  actionRevisionHash: string;
  approvedRevisionHash: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  approvalExpiresAt: Date | null;
  requiredPermissionsJson: string;
  evidenceCitationsJson: string;
  hypothesis: string;
  expectedBenefit: string;
  uncertainty: string;
  potentialDrawbacksJson: string;
  baselineMetricsJson: string;
  successMetricsJson: string;
  guardrailMetricsJson: string;
  rollbackPolicyJson: string;
  scheduledFor: Date | null;
  supersededByDecisionId: string | null;
  auditLogJson: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpDecisionExecutionStorageRecord {
  id: string;
  orgId: string;
  decisionId: string;
  actionRevisionHash: string;
  idempotencyKey: string;
  actionType: OcpGovernedActionType;
  adapterName: string;
  executionMode: OcpExecutionMode;
  status: "completed" | "failed" | "rolled_back";
  preflightChecksJson: string;
  resultSummary: string;
  rollbackSnapshotJson: string | null;
  errorMessage: string | null;
  executedBy: string;
  executedAt: Date;
  rolledBackAt: Date | null;
  rollbackReason: string | null;
}

export interface OcpExperimentStorageRecord {
  id: string;
  orgId: string;
  businessId: string;
  environmentId: string | null;
  decisionId: string | null;
  name: string;
  hypothesis: string;
  status: OcpExperimentStatus;
  controlVariant: string;
  treatmentVariantsJson: string;
  allocationJson: string;
  primaryMetric: string;
  guardrailMetricsJson: string;
  minSamplePerVariant: number;
  minDurationDays: number;
  evaluationWindowDays: number;
  alpha: number;
  baselineMetricsJson: string;
  latestStatsJson: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpExperimentExposureStorageRecord {
  id: string;
  orgId: string;
  experimentId: string;
  sessionKey: string;
  variant: string;
  converted: boolean;
  exposedAt: Date;
  convertedAt: Date | null;
}

export interface OcpOutcomeEvaluationStorageRecord {
  id: string;
  orgId: string;
  businessId: string;
  decisionId: string;
  experimentId: string | null;
  windowDays: number;
  methodology: OcpEvaluationMethodology;
  causalStrength: OcpCausalStrength;
  verdict: OcpEvaluationVerdict;
  summary: string;
  beforeMetricsJson: string;
  afterMetricsJson: string;
  deltasJson: string;
  statsJson: string | null;
  confoundNotesJson: string;
  delayedOutcomesPending: boolean;
  unexpectedNegativeEffectsJson: string;
  reproducibleInputsJson: string;
  evaluatedAt: Date;
}

export interface OcpBusinessKnowledgeStorageRecord {
  id: string;
  orgId: string;
  businessId: string | null;
  scope: OcpKnowledgeScope;
  epistemicStatus: OcpKnowledgeEpistemicStatus;
  title: string;
  summary: string;
  hypothesis: string | null;
  decisionId: string | null;
  evaluationId: string | null;
  evidenceQuality: string;
  limitationsJson: string;
  applicableIndustry: string | null;
  applicableWorkflow: string | null;
  supersededByKnowledgeId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OcpProviderConfigStorageRecord {
  id: string;
  orgId: string;
  provider: "jev" | "gemini" | "tavily";
  mode: OcpProviderMode;
  model: string | null;
  dailyCallLimit: number;
  dailyTokenLimit: number;
  dailyCostMicroUsdLimit: number;
  timeoutMs: number;
  cacheTtlMinutes: number;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface OcpResearchSearchRequest {
  query: string;
  topic?: OcpResearchTopic;
  searchDepth?: "basic" | "advanced";
  maxResults?: number;
}

export interface OcpResearchProviderResult {
  sources: OcpResearchSourceItem[];
  latencyMs: number;
  estimatedCostMicroUsd: number;
}

export interface OcpResearchProviderRef {
  readonly name: string;
  search(req: OcpResearchSearchRequest): Promise<OcpResearchProviderResult>;
}

export interface OcpSystem2PromptInput {
  orgId: string;
  investigationId: string;
  investigation: Record<string, unknown>;
  businessContext: Record<string, unknown> | null;
  blueprintSummary: Record<string, unknown> | null;
  portfolioContext?: Record<string, unknown> | null;
  knowledgeEntries?: readonly Record<string, unknown>[];
  researchSources?: readonly OcpResearchSourceItem[];
  researchRecordIds?: readonly string[];
  dataLimitations: readonly string[];
}

export interface OcpSystem2ProviderResult {
  result: OcpSystem2Result;
  tokensIn: number;
  tokensOut: number;
  estimatedCostMicroUsd: number;
  latencyMs: number;
}

export interface OcpSystem2ProviderRef {
  readonly name: string;
  readonly model: string;
  analyze(input: OcpSystem2PromptInput): Promise<OcpSystem2ProviderResult>;
}

export interface OcpHostDeps {
  storage: OcpStorageAdapter;
  secrets: OcpSecretManager;
  outcomes?: OcpCommercialOutcomesAdapter;
  system1?: OcpSystem1Provider;
  research?: OcpResearchProviderRef;
  system2?: OcpSystem2ProviderRef;
  /** Defaults to false: live external mutation execution is disabled unless explicitly enabled. */
  liveExecutionAllowed?: boolean;
  clock?: OcpClock;
  ids?: OcpIdGenerator;
  background?: OcpBackgroundScheduler;
  notifications?: OcpNotificationAdapter;
  journeyRoutes?: OcpJourneyRouteConfig;
  packages?: readonly HyperlynxPackageManifest[];
  architecturalRules?: readonly string[];
  maxDistinctCustomEventsPerDay?: number;
}
