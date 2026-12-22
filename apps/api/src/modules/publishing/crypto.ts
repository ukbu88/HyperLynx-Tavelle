import { sha256Hex } from "../../lib/hash.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + "=".repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Generate a scoped, revocable connector secret shown once at creation time. */
export async function generateConnectorCredential(): Promise<{
  secret: string;
  prefix: string;
  hash: string;
}> {
  const random = crypto.getRandomValues(new Uint8Array(32));
  const secret = `tvl_conn_${toBase64Url(random)}`;
  const prefix = secret.slice(0, 16);
  const hash = await sha256Hex(secret);
  return { secret, prefix, hash };
}

async function deriveAesKey(keyMaterial: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(keyMaterial));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/** Encrypt a connector secret at rest in D1 using AES-GCM. */
export async function encryptSecret(
  plaintext: string,
  keyMaterial: string,
): Promise<string> {
  const key = await deriveAesKey(keyMaterial);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    enc.encode(plaintext),
  );
  return `${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipher))}`;
}

/** Decrypt a stored connector secret so Tavelle can sign outbound requests. */
export async function decryptSecret(
  ciphertext: string,
  keyMaterial: string,
): Promise<string> {
  const dot = ciphertext.indexOf(".");
  if (dot <= 0) throw new Error("Invalid stored credential format");
  const iv = fromBase64Url(ciphertext.slice(0, dot));
  const data = fromBase64Url(ciphertext.slice(dot + 1));
  const key = await deriveAesKey(keyMaterial);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    data as BufferSource,
  );
  return dec.decode(plain);
}

/** Compute HMAC-SHA256 request signature (`sha256=<hex>`) over `${timestamp}.${rawBody}`. */
export async function signConnectorPayload(
  timestamp: string,
  rawBody: string,
  secret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`${timestamp}.${rawBody}`),
  );
  return `sha256=${toHex(new Uint8Array(sig))}`;
}

/** Constant-time equality comparison for signatures and hashes. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const DEFAULT_MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;

export async function verifyConnectorSignature(
  timestamp: string,
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  opts?: { maxAgeMs?: number; nowMs?: number },
): Promise<boolean> {
  if (!signatureHeader || !timestamp) return false;
  const parsedMs = Date.parse(timestamp);
  if (Number.isNaN(parsedMs)) return false;
  const nowMs = opts?.nowMs ?? Date.now();
  const maxAgeMs = opts?.maxAgeMs ?? DEFAULT_MAX_SIGNATURE_AGE_MS;
  if (Math.abs(nowMs - parsedMs) > maxAgeMs) return false;
  const expected = await signConnectorPayload(timestamp, rawBody, secret);
  return constantTimeEqual(expected, signatureHeader.trim());
}
