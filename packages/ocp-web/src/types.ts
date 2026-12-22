export const OCP_SDK_VERSION = "0.1.0";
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

export interface OcpAttributionSnapshot {
  websiteKey?: string;
  sessionId: string;
  entryPath?: string;
  conversionPath?: string;
  referrerHost?: string;
  utm?: OcpUtm;
  touchedContentSlugs: string[];
}

export interface OcpBaseEvent {
  eventId: string;
  occurredAt: string;
  path: string;
  pageVersion?: string;
}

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
      intent: "call_click" | "whatsapp_click" | "booking_click" | "contact_visit" | "form_start";
      label?: string | null;
      sectionId?: string | null;
    })
  | (OcpBaseEvent & {
      type: "conversion_confirmed";
      kind: "enquiry_submitted" | "booking_submitted" | "confirmed_booking";
      reference?: string | null;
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
  environment?: OcpDeploymentEnv;
  sessionId: string;
  deviceCategory: OcpDeviceCategory;
  browserFamily?: string;
  viewportBucket: OcpViewportBucket;
  sentAt: string;
  events: OcpEventItem[];
}

export interface OcpClientConfig {
  /** Write-only OCP telemetry endpoint, e.g. https://tavelle.example.com/api/ocp/v1/events/ocp_pub_... */
  endpoint: string;
  siteKey?: string;
  siteVersion?: string;
  environment?: OcpDeploymentEnv;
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
    intent: "call_click" | "whatsapp_click" | "booking_click" | "contact_visit" | "form_start",
    opts?: { path?: string; label?: string | null; sectionId?: string | null },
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
