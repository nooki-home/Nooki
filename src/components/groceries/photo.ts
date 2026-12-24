/** Re-encode a chosen photo as data-contract section 5 asks (JPEG, no EXIF, at most 400 KB where possible). */
export async function encodePhoto(file: File): Promise<{ bytes: Uint8Array; sha256: string }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const canvas = document.createElement("canvas");
  let scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height), 1200 / Math.min(bitmap.width, bitmap.height));
  let blob: Blob | null = null;
  for (let round = 0; round < 4; round++, scale *= 0.75) {
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.65, 0.5]) {
      blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size <= 400_000) break;
    }
    if (blob && blob.size <= 400_000) break;
  }
  bitmap.close();
  if (!blob) throw new Error("that photo could not be read");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return { bytes, sha256: Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("") };
}
