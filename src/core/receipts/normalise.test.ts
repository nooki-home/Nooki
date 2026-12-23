import { test } from "node:test";
import assert from "node:assert/strict";
import {
  moneyOrUndefined, normaliseExtraction, parseReceiptDate, parseReceiptTime, purchasedAtFrom, signedAdjustment, toGtin14,
} from "./normalise.ts";
import { normaliseLineText, tokenSimilarity } from "./text.ts";
import { extracted, MILK_GTIN, RC, xline } from "./testing/fixtures.ts";

const opts = { receiptId: RC, extractionRunId: "ex_1" };

test("dates and times", () => {
  assert.equal(parseReceiptDate("21/12/26"), "2026-12-21");
  assert.equal(parseReceiptDate("1/2/2027"), "2027-02-01");
  assert.equal(parseReceiptDate("21-12-2026"), "2026-12-21");
  assert.equal(parseReceiptDate("2026-12-21"), "2026-12-21");
  assert.equal(parseReceiptDate("31/02/26"), undefined);
  assert.equal(parseReceiptDate("12/21/26"), undefined); // US order is not a valid SG date
  assert.equal(parseReceiptDate("yesterday"), undefined);
  assert.equal(parseReceiptTime("18:42"), "18:42:00");
  assert.equal(parseReceiptTime("6:42:09 PM"), "18:42:09");
  assert.equal(parseReceiptTime("12:05 AM"), "00:05:00");
  assert.equal(parseReceiptTime("25:00"), undefined);
  assert.equal(purchasedAtFrom("21/12/26", "18:42"), "2026-12-21T18:42:00+08:00");
  assert.equal(purchasedAtFrom("21/12/26", null), "2026-12-21"); // time never invented
  assert.equal(purchasedAtFrom(null, "18:42"), undefined);
});

test("money from model output", () => {
  assert.equal(moneyOrUndefined(10.65), 1065);
  assert.equal(moneyOrUndefined(10.655), undefined);
  assert.equal(moneyOrUndefined(Number.NaN), undefined);
  assert.equal(moneyOrUndefined(100_000.01), undefined);
  assert.equal(moneyOrUndefined(null), undefined);
});

test("adjustment signs", () => {
  assert.equal(signedAdjustment("voucher_discount", 300), -300);
  assert.equal(signedAdjustment("receipt_discount", -300), -300);
  assert.equal(signedAdjustment("service_charge", -100), 100);
  assert.equal(signedAdjustment("rounding", -2), -2);
  assert.equal(signedAdjustment("rounding", 3), 3);
});

test("GTIN normalisation with check digit", () => {
  assert.equal(toGtin14("9556001012340"), MILK_GTIN);
  assert.equal(toGtin14("9556001012341"), undefined);
  assert.equal(toGtin14("abc"), undefined);
  assert.equal(toGtin14("96385074"), "00000096385074"); // EAN-8
});

test("line text normalisation and similarity", () => {
  assert.equal(normaliseLineText("  MEIJI  Fresh-Milk 2L*  "), "meiji fresh milk 2l");
  assert.equal(normaliseLineText("Milo 1.5kg (Tin)"), "milo 1.5kg tin");
  assert.equal(tokenSimilarity("meiji fresh milk 2l", "MEIJI FRESH MILK 2L"), 1);
  assert.equal(tokenSimilarity("a b", "c d"), 0);
});

test("normaliseExtraction: header, lines in cents, fee classification", () => {
  const n = normaliseExtraction(extracted(), opts);
  assert.equal(n.retailerId, "fairprice");
  assert.equal(n.storeLabel, "Junction 8");
  assert.equal(n.purchasedAt, "2026-12-21T18:42:00+08:00");
  assert.equal(n.receiptNumber, "FP 0012345");
  assert.equal(n.printedTotal, 1065);
  assert.equal(n.gstAmount, 88);
  assert.deepEqual(n.lines.map((l) => [l.lineNo, l.kind, l.lineTotal, l.lineDiscount]), [
    [1, "product", 740, 50],
    [2, "product", 320, 0],
    [3, "fee", 5, 0],
  ]);
  assert.equal(n.lines[0].barcode, MILK_GTIN);
  assert.equal(n.extractedLines.length, 3);
  assert.deepEqual(n.unreadable, []);
});

test("normaliseExtraction: the model's isNonProduct alone never makes a fee", () => {
  const n = normaliseExtraction(extracted({
    lines: [
      xline({ lineNo: 1, description: "Mystery thing", amount: 1, isNonProduct: true }),
      xline({ lineNo: 2, description: "Delivery fee", amount: 5.9, isNonProduct: false }),
      xline({ lineNo: 3, description: "Bottle deposit", amount: 0.1, isNonProduct: true }),
    ],
  }), opts);
  assert.deepEqual(n.lines.map((l) => l.kind), ["other", "fee", "deposit"]);
});

test("normaliseExtraction: unreadable values stay undefined and block reconciliation", () => {
  const n = normaliseExtraction(extracted({
    retailer: { name: "Some Corner Shop", branch: null, uen: null, confidence: 0.9 },
    transaction: { date: null, time: null, receiptNumber: "  ", confidence: 0.2 },
    lines: [xline({ lineNo: 2, description: "B", amount: null }), xline({ lineNo: 1, description: "A", amount: 1.005 })],
    adjustments: [{ kind: "voucher_discount", label: "Voucher", amount: 3 }, { kind: "rounding", label: "Rounding", amount: 0.001 }],
  }), opts);
  assert.equal(n.retailerId, undefined);
  assert.equal(n.purchasedAt, undefined);
  assert.equal(n.receiptNumber, undefined);
  assert.deepEqual(n.lines.map((l) => [l.description, l.amountMissing]), [["A", true], ["B", true]]);
  assert.deepEqual(n.adjustments.map((a) => a.amount), [-300]);
  assert.equal(n.unreadable.length, 1);
  assert.ok(n.warnings.length >= 3);
});

test("normaliseExtraction: rounding adjustments are mirrored in roundingAdjustment", () => {
  const n = normaliseExtraction(extracted({ adjustments: [{ kind: "rounding", label: "Rounding", amount: -0.02 }] }), opts);
  assert.equal(n.roundingAdjustment, -2);
});
