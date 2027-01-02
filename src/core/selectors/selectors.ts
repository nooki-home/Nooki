/**
 * Pure, typed selectors over the mock dataset. Nothing here is hard-coded: every number is computed
 * from the `Dataset` argument (required; no default dataset). Money math is done in integer cents where it is summed.
 *
 * Paid prices (Purchase lines) and market prices (PriceObservation) are returned as separate lists.
 */
import type {
  Appliance,
  BaseUnit,
  ConfidenceLevel,
  Id,
  IsoDate,
  IsoDateTime,
  PricePoint,
  PriceObservation,
  Product,
  ProductPurchaseSummary,
  Promotion,
  Purchase,
  PurchaseLine,
  Receipt,
  Reminder,
  ReplenishmentEstimate,
  ReplenishmentStatus,
  SavingsEntry,
  UnitPrice,
} from '../domain/types.ts';
import type { Dataset } from '../domain/dataset.ts';
import { addDays, dateOf, daysBetween, hoursBetween, toCents, fromCents } from '../domain/helpers.ts';
import { makeUnitPrice } from '../domain/units.ts';

export type { Dataset };

// ───────────────────────── small utilities ─────────────────────────

export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Linear-interpolated quantile (q in 0..1). */
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const stdev = (xs: number[]): number => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
const cents = (n: number): number => Math.round(n * 100);

export function productById(ds: Dataset, id: Id): Product | Appliance | undefined {
  return ds.products.find((p) => p.id === id) ?? ds.appliances.find((p) => p.id === id);
}
const retailerName = (ds: Dataset, id: Id): string => ds.retailers.find((r) => r.id === id)?.name ?? id;

// ───────────────────────── paid lines ─────────────────────────

export interface PaidLine {
  purchase: Purchase;
  line: PurchaseLine;
  date: IsoDate;
  /** lineTotalPaid + allocatedAdjustment, integer cents */
  netCents: number;
}

/** All product lines paid for, from verified purchases only. Exact matches only unless `includeEquivalent`. */
export function paidLines(ds: Dataset, productId?: Id, includeEquivalent = false): PaidLine[] {
  const out: PaidLine[] = [];
  for (const purchase of ds.purchases) {
    for (const line of purchase.lines) {
      if (line.kind !== 'product' || !line.productId || !line.baseQuantity) continue;
      if (productId && line.productId !== productId) continue;
      if (!includeEquivalent && line.identification && line.identification.matchType !== 'exact') continue;
      out.push({ purchase, line, date: dateOf(purchase.purchasedAt), netCents: cents(line.lineTotalPaid) + cents(line.allocatedAdjustment) });
    }
  }
  return out.sort((a, b) => a.purchase.purchasedAt.localeCompare(b.purchase.purchasedAt));
}

function baseUnitOf(ds: Dataset, productId: Id): BaseUnit {
  return productById(ds, productId)?.packSize.baseUnit ?? 'unit';
}
/** A paid line's unit price; derived from what was paid when the purchase has none (free items, or a pack
 *  size that could not be read when the purchase was built: the field is optional in the schema). */
const unitOf = (pl: PaidLine, baseUnit: BaseUnit): UnitPrice =>
  pl.line.unitPrice ?? makeUnitPrice(pl.netCents / 100 / pl.line.baseQuantity!, baseUnit);
const pointOf = (pl: PaidLine, baseUnit: BaseUnit): PricePoint => ({
  kind: 'paid',
  unitPrice: unitOf(pl, baseUnit),
  retailerId: pl.purchase.retailerId,
  at: pl.purchase.purchasedAt,
  purchaseLineId: pl.line.id,
});

function weightedUnit(lines: PaidLine[], baseUnit: BaseUnit): UnitPrice {
  const spent = lines.reduce((s, l) => s + l.netCents, 0) / 100;
  const qty = lines.reduce((s, l) => s + l.line.baseQuantity!, 0);
  return makeUnitPrice(spent / qty, baseUnit);
}

// ───────────────────────── Module B: product purchase stats ─────────────────────────

export function productStats(productId: Id, ds: Dataset): ProductPurchaseSummary | undefined {
  const lines = paidLines(ds, productId);
  const product = productById(ds, productId);
  if (!lines.length || !product) return undefined;
  const bu = baseUnitOf(ds, productId);
  const byPrice = [...lines].sort((a, b) => unitOf(a, bu).perBaseUnit - unitOf(b, bu).perBaseUnit || b.purchase.purchasedAt.localeCompare(a.purchase.purchasedAt));
  const last = lines[lines.length - 1];
  return {
    productId,
    productName: [product.brand, product.name].filter(Boolean).join(' '),
    brand: product.brand,
    categoryId: product.categoryId,
    packSize: product.packSize,
    purchaseCount: new Set(lines.map((l) => l.purchase.id)).size,
    totalQuantity: Math.round(lines.reduce((s, l) => s + l.line.quantity, 0) * 1000) / 1000,
    totalBaseQuantity: Math.round(lines.reduce((s, l) => s + l.line.baseQuantity!, 0) * 1000) / 1000,
    totalSpent: fromCents(lines.reduce((s, l) => s + l.netCents, 0)),
    lastPurchasedAt: last.purchase.purchasedAt,
    lowestPaid: pointOf(byPrice[0], bu),
    averagePaidUnitPrice: weightedUnit(lines, bu),
    highestPaid: pointOf(byPrice[byPrice.length - 1], bu),
    priceTrend: trendOf(lines, bu),
  };
}

/** Mean of the last 2 purchases vs everything before, needs >= 4 purchases; +/-3% threshold. */
function trendOf(lines: PaidLine[], bu: BaseUnit): ProductPurchaseSummary['priceTrend'] {
  if (lines.length < 4) return 'unknown';
  const recent = weightedUnit(lines.slice(-2), bu).perBaseUnit;
  const prior = weightedUnit(lines.slice(0, -2), bu).perBaseUnit;
  const ch = recent / prior - 1;
  return ch > 0.03 ? 'rising' : ch < -0.03 ? 'falling' : 'flat';
}

export function allProductStats(ds: Dataset): ProductPurchaseSummary[] {
  const ids = new Set(paidLines(ds).map((l) => l.line.productId!));
  return [...ids].map((id) => productStats(id, ds)!).filter(Boolean);
}

/** Most frequently purchased products (by number of purchases; ties by total spent). */
export function frequentProducts(ds: Dataset, limit = 10): ProductPurchaseSummary[] {
  return allProductStats(ds)
    .sort((a, b) => b.purchaseCount - a.purchaseCount || b.totalSpent - a.totalSpent)
    .slice(0, limit);
}

export interface RisingPrice {
  productId: Id;
  productName: string;
  /** +0.08 = 8% dearer */
  pctChange: number;
  recent: UnitPrice;
  prior: UnitPrice;
  nRecent: number;
  nPrior: number;
}

/** Paid unit price in the last `recentDays` vs the period before it (>= 2 purchases in each). */
export function risingPrices(ds: Dataset, opts: { recentDays?: number; minPct?: number; now?: IsoDate } = {}): RisingPrice[] {
  const today = opts.now ?? ds.today;
  const recentDays = opts.recentDays ?? 75;
  const minPct = opts.minPct ?? 0.03;
  const out: RisingPrice[] = [];
  const ids = new Set(paidLines(ds).map((l) => l.line.productId!));
  for (const id of ids) {
    const lines = paidLines(ds, id);
    const recent = lines.filter((l) => daysBetween(l.date, today) <= recentDays);
    const prior = lines.filter((l) => daysBetween(l.date, today) > recentDays);
    if (recent.length < 2 || prior.length < 2) continue;
    const bu = baseUnitOf(ds, id);
    const r = weightedUnit(recent, bu);
    const p = weightedUnit(prior, bu);
    const pct = r.perBaseUnit / p.perBaseUnit - 1;
    if (pct >= minPct) {
      const prod = productById(ds, id)!;
      out.push({ productId: id, productName: [prod.brand, prod.name].filter(Boolean).join(' '), pctChange: pct, recent: r, prior: p, nRecent: recent.length, nPrior: prior.length });
    }
  }
  return out.sort((a, b) => b.pctChange - a.pctChange);
}

// ───────────────────────── spend ─────────────────────────

export interface MonthlySpend {
  /** "2026-11" */
  month: string;
  /** Total of verified grocery/household purchases (receipt totals). */
  groceries: number;
  /** Appliance purchases recorded in the asset register that month. */
  appliances: number;
  total: number;
  /** Category id -> spend (product lines incl. allocated receipt discounts); `other` = fees, bags, rounding. */
  byCategory: Record<string, number>;
  /** True for the first and last (incomplete) months of the data. */
  partial: boolean;
}

export function monthlySpendByCategory(ds: Dataset): MonthlySpend[] {
  const first = ds.purchases.map((p) => dateOf(p.purchasedAt)).sort()[0];
  if (!first) return [];
  const months: string[] = [];
  for (let [y, m] = [Number(first.slice(0, 4)), Number(first.slice(5, 7))]; `${y}-${String(m).padStart(2, '0')}` <= ds.today.slice(0, 7); m === 12 ? ((y += 1), (m = 1)) : (m += 1)) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return months.map((month, i) => {
    const bucket: Record<string, number> = {};
    let groceriesC = 0;
    for (const p of ds.purchases) {
      if (dateOf(p.purchasedAt).slice(0, 7) !== month) continue;
      groceriesC += cents(p.total);
      let attributed = 0;
      for (const l of p.lines) {
        if (l.kind !== 'product' || !l.productId) continue;
        const cat = productById(ds, l.productId)?.categoryId ?? 'other';
        const c = cents(l.lineTotalPaid) + cents(l.allocatedAdjustment);
        bucket[cat] = (bucket[cat] ?? 0) + c;
        attributed += c;
      }
      bucket.other = (bucket.other ?? 0) + (cents(p.total) - attributed);
    }
    const applC = ds.assets.filter((a) => a.purchasedOn?.slice(0, 7) === month && a.purchasePrice).reduce((s, a) => s + cents(a.purchasePrice!), 0);
    return {
      month,
      groceries: fromCents(groceriesC),
      appliances: fromCents(applC),
      total: fromCents(groceriesC + applC),
      byCategory: Object.fromEntries(Object.entries(bucket).map(([k, v]) => [k, fromCents(v)])),
      partial: i === 0 || i === months.length - 1,
    };
  });
}

export interface RetailerSpend {
  retailerId: Id;
  retailerName: string;
  spend: number;
  purchases: number;
  avgBasket: number;
  /** share of total, 0..1 */
  share: number;
}

export function spendByRetailer(ds: Dataset, opts: { since?: IsoDate } = {}): RetailerSpend[] {
  const since = opts.since ?? '0000-00-00';
  const acc = new Map<Id, { c: number; n: number }>();
  for (const p of ds.purchases) {
    if (dateOf(p.purchasedAt) < since) continue;
    const a = acc.get(p.retailerId) ?? { c: 0, n: 0 };
    acc.set(p.retailerId, { c: a.c + cents(p.total), n: a.n + 1 });
  }
  const firstPurchase = ds.purchases.map((p) => dateOf(p.purchasedAt)).sort()[0] ?? since;
  for (const a of ds.assets) {
    if (!a.retailerId || !a.purchasePrice || !a.purchasedOn || a.purchasedOn < (since > firstPurchase ? since : firstPurchase)) continue;
    const cur = acc.get(a.retailerId) ?? { c: 0, n: 0 };
    acc.set(a.retailerId, { c: cur.c + cents(a.purchasePrice), n: cur.n + 1 });
  }
  const total = [...acc.values()].reduce((s, v) => s + v.c, 0);
  return [...acc.entries()]
    .map(([retailerId, v]) => ({ retailerId, retailerName: retailerName(ds, retailerId), spend: fromCents(v.c), purchases: v.n, avgBasket: fromCents(Math.round(v.c / v.n)), share: total ? v.c / total : 0 }))
    .sort((a, b) => b.spend - a.spend);
}

// ───────────────────────── replenishment (architecture §7.4) ─────────────────────────

export interface ReplenishmentEvent {
  date: IsoDate;
  baseQuantity: number;
}

/** Pure estimator. Same-day events must already be merged by the caller or are merged here. */
export function estimateReplenishment(householdId: Id, productId: Id, rawEvents: ReplenishmentEvent[], today: IsoDate, computedAt: IsoDateTime): ReplenishmentEstimate {
  const merged = new Map<IsoDate, number>();
  for (const e of rawEvents) {
    const age = daysBetween(e.date, today);
    if (age > 365 || age < 0) continue;
    merged.set(e.date, (merged.get(e.date) ?? 0) + e.baseQuantity);
  }
  const events = [...merged.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, baseQuantity]) => ({ date, baseQuantity }));
  const base = { householdId, productId, computedAt, nPurchases: events.length };
  const last = events[events.length - 1];
  const insufficient: ReplenishmentEstimate = { ...base, method: 'median_interval', nIntervalsUsed: 0, lastPurchasedAt: last ? `${last.date}T12:00:00+08:00` : undefined, status: 'insufficient', confidence: 'none' };
  if (events.length < 3) return insufficient;

  const raw = events.slice(1).map((e, i) => ({ days: daysBetween(events[i].date, e.date), prevQty: events[i].baseQuantity }));
  const med = median(raw.map((r) => r.days));
  const used = raw.filter((r) => r.days >= 1 && r.days <= 3 * med);
  if (used.length < 2) return insufficient;

  const qtyCv = stdev(events.map((e) => e.baseQuantity)) / mean(events.map((e) => e.baseQuantity));
  const recent = used.slice(-8);
  let method: 'quantity_rate' | 'median_interval' = 'median_interval';
  let daysToNext: number;
  if (qtyCv > 0.25) {
    method = 'quantity_rate';
    const rate = median(recent.map((r) => r.prevQty / r.days));
    daysToNext = Math.round(last.baseQuantity / rate);
  } else {
    daysToNext = Math.round(median(recent.map((r) => r.days)));
  }
  const allDays = used.map((r) => r.days);
  const iqr = quantile(allDays, 0.75) - quantile(allDays, 0.25);
  const half = Math.max(2, iqr / 2);
  const nextDueOn = addDays(last.date, Math.max(1, daysToNext));
  const windowStart = addDays(nextDueOn, -Math.round(half));
  const windowEnd = addDays(nextDueOn, Math.round(half));
  const status: ReplenishmentStatus = today >= windowStart ? 'due' : daysBetween(today, windowStart) <= 10 ? 'soon' : 'not_due';
  const cv = stdev(allDays) / mean(allDays);
  const confidence: ConfidenceLevel = used.length >= 6 && cv <= 0.35 ? 'high' : used.length >= 4 ? 'medium' : 'low';
  return {
    ...base,
    method,
    nIntervalsUsed: used.length,
    medianIntervalDays: median(allDays),
    iqrDays: iqr,
    lastPurchasedAt: `${last.date}T12:00:00+08:00`,
    nextDueOn,
    windowStart,
    windowEnd,
    status,
    confidence,
  };
}

export function replenishmentFor(productId: Id, ds: Dataset, today: IsoDate = ds.today): ReplenishmentEstimate {
  const events = paidLines(ds, productId).map((l) => ({ date: l.date, baseQuantity: l.line.baseQuantity! }));
  return estimateReplenishment(ds.household.id, productId, events, today, `${today}T09:00:00+08:00`);
}

/** Estimates for every product ever bought; due first, then soonest next-due. */
export function replenishmentEstimates(ds: Dataset, today: IsoDate = ds.today): ReplenishmentEstimate[] {
  const ids = [...new Set(paidLines(ds).map((l) => l.line.productId!))];
  const rank: Record<ReplenishmentStatus, number> = { due: 0, soon: 1, not_due: 2, insufficient: 3 };
  return ids
    .map((id) => replenishmentFor(id, ds, today))
    .sort((a, b) => rank[a.status] - rank[b.status] || (a.nextDueOn ?? '9').localeCompare(b.nextDueOn ?? '9'));
}

// ───────────────────────── market offers (household-aware) ─────────────────────────

export interface Offer {
  /** SGD per single base unit that THIS household can actually get. */
  perBaseUnit: number;
  /** SGD per pack at that price (multi-buy: promo total / minQty). */
  packPrice: number;
  /** The promotion that produced the price, if any. */
  promotion?: Promotion;
  usedMemberPrice: boolean;
  usedMultiBuy: boolean;
}

/**
 * Best price a household can get from one observation: member prices only if the household holds the
 * programme (else the non-member shelf price); a multi-buy only if `minQty x pack <= 2 x typicalBaseQty`
 * (architecture §7.1, input C). `typicalBaseQty` undefined disables multi-buy.
 */
export function offerFor(obs: PriceObservation, programs: string[], typicalBaseQty?: number): Offer {
  const bq = obs.packSize.baseQuantity;
  const memberBlocked = obs.membershipRequired && !programs.includes(obs.membershipProgram ?? '');
  const pack = memberBlocked ? obs.shelfPrice : obs.effectivePrice;
  let best: Offer = {
    perBaseUnit: pack / bq,
    packPrice: pack,
    promotion: pack < obs.shelfPrice ? obs.promotion : undefined,
    usedMemberPrice: obs.membershipRequired && !memberBlocked && pack < obs.shelfPrice,
    usedMultiBuy: false,
  };
  const promo = obs.promotion;
  if (promo?.type === 'multi_buy' && promo.minQty && promo.promoPrice && typicalBaseQty !== undefined && promo.minQty * bq <= 2 * typicalBaseQty) {
    const per = promo.promoPrice / (promo.minQty * bq);
    if (per < best.perBaseUnit) best = { perBaseUnit: per, packPrice: promo.promoPrice / promo.minQty, promotion: promo, usedMemberPrice: false, usedMultiBuy: true };
  }
  return best;
}

/** Median base quantity per household purchase of a product (0 if never bought). */
export function typicalBaseQuantity(ds: Dataset, productId: Id): number | undefined {
  const byPurchase = new Map<Id, number>();
  for (const l of paidLines(ds, productId)) byPurchase.set(l.purchase.id, (byPurchase.get(l.purchase.id) ?? 0) + l.line.baseQuantity!);
  return byPurchase.size ? median([...byPurchase.values()]) : undefined;
}

export function validMarketObservations(ds: Dataset, productId: Id): PriceObservation[] {
  return ds.observations.filter((o) => o.productId === productId && o.validationStatus === 'valid').sort((a, b) => a.observedAt.localeCompare(b.observedAt));
}

export interface PriceHistory {
  productId: Id;
  /** What the household PAID (verified purchases). */
  paid: PricePoint[];
  /** What retailers LISTED (scraped / manual quotes), valid observations only. */
  market: PricePoint[];
}

export function priceHistory(productId: Id, ds: Dataset): PriceHistory {
  return {
    productId,
    paid: paidLines(ds, productId).map((l) => pointOf(l, baseUnitOf(ds, productId))),
    market: validMarketObservations(ds, productId).map((o) => ({ kind: 'market' as const, unitPrice: o.unitPrice, retailerId: o.retailerId, at: o.observedAt, priceObservationId: o.id })),
  };
}

// ───────────────────────── retailer basket comparison ─────────────────────────

export interface BasketItem {
  productId: Id;
  quantity: number;
}
export type BasketLineStatus = 'priced' | 'not_listed' | 'out_of_stock' | 'stale';
export interface BasketLine {
  productId: Id;
  quantity: number;
  status: BasketLineStatus;
  packPrice?: number;
  lineTotal?: number;
  observationId?: Id;
  observedAt?: IsoDateTime;
  note?: string;
}
export interface RetailerBasket {
  retailerId: Id;
  retailerName: string;
  /** Sum over priced lines only (market prices, labelled as such). */
  total: number;
  pricedCount: number;
  missing: Id[];
  complete: boolean;
  /** Total over the items every retailer prices (fair like-for-like). */
  commonTotal: number;
  lines: BasketLine[];
}
export interface BasketComparison {
  basketSize: number;
  retailers: RetailerBasket[];
  /** Items priced by every compared retailer. */
  commonItems: Id[];
  cheapestCompleteRetailerId?: Id;
  cheapestCommonRetailerId?: Id;
}

export function retailerBasketComparison(basket: BasketItem[], ds: Dataset, opts: { now?: IsoDateTime; maxAgeHours?: number } = {}): BasketComparison {
  const now = opts.now ?? ds.now;
  const maxAge = opts.maxAgeHours ?? 48;
  // D43: Johor Bahru stores are not weekly stores and never take part (their prices are ringgit, kept apart anyway).
  const grocers = ds.retailers.filter((r) => r.sellsGrocery && r.country !== 'MY' && ds.observations.some((o) => o.retailerId === r.id && o.source === 'scraper' && !ds.appliances.some((a) => a.id === o.productId)));
  const rows: RetailerBasket[] = grocers.map((r) => {
    const lines: BasketLine[] = basket.map((b) => {
      const all = ds.observations.filter((o) => o.retailerId === r.id && o.productId === b.productId && o.validationStatus === 'valid').sort((a, c) => c.observedAt.localeCompare(a.observedAt));
      if (!all.length) return { productId: b.productId, quantity: b.quantity, status: 'not_listed', note: 'Not listed at this retailer' };
      const latest = all[0];
      if (hoursBetween(latest.observedAt, now) > maxAge) return { productId: b.productId, quantity: b.quantity, status: 'stale', observedAt: latest.observedAt, note: `Last seen ${latest.observedAt.slice(0, 10)}` };
      if (latest.availability === 'out_of_stock') return { productId: b.productId, quantity: b.quantity, status: 'out_of_stock', observationId: latest.id, observedAt: latest.observedAt, note: 'Out of stock online' };
      const offer = offerFor(latest, ds.household.membershipPrograms);
      let totalC = Math.round(offer.packPrice * 100) * b.quantity;
      const promo = latest.promotion;
      let note: string | undefined = offer.usedMemberPrice ? `${latest.membershipProgram} member price` : undefined;
      if (promo?.type === 'multi_buy' && promo.minQty && promo.promoPrice && b.quantity >= promo.minQty) {
        const groups = Math.floor(b.quantity / promo.minQty);
        totalC -= groups * (promo.minQty * Math.round(offer.packPrice * 100) - Math.round(promo.promoPrice * 100));
        note = promo.descriptionRaw;
      }
      return { productId: b.productId, quantity: b.quantity, status: 'priced', packPrice: offer.packPrice, lineTotal: fromCents(totalC), observationId: latest.id, observedAt: latest.observedAt, note };
    });
    const priced = lines.filter((l) => l.status === 'priced');
    return {
      retailerId: r.id,
      retailerName: r.name,
      total: fromCents(priced.reduce((s, l) => s + toCents(l.lineTotal!), 0)),
      pricedCount: priced.length,
      missing: lines.filter((l) => l.status !== 'priced').map((l) => l.productId),
      complete: priced.length === basket.length,
      commonTotal: 0,
      lines,
    };
  });
  const commonItems = basket.map((b) => b.productId).filter((id) => rows.every((r) => r.lines.find((l) => l.productId === id)?.status === 'priced'));
  for (const r of rows) r.commonTotal = fromCents(r.lines.filter((l) => commonItems.includes(l.productId)).reduce((s, l) => s + toCents(l.lineTotal!), 0));
  rows.sort((a, b) => Number(b.complete) - Number(a.complete) || a.total - b.total);
  const cheapestComplete = rows.filter((r) => r.complete).sort((a, b) => a.total - b.total)[0];
  const cheapestCommon = commonItems.length ? [...rows].sort((a, b) => a.commonTotal - b.commonTotal)[0] : undefined;
  return { basketSize: basket.length, retailers: rows, commonItems, cheapestCompleteRetailerId: cheapestComplete?.retailerId, cheapestCommonRetailerId: cheapestCommon?.retailerId };
}

// ───────────────────────── savings (architecture §7.5) ─────────────────────────

export interface SavingsSummary {
  periodStart: IsoDate;
  periodEnd: IsoDate;
  /** Shown as "Potential"; never summed with realised. */
  potential: { total: number; entries: SavingsEntry[] };
  realised: { total: number; entries: SavingsEntry[] };
}

export function potentialVsRealisedSavings(ds: Dataset, opts: { periodDays?: number } = {}): SavingsSummary {
  const periodDays = opts.periodDays ?? 90;
  const end = ds.today;
  const start = addDays(end, -periodDays);
  const computedAt = ds.now;
  const hh = ds.household.id;

  // realised: paid unit price below the baseline of the 365 d before that purchase (>= 3 prior purchases)
  const realised: SavingsEntry[] = [];
  const ids = [...new Set(paidLines(ds).map((l) => l.line.productId!))];
  for (const id of ids) {
    const lines = paidLines(ds, id);
    for (const l of lines) {
      if (l.date < start || l.date > end) continue;
      const prior = lines.filter((p) => p.date < l.date && daysBetween(p.date, l.date) <= 365);
      if (prior.length < 3) continue;
      const baseline = prior.reduce((s, p) => s + p.netCents, 0) / 100 / prior.reduce((s, p) => s + p.line.baseQuantity!, 0);
      const paid = l.netCents / 100 / l.line.baseQuantity!;
      const amountC = Math.round((baseline - paid) * l.line.baseQuantity! * 100);
      if (amountC < 1) continue;
      const alerted = ds.notifications.some((n) => n.productId === id && n.eventType === 'price_drop' && Date.parse(n.createdAt) <= Date.parse(l.purchase.purchasedAt) && hoursBetween(n.createdAt, l.purchase.purchasedAt) <= 14 * 24);
      realised.push({ id: `sav-realised-${l.line.id}`, householdId: hh, kind: 'realised', productId: id, purchaseLineId: l.line.id, baselineUnitPrice: baseline, compareUnitPrice: paid, baseQuantity: l.line.baseQuantity!, amount: fromCents(amountC), baselineKind: 'household_avg_paid', attributedToAlert: alerted, computedAt });
    }
  }

  // potential: today's best fresh price (<= 48 h) below the household's 365 d average paid (nPaid >= 3)
  const potential: SavingsEntry[] = [];
  for (const t of ds.trackedProducts) {
    const lines = paidLines(ds, t.productId).filter((l) => daysBetween(l.date, end) <= 365);
    if (lines.length < 3) continue;
    const avg = lines.reduce((s, l) => s + l.netCents, 0) / 100 / lines.reduce((s, l) => s + l.line.baseQuantity!, 0);
    const typical = typicalBaseQuantity(ds, t.productId);
    const fresh = validMarketObservations(ds, t.productId).filter((o) => hoursBetween(o.observedAt, ds.now) <= 48 && o.availability !== 'out_of_stock');
    let best: { o: PriceObservation; per: number } | undefined;
    for (const o of fresh) {
      const per = offerFor(o, ds.household.membershipPrograms, typical).perBaseUnit;
      if (!best || per < best.per) best = { o, per };
    }
    if (!best || best.per >= avg || !typical) continue;
    const amountC = Math.round((avg - best.per) * typical * 100);
    if (amountC < 1) continue;
    potential.push({ id: `sav-potential-${t.productId}`, householdId: hh, kind: 'potential', productId: t.productId, priceObservationId: best.o.id, baselineUnitPrice: avg, compareUnitPrice: best.per, baseQuantity: typical, amount: fromCents(amountC), baselineKind: 'household_avg_paid', attributedToAlert: false, computedAt });
  }
  const sum = (xs: SavingsEntry[]): number => fromCents(xs.reduce((s, e) => s + toCents(e.amount), 0));
  realised.sort((a, b) => b.amount - a.amount);
  potential.sort((a, b) => b.amount - a.amount);
  return { periodStart: start, periodEnd: end, potential: { total: sum(potential), entries: potential }, realised: { total: sum(realised), entries: realised } };
}

// ───────────────────────── review queue ─────────────────────────

export interface ReviewQueueItem {
  receipt: Receipt;
  /** Human-readable reasons, from failed approval checks and unmatched lines. */
  issues: string[];
  unmatchedLineIds: Id[];
}
export interface ReviewQueue {
  needsReview: ReviewQueueItem[];
  processing: Receipt[];
  duplicates: Receipt[];
  /** Badge count: receipts a member must act on. */
  actionCount: number;
}

export function reviewQueue(ds: Dataset): ReviewQueue {
  const needsReview = ds.receipts
    .filter((r) => r.status === 'needs_review')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((receipt) => {
      const unmatched = receipt.reviewLines.filter((l) => l.kind === 'product' && !l.productId);
      const issues = (receipt.approvalChecks ?? []).filter((c) => !c.passed).map((c) => c.detail ?? c.rule);
      return { receipt, issues, unmatchedLineIds: unmatched.map((l) => l.id) };
    });
  return {
    needsReview,
    processing: ds.receipts.filter((r) => r.status === 'processing'),
    duplicates: ds.receipts.filter((r) => r.status === 'duplicate'),
    actionCount: needsReview.length,
  };
}

// ───────────────────────── assets ─────────────────────────

export interface AssetEvent {
  assetId: Id;
  assetName: string;
  kind: Reminder['kind'];
  title: string;
  dueOn: IsoDate;
  /** negative = overdue */
  daysUntil: number;
  /** inside its reminder lead window */
  notifying: boolean;
  source: 'reminder' | 'warranty';
}

export function upcomingAssetEvents(ds: Dataset, opts: { horizonDays?: number; today?: IsoDate } = {}): AssetEvent[] {
  const today = opts.today ?? ds.today;
  const horizon = opts.horizonDays ?? 60;
  const events: AssetEvent[] = [];
  for (const a of ds.assets) {
    if (a.status !== 'active') continue;
    const name = a.nickname ?? `${a.brand} ${a.modelNumber}`;
    for (const r of a.reminders) {
      if (!r.active) continue;
      const days = daysBetween(today, r.dueOn);
      if (days <= horizon) events.push({ assetId: a.id, assetName: name, kind: r.kind, title: r.title, dueOn: r.dueOn, daysUntil: days, notifying: days <= r.leadDays, source: 'reminder' });
    }
    for (const w of a.warranties) {
      const days = daysBetween(today, w.endsOn);
      const covered = a.reminders.some((r) => r.kind === 'warranty_expiry' && r.dueOn === w.endsOn);
      if (days >= 0 && days <= horizon && !covered) events.push({ assetId: a.id, assetName: name, kind: 'warranty_expiry', title: `${w.provider} warranty ends`, dueOn: w.endsOn, daysUntil: days, notifying: days <= 30, source: 'warranty' });
    }
  }
  return events.sort((a, b) => a.daysUntil - b.daysUntil);
}
