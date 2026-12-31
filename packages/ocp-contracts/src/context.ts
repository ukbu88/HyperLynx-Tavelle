import { z } from "zod";

export const OcpCommercialObjectivePrioritySchema = z.enum([
  "primary",
  "secondary",
  "supporting",
]);
export type OcpCommercialObjectivePriority = z.infer<typeof OcpCommercialObjectivePrioritySchema>;

export const OcpCommercialObjectiveSchema = z.object({
  id: z.string().trim().max(80).optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(600).optional(),
  priority: OcpCommercialObjectivePrioritySchema.optional(),
  targetMetric: z.string().trim().max(160).optional(),
});
export type OcpCommercialObjective = z.infer<typeof OcpCommercialObjectiveSchema>;

export const OcpTargetAudienceSchema = z.object({
  id: z.string().trim().max(80).optional(),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(600).optional(),
  painPoints: z.array(z.string().trim().max(240)).max(20).optional(),
});
export type OcpTargetAudience = z.infer<typeof OcpTargetAudienceSchema>;

export const OcpBusinessOfferingSchema = z.object({
  id: z.string().trim().max(80).optional(),
  name: z.string().trim().min(1).max(160),
  kind: z.string().trim().max(80).optional(),
  summary: z.string().trim().max(600).optional(),
  targetMarginNote: z.string().trim().max(240).optional(),
  active: z.boolean().optional(),
});
export type OcpBusinessOffering = z.infer<typeof OcpBusinessOfferingSchema>;

export const OcpSuccessMetricSchema = z.object({
  name: z.string().trim().min(1).max(120),
  definition: z.string().trim().max(400).optional(),
  targetValue: z.string().trim().max(120).optional(),
  unit: z.string().trim().max(40).optional(),
});
export type OcpSuccessMetric = z.infer<typeof OcpSuccessMetricSchema>;

export const OcpCompetitorReferenceSchema = z.object({
  name: z.string().trim().min(1).max(160),
  url: z.string().trim().url().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
});
export type OcpCompetitorReference = z.infer<typeof OcpCompetitorReferenceSchema>;

export const OcpBusinessContextSchema = z.object({
  commercialObjectives: z.array(OcpCommercialObjectiveSchema).max(20).default([]),
  targetAudiences: z.array(OcpTargetAudienceSchema).max(20).default([]),
  offerings: z.array(OcpBusinessOfferingSchema).max(40).default([]),
  primaryConversions: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
  secondaryConversions: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
  successMetrics: z.array(OcpSuccessMetricSchema).max(30).default([]),
  geographicMarkets: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  industry: z.string().trim().max(120).optional(),
  competitorReferences: z.array(OcpCompetitorReferenceSchema).max(20).default([]),
  brandPrinciples: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  messagingPrinciples: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  notes: z.string().trim().max(2000).optional(),
  updatedAt: z.string().trim().max(64).optional(),
  updatedBy: z.string().trim().max(120).optional(),
});
export type OcpBusinessContext = z.infer<typeof OcpBusinessContextSchema>;

export const OcpBusinessContextInputSchema = OcpBusinessContextSchema.omit({
  updatedAt: true,
  updatedBy: true,
});
export type OcpBusinessContextInput = z.infer<typeof OcpBusinessContextInputSchema>;
