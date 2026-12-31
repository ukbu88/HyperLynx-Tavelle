import type {
  DeploymentEnv,
  EnvironmentKind,
  HyperlynxPackageManifest,
  OcpEventAuthority,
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

  // Business context
  getBusinessContext(scope: OcpTenantScope, environmentId: string): Promise<OcpBusinessContextRecord | null>;
  upsertBusinessContext(record: OcpBusinessContextRecord): Promise<void>;

  // Attributions
  getLeadAttributionByExternalRef(scope: OcpTenantScope, externalReference: string): Promise<OcpLeadAttributionRecord | null>;
  insertLeadAttribution(record: OcpLeadAttributionRecord): Promise<void>;
  listLeadAttributions(scope: OcpTenantScope, sinceDate: Date): Promise<OcpLeadAttributionRecord[]>;
  anonymiseSubjectAttributions(scope: OcpTenantScope, subjectId: string, now: Date): Promise<void>;
}

export interface OcpHostDeps {
  storage: OcpStorageAdapter;
  secrets: OcpSecretManager;
  outcomes?: OcpCommercialOutcomesAdapter;
  clock?: OcpClock;
  ids?: OcpIdGenerator;
  background?: OcpBackgroundScheduler;
  notifications?: OcpNotificationAdapter;
  journeyRoutes?: OcpJourneyRouteConfig;
  packages?: readonly HyperlynxPackageManifest[];
  architecturalRules?: readonly string[];
  maxDistinctCustomEventsPerDay?: number;
}
