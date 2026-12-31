import { z } from "zod";
import {
  OcpSha256HexSchema,
  OcpSiteBlueprintSchema,
} from "./blueprint.js";
import {
  CapabilityDefinitionSchema,
  CapabilityKeySchema,
  DeploymentEnvSchema,
  EnvironmentKindSchema,
  PlatformKindSchema,
} from "./capabilities.js";
import { OcpIntentDeclarationSchema } from "./intents.js";
import { OCP_PROTOCOL_VERSION } from "./versioning.js";

export const OcpPrivacyConfigSchema = z.object({
  consentMode: z.enum(["notice_opt_out", "explicit_opt_in"]).default("notice_opt_out"),
  respectGpc: z.boolean().default(true),
  retentionDays: z.number().int().min(7).max(365).default(30),
  excludePaths: z
    .array(z.string().min(1).max(120))
    .max(30)
    .default(["/api", "/track", "/portal", "/admin"]),
  collectHeatmaps: z.boolean().default(true),
  collectHealth: z.boolean().default(true),
});
export type OcpPrivacyConfig = z.infer<typeof OcpPrivacyConfigSchema>;

export const HyperlynxPackageManifestSchema = z.object({
  name: z.string().min(2).max(120),
  platform: PlatformKindSchema,
  version: z.string().min(1).max(40),
  protocolVersion: z.string().min(1).max(40),
  description: z.string().min(1).max(400),
  capabilities: z.array(CapabilityKeySchema).default([]),
  compatibility: z.record(z.string(), z.string()).default({}),
  docsPath: z.string().max(200).optional(),
});
export type HyperlynxPackageManifest = z.infer<typeof HyperlynxPackageManifestSchema>;

export const HyperlynxAppManifestSchema = z.object({
  manifestVersion: z.literal("1"),
  appId: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "appId must be lowercase kebab-case"),
  name: z.string().min(1).max(120),
  platform: PlatformKindSchema,
  kind: EnvironmentKindSchema,
  appVersion: z.string().min(1).max(40),
  protocolVersion: z.string().min(1).max(40),
  sdk: z
    .object({
      name: z.string().min(1).max(120),
      version: z.string().min(1).max(40),
    })
    .optional(),
  capabilities: z.array(CapabilityKeySchema).default([]),
  intents: z.array(OcpIntentDeclarationSchema).max(40).optional(),
  endpoints: z
    .object({
      publish: z.string().max(200).optional(),
      health: z.string().max(200).optional(),
    })
    .default({}),
  privacy: OcpPrivacyConfigSchema.default({
    consentMode: "notice_opt_out",
    respectGpc: true,
    retentionDays: 30,
    excludePaths: ["/api", "/track", "/portal", "/admin"],
    collectHeatmaps: true,
    collectHealth: true,
  }),
  rules: z.array(z.string().max(240)).max(20).default([]),
  verifyCommands: z.array(z.string().max(200)).max(10).default([]),
  /** Forward-compatible extension point (e.g. Phase 03 Site Blueprints). */
  extensions: z.record(z.string(), z.unknown()).optional(),
});
export type HyperlynxAppManifest = z.infer<typeof HyperlynxAppManifestSchema>;

export const OcpHandshakeInputSchema = z.object({
  protocolVersion: z.string().min(1).max(40).default(OCP_PROTOCOL_VERSION),
  appId: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(120),
  kind: EnvironmentKindSchema.default("website"),
  platform: PlatformKindSchema.default("ocp"),
  environment: DeploymentEnvSchema.default("production"),
  origin: z.string().url().max(300),
  appVersion: z.string().min(1).max(40).default("0.1.0"),
  sdkVersion: z.string().min(1).max(40).default("0.1.0"),
  gitSha: z.string().trim().max(64).optional(),
  deploymentId: z.string().trim().max(120).optional(),
  /** Optional per-request cryptographic nonce for replay protection (signed inside HMAC body). */
  nonce: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,128}$/, "nonce must be 8–128 URL-safe characters.")
    .optional(),
  capabilities: z.array(CapabilityKeySchema).default([]),
  intents: z.array(OcpIntentDeclarationSchema).max(40).optional(),
  privacy: OcpPrivacyConfigSchema.optional(),
  manifest: HyperlynxAppManifestSchema.optional(),
  blueprint: OcpSiteBlueprintSchema.optional(),
  blueprintHash: OcpSha256HexSchema.optional(),
});
export type OcpHandshakeInput = z.infer<typeof OcpHandshakeInputSchema>;

export const OcpBlueprintStatusSchema = z.enum([
  "stored",
  "unchanged",
  "needed",
  "not_provided",
]);
export type OcpBlueprintStatus = z.infer<typeof OcpBlueprintStatusSchema>;

export const OcpHandshakeResponseSchema = z.object({
  ok: z.literal(true),
  environmentId: z.string(),
  siteKey: z.string(),
  protocolVersion: z.string(),
  supportedProtocolVersions: z.array(z.string()).optional(),
  acknowledgedCapabilities: z.array(CapabilityKeySchema),
  unsupportedCapabilities: z.array(z.string()).optional(),
  ingestEnabled: z.boolean(),
  deploymentId: z.string().nullable().optional(),
  deploymentRecorded: z.boolean().optional(),
  blueprintStatus: OcpBlueprintStatusSchema.optional(),
  blueprintId: z.string().nullable().optional(),
  blueprintHash: z.string().nullable().optional(),
  serverTime: z.string(),
});
export type OcpHandshakeResponse = z.infer<typeof OcpHandshakeResponseSchema>;

export const OcpEnvironmentSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  businessId: z.string(),
  appId: z.string(),
  name: z.string(),
  kind: EnvironmentKindSchema,
  platform: PlatformKindSchema,
  environment: DeploymentEnvSchema,
  origin: z.string(),
  siteKey: z.string(),
  ingestEnabled: z.boolean(),
  ingestKeyPrefix: z.string().nullable(),
  handshakeConfigured: z.boolean().default(false),
  handshakeSecretPrefix: z.string().nullable().default(null),
  strictOrigin: z.boolean().default(true),
  connectionId: z.string().nullable(),
  appVersion: z.string(),
  sdkVersion: z.string(),
  protocolVersion: z.string(),
  capabilities: z.array(CapabilityKeySchema),
  privacy: OcpPrivacyConfigSchema,
  retentionDays: z.number().int(),
  status: z.enum(["active", "disabled"]),
  healthStatus: z.enum(["pending", "healthy", "degraded", "offline"]),
  lastHandshakeAt: z.string().nullable(),
  lastEventAt: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OcpEnvironment = z.infer<typeof OcpEnvironmentSchema>;

export const OcpEnvironmentCreateInputSchema = z.object({
  appId: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Use lowercase letters, numbers, and hyphens."),
  name: z.string().trim().min(1).max(120),
  kind: EnvironmentKindSchema.default("website"),
  platform: PlatformKindSchema.default("ocp"),
  environment: DeploymentEnvSchema.default("production"),
  origin: z.string().trim().url().max(300),
  connectionId: z.string().trim().min(1).max(120).optional(),
  appVersion: z.string().trim().min(1).max(40).default("0.1.0"),
  sdkVersion: z.string().trim().min(1).max(40).default("0.1.0"),
  capabilities: z
    .array(CapabilityKeySchema)
    .default(["observability.traffic", "observability.engagement"]),
  privacy: OcpPrivacyConfigSchema.optional(),
  strictOrigin: z.boolean().optional(),
});
export type OcpEnvironmentCreateInput = z.infer<typeof OcpEnvironmentCreateInputSchema>;

export const OcpEnvironmentUpdateInputSchema = z.object({
  origin: z.string().trim().url().max(300).optional(),
  strictOrigin: z.boolean().optional(),
  retentionDays: z.number().int().min(7).max(365).optional(),
  status: z.enum(["active", "disabled"]).optional(),
});
export type OcpEnvironmentUpdateInput = z.infer<typeof OcpEnvironmentUpdateInputSchema>;

export const OcpRegistrySnapshotSchema = z.object({
  protocolVersion: z.string(),
  generatedAt: z.string(),
  scope: z.enum(["platform", "org"]),
  packages: z.array(HyperlynxPackageManifestSchema),
  capabilities: z.array(CapabilityDefinitionSchema),
  environments: z.array(OcpEnvironmentSchema),
  architecturalRules: z.array(z.string()),
});
export type OcpRegistrySnapshot = z.infer<typeof OcpRegistrySnapshotSchema>;

export const OcpGraphNodeSchema = z.object({
  id: z.string(),
  kind: z.enum(["platform", "package", "environment", "business"]),
  label: z.string(),
  meta: z.record(z.string(), z.string()).default({}),
});

export const OcpGraphEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  relation: z.string(),
});

export const OcpArchitectureGraphSchema = z.object({
  generatedAt: z.string(),
  nodes: z.array(OcpGraphNodeSchema),
  edges: z.array(OcpGraphEdgeSchema),
  mermaid: z.string(),
});
export type OcpArchitectureGraph = z.infer<typeof OcpArchitectureGraphSchema>;
