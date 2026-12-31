export const OCP_SDK_VERSION = "0.6.0";
export const OCP_EVENT_SCHEMA_VERSION = "2026-03";

export type OcpDeploymentEnv = "development" | "staging" | "production";
export type OcpConsentMode = "notice_opt_out" | "explicit_opt_in";
export type OcpDeviceCategory = "mobile" | "tablet" | "desktop" | "unknown";
export type OcpViewportBucket = "xs" | "sm" | "md" | "lg" | "xl";

export type OcpAiAgentClass =
  | "ai_user_fetch"
  | "ai_search_crawler"
  | "ai_training_crawler"
  | "ai_browser_agent";

export type OcpAiDetectionMethod =
  | "signature_agent_header"
  | "user_agent"
  | "browser_automation";

export type OcpAiConfidence =
  | "cryptographic_header_present"
  | "self_declared_ua"
  | "heuristic_browser";

export interface DetectedAiAgent {
  agentName: string;
  agentOperator: string;
  agentClass: OcpAiAgentClass;
  detectionMethod: OcpAiDetectionMethod;
  confidence: OcpAiConfidence;
  signatureAgent: string | null;
  userAgentSnippet: string | null;
}

export interface OcpUtm {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
}

export type OcpIntentCategory =
  | "cta_interaction"
  | "form_interaction"
  | "contact_intent"
  | "media_engagement"
  | "product_interest"
  | "booking_intent"
  | "demo_interest"
  | "conversion_event"
  | "navigation_intent"
  | "custom";

export type OcpBuiltinIntentKind =
  | "call_click"
  | "whatsapp_click"
  | "booking_click"
  | "contact_visit"
  | "form_start"
  | "email_click"
  | "cta_click"
  | "demo_view"
  | "outbound_click"
  | "form_error"
  | "form_submit_attempt"
  | "product_view"
  | "pricing_view"
  | "demo_request"
  | "download_click"
  | "quote_request";

export type OcpIntentKind = OcpBuiltinIntentKind | (string & {});

export type OcpEventPropValue = string | number | boolean;

export interface OcpAttributionSnapshot {
  websiteKey?: string;
  sessionId: string;
  entryPath?: string;
  conversionPath?: string;
  referrerHost?: string;
  utm?: OcpUtm;
  experiments?: Record<string, string>;
  appVersion?: string;
  deploymentId?: string;
  touchedContentSlugs: string[];
}

export interface OcpBaseEvent {
  eventId: string;
  occurredAt: string;
  path: string;
  pageVersion?: string;
}

export type OcpNavRegion =
  | "header"
  | "footer"
  | "sidebar"
  | "inline"
  | "breadcrumb"
  | "mobile";

export type OcpFormInteractionAction =
  | "start"
  | "submit_attempt"
  | "validation_error"
  | "abandon";

export type OcpEventItem =
  | (OcpBaseEvent & {
      type: "pageview";
      referrer?: string | null;
      utm?: OcpUtm;
      title?: string;
    })
  | (OcpBaseEvent & {
      type: "session_end";
      maxScrollPct: number;
      lastSectionId?: string | null;
      activeTimeMs?: number;
    })
  | (OcpBaseEvent & {
      type: "scroll_milestone";
      depthPct: 25 | 50 | 75 | 100;
    })
  | (OcpBaseEvent & {
      type: "section_engagement";
      sectionId: string;
      activeViewMs: number;
      exitedAfter?: boolean;
    })
  | (OcpBaseEvent & {
      type: "interaction_click";
      sectionId?: string | null;
      semanticTarget?: string | null;
      label?: string | null;
      gridX?: number;
      gridY?: number;
      isInteractive: boolean;
      frustration: boolean;
    })
  | (OcpBaseEvent & {
      type: "conversion_intent";
      intent: OcpIntentKind;
      intentCategory?: OcpIntentCategory;
      label?: string | null;
      sectionId?: string | null;
    })
  | (OcpBaseEvent & {
      type: "custom_event";
      name: string;
      category?: string;
      sectionId?: string | null;
      value?: number;
      props?: Record<string, OcpEventPropValue>;
    })
  | (OcpBaseEvent & {
      type: "media_progress";
      mediaId: string;
      milestone: "play" | 25 | 50 | 75 | 100;
      sectionId?: string | null;
    })
  | (OcpBaseEvent & {
      type: "cta_impression";
      targetId: string;
      sectionId?: string | null;
      label?: string | null;
      intent?: string | null;
    })
  | (OcpBaseEvent & {
      type: "navigation_click";
      targetId?: string | null;
      label?: string | null;
      destinationPath: string;
      navRegion?: OcpNavRegion;
    })
  | (OcpBaseEvent & {
      type: "form_interaction";
      formId: string;
      action: OcpFormInteractionAction;
      sectionId?: string | null;
      lastFocusedField?: string | null;
      errorFields?: string[];
      errorCount?: number;
      fieldCount?: number;
    })
  | (OcpBaseEvent & {
      type: "web_vital";
      metric: "LCP" | "INP" | "CLS" | "TTFB";
      value: number;
      rating?: "good" | "needs-improvement" | "poor";
    })
  | (OcpBaseEvent & {
      type: "client_error";
      errorKind: "js_error" | "unhandled_rejection" | "failed_request" | "nav_error";
      message?: string;
      statusCode?: number;
    })
  | (OcpBaseEvent & {
      type: "ai_agent_hit";
      agentName: string;
      agentOperator: string;
      agentClass: OcpAiAgentClass;
      detectionMethod: OcpAiDetectionMethod;
      confidence: OcpAiConfidence;
      httpMethod?: "GET" | "HEAD" | "POST" | "OPTIONS";
      signatureAgent?: string | null;
      userAgentSnippet?: string | null;
      isJsRuntime?: boolean;
    });

export interface OcpEventBatch {
  schemaVersion: string;
  siteKey?: string;
  siteVersion?: string;
  deploymentId?: string;
  environment?: OcpDeploymentEnv;
  sessionId: string;
  deviceCategory: OcpDeviceCategory;
  browserFamily?: string;
  viewportBucket: OcpViewportBucket;
  experiments?: Record<string, string>;
  sentAt: string;
  events: OcpEventItem[];
}

export interface OcpClientConfig {
  /** Write-only OCP telemetry endpoint, e.g. https://tavelle.example.com/api/ocp/v1/events/ocp_pub_... */
  endpoint: string;
  siteKey?: string;
  siteVersion?: string;
  deploymentId?: string;
  environment?: OcpDeploymentEnv;
  experiments?: Record<string, string>;
  consentMode?: OcpConsentMode;
  respectGpc?: boolean;
  excludePaths?: string[];
  contentPathPrefixes?: string[];
  collectEngagement?: boolean;
  collectHeatmaps?: boolean;
  collectHealth?: boolean;
  flushIntervalMs?: number;
  maxBatchSize?: number;
  maxQueueSize?: number;
  fetchImpl?: typeof fetch;
}

export interface OcpClient {
  start(): void;
  stop(): void;
  isTrackingEnabled(): boolean;
  setConsent(granted: boolean): void;
  optOut(): void;
  optIn(): void;
  flush(): void;
  trackPageview(path?: string, opts?: { referrer?: string | null; title?: string; search?: string }): void;
  trackIntent(
    intent: OcpIntentKind,
    opts?: {
      path?: string;
      intentCategory?: OcpIntentCategory;
      label?: string | null;
      sectionId?: string | null;
    },
  ): void;
  trackEvent(
    name: string,
    props?: Record<string, OcpEventPropValue>,
    opts?: { path?: string; category?: string; sectionId?: string | null; value?: number },
  ): void;
  trackMedia(
    mediaId: string,
    milestone: "play" | 25 | 50 | 75 | 100,
    opts?: { path?: string; sectionId?: string | null },
  ): void;
  trackCtaImpression(
    targetId: string,
    opts?: {
      path?: string;
      sectionId?: string | null;
      label?: string | null;
      intent?: string | null;
    },
  ): void;
  trackNavigationClick(
    destinationPath: string,
    opts?: {
      path?: string;
      targetId?: string | null;
      label?: string | null;
      navRegion?: OcpNavRegion;
    },
  ): void;
  trackFormStart(
    formId: string,
    opts?: { path?: string; sectionId?: string | null; fieldCount?: number; lastFocusedField?: string | null },
  ): void;
  trackFormAttempt(
    formId: string,
    opts?: { path?: string; sectionId?: string | null; fieldCount?: number; lastFocusedField?: string | null },
  ): void;
  trackFormValidationError(
    formId: string,
    errorFields?: string[],
    opts?: { path?: string; sectionId?: string | null; errorCount?: number; fieldCount?: number; lastFocusedField?: string | null },
  ): void;
  trackFormAbandon(
    formId: string,
    opts?: { path?: string; sectionId?: string | null; fieldCount?: number; lastFocusedField?: string | null },
  ): void;
  trackSectionEngagement(
    sectionId: string,
    activeViewMs: number,
    opts?: { path?: string; exitedAfter?: boolean },
  ): void;
  trackClick(input: {
    path?: string;
    sectionId?: string | null;
    semanticTarget?: string | null;
    label?: string | null;
    gridX?: number;
    gridY?: number;
    isInteractive?: boolean;
    frustration?: boolean;
  }): void;
  trackWebVital(metric: "LCP" | "INP" | "CLS" | "TTFB", value: number, path?: string): void;
  trackError(
    errorKind: "js_error" | "unhandled_rejection" | "failed_request" | "nav_error",
    message?: string,
    opts?: { path?: string; statusCode?: number },
  ): void;
  getAttributionSnapshot(conversionPath?: string): OcpAttributionSnapshot | null;
}
