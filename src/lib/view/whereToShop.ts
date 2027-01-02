// "Where to shop": one comparison of the stores for one list, read by Home ("Where to shop this week") and
// the Shopping list ("Where to buy"), so both say the same thing about the same items.
import type { Dataset } from "../../core/domain/dataset.ts";
import { formatSGD, plural } from "../format.ts";
import { compareList, suggestedItems, type ListComparison, type ListItem } from "../shop.ts";
import { isRunningOut, storedList } from "./shoppingList.ts";

/**
 * The list the stores are compared on: the saved shopping list, or, while it is empty, the items running low
 * (which is what the Shopping list shows as its example in sample mode).
 */
export function listToCompare(ds: Dataset): { items: ListItem[]; saved: boolean } {
  const stored = storedList(ds);
  if (stored.some((i) => !i.checked)) return { items: stored, saved: true };
  return { items: suggestedItems(ds).filter((i) => isRunningOut(ds, i.dueOn)), saved: false };
}

/** Comparing whole stores on one or two shared items misleads, so a like-for-like answer needs at least half the list. */
export const isFairCommon = (cmp: ListComparison): boolean =>
  !cmp.cheapestComplete && cmp.commonCount > 0 && cmp.commonCount * 2 >= cmp.comparableCount;

export type ShopVerdict =
  | { kind: "nothing"; summary: string }
  | { kind: "no-prices"; summary: string }
  | { kind: "complete"; summary: string; retailer: string; total: number; saving: number; dearest?: string }
  | { kind: "common"; summary: string; retailer: string; total: number; saving: number; dearest: string; count: number; of: number }
  | { kind: "too-few"; summary: string };

export interface WhereToShop {
  cmp: ListComparison;
  verdict: ShopVerdict;
  /** Bars for the chart: whole-list totals for the complete stores, or the shared items' totals when that is fair. */
  chartRows: { retailer: string; total: number; missing: number }[];
  /** The oldest store price behind the best price for each item. */
  oldestSeen?: string;
}

/** How the sentence names the list compared. */
export interface Scope {
  /** "Nothing on your list to compare yet." */
  on: string;
  /** "a price for everything on your list" */
  all: string;
  /** "Too few items on your list have a price…" */
  few: string;
}
export const SAVED_LIST: Scope = { on: "on your list", all: "everything on your list", few: "items on your list" };
export const RUNNING_LOW: Scope = { on: "running low", all: "all the items running low", few: "of the items running low" };

/** The comparison and its one-sentence answer. */
export function whereToShop(list: ListItem[], ds: Dataset, scope: Scope = SAVED_LIST): WhereToShop {
  const cmp = compareList(list, ds);
  const fair = isFairCommon(cmp);
  const chartRows = (cmp.cheapestComplete ? cmp.stores.filter((s) => s.complete) : fair ? cmp.stores : []).map((s) => ({
    retailer: s.retailerName,
    total: fair ? s.commonTotal : s.total,
    missing: s.missing.length,
  }));
  const oldestSeen = cmp.split.map((l) => l.observedAt).filter(Boolean).sort()[0];
  return { cmp, verdict: verdictOf(cmp, fair, scope), chartRows, oldestSeen };
}

function verdictOf(cmp: ListComparison, fair: boolean, scope: Scope): ShopVerdict {
  if (cmp.comparableCount === 0) return { kind: "nothing", summary: `Nothing ${scope.on} to compare yet.` };
  if (cmp.stores.length === 0) return { kind: "no-prices", summary: "Not enough shelf prices yet to compare stores." };
  const c = cmp.cheapestComplete;
  if (c) {
    const d = cmp.dearestComplete;
    const saving = cmp.storeSaving;
    const less = saving > 0 && d ? `, ${formatSGD(saving)} less than ${d.retailerName}` : "";
    return {
      kind: "complete",
      retailer: c.retailerName,
      total: c.total,
      saving,
      dearest: d?.retailerName,
      summary: `${c.retailerName} is the cheapest store with a price for ${scope.all}: ${formatSGD(c.total)}${less}.`,
    };
  }
  if (fair && cmp.cheapestCommon && cmp.dearestCommon) {
    const saving = cmp.commonSaving;
    const less = saving > 0 ? `, ${formatSGD(saving)} less than ${cmp.dearestCommon.retailerName}` : "";
    return {
      kind: "common",
      retailer: cmp.cheapestCommon.retailerName,
      total: cmp.cheapestCommon.commonTotal,
      saving,
      dearest: cmp.dearestCommon.retailerName,
      count: cmp.commonCount,
      of: cmp.comparableCount,
      summary: `No store has a price for ${scope.all}. On the ${plural(cmp.commonCount, "item")} they all price, ${cmp.cheapestCommon.retailerName} is cheapest${less}.`,
    };
  }
  return { kind: "too-few", summary: `Too few ${scope.few} have a price at every store to say which is cheapest overall.` };
}

/** Home's "Where to shop this week": the same comparison as the Shopping list, on the same list. */
export function whereToShopThisWeek(ds: Dataset): WhereToShop & { saved: boolean } {
  const { items, saved } = listToCompare(ds);
  const w = whereToShop(items, ds, saved ? SAVED_LIST : RUNNING_LOW);
  // Home has no per-item list under the sentence; say where it is.
  if (w.verdict.kind === "too-few") w.verdict = { ...w.verdict, summary: `${w.verdict.summary} The shopping list shows the best price for each item.` };
  return { ...w, saved };
}
