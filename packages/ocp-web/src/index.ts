export {
  AI_AGENT_REGISTRY,
  detectAiAgentFromHeaders,
  detectBrowserAiAgent,
  isStaticAssetPath,
  reportAiAgentHit,
  type AiAgentSignature,
  type ReportAiAgentHitOptions,
} from "./agents.js";
export { sanitizeOcpAttribution, sanitizeOcpReferrer } from "./attribution.js";
export { createOcpClient, getActiveOcpClient, setActiveOcpClient } from "./client.js";
export {
  DEFAULT_EXCLUDE_PATHS,
  detectDeviceAndViewport,
  isExcludedPath,
  isGpcEnabled,
  isTrackingAllowed,
  parseWhitelistedUtm,
  readStoredConsent,
  sanitizeErrorText,
  sanitizePath,
  sanitizeReferrer,
} from "./privacy.js";
export {
  OCP_EVENT_SCHEMA_VERSION,
  OCP_SDK_VERSION,
  type DetectedAiAgent,
  type OcpAiAgentClass,
  type OcpAiConfidence,
  type OcpAiDetectionMethod,
  type OcpAttributionSnapshot,
  type OcpClient,
  type OcpClientConfig,
  type OcpConsentMode,
  type OcpDeploymentEnv,
  type OcpDeviceCategory,
  type OcpEventBatch,
  type OcpEventItem,
  type OcpEventPropValue,
  type OcpIntentKind,
  type OcpUtm,
  type OcpViewportBucket,
} from "./types.js";
