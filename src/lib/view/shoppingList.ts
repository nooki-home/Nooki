// Stored shopping items (shopping/ records) <-> the rows the shop screen and its comparison use.
import type { Dataset } from "../../core/domain/dataset.ts";
import type { Purchase, ShoppingListItem } from "../../core/domain/types.ts";
import { addDays, toSgtIso } from "../../core/dates.ts";
import { newId } from "../../core/ids.ts";
import { replenishmentFor } from "../../core/selectors/selectors.ts";
import { suggestedItems, type ListItem } from "../shop.ts";
import { daysFrom } from "./dates.ts";
import { retailerName } from "./names.ts";

type Item = ShoppingListItem & { householdId: "hh_me" };
const own = (i: ShoppingListItem): Item => ({ ...i, householdId: "hh_me" });

const sgtDay = (iso: string): string => toSgtIso(Date.parse(iso)).slice(0, 10);

/** "Running out" on Home and "Running low" on the list: due within this many days. */
const RUNNING_OUT_DAYS = 3;
export const isRunningOut = (ds: Dataset, dueOn: string | undefined): boolean => dueOn !== undefined && daysFrom(ds.today, dueOn) <= RUNNING_OUT_DAYS;

/**
 * The counted purchase that already covers a listed product: bought after it was listed (same day counts when
 * the receipt shows no time) and recorded after it was listed, so putting an item back on the list holds.
 * Worked out when shown, never written, so receipts approved by the reader job tick the list too.
 */
export function purchaseCovering(ds: Dataset, item: ShoppingListItem): Purchase | undefined {
  if (!item.productId) return undefined;
  const listed = Date.parse(item.createdAt);
  return ds.purchases.find(
    (p) =>
      Date.parse(p.createdAt) > listed &&
      (p.purchasedAt.length === 10 ? p.purchasedAt >= sgtDay(item.createdAt) : Date.parse(p.purchasedAt) >= listed) &&
      p.lines.some((l) => l.productId === item.productId),
  );
}

const isOpen = (ds: Dataset, i: ShoppingListItem): boolean => i.status === "open" && !purchaseCovering(ds, i);

/** Open and bought items, oldest first. Removed ones never show. */
export function storedList(ds: Dataset): ListItem[] {
  return (ds.shoppingItems ?? [])
    .filter((i) => i.status !== "removed")
    .map((i) => {
      const receipt = i.status === "open" ? purchaseCovering(ds, i) : undefined;
      return {
        id: i.id,
        productId: i.productId,
        freeText: i.freeText ?? (i.productId ? undefined : "Item"),
        quantity: i.quantity,
        checked: i.status === "bought" || receipt !== undefined,
        source: i.source === "replenishment" ? ("replenishment" as const) : ("manual" as const),
        ...(receipt ? { boughtFrom: retailerName(ds, receipt.retailerId) } : {}),
      };
    });
}

/** "Still have plenty": hidden for about half the usual gap between purchases, 3 to 30 days. */
export function isSnoozed(ds: Dataset, productId: string): boolean {
  const s = (ds.shoppingItems ?? []).find((i) => i.productId === productId && i.status === "removed" && i.doneAt);
  if (!s) return false;
  const gap = replenishmentFor(productId, ds).medianIntervalDays ?? 0;
  return ds.today < addDays(sgtDay(s.doneAt!), Math.min(30, Math.max(3, Math.round(gap / 2))));
}

/** The snooze is a shopping item that is "removed" with a date, so it syncs like the rest of the list. */
export function snoozeItem(ds: Dataset, productId: string, nowMs: number) {
  const prev = (ds.shoppingItems ?? []).find((i) => i.productId === productId && i.status === "removed");
  const base = prev ? own(prev) : newShoppingItem({ productId }, "replenishment", nowMs).data;
  return { id: base.id, data: { ...base, status: "removed" as const, doneAt: toSgtIso(nowMs) } };
}

/** Products running low that are neither on the list nor snoozed. */
export function suggestionsFor(ds: Dataset): ListItem[] {
  const have = new Set((ds.shoppingItems ?? []).filter((i) => i.status !== "removed").map((i) => i.productId));
  return suggestedItems(ds).filter((s) => !have.has(s.productId) && !isSnoozed(ds, s.productId!));
}

/** True when the product is on the list and still to buy. */
export const onList = (ds: Dataset, productId: string): boolean => (ds.shoppingItems ?? []).some((i) => i.productId === productId && isOpen(ds, i));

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

/** Back on the list. An item a receipt already covers is listed afresh, or that receipt would tick it again. */
export function reopen(ds: Dataset, item: ShoppingListItem, nowMs: number) {
  const { id, data } = withStatus(item, "open", nowMs);
  return { id, data: purchaseCovering(ds, item) ? { ...data, createdAt: toSgtIso(nowMs) } : data };
}

export const withQuantity = (item: ShoppingListItem, quantity: number) => ({ id: item.id, data: { ...own(item), quantity } });

const sameText = (a: string | undefined, b: string): boolean => a?.trim().toLowerCase() === b.trim().toLowerCase();

/** Put something on the list: raise its quantity if it is there, reopen it if it was bought, or add it. */
export function addToList(ds: Dataset, what: { productId: string } | { freeText: string }, source: "manual" | "replenishment", nowMs: number) {
  const items = (ds.shoppingItems ?? []).filter(
    (i) => i.status !== "removed" && ("productId" in what ? i.productId === what.productId : !i.productId && sameText(i.freeText, what.freeText)),
  );
  const open = items.find((i) => isOpen(ds, i));
  if (open) return withQuantity(open, open.quantity + 1);
  const fresh = "freeText" in what ? { freeText: capitalise(what.freeText.trim()) } : what;
  return items[0] ? withQuantity(reopen(ds, items[0], nowMs).data, 1) : newShoppingItem(fresh, source, nowMs);
}

/** Typed items start with a capital, so "eggs" sits next to "Milk" without looking sloppy. The rest is kept as typed. */
export const capitalise = (text: string): string => text.charAt(0).toLocaleUpperCase("en-SG") + text.slice(1);

/** What the add said, one part per item: "Bananas, now 2" when it was already on the list, or "Added Eggs". */
export function addedMessage(rows: ReadonlyArray<{ title: string; quantity: number }>): string {
  const raised = rows.filter((r) => r.quantity > 1).map((r) => `${r.title}, now ${r.quantity}`);
  const added = rows.filter((r) => r.quantity <= 1).map((r) => r.title);
  return [...(added.length ? [`Added ${added.join(", ")}`] : []), ...raised].join(". ") + ".";
}
