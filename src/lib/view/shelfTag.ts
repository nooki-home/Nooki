// The one place a grocery offer becomes a ShelfTag (Home "cheaper than usual" and the product page share it).
import type { Dataset } from "../../core/domain/dataset.ts";
import type { BuyNowRecommendation, GroceryBuyNowFacts } from "../../core/domain/types.ts";
import { recommendGrocery } from "../../core/buyNow/buyNow.ts";
import { formatRelative } from "../format.ts";
import { productTitle, retailerName } from "./names.ts";
import type { ShelfTagProps } from "@/components/tag/ShelfTag";

export type ShelfTagData = Omit<ShelfTagProps, "href" | "className" | "style">;

/** Undefined when no fresh shelf price exists. `usualUnitPrice` is the engine's 365-day paid average. */
export function shelfTagFor(ds: Dataset, productId: string, rec: BuyNowRecommendation = recommendGrocery(productId, ds)): ShelfTagData | undefined {
  const p = ds.products.find((x) => x.id === productId);
  const f = rec.facts as GroceryBuyNowFacts;
  if (!p || !f.currentUnitPrice || !f.currentShelfPrice) return undefined;
  return {
    name: productTitle(p),
    pack: p.packSize.label,
    price: Math.round(f.currentUnitPrice.perBaseUnit * p.packSize.baseQuantity * 100) / 100 || f.currentShelfPrice,
    wasPrice: f.currentShelfPrice,
    unitPrice: f.currentUnitPrice.displayValue,
    unitBasis: f.currentUnitPrice.displayBasis.label.replace(/^per /, ""),
    usualUnitPrice: f.avgPaidUnitPrice?.displayValue,
    retailer: retailerName(ds, f.currentRetailerId),
    seen: f.currentObservedAt ? formatRelative(f.currentObservedAt, ds.now) : "date unknown",
    verdict: rec.verdict,
    promo: f.promotion?.description,
  };
}
