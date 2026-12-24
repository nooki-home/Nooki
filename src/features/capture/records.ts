// Capture-side records (data-contract section 4.3): capture.json, its page files, retry-<n>.json, and the R3
// file check the app runs before saving (architecture section 3 step 3). Pure apart from sha256 (WebCrypto).
import { buildPath } from "../../core/paths.ts";
import type { CaptureData, CaptureChannelV1, CapturePage, RetryData } from "../../core/receipts/types.ts";
import type { Receipt } from "../../core/domain/types.ts";

/** Lower-case hex sha256 of the bytes that will be stored. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface PreparedPage {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "application/pdf";
  sha256: string;
  width?: number;
  height?: number;
}

export interface FileDuplicate {
  /** Page number (1-based) in the new capture. */
  page: number;
  /** The receipt that already holds these bytes, or null when the same file is picked twice in this capture. */
  receiptId: string | null;
  /** When that receipt was captured (ISO), for "You added this receipt on 12 Dec". */
  capturedAt?: string;
}

/**
 * R3 file check: a page whose sha256 is already in any capture (whatever its status), or that repeats an
 * earlier page of the same new capture. The receipt reader checks again; this is the early warning.
 */
export function findFileDuplicates(
  hashes: readonly string[],
  receipts: ReadonlyArray<Pick<Receipt, "id" | "pages" | "createdAt">>,
): FileDuplicate[] {
  const known = new Map<string, Pick<Receipt, "id" | "createdAt">>();
  for (const r of [...receipts].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    for (const p of r.pages ?? []) {
      const h = p.sha256.toLowerCase();
      if (!known.has(h)) known.set(h, r);
    }
  }
  const out: FileDuplicate[] = [];
  const seen = new Set<string>();
  hashes.forEach((raw, i) => {
    const h = raw.toLowerCase();
    const hit = known.get(h);
    if (hit) out.push({ page: i + 1, receiptId: hit.id, capturedAt: hit.createdAt });
    else if (seen.has(h)) out.push({ page: i + 1, receiptId: null });
    seen.add(h);
  });
  return out;
}

/** Repo file name of page `index` (0-based). A PDF is always the one page `receipt.pdf`. */
export function pageFileName(index: number, mimeType: PreparedPage["mimeType"]): "p1.jpg" | "p2.jpg" | "p3.jpg" | "receipt.pdf" {
  if (mimeType === "application/pdf") return "receipt.pdf";
  if (index < 0 || index > 2) throw new RangeError("a receipt has at most 3 photo pages");
  return (["p1.jpg", "p2.jpg", "p3.jpg"] as const)[index];
}

export function captureChannelFor(source: "camera" | "upload", pages: readonly Pick<PreparedPage, "mimeType">[]): CaptureChannelV1 {
  if (pages.some((p) => p.mimeType === "application/pdf")) return "app_upload_pdf";
  return source === "camera" ? "app_camera" : "app_upload_image";
}

/** The capture record and the page files to store with it (paths from src/core/paths). */
export function buildCapture(input: {
  receiptId: string;
  channel: CaptureChannelV1;
  pages: readonly PreparedPage[];
  capturedAt: string;
}): { capture: CaptureData; files: Array<{ path: string; bytes: Uint8Array; mimeType: PreparedPage["mimeType"] }> } {
  if (input.channel === "manual_entry") throw new RangeError("use buildManualCapture for manual entry");
  if (input.pages.length === 0 || input.pages.length > 3) throw new RangeError("a capture has 1 to 3 pages");
  if (input.pages.some((p) => p.mimeType === "application/pdf") && input.pages.length !== 1) {
    throw new RangeError("a PDF receipt is a single page");
  }
  const files = input.pages.map((p, i) => ({
    path: buildPath("inbox.page", { receiptId: input.receiptId, file: pageFileName(i, p.mimeType) }),
    bytes: p.bytes,
    mimeType: p.mimeType,
  }));
  const pages: CapturePage[] = input.pages.map((p, i) => {
    const page: CapturePage = { path: files[i].path, mimeType: p.mimeType, byteSize: p.bytes.length, sha256: p.sha256 };
    if (p.width !== undefined) page.width = p.width;
    if (p.height !== undefined) page.height = p.height;
    return page;
  });
  return { capture: { receiptId: input.receiptId, captureChannel: input.channel, pages, capturedAt: input.capturedAt }, files };
}

/** Manual entry: a capture with no pages; the reader skips it and the receipt goes straight to review. */
export function buildManualCapture(receiptId: string, capturedAt: string): CaptureData {
  return { receiptId, captureChannel: "manual_entry", pages: [], capturedAt };
}

/** Folder the receipt reader writes this receipt's results into (what the app watches). */
export function resultFolder(receiptId: string): string {
  const review = buildPath("receipt.review", { receiptId });
  return review.slice(0, review.lastIndexOf("/") + 1);
}

/**
 * The next read request: retry-<n> asks for run n and is answered by extraction-<n>, so n is one more than the
 * newest extraction or retry (the capture is request 1).
 */
export function nextRetry(receipt: Pick<Receipt, "id" | "readRequest">, opts: { opus: boolean; reason: string }): RetryData {
  const n = (receipt.readRequest ?? 1) + 1;
  const data: RetryData = { receiptId: receipt.id, n, reason: opts.reason.slice(0, 2000) };
  if (opts.opus) data.model = "opus";
  return data;
}

/** A receipt can be read again when it has photos, is not settled, and the last read failed or is overdue. */
export function canRetry(
  receipt: Pick<Receipt, "status" | "pages" | "latestExtraction" | "captureChannel">,
  waitedTooLong: boolean,
): boolean {
  if (!receipt.pages?.length || receipt.captureChannel === "manual_entry") return false;
  if (receipt.status === "processing") return waitedTooLong;
  if (receipt.status !== "needs_review") return false;
  return receipt.latestExtraction !== undefined && receipt.latestExtraction.status !== "succeeded";
}

/** How long the app watches a receipt folder for the reader's result (sync-design section 8). */
export const WATCH_MS = 15 * 60 * 1000;
