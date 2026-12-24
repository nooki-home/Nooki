// Browser side of photo compression: decode the picked image, draw it on a canvas at the target size and
// re-encode it as JPEG (which also drops EXIF, including location). Sizing rules are in compress.ts.
import { encodeWithinCap, MAX_PHOTO_BYTES, type Size } from "./compress.ts";

export class CompressError extends Error {}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; size: Size; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, size: { width: bmp.width, height: bmp.height }, close: () => bmp.close() };
    } catch {
      // Fall through to <img>, which some browsers decode more formats with.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, size: { width: img.naturalWidth, height: img.naturalHeight }, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new CompressError("This image could not be opened. Try a JPEG or PNG photo of the receipt.");
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new CompressError("This browser could not make a JPEG of the photo."));
        void blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
      },
      "image/jpeg",
      quality,
    );
  });
}

/** Re-encode one photo to a JPEG of at most 400 KB. */
export async function compressPhoto(file: Blob): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const img = await decode(file);
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new CompressError("This browser cannot resize photos.");
    const res = await encodeWithinCap(img.size, async (size, quality) => {
      canvas.width = size.width;
      canvas.height = size.height;
      // White under transparent PNG areas, so they do not turn black in the JPEG.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(img.source, 0, 0, size.width, size.height);
      return toJpeg(canvas, quality);
    });
    if (!res.ok) throw new CompressError(`This photo could not be made smaller than ${Math.round(MAX_PHOTO_BYTES / 1024)} KB.`);
    return { bytes: res.bytes, width: res.size.width, height: res.size.height };
  } finally {
    img.close();
  }
}
