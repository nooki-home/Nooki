/** Pure helpers for the shopping list screen (LIST-*). Every figure comes from selectors over the dataset. */
import { dataset } from "@/data";
import type { Dataset } from "@/lib/selectors";
import { replenishmentEstimates, retailerBasketComparison, type BasketComparison } from "@/lib/selectors";
import type { ConfidenceLevel, Id } from "@/domain/types";

export interface ListItem {
  id: string;
  productId?: Id;
  freeText?: string;
  quantity: number;
  checked: boolean;
  source: "replenishment" | "manual";
  /** Why it is suggested (replenishment items only). */
  reason?: string;
}

const DAY = 86_400_000;
const CONFIDENCE_WORDS: Record<ConfidenceLevel, string> = {
  high: "a regular buy, fairly sure",
  medium: "fairly regular, moderately sure",
  low: "a rough guess",
  none: "not enough history",
};

export function productTitle(productId: Id, ds: Dataset = dataset): string {
  const p = ds.products.find((x) => x.id === productId);
  return p ? [p.brand, p.name].filter(Boolean).join(" ") : productId;
}
export const packLabel = (productId: Id, ds: Dataset = dataset) => ds.products.find((x) => x.id === productId)?.packSize.label ?? "";
export const itemTitle = (i: ListItem, ds: Dataset = dataset) => (i.productId ? productTitle(i.productId, ds) : (i.freeText ?? ""));

/** Items due or due soon, pre-filled with the reason they are suggested. */
export function suggestedItems(ds: Dataset = dataset): ListItem[] {
  const today = Date.parse(ds.today);
  return replenishmentEstimates(ds)
    .filter((e) => (e.status === "due" || e.status === "soon") && e.confidence !== "none")
    .sort((a, b) => (a.nextDueOn ?? "").localeCompare(b.nextDueOn ?? ""))
    .map((e) => {
      const every = Math.round(e.medianIntervalDays ?? 0);
      const since = e.lastPurchasedAt ? Math.round((today - Date.parse(e.lastPurchasedAt.slice(0, 10))) / DAY) : undefined;
      const parts = [`About every ${every} days`];
      if (since != null) parts[0] += `, last bought ${since === 0 ? "today" : since === 1 ? "yesterday" : `${since} days ago`}`;
      return {
        id: `rep-${e.productId}`,
        productId: e.productId,
        quantity: 1,
        checked: false,
        source: "replenishment" as const,
        reason: `${parts[0]}; ${CONFIDENCE_WORDS[e.confidence]}.`,
      };
    });
}

export function searchCatalogue(query: string, ds: Dataset = dataset, limit = 6) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  return ds.products
    .filter((p) => `${p.brand ?? ""} ${p.name} ${p.variantLabel ?? ""}`.toLowerCase().includes(q))
    .slice(0, limit)
    .map((p) => ({ productId: p.id, title: productTitle(p.id, ds), pack: p.packSize.label }));
}

export function addProduct(list: ListItem[], productId: Id): ListItem[] {
  const hit = list.find((i) => i.productId === productId && !i.checked);
  if (hit) return list.map((i) => (i === hit ? { ...i, quantity: i.quantity + 1 } : i));
  return [...list, { id: `man-${productId}-${list.length}`, productId, quantity: 1, checked: false, source: "manual" }];
}
export function addFreeText(list: ListItem[], text: string): ListItem[] {
  const t = text.trim();
  if (!t) return list;
  return [...list, { id: `txt-${list.length}-${t}`, freeText: t, quantity: 1, checked: false, source: "manual" }];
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

export function compareList(list: ListItem[], ds: Dataset = dataset): ListComparison {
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
  const commonCount = raw.commonItems.length;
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
