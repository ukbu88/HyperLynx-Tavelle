import { z } from "zod";

/**
 * Industry-independent intent categories for generic OCP analytics.
 * Individual websites can emit built-in intents or declare custom domain
 * intents mapped to these categories via their manifest.
 */
export const OcpIntentCategorySchema = z.enum([
  "cta_interaction",
  "form_interaction",
  "contact_intent",
  "media_engagement",
  "product_interest",
  "booking_intent",
  "demo_interest",
  "conversion_event",
  "navigation_intent",
  "custom",
]);
export type OcpIntentCategory = z.infer<typeof OcpIntentCategorySchema>;

export const OcpBuiltinIntentKindSchema = z.enum([
  "call_click",
  "whatsapp_click",
  "booking_click",
  "contact_visit",
  "form_start",
  "email_click",
  "cta_click",
  "demo_view",
  "outbound_click",
  "form_error",
  "form_submit_attempt",
  "product_view",
  "pricing_view",
  "demo_request",
  "download_click",
  "quote_request",
]);
export type OcpBuiltinIntentKind = z.infer<typeof OcpBuiltinIntentKindSchema>;

export const OcpIntentDeclarationSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_.-]{1,63}$/, "intent id must be 2–64 lowercase identifier chars."),
  category: OcpIntentCategorySchema,
  label: z.string().trim().max(120).optional(),
  description: z.string().trim().max(240).optional(),
});
export type OcpIntentDeclaration = z.infer<typeof OcpIntentDeclarationSchema>;

export const BUILTIN_INTENT_CATEGORIES: Record<OcpBuiltinIntentKind, OcpIntentCategory> = {
  call_click: "contact_intent",
  whatsapp_click: "contact_intent",
  email_click: "contact_intent",
  contact_visit: "contact_intent",
  booking_click: "booking_intent",
  form_start: "form_interaction",
  form_error: "form_interaction",
  form_submit_attempt: "form_interaction",
  cta_click: "cta_interaction",
  demo_view: "demo_interest",
  demo_request: "demo_interest",
  product_view: "product_interest",
  pricing_view: "product_interest",
  quote_request: "product_interest",
  outbound_click: "navigation_intent",
  download_click: "navigation_intent",
};

/**
 * Resolves the canonical intent category for a built-in or site-declared intent.
 * Precedence: explicit event category > site manifest declaration > built-in mapping > "custom".
 */
export function resolveIntentCategory(
  intent: string,
  customDeclarations?: readonly OcpIntentDeclaration[],
  explicitCategory?: OcpIntentCategory,
): OcpIntentCategory {
  if (explicitCategory) return explicitCategory;
  if (customDeclarations) {
    const declared = customDeclarations.find((d) => d.id === intent);
    if (declared) return declared.category;
  }
  if (Object.prototype.hasOwnProperty.call(BUILTIN_INTENT_CATEGORIES, intent)) {
    return BUILTIN_INTENT_CATEGORIES[intent as OcpBuiltinIntentKind];
  }
  return "custom";
}
