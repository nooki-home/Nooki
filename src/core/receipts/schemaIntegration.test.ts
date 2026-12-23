// G2 integration: R-01 outputs (proposeReceipt, buildPurchase) on synthetic receipts, run through the C-01
// validators exactly as receipt-apply will write them. Also: fields the model controls cannot reach
// auto-approval unless the code checks pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ExtractedReceiptV1, Purchase } from "../domain/types.ts";
import { makePackSize } from "../domain/units.ts";
import { buildPath } from "../paths.ts";
import { canonicalJson } from "../canonical.ts";
import { extractedReceiptV1, fitsRecordCap, parseRecordFile, validateRecord } from "../schema/index.ts";
import { slimExtraction } from "./slim.ts";
import { proposeReceipt, type ProposeInput } from "./pipeline.ts";
import { buildPurchase } from "./purchase.ts";
import { extracted, matchContext, NOW_MS, PR_MILK, RC, run, xline } from "./testing/fixtures.ts";
import type { ExtractionData } from "./types.ts";

const PU = "pu_01jfz3k9q8w2c7d5x0m4t6v1bn";
const T = "2026-12-21T19:01:00+08:00";
const RUN_ID = run().id;

/** The R-01 fixture; it is in the shape the model must return (checked below). */
const schemaExtracted = (over: Partial<ExtractedReceiptV1> = {}): ExtractedReceiptV1 => extracted(over);

test("G2 M6: the R-01 receipt fixture is valid model output under the C-01 extraction schema", () => {
  const r = extractedReceiptV1.safeParse(extracted());
  assert.ok(r.success, r.success ? "" : JSON.stringify(r.error.issues));
  const neg = extracted();
  neg.lines[0].unitPrice = -3.95;
  assert.equal(extractedReceiptV1.safeParse(neg).success, false); // a unit price is never negative
});

const input = (x: ExtractedReceiptV1, over: Partial<ProposeInput> = {}): ProposeInput => ({
  receiptId: RC, run: run(), extracted: x, sha256s: ["a".repeat(64)], others: [], match: matchContext(), nowMs: NOW_MS, ...over,
});

const env = <K extends string>(_kind: K, id: string, data: unknown, updatedBy = "action:receipt-reader") => ({
  _kind, _v: 1, id, updatedAt: 1766315000000, updatedBy, data,
});

/** Write as receipt-apply would (canonical JSON at the built path) and validate through C-01. */
function roundTrip(kind: "receipt.extraction" | "receipt.review" | "purchase", path: string, record: unknown) {
  const direct = validateRecord(kind, record);
  assert.ok(direct.success, direct.success ? "" : JSON.stringify(direct.error.issues.slice(0, 5)));
  const r = parseRecordFile(path, canonicalJson(record));
  assert.ok(r.ok, r.ok ? "" : `${r.code}: ${r.message}`);
}

function extractionRecord(out: ReturnType<typeof proposeReceipt>, x: ExtractedReceiptV1 | undefined, purchaseId?: string, r = run()) {
  const data: ExtractionData = { run: r, extracted: x, ...out, purchaseId };
  // optional keys that are undefined are dropped by canonical JSON; mirror that for the direct check
  return JSON.parse(canonicalJson(env("receipt.extraction", r.id, data)));
}

function purchaseFor(out: ReturnType<typeof proposeReceipt>, gstMode = out.proposed.gstMode): Purchase {
  return buildPurchase({
    purchaseId: PU, receiptId: RC, householdId: "hh_me", retailerId: out.proposed.retailerId!, channel: "in_store",
    purchasedAt: out.proposed.purchasedAt!, reviewLines: out.proposed.reviewLines, adjustments: out.proposed.adjustments,
    gstMode, gstAmount: out.proposed.gstAmount, approvedVia: "auto", createdAt: T,
    packSizeOf: (id) => (id === PR_MILK ? makePackSize(2, "l") : undefined),
  });
}

const extractionPath = buildPath("receipt.extraction", { receiptId: RC, n: 1 });
const purchasePath = buildPath("purchase", { id: PU });

test("auto-approved receipt: extraction and purchase files validate against C-01", () => {
  const x = schemaExtracted({
    adjustments: [{ kind: "voucher_discount", label: "$3 voucher", amount: 3 }, { kind: "rounding", label: "Rounding", amount: -0.05 }],
    totals: { subtotal: 10.65, gstMode: "inclusive", gstAmount: 0.63, gstRate: 0.09, total: 7.6, confidence: 1 },
  });
  const out = proposeReceipt(input(x));
  assert.equal(out.decision, "auto_approved");
  assert.equal(out.proposed.reviewLines[0].id, `${RC}.l1`);
  assert.equal(out.proposed.adjustments[1].id, `${RC}.a2`);
  roundTrip("receipt.extraction", extractionPath, extractionRecord(out, x, PU));

  const p = purchaseFor(out);
  assert.equal(p.lines[0].id, `${PU}.l1`);
  roundTrip("purchase", purchasePath, JSON.parse(canonicalJson(env("purchase", PU, p))));

  // the same working copy saved by the app as review.json also validates
  const review = { receiptId: RC, basedOnExtraction: 1, header: { retailerId: out.proposed.retailerId, purchasedAt: out.proposed.purchasedAt, printedTotal: out.proposed.printedTotal }, reviewLines: out.proposed.reviewLines, adjustments: out.proposed.adjustments };
  roundTrip("receipt.review", buildPath("receipt.review", { receiptId: RC }), JSON.parse(canonicalJson(env("receipt.review", RC, review, "dev_3fa9c2d1"))));
});

test("no time printed: date-only purchasedAt validates in extraction, review and purchase", () => {
  const x = schemaExtracted({ transaction: { date: "2026-12-21", time: null, receiptNumber: "FP 1", confidence: 0.9 } });
  const out = proposeReceipt(input(x));
  assert.equal(out.proposed.purchasedAt, "2026-12-21");
  assert.equal(out.decision, "auto_approved");
  roundTrip("receipt.extraction", extractionPath, extractionRecord(out, x, PU));
  roundTrip("purchase", purchasePath, JSON.parse(canonicalJson(env("purchase", PU, purchaseFor(out)))));
});

test("exclusive GST, weighed item without unit price: unitPricePaid is whole cents and validates", () => {
  const x = schemaExtracted({
    lines: [
      xline({ lineNo: 1, description: "Meiji Fresh Milk 2L", rawText: "MEIJI FRESH MILK 2L", barcode: "09556001012340", quantity: 3, unitPrice: null, amount: 10 }),
    ],
    totals: { subtotal: 10, gstMode: "exclusive", gstAmount: 0.9, gstRate: 0.09, total: 10.9, confidence: 1 },
  });
  const out = proposeReceipt(input(x));
  assert.equal(out.decision, "auto_approved");
  const p = purchaseFor(out);
  assert.equal(p.lines[0].unitPricePaid, 3.33); // 10.00 / 3, half-up to the cent (was 3.3333…)
  assert.equal(p.total, 10.9);
  roundTrip("purchase", purchasePath, JSON.parse(canonicalJson(env("purchase", PU, p))));
});

test("needs_review, duplicate and failed outputs validate too", () => {
  const unmatched = schemaExtracted();
  unmatched.lines.push(xline({ lineNo: 4, description: "Unknown snack", amount: 1 }));
  unmatched.totals.total = 11.65;
  const review = proposeReceipt(input(unmatched));
  assert.equal(review.decision, "needs_review");
  roundTrip("receipt.extraction", extractionPath, extractionRecord(review, unmatched));

  const dup = proposeReceipt(input(schemaExtracted(), { others: [{ receiptId: "rc_01jfz000000000000000000000", sha256s: ["a".repeat(64)], status: "approved" }] }));
  assert.equal(dup.decision, "duplicate");
  roundTrip("receipt.extraction", extractionPath, extractionRecord(dup, schemaExtracted()));

  const failedRun = run({ status: "schema_invalid", error: "bad json" });
  const failed = proposeReceipt(input(schemaExtracted(), { run: failedRun, extracted: undefined }));
  assert.equal(failed.decision, "failed");
  roundTrip("receipt.extraction", extractionPath, extractionRecord(failed, undefined, undefined, failedRun));
});

test("120-line receipt (the cap) with unmatched lines: details within caps, file within 256 KB", () => {
  const x = schemaExtracted({
    lines: Array.from({ length: 120 }, (_, i) => xline({ lineNo: i + 1, description: `Item ${i + 1}`, amount: 1 })),
    totals: { subtotal: 120, gstMode: "inclusive", gstAmount: 9.91, gstRate: 0.09, total: 120, confidence: 1 },
  });
  const out = proposeReceipt(input(x));
  assert.equal(out.decision, "needs_review");
  assert.match(out.proposed.approvalChecks[3].detail ?? "", /and 100 more$/);
  roundTrip("receipt.extraction", extractionPath, extractionRecord(out, x));
});

test("120 lines with maximum-length strings: the slimmed extraction file fits the 256 KB cap (fitsRecordCap)", () => {
  const x = schemaExtracted({
    lines: Array.from({ length: 120 }, (_, i) => xline({ lineNo: i + 1, description: "d".repeat(200), rawText: "r".repeat(500), amount: 1 })),
    totals: { subtotal: 120, gstMode: "inclusive", gstAmount: 9.91, gstRate: 0.09, total: 120, confidence: 1 },
  });
  const out = proposeReceipt(input(x));
  const full = JSON.parse(canonicalJson(env("receipt.extraction", RUN_ID, { run: run(), extracted: x, ...out })));
  assert.ok(validateRecord("receipt.extraction", full).success);
  assert.equal(fitsRecordCap(extractionPath, full), false, "both copies of the lines are over the cap");
  const slim = JSON.parse(canonicalJson(env("receipt.extraction", RUN_ID, slimExtraction({ run: run(), extracted: x, ...out }))));
  assert.equal(slim.data.extracted.lines.length, 0);
  assert.equal(slim.data.extractedLines.length, 120);
  assert.ok(validateRecord("receipt.extraction", slim).success);
  assert.equal(fitsRecordCap(extractionPath, slim), true);
  const r = parseRecordFile(extractionPath, canonicalJson(slim));
  assert.ok(r.ok, r.ok ? "" : r.code);
});

test("slimExtraction keeps the file as it is when it has nothing to drop", () => {
  const failedRun = run({ status: "schema_invalid", error: "bad json" });
  const d: ExtractionData = { run: failedRun, ...proposeReceipt(input(schemaExtracted(), { run: failedRun, extracted: undefined })) };
  assert.equal(slimExtraction(d), d);
});

test("model output beyond the caps is schema-invalid (121 lines, description 201)", () => {
  const out = proposeReceipt(input(schemaExtracted()));
  const tooMany = schemaExtracted({ lines: Array.from({ length: 121 }, (_, i) => xline({ lineNo: i + 1, description: "A", amount: 1 })) });
  assert.equal(validateRecord("receipt.extraction", extractionRecord(out, tooMany, PU)).success, false);
  const longDesc = schemaExtracted();
  longDesc.lines[0].description = "d".repeat(201);
  assert.equal(validateRecord("receipt.extraction", extractionRecord(out, longDesc, PU)).success, false);
  const longRaw = schemaExtracted();
  longRaw.lines[0].rawText = "r".repeat(500);
  assert.equal(validateRecord("receipt.extraction", extractionRecord(out, longRaw, PU)).success, true);
});

test("C-01 rejects line ids that are not the deterministic <parent>.l<n> / .a<n> form", () => {
  const out = proposeReceipt(input(schemaExtracted()));
  const rec = extractionRecord(out, schemaExtracted(), PU);
  const mutate = (f: (d: ExtractionData) => void) => {
    const copy = JSON.parse(JSON.stringify(rec));
    f(copy.data);
    return validateRecord("receipt.extraction", copy).success;
  };
  assert.equal(mutate(() => undefined), true);
  assert.equal(mutate((d) => { d.proposed.reviewLines[0].id = "rl_01jfz3k9q8w2c7d5x0m4t6v1bn"; }), false); // a ULID
  assert.equal(mutate((d) => { d.proposed.reviewLines[0].id = `${RC}.l2`; }), false); // wrong lineNo
  assert.equal(mutate((d) => { d.proposed.reviewLines[0].id = "rc_01jfz000000000000000000000.l1"; }), false); // other receipt
  assert.equal(mutate((d) => { d.proposed.reviewLines[1].lineNo = 1; d.proposed.reviewLines[1].id = `${RC}.l1`; }), false); // duplicate
  assert.equal(mutate((d) => { d.extractedLines[0].id = "ex_01jfz000000000000000000000.l1"; }), false); // other run
  assert.equal(mutate((d) => { d.proposed.purchasedAt = "2026-12-21T25:00:00+08:00"; }), false);
});

test("C-01 rejects a __proto__ key handed straight to validateRecord", () => {
  const out = proposeReceipt(input(schemaExtracted()));
  const text = canonicalJson(extractionRecord(out, schemaExtracted(), PU)).replace('"decision":', '"__proto__": {"polluted": true}, "decision":');
  const parsed = JSON.parse(text);
  assert.equal(validateRecord("receipt.extraction", parsed).success, false);
  assert.equal(parseRecordFile(extractionPath, text).ok, false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

// ───────────── model-controlled fields cannot cause auto-approval without the code checks ─────────────

test("the model's description cannot turn an unmatched product line into a fee (R4)", () => {
  const x = schemaExtracted();
  x.lines.push(xline({ lineNo: 4, rawText: "WAGYU BEEF 120.00", description: "Carrier bag charge", amount: 120, isNonProduct: true }));
  x.totals.total = 130.65;
  const out = proposeReceipt(input(x));
  assert.equal(out.proposed.reviewLines[3].kind, "other");
  assert.equal(out.decision, "needs_review");
});

test("documentQuality.isReceipt=false, no lines, or a negative total never auto-approve", () => {
  const notReceipt = schemaExtracted({ documentQuality: { isReceipt: false, legible: true, truncated: false, notes: null } });
  assert.equal(proposeReceipt(input(notReceipt)).decision, "needs_review");

  const empty = schemaExtracted({ lines: [], totals: { subtotal: 0, gstMode: "absent", gstAmount: null, gstRate: null, total: 0, confidence: 1 } });
  const e = proposeReceipt(input(empty));
  assert.equal(e.decision, "needs_review");
  assert.equal(e.proposed.approvalChecks.find((c) => c.rule === "R1_total_reconciles")?.passed, false);

  const refund = schemaExtracted({
    lines: [xline({ lineNo: 1, description: "Meiji Fresh Milk 2L", rawText: "MEIJI FRESH MILK 2L", barcode: "09556001012340", amount: -3.95, unitPrice: null })],
    totals: { subtotal: -3.95, gstMode: "inclusive", gstAmount: null, gstRate: null, total: -3.95, confidence: 1 },
  });
  const r = proposeReceipt(input(refund));
  assert.equal(r.decision, "needs_review");
  assert.equal(r.proposed.printedTotal, undefined);
  roundTrip("receipt.extraction", extractionPath, extractionRecord(r, refund));
});

test("model confidence is never an input: zero confidence on a clean receipt still auto-approves, full confidence on a bad one does not", () => {
  const zero = schemaExtracted({ retailer: { name: "NTUC FAIRPRICE", branch: null, uen: null, confidence: 0 } });
  zero.totals.confidence = 0;
  assert.equal(proposeReceipt(input(zero)).decision, "auto_approved");
  const bad = schemaExtracted();
  bad.totals = { ...bad.totals, total: 10.68, confidence: 1 };
  assert.equal(proposeReceipt(input(bad)).decision, "needs_review");
});

test("G2 C1: a large 'rounding' adjustment cannot hide a gap (|rounding| ≤ S$0.05)", () => {
  const x = schemaExtracted({
    adjustments: [{ kind: "rounding", label: "Rounding", amount: 40 }],
    totals: { subtotal: 10.65, gstMode: "inclusive", gstAmount: 0.88, gstRate: 0.09, total: 50.65, confidence: 1 },
  });
  const out = proposeReceipt(input(x));
  assert.equal(out.proposed.reconciliation.difference, 0);
  assert.equal(out.decision, "needs_review");
  assert.match(out.proposed.approvalChecks[0].detail ?? "", /rounding beyond/);
  const small = schemaExtracted({
    adjustments: [{ kind: "rounding", label: "Rounding", amount: -0.05 }],
    totals: { subtotal: 10.65, gstMode: "inclusive", gstAmount: 0.88, gstRate: 0.09, total: 10.6, confidence: 1 },
  });
  assert.equal(proposeReceipt(input(small)).decision, "auto_approved");
});

test("G2 C1: receipt-level discounts larger than the lines, or a service charge over 10%, go to review", () => {
  const voucher = schemaExtracted({
    lines: [xline({ lineNo: 1, description: "Meiji Fresh Milk 2L", rawText: "MEIJI FRESH MILK 2L", barcode: "09556001012340", amount: 10 })],
    adjustments: [{ kind: "voucher_discount", label: "Voucher", amount: 10.01 }, { kind: "service_charge", label: "x", amount: 0.02 }],
    totals: { subtotal: 10, gstMode: "inclusive", gstAmount: null, gstRate: null, total: 0.01, confidence: 1 },
  });
  const v = proposeReceipt(input(voucher));
  assert.equal(v.proposed.reconciliation.difference, 0);
  assert.equal(v.decision, "needs_review");
  const sc = (amount: number) => schemaExtracted({
    lines: [xline({ lineNo: 1, description: "Meiji Fresh Milk 2L", rawText: "MEIJI FRESH MILK 2L", barcode: "09556001012340", amount: 10 })],
    adjustments: [{ kind: "service_charge", label: "Service charge", amount }],
    totals: { subtotal: 10, gstMode: "inclusive", gstAmount: null, gstRate: null, total: 10 + amount, confidence: 1 },
  });
  assert.equal(proposeReceipt(input(sc(1.01))).decision, "auto_approved"); // 10% + 1 cent
  assert.equal(proposeReceipt(input(sc(1.02))).decision, "needs_review");
});

test("G2 C3: a negative product line never auto-approves, even when the total is positive", () => {
  const x = schemaExtracted();
  x.lines[0] = { ...x.lines[0], amount: 7.9, discounts: [{ label: "Promo", amount: 8.4 }], unitPrice: null }; // net −0.50
  x.totals.total = 2.75; // −0.50 + 3.20 + 0.05
  const out = proposeReceipt(input(x));
  assert.equal(out.proposed.reconciliation.difference, 0);
  assert.equal(out.decision, "needs_review");
  assert.match(out.proposed.approvalChecks[0].detail ?? "", /product line 1 is negative/);
});

test("G2 C5: a fee-worded line above its cap is 'other' and fails R4 (S$500 'service charge', S$50 'bag charge')", () => {
  const big = schemaExtracted({
    lines: [xline({ lineNo: 1, description: "Mystery item service charge", amount: 500 })],
    totals: { subtotal: 500, gstMode: "inclusive", gstAmount: null, gstRate: null, total: 500, confidence: 1 },
  });
  assert.equal(proposeReceipt(input(big)).decision, "needs_review");
  const bag = schemaExtracted();
  bag.lines[2] = { ...bag.lines[2], amount: 50, unitPrice: 50 };
  bag.totals.total = 60.6;
  const b = proposeReceipt(input(bag));
  assert.equal(b.proposed.reviewLines[2].kind, "other");
  assert.equal(b.decision, "needs_review");
  const realBag = proposeReceipt(input(schemaExtracted()));
  assert.equal(realBag.proposed.reviewLines[2].kind, "fee");
  assert.equal(realBag.decision, "auto_approved");
});
