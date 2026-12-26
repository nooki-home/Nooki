import test from "node:test";
import assert from "node:assert/strict";
import sample from "../core/testing/sample/index.ts";
import { addFreeText, addProduct, groupByAisle, parseEntries, suggestedItems, type ListItem } from "./shop.ts";

const ids = (l: ListItem[]) => l.map((i) => i.id);

test("shopping-list ids stay unique when items are removed and added again", () => {
  let list: ListItem[] = [];
  list = addFreeText(list, "birthday candles");
  list = addProduct(list, "pr-a");
  list = addFreeText(list, "birthday candles");
  list = list.filter((i) => i.freeText !== "birthday candles" || i.id === list[0].id); // remove the second one
  list = addFreeText(list, "birthday candles");
  list = addProduct(list, "pr-b");
  assert.equal(new Set(ids(list)).size, list.length, ids(list).join(", "));
});

test("removing a product line and re-adding it does not reuse the id", () => {
  let list = addProduct([], "pr-a");
  const first = list[0].id;
  list = addProduct(list.filter((i) => i.id !== first), "pr-a");
  assert.notEqual(list[0].id, first);
});

test("suggested items say 'last bought' in words and never '1 days'", () => {
  for (const i of suggestedItems(sample)) assert.doesNotMatch(i.reason ?? "", /\b1 days|\b0 days/);
});

test("typed text becomes known products where whole words match, and separate items at commas", () => {
  const got = parseEntries("meiji milk, birthday candles,, ", sample);
  assert.equal(got.length, 2);
  assert.ok("productId" in got[0] && got[0].title === "Meiji Fresh Milk", JSON.stringify(got));
  assert.deepEqual(got[1], { freeText: "birthday candles", title: "birthday candles" });
  // Part of a word is not a match: "ilk" must not put milk on the list.
  assert.ok("freeText" in parseEntries("ilk", sample)[0]);
});

test("the list is grouped by aisle with nothing lost, and unknown things last", () => {
  const items: ListItem[] = [...addFreeText([], "candles"), ...suggestedItems(sample)];
  const groups = groupByAisle(items, sample);
  assert.equal(groups.flatMap((g) => g.items).length, items.length);
  assert.equal(groups[0].name, "Fruit & vegetables");
  assert.deepEqual(groups.at(-1)?.items.map((i) => i.freeText), ["candles"]);
});
