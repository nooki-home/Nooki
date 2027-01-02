// D43: Johor Bahru receipts. Amounts stay in ringgit through reading and review; R5 needs the owner's rate; the
// purchase converts every amount to S$ at that rate and keeps the printed ringgit amounts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeReceipt, type ProposeInput } from "./pipeline.ts";
import { buildPurchase } from "./purchase.ts";
import { reconcile } from "./reconcile.ts";
import { evaluateD15, SET_RATE_WORDS } from "./approve.ts";
import { extracted, matchContext, MILK_GTIN, NOW_MS, PR_MILK, RC, run, xline } from "./testing/fixtures.ts";
import { verifyAutoApproval } from "../schema/records.ts";
import { convertKeepingSum, myrToSgdCents, parseRateText, rateText } from "../fx.ts";
import type { ExtractedReceiptV1 } from "../domain/types.ts";

/** Lotus's Mount Austin: milk 2 × RM6.90 = 13.80, bag RM0.20, SST-free → RM14.00. */
function lotuss(over: Partial<ExtractedReceiptV1> = {}): ExtractedReceiptV1 {
  return extracted({
    retailer: { name: "LOTUS'S STORES (MALAYSIA) SDN BHD", branch: "Mount Austin", uen: null, address: "Jalan Austin Heights, 81100 Johor Bahru, Johor", country: "MY", confidence: 0.99 },
    lines: [
      xline({ lineNo: 1, description: "Dutch Lady Milk 1L", barcode: MILK_GTIN, quantity: 2, unitPrice: 6.9, amount: 13.8 }),
      xline({ lineNo: 2, description: "Plastic bag fee", rawText: "PLASTIC BAG FEE", amount: 0.2, isNonProduct: true }),
    ],
    totals: { subtotal: 14, gstMode: "absent", gstAmount: null, gstRate: null, total: 14, currency: "MYR", taxLabel: null, confidence: 0.99 },
    tenders: [{ method: "cash", amount: 14 }],
    ...over,
  });
}

const base = (over: Partial<ProposeInput> = {}): ProposeInput => ({
  receiptId: RC, run: run(), extracted: lotuss(), sha256s: ["bb22"], others: [], match: matchContext(), nowMs: NOW_MS, myrPerSgd: 3.3, ...over,
});

test("a Lotus's ringgit receipt with the rate set is auto-approved; amounts stay in ringgit", () => {
  const out = proposeReceipt(base());
  assert.equal(out.decision, "auto_approved");
  assert.equal(out.proposed.retailerId, "lotuss");
  assert.equal(out.proposed.currency, "MYR");
  assert.equal(out.proposed.printedTotal, 14);
  assert.deepEqual(out.proposed.approvalChecks.map((c) => [c.rule, c.passed]), [
    ["R1_total_reconciles", true], ["R2_retailer_and_date", true], ["R3_not_duplicate", true], ["R4_all_lines_matched", true], ["R5_currency", true],
  ]);
  assert.deepEqual(out.proposed.reviewLines.map((l) => [l.productId, l.lineTotal]), [[PR_MILK, 13.8], [undefined, 0.2]]);
});

test("no rate set: the ringgit receipt goes to review with 'Set S$1 = RM in Settings'", () => {
  const out = proposeReceipt(base({ myrPerSgd: undefined }));
  assert.equal(out.decision, "needs_review");
  const r5 = out.proposed.approvalChecks.find((c) => c.rule === "R5_currency")!;
  assert.equal(r5.passed, false);
  assert.equal(r5.detail, SET_RATE_WORDS);
  assert.match(SET_RATE_WORDS, /Set S\$1 = RM in Settings/);
  // the stored check list can never claim auto-approval with R5 failing
  assert.ok(verifyAutoApproval({ decision: "auto_approved", proposed: out.proposed }).includes("R5_currency is not passed"));
  const noR5 = { ...out.proposed, approvalChecks: out.proposed.approvalChecks.filter((c) => c.rule !== "R5_currency") };
  assert.ok(verifyAutoApproval({ decision: "auto_approved", proposed: noR5 }).includes("R5_currency is missing for a ringgit receipt"));
});

test("S$ receipts are unchanged: no R5 row, GST rules as before", () => {
  const out = proposeReceipt(base({ extracted: extracted() }));
  assert.equal(out.decision, "auto_approved");
  assert.equal(out.proposed.currency, undefined);
  assert.equal(out.proposed.approvalChecks.length, 4);
});

test("a receipt that contradicts its store's country goes to review (R5)", () => {
  const x = lotuss({ totals: { subtotal: 14, gstMode: "absent", gstAmount: null, gstRate: null, total: 14, currency: "SGD", confidence: 0.99 } });
  const out = proposeReceipt(base({ extracted: x }));
  assert.equal(out.decision, "needs_review");
  assert.match(out.proposed.approvalChecks.find((c) => c.rule === "R5_currency")!.detail ?? "", /Johor Bahru: check the store/);
});

test("GIANT with ringgit evidence is Giant JB; with none it goes to review", () => {
  const giant = (ev: Partial<ExtractedReceiptV1["retailer"]>, currency: "MYR" | null) => lotuss({
    retailer: { name: "GIANT", branch: null, uen: null, confidence: 0.99, ...ev },
    totals: { subtotal: 14, gstMode: "absent", gstAmount: null, gstRate: null, total: 14, currency, confidence: 0.99 },
  });
  assert.equal(proposeReceipt(base({ extracted: giant({}, "MYR") })).proposed.retailerId, "giant-my");
  assert.equal(proposeReceipt(base({ extracted: giant({ address: "Jalan Tebrau, 80300 Johor Bahru" }, null) })).proposed.retailerId, "giant-my");
  const none = proposeReceipt(base({ extracted: giant({}, null) }));
  assert.equal(none.proposed.retailerId, undefined);
  assert.equal(none.decision, "needs_review");
});

test("SST, not GST: a Malaysian tax line is used as printed, no 9% check", () => {
  const lines = [{ lineNo: 1, kind: "product" as const, lineTotal: 1000, lineDiscount: 0 }];
  // exclusive 6% SST on RM10.00 = RM0.60 → RM10.60: under Singapore rules the 9% check would block it
  const sg = reconcile({ lines, adjustments: [], gstMode: "exclusive", gstAmount: 60, printedTotal: 1060 });
  assert.equal(sg.withinTolerance, false);
  const my = reconcile({ lines, adjustments: [], gstMode: "exclusive", gstAmount: 60, printedTotal: 1060, taxRule: "printed", currency: "MYR" });
  assert.equal(my.withinTolerance, true);
  assert.equal(my.gstAdded, 60);
  // inclusive SST: no plausibility warning
  const inc = reconcile({ lines, adjustments: [], gstMode: "inclusive", gstAmount: 57, printedTotal: 1000, taxRule: "printed", currency: "MYR" });
  assert.equal(inc.withinTolerance, true);
  assert.equal(inc.gstPlausible, undefined);
  // blocker words name ringgit
  const off = evaluateD15({
    reconciliation: reconcile({ lines, adjustments: [], printedTotal: 1050, taxRule: "printed", currency: "MYR" }), currency: { currency: "MYR", rateSet: true },
    retailerId: "lotuss", purchasedAt: "2026-12-21", nowMs: NOW_MS, duplicate: { isDuplicate: false }, lines: [], knownProductIds: new Set(),
  } as unknown as Parameters<typeof evaluateD15>[0]);
  assert.match(off.checks[0].detail ?? "", /RM10\.00 vs printed RM10\.50/);
});

test("the purchase is in S$ at the owner's rate, adds up exactly, and keeps the printed ringgit", () => {
  const out = proposeReceipt(base());
  const pr = out.proposed;
  const p = buildPurchase({
    purchaseId: "pu_01jfz3k9q8w2c7d5x0m4t6v1bn", receiptId: RC, householdId: "hh_01jfz3k9q8w2c7d5x0m4t6v1bn", retailerId: "lotuss", channel: "in_store",
    purchasedAt: pr.purchasedAt!, reviewLines: pr.reviewLines, adjustments: pr.adjustments, gstMode: pr.gstMode, gstAmount: pr.gstAmount,
    approvedVia: "auto", createdAt: "2026-12-21T19:00:00+08:00", fromMyr: { myrPerSgd: 3.3 },
  });
  // RM14.00 / 3.30 = S$4.2424… → S$4.24; lines 13.80 → 4.18(18), 0.20 → 0.06(06): largest remainder gets no extra cent
  assert.equal(p.total, 4.24);
  assert.equal(Math.round(p.lines.reduce((s, l) => s + l.lineTotalPaid * 100 + l.allocatedAdjustment * 100, 0)), 424);
  assert.deepEqual(p.lines.map((l) => l.lineTotalPaid), [4.18, 0.06]);
  assert.equal(p.lines[0].unitPricePaid, 2.09);
  assert.deepEqual(p.original, {
    currency: "MYR", myrPerSgd: 3.3, subtotal: 14, adjustmentsTotal: 0, gstAmount: 0, total: 14,
    lines: [{ lineNo: 1, lineTotalPaid: 13.8, allocatedAdjustment: 0 }, { lineNo: 2, lineTotalPaid: 0.2, allocatedAdjustment: 0 }],
  });
  assert.throws(() => buildPurchase({ ...{
    purchaseId: "pu_01jfz3k9q8w2c7d5x0m4t6v1bn", receiptId: RC, householdId: "hh_01jfz3k9q8w2c7d5x0m4t6v1bn", retailerId: "lotuss", channel: "in_store" as const,
    purchasedAt: pr.purchasedAt!, reviewLines: pr.reviewLines, adjustments: pr.adjustments, approvedVia: "auto" as const, createdAt: "x" }, fromMyr: { myrPerSgd: Number.NaN } }));
});

test("exchange rate text: 1 to 10, at most 4 decimals", () => {
  assert.deepEqual(parseRateText("3.30"), { ok: true, value: 3.3 });
  assert.deepEqual(parseRateText(" 3.4567 "), { ok: true, value: 3.4567 });
  for (const t of ["", "0", "0.99", "10.01", "3.45678", "-3", "3,30", "abc", "1e1", "11"]) assert.equal(parseRateText(t).ok, false, t);
  assert.equal(rateText(3.3), "3.30");
  assert.equal(rateText(3.4567), "3.4567");
  assert.equal(myrToSgdCents(4560, 3.3), 1382); // RM45.60 → S$13.82
  assert.deepEqual(convertKeepingSum([1380, 20], 3.3), [418, 6]);
  assert.deepEqual(convertKeepingSum([], 3.3), []);
});
