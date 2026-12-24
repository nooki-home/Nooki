import { test } from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { validateRecord } from "../../core/schema/index.ts";
import { compareList } from "../shop.ts";
import { loadDataset } from "../../core/load.ts";
import { mergeProduct, newShoppingItem, storedList, suggestionsFor, withStatus } from "./shoppingList.ts";

const NOW = Date.parse("2026-12-24T10:00:00+08:00");

test("shopping items: build, tick, merge, list and compare", () => {
  const productId = suggestionsFor(sample)[0].productId!;
  const added = newShoppingItem({ productId: "pr_01jfz3k9q8w2c7d5x0m4t6v1bn" }, "manual", NOW);
  const res = validateRecord("shopping.item", { _kind: "shopping.item", _v: 1, id: added.id, updatedAt: NOW, updatedBy: "dev_00000000", data: added.data });
  assert.ok(res.success);

  const item = { ...added.data, productId };
  const ds = { ...sample, shoppingItems: [item] };
  assert.equal(storedList(ds)[0].checked, false);
  assert.equal(suggestionsFor(ds).some((s) => s.productId === productId), false);
  assert.equal(mergeProduct(ds, productId, NOW)!.data.quantity, 2);
  const bought = withStatus(item, "bought", NOW).data;
  assert.equal(storedList({ ...sample, shoppingItems: [bought] })[0].checked, true);
  assert.equal("doneAt" in withStatus(bought, "open", NOW).data, false);
  assert.equal(mergeProduct({ ...sample, shoppingItems: [bought] }, productId, NOW)!.data.status, "open");
  assert.equal(mergeProduct(sample, productId, NOW), undefined);
});

test("an empty list compares nothing and shows no saving", () => {
  const c = compareList(storedList(sample), sample);
  assert.deepEqual([c.comparableCount, c.storeSaving, c.commonSaving, c.splitSaving], [0, 0, 0, 0]);
});

test("with no store prices there is nothing in common and no saving", () => {
  const list = [{ id: "a", productId: "pr_x", quantity: 1, checked: false, source: "manual" as const }];
  const c = compareList(list, { ...sample, observations: [] });
  assert.deepEqual([c.stores.length, c.commonCount, c.commonSaving, c.storeSaving], [0, 0, 0, 0]);
});

test("the loader hands shopping items and barcode answers to the screens", () => {
  const { id, data } = newShoppingItem({ freeText: "ice" }, "manual", NOW);
  const file = (kind: string, rid: string, d: unknown, by = "dev_00000000") => JSON.stringify({ _kind: kind, _v: 1, id: rid, updatedAt: NOW, updatedBy: by, data: d });
  const lookup = { gtin14: "09556001012345", status: "not_found", source: "barcode_off", fetchedAt: "2026-12-24T10:00:00+08:00" };
  const ds = loadDataset(new Map([
    [`shopping/${id}.json`, file("shopping.item", id, data)],
    ["lookups/09556001012345.result.json", file("lookup.result", "bl_01jfz3k9q8w2c7d5x0m4t6v1bn", lookup, "action:barcode-lookup")],
  ]), { nowMs: NOW }).dataset;
  assert.equal(ds.shoppingItems?.[0].freeText, "ice");
  assert.equal(ds.barcodeLookups?.[0].status, "not_found");
});
