/**
 * Pure helpers for the grocery screens: dashboard rows, barcode validation and lookup.
 * Every figure comes from the dataset; nothing is typed in. Price-watch series live in lib/view/series.
 */
import type { Dataset } from "@/core/domain/dataset";
import type { Product } from "@/core/domain/types";
import { allProductStats, paidLines, risingPrices } from "@/core/selectors/selectors";
import { categoryName, productTitle, retailerName } from "@/lib/view/names";

export const findProduct = (ds: Dataset, id: string): Product | undefined => ds.products.find((p) => p.id === id);

/* ---------- dashboard rows ---------- */

export type RowLine = {
  purchaseId: string;
  date: string; // YYYY-MM-DD
  retailerId: string;
  quantity: number;
  baseQuantity: number;
  netCents: number;
};

export type DashRow = {
  id: string;
  /** Full display name, brand included ("Barilla Spaghetti"); show it as is. */
  name: string;
  brand?: string;
  pack: string;
  categoryId: string;
  category: string;
  /** e.g. "100 ml"; unit prices are per this. */
  basis: string;
  per: number;
  rising?: { pct: number };
  lines: RowLine[];
};

export type DashData = {
  rows: DashRow[];
  today: string;
  categories: { id: string; name: string }[];
  stores: { id: string; name: string }[];
};

export function dashboardData(ds: Dataset): DashData {
  const rising = new Map(risingPrices(ds).map((r) => [r.productId, r.pctChange]));
  const rows: DashRow[] = allProductStats(ds).map((s) => {
    const b = s.averagePaidUnitPrice.displayBasis;
    return {
      id: s.productId,
      name: s.productName,
      brand: s.brand,
      pack: s.packSize.label,
      categoryId: s.categoryId,
      category: categoryName(ds, s.categoryId),
      basis: b.label.replace(/^per /, ""),
      per: b.per,
      rising: rising.has(s.productId) ? { pct: rising.get(s.productId)! } : undefined,
      lines: paidLines(ds, s.productId).map((l) => ({
        purchaseId: l.purchase.id,
        date: l.date,
        retailerId: l.purchase.retailerId,
        quantity: l.line.quantity,
        baseQuantity: l.line.baseQuantity!,
        netCents: l.netCents,
      })),
    };
  });
  const catIds = [...new Set(rows.map((r) => r.categoryId))];
  const storeIds = [...new Set(rows.flatMap((r) => r.lines.map((l) => l.retailerId)))];
  return {
    rows,
    today: ds.today,
    categories: catIds.map((id) => ({ id, name: categoryName(ds, id) })).sort((a, b) => a.name.localeCompare(b.name)),
    stores: storeIds.map((id) => ({ id, name: retailerName(ds, id) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/* ---------- barcodes ---------- */

export type BarcodeCheck = { ok: true; digits: string; kind: "EAN-13" | "UPC-A" } | { ok: false; error: string };

function checkDigit(body: string): number {
  // GS1 mod-10: weights 3,1,3,... from the right of the body
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** Validate an EAN-13 or UPC-A typed by hand (spaces and dashes ignored). */
export function validateBarcode(input: string): BarcodeCheck {
  const digits = input.replace(/[\s-]/g, "");
  if (!digits) return { ok: false, error: "Type the digits under the barcode." };
  if (!/^\d+$/.test(digits)) return { ok: false, error: "A barcode has digits only. Check for letters or stray marks." };
  if (digits.length !== 12 && digits.length !== 13)
    return { ok: false, error: `That is ${digits.length} digits. EAN-13 has 13 and UPC-A has 12. Try again or rescan.` };
  if (checkDigit(digits.slice(0, -1)) !== Number(digits.at(-1)))
    return { ok: false, error: "The last digit does not match the others, so one digit is probably misread. Rescan or retype it." };
  return { ok: true, digits, kind: digits.length === 13 ? "EAN-13" : "UPC-A" };
}

export type ScanResolution =
  | { found: true; productId: string; name: string; brand?: string; pack: string; source: string; confidence: number; note?: string }
  | { found: false };

export const SOURCE_LABEL: Record<string, string> = {
  barcode_off: "Open Food Facts",
  barcode_cache: "Saved from an earlier scan",
  barcode_paid: "Paid barcode service",
  receipt_alias: "Matched from a receipt",
  receipt_fuzzy: "Guessed from receipt wording",
  llm_suggested: "Suggested, not confirmed",
  manual: "Entered by a household member",
  scraper_listing: "Store website listing",
};

/** Look a validated code up in the catalogue (stored as GTIN-14; UPC-A gets two leading zeros). */
export function resolveBarcode(ds: Dataset, digits: string): ScanResolution {
  const gtin = digits.padStart(14, "0");
  for (const p of ds.products) {
    const b = p.barcodes.find((x) => x.barcode === gtin);
    if (b) {
      return { found: true, productId: p.id, name: productTitle(p), brand: p.brand, pack: p.packSize.label, source: b.source, confidence: b.confidence, note: b.packagingNote };
    }
  }
  return { found: false };
}

/** A real catalogue barcode (as printed, EAN-13) to offer as the sample, preferring a product with purchases. */
export function sampleBarcodes(ds: Dataset): { known: { code: string; name: string }; unknown: string } {
  const bought = new Set(allProductStats(ds).map((s) => s.productId));
  const p = ds.products.find((x) => bought.has(x.id) && x.barcodes.length > 0) ?? ds.products.find((x) => x.barcodes.length > 0)!;
  const known = { code: p.barcodes[0].barcode.slice(1), name: productTitle(p) };
  // an unused code with a correct check digit
  let n = 0;
  let code = "";
  do {
    const body = `899${String(1234567 + n++).padStart(9, "0")}`;
    code = `${body}${checkDigit(body)}`;
  } while (resolveBarcode(ds, code).found);
  return { known, unknown: code };
}

export const createFormOptions = (ds: Dataset) =>
  ds.categories.filter((c) => c.domain !== "appliance").map((c) => ({ id: c.id, name: c.name }));
