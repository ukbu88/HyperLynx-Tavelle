/**
 * Sending a Web Push from a Worker, with no library.
 *
 * Tavelle sends pushes with no content: the push only wakes the phone, which
 * then asks Tavelle what is new. That means nothing about a customer passes
 * through Apple's, Google's or Mozilla's servers, and there is no payload to
 * encrypt. All that is needed is to prove who is sending (VAPID, RFC 8292):
 * a short-lived token signed with the server's private key.
 */

export type VapidKeys = {
  /** The public key: a base64url P-256 point, uncompressed (65 bytes). */
  publicKey: string;
  /** The private key: the base64url 32-byte scalar. A secret. */
  privateKey: string;
  /** A mailto: or https: address the push service can use to reach the sender. */
  subject: string;
};

const encoder = new TextEncoder();

function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The private key as WebCrypto wants it. The public point supplies x and y. */
async function signingKey(keys: VapidKeys): Promise<CryptoKey> {
  const point = fromBase64Url(keys.publicKey);
  if (point.length !== 65 || point[0] !== 4) throw new Error("VAPID public key is not a P-256 point");
  return crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(point.slice(1, 33)),
      y: toBase64Url(point.slice(33, 65)),
      d: keys.privateKey,
      ext: true,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/**
 * The Authorization header for one push service. The token is only good for
 * that service's origin and for twelve hours.
 */
export async function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  now: Date = new Date(),
): Promise<string> {
  const header = toBase64Url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = toBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now.getTime() / 1000) + 12 * 60 * 60,
        sub: keys.subject,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    await signingKey(keys),
    encoder.encode(unsigned),
  );
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${keys.publicKey}`;
}

export type PushResult = "sent" | "gone" | "failed";
export type PushUrgency = "very-low" | "low" | "normal" | "high";

/**
 * Wakes one phone or browser. "gone" means the person turned notifications off
 * or removed the app, so the subscription should be forgotten.
 */
export async function sendEmptyPush(
  endpoint: string,
  keys: VapidKeys,
  send: typeof fetch = fetch,
  urgency: PushUrgency = "normal",
): Promise<PushResult> {
  try {
    const res = await send(endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuthorization(endpoint, keys),
        // Keep trying for a day if the phone is off; after that it is old news.
        TTL: "86400",
        Urgency: urgency,
        "Content-Length": "0",
      },
    });
    if (res.status === 404 || res.status === 410) return "gone";
    if (!res.ok) {
      let host = "unknown";
      try {
        host = new URL(endpoint).host;
      } catch {
        // Ignore invalid URL parse while logging status safely.
      }
      console.error(JSON.stringify({ type: "webpush_failed", status: res.status, host }));
      return "failed";
    }
    return "sent";
  } catch (err) {
    console.error(JSON.stringify({ type: "webpush_error", message: String(err) }));
    return "failed";
  }
}
