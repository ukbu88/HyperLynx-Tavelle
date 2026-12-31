import { sanitizeOcpAttribution, sanitizeOcpReferrer } from "./attribution.js";

export interface OcpLeadPayload {
  name: string;
  contactName?: string;
  email?: string | null;
  phone?: string | null;
  wants?: string;
  valueCents?: number;
  source?: string;
  note?: string | null;
  externalId?: string;
  leadKind?: "enquiry" | "booking_request" | "confirmed_booking";
  tags?: string[];
  deviceSummary?: string;
  referrer?: string | null;
  landingPage?: string | null;
  submittedAt?: string;
  ocpAttribution?: unknown;
  [key: string]: unknown;
}

export interface SendOcpLeadOptions {
  /** Full server-side host inbound lead webhook URL (never expose to browsers). */
  webhookUrl: string;
  /** Lead submission payload; `ocpAttribution` and `referrer` are sanitised automatically. */
  payload: OcpLeadPayload;
  /** Per-attempt timeout in milliseconds (defaults to 12000ms). */
  timeoutMs?: number;
  /** Maximum delivery attempts on network/timeout/429/5xx failures (defaults to 2). */
  maxAttempts?: number;
  /** Base retry backoff in milliseconds (defaults to 250ms). */
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
}

export type SendOcpLeadResult =
  | {
      ok: true;
      customerId: string;
      opportunityId: string | null;
      duplicate: boolean;
      attributionRecorded?: boolean;
      attempts: number;
    }
  | {
      ok: false;
      error: string;
      status?: number;
      attempts: number;
    };

/**
 * Server-side lead synchronization helper with automatic attribution sanitisation
 * and bounded retries for transient interruptions. Safe to retry when `externalId`
 * is provided — OCP hosts deduplicate CRM creation and heal missing attribution.
 */
export async function sendOcpLead(opts: SendOcpLeadOptions): Promise<SendOcpLeadResult> {
  const url = opts.webhookUrl?.trim();
  if (!url) {
    return { ok: false, error: "Lead webhook URL is not configured.", attempts: 0 };
  }

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 2);
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const retryDelayMs = opts.retryDelayMs ?? 250;
  const fetchFn = opts.fetchImpl ?? fetch;

  const { ocpAttribution: rawAttr, referrer: rawRef, ...rest } = opts.payload;
  const cleanAttr = sanitizeOcpAttribution(rawAttr);
  const cleanRef = sanitizeOcpReferrer(rawRef);

  const body = JSON.stringify({
    ...rest,
    ...(cleanRef !== undefined ? { referrer: cleanRef } : rawRef === null ? { referrer: null } : {}),
    ...(cleanAttr ? { ocpAttribution: cleanAttr } : {}),
  });

  let attempts = 0;
  let lastError = "Unknown lead delivery error";
  let lastStatus: number | undefined;

  for (let i = 0; i < maxAttempts; i++) {
    attempts += 1;
    try {
      const res = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      lastStatus = res.status;

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        customerId?: string;
        opportunityId?: string | null;
        duplicate?: boolean;
        attributionRecorded?: boolean;
        error?: string;
        message?: string;
      } | null;

      if (res.ok && data?.ok && data.customerId) {
        return {
          ok: true,
          customerId: data.customerId,
          opportunityId: data.opportunityId ?? null,
          duplicate: Boolean(data.duplicate),
          ...(data.attributionRecorded !== undefined
            ? { attributionRecorded: data.attributionRecorded }
            : {}),
          attempts,
        };
      }

      lastError = data?.message || data?.error || `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) {
        return { ok: false, error: lastError.slice(0, 300), status: lastStatus, attempts };
      }
    } catch (err) {
      lastStatus = undefined;
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (i < maxAttempts - 1 && retryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, retryDelayMs * (i + 1)));
    }
  }

  return {
    ok: false,
    error: lastError.slice(0, 300),
    ...(lastStatus !== undefined ? { status: lastStatus } : {}),
    attempts,
  };
}
