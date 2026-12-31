import type { OcpSecretManager } from "./adapters.js";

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

/** SHA-256 hex digest using standard Web Crypto (Node & Workers compatible). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return toHex(new Uint8Array(digest));
}

/** Constant-time equality comparison for signatures, digests, and tokens. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Compute HMAC-SHA256 request signature (`sha256=<hex>`) over `${timestamp}.${rawBody}`. */
export async function signOcpPayload(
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

export const DEFAULT_MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;

/** Verify HMAC-SHA256 signature and timestamp skew window. */
export async function verifyOcpSignature(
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
  const expected = await signOcpPayload(timestamp, rawBody, secret);
  return constantTimeEqual(expected, signatureHeader.trim());
}

async function deriveAesKey(keyMaterial: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(keyMaterial));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/** Encrypt a secret at rest using AES-GCM with a SHA-256 derived key. */
export async function encryptOcpSecret(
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

/** Decrypt an AES-GCM encrypted secret produced by `encryptOcpSecret`. */
export async function decryptOcpSecret(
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

/** Standard AES-GCM secret manager adapter derived from a host-supplied key string. */
export function createAesGcmSecretManager(keyMaterial: string): OcpSecretManager {
  return {
    encrypt: (plaintext) => encryptOcpSecret(plaintext, keyMaterial),
    decrypt: (ciphertext) => decryptOcpSecret(ciphertext, keyMaterial),
  };
}
