// Receipt photo sizing (data-contract section 5, architecture section 3 step 2). Pure: the browser part that
// draws on a canvas lives in canvas.ts and hands an `encode` function to `encodeWithinCap`.
//
// Rule: re-encode to JPEG, long edge <= 2,400 px and short edge <= 1,200 px, quality stepped 0.8 -> 0.5 until
// the file is <= 400 KB. If 0.5 is still too large (a very busy photo), the picture is made smaller and the
// quality steps run again; the dimensions never grow. PDFs are stored as they are when <= 2 MB.

export const MAX_PHOTO_BYTES = 400 * 1024;
export const MAX_PDF_BYTES = 2 * 1024 * 1024;
export const LONG_EDGE_PX = 2400;
export const SHORT_EDGE_PX = 1200;
export const MAX_PAGES = 3;
export const QUALITY_STEPS: readonly number[] = [0.8, 0.7, 0.6, 0.5];
/** Extra shrink factors tried when quality 0.5 at full size is still over the cap. */
export const SHRINK_STEPS: readonly number[] = [1, 0.8, 0.64, 0.5];

export interface Size {
  width: number;
  height: number;
}

/** Largest size within the long/short edge limits that keeps the aspect ratio (never upscales). */
export function targetSize(width: number, height: number, shrink = 1): Size {
  if (!(width > 0 && height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw new RangeError("image has no size");
  }
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const scale = Math.min(1, LONG_EDGE_PX / long, SHORT_EDGE_PX / short) * shrink;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type Encode = (size: Size, quality: number) => Promise<Uint8Array>;

export type EncodeResult =
  | { ok: true; bytes: Uint8Array; size: Size; quality: number; tries: number }
  | { ok: false; reason: "too_large"; smallestBytes: number; tries: number };

/**
 * Encode at each quality step, then at each smaller size, until the bytes fit `cap`. The first fit wins, so a
 * photo that is small enough at 0.8 keeps 0.8 (the best readable copy within the cap).
 */
export async function encodeWithinCap(original: Size, encode: Encode, cap = MAX_PHOTO_BYTES): Promise<EncodeResult> {
  let tries = 0;
  let smallest = Infinity;
  for (const shrink of SHRINK_STEPS) {
    const size = targetSize(original.width, original.height, shrink);
    for (const quality of QUALITY_STEPS) {
      const bytes = await encode(size, quality);
      tries++;
      smallest = Math.min(smallest, bytes.length);
      if (bytes.length > 0 && bytes.length <= cap) return { ok: true, bytes, size, quality, tries };
    }
  }
  return { ok: false, reason: "too_large", smallestBytes: smallest, tries };
}

export type PickedKind = "image" | "pdf" | "unsupported";

/** What a picked file is, by MIME type and, when the browser gives none, by its name. HEIC is decoded like any image. */
export function pickedKind(file: { type: string; name: string }): PickedKind {
  const t = file.type.toLowerCase();
  const n = file.name.toLowerCase();
  if (t === "application/pdf" || (!t && n.endsWith(".pdf"))) return "pdf";
  if (t.startsWith("image/") || (!t && /\.(jpe?g|png|webp|heic|heif|gif)$/.test(n))) return "image";
  return "unsupported";
}

/**
 * Check a selection before any work: at most 3 photos, or exactly one PDF on its own, PDF within 2 MB.
 * Returns the problem in words, or null.
 */
export function selectionProblem(files: ReadonlyArray<{ type: string; name: string; size: number }>): string | null {
  if (files.length === 0) return "No file was chosen.";
  const kinds = files.map(pickedKind);
  if (kinds.includes("unsupported")) return "Only photos (JPEG, PNG, HEIC) and PDF receipts can be added.";
  if (kinds.includes("pdf")) {
    if (files.length > 1) return "Add a PDF receipt on its own, not together with other files.";
    if (files[0].size > MAX_PDF_BYTES) return "This PDF is larger than 2 MB, so it cannot be stored. Take a photo of the receipt instead.";
    return null;
  }
  if (files.length > MAX_PAGES) return `A receipt can have at most ${MAX_PAGES} photos. Pick the ${MAX_PAGES} that show the whole receipt.`;
  return null;
}
