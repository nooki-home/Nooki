/**
 * Pure helpers for the grocery screens: dashboard rows, price-watch series
 * (same logic as Home), barcode validation and lookup. Every figure comes
 * from the dataset; nothing is typed in.
 */
import { dataset as ds } from "@/data";
import type { PricePoint } from "@/components/charts/Charts";
import type { Id, Product } from "@/domain/types";
import { allProductStats, paidLines, productStats, risingPrices, validMarketObservations } from "@/lib/selectors";

export const retailerName = (id?: string) => ds.retailers.find((r) => r.id === id)?.name ?? "Unknown store";
export const categoryName = (id: string) => ds.categories.find((c) => c.id === id)?.name ?? "Other";
export const productTitle = (p: { brand?: string; name: string }) => [p.brand, p.name].filter(Boolean).join(" ");
export const findProduct = (id: string): Product | undefined => ds.products.find((p) => p.id === id);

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

export function dashboardData(): DashData {
  const rising = new Map(risingPrices(ds).map((r) => [r.productId, r.pctChange]));
  const rows: DashRow[] = allProductStats(ds).map((s) => {
    const b = s.averagePaidUnitPrice.displayBasis;
    return {
      id: s.productId,
      name: s.productName,
      brand: s.brand,
      pack: s.packSize.label,
      categoryId: s.categoryId,
      category: categoryName(s.categoryId),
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
    categories: catIds.map((id) => ({ id, name: categoryName(id) })).sort((a, b) => a.name.localeCompare(b.name)),
    stores: storeIds.map((id) => ({ id, name: retailerName(id) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/* ---------- time series (copied from Home) ---------- */

const SG_NOON = (day: string) => Date.parse(`${day}T12:00:00+08:00`);
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;

function monthlyAverage(paid: { t: number; v: number; r: string }[]) {
  const byMonth: Record<string, { vs: number[]; rs: Set<string> }> = {};
  for (const { t, v, r } of paid) {
    const key = new Date(t + 8 * 3_600_000).toISOString().slice(0, 7);
    const m = (byMonth[key] ??= { vs: [], rs: new Set() });
    m.vs.push(v);
    m.rs.add(r);
  }
  return Object.entries(byMonth).map(([m, { vs, rs }]) => ({
    t: SG_NOON(`${m}-15`),
    v: Math.round(mean(vs) * 100) / 100,
    r: [...rs].join(", "),
  }));
}

function weekOf(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function mergeSeries(
  market: { day: string; v: number; r: string }[],
  paid: { t: number; v: number; r: string }[],
): PricePoint[] {
  const latest = market.reduce((m, x) => (x.day > m ? x.day : m), "");
  const buckets: Record<string, { t: number; low: number; lowAt: string; high: number; highAt: string }> = {};
  for (const { day, v, r } of market) {
    const key = day === latest ? `today:${day}` : weekOf(day);
    const t = day === latest ? SG_NOON(day) : SG_NOON(key) + 3 * 86_400_000;
    const b = (buckets[key] ??= { t, low: v, lowAt: r, high: v, highAt: r });
    if (v < b.low) Object.assign(b, { low: v, lowAt: r });
    if (v > b.high) Object.assign(b, { high: v, highAt: r });
  }
  return [
    ...Object.values(buckets).map((b) => ({ t: b.t, label: "", market: b.low, marketAt: b.lowAt, high: b.high, highAt: b.highAt })),
    ...paid.map(({ t, v, r }) => ({ t, label: "", paid: v, paidAt: r })),
  ].sort((x, y) => x.t - y.t);
}

export type ProductSeries = { points: PricePoint[]; caption: string; per: string; soldByWeight: boolean; hasMarket: boolean };

/** Price-watch series for one product: per pack, or per weight for loose produce. */
export function seriesFor(productId: Id): ProductSeries | undefined {
  const p = findProduct(productId);
  const stats = productStats(productId, ds);
  if (!p || !stats) return undefined;
  const obs = validMarketObservations(ds, productId);
  const paid = paidLines(ds, productId);
  const basis = stats.averagePaidUnitPrice.displayBasis.label.replace(/^per /, "");
  let points: PricePoint[];
  if (p.isVariableWeight) {
    points = mergeSeries(
      obs.map((o) => ({ day: o.observedAt.slice(0, 10), v: o.unitPrice.displayValue, r: retailerName(o.retailerId) })),
      monthlyAverage(
        paid.filter((l) => l.line.unitPrice).map((l) => ({ t: SG_NOON(l.date), v: l.line.unitPrice!.displayValue, r: retailerName(l.purchase.retailerId) })),
      ),
    );
    return { points, caption: `Price per ${basis}, sold by weight`, per: basis, soldByWeight: true, hasMarket: points.some((x) => x.market !== undefined) };
  }
  points = mergeSeries(
    obs.map((o) => ({ day: o.observedAt.slice(0, 10), v: o.effectivePrice, r: retailerName(o.retailerId) })),
    monthlyAverage(paid.map((l) => ({ t: SG_NOON(l.date), v: l.netCents / 100 / l.line.quantity, r: retailerName(l.purchase.retailerId) }))),
  );
  return { points, caption: `Price per pack, ${p.packSize.label}`, per: "pack", soldByWeight: false, hasMarket: points.some((x) => x.market !== undefined) };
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
export function resolveBarcode(digits: string): ScanResolution {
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
export function sampleBarcodes(): { known: { code: string; name: string }; unknown: string } {
  const bought = new Set(allProductStats(ds).map((s) => s.productId));
  const p = ds.products.find((x) => bought.has(x.id) && x.barcodes.length > 0) ?? ds.products.find((x) => x.barcodes.length > 0)!;
  const known = { code: p.barcodes[0].barcode.slice(1), name: productTitle(p) };
  // an unused code with a correct check digit
  let n = 0;
  let code = "";
  do {
    const body = `899${String(1234567 + n++).padStart(9, "0")}`;
    code = `${body}${checkDigit(body)}`;
  } while (resolveBarcode(code).found);
  return { known, unknown: code };
}

export const createFormOptions = () =>
  ds.categories.filter((c) => c.domain !== "appliance").map((c) => ({ id: c.id, name: c.name }));
