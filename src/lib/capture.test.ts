import test from "node:test";
import assert from "node:assert/strict";
import { plainDetail } from "./capture.ts";
import { readableDates, shortDate } from "./format.ts";

test("saved check details read as plain words", () => {
  assert.equal(plainDetail("Computed S$35.10 vs printed S$35.50 (diff S$0.40)"), "Lines add up to S$35.10, the receipt says S$35.50 (S$0.40 apart)");
  assert.equal(plainDetail("Computed S$35.50 vs printed S$35.50 (diff S$0.00)"), "Lines and printed total are both S$35.50");
  assert.equal(plainDetail("Missing retailer and date"), "No store or date found");
  assert.equal(plainDetail("Unmatched line(s): 2"), "Line 2 not matched to a product");
  assert.equal(plainDetail("Unmatched line(s): 2, 5"), "Lines 2, 5 not matched to a product");
  assert.equal(plainDetail("Cannot reconcile: no total"), "Cannot reconcile: no total");
});

test("ISO dates in saved texts become readable; anything else is left alone", () => {
  assert.equal(readableDates("ends in 9 days, on 2026-11-26."), "ends in 9 days, on 26 Nov 2026.");
  assert.equal(readableDates("model 2026-99-99"), "model 2026-99-99");
  assert.equal(shortDate("2026-11-11", "2026-11-17"), "11 Nov");
  assert.equal(shortDate("2025-11-11", "2026-11-17"), "11 Nov 2025");
});
