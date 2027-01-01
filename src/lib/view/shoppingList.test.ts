import { test } from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { validateRecord } from "../../core/schema/index.ts";
import { compareList } from "../shop.ts";
import { loadDataset } from "../../core/load.ts";
import { addedMessage, addToList, capitalise, newShoppingItem, onList, reopen, snoozeItem, storedList, suggestionsFor, withStatus } from "./shoppingList.ts";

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
  assert.equal(addToList(ds, { productId }, "manual", NOW).data.quantity, 2);
  const bought = withStatus(item, "bought", NOW).data;
  assert.equal(storedList({ ...sample, shoppingItems: [bought] })[0].checked, true);
  assert.equal("doneAt" in withStatus(bought, "open", NOW).data, false);
  assert.equal(addToList({ ...sample, shoppingItems: [bought] }, { productId }, "manual", NOW).data.status, "open");
  assert.notEqual(addToList(sample, { productId }, "manual", NOW).id, item.id);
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

test("the same words typed twice raise the quantity instead of adding a second line", () => {
  const milk = newShoppingItem({ freeText: "Oat milk" }, "manual", NOW);
  const again = addToList({ ...sample, shoppingItems: [milk.data] }, { freeText: "oat milk " }, "manual", NOW);
  assert.deepEqual([again.id, again.data.quantity], [milk.id, 2]);
});

test("a receipt recorded after an item was listed ticks it off, and putting it back holds", () => {
  const purchase = sample.purchases.find((p) => p.lines.some((l) => l.productId))!;
  const productId = purchase.lines.find((l) => l.productId)!.productId!;
  const at = (iso: string) => Date.parse(iso);
  const listed = at("2026-11-20T10:00:00+08:00");
  const item = newShoppingItem({ productId }, "manual", listed).data;
  const with_ = (purchasedAt: string, createdAt: string, i: typeof item = item) => ({ ...sample, purchases: [{ ...purchase, purchasedAt, createdAt }], shoppingItems: [i] });

  const after = with_("2026-11-20T18:00:00+08:00", "2026-11-20T21:00:00+08:00");
  assert.equal(storedList(after)[0].checked, true);
  assert.ok(storedList(after)[0].boughtFrom);
  assert.equal(onList(after, productId), false);
  // Bought before it was listed: still to buy, even though the receipt came in later.
  assert.equal(storedList(with_("2026-11-20T09:00:00+08:00", "2026-11-20T21:00:00+08:00"))[0].checked, false);
  // A receipt with no time counts for the whole day.
  assert.equal(storedList(with_("2026-11-20", "2026-11-20T21:00:00+08:00"))[0].checked, true);
  assert.equal(storedList(with_("2026-11-19", "2026-11-20T21:00:00+08:00"))[0].checked, false);

  const back = reopen(after, item, at("2026-11-20T22:00:00+08:00")).data;
  assert.equal(storedList({ ...after, shoppingItems: [back] })[0].checked, false);
  assert.equal(addToList(after, { productId }, "manual", at("2026-11-20T22:00:00+08:00")).data.createdAt, back.createdAt);
});

test("'Still have plenty' hides a suggestion for a while, then it comes back", () => {
  const productId = suggestionsFor(sample)[0].productId!;
  const now = Date.parse(sample.now);
  const snoozed = snoozeItem(sample, productId, now);
  const res = validateRecord("shopping.item", { _kind: "shopping.item", _v: 1, id: snoozed.id, updatedAt: NOW, updatedBy: "dev_00000000", data: { ...snoozed.data, productId: "pr_01jfz3k9q8w2c7d5x0m4t6v1bn" } });
  assert.ok(res.success);
  const ds = { ...sample, shoppingItems: [snoozed.data] };
  const shown = (d: typeof sample) => suggestionsFor(d).some((s) => s.productId === productId);
  assert.equal(shown(ds), false);
  assert.equal(storedList(ds).length, 0);
  const old = snoozeItem(sample, productId, now - 40 * 86_400_000);
  assert.equal(shown({ ...sample, shoppingItems: [old.data] }), true);
  assert.equal(snoozeItem(ds, productId, now).id, snoozed.id);
});

test("typed items are saved with a capital first letter and matched whatever the case", () => {
  const eggs = addToList(sample, { freeText: " eggs " }, "manual", NOW);
  assert.equal(eggs.data.freeText, "Eggs");
  assert.equal(addToList({ ...sample, shoppingItems: [eggs.data] }, { freeText: "EGGS" }, "manual", NOW).data.quantity, 2);
  assert.equal(capitalise("oat milk"), "Oat milk");
  assert.equal(capitalise(""), "");
});

test("the add message says when an item was already on the list", () => {
  assert.equal(addedMessage([{ title: "Bananas", quantity: 2 }]), "Bananas, now 2.");
  assert.equal(addedMessage([{ title: "Eggs", quantity: 1 }, { title: "Bread", quantity: 1 }]), "Added Eggs, Bread.");
  assert.equal(addedMessage([{ title: "Eggs", quantity: 1 }, { title: "Milk", quantity: 3 }]), "Added Eggs. Milk, now 3.");
});
