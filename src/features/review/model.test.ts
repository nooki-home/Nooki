import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Product, ProductAlias, Receipt } from "../../core/domain/types.ts";
import { proposeReceipt } from "../../core/receipts/pipeline.ts";
import { extracted, matchContext, NOW_MS, PR_EGGS, PR_MILK, RC, RC_EARLIER, run, xline } from "../../core/receipts/testing/fixtures.ts";
import { validateRecord } from "../../core/schema/file.ts";
import {
  draftFromReceipt,
  draftToCopy,
  keptDecision,
  learnAliases,
  liveChecks,
  MANUAL_MATCH,
  newLine,
  notDuplicateOf,
  parseMoneyText,
  planApproval,
  planDecision,
  recomputeLineTotal,
  reviewData,
  searchProducts,
  splitPurchasedAt,
  type Draft,
} from "./model.ts";

const PU = "pu_01jfz3k9q8w2c7d5x0m4t6v1bn";
const AU = "au_01jfz3k9q8w2c7d5x0m4t6v1bn";
const AL = "al_01jfz3k9q8w2c7d5x0m4t6v1bn";
const AT = "2026-12-21T19:05:00+08:00";
const env = (kind: string, id: string, data: unknown) => ({ _kind: kind, _v: 1, id, updatedAt: 1766300000000, updatedBy: "dev_0a1b2c3d", data });
const valid = (kind: string, id: string, data: unknown) => {
  const r = validateRecord(kind as never, env(kind, id, data));
  assert.equal(r.success, true, r.success ? "" : JSON.stringify(r.error.issues.slice(0, 3)));
};

function product(id: string, name: string): Product {
  return {
    id, domain: "grocery", categoryId: "cat-dairy", name, isVariableWeight: false, barcodes: [], identSource: "manual", identConfidence: 1,
    packSize: { packQuantity: 2, packUnit: "l", packCount: 1, baseUnit: "ml", baseQuantity: 2000, label: "2 L" }, createdAt: "2026-12-01T10:00:00+08:00",
  };
}
const PRODUCTS = [product(PR_MILK, "Meiji Fresh Milk"), product(PR_EGGS, "Pasar Fresh Eggs")];
const KNOWN = new Set([PR_MILK, PR_EGGS]);

/** A receipt as the loader hands it over after the receipt job proposed it (fixture FairPrice receipt, S$10.65). */
function receiptFrom(over: Parameters<typeof extracted>[0] = {}, ctx = matchContext()): Receipt {
  const x = extracted(over);
  const out = proposeReceipt({ receiptId: RC, run: run(), extracted: x, sha256s: ["a".repeat(64)], others: [], match: ctx, nowMs: NOW_MS });
  const p = out.proposed;
  return {
    id: RC, householdId: "hh_me", captureChannel: "app_camera", status: out.decision === "auto_approved" ? "auto_approved" : "needs_review",
    retailerId: p.retailerId, storeLabel: p.storeLabel, purchasedAt: p.purchasedAt, receiptNumber: p.receiptNumber, printedTotal: p.printedTotal,
    gstMode: p.gstMode, gstAmount: p.gstAmount, roundingAdjustment: p.roundingAdjustment, approvalChecks: p.approvalChecks, reconciliation: p.reconciliation,
    extractedLines: out.extractedLines, reviewLines: p.reviewLines, adjustments: p.adjustments, createdAt: "2026-12-21T18:50:00+08:00",
    pages: [{ path: `inbox/2024-12/${RC}/p1.jpg`, mimeType: "image/jpeg", byteSize: 10, sha256: "a".repeat(64) }], readRequest: 1,
  };
}
const ctxFor = (receipts: Receipt[] = []) => ({ receipts, knownProductIds: KNOWN, nowMs: NOW_MS });
const approve = (r: Receipt, d: Draft, acknowledged = false, receipts: Receipt[] = [r], aliases: ProductAlias[] = []) => {
  const copy = draftToCopy(d, r);
  const checks = liveChecks(r, copy, { ...ctxFor(receipts), notDuplicateOf: notDuplicateOf(r) });
  let n = 0;
  return {
    copy, checks,
    plan: planApproval({
      receipt: r, copy, checks, acknowledged, products: PRODUCTS, aliases, at: AT, actorMemberId: "mb_01jfz3k9q8w2c7d5x0m4t6v1bn",
      ids: { purchaseId: PU, auditId: AU, newAliasId: () => `${AL.slice(0, -1)}${"bcdefg"[n++]}` },
    }),
  };
};

describe("draft <-> working copy", () => {
  test("the loaded receipt round-trips: same lines, same header, every header key written (null when empty)", () => {
    const r = receiptFrom();
    const copy = draftToCopy(draftFromReceipt(r), r);
    assert.deepEqual(copy.problems, []);
    assert.deepEqual(copy.reviewLines, r.reviewLines);
    assert.equal(copy.header.printedTotal, 10.65);
    assert.equal(copy.header.purchasedAt, r.purchasedAt);
    assert.deepEqual(Object.keys(copy.fileHeader).sort(), ["gstAmount", "gstMode", "printedTotal", "purchasedAt", "receiptNumber", "retailerId", "roundingAdjustment", "storeLabel"]);
    const d = { ...draftFromReceipt(r), receiptNumber: "" };
    assert.equal(draftToCopy(d, r).fileHeader.receiptNumber, null);
    valid("receipt.review", RC, reviewData(RC, copy));
  });

  test("typed money is parsed to exact cents; junk and 3 decimals are problems, never written", () => {
    assert.equal(parseMoneyText("3.65"), 365);
    assert.equal(parseMoneyText(""), undefined);
    assert.equal(parseMoneyText("3.655"), null);
    assert.equal(parseMoneyText("1e3"), null);
    const r = receiptFrom();
    const d = draftFromReceipt(r);
    d.printedTotal = "10.6x";
    d.lines[1].qty = "0";
    const copy = draftToCopy(d, r);
    assert.deepEqual(copy.problems.map((p) => p.field).sort(), ["line2.qty", "printedTotal"]);
    assert.throws(() => reviewData(RC, copy));
  });

  test("a stored amount that is not 2 dp is shown as it is and reported, never rounded silently", () => {
    const r = receiptFrom();
    const bad = { ...r, printedTotal: 10.655 };
    const d = draftFromReceipt(bad);
    assert.equal(d.printedTotal, "10.655");
    assert.deepEqual(draftToCopy(d, bad).problems.map((p) => p.field), ["printedTotal"]);
  });

  test("quantity x price recomputes the line amount less its discount, in cents", () => {
    assert.equal(recomputeLineTotal({ qty: "2", unitPrice: "3.95", discount: "0.50" }), "7.40");
    assert.equal(recomputeLineTotal({ qty: "0.455", unitPrice: "12.90", discount: "0" }), "5.87");
    assert.equal(recomputeLineTotal({ qty: "", unitPrice: "1", discount: "0" }), null);
  });

  test("date and time edits become an SGT timestamp; an untouched time keeps its seconds", () => {
    assert.deepEqual(splitPurchasedAt("2026-12-21T10:42:00Z"), { date: "2026-12-21", time: "18:42" });
    const r = { ...receiptFrom(), purchasedAt: "2026-12-21T18:42:31+08:00" };
    const d = draftFromReceipt(r);
    assert.equal(draftToCopy(d, r).header.purchasedAt, "2026-12-21T18:42:31+08:00");
    assert.equal(draftToCopy({ ...d, time: "09:05" }, r).header.purchasedAt, "2026-12-21T09:05:00+08:00");
    assert.equal(draftToCopy({ ...d, time: "" }, r).header.purchasedAt, "2026-12-21");
    assert.equal(draftToCopy({ ...d, time: "25:00" }, r).problems[0].field, "time");
  });
});

describe("live checks use the core rules with the actual numbers", () => {
  test("the fixture receipt passes R1-R4 as proposed", () => {
    const r = receiptFrom();
    const { checks } = approve(r, draftFromReceipt(r));
    assert.equal(checks.d15.passed, true, JSON.stringify(checks.d15.checks));
    assert.equal(checks.reconciliation.computedTotal, 1065);
  });

  test("editing a price breaks R1 with the difference in the detail; R1 tolerance is 1 cent", () => {
    const r = receiptFrom();
    const d = draftFromReceipt(r);
    d.lines[1].total = "3.21";
    let c = approve(r, d).checks;
    assert.equal(c.d15.checks[0].passed, true, "1 cent passes");
    d.lines[1].total = "3.22";
    c = approve(r, d).checks;
    assert.equal(c.d15.checks[0].passed, false);
    assert.equal(c.reconciliation.difference, -2);
    assert.match(c.d15.checks[0].detail!, /Computed S\$10\.67 vs printed S\$10\.65 \(diff S\$0\.02\)/);
  });

  test("D36: exclusive GST must be 9% of the taxable subtotal within 1 cent", () => {
    const r = receiptFrom();
    const d = draftFromReceipt(r);
    d.gstMode = "exclusive";
    d.gstAmount = "0.96"; // 9% of 10.65 = 0.96 (half-up 0.9585)
    d.printedTotal = "11.61";
    assert.equal(approve(r, d).checks.d15.checks[0].passed, true);
    d.gstAmount = "0.98";
    d.printedTotal = "11.63";
    const c = approve(r, d).checks;
    assert.equal(c.d15.checks[0].passed, false);
    assert.match(c.d15.checks[0].detail!, /not 9% of the taxable S\$10\.65/);
  });

  test("R4: unmatching a product line fails; picking a product by hand (manual, exact) passes", () => {
    const r = receiptFrom();
    const d = draftFromReceipt(r);
    d.lines[1] = { ...d.lines[1], productId: undefined, identification: undefined };
    assert.equal(approve(r, d).checks.d15.checks[3].passed, false);
    d.lines[1] = { ...d.lines[1], productId: PR_EGGS, identification: MANUAL_MATCH };
    assert.equal(approve(r, d).checks.d15.checks[3].passed, true);
  });

  test("R2 needs store and date; R3 rechecks against receipts as they are now", () => {
    const r = receiptFrom();
    const d = { ...draftFromReceipt(r), retailerId: "" };
    assert.equal(approve(r, d).checks.d15.checks[1].passed, false);
    const twin: Receipt = { ...receiptFrom(), id: RC_EARLIER, status: "approved", pages: [] };
    const c = approve(r, draftFromReceipt(r), false, [r, twin]).checks;
    assert.equal(c.duplicate.duplicateOfReceiptId, RC_EARLIER);
    assert.equal(c.d15.checks[2].passed, false);
    // Once the owner marked it "not a duplicate" of that receipt, the same twin no longer fails R3.
    const marked: Receipt = { ...r, status: "needs_review", duplicateOfReceiptId: RC_EARLIER };
    const m = approve(marked, draftFromReceipt(marked), false, [marked, twin]).checks;
    assert.equal(m.duplicateOverridden, true);
    assert.equal(m.d15.checks[2].passed, true);
  });
});

describe("review -> purchase mapping", () => {
  test("approve writes a purchase whose lines and total match the reviewed copy; audit and review validate", () => {
    const r = receiptFrom();
    const { plan } = approve(r, draftFromReceipt(r));
    assert.ok(plan.ok, plan.ok ? "" : plan.message);
    const p = plan.purchase;
    assert.equal(p.id, PU);
    assert.equal(p.receiptId, RC);
    assert.equal(p.source, "receipt");
    assert.equal(p.retailerId, "fairprice");
    assert.equal(p.approvedVia, "member");
    assert.equal(p.total, 10.65);
    assert.deepEqual(p.lines.map((l) => [l.lineNo, l.productId, l.lineTotalPaid, l.lineDiscount, l.priceKind]), [
      [1, PR_MILK, 7.4, 0.5, "paid"], [2, PR_EGGS, 3.2, 0, "paid"], [3, undefined, 0.05, 0, "paid"],
    ]);
    assert.equal(p.lines[0].baseQuantity, 4000);
    assert.deepEqual(plan.review.decision, { status: "approved", at: AT, purchaseId: PU });
    assert.equal(plan.audit.action, "approve");
    assert.equal(plan.audit.recordId, RC);
    assert.equal((plan.audit.after as { purchaseId: string }).purchaseId, PU);
    assert.deepEqual(plan.aliases, []);
    valid("purchase", PU, p);
    valid("audit", AU, plan.audit);
    valid("receipt.review", RC, plan.review);
  });

  test("edits reach the purchase: a corrected quantity and total", () => {
    const r = receiptFrom();
    const d = draftFromReceipt(r);
    d.lines[1] = { ...d.lines[1], qty: "2", unitPrice: "3.20", total: "6.40" };
    d.printedTotal = "13.85";
    const { plan } = approve(r, d);
    assert.ok(plan.ok);
    assert.equal(plan.purchase.total, 13.85);
    assert.equal(plan.purchase.lines[1].quantity, 2);
    assert.deepEqual(plan.audit.changedFields, ["printedTotal", "reviewLines"]);
  });

  test("a failing rule needs the acknowledgement; then the difference and the reason are stored", () => {
    const r = receiptFrom();
    const d = draftFromReceipt(r);
    d.printedTotal = "10.95";
    const first = approve(r, d).plan;
    assert.equal(first.ok, false);
    assert.equal(!first.ok && first.needsAcknowledgement, true);
    const { plan } = approve(r, d, true);
    assert.ok(plan.ok);
    assert.equal(plan.review.decision?.acknowledgedDifference, 0.3);
    assert.match(plan.review.decision!.reason!, /^Approved anyway: R1 totals/);
    assert.deepEqual(plan.failed, ["R1_total_reconciles"]);
    assert.equal(plan.purchase.total, 10.65, "the purchase is what the lines add up to, not the printed total");
    valid("receipt.review", RC, plan.review);
  });

  test("no store or date, or unparsed fields, cannot be approved even with the acknowledgement", () => {
    const r = receiptFrom();
    assert.equal(approve(r, { ...draftFromReceipt(r), date: "" }, true).plan.ok, false);
    assert.equal(approve(r, { ...draftFromReceipt(r), printedTotal: "abc" }, true).plan.ok, false);
  });

  test("a line added by hand needs a description and an amount, then maps to the purchase", () => {
    const r = receiptFrom();
    const d = draftFromReceipt(r);
    const l = newLine(d.lines);
    assert.equal(l.lineNo, 4);
    d.lines.push({ ...l, kind: "fee", description: "Delivery", total: "" });
    assert.equal(approve(r, d, true).plan.ok, false);
    d.lines[3].total = "1.00";
    d.printedTotal = "11.65";
    const { plan } = approve(r, d);
    assert.ok(plan.ok);
    assert.equal(plan.purchase.lines[3].id, `${PU}.l4`);
    assert.equal(plan.review.reviewLines[3].id, `${RC}.l4`);
  });
});

describe("product search and alias learning", () => {
  test("search matches word starts, best first", () => {
    const opts = PRODUCTS.map((p) => ({ id: p.id, label: p.name }));
    assert.deepEqual(searchProducts("mei mil", opts).map((p) => p.id), [PR_MILK]);
    assert.deepEqual(searchProducts("fresh", opts).length, 2);
    assert.deepEqual(searchProducts("  ", opts), []);
  });

  test("a hand-matched line teaches an alias from the printed text; an alias saying the same is not rewritten", () => {
    // Eggs printed under a name no alias knows: the reviewer picks the product.
    const x = extracted({
      lines: [
        xline({ lineNo: 1, description: "Meiji Fresh Milk 2L", rawText: "MEIJI FRESH MILK 2L", barcode: "09556001012340", quantity: 2, unitPrice: 3.95, amount: 7.9, discounts: [{ label: "Promo", amount: 0.5 }] }),
        xline({ lineNo: 2, description: "Kampung eggs", rawText: "KAMPUNG EGGS 10S", amount: 3.2 }),
        xline({ lineNo: 3, description: "Carrier bag charge", rawText: "CARRIER BAG CHARGE", amount: 0.05, isNonProduct: true }),
      ],
    });
    const r = receiptFrom(x);
    const d = draftFromReceipt(r);
    assert.equal(d.lines[1].productId, undefined);
    d.lines[1] = { ...d.lines[1], productId: PR_EGGS, identification: MANUAL_MATCH };
    const { plan } = approve(r, d);
    assert.ok(plan.ok);
    assert.equal(plan.aliases.length, 1);
    assert.deepEqual({ ...plan.aliases[0], id: "" }, { id: "", householdId: "hh_me", retailerId: "fairprice", normalisedText: "kampung eggs 10s", productId: PR_EGGS, matchType: "exact", source: "manual", confidence: 1 });
    valid("alias", plan.aliases[0].id, plan.aliases[0]);
    const again = approve(r, d, false, [r], plan.aliases).plan;
    assert.ok(again.ok);
    assert.deepEqual(again.aliases, []);
  });

  test("an alias that pointed the text at another product is corrected in place", () => {
    const line = { ...receiptFrom().reviewLines[1], productId: PR_MILK, identification: MANUAL_MATCH };
    const old: ProductAlias = { id: AL, householdId: "hh_me", retailerId: "fairprice", normalisedText: "pasar fresh eggs 10s", productId: PR_EGGS, matchType: "exact", source: "manual", confidence: 1 };
    const out = learnAliases({ retailerId: "fairprice", lines: [line], rawTextOf: () => "PASAR FRESH EGGS 10S", existing: [old], newAliasId: () => "new" });
    assert.deepEqual(out.map((a) => [a.id, a.productId]), [[AL, PR_MILK]]);
    assert.deepEqual(learnAliases({ retailerId: undefined, lines: [line], rawTextOf: () => "x", existing: [], newAliasId: () => "n" }), []);
  });
});

describe("reject and not-a-duplicate", () => {
  test("reject needs a reason and writes the decision with the full working copy and an audit entry", () => {
    const r = receiptFrom();
    const copy = draftToCopy(draftFromReceipt(r), r);
    assert.equal(planDecision({ receipt: r, copy, status: "rejected", reason: " ", auditId: AU, at: AT }).ok, false);
    const p = planDecision({ receipt: r, copy, status: "rejected", reason: "Not my receipt", auditId: AU, at: AT });
    assert.ok(p.ok);
    assert.deepEqual(p.review.decision, { status: "rejected", at: AT, reason: "Not my receipt" });
    assert.equal(p.review.reviewLines.length, 3);
    assert.equal(p.audit.action, "reject");
    valid("receipt.review", RC, p.review);
    valid("audit", AU, p.audit);
  });

  test("not a duplicate is kept by later edit-only saves (rebuilt from its audit entry)", () => {
    const r: Receipt = { ...receiptFrom(), status: "duplicate", duplicateOfReceiptId: RC_EARLIER };
    const copy = draftToCopy(draftFromReceipt(r), r);
    const p = planDecision({ receipt: r, copy, status: "not_duplicate", reason: "Bought twice that day", auditId: AU, at: AT });
    assert.ok(p.ok);
    assert.equal(p.audit.reason, `Not a duplicate of ${RC_EARLIER}: Bought twice that day`);
    const after: Receipt = { ...r, status: "needs_review" };
    const audit = [{ ...p.audit, id: 1 }];
    assert.deepEqual(keptDecision(after, audit), { status: "not_duplicate", at: AT, reason: "Bought twice that day" });
    assert.equal(keptDecision(receiptFrom(), audit), undefined);
  });
});

test("a new product starts from the receipt text, with the pack size split off when there is one", async () => {
  const { newProductDraft } = await import("./model.ts");
  assert.deepEqual(newProductDraft("MEIJI FRESH MILK 2L"), { name: "Meiji Fresh Milk", quantityText: "2L" });
  assert.deepEqual(newProductDraft("PSR EGG 10"), { name: "Psr Egg 10" });
  assert.deepEqual(newProductDraft("Coke 12 x 330ml"), { name: "Coke", quantityText: "12 x 330ml" });
});

test("matching a line also matches unmatched lines with the same text, and nothing else", async () => {
  const { matchLines, newLine } = await import("./model.ts");
  const line = (lineNo: number, description: string, productId?: string) => ({ ...newLine([]), lineNo, description, productId });
  const out = matchLines([line(1, "Eggs"), line(2, "EGGS"), line(3, "Milk"), line(4, "Eggs", "other")], 1, "eggs");
  assert.deepEqual(out.map((l) => l.productId), ["eggs", "eggs", undefined, "other"]);
});

describe("D43: a Johor Bahru receipt in ringgit", () => {
  const jb = (): Receipt => ({ ...receiptFrom(), retailerId: "lotuss", currency: "MYR", gstMode: "absent", gstAmount: undefined });
  const plan = (r: Receipt, rate?: number) => {
    const copy = draftToCopy(draftFromReceipt(r), r);
    const checks = liveChecks(r, copy, { ...ctxFor([r]), myrPerSgd: rate });
    return { checks, plan: planApproval({ receipt: r, copy, checks, acknowledged: true, products: PRODUCTS, aliases: [], at: AT, myrPerSgd: rate, ids: { purchaseId: PU, auditId: AU, newAliasId: () => AL } }) };
  };

  test("no rate: R5 fails and the receipt cannot be approved, not even anyway", () => {
    const { checks, plan: p } = plan(jb());
    assert.equal(checks.d15.checks.find((c) => c.rule === "R5_currency")?.passed, false);
    assert.ok(!p.ok && /Set S\$1 = RM in Settings/.test(p.message));
  });

  test("with the rate: every amount saved in S$, the ringgit and the rate kept", () => {
    const { checks, plan: p } = plan(jb(), 3.3);
    assert.equal(checks.d15.checks.find((c) => c.rule === "R5_currency")?.passed, true);
    assert.ok(p.ok);
    if (!p.ok) return;
    assert.equal(p.purchase.original?.total, 10.65);
    assert.equal(p.purchase.total, 3.23); // RM10.65 / 3.30 = 3.227…
    valid("purchase", PU, p.purchase);
  });

  test("an S$ receipt has no R5 row and no original", () => {
    const { checks, plan: p } = plan(receiptFrom(), 3.3);
    assert.equal(checks.d15.checks.some((c) => c.rule === "R5_currency"), false);
    assert.ok(p.ok && p.purchase.original === undefined);
  });
});
