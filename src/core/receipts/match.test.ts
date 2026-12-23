import { test } from "node:test";
import assert from "node:assert/strict";
import { matchLine } from "./match.ts";
import { matchContext, MILK_GTIN, PR_EGGS, PR_MILK } from "./testing/fixtures.ts";
import type { MatchContext } from "./types.ts";

const ctx = (over: Partial<MatchContext> = {}): MatchContext => ({ ...matchContext(), retailerId: "fairprice", ...over });

test("barcode match comes first and is exact", () => {
  const r = matchLine({ kind: "product", barcode: MILK_GTIN, rawText: "PASAR FRESH EGGS 10S", description: "x" }, ctx());
  assert.equal(r.productId, PR_MILK);
  assert.deepEqual(r.identification, { source: "barcode_cache", confidence: 1, matchType: "exact" });
});

test("alias exact on (retailer, normalised text)", () => {
  const r = matchLine({ kind: "product", rawText: "PASAR  FRESH EGGS 10S", description: "Eggs" }, ctx());
  assert.equal(r.productId, PR_EGGS);
  assert.equal(r.identification?.source, "receipt_alias");
});

test("alias for another retailer does not match", () => {
  const r = matchLine({ kind: "product", rawText: "PASAR FRESH EGGS 10S", description: "x" }, ctx({ retailerId: "giant" }));
  assert.equal(r.productId, undefined);
});

test("no retailer → no alias match", () => {
  const r = matchLine({ kind: "product", rawText: "PASAR FRESH EGGS 10S", description: "x" }, ctx({ retailerId: undefined }));
  assert.equal(r.productId, undefined);
});

test("equivalent alias, unknown product or conflicting aliases are not exact", () => {
  const eqv = ctx({ aliases: [{ retailerId: "fairprice", normalisedText: "pasar fresh eggs 10s", productId: PR_EGGS, matchType: "equivalent" }] });
  assert.equal(matchLine({ kind: "product", rawText: "PASAR FRESH EGGS 10S", description: "x" }, eqv).productId, undefined);
  const unknown = ctx({ knownProductIds: new Set([PR_MILK]) });
  assert.equal(matchLine({ kind: "product", rawText: "PASAR FRESH EGGS 10S", description: "x" }, unknown).productId, undefined);
  const conflict = ctx({ aliases: [...matchContext().aliases, { retailerId: "fairprice", normalisedText: "pasar fresh eggs 10s", productId: PR_MILK, matchType: "exact" }] });
  assert.equal(matchLine({ kind: "product", rawText: "PASAR FRESH EGGS 10S", description: "x" }, conflict).productId, undefined);
});

test("barcode pointing at an unknown product falls through", () => {
  const r = matchLine({ kind: "product", barcode: MILK_GTIN, rawText: "zzz", description: "zzz" }, ctx({ knownProductIds: new Set([PR_EGGS]) }));
  assert.equal(r.productId, undefined);
});

test("token similarity ≥ 0.85 is a suggestion only, never a match", () => {
  const c = ctx({ productNames: [{ productId: PR_MILK, text: "Meiji Fresh Milk 2L Bottle Pack Chilled" }] });
  // 6/7 tokens shared with the product name: Dice = 12/13 ≈ 0.923
  const r = matchLine({ kind: "product", rawText: "MEIJI FRESH MILK 2L BOTTLE CHILLED", description: "x" }, c);
  assert.equal(r.productId, undefined);
  assert.equal(r.identification, undefined);
  assert.equal(r.suggestions.length, 1);
  assert.equal(r.suggestions[0].productId, PR_MILK);
  assert.equal(r.suggestions[0].source, "receipt_fuzzy");
  // below threshold: 3/5 vs 5 tokens
  const low = matchLine({ kind: "product", rawText: "MEIJI MILK 1L", description: "x" }, c);
  assert.deepEqual(low.suggestions, []);
});

test("non-product lines are not matched", () => {
  assert.deepEqual(matchLine({ kind: "fee", barcode: MILK_GTIN, rawText: "BAG", description: "bag" }, ctx()), { suggestions: [] });
});
