// Stored shopping items (shopping/ records) <-> the rows the shop screen and its comparison use.
import type { Dataset } from "../../core/domain/dataset.ts";
import type { ShoppingListItem } from "../../core/domain/types.ts";
import { toSgtIso } from "../../core/dates.ts";
import { newId } from "../../core/ids.ts";
import { suggestedItems, type ListItem } from "../shop.ts";

type Item = ShoppingListItem & { householdId: "hh_me" };
const own = (i: ShoppingListItem): Item => ({ ...i, householdId: "hh_me" });

/** Open and bought items, oldest first. Removed ones never show. */
export function storedList(ds: Dataset): ListItem[] {
  const reasons = new Map(suggestedItems(ds).map((s) => [s.productId, s.reason]));
  return (ds.shoppingItems ?? [])
    .filter((i) => i.status !== "removed")
    .map((i) => {
      const fromHistory = i.source === "replenishment";
      return {
        id: i.id,
        productId: i.productId,
        freeText: i.freeText ?? (i.productId ? undefined : "Item"),
        quantity: i.quantity,
        checked: i.status === "bought",
        source: fromHistory ? ("replenishment" as const) : ("manual" as const),
        reason: fromHistory && i.productId ? reasons.get(i.productId) : undefined,
      };
    });
}

/** Running-low products that are not on the list yet. */
export function suggestionsFor(ds: Dataset): ListItem[] {
  const have = new Set((ds.shoppingItems ?? []).filter((i) => i.status !== "removed").map((i) => i.productId));
  return suggestedItems(ds).filter((s) => !have.has(s.productId));
}

export function newShoppingItem(
  what: { productId: string } | { freeText: string },
  source: "manual" | "replenishment",
  nowMs: number,
) {
  const id = newId("sl", nowMs);
  const data: Item = { id, householdId: "hh_me", ...what, quantity: 1, status: "open", source, createdAt: toSgtIso(nowMs) };
  return { id, data };
}

export function withStatus(item: ShoppingListItem, status: "open" | "bought", nowMs: number) {
  const { doneAt: _done, ...rest } = own(item);
  void _done;
  return { id: item.id, data: { ...rest, status, ...(status === "bought" ? { doneAt: toSgtIso(nowMs) } : {}) } };
}

export const withQuantity = (item: ShoppingListItem, quantity: number) => ({ id: item.id, data: { ...own(item), quantity } });

/** Adding a product already on the list: raise its quantity, or reopen it if it was ticked. Undefined when new. */
export function mergeProduct(ds: Dataset, productId: string, nowMs: number) {
  const items = (ds.shoppingItems ?? []).filter((i) => i.productId === productId && i.status !== "removed");
  const open = items.find((i) => i.status === "open");
  if (open) return withQuantity(open, open.quantity + 1);
  return items[0] ? withStatus(items[0], "open", nowMs) : undefined;
}
