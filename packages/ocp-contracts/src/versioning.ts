import { z } from "zod";
import type { CapabilityKey } from "./capabilities.js";

/**
 * Canonical protocol and package versioning for HyperLynx OCP.
 *
 * Distinguishes:
 * - protocolVersion: wire protocol compatibility era (e.g. "2026-03")
 * - packageVersion: SemVer of @hyperlynx/ocp-contracts / @hyperlynx/ocp-web
 * - appVersion: deployed website or application release version
 * - deploymentId: host-assigned or SHA-linked release marker
 */
export const OCP_PROTOCOL_VERSION = "2026-03" as const;
export const OCP_BLUEPRINT_SCHEMA_VERSION = "1.0" as const;
export const LEGACY_CONNECTOR_PROTOCOL_VERSION = "2026-01" as const;
export const OCP_PUBLISHING_PROTOCOL_VERSION = "2026-01" as const;
export const OCP_CONTRACTS_PACKAGE_VERSION = "0.7.0" as const;

export const OCP_SUPPORTED_PROTOCOL_VERSIONS = [
  OCP_PROTOCOL_VERSION,
  "2026-04",
  "2026-05",
  "2026-06",
] as const;
export const OCP_SUPPORTED_EVENT_SCHEMA_VERSIONS = [
  OCP_PROTOCOL_VERSION,
  "2026-03.1",
  "2026-04",
  "2026-05",
  "2026-06",
] as const;
export const OCP_SUPPORTED_PUBLISHING_PROTOCOL_VERSIONS = [
  OCP_PUBLISHING_PROTOCOL_VERSION,
] as const;

export function isSupportedProtocolVersion(version: string): boolean {
  return (OCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version.trim());
}

export function isSupportedEventSchemaVersion(version: string): boolean {
  return (OCP_SUPPORTED_EVENT_SCHEMA_VERSIONS as readonly string[]).includes(version.trim());
}

export function isSupportedPublishingProtocolVersion(version: string): boolean {
  return (OCP_SUPPORTED_PUBLISHING_PROTOCOL_VERSIONS as readonly string[]).includes(
    version.trim(),
  );
}

/**
 * Negotiates requested capabilities against those supported by the host.
 * Preserves unknown capability identifiers in `unsupported` so newer clients
 * degrade gracefully without breaking older hosts.
 */
export function negotiateCapabilities(
  requested: readonly string[],
  supported: readonly string[],
): { acknowledged: CapabilityKey[]; unsupported: string[] } {
  const supportedSet = new Set(supported);
  const seen = new Set<string>();
  const acknowledged: CapabilityKey[] = [];
  const unsupported: string[] = [];
  for (const cap of requested) {
    if (seen.has(cap)) continue;
    seen.add(cap);
    if (supportedSet.has(cap)) {
      acknowledged.push(cap as CapabilityKey);
    } else {
      unsupported.push(cap);
    }
  }
  return { acknowledged, unsupported };
}

/**
 * Explicit release identity separating SDK version, app version, protocol version,
 * and concrete deployment marker.
 */
export const OcpReleaseIdentitySchema = z.object({
  sdkName: z.string().trim().min(1).max(120).optional(),
  sdkVersion: z.string().trim().min(1).max(40),
  appVersion: z.string().trim().min(1).max(40),
  deploymentId: z.string().trim().max(120).nullable().optional(),
  gitSha: z.string().trim().max(64).nullable().optional(),
  protocolVersion: z.string().trim().min(1).max(40),
});
export type OcpReleaseIdentity = z.infer<typeof OcpReleaseIdentitySchema>;

export const OcpProtocolErrorCodeSchema = z.enum([
  "invalid_json",
  "invalid_body",
  "unsupported_protocol_version",
  "unsupported_schema_version",
  "unauthorised_event_type",
  "handshake_auth_missing",
  "handshake_auth_invalid",
  "handshake_signature_invalid",
  "handshake_timestamp_expired",
  "handshake_replay_detected",
  "environment_scope_mismatch",
  "not_found",
  "rate_limited",
]);
export type OcpProtocolErrorCode = z.infer<typeof OcpProtocolErrorCodeSchema>;

export const OcpStructuredErrorSchema = z.object({
  ok: z.literal(false),
  error: OcpProtocolErrorCodeSchema,
  message: z.string().min(1).max(400),
  protocolVersion: z.string().optional(),
  supportedProtocolVersions: z.array(z.string()).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type OcpStructuredError = z.infer<typeof OcpStructuredErrorSchema>;

export const OcpProtocolAckSchema = z.object({
  ok: z.literal(true),
  accepted: z.number().int().nonnegative(),
  deduplicated: z.number().int().nonnegative(),
  dropped: z.number().int().nonnegative().optional(),
  dropReason: z.string().optional(),
  protocolVersion: z.string().optional(),
});
export type OcpProtocolAck = z.infer<typeof OcpProtocolAckSchema>;
