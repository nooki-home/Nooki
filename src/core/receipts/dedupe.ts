// R3 duplicate detection (architecture §4 step 5, REV-04, journey J4). A receipt is a duplicate when:
//   same_file                   a page has the same sha256 as another receipt's capture (any status;
//                               the earlier receipt by id wins, so two copies never flag each other)
//   same_receipt_number         an approved/auto-approved receipt has the same retailer + receipt no. + date
//   same_time_and_total         an approved/auto-approved receipt has the same retailer + time within ±3 min
//                               + same printed total
//   same_date_and_total_no_time either side prints no time: same retailer + date + printed total (J4 edge
//                               case "identical retailer/date/total → flagged, reviewer decides")
// Checks 2-4 also compare against receipts that are not settled yet (processing / needs_review, e.g. two photos of
// one receipt uploaded together): the earlier receipt id wins and the later one is flagged. Rejected and duplicate
// receipts are never a twin. `recheckDuplicate` runs the same test again at approval time.
// A receipt is never a duplicate of itself (a retry re-reads the same receipt id: idempotent).
import type { ReceiptStatus } from "../domain/types.ts";
import { isIsoDate, parseIsoTimestamp, sgtDate } from "../dates.ts";
import { DUPLICATE_TIME_WINDOW_MS } from "./rules.ts";
import type { DedupeRecord, DuplicateResult } from "./types.ts";

const SETTLED: ReadonlySet<ReceiptStatus | undefined> = new Set<ReceiptStatus | undefined>(["approved", "auto_approved"]);

// Statuses that never count as a twin for checks 2-4 (the owner threw them away, or they are twins themselves).
const NEVER_TWIN: ReadonlySet<ReceiptStatus | undefined> = new Set<ReceiptStatus | undefined>(["rejected", "duplicate"]);

/** The SGT calendar date of a purchase: a bare date as written, a timestamp as the date of its instant in SGT. */
function dateOf(purchasedAt: string | undefined): string | undefined {
  if (!purchasedAt) return undefined;
  if (purchasedAt.length === 10) return isIsoDate(purchasedAt) ? purchasedAt : undefined;
  const ms = parseIsoTimestamp(purchasedAt);
  return ms === null ? undefined : sgtDate(ms);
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
  // Twins: settled receipts, and unsettled ones with an earlier id (the earlier one wins, so two never flag each other).
  const settled = pool
    .filter((o) => o.retailerId === candidate.retailerId && (SETTLED.has(o.status) || (!NEVER_TWIN.has(o.status) && o.receiptId < candidate.receiptId)))
    .sort((a, b) => (a.receiptId < b.receiptId ? -1 : a.receiptId > b.receiptId ? 1 : 0));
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

/**
 * Run the duplicate test again when the owner approves, with the receipt's current (possibly edited) header and
 * the receipts as they are now: another copy may have settled, or been added, since extraction.
 */
export function recheckDuplicate(candidate: DedupeRecord, others: readonly DedupeRecord[]): DuplicateResult {
  return findDuplicate(candidate, others);
}
