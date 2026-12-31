import { allowsLoggedLinks } from "../../lib/runtime.js";

/**
 * Transactional email port.
 *
 * - When EMAIL_API_KEY and EMAIL_FROM are configured, sends via Resend HTTP API.
 * - Otherwise, on local/staging logs the message so magic/invite links can be read
 *   from Worker logs; in production logs an undelivered error without leaking links.
 */
export type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
  fromName?: string;
  replyTo?: string;
  html?: string;
};

/**
 * Replaces only the RFC 5322 display name on `baseFrom`, keeping the verified
 * sending address intact so Resend domain verification always passes.
 */
export function formatFromHeader(baseFrom: string, fromName?: string): string {
  const trimmedBase = baseFrom.trim();
  if (!fromName) return trimmedBase;

  const safeName = fromName
    .replace(/[\r\n<>\\"]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  if (!safeName) return trimmedBase;

  const angleMatch = /<([^<>]+)>/.exec(trimmedBase);
  const address = (angleMatch ? angleMatch[1]! : trimmedBase).trim();
  if (!address) return trimmedBase;

  const display = /[,;:()@[\]]/.test(safeName) ? `"${safeName}"` : safeName;
  return `${display} <${address}>`;
}

export async function sendTransactionalEmail(
  env: { EMAIL_API_KEY?: string; EMAIL_FROM?: string; ENVIRONMENT?: string },
  input: SendEmailInput,
): Promise<"logged" | "sent" | "undelivered"> {
  if (env.EMAIL_API_KEY && env.EMAIL_FROM) {
    const from = formatFromHeader(env.EMAIL_FROM, input.fromName);
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.EMAIL_API_KEY}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [input.to],
          subject: input.subject,
          text: input.text,
          ...(input.replyTo ? { reply_to: input.replyTo } : {}),
          ...(input.html ? { html: input.html } : {}),
        }),
      });
      if (res.ok) return "sent";
      console.error(
        JSON.stringify({
          type: "email_provider_error",
          status: res.status,
          subject: input.subject,
        }),
      );
      return "undelivered";
    } catch (err) {
      console.error(
        JSON.stringify({
          type: "email_provider_exception",
          message: String(err),
          subject: input.subject,
        }),
      );
      return "undelivered";
    }
  }

  if (!allowsLoggedLinks(env)) {
    // No provider credentials configured in production — surface loudly without leaking links.
    console.error(
      JSON.stringify({
        type: "email_undelivered",
        to: input.to,
        subject: input.subject,
        reason: "EMAIL_API_KEY or EMAIL_FROM not configured",
      }),
    );
    return "undelivered";
  }

  console.info(
    JSON.stringify({
      type: env.EMAIL_API_KEY ? "email_from_missing" : "email_stub",
      from: env.EMAIL_FROM ? formatFromHeader(env.EMAIL_FROM, input.fromName) : undefined,
      to: input.to,
      subject: input.subject,
      text: input.text,
      environment: env.ENVIRONMENT ?? "unknown",
    }),
  );
  return "logged";
}
