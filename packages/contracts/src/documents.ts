import { z } from "zod";

/**
 * Documents: every file the business holds. Customer files (sent either way,
 * optionally on a project) and the business's own library (never shown to
 * customers). Only common work files are accepted; programs and scripts are
 * refused, since nothing scans uploads for viruses.
 */

export const DocumentOps = {
  list: "documents.list",
  libraryUpload: "documents.libraryUpload",
  libraryRemove: "documents.libraryRemove",
} as const;

export const FileKindSchema = z.enum([
  "pdf",
  "image",
  "document",
  "spreadsheet",
  "slides",
  "design",
  "video",
  "audio",
  "archive",
  "font",
  "other",
]);
export type FileKind = z.infer<typeof FileKindSchema>;

/** Every extension that may be uploaded, and what kind of file it is. */
const EXTENSIONS: Record<string, Exclude<FileKind, "other">> = {
  pdf: "pdf",
  // Writing
  doc: "document",
  docx: "document",
  odt: "document",
  rtf: "document",
  txt: "document",
  md: "document",
  pages: "document",
  // Numbers
  xls: "spreadsheet",
  xlsx: "spreadsheet",
  ods: "spreadsheet",
  csv: "spreadsheet",
  numbers: "spreadsheet",
  // Slides
  ppt: "slides",
  pptx: "slides",
  odp: "slides",
  key: "slides",
  // Pictures
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  heic: "image",
  heif: "image",
  avif: "image",
  tif: "image",
  tiff: "image",
  bmp: "image",
  svg: "image",
  // Design
  psd: "design",
  ai: "design",
  eps: "design",
  indd: "design",
  fig: "design",
  sketch: "design",
  xd: "design",
  // Video and sound
  mp4: "video",
  mov: "video",
  m4v: "video",
  webm: "video",
  avi: "video",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  aac: "audio",
  ogg: "audio",
  flac: "audio",
  // Fonts and bundles
  ttf: "font",
  otf: "font",
  woff: "font",
  woff2: "font",
  zip: "archive",
};

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** What kind of file a name is. Files from before the allowlist may be "other". */
export function fileKindOf(name: string): FileKind {
  return EXTENSIONS[fileExtension(name)] ?? "other";
}

/** Why a file can't be added, or null when its type is fine. */
export function fileTypeBlocker(name: string): string | null {
  const ext = fileExtension(name);
  if (EXTENSIONS[ext]) return null;
  return ext
    ? `.${ext} files can’t be added. Documents, spreadsheets, slides, PDFs, images, design files, video, audio, fonts and .zip are fine.`
    : "That file has no type at the end of its name, like .pdf or .jpg, so it can’t be added.";
}

/** For a file input's `accept`. */
export const FILE_ACCEPT = Object.keys(EXTENSIONS)
  .map((e) => `.${e}`)
  .join(",");

export const FILE_KIND_LABEL: Record<FileKind, string> = {
  pdf: "PDF",
  image: "Image",
  document: "Document",
  spreadsheet: "Spreadsheet",
  slides: "Slides",
  design: "Design file",
  video: "Video",
  audio: "Audio",
  archive: "Zip",
  font: "Font",
  other: "File",
};

/* ——— Previews ——— */

/** The types shown in the browser. SVG never is: it can carry script. */
const PREVIEW_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
};

/** The type a file is served as for a preview, or null when it only downloads. */
export function previewTypeOf(name: string): string | null {
  return PREVIEW_TYPES[fileExtension(name)] ?? null;
}

const startsWith = (bytes: Uint8Array, sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);

/**
 * Whether a file's first bytes really are the type its name says, so a renamed
 * file is never shown as something it isn't.
 */
export function bytesMatchType(type: string, bytes: Uint8Array): boolean {
  switch (type) {
    case "image/png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "image/gif":
      return startsWith(bytes, [0x47, 0x49, 0x46, 0x38]);
    case "image/webp":
      return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
    case "application/pdf":
      return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    default:
      return false;
  }
}

/* ——— What travels ——— */

export const MAX_LIBRARY_FILES = 500;

export const DocumentViewSchema = z.enum(["all", "from_customers", "shared", "private", "library"]);
export type DocumentView = z.infer<typeof DocumentViewSchema>;

export const DocumentSchema = z.object({
  id: z.string(),
  /** A customer's file, or one in the business's own library. */
  source: z.enum(["customer", "library"]),
  name: z.string(),
  size: z.number(),
  kind: FileKindSchema,
  /** Opens in the browser rather than downloading. */
  preview: z.boolean(),
  createdAt: z.string(),
  from: z.enum(["business", "customer"]),
  byName: z.string().nullable(),
  /** Whether the customer can see it. Their own files always; library files never. */
  shared: z.boolean(),
  customerId: z.string().nullable(),
  customerName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  /** Sent for approval or signature: kept as the record, so it can't be hidden or removed. */
  locked: z.boolean(),
});
export type DocumentItem = z.infer<typeof DocumentSchema>;
