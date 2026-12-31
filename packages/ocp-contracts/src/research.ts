import { z } from "zod";

/**
 * Phase 06 external research retrieval, taint-tracking, budget, and strictly
 * non-secret provider policy contracts. Pure JavaScript (zero `node:*` imports).
 */

export const OcpResearchTaintSchema = z.literal("untrusted_external");
export type OcpResearchTaint = z.infer<typeof OcpResearchTaintSchema>;

export const OcpResearchTopicSchema = z.enum(["general", "news", "finance"]);
export type OcpResearchTopic = z.infer<typeof OcpResearchTopicSchema>;

export const OcpResearchSourceItemSchema = z.object({
  id: z.string().trim().min(1).max(160),
  url: z.string().trim().min(1).max(2000),
  domain: z.string().trim().min(1).max(255),
  title: z.string().trim().min(1).max(400),
  snippet: z.string().trim().max(4000),
  score: z.number().finite().min(0).max(1),
  sourceQualityScore: z.number().finite().min(0).max(1),
  retrievedAt: z.string().trim().min(1).max(64),
  taint: OcpResearchTaintSchema.default("untrusted_external"),
  injectionFlags: z.array(z.string().trim().min(1).max(120)),
  riskPenalty: z.number().finite().min(0).max(1).default(0),
});
export type OcpResearchSourceItem = z.infer<typeof OcpResearchSourceItemSchema>;

export const OcpResearchRecordSchema = z.object({
  id: z.string().trim().min(1).max(160),
  orgId: z.string().trim().min(1).max(120),
  businessId: z.string().trim().max(120).nullable(),
  investigationId: z.string().trim().max(160).nullable(),
  provider: z.string().trim().min(1).max(80),
  queryHash: z.string().trim().min(1).max(128),
  sanitizedQuery: z.string().trim().min(1).max(500),
  topic: OcpResearchTopicSchema,
  searchDepth: z.enum(["basic", "advanced"]),
  sources: z.array(OcpResearchSourceItemSchema),
  cacheHit: z.boolean(),
  latencyMs: z.number().int().min(0),
  estimatedCostMicroUsd: z.number().int().min(0),
  expiresAt: z.string().trim().min(1).max(64),
  createdAt: z.string().trim().min(1).max(64),
});
export type OcpResearchRecord = z.infer<typeof OcpResearchRecordSchema>;

export const OcpResearchBudgetConfigSchema = z.object({
  dailyRequestLimit: z.number().int().min(0).default(20),
  dailyCostMicroUsdLimit: z.number().int().min(0).default(200000),
  cacheTtlHours: z.number().int().min(1).default(72),
  maxResultsPerQuery: z.number().int().min(1).max(10).default(5),
});
export type OcpResearchBudgetConfig = z.infer<typeof OcpResearchBudgetConfigSchema>;

export const OcpProviderModeSchema = z.enum(["mock", "live", "disabled"]);
export type OcpProviderMode = z.infer<typeof OcpProviderModeSchema>;

/**
 * Strictly non-secret provider runtime policy. Uses `.strict()` so secret fields
 * such as `apiKey` are rejected at schema validation time.
 */
export const OcpProviderPolicySchema = z
  .object({
    provider: z.enum(["jev", "gemini", "tavily"]),
    mode: OcpProviderModeSchema,
    model: z.string().trim().min(1).max(120).nullable(),
    dailyCallLimit: z.number().int().min(0),
    dailyTokenLimit: z.number().int().min(0),
    dailyCostMicroUsdLimit: z.number().int().min(0),
    timeoutMs: z.number().int().min(1000).max(120000),
    cacheTtlMinutes: z.number().int().min(1).max(43200),
    updatedAt: z.string().trim().min(1).max(64).optional(),
    updatedBy: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export type OcpProviderPolicy = z.infer<typeof OcpProviderPolicySchema>;
