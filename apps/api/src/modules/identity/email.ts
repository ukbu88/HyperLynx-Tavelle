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
  replyTo?: string;
  html?: string;
};

export async function sendTransactionalEmail(
  env: { EMAIL_API_KEY?: string; EMAIL_FROM?: string; ENVIRONMENT?: string },
  input: SendEmailInput,
): Promise<"logged" | "sent" | "undelivered"> {
  if (env.EMAIL_API_KEY && env.EMAIL_FROM) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.EMAIL_API_KEY}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: env.EMAIL_FROM,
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
      to: input.to,
      subject: input.subject,
      text: input.text,
      environment: env.ENVIRONMENT ?? "unknown",
    }),
  );
  return "logged";
}
