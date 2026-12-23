import { test } from "node:test";
import assert from "node:assert/strict";
import { findDuplicate } from "./dedupe.ts";
import { DUPLICATE_TIME_WINDOW_MS } from "./rules.ts";
import { RC, RC_EARLIER, RC_LATER } from "./testing/fixtures.ts";
import type { DedupeRecord } from "./types.ts";

const candidate: DedupeRecord = {
  receiptId: RC,
  sha256s: ["aa11"],
  retailerId: "fairprice",
  receiptNumber: "FP 0012345",
  purchasedAt: "2026-12-21T18:42:00+08:00",
  printedTotal: 1065,
};
const other = (p: Partial<DedupeRecord>): DedupeRecord => ({
  receiptId: RC_EARLIER,
  sha256s: ["ff99"],
  status: "approved",
  retailerId: "fairprice",
  receiptNumber: "FP 0099999",
  purchasedAt: "2026-12-10T09:00:00+08:00",
  printedTotal: 999,
  ...p,
});

test("R3 window is ±3 minutes", () => {
  assert.equal(DUPLICATE_TIME_WINDOW_MS, 180_000);
});

test("R3 duplicate cases", () => {
  const rows: Array<[string, DedupeRecord, DedupeRecord[], string | undefined]> = [
    // 1. same file (sha256), any status of the earlier capture
    ["1 same file as an earlier capture", candidate, [other({ sha256s: ["AA11"], status: "needs_review" })], "same_file"],
    // 2. same retailer + receipt number + date as an approved receipt (different file: photo vs PDF)
    ["2 same retailer + receipt no. + date", candidate, [other({ receiptNumber: "fp0012345", purchasedAt: "2026-12-21T20:00:00+08:00" })], "same_receipt_number"],
    // 3. same retailer + time within ±3 min + same total as an auto-approved receipt
    ["3 same retailer + time +3:00 + total", candidate, [other({ status: "auto_approved", receiptNumber: undefined, purchasedAt: "2026-12-21T18:45:00+08:00", printedTotal: 1065 })], "same_time_and_total"],
    // 4. J4 edge: no time printed, identical retailer/date/total, no receipt no. → flagged, reviewer decides
    ["4 no time: same retailer + date + total", { ...candidate, receiptNumber: undefined, purchasedAt: "2026-12-21" }, [other({ receiptNumber: undefined, purchasedAt: "2026-12-21T11:00:00+08:00", printedTotal: 1065 })], "same_date_and_total_no_time"],
    // 5. J4: duplicate arrives after the first was already approved → still flagged (the approved one is untouched)
    ["5 later file copy of an approved receipt", { ...candidate, receiptId: RC_EARLIER }, [other({ receiptId: RC, sha256s: ["aa11"], status: "approved" })], "same_file"],
  ];
  for (const [name, c, pool, reason] of rows) {
    const r = findDuplicate(c, pool);
    assert.equal(r.isDuplicate, true, name);
    assert.equal(r.reason, reason, name);
    assert.equal(r.duplicateOfReceiptId, pool[0].receiptId, name);
  }
});

test("R3 not-duplicate cases", () => {
  const rows: Array<[string, DedupeRecord, DedupeRecord[]]> = [
    ["no other receipts", candidate, []],
    ["itself (retry re-reads the same receipt)", candidate, [{ ...candidate, status: "needs_review" }]],
    ["same file but the other capture is later and unsettled (the later one is the duplicate)", candidate, [other({ receiptId: RC_LATER, sha256s: ["aa11"], status: "processing" })]],
    ["receipt no. matches a receipt still in review", candidate, [other({ status: "needs_review", receiptNumber: "FP 0012345", purchasedAt: "2026-12-21T18:42:00+08:00" })]],
    ["receipt no. matches a rejected receipt", candidate, [other({ status: "rejected", receiptNumber: "FP 0012345", purchasedAt: "2026-12-21T18:42:00+08:00" })]],
    ["same receipt no., different date", candidate, [other({ receiptNumber: "FP 0012345", purchasedAt: "2026-12-20T18:42:00+08:00" })]],
    ["same receipt no. and date, other retailer", candidate, [other({ retailerId: "giant", receiptNumber: "FP 0012345", purchasedAt: "2026-12-21T18:42:00+08:00" })]],
    ["time +3:01 with same total", candidate, [other({ purchasedAt: "2026-12-21T18:45:01+08:00", printedTotal: 1065 })]],
    ["time within window but different total", candidate, [other({ purchasedAt: "2026-12-21T18:43:00+08:00", printedTotal: 1066 })]],
    ["no retailer on the candidate (only the file check applies)", { ...candidate, retailerId: undefined }, [other({ receiptNumber: "FP 0012345", purchasedAt: "2026-12-21T18:42:00+08:00" })]],
  ];
  for (const [name, c, pool] of rows) assert.deepEqual(findDuplicate(c, pool), { isDuplicate: false }, name);
});

test("R3 time window boundary: -3:00 is a duplicate", () => {
  const r = findDuplicate(candidate, [other({ purchasedAt: "2026-12-21T18:39:00+08:00", printedTotal: 1065 })]);
  assert.equal(r.reason, "same_time_and_total");
  // timestamps in Z compare as instants
  const z = findDuplicate(candidate, [other({ purchasedAt: "2026-12-21T10:44:00Z", printedTotal: 1065 })]);
  assert.equal(z.reason, "same_time_and_total");
});
