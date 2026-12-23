import test from "node:test";
import assert from "node:assert/strict";
import sample from "../core/testing/sample/index.ts";
import { addFreeText, addProduct, suggestedItems, type ListItem } from "./shop.ts";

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
