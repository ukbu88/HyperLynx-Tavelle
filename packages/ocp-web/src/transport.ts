import type { OcpEventBatch, OcpEventItem } from "./types.js";

export interface BatchTransportOptions {
  endpoint: string;
  flushIntervalMs: number;
  maxBatchSize: number;
  maxQueueSize: number;
  buildBatch: (events: OcpEventItem[]) => OcpEventBatch;
  fetchImpl?: typeof fetch;
}

/**
 * Fail-silent bounded batching transport. Never throws, never blocks navigation,
 * and drops cleanly if OCP is temporarily unreachable.
 */
export function createBatchTransport(opts: BatchTransportOptions) {
  let queue: OcpEventItem[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function dispatch(payload: OcpEventBatch) {
    const endpoint = opts.endpoint.trim();
    if (!endpoint) return;
    const body = JSON.stringify(payload);
    try {
      if (
        !opts.fetchImpl &&
        typeof navigator !== "undefined" &&
        typeof navigator.sendBeacon === "function"
      ) {
        const ok = navigator.sendBeacon(endpoint, new Blob([body], { type: "text/plain" }));
        if (ok) return;
      }
    } catch {
      // Fall back to keepalive fetch below.
    }
    const fetchFn = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
    if (!fetchFn) return;
    try {
      void fetchFn(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body,
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Never surface analytics network errors to the host site.
    }
  }

  function flush() {
    clearTimer();
    if (queue.length === 0) return;
    const chunk = queue.splice(0, opts.maxBatchSize);
    dispatch(opts.buildBatch(chunk));
    if (queue.length > 0) {
      timer = setTimeout(flush, 50);
    }
  }

  function enqueue(event: OcpEventItem) {
    if (queue.length >= opts.maxQueueSize) {
      queue.shift();
    }
    queue.push(event);
    if (queue.length >= opts.maxBatchSize) {
      flush();
      return;
    }
    if (timer === null) {
      timer = setTimeout(flush, opts.flushIntervalMs);
    }
  }

  return {
    enqueue,
    flush,
    clear: () => {
      clearTimer();
      queue = [];
    },
    pendingCount: () => queue.length,
    dispose: () => {
      flush();
      clearTimer();
    },
  };
}
