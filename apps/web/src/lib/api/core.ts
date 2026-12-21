/* How many reads are on their way back, so a page can wait for its data. */
let reads = 0;
const readListeners = new Set<() => void>();

export function pendingReads() {
  return reads;
}

/** Calls back whenever a read starts or finishes. Returns how to stop listening. */
export function onReadsChange(listener: () => void) {
  readListeners.add(listener);
  return () => {
    readListeners.delete(listener);
  };
}

function countRead(by: 1 | -1) {
  reads += by;
  for (const listener of readListeners) listener();
}

export async function api<T>(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const reading = !init?.method || init.method.toUpperCase() === "GET";
  if (reading) countRead(1);
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: "include",
      headers: {
        "content-type": "application/json",
        ...(init?.headers ?? {}),
      },
      ...init,
    });
  } finally {
    if (reading) countRead(-1);
  }
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: body.message ?? body.error ?? `HTTP ${res.status}`,
    };
  }
  return { ok: true, data: body as T };
}

export type UploadResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Multipart upload: the browser sets the content type and boundary itself. */
export async function upload<T>(path: string, form: FormData): Promise<UploadResult<T>> {
  const res = await fetch(path, { method: "POST", credentials: "include", body: form });
  const body = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (res.ok) return { ok: true, data: body };
  return { ok: false, error: body.message ?? body.error ?? `HTTP ${res.status}` };
}
