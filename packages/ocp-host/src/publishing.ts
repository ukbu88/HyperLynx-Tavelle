import {
  OCP_PUBLISHING_PROTOCOL_VERSION,
  OcpPublishResponseSchema,
  type OcpPublishResponse,
} from "@hyperlynx/ocp-contracts";
import type { OcpClock } from "./adapters.js";
import { defaultOcpClock } from "./adapters.js";
import { signOcpPayload } from "./crypto.js";

export interface DispatchOcpPublicationOptions {
  endpointUrl: string;
  secret: string;
  idempotencyKey: string;
  rawBody: string;
  protocolVersion?: string;
  maxAttempts?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
  clock?: OcpClock;
}

export type DispatchOcpPublicationResult =
  | {
      ok: true;
      response: OcpPublishResponse;
      attempts: number;
      httpStatus: number;
    }
  | {
      ok: false;
      error: string;
      attempts: number;
      httpStatus: number | null;
    };

/**
 * Sends a signed HMAC-SHA256 content publish/update/unpublish request to any
 * OCP publishing receiver with bounded retries on transient 429/5xx/network errors.
 */
export async function dispatchOcpPublication(
  opts: DispatchOcpPublicationOptions,
): Promise<DispatchOcpPublicationResult> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const retryDelayMs = opts.retryDelayMs ?? 80;
  const fetchFn = opts.fetchImpl ?? fetch;
  const clock = opts.clock ?? defaultOcpClock;
  const protocolVersion = opts.protocolVersion ?? OCP_PUBLISHING_PROTOCOL_VERSION;

  let attempts = 0;
  let lastHttpStatus: number | null = null;
  let lastError = "Unknown publishing error";

  for (let i = 0; i < maxAttempts; i++) {
    attempts += 1;
    try {
      const timestamp = clock.now().toISOString();
      const signature = await signOcpPayload(timestamp, opts.rawBody, opts.secret);
      const res = await fetchFn(opts.endpointUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${opts.secret}`,
          "X-Tavelle-Protocol-Version": protocolVersion,
          "X-Tavelle-Timestamp": timestamp,
          "X-Tavelle-Idempotency-Key": opts.idempotencyKey,
          "X-Tavelle-Signature": signature,
        },
        body: opts.rawBody,
      });
      lastHttpStatus = res.status;

      if (res.ok) {
        const json: unknown = await res.json().catch(() => null);
        const parsed = OcpPublishResponseSchema.safeParse(json);
        if (!parsed.success || !parsed.data.ok) {
          return {
            ok: false,
            error: "Receiving website returned an invalid response payload.",
            attempts,
            httpStatus: lastHttpStatus,
          };
        }
        return {
          ok: true,
          response: parsed.data,
          attempts,
          httpStatus: lastHttpStatus,
        };
      }

      if (res.status === 413) {
        return {
          ok: false,
          error:
            "Payload too large for destination website (HTTP 413). Select fewer photos or smaller images.",
          attempts,
          httpStatus: lastHttpStatus,
        };
      }

      const errText = await res.text().catch(() => "");
      lastError = `HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ""}`;
      if (res.status < 500 && res.status !== 429) {
        return { ok: false, error: lastError, attempts, httpStatus: lastHttpStatus };
      }
    } catch (err) {
      lastHttpStatus = null;
      lastError = err instanceof Error ? err.message : "Network error";
    }

    if (i < maxAttempts - 1 && retryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, retryDelayMs * (i + 1)));
    }
  }

  return { ok: false, error: lastError, attempts, httpStatus: lastHttpStatus };
}
