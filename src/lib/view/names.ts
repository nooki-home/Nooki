// One definition of how products, stores and categories are named on screen.
import type { Dataset } from "../../core/domain/dataset.ts";
import type { BaseUnit } from "../../core/domain/types.ts";
import { round } from "../../core/domain/helpers.ts";
import { makePackSize } from "../../core/domain/units.ts";
import { GROCERY_CATEGORIES } from "./groceryCategories.ts";

export const productTitle = (p: { brand?: string; name: string }): string => [p.brand, p.name].filter(Boolean).join(" ");

/** Grocery product or appliance title, or the id when the record is gone. */
export function productName(ds: Dataset, id: string): string {
  const p = ds.products.find((x) => x.id === id) ?? ds.appliances.find((x) => x.id === id);
  return p ? productTitle(p) : id;
}

export const retailerName = (ds: Dataset, id?: string): string => ds.retailers.find((r) => r.id === id)?.name ?? "Unknown store";
export const categoryName = (ds: Dataset, id: string): string => (ds.categories.find((c) => c.id === id) ?? GROCERY_CATEGORIES.find((c) => c.id === id))?.name ?? "Other";
export const packLabel = (ds: Dataset, id: string): string => ds.products.find((p) => p.id === id)?.packSize.label ?? "";

/** 1500 ml -> "1.5 L", 600 g -> "600 g", 66 unit -> "66 pcs" */
function amountLabel(baseQuantity: number, unit: BaseUnit): string {
  if (unit === "unit") return baseQuantity === 1 ? "1 pc" : makePackSize(round(baseQuantity, 2), "unit").label;
  if (round(baseQuantity, 0) < 1000) return makePackSize(round(baseQuantity, 0) || round(baseQuantity, 3), unit).label;
  return makePackSize(round(baseQuantity / 1000, 3), unit === "g" ? "kg" : "l").label;
}

/**
 * How much of a product `baseQuantity` is: "1 L", "2 × 1 L", "2 packs of 4 × 100 g".
 * Sold by weight, or not a whole number of packs (a typical buy can be a median): the total amount, "1.5 L".
 * Empty when the product is gone, because its unit is then unknown.
 */
export function quantityLabel(ds: Dataset, id: string, baseQuantity: number): string {
  const p = ds.products.find((x) => x.id === id);
  if (!p) return "";
  const { packSize: pack } = p;
  const packs = baseQuantity / pack.baseQuantity;
  const whole = Math.round(packs);
  // Quantities are stored to 3 decimals, so allow for that rounding.
  if (p.isVariableWeight || whole < 1 || Math.abs(packs - whole) > 0.001) return amountLabel(baseQuantity, pack.baseUnit);
  if (whole === 1) return pack.label;
  return pack.packCount > 1 ? `${whole} packs of ${pack.label}` : `${whole} × ${pack.label}`;
}
