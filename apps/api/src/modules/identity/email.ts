import { allowsLoggedLinks } from "../../lib/runtime.js";

/**
 * Transactional email port. Until a provider is wired, messages are logged so
 * sign-in and invite links can be read from Worker logs on local and staging.
 *
 * In production (or when ENVIRONMENT is missing or unrecognised) the body is
 * never logged: those links are single-use credentials.
 */
export type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
};

export async function sendTransactionalEmail(
  env: { EMAIL_API_KEY?: string; EMAIL_FROM?: string; ENVIRONMENT?: string },
  input: SendEmailInput,
): Promise<"logged" | "sent" | "undelivered"> {
  if (!allowsLoggedLinks(env)) {
    // No provider adapter exists yet, so this message cannot be delivered.
    // Surface that loudly without leaking the link.
    console.error(
      JSON.stringify({
        type: "email_undelivered",
        to: input.to,
        subject: input.subject,
        reason: "no email provider configured",
      }),
    );
    return "undelivered";
  }

  console.info(
    JSON.stringify({
      type: env.EMAIL_API_KEY ? "email_provider_pending" : "email_stub",
      to: input.to,
      subject: input.subject,
      text: input.text,
      environment: env.ENVIRONMENT ?? "unknown",
    }),
  );
  return "logged";
}
