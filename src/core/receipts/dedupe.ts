// R3 duplicate detection (architecture §4 step 5, REV-04, journey J4). A receipt is a duplicate when:
//   same_file                   a page has the same sha256 as another receipt's capture (any status;
//                               the earlier receipt by id wins, so two copies never flag each other)
//   same_receipt_number         an approved/auto-approved receipt has the same retailer + receipt no. + date
//   same_time_and_total         an approved/auto-approved receipt has the same retailer + time within ±3 min
//                               + same printed total
//   same_date_and_total_no_time either side prints no time: same retailer + date + printed total (J4 edge
//                               case "identical retailer/date/total → flagged, reviewer decides")
// A receipt is never a duplicate of itself (a retry re-reads the same receipt id: idempotent).
import type { ReceiptStatus } from "../domain/types.ts";
import { parseIsoTimestamp } from "../dates.ts";
import { DUPLICATE_TIME_WINDOW_MS } from "./rules.ts";
import type { DedupeRecord, DuplicateResult } from "./types.ts";

const SETTLED: ReadonlySet<ReceiptStatus | undefined> = new Set<ReceiptStatus | undefined>(["approved", "auto_approved"]);

function dateOf(purchasedAt: string | undefined): string | undefined {
  return purchasedAt && /^\d{4}-\d{2}-\d{2}/.test(purchasedAt) ? purchasedAt.slice(0, 10) : undefined;
}

function timeOf(purchasedAt: string | undefined): number | undefined {
  if (!purchasedAt || purchasedAt.length <= 10) return undefined;
  return parseIsoTimestamp(purchasedAt) ?? undefined;
}

function receiptNo(s: string | undefined): string | undefined {
  const t = s?.replace(/\s+/g, "").toUpperCase();
  return t ? t : undefined;
}

export function findDuplicate(candidate: DedupeRecord, others: readonly DedupeRecord[]): DuplicateResult {
  const pool = others.filter((o) => o.receiptId !== candidate.receiptId);
  const mine = new Set(candidate.sha256s.map((h) => h.toLowerCase()));

  // 1. Same file.
  for (const o of [...pool].sort((a, b) => (a.receiptId < b.receiptId ? -1 : 1))) {
    const earlierOrSettled = o.receiptId < candidate.receiptId || SETTLED.has(o.status);
    if (earlierOrSettled && o.sha256s.some((h) => mine.has(h.toLowerCase()))) {
      return { isDuplicate: true, duplicateOfReceiptId: o.receiptId, reason: "same_file" };
    }
  }

  if (!candidate.retailerId) return { isDuplicate: false };
  const settled = pool.filter((o) => SETTLED.has(o.status) && o.retailerId === candidate.retailerId);
  const cDate = dateOf(candidate.purchasedAt);
  const cNo = receiptNo(candidate.receiptNumber);
  const cTime = timeOf(candidate.purchasedAt);

  // 2. Same retailer + receipt number + date.
  if (cNo && cDate) {
    const hit = settled.find((o) => receiptNo(o.receiptNumber) === cNo && dateOf(o.purchasedAt) === cDate);
    if (hit) return { isDuplicate: true, duplicateOfReceiptId: hit.receiptId, reason: "same_receipt_number" };
  }

  if (candidate.printedTotal === undefined) return { isDuplicate: false };
  for (const o of settled) {
    if (o.printedTotal !== candidate.printedTotal) continue;
    const oTime = timeOf(o.purchasedAt);
    // 3. Same retailer + time ±3 min + total.
    if (cTime !== undefined && oTime !== undefined) {
      if (Math.abs(cTime - oTime) <= DUPLICATE_TIME_WINDOW_MS) {
        return { isDuplicate: true, duplicateOfReceiptId: o.receiptId, reason: "same_time_and_total" };
      }
    } else if (cDate !== undefined && cDate === dateOf(o.purchasedAt)) {
      // 4. No time on one side: same retailer + date + total.
      return { isDuplicate: true, duplicateOfReceiptId: o.receiptId, reason: "same_date_and_total_no_time" };
    }
  }
  return { isDuplicate: false };
}
