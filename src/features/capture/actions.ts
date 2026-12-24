// Capture writes through the store (data-contract section 4.3). Every write goes through store.put / putFile,
// which validate the record and refuse paths the app does not own.
import type { Dataset } from "../../core/domain/dataset.ts";
import type { Receipt } from "../../core/domain/types.ts";
import { newId } from "../../core/ids.ts";
import { toSgtIso } from "../../core/dates.ts";
import type { NookiStore } from "../../storage/store.ts";
import { buildCapture, buildManualCapture, captureChannelFor, nextRetry, resultFolder, WATCH_MS, type PreparedPage } from "./records.ts";

/** The store for writes, or an error in words when this device could not open its storage. */
export function writable(store: NookiStore<Dataset> | null): NookiStore<Dataset> {
  if (!store) throw new Error("This device's storage could not be opened, so nothing can be saved here.");
  return store;
}

const isCreateOnce = (e: unknown) => (e as { code?: unknown } | null)?.code === "create_once";

/**
 * Save a captured receipt: the page files first, then capture.json (the sync engine sends a capture only together
 * with all its pages, so the reader never sees a capture without its photo). Then watch the result folder.
 */
export async function saveCapture(store: NookiStore<Dataset>, pages: readonly PreparedPage[], source: "camera" | "upload"): Promise<string> {
  const now = Date.now();
  const receiptId = newId("rc", now);
  const { capture, files } = buildCapture({ receiptId, channel: captureChannelFor(source, pages), pages, capturedAt: toSgtIso(now) });
  for (const f of files) await store.putFile(f.path, f.bytes, f.mimeType);
  await store.put("receipt.capture", { id: receiptId, data: capture });
  store.sync.watch([resultFolder(receiptId)], now + WATCH_MS);
  return receiptId;
}

/** Manual entry: a capture with no pages (the reader skips it) and a review file holding the store and date. */
export async function startManualReceipt(store: NookiStore<Dataset>, input: { retailerId: string; date: string }): Promise<string> {
  const now = Date.now();
  const receiptId = newId("rc", now);
  await store.put("receipt.capture", { id: receiptId, data: buildManualCapture(receiptId, toSgtIso(now)) });
  await store.put("receipt.review", {
    id: receiptId,
    data: { receiptId, header: { retailerId: input.retailerId, purchasedAt: input.date }, reviewLines: [], adjustments: [] },
  });
  return receiptId;
}

/** Ask the reader to read a receipt again (retry-<n>.json, create-once), optionally with Opus, and watch for the result. */
export async function requestRetry(store: NookiStore<Dataset>, receipt: Receipt, opus: boolean): Promise<number> {
  const failed = receipt.latestExtraction && receipt.latestExtraction.status !== "succeeded";
  let data = nextRetry(receipt, { opus, reason: failed ? `Read failed (${receipt.latestExtraction?.status}); asked again from the app` : "No result yet; asked again from the app" });
  // Another device may have asked already (its retry not synced here yet): take the next number.
  for (let attempt = 0; ; attempt++) {
    try {
      await store.put("receipt.retry", { id: receipt.id, data });
      break;
    } catch (e) {
      if (!isCreateOnce(e) || attempt >= 3) throw e;
      data = { ...data, n: data.n + 1 };
    }
  }
  store.sync.watch([resultFolder(receipt.id)], Date.now() + WATCH_MS);
  return data.n;
}
