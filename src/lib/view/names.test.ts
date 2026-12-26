import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { amountBought } from "./names.ts";

test("the amount bought counts packs, so two packs never read as one", () => {
  const milk = sample.products.find((p) => p.name === "Fresh Milk" && p.packSize.label === "1 L")!;
  const base = milk.packSize.baseQuantity;
  assert.equal(amountBought(sample, milk.id, base), "1 L");
  assert.equal(amountBought(sample, milk.id, base * 2), "2 × 1 L");
  assert.equal(amountBought(sample, milk.id, base * 0.69), "690 ml");
  assert.equal(amountBought(sample, milk.id, base * 1.5), "1.5 L");
});
