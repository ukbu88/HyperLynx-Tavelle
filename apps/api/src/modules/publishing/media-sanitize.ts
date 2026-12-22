import {
  MAX_REPAIR_IMAGE_BYTES,
  REPAIR_IMAGE_MIME_TYPES,
  bytesMatchType,
  type RepairImageMimeType,
} from "@tavelle/contracts";

const EXT_BY_MIME: Record<RepairImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function extensionForMime(mime: RepairImageMimeType): string {
  return EXT_BY_MIME[mime];
}

export function normalizeRepairMime(file: {
  name: string;
  type: string;
}): RepairImageMimeType | null {
  const raw = file.type.trim().toLowerCase();
  if (raw === "image/jpg" || raw === "image/jpeg") return "image/jpeg";
  if (raw === "image/png") return "image/png";
  if (raw === "image/webp") return "image/webp";

  const ext = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return null;
}

export function validateRepairImage(
  file: { name: string; type: string; size: number },
  bytes: Uint8Array,
):
  | { ok: true; contentType: RepairImageMimeType; extension: string }
  | { ok: false; message: string } {
  if (file.size <= 0 || bytes.byteLength <= 0) {
    return { ok: false, message: "That image is empty." };
  }
  if (file.size > MAX_REPAIR_IMAGE_BYTES || bytes.byteLength > MAX_REPAIR_IMAGE_BYTES) {
    return {
      ok: false,
      message: `Images must be under ${Math.round(MAX_REPAIR_IMAGE_BYTES / (1024 * 1024))} MB.`,
    };
  }
  const contentType = normalizeRepairMime(file);
  if (!contentType || !REPAIR_IMAGE_MIME_TYPES.includes(contentType)) {
    return {
      ok: false,
      message: "Upload a JPEG, PNG or WebP image.",
    };
  }
  if (!bytesMatchType(contentType, bytes)) {
    return {
      ok: false,
      message: "The file contents don’t match its image format.",
    };
  }
  return { ok: true, contentType, extension: extensionForMime(contentType) };
}

/* ——— Pure-TS metadata stripping (Workers compatible, no native deps) ——— */

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Strip EXIF/XMP/IPTC/ICC APP1–APP15 segments (keeping APP0 JFIF) and COM
 * comments from a JPEG while keeping entropy-coded scan data untouched.
 */
function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }
  const out: Uint8Array[] = [bytes.subarray(0, 2)];
  let pos = 2;
  while (pos + 1 < bytes.byteLength) {
    if (bytes[pos] !== 0xff) {
      // Unexpected byte outside marker; keep remainder intact.
      out.push(bytes.subarray(pos));
      break;
    }
    // Skip marker fill bytes (0xFF padding).
    while (pos < bytes.byteLength && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.byteLength) break;
    const marker = bytes[pos]!;
    pos++;

    // Standalone markers without length field (TEM, RST0-RST7, SOI, EOI).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      out.push(new Uint8Array([0xff, marker]));
      if (marker === 0xd9) break;
      continue;
    }

    if (pos + 1 >= bytes.byteLength) break;
    const length = (bytes[pos]! << 8) | bytes[pos + 1]!;
    const segEnd = pos + length;
    if (length < 2 || segEnd > bytes.byteLength) {
      out.push(bytes.subarray(pos - 2));
      break;
    }

    // Start of Scan (0xDA): header + compressed image data to EOI.
    if (marker === 0xda) {
      out.push(bytes.subarray(pos - 2));
      break;
    }

    // Drop APP1–APP15 (0xE1–0xEF) and COM (0xFE).
    const isDrop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isDrop) {
      out.push(bytes.subarray(pos - 2, segEnd));
    }
    pos = segEnd;
  }
  return concatChunks(out);
}

const PNG_KEEP_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
]);

function readAscii(bytes: Uint8Array, offset: number, len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[offset + i] ?? 0);
  return s;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function writeU32LE(buf: Uint8Array, offset: number, value: number) {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

/**
 * Strip eXIf, tEXt, zTXt, iTXt, tIME and non-essential PNG chunks.
 */
function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength < 8) return bytes;
  const sig = bytes.subarray(0, 8);
  const isPng =
    sig[0] === 0x89 &&
    sig[1] === 0x50 &&
    sig[2] === 0x4e &&
    sig[3] === 0x47 &&
    sig[4] === 0x0d &&
    sig[5] === 0x0a &&
    sig[6] === 0x1a &&
    sig[7] === 0x0a;
  if (!isPng) return bytes;

  const out: Uint8Array[] = [sig];
  let pos = 8;
  while (pos + 12 <= bytes.byteLength) {
    const length = readU32BE(bytes, pos);
    const type = readAscii(bytes, pos + 4, 4);
    const chunkEnd = pos + 12 + length;
    if (chunkEnd > bytes.byteLength) break;
    if (PNG_KEEP_CHUNKS.has(type)) {
      out.push(bytes.subarray(pos, chunkEnd));
    }
    pos = chunkEnd;
    if (type === "IEND") break;
  }
  return concatChunks(out);
}

/**
 * Strip EXIF, XMP, and ICCP chunks from WebP RIFF containers and clear their
 * flags in VP8X when present.
 */
function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  if (
    bytes.byteLength < 12 ||
    readAscii(bytes, 0, 4) !== "RIFF" ||
    readAscii(bytes, 8, 4) !== "WEBP"
  ) {
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let pos = 12;
  while (pos + 8 <= bytes.byteLength) {
    const fourcc = readAscii(bytes, pos, 4);
    const size = readU32LE(bytes, pos + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = pos + 8 + paddedSize;
    if (chunkEnd > bytes.byteLength) break;
    if (fourcc !== "EXIF" && fourcc !== "XMP " && fourcc !== "ICCP") {
      const copy = bytes.slice(pos, chunkEnd);
      // Clear ICCP (bit 5), EXIF (bit 3), and XMP (bit 2) flags in VP8X header.
      if (fourcc === "VP8X" && size >= 1 && copy.byteLength > 8) {
        copy[8] = copy[8]! & ~(0x20 | 0x08 | 0x04);
      }
      chunks.push(copy);
    }
    pos = chunkEnd;
  }
  const body = concatChunks(chunks);
  const header = new Uint8Array(12);
  header.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  writeU32LE(header, 4, 4 + body.byteLength);
  header.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  return concatChunks([header, body]);
}

/**
 * Remove embedded EXIF/XMP/comment metadata before media is transmitted to
 * external websites.
 */
export function stripImageMetadata(
  bytes: Uint8Array,
  contentType: RepairImageMimeType,
): Uint8Array {
  if (contentType === "image/jpeg") return stripJpegMetadata(bytes);
  if (contentType === "image/png") return stripPngMetadata(bytes);
  if (contentType === "image/webp") return stripWebpMetadata(bytes);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
