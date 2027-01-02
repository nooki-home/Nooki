// D43: ringgit on screen, and JB stores never in "Where to shop".
import { test } from "node:test";
import assert from "node:assert/strict";
import { dataset as sample } from "../../core/testing/sample/index.ts";
import type { Dataset } from "../../core/domain/dataset.ts";
import type { PriceObservation } from "../../core/domain/types.ts";
import { retailerBasketComparison } from "../../core/selectors/selectors.ts";
import { formatMoneyIn, formatMYR } from "../format.ts";
import { jbPrices, myrToSgd, myrWithSgd, ownerRate } from "./jb.ts";

test("RM amounts with S$ at the owner's rate", () => {
  assert.equal(formatMYR(45.6), "RM 45.60");
  assert.equal(formatMYR(-1.2), "-RM 1.20");
  assert.equal(formatMYR(1234.5), "RM 1,234.50");
  assert.equal(formatMoneyIn("SGD", 4.95), "S$4.95");
  assert.equal(myrWithSgd(45.6, 3.3), "RM 45.60 (S$13.82 at S$1 = RM 3.30)");
  assert.equal(myrWithSgd(45.6, undefined), "RM 45.60 (set S$1 = RM in Settings to see S$)");
  assert.equal(myrToSgd(17.9, 3.3), 5.42);
  assert.equal(ownerRate(sample), 3.3);
  assert.equal(ownerRate({ household: { ...sample.household, exchangeRate: undefined } }), undefined);
});

const jaya = (over: Partial<PriceObservation> = {}): PriceObservation => {
  const base = sample.observations.find((o) => o.productId === "prod-eggs" && o.source === "scraper")!;
  return { ...base, id: "po-jaya-1", retailerId: "ret-jaya-grocer", currency: "MYR", shelfPrice: 17.9, effectivePrice: 17.9, sourceUrl: "https://www.jayagrocer.com/products/x", promotion: undefined, ...over };
};

test("the product page's In JB line: RM and S$ at the rate now, or RM only with no rate", () => {
  const ds: Dataset = { ...sample, myrObservations: [jaya({ observedAt: "2026-11-16T02:00:00+08:00" }), jaya({ id: "po-jaya-0", observedAt: "2026-11-01T02:00:00+08:00", effectivePrice: 19 }), jaya({ id: "po-q", validationStatus: "quarantined", observedAt: "2026-11-17T03:00:00+08:00", effectivePrice: 1 })] };
  const lines = jbPrices(ds, "prod-eggs");
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].store, lines[0].rm, lines[0].sgd], ["Jaya Grocer (JB)", "RM17.90", "S$5.42"]);
  const noRate = jbPrices({ ...ds, household: { ...ds.household, exchangeRate: undefined } }, "prod-eggs");
  assert.equal(noRate[0].sgd, undefined);
  assert.deepEqual(jbPrices(sample, "prod-eggs"), []);
});

test("JB stores never appear in Where to shop, even with S$-looking prices", () => {
  // a JB store with a scraper price in the S$ list (which the loader never does) is still left out
  const ds: Dataset = { ...sample, observations: [...sample.observations, jaya({ currency: "SGD", observedAt: sample.now })] };
  const cmp = retailerBasketComparison([{ productId: "prod-eggs", quantity: 1 }], ds);
  assert.ok(cmp.retailers.length > 0);
  assert.ok(cmp.retailers.every((r) => !["ret-jaya-grocer", "ret-lotuss", "ret-aeon-my", "ret-giant-my"].includes(r.retailerId)));
});
