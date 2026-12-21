/**
 * Transactional SMS port (Twilio REST API over fetch — native to Cloudflare Workers).
 *
 * - Normalises Australian local mobile numbers (e.g. `0412 345 678` → `+61412345678`)
 *   while preserving any explicit E.164 number (`+...`).
 * - Supports either a Twilio phone number (`+61…` / `+1…`) or a Messaging Service
 *   SID (`MG…`) in `TWILIO_FROM`.
 * - Silently no-ops (`"unconfigured"`) when Twilio credentials are not set.
 */
export type SendSmsInput = {
  to: string;
  body: string;
};

export type TwilioEnv = {
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM?: string;
};

/** Normalise a contact phone string into E.164 (defaults to Australia +61 for local 0-prefixed numbers). */
export function normalizePhoneToE164(raw: string | null | undefined, defaultCountryCode = "61"): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[\s().-]+/g, "");
  if (!cleaned) return null;

  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1);
    return /^\d{8,15}$/.test(digits) ? `+${digits}` : null;
  }
  if (cleaned.startsWith("00")) {
    const digits = cleaned.slice(2);
    return /^\d{8,15}$/.test(digits) ? `+${digits}` : null;
  }
  // Australian local format: 04xx xxx xxx (10 digits) or 0x xxxx xxxx
  if (cleaned.startsWith("0") && /^\d{9,10}$/.test(cleaned)) {
    return `+${defaultCountryCode}${cleaned.slice(1)}`;
  }
  // Bare AU mobile without leading 0: 4xxxxxxxx
  if (/^4\d{8}$/.test(cleaned)) {
    return `+${defaultCountryCode}${cleaned}`;
  }
  return null;
}

export async function sendTransactionalSms(
  env: TwilioEnv,
  input: SendSmsInput,
): Promise<"sent" | "unconfigured" | "invalid_number" | "undelivered"> {
  const sid = env.TWILIO_ACCOUNT_SID?.trim();
  const token = env.TWILIO_AUTH_TOKEN?.trim();
  const from = env.TWILIO_FROM?.trim();
  if (!sid || !token || !from) return "unconfigured";

  const to = normalizePhoneToE164(input.to);
  if (!to) return "invalid_number";

  const params = new URLSearchParams({
    To: to,
    Body: input.body.slice(0, 1500),
  });
  if (from.startsWith("MG")) params.set("MessagingServiceSid", from);
  else params.set("From", from);

  try {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa(`${sid}:${token}`)}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: params.toString(),
      },
    );
    if (res.ok) return "sent";
    const errText = await res.text().catch(() => "");
    console.error(
      JSON.stringify({
        type: "sms_provider_error",
        status: res.status,
        detail: errText.slice(0, 240),
      }),
    );
    return "undelivered";
  } catch (err) {
    console.error(
      JSON.stringify({
        type: "sms_provider_exception",
        message: String(err),
      }),
    );
    return "undelivered";
  }
}
