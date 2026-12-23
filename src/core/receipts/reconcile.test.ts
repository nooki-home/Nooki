import { test } from "node:test";
import assert from "node:assert/strict";
import { expectedGstCents, qtyTimesUnitPriceCents, reconcile, reconcileReview, toReconciliation } from "./reconcile.ts";
import { line } from "./testing/fixtures.ts";
import type { ReviewLine } from "../domain/types.ts";

test("GST inclusive: GST is not added; lines reconcile to the printed total", () => {
  const r = reconcile({ lines: [line(1, 1000), line(2, 90)], adjustments: [], gstMode: "inclusive", gstAmount: 90, printedTotal: 1090 });
  assert.equal(r.gstAdded, 0);
  assert.equal(r.computedTotal, 1090);
  assert.equal(r.difference, 0);
  assert.equal(r.withinTolerance, true);
  assert.equal(r.gstPlausible, true); // 1090 × 9/109 = 90
});

test("GST inclusive: adding the GST again would double count and fail", () => {
  const r = reconcile({ lines: [line(1, 1090)], adjustments: [], gstMode: "inclusive", gstAmount: 90, printedTotal: 1180 });
  assert.equal(r.withinTolerance, false);
  assert.equal(r.difference, 90);
});

test("GST exclusive: GST amount is added to lines", () => {
  const r = reconcile({ lines: [line(1, 1000)], adjustments: [], gstMode: "exclusive", gstAmount: 90, printedTotal: 1090 });
  assert.equal(r.gstAdded, 90);
  assert.equal(r.computedTotal, 1090);
  assert.equal(r.withinTolerance, true);
  assert.equal(r.gstPlausible, true);
});

test("GST exclusive without a GST amount cannot reconcile", () => {
  const r = reconcile({ lines: [line(1, 1000)], adjustments: [], gstMode: "exclusive", printedTotal: 1000 });
  assert.equal(r.withinTolerance, false);
  assert.match(r.blockers.join(), /exclusive/);
});

test("GST absent: nothing added, no plausibility verdict", () => {
  const r = reconcile({ lines: [line(1, 500)], adjustments: [], gstMode: "absent", printedTotal: 500 });
  assert.equal(r.withinTolerance, true);
  assert.equal(r.gstPlausible, undefined);
});

test("GST plausibility is a warning only: implausible GST still reconciles", () => {
  const r = reconcile({ lines: [line(1, 1090)], adjustments: [], gstMode: "inclusive", gstAmount: 50, printedTotal: 1090 });
  assert.equal(r.gstPlausible, false);
  assert.equal(r.withinTolerance, true);
});

test("expectedGstCents", () => {
  assert.equal(expectedGstCents(10900, "inclusive"), 900);
  assert.equal(expectedGstCents(10000, "exclusive"), 900);
  assert.equal(expectedGstCents(1065, "inclusive"), 88);
});

test("rounding adjustment: cash rounding down 2 cents reconciles; without it the 2-cent gap fails", () => {
  const lines = [line(1, 1037)];
  const withRounding = reconcile({ lines, adjustments: [{ kind: "rounding", amount: -2 }], gstMode: "inclusive", gstAmount: 86, printedTotal: 1035 });
  assert.equal(withRounding.adjustmentsTotal, -2);
  assert.equal(withRounding.computedTotal, 1035);
  assert.equal(withRounding.withinTolerance, true);
  const without = reconcile({ lines, adjustments: [], gstMode: "inclusive", gstAmount: 86, printedTotal: 1035 });
  assert.equal(without.difference, -2);
  assert.equal(without.withinTolerance, false);
  const up = reconcile({ lines: [line(1, 1038)], adjustments: [{ kind: "rounding", amount: 2 }], printedTotal: 1040 });
  assert.equal(up.withinTolerance, true);
});

test("rounding is excluded from the GST plausibility base", () => {
  const r = reconcile({ lines: [line(1, 10900)], adjustments: [{ kind: "rounding", amount: -4 }], gstMode: "inclusive", gstAmount: 900, printedTotal: 10896 });
  assert.equal(r.gstPlausible, true);
  assert.equal(r.withinTolerance, true);
});

test("line discounts and receipt-level vouchers are in the sum", () => {
  // line 1 printed 7.90 with 0.50 discount → lineTotal 7.40
  const r = reconcile({
    lines: [line(1, 740, { lineDiscount: 50 }), line(2, 5260)],
    adjustments: [{ kind: "voucher_discount", amount: -300 }, { kind: "service_charge", amount: 100 }],
    printedTotal: 5800,
  });
  assert.equal(r.linesTotal, 6000);
  assert.equal(r.adjustmentsTotal, -200);
  assert.equal(r.withinTolerance, true);
});

test("missing printed total, missing line amount and upstream unreadable values all block R1", () => {
  assert.equal(reconcile({ lines: [line(1, 100)], adjustments: [] }).withinTolerance, false);
  assert.equal(reconcile({ lines: [line(1, 0, { amountMissing: true })], adjustments: [], printedTotal: 0 }).withinTolerance, false);
  assert.equal(reconcile({ lines: [line(1, 100)], adjustments: [], printedTotal: 100, unreadable: ["x"] }).withinTolerance, false);
});

test("per-line qty × unit price mismatch is flagged but does not affect R1", () => {
  const r = reconcile({
    lines: [
      line(1, 790, { quantity: 2, unitPrice: 3.95 }),
      line(2, 500, { quantity: 0.425, unitPrice: 12.9 }), // 5.4825 → 548, printed 5.00
      line(3, 700, { quantity: 2, unitPrice: 3.95, lineDiscount: 90 }), // gross 790 ok
    ],
    adjustments: [],
    printedTotal: 1990,
  });
  assert.equal(r.withinTolerance, true);
  assert.deepEqual(r.lineFlags, [{ lineNo: 2, code: "qty_times_unit_price_mismatch", expected: 548, actual: 500 }]);
});

test("qtyTimesUnitPriceCents is exact integer arithmetic", () => {
  assert.equal(qtyTimesUnitPriceCents(3, 0.1), 30);
  assert.equal(qtyTimesUnitPriceCents(0.425, 12.9), 548);
  assert.equal(qtyTimesUnitPriceCents(1.5, 2.995), 449); // 4.4925 → 449
  assert.equal(qtyTimesUnitPriceCents(1, 0.0001), undefined);
});

test("toReconciliation converts cents to contract dollars", () => {
  const r = toReconciliation(reconcile({ lines: [line(1, 1037)], adjustments: [{ kind: "rounding", amount: -2 }], printedTotal: 1035 }));
  assert.deepEqual(r, { linesTotal: 10.37, adjustmentsTotal: -0.02, gstAdded: 0, computedTotal: 10.35, printedTotal: 10.35, difference: 0, withinTolerance: true, gstPlausible: undefined });
});

test("reconcileReview works on dollars and rejects 3-decimal money", () => {
  const rl = (lineNo: number, lineTotal: number): ReviewLine => ({ id: `l${lineNo}`, receiptId: "rc", lineNo, kind: "product", description: "x", quantity: 1, lineDiscount: 0, lineTotal, suggestions: [] });
  const ok = reconcileReview({ printedTotal: 10.65, gstMode: "inclusive", gstAmount: 0.88 }, [rl(1, 7.4), rl(2, 3.25)], []);
  assert.equal(ok.withinTolerance, true);
  const bad = reconcileReview({ printedTotal: 10.65 }, [rl(1, 7.405), rl(2, 3.25)], []);
  assert.equal(bad.withinTolerance, false);
});

// D36 (owner): GST-exclusive receipts need GST within 1 cent of 9% of the taxable subtotal, else review.
test("D36 GST-exclusive tolerance table: exactly 9% and ±1 cent pass, ±2 cents go to review", () => {
  // taxable 10.00 → 9% = 0.90; taxable 12.35 → 1.1115 → 1.11 (half-up); taxable 0.50 → 0.045 → 0.05 (half-up)
  const rows: Array<[taxable: number, gst: number, passes: boolean]> = [
    [1000, 90, true],
    [1000, 91, true],
    [1000, 89, true],
    [1000, 92, false],
    [1000, 88, false],
    [1235, 111, true],
    [1235, 112, true],
    [1235, 110, true],
    [1235, 113, false],
    [1235, 109, false],
    [50, 5, true],
    [50, 4, true],
    [50, 6, true],
    [50, 3, false],
    [50, 7, false],
  ];
  for (const [taxable, gst, passes] of rows) {
    const r = reconcile({ lines: [line(1, taxable)], adjustments: [], gstMode: "exclusive", gstAmount: gst, printedTotal: taxable + gst });
    assert.equal(r.difference, 0, `${taxable}/${gst}: totals agree`);
    assert.equal(r.withinTolerance, passes, `${taxable}/${gst}`);
    assert.equal(r.gstPlausible, passes, `${taxable}/${gst}`);
    if (!passes) assert.match(r.blockers.join(";"), /is not 9% of the taxable/);
  }
});

test("D36: taxable subtotal is net of line discounts and receipt-level adjustments, rounding excluded", () => {
  // lines 20.00 − voucher 5.00 = 15.00 taxable → GST 1.35; rounding −0.01 is not taxable.
  const base = { lines: [line(1, 2000)], gstMode: "exclusive" as const, gstAmount: 135 };
  const ok = reconcile({ ...base, adjustments: [{ kind: "voucher_discount", amount: -500 }, { kind: "rounding", amount: -1 }], printedTotal: 1634 });
  assert.equal(ok.withinTolerance, true);
  // 1.80 would be 9% of the gross 20.00: a misread GST that happens to reconcile must still go to review.
  const misread = reconcile({ ...base, gstAmount: 180, adjustments: [{ kind: "voucher_discount", amount: -500 }], printedTotal: 1680 });
  assert.equal(misread.difference, 0);
  assert.equal(misread.withinTolerance, false);
});

test("D36: a dropped S$2.00 product line passed off as exclusive GST no longer reconciles", () => {
  // Real receipt: items 18.00 + 2.00 = 20.00, no GST printed separately. Model drops the 2.00 item and
  // reports it as "GST 2.00 (exclusive)": totals add up, but 9% of 18.00 is 1.62.
  const r = reconcile({ lines: [line(1, 1800)], adjustments: [], gstMode: "exclusive", gstAmount: 200, printedTotal: 2000 });
  assert.equal(r.difference, 0);
  assert.equal(r.withinTolerance, false);
});

test("GST-inclusive plausibility is unchanged by D36 (warning only)", () => {
  const r = reconcile({ lines: [line(1, 1090)], adjustments: [], gstMode: "inclusive", gstAmount: 92, printedTotal: 1090 });
  assert.equal(r.gstPlausible, true); // 90 ± max(2, lines)
  assert.equal(r.withinTolerance, true);
});

test("no line items never reconciles, even when 0.00 = 0.00", () => {
  const r = reconcile({ lines: [], adjustments: [], gstMode: "absent", printedTotal: 0 });
  assert.equal(r.difference, 0);
  assert.equal(r.withinTolerance, false);
  assert.match(r.blockers.join(), /no line items/);
});
