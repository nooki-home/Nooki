import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { compareList, suggestedItems } from "../shop.ts";
import { homeModel } from "./home.ts";
import { isRunningOut, storedList } from "./shoppingList.ts";
import { isFairCommon, listToCompare, whereToShop, whereToShopThisWeek } from "./whereToShop.ts";

test("Home compares the same list the Shopping list shows in sample mode", () => {
  // The Shopping list's sample example: the saved list is empty, so it shows the items running low.
  assert.equal(storedList(sample).length, 0);
  const shown = suggestedItems(sample).filter((i) => isRunningOut(sample, i.dueOn));
  const { items, saved } = listToCompare(sample);
  assert.equal(saved, false);
  assert.deepEqual(items.map((i) => i.productId), shown.map((i) => i.productId));
});

test("Home and the Shopping list reach the same answer", () => {
  const shown = suggestedItems(sample).filter((i) => isRunningOut(sample, i.dueOn));
  const cmp = compareList(shown, sample);
  const home = whereToShopThisWeek(sample);
  assert.equal(home.cmp.cheapestComplete?.retailerId, cmp.cheapestComplete?.retailerId);
  assert.equal(isFairCommon(home.cmp), isFairCommon(cmp));
  // What the Shopping list says when neither a complete store nor a fair shared basket exists.
  if (!cmp.cheapestComplete && !isFairCommon(cmp)) assert.equal(home.verdict.kind, "too-few");
  assert.equal(homeModel(sample).basket.summary, home.verdict.summary);
  // Home never names a cheapest store the Shopping list would not.
  if (home.verdict.kind === "too-few") assert.equal(homeModel(sample).basket.rows.length, 0);
});

test("the verdict sentence names the list and only claims what the numbers show", () => {
  assert.match(whereToShop([], sample).verdict.summary, /^Nothing on your list/);
  const v = whereToShopThisWeek(sample).verdict;
  assert.match(v.summary, /of the items running low/);
  assert.doesNotMatch(v.summary, /\(s\)/);
});
