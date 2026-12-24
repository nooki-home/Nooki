// Re-encode a picked photo to a small JPEG in the browser (data-contract section 5). Re-encoding drops EXIF.

export const PHOTO_MAX_BYTES = 400 * 1024;
const PDF_MAX_BYTES = 2 * 1024 * 1024;

/** Long edge at most 2400 px and short edge at most 1200 px, never enlarged; `shrink` scales further. */
export function fitSize(w: number, h: number, shrink = 1): { width: number; height: number } {
  const k = Math.min(1, 2400 / Math.max(w, h), 1200 / Math.min(w, h)) * shrink;
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

async function toJpeg(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("That file is not a photo this browser can read.");
  });
  const canvas = document.createElement("canvas");
  try {
    for (const shrink of [1, 0.75, 0.5, 0.35]) {
      const { width, height } = fitSize(img.width, img.height, shrink);
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      for (const q of [0.8, 0.65, 0.5]) {
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", q));
        if (blob && blob.size <= PHOTO_MAX_BYTES) return blob;
      }
    }
  } finally {
    img.close();
  }
  throw new Error("Could not make that photo small enough.");
}

export interface Upload {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "application/pdf";
  ext: "jpg" | "pdf";
  sha256: string;
}

export async function prepareUpload(file: File): Promise<Upload> {
  const pdf = file.type === "application/pdf";
  if (pdf && file.size > PDF_MAX_BYTES) throw new Error("That PDF is over 2 MB.");
  const bytes = new Uint8Array(await (pdf ? file : await toJpeg(file)).arrayBuffer());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return { bytes, mimeType: pdf ? "application/pdf" : "image/jpeg", ext: pdf ? "pdf" : "jpg", sha256 };
}
