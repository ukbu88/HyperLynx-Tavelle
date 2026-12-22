import type { PrivacyFlag } from "@tavelle/contracts";

type PatternRule = {
  kind: PrivacyFlag["kind"];
  regex: RegExp;
  replacement: string;
  reason: string;
  validate?: (match: string) => boolean;
};

const RULES: PatternRule[] = [
  {
    kind: "email",
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: "[email removed]",
    reason: "Email address detected and removed from draft text.",
  },
  {
    kind: "phone",
    // Australian / international phone formats (e.g. 0412 345 678, +61 412 345 678, (02) 9999 8888)
    regex: /(?:\+?\d{1,3}[\s.-]?)?(?:\(0?\d{1,2}\)|0[23478]\d{0,2})[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/g,
    replacement: "[phone removed]",
    reason: "Phone number detected and removed from draft text.",
    validate: (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length >= 8 && digits.length <= 13;
    },
  },
  {
    kind: "serial",
    // Explicit labelled serial / IMEI / service tag
    regex: /\b(?:s\/n|serial(?:\s*(?:no|number|#))?|imei|service\s*tag|sn)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,24})/gi,
    replacement: "[serial removed]",
    reason: "Device serial number or IMEI detected and removed.",
  },
  {
    kind: "serial",
    // Bare 15-digit IMEI
    regex: /\b\d{15}\b/g,
    replacement: "[IMEI removed]",
    reason: "Possible 15-digit IMEI detected and removed.",
  },
  {
    kind: "credential",
    regex: /\b(?:passcode|password|pin(?:\s*code)?|unlock\s*code)\s*[:=-]?\s*([^\s,;]{3,40})/gi,
    replacement: "[credential removed]",
    reason: "Possible device passcode or credential detected and removed.",
  },
  {
    kind: "address",
    regex: /\b\d{1,5}\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+(?:St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Ln|Lane|Ct|Court|Pl|Place|Blvd|Boulevard|Pde|Parade|Cres|Crescent)\b/gi,
    replacement: "[address removed]",
    reason: "Possible street address detected and removed.",
  },
];

function redactText(
  text: string,
  seen: Set<string>,
  flags: PrivacyFlag[],
): string {
  let result = text;
  for (const rule of RULES) {
    result = result.replace(rule.regex, (match) => {
      if (rule.validate && !rule.validate(match)) return match;
      const excerpt = match.trim().slice(0, 80);
      const key = `${rule.kind}:${excerpt.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        flags.push({
          kind: rule.kind,
          excerpt,
          reason: rule.reason,
          resolved: false,
        });
      }
      return rule.replacement;
    });
  }
  return result;
}

/**
 * Scan operational or generated fields for obvious customer-identifying data,
 * serial numbers, IMEIs, street addresses and credentials.
 */
export function scanAndRedactSensitiveInfo<T extends Record<string, string | null | undefined>>(
  fields: T,
  existingFlags: PrivacyFlag[] = [],
): { sanitized: Record<keyof T, string>; flags: PrivacyFlag[] } {
  const flags: PrivacyFlag[] = existingFlags.map((f) => ({ ...f }));
  const seen = new Set(flags.map((f) => `${f.kind}:${f.excerpt.toLowerCase()}`));
  const sanitized = {} as Record<keyof T, string>;

  for (const [key, value] of Object.entries(fields)) {
    sanitized[key as keyof T] = value ? redactText(value, seen, flags) : "";
  }

  return { sanitized, flags };
}
