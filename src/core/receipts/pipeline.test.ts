import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeReceipt, type ProposeInput } from "./pipeline.ts";
import { buildPurchase } from "./purchase.ts";
import { extracted, matchContext, NOW_MS, PR_EGGS, PR_MILK, RC, RC_EARLIER, run, xline } from "./testing/fixtures.ts";
import { makePackSize } from "../domain/units.ts";

const base = (over: Partial<ProposeInput> = {}): ProposeInput => ({
  receiptId: RC,
  run: run(),
  extracted: extracted(),
  sha256s: ["aa11"],
  others: [],
  match: matchContext(),
  nowMs: NOW_MS,
  ...over,
});

test("a clean receipt is auto-approved", () => {
  const out = proposeReceipt(base());
  assert.equal(out.decision, "auto_approved");
  assert.ok(out.proposed.approvalChecks.every((c) => c.passed));
  assert.equal(out.proposed.retailerId, "fairprice");
  assert.equal(out.proposed.printedTotal, 10.65);
  assert.deepEqual(out.proposed.reviewLines.map((l) => [l.kind, l.productId, l.lineTotal]), [
    ["product", PR_MILK, 7.4],
    ["product", PR_EGGS, 3.2],
    ["fee", undefined, 0.05],
  ]);
  assert.equal(out.proposed.reconciliation.withinTolerance, true);
  assert.equal(out.proposed.reconciliation.difference, 0);
});

test("one unmatched line → needs_review with R4 failing (REV-03)", () => {
  const x = extracted();
  x.lines.push(xline({ lineNo: 4, description: "Unknown snack", amount: 1.0 }));
  x.totals.total = 11.65;
  const out = proposeReceipt(base({ extracted: x }));
  assert.equal(out.decision, "needs_review");
  assert.deepEqual(out.proposed.approvalChecks.filter((c) => !c.passed).map((c) => c.rule), ["R4_all_lines_matched"]);
});

test("printed total 2 cents off → needs_review even at full model confidence", () => {
  const out = proposeReceipt(base({ extracted: extracted({ totals: { subtotal: 10.67, gstMode: "inclusive", gstAmount: 0.88, gstRate: 9, total: 10.67, confidence: 1 } }) }));
  assert.equal(out.decision, "needs_review");
  assert.equal(out.proposed.reconciliation.difference, 0.02);
});

test("same file as an earlier receipt → duplicate", () => {
  const out = proposeReceipt(base({ others: [{ receiptId: RC_EARLIER, sha256s: ["aa11"], status: "approved" }] }));
  assert.equal(out.decision, "duplicate");
  assert.equal(out.proposed.duplicateOfReceiptId, RC_EARLIER);
});

test("failed run → failed, nothing proposed", () => {
  const out = proposeReceipt(base({ run: run({ status: "schema_invalid" }), extracted: undefined }));
  assert.equal(out.decision, "failed");
  assert.deepEqual(out.proposed.reviewLines, []);
});

test("purchase from an auto-approved receipt: voucher + rounding allocated with no lost cent", () => {
  const x = extracted({
    adjustments: [{ kind: "voucher_discount", label: "$3 voucher", amount: 3 }, { kind: "rounding", label: "Rounding", amount: -0.05 }],
    totals: { subtotal: 10.65, gstMode: "inclusive", gstAmount: 0.63, gstRate: 9, total: 7.6, confidence: 1 },
  });
  const out = proposeReceipt(base({ extracted: x }));
  assert.equal(out.decision, "auto_approved");
  const p = buildPurchase({
    purchaseId: "pu_01jfz3k9q8w2c7d5x0m4t6v1bn",
    receiptId: RC,
    householdId: "hh_me",
    retailerId: "fairprice",
    channel: "in_store",
    purchasedAt: out.proposed.purchasedAt!,
    reviewLines: out.proposed.reviewLines,
    adjustments: out.proposed.adjustments,
    gstMode: out.proposed.gstMode,
    gstAmount: out.proposed.gstAmount,
    approvedVia: "auto",
    createdAt: "2026-12-21T19:01:00+08:00",
    packSizeOf: (id) => (id === PR_MILK ? makePackSize(2, "l") : undefined),
  });
  const cents = (n: number) => Math.round(n * 100);
  const paid = p.lines.reduce((s, l) => s + cents(l.lineTotalPaid) + cents(l.allocatedAdjustment), 0);
  assert.equal(paid, cents(p.total));
  assert.equal(p.total, 7.6);
  assert.equal(p.adjustmentsTotal, -3.05);
  assert.equal(p.lines.reduce((s, l) => s + cents(l.allocatedAdjustment), 0), -305);
  assert.equal(p.lines[2].allocatedAdjustment, 0); // fee line carries none
  assert.ok(p.lines.every((l) => l.priceKind === "paid"));
  assert.equal(p.lines[0].baseQuantity, 4000); // 2 × 2 L
  assert.ok(p.lines[0].unitPrice);
});

test("purchase with exclusive GST: total includes GST", () => {
  const out = proposeReceipt(base({ extracted: extracted({ totals: { subtotal: 10.65, gstMode: "exclusive", gstAmount: 0.96, gstRate: 9, total: 11.61, confidence: 1 } }) }));
  assert.equal(out.decision, "auto_approved");
  const p = buildPurchase({
    purchaseId: "pu_x", receiptId: RC, householdId: "hh_me", retailerId: "fairprice", channel: "in_store",
    purchasedAt: "2026-12-21T18:42:00+08:00", reviewLines: out.proposed.reviewLines, adjustments: [],
    gstMode: "exclusive", gstAmount: 0.96, approvedVia: "auto", createdAt: "2026-12-21T19:01:00+08:00",
  });
  assert.equal(p.total, 11.61);
  assert.equal(p.subtotal, 10.65);
});
