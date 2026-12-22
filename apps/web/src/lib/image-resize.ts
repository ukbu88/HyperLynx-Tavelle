/**
 * Client-side repair photo resizing so high-resolution phone photos stay well
 * under destination serverless request limits (e.g. Vercel's 4.5 MB JSON body cap).
 */
export async function compressRepairImage(
  file: File,
  opts?: {
    maxDimension?: number;
    quality?: number;
    passthroughBytes?: number;
  },
): Promise<File> {
  const maxDimension = opts?.maxDimension ?? 1600;
  const quality = opts?.quality ?? 0.82;
  const passthroughBytes = opts?.passthroughBytes ?? 450_000;

  if (typeof document === "undefined") return file;

  const type = file.type.toLowerCase();
  if (
    file.size <= passthroughBytes &&
    (type === "image/jpeg" || type === "image/webp")
  ) {
    return file;
  }

  let width = 0;
  let height = 0;
  let source: CanvasImageSource | null = null;
  let cleanup: (() => void) | null = null;

  try {
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      source = bitmap;
      cleanup = () => bitmap.close();
    } else {
      const url = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image decode failed"));
        el.src = url;
      });
      width = img.naturalWidth;
      height = img.naturalHeight;
      source = img;
      cleanup = () => URL.revokeObjectURL(url);
    }

    if (!width || !height || !source) return file;

    const longest = Math.max(width, height);
    const scale = longest > maxDimension ? maxDimension / longest : 1;
    const outW = Math.max(1, Math.round(width * scale));
    const outH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(source, 0, 0, outW, outH);

    const outMime = type === "image/webp" ? "image/webp" : "image/jpeg";
    const outExt = outMime === "image/webp" ? "webp" : "jpg";
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outMime, quality),
    );
    if (!blob || blob.size <= 0 || blob.size >= file.size) return file;

    const baseName = file.name.replace(/\.[^.]+$/, "") || "repair-photo";
    return new File([blob], `${baseName}.${outExt}`, { type: outMime });
  } catch {
    return file;
  } finally {
    cleanup?.();
  }
}
