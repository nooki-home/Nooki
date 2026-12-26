import test from "node:test";
import assert from "node:assert/strict";
import type { Dataset } from "../../core/domain/dataset.ts";
import { makePackSize } from "../../core/domain/units.ts";
import { potentialVsRealisedSavings } from "../../core/selectors/selectors.ts";
import sample from "../../core/testing/sample/index.ts";
import { quantityLabel } from "./names.ts";

const label = (packSize: ReturnType<typeof makePackSize>, baseQuantity: number, isVariableWeight = false) => {
  const product = { ...sample.products[0], id: "pr-x", packSize, isVariableWeight };
  return quantityLabel({ ...sample, products: [product] } as Dataset, "pr-x", baseQuantity);
};

test("whole packs: one pack is its label, more state the count", () => {
  const milk = makePackSize(1, "l");
  assert.equal(label(milk, 1000), "1 L");
  assert.equal(label(milk, 2000), "2 × 1 L");
  assert.equal(label(makePackSize(44, "unit", 1, "pants"), 88), "2 × 44 pants");
  assert.equal(label(makePackSize(100, "g", 4), 400), "4 × 100 g");
  assert.equal(label(makePackSize(100, "g", 4), 800), "2 packs of 4 × 100 g");
});

test("rounding in the stored quantity does not hide a whole pack count", () => {
  assert.equal(label(makePackSize(333.333, "g"), 1000), "3 × 333.333 g");
});

test("part packs state the total amount, not a fraction of a pack", () => {
  assert.equal(label(makePackSize(1, "l"), 1500), "1.5 L");
  assert.equal(label(makePackSize(1, "l"), 500), "500 ml");
  assert.equal(label(makePackSize(44, "unit", 1, "pants"), 66), "66 pcs");
  assert.equal(label(makePackSize(2, "unit"), 1), "1 pc");
});

test("products sold by weight state the weight, even when it is a whole multiple of the nominal pack", () => {
  const loose = makePackSize(600, "g");
  assert.equal(label(loose, 742, true), "742 g");
  assert.equal(label(loose, 1200, true), "1.2 kg");
  assert.equal(label(loose, 999.6, true), "1 kg");
});

test("a product that is gone has no label", () => {
  assert.equal(quantityLabel(sample, "pr-gone", 1000), "");
});

test("sample savings: the label covers the quantity the amounts are for", () => {
  const { potential, realised } = potentialVsRealisedSavings(sample);
  const said = (name: string, entries: typeof potential.entries) => {
    const p = sample.products.find((x) => `${x.brand} ${x.name}`.startsWith(name))!;
    const e = entries.find((x) => x.productId === p.id)!;
    return quantityLabel(sample, p.id, e.baseQuantity);
  };
  assert.equal(said("Meiji Fresh Milk", potential.entries), "2 × 1 L");
  assert.equal(said("Pampers", realised.entries), "2 × 44 pants");
});
