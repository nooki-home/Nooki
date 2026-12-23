import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, evaluateD15, isPresentDate, type D15Input, type D15Line } from "./approve.ts";
import { reconcile } from "./reconcile.ts";
import { R1_TOLERANCE_CENTS } from "./rules.ts";
import { line, NOW_MS, PR_EGGS, PR_MILK } from "./testing/fixtures.ts";
import type { Identification } from "../domain/types.ts";

const exact = (source: Identification["source"] = "barcode_cache"): Identification => ({ source, confidence: 1, matchType: "exact" });
const KNOWN = new Set([PR_MILK, PR_EGGS]);
const LINES: D15Line[] = [
  { lineNo: 1, kind: "product", productId: PR_MILK, identification: exact() },
  { lineNo: 2, kind: "product", productId: PR_EGGS, identification: exact("receipt_alias") },
  { lineNo: 3, kind: "fee" },
];

/** Printed total 1065; computed from lines = 1065 + delta. */
function input(over: Partial<D15Input> = {}, delta = 0): D15Input {
  return {
    reconciliation: reconcile({ lines: [line(1, 740), line(2, 320), line(3, 5 + delta, { kind: "fee" })], adjustments: [], gstMode: "inclusive", gstAmount: 88, printedTotal: 1065 }),
    retailerId: "fairprice",
    purchasedAt: "2026-12-21T18:42:00+08:00",
    duplicate: { isDuplicate: false },
    lines: LINES,
    knownProductIds: KNOWN,
    nowMs: NOW_MS,
    ...over,
  };
}

const failed = (i: D15Input) => evaluateD15(i).checks.filter((c) => !c.passed).map((c) => c.rule);

test("D15 tolerance is 1 cent and not configurable", () => {
  assert.equal(R1_TOLERANCE_CENTS, 1);
});

test("D15 R1 tolerance edges: ±1 cent passes, ±2 cents fails", () => {
  const table: Array<[number, boolean]> = [[-3, false], [-2, false], [-1, true], [0, true], [1, true], [2, false], [3, false]];
  for (const [delta, pass] of table) {
    const r = evaluateD15(input({}, delta));
    assert.equal(r.checks[0].rule, "R1_total_reconciles");
    assert.equal(r.checks[0].passed, pass, `delta ${delta}`);
    assert.equal(r.passed, pass, `delta ${delta}`);
    assert.equal(decide(true, r), pass ? "auto_approved" : "needs_review", `delta ${delta}`);
  }
});

test("D15 table: each rule failing alone sends the receipt to review", () => {
  const rows: Array<[string, D15Input, string[], string]> = [
    ["all pass", input(), [], "auto_approved"],
    ["R1 S$0.02 off", input({}, 2), ["R1_total_reconciles"], "needs_review"],
    ["R1 no printed total", input({ reconciliation: reconcile({ lines: [line(1, 100)], adjustments: [] }) }), ["R1_total_reconciles"], "needs_review"],
    ["R1 line amount unreadable", input({ reconciliation: reconcile({ lines: [line(1, 0, { amountMissing: true })], adjustments: [], printedTotal: 0 }) }), ["R1_total_reconciles"], "needs_review"],
    ["R2 no retailer", input({ retailerId: undefined }), ["R2_retailer_and_date"], "needs_review"],
    ["R2 unknown retailer", input({ retailerId: "mystery-mart" }), ["R2_retailer_and_date"], "needs_review"],
    ["R2 no date", input({ purchasedAt: undefined }), ["R2_retailer_and_date"], "needs_review"],
    ["R2 impossible date", input({ purchasedAt: "2026-02-30" }), ["R2_retailer_and_date"], "needs_review"],
    ["R2 date without time is present", input({ purchasedAt: "2026-12-21" }), [], "auto_approved"],
    ["R3 duplicate", input({ duplicate: { isDuplicate: true, duplicateOfReceiptId: "rc_x", reason: "same_file" } }), ["R3_not_duplicate"], "duplicate"],
    ["R4 product line without product", input({ lines: [{ lineNo: 1, kind: "product" }, ...LINES.slice(1)] }), ["R4_all_lines_matched"], "needs_review"],
    ["R4 product not in catalogue", input({ knownProductIds: new Set([PR_EGGS]) }), ["R4_all_lines_matched"], "needs_review"],
    ["R4 fuzzy identification", input({ lines: [{ lineNo: 1, kind: "product", productId: PR_MILK, identification: exact("receipt_fuzzy") }] }), ["R4_all_lines_matched"], "needs_review"],
    ["R4 LLM identification", input({ lines: [{ lineNo: 1, kind: "product", productId: PR_MILK, identification: exact("llm_suggested") }] }), ["R4_all_lines_matched"], "needs_review"],
    ["R4 equivalent match", input({ lines: [{ lineNo: 1, kind: "product", productId: PR_MILK, identification: { source: "barcode_cache", confidence: 1, matchType: "equivalent" } }] }), ["R4_all_lines_matched"], "needs_review"],
    ["R4 'other' non-product line", input({ lines: [...LINES, { lineNo: 4, kind: "other" }] }), ["R4_all_lines_matched"], "needs_review"],
    ["R4 deposit line is accepted", input({ lines: [...LINES, { lineNo: 4, kind: "deposit" }] }), [], "auto_approved"],
    ["R2 + R4 fail together", input({ retailerId: undefined, lines: [{ lineNo: 1, kind: "product" }] }), ["R2_retailer_and_date", "R4_all_lines_matched"], "needs_review"],
    ["R3 + R1 fail → duplicate", input({ duplicate: { isDuplicate: true, duplicateOfReceiptId: "rc_x", reason: "same_file" } }, 5), ["R1_total_reconciles", "R3_not_duplicate"], "duplicate"],
  ];
  for (const [name, i, fails, decision] of rows) {
    assert.deepEqual(failed(i), fails, name);
    assert.equal(decide(true, evaluateD15(i)), decision, name);
  }
});

test("D15 checks come in rule order with numbers in the R1 detail", () => {
  const r = evaluateD15(input({}, 2));
  assert.deepEqual(r.checks.map((c) => c.rule), ["R1_total_reconciles", "R2_retailer_and_date", "R3_not_duplicate", "R4_all_lines_matched"]);
  assert.equal(r.checks[0].detail, "Computed S$10.67 vs printed S$10.65 (diff S$0.02)");
});

test("model confidence is not an input: 100% confidence but a S$0.02 mismatch goes to review (REV-03)", () => {
  // evaluateD15 has no confidence parameter at all; the mismatch alone decides.
  assert.equal(decide(true, evaluateD15(input({}, 2))), "needs_review");
});

test("a failed extraction is 'failed' whatever the checks say", () => {
  assert.equal(decide(false, evaluateD15(input())), "failed");
  assert.equal(decide(true, undefined), "failed");
});

test("isPresentDate", () => {
  assert.equal(isPresentDate("2026-12-21", NOW_MS), true);
  assert.equal(isPresentDate("2026-12-21T18:42:00+08:00", NOW_MS), true);
  assert.equal(isPresentDate("2026-12-21T25:00:00+08:00", NOW_MS), false);
  assert.equal(isPresentDate("21/12/26", NOW_MS), false);
  assert.equal(isPresentDate("", NOW_MS), false);
});

test("G2 C4: R2 date window is [2000-01-01, today (SGT) + 1 day]", () => {
  assert.equal(isPresentDate("2026-12-22", NOW_MS), true); // tomorrow (clock skew, late-night upload)
  assert.equal(isPresentDate("2026-12-22T23:59:59+08:00", NOW_MS), true);
  assert.equal(isPresentDate("2026-12-23", NOW_MS), false);
  assert.equal(isPresentDate("2026-12-22T16:00:00Z", NOW_MS), false); // = 23 Dec 00:00 SGT
  assert.equal(isPresentDate("2099-01-01", NOW_MS), false);
  assert.equal(isPresentDate("2000-01-01", NOW_MS), true);
  assert.equal(isPresentDate("1999-12-31", NOW_MS), false);
  assert.equal(isPresentDate("0001-01-01T10:00:00+08:00", NOW_MS), false);
  assert.deepEqual(failed(input({ purchasedAt: "2099-01-01T18:42:00+08:00" })), ["R2_retailer_and_date"]);
});

test("G2 C2: R4 needs at least one product line (fees alone, or no lines, never pass)", () => {
  assert.deepEqual(failed(input({ lines: [{ lineNo: 1, kind: "fee" }] })), ["R4_all_lines_matched"]);
  assert.deepEqual(failed(input({ lines: [] })), ["R4_all_lines_matched"]);
});
