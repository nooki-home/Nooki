import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { homeModel, MAX_CHEAPER, MAX_RUNNING } from "./home.ts";
import { potentialVsRealisedSavings } from "../../core/selectors/selectors.ts";
import { newShoppingItem, withStatus } from "./shoppingList.ts";
import { productSeries, usualPrice } from "./series.ts";
import { frequentProducts } from "../../core/selectors/selectors.ts";
import { recommendGrocery } from "../../core/buyNow/buyNow.ts";
import type { GroceryBuyNowFacts } from "../../core/domain/types.ts";

test("the good-price count is the real count, not the number shown", () => {
  const m = homeModel(sample);
  assert.ok(m.goodPriceCount >= m.cheaper.length);
  assert.ok(m.cheaper.length <= MAX_CHEAPER);
  assert.equal(m.goodPriceCount, 4, "the sample has four good prices; the old screen said 3");
  assert.ok(m.running.length <= MAX_RUNNING);
  assert.ok(m.runningCount >= m.running.length);
});

test("usual price is the engine's 365-day paid average everywhere", () => {
  const ids = frequentProducts(sample, 12).map((p) => p.productId).filter((id) => (productSeries(sample, id)?.points.length ?? 0) >= 3);
  assert.ok(ids.length > 5);
  for (const id of ids) {
    const f = recommendGrocery(id, sample).facts as GroceryBuyNowFacts;
    const u = usualPrice(sample, id);
    assert.equal(u?.unit.value, f.avgPaidUnitPrice?.displayValue);
    const s = productSeries(sample, id)!;
    if (s.soldByWeight) assert.equal(s.usual, f.avgPaidUnitPrice?.displayValue);
    else {
      const p = sample.products.find((x) => x.id === id)!;
      assert.equal(s.usual, Math.round(f.avgPaidUnitPrice!.perBaseUnit * p.packSize.baseQuantity * 100) / 100);
    }
  }
});

test("Home's saved figure is the receipts-only realised saving Insights shows, never the potential one", () => {
  const m = homeModel(sample);
  const s = potentialVsRealisedSavings(sample);
  assert.equal(m.saved.total, s.realised.total);
  assert.equal(m.saved.since, s.periodStart);
  assert.ok(m.saved.total > 0, "the sample has savings on its receipts");
  assert.equal(m.cheaperAll.length, m.goodPriceCount);
});

test("Home counts what is still to buy on the saved list", () => {
  const a = newShoppingItem({ freeText: "Eggs" }, "manual", Date.parse("2026-11-20T10:00:00+08:00")).data;
  const b = newShoppingItem({ freeText: "Bread" }, "manual", Date.parse("2026-11-20T10:00:00+08:00")).data;
  const ticked = withStatus(b, "bought", Date.parse("2026-11-20T11:00:00+08:00")).data;
  assert.equal(homeModel({ ...sample, shoppingItems: [a, ticked] }).toBuy, 1);
  assert.equal(homeModel(sample).toBuy, 0);
});
