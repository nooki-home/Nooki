/** Pure helpers for the shopping list screen (LIST-*). Every figure comes from selectors over the dataset. */
import type { Dataset } from "../core/domain/dataset.ts";
import { replenishmentEstimates, retailerBasketComparison, type BasketComparison } from "../core/selectors/selectors.ts";
import type { ConfidenceLevel, Id, IsoDate } from "../core/domain/types.ts";
import { agoWords, everyDays } from "./view/dates.ts";
import { GROCERY_CATEGORIES } from "./view/groceryCategories.ts";
import { packLabel as packLabelOf, productName } from "./view/names.ts";

export interface ListItem {
  id: string;
  productId?: Id;
  freeText?: string;
  quantity: number;
  checked: boolean;
  source: "replenishment" | "manual";
  /** Why it is suggested (replenishment items only). */
  reason?: string;
  /** Estimated day it runs out (suggestions only). */
  dueOn?: IsoDate;
  /** Set when a checked receipt, not a tap, marked the item as bought. */
  boughtFrom?: string;
}

/** Ids are minted from a counter that only goes up, so removing and re-adding never reuses one. */
let seq = 0;
const mintId = (kind: string) => `${kind}-${++seq}`;

const CONFIDENCE_WORDS: Record<ConfidenceLevel, string> = {
  high: "a regular buy, fairly sure",
  medium: "fairly regular, moderately sure",
  low: "a rough guess",
  none: "not enough history",
};

export const productTitle = (productId: Id, ds: Dataset): string => productName(ds, productId);
export const packLabel = (productId: Id, ds: Dataset): string => packLabelOf(ds, productId);
export const itemTitle = (i: ListItem, ds: Dataset): string => (i.productId ? productTitle(i.productId, ds) : (i.freeText ?? ""));

/** Items due or due soon, pre-filled with the reason they are suggested. */
export function suggestedItems(ds: Dataset): ListItem[] {
  return replenishmentEstimates(ds)
    .filter((e) => (e.status === "due" || e.status === "soon") && e.confidence !== "none")
    .sort((a, b) => (a.nextDueOn ?? "").localeCompare(b.nextDueOn ?? ""))
    .map((e) => {
      const parts = [`About ${everyDays(e.medianIntervalDays ?? 0)}`];
      if (e.lastPurchasedAt) parts[0] += `, last bought ${agoWords(e.lastPurchasedAt, ds.today)}`;
      return {
        id: `rep-${e.productId}`,
        productId: e.productId,
        quantity: 1,
        checked: false,
        source: "replenishment" as const,
        reason: `${parts[0]}; ${CONFIDENCE_WORDS[e.confidence]}.`,
        dueOn: e.nextDueOn,
      };
    });
}

const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export interface CatalogueHit {
  productId: Id;
  title: string;
  pack: string;
  /** Every typed word starts a word of the product, so "ice" is not a strong match for "rice". */
  strong: boolean;
}

/** Catalogue products for what was typed: whole-word matches first, then the ones bought most often. */
export function searchCatalogue(query: string, ds: Dataset, limit = 6): CatalogueHit[] {
  const q = query.trim().toLowerCase();
  const typed = words(q);
  if (q.length < 2 || !typed.length) return [];
  const bought = new Map<Id, number>();
  for (const p of ds.purchases) for (const l of p.lines) if (l.productId) bought.set(l.productId, (bought.get(l.productId) ?? 0) + 1);
  return ds.products
    .flatMap((p) => {
      const label = `${p.brand ?? ""} ${p.name} ${p.variantLabel ?? ""}`.toLowerCase();
      const own = words(label);
      const strong = typed.every((t) => own.some((w) => w.startsWith(t)));
      return strong || label.includes(q) ? [{ productId: p.id, title: productName(ds, p.id), pack: p.packSize.label, strong }] : [];
    })
    .sort((a, b) => Number(b.strong) - Number(a.strong) || (bought.get(b.productId) ?? 0) - (bought.get(a.productId) ?? 0) || a.title.localeCompare(b.title))
    .slice(0, limit);
}

export type Entry = { productId: Id; title: string } | { freeText: string; title: string };

/** What Add does with the typed text: "eggs, bread" is two items, and each becomes a known product when one matches. */
export function parseEntries(text: string, ds: Dataset): Entry[] {
  return text
    .split(",")
    .map((t) => t.trim().slice(0, 200))
    .filter(Boolean)
    .map((t) => {
      const hit = searchCatalogue(t, ds, 1)[0];
      return hit?.strong ? { productId: hit.productId, title: hit.title } : { freeText: t, title: t };
    });
}

/** The order most supermarkets are walked in; anything else comes after, under "Other". */
const AISLES = ["cat-produce", "cat-meat", "cat-dairy", "cat-bakery", "cat-pantry", "cat-beverages", "cat-household", "cat-personal-care", "cat-baby"];

export function groupByAisle(items: readonly ListItem[], ds: Dataset): Array<{ id: string; name: string; items: ListItem[] }> {
  const groups = new Map<string, ListItem[]>();
  for (const i of items) {
    const cat = i.productId ? ds.products.find((p) => p.id === i.productId)?.categoryId : undefined;
    const key = cat && AISLES.includes(cat) ? cat : "other";
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...AISLES, "other"].flatMap((id) => {
    const own = groups.get(id);
    return own ? [{ id, name: GROCERY_CATEGORIES.find((c) => c.id === id)?.name ?? "Other", items: own }] : [];
  });
}

export function addProduct(list: ListItem[], productId: Id): ListItem[] {
  const hit = list.find((i) => i.productId === productId && !i.checked);
  if (hit) return list.map((i) => (i === hit ? { ...i, quantity: i.quantity + 1 } : i));
  return [...list, { id: mintId(`man-${productId}`), productId, quantity: 1, checked: false, source: "manual" }];
}
export function addFreeText(list: ListItem[], text: string): ListItem[] {
  const t = text.trim();
  if (!t) return list;
  return [...list, { id: mintId("txt"), freeText: t, quantity: 1, checked: false, source: "manual" }];
}

export interface StoreRow {
  retailerId: Id;
  retailerName: string;
  total: number;
  pricedCount: number;
  missing: Id[];
  complete: boolean;
  /** Total over only the items every store prices: the fair like-for-like figure. */
  commonTotal: number;
  latestSeen?: string;
}
export interface SplitLine {
  productId: Id;
  quantity: number;
  retailerId: Id;
  retailerName: string;
  lineTotal: number;
  packPrice: number;
  observedAt?: string;
  note?: string;
}
export interface ListComparison {
  /** Items on the open list that can be compared (catalogue products). */
  comparableCount: number;
  freeTextCount: number;
  stores: StoreRow[];
  cheapestComplete?: StoreRow;
  dearestComplete?: StoreRow;
  /** Items no store lists with a fresh price. */
  unpriced: Id[];
  split: SplitLine[];
  splitTotal?: number;
  /** Potential saving of split vs cheapest single complete store (never negative). */
  splitSaving: number;
  /** Potential saving of cheapest complete store vs dearest complete store. */
  storeSaving: number;
  /** Items every store prices; the basis for a fair comparison when no store lists everything. */
  commonCount: number;
  cheapestCommon?: StoreRow;
  dearestCommon?: StoreRow;
  /** Potential saving on the common items, cheapest vs dearest store. */
  commonSaving: number;
  raw: BasketComparison;
}

export function compareList(list: ListItem[], ds: Dataset): ListComparison {
  const open = list.filter((i) => !i.checked);
  const byProduct = new Map<Id, number>();
  for (const i of open) if (i.productId) byProduct.set(i.productId, (byProduct.get(i.productId) ?? 0) + i.quantity);
  const basket = [...byProduct].map(([productId, quantity]) => ({ productId, quantity }));
  const raw = retailerBasketComparison(basket, ds);

  const stores: StoreRow[] = raw.retailers.map((r) => ({
    retailerId: r.retailerId,
    retailerName: r.retailerName,
    total: r.total,
    pricedCount: r.pricedCount,
    missing: r.missing,
    complete: r.complete && basket.length > 0,
    commonTotal: r.commonTotal,
    latestSeen: r.lines.map((l) => l.observedAt).filter(Boolean).sort().at(-1),
  }));
  const complete = stores.filter((s) => s.complete).sort((a, b) => a.total - b.total);
  const cheapestComplete = complete[0];
  const dearestComplete = complete.at(-1);

  const split: SplitLine[] = [];
  const unpriced: Id[] = [];
  for (const b of basket) {
    let best: SplitLine | undefined;
    for (const r of raw.retailers) {
      const l = r.lines.find((x) => x.productId === b.productId);
      if (l?.status !== "priced" || l.lineTotal == null) continue;
      if (!best || l.lineTotal < best.lineTotal)
        best = { productId: b.productId, quantity: b.quantity, retailerId: r.retailerId, retailerName: r.retailerName, lineTotal: l.lineTotal, packPrice: l.packPrice!, observedAt: l.observedAt, note: l.note };
    }
    if (best) split.push(best);
    else unpriced.push(b.productId);
  }
  const splitTotal = split.length ? Math.round(split.reduce((s, l) => s + Math.round(l.lineTotal * 100), 0)) / 100 : undefined;
  const splitSaving = cheapestComplete && splitTotal != null && unpriced.length === 0 ? Math.max(0, Math.round((cheapestComplete.total - splitTotal) * 100) / 100) : 0;
  const storeSaving = cheapestComplete && dearestComplete ? Math.round((dearestComplete.total - cheapestComplete.total) * 100) / 100 : 0;
  // With no store to compare, "every store" lists nothing.
  const commonCount = stores.length ? raw.commonItems.length : 0;
  const byCommon = commonCount > 0 ? [...stores].sort((a, b) => a.commonTotal - b.commonTotal) : [];
  const cheapestCommon = byCommon[0];
  const dearestCommon = byCommon.at(-1);
  const commonSaving = cheapestCommon && dearestCommon ? Math.round((dearestCommon.commonTotal - cheapestCommon.commonTotal) * 100) / 100 : 0;
  return {
    commonCount,
    cheapestCommon,
    dearestCommon,
    commonSaving,
    comparableCount: basket.length,
    freeTextCount: open.filter((i) => !i.productId).length,
    stores,
    cheapestComplete,
    dearestComplete,
    unpriced,
    split,
    splitTotal,
    splitSaving,
    storeSaving,
    raw,
  };
}
