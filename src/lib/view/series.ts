// The one definition of the price-history series the charts draw (Home picker, product page, appliance page).
// Shelf prices are bucketed weekly (lowest and highest across stores, the latest day kept as its own point);
// paid values are averaged per calendar month and merged onto the same time axis.
import type { Dataset } from "../../core/domain/dataset.ts";
import type { PricePoint } from "@/components/charts/Charts";
import { paidLines, productStats, validMarketObservations } from "../../core/selectors/selectors.ts";
import { recommendGrocery } from "../../core/buyNow/buyNow.ts";
import { sgtMonthKey } from "../../core/dates.ts";
import { retailerName } from "./names.ts";

const DAY = 86_400_000;
const SG_NOON = (day: string) => Date.parse(`${day}T12:00:00+08:00`);
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;

export interface Observed {
  day: string;
  v: number;
  r: string;
}
export interface PaidAt {
  t: number;
  v: number;
  r: string;
}

/** Average paid per calendar month, placed mid-month, so the line shows the trend rather than each trip. */
export function monthlyAverage(paid: PaidAt[]): PaidAt[] {
  const byMonth: Record<string, { vs: number[]; rs: Set<string> }> = {};
  for (const { t, v, r } of paid) {
    const m = (byMonth[sgtMonthKey(t)] ??= { vs: [], rs: new Set() });
    m.vs.push(v);
    m.rs.add(r);
  }
  return Object.entries(byMonth).map(([m, { vs, rs }]) => ({
    t: SG_NOON(`${m}-15`),
    v: Math.round(mean(vs) * 100) / 100,
    r: [...rs].join(", "),
  }));
}

/** Monday of the week a day falls in, as YYYY-MM-DD. */
export function weekOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Weekly lowest/highest shelf price; the final point is the latest day's own prices. */
export function marketBuckets(market: Observed[]): PricePoint[] {
  const latest = market.reduce((m, x) => (x.day > m ? x.day : m), "");
  const buckets: Record<string, { t: number; low: number; lowAt: string; high: number; highAt: string }> = {};
  for (const { day, v, r } of market) {
    const key = day === latest ? `today:${day}` : weekOf(day);
    const t = day === latest ? SG_NOON(day) : SG_NOON(key) + 3 * DAY;
    const b = (buckets[key] ??= { t, low: v, lowAt: r, high: v, highAt: r });
    if (v < b.low) Object.assign(b, { low: v, lowAt: r });
    if (v > b.high) Object.assign(b, { high: v, highAt: r });
  }
  return Object.values(buckets)
    .map((b) => ({ t: b.t, label: "", market: b.low, marketAt: b.lowAt, high: b.high, highAt: b.highAt }))
    .sort((x, y) => x.t - y.t);
}

/** Shelf buckets plus paid points, on one time axis. */
export function mergeSeries(market: Observed[], paid: PaidAt[]): PricePoint[] {
  return [...marketBuckets(market), ...paid.map(({ t, v, r }) => ({ t, label: "", paid: v, paidAt: r }))].sort((x, y) => x.t - y.t);
}

export interface ProductSeries {
  points: PricePoint[];
  caption: string;
  /** Axis unit: "pack", or the weight basis (e.g. "100 g") for loose produce. */
  per: string;
  soldByWeight: boolean;
  hasMarket: boolean;
  /** Pack size, or the weight basis, the series is priced in. */
  basis: string;
  /** What the household usually pays, on this series' basis: the engine's 365-day paid average. */
  usual?: number;
}

/** The engine's 365-day average paid unit price, per pack and per display basis. Undefined with no paid history in the window. */
export function usualPrice(ds: Dataset, productId: string): { perPack?: number; unit: { value: number; basis: string } } | undefined {
  const avg = recommendGrocery(productId, ds).facts;
  if (avg.variant !== "grocery" || !avg.avgPaidUnitPrice) return undefined;
  const p = ds.products.find((x) => x.id === productId);
  return {
    perPack: p && !p.isVariableWeight ? Math.round(avg.avgPaidUnitPrice.perBaseUnit * p.packSize.baseQuantity * 100) / 100 : undefined,
    unit: { value: avg.avgPaidUnitPrice.displayValue, basis: avg.avgPaidUnitPrice.displayBasis.label.replace(/^per /, "") },
  };
}

/** Price-watch series for one product: per pack, or per weight for loose produce. */
export function productSeries(ds: Dataset, productId: string): ProductSeries | undefined {
  const p = ds.products.find((x) => x.id === productId);
  const stats = productStats(productId, ds);
  if (!p || !stats) return undefined;
  const obs = validMarketObservations(ds, productId);
  const paid = paidLines(ds, productId);
  const basis = stats.averagePaidUnitPrice.displayBasis.label.replace(/^per /, "");
  const usual = usualPrice(ds, productId);
  const where = (id: string) => retailerName(ds, id);

  if (p.isVariableWeight) {
    const points = mergeSeries(
      obs.map((o) => ({ day: o.observedAt.slice(0, 10), v: o.unitPrice.displayValue, r: where(o.retailerId) })),
      monthlyAverage(paid.filter((l) => l.line.unitPrice).map((l) => ({ t: SG_NOON(l.date), v: l.line.unitPrice!.displayValue, r: where(l.purchase.retailerId) }))),
    );
    return { points, caption: `Price per ${basis}, sold by weight`, per: basis, soldByWeight: true, hasMarket: points.some((x) => x.market !== undefined), basis, usual: usual?.unit.value };
  }
  const points = mergeSeries(
    obs.map((o) => ({ day: o.observedAt.slice(0, 10), v: o.effectivePrice, r: where(o.retailerId) })),
    monthlyAverage(paid.map((l) => ({ t: SG_NOON(l.date), v: l.netCents / 100 / l.line.quantity, r: where(l.purchase.retailerId) }))),
  );
  return {
    points,
    caption: `Price per pack, ${p.packSize.label}`,
    per: "pack",
    soldByWeight: false,
    hasMarket: points.some((x) => x.market !== undefined),
    basis: p.packSize.label,
    usual: usual?.perPack,
  };
}

/** Landed price per week for one appliance, online scraped prices only (in-store quotes are never drawn). */
export function applianceSeries(ds: Dataset, productId: string): PricePoint[] {
  return marketBuckets(
    ds.observations
      .filter((o) => o.productId === productId && o.validationStatus === "valid" && o.source !== "manual_in_store")
      .map((o) => ({ day: o.observedAt.slice(0, 10), v: ds.applianceExtras[o.id]?.landedPrice ?? o.effectivePrice, r: retailerName(ds, o.retailerId) })),
  );
}
