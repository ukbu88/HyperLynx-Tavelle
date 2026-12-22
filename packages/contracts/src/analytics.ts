import { z } from "zod";

export const WebsiteEventTypeSchema = z.enum([
  "pageview",
  "call_click",
  "whatsapp_click",
  "booking_click",
  "enquiry_submitted",
  "booking_submitted",
]);
export type WebsiteEventType = z.infer<typeof WebsiteEventTypeSchema>;

export const WebsiteSourceChannelSchema = z.enum([
  "direct",
  "organic",
  "social",
  "referral",
]);
export type WebsiteSourceChannel = z.infer<typeof WebsiteSourceChannelSchema>;

export const WebsiteEventCollectInputSchema = z.object({
  type: WebsiteEventTypeSchema,
  path: z.string().trim().min(1).max(500),
  visitId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/)
    .nullable()
    .optional(),
  referrer: z.string().trim().max(500).nullable().optional(),
  label: z.string().trim().max(120).nullable().optional(),
});
export type WebsiteEventCollectInput = z.infer<typeof WebsiteEventCollectInputSchema>;

export const WebsiteAnalyticsSummarySchema = z.object({
  rangeDays: z.number().int().positive(),
  analyticsEnabled: z.boolean(),
  totals: z.object({
    pageViews: z.number().int().nonnegative(),
    estimatedVisits: z.number().int().nonnegative(),
    enquiries: z.number().int().nonnegative(),
    bookings: z.number().int().nonnegative(),
    callClicks: z.number().int().nonnegative(),
    whatsappClicks: z.number().int().nonnegative(),
    bookingClicks: z.number().int().nonnegative(),
    conversionRate: z.number().nullable(),
  }),
  topPages: z.array(
    z.object({
      path: z.string(),
      views: z.number().int().nonnegative(),
    }),
  ),
  sources: z.array(
    z.object({
      host: z.string(),
      channel: WebsiteSourceChannelSchema,
      visits: z.number().int().nonnegative(),
      views: z.number().int().nonnegative(),
    }),
  ),
});
export type WebsiteAnalyticsSummary = z.infer<typeof WebsiteAnalyticsSummarySchema>;
