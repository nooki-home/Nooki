// One definition of how products, stores and categories are named on screen.
import type { Dataset } from "../../core/domain/dataset.ts";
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

/** How much was bought: "1 L" for one pack, "2 × 1 L" for two, "0.69 kg" for something sold by weight. */
export function amountBought(ds: Dataset, id: string, baseQuantity: number): string {
  const pack = ds.products.find((p) => p.id === id)?.packSize;
  if (!pack) return "it";
  const n = baseQuantity / pack.baseQuantity;
  if (Math.abs(n - 1) < 0.001) return pack.label;
  if (Math.abs(n - Math.round(n)) < 0.001) return `${Math.round(n)} × ${pack.label}`;
  const [amount, unit] = pack.baseUnit === "unit" ? [baseQuantity, "units"] : baseQuantity >= 1000 ? [baseQuantity / 1000, pack.baseUnit === "g" ? "kg" : "L"] : [baseQuantity, pack.baseUnit];
  return `${Number(amount.toFixed(2))} ${unit}`;
}
