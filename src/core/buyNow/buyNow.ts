/**
 * "Should I Buy Now?" deterministic engine (D18), exactly as specified in docs/architecture.md §7.
 *
 *   decideGrocery(input)    -> BuyNowRecommendation   engine g1.0 (§7.1)
 *   decideAppliance(input)  -> BuyNowRecommendation   engine a1.0 (§7.2)
 *   recommendGrocery / recommendAppliance            build the input from the mock Dataset
 *
 * Pure functions, no clock reads: `now` is an input. Thresholds below are the app_config values;
 * changing any of them requires a new engine version. The LLM never touches the verdict (D18, §7.3);
 * reason/limitation texts here are deterministic templates over the facts.
 *
 * Spec interpretations (see report): `perishable` limitation only on the good + not_due + perishable
 * row; `no_stock_data` always; market series S and "current offer" C use the same household-aware
 * price (member price only if the household holds the programme; multi-buy only if it fits typical
 * purchase size); `observedAt.slice(0,10)` is the Singapore calendar day.
 */
import type {
  ApplianceBuyNowFacts,
  ApplianceOfferExtras,
  BuyNowRecommendation,
  ConfidenceLevel,
  GroceryBuyNowFacts,
  Id,
  IsoDate,
  IsoDateTime,
  Limitation,
  LimitationCode,
  MatchType,
  PriceObservation,
  PriceSignal,
  Reason,
  ReasonCode,
  ReplenishmentStatus,
  ShortlistUrgency,
  UnitPrice,
  Verdict,
} from '../domain/types.ts';
import type { Dataset } from '../domain/dataset.ts';
import { addHours, daysBetween, hoursBetween } from '../domain/helpers.ts';
import { makeUnitPrice } from '../domain/units.ts';
import { formatCents } from '../money.ts';
import { median, offerFor, paidLines, productById, replenishmentFor, typicalBaseQuantity } from '../selectors/selectors.ts';
import type { Offer } from '../selectors/selectors.ts';

export const GROCERY_ENGINE_VERSION = 'g1.0';
export const APPLIANCE_ENGINE_VERSION = 'a1.0';

/** app_config thresholds for g1.0 / a1.0. */
export const BUY_NOW_CONFIG = {
  freshHours: 48,
  confidenceFreshHours: 24,
  minPaidPurchases: 3,
  paidWindowDays: 365,
  marketWindowDays: 90,
  minMarketDays: 14,
  minMarketSpanDays: 30,
  householdGood: 0.9,
  householdBad: 1.05,
  marketGoodPctile: 0.2,
  marketBadPctile: 0.6,
  cyclicDiscountFactor: 0.9,
  cyclicSeparationDays: 7,
  promoEndsSoonDays: 3,
  appliance: {
    freshOnlineHours: 72,
    freshManualDays: 14,
    historyDays: 180,
    minDays: 10,
    minSpanDays: 30,
    minRetailersCrossOnly: 3,
    goodNearMin: 1.02,
    goodPctile: 0.25,
    badPctile: 0.6,
    crossGoodVsMedian: 0.95,
    saleSoonDays: 21,
  },
} as const;

// ───────────────────────── inputs ─────────────────────────

export interface PaidHistoryEntry {
  purchasedAt: IsoDateTime;
  baseQuantity: number;
  /** SGD actually paid for the line, after line discounts and allocated receipt discounts. */
  netPaid: number;
}

export interface GroceryBuyNowInput {
  householdId: Id;
  productId: Id;
  now: IsoDateTime;
  membershipPrograms: string[];
  perishable: boolean;
  /** Median base quantity per household purchase (enables the multi-buy rule). */
  typicalBaseQuantity?: number;
  /** Market observations for P (and equivalents, flagged matchType 'equivalent', if tracked with equivalents). */
  observations: PriceObservation[];
  includeEquivalents: boolean;
  /** Verified, exact-match paid history (any age; the engine applies the 365 d window). */
  paid: PaidHistoryEntry[];
  replenishment: { status: ReplenishmentStatus; nextDueOn?: IsoDate };
}

// ───────────────────────── shared helpers ─────────────────────────

const dayOf = (iso: IsoDateTime): IsoDate => iso.slice(0, 10);
// Money in reasons reads like the rest of the app: "S$1,138.00".
const fmtMoney = (n: number): string => formatCents(Math.round(n * 100));
const fmtUnit = (u: UnitPrice): string => `${fmtMoney(u.displayValue)} ${u.displayBasis.label}`;
const pct = (x: number): string => `${Math.round(Math.abs(x) * 100)}%`;

function dailyMin(points: Array<{ day: IsoDate; value: number }>): Array<{ day: IsoDate; value: number }> {
  const m = new Map<IsoDate, number>();
  for (const p of points) m.set(p.day, Math.min(m.get(p.day) ?? Infinity, p.value));
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, value }));
}
const share = (xs: number[], pred: (x: number) => boolean): number => (xs.length ? xs.filter(pred).length / xs.length : 0);

/** >= 2 separate runs of consecutive days at <= factor x C, runs separated by >= sepDays. */
function hasCyclicDiscount(series: Array<{ day: IsoDate; value: number }>, c: number, factor: number, sepDays: number): boolean {
  const low = series.filter((p) => p.value <= factor * c);
  const runs: Array<{ start: IsoDate; end: IsoDate }> = [];
  for (const p of low) {
    const lastRun = runs[runs.length - 1];
    if (lastRun && daysBetween(lastRun.end, p.day) <= 1) lastRun.end = p.day;
    else runs.push({ start: p.day, end: p.day });
  }
  let count = 0;
  let prevEnd: IsoDate | undefined;
  for (const r of runs) {
    if (!prevEnd || daysBetween(prevEnd, r.start) >= sepDays) {
      count++;
      prevEnd = r.end;
    }
  }
  return count >= 2;
}

function finish(opts: {
  householdId: Id;
  productId: Id;
  variant: 'grocery' | 'appliance';
  now: IsoDateTime;
  verdict: Verdict;
  confidence: ConfidenceLevel;
  reasons: Reason[];
  limitations: Limitation[];
  facts: GroceryBuyNowFacts | ApplianceBuyNowFacts;
}): BuyNowRecommendation {
  return {
    id: `rec-${opts.productId}-${dayOf(opts.now)}`,
    householdId: opts.householdId,
    productId: opts.productId,
    variant: opts.variant,
    engineVersion: opts.variant === 'grocery' ? GROCERY_ENGINE_VERSION : APPLIANCE_ENGINE_VERSION,
    verdict: opts.verdict,
    confidence: opts.confidence,
    reasons: opts.reasons,
    limitations: opts.limitations,
    facts: opts.facts,
    computedAt: opts.now,
    expiresAt: addHours(opts.now, 24),
  };
}

const LIMITATION_TEXT: Record<LimitationCode, string> = {
  no_fresh_price: 'No price seen in the last 48 hours.',
  too_little_history: 'Not enough purchase or price history yet to judge this price.',
  signals_conflict: 'What you have paid and what stores charge point different ways, so Nooki does not lean on the price.',
  equivalent_product_price: 'The best price is for an equivalent product, not the exact one you usually buy.',
  membership_price: 'The best price needs a membership you hold.',
  no_stock_data: 'Nooki does not know what you have at home.',
  perishable: 'This item is perishable, so stocking up may not be sensible.',
  past_prices_not_guarantee: 'Past prices do not guarantee a better price will appear.',
  manual_in_store_quote: 'The best price is a manual in-store quote, not a live online price.',
  extras_unknown: 'Delivery or installation costs for the best offer are not fully known.',
};
const lim = (code: LimitationCode): Limitation => ({ code, text: LIMITATION_TEXT[code] });

// ───────────────────────── grocery engine g1.0 ─────────────────────────

export function decideGrocery(input: GroceryBuyNowInput): BuyNowRecommendation {
  const cfg = BUY_NOW_CONFIG;
  const { now } = input;
  const nowMs = Date.parse(now);

  const eligibleMatch = (o: PriceObservation): boolean => o.validationStatus === 'valid' && (o.matchType === 'exact' || input.includeEquivalents) && Date.parse(o.observedAt) <= nowMs;
  const priceOf = (o: PriceObservation): Offer => offerFor(o, input.membershipPrograms, input.typicalBaseQuantity);

  // C: best current offer
  let best: { o: PriceObservation; offer: Offer } | undefined;
  for (const o of input.observations) {
    if (!eligibleMatch(o)) continue;
    if (hoursBetween(o.observedAt, now) > cfg.freshHours) continue;
    if (o.availability === 'out_of_stock') continue;
    if (o.validTo && Date.parse(o.validTo) < nowMs) continue;
    if (o.validFrom && Date.parse(o.validFrom) > nowMs) continue;
    const offer = priceOf(o);
    if (!best || offer.perBaseUnit < best.offer.perBaseUnit - 1e-12 || (Math.abs(offer.perBaseUnit - best.offer.perBaseUnit) <= 1e-12 && o.observedAt > best.o.observedAt)) best = { o, offer };
  }

  // H: paid history
  const paid = input.paid.filter((p) => daysBetween(dayOf(p.purchasedAt), dayOf(now)) <= cfg.paidWindowDays && Date.parse(p.purchasedAt) <= nowMs);
  const nPaid = paid.length;
  const baseUnit = best?.o.packSize.baseUnit ?? input.observations[0]?.packSize.baseUnit ?? 'unit';
  const avgPaid = nPaid ? paid.reduce((s, p) => s + p.netPaid, 0) / paid.reduce((s, p) => s + p.baseQuantity, 0) : undefined;
  const minPaid = nPaid ? Math.min(...paid.map((p) => p.netPaid / p.baseQuantity)) : undefined;

  // M: 90 d market series S (daily min)
  const marketObs = input.observations.filter((o) => eligibleMatch(o) && daysBetween(dayOf(o.observedAt), dayOf(now)) <= cfg.marketWindowDays);
  const series = dailyMin(marketObs.map((o) => ({ day: dayOf(o.observedAt), value: priceOf(o).perBaseUnit })));
  const nDays = series.length;
  const spanDays = nDays ? daysBetween(series[0].day, series[nDays - 1].day) : 0;

  const R = input.replenishment;
  const g2 = nPaid >= cfg.minPaidPurchases;
  const g3 = nDays >= cfg.minMarketDays && spanDays >= cfg.minMarketSpanDays;

  const C = best?.offer.perBaseUnit;
  const pctile = C !== undefined && nDays ? share(series.map((s) => s.value), (v) => v < C - 1e-12) : undefined;
  const cyclic = C !== undefined ? hasCyclicDiscount(series, C, cfg.cyclicDiscountFactor, cfg.cyclicSeparationDays) : false;

  const sH: PriceSignal | undefined = g2 && C !== undefined && avgPaid !== undefined ? (C <= cfg.householdGood * avgPaid ? 'good' : C >= cfg.householdBad * avgPaid ? 'bad' : 'neutral') : undefined;
  const sM: PriceSignal | undefined = g3 && pctile !== undefined ? (pctile <= cfg.marketGoodPctile ? 'good' : pctile >= cfg.marketBadPctile ? 'bad' : 'neutral') : undefined;
  const conflict = !!sH && !!sM && ((sH === 'good' && sM === 'bad') || (sH === 'bad' && sM === 'good'));
  const signals = [sH, sM].filter((s): s is PriceSignal => !!s);
  const P: PriceSignal | undefined = !signals.length ? undefined : conflict ? 'neutral' : signals.includes('bad') ? 'bad' : signals.includes('good') ? 'good' : 'neutral';

  const unit = (perBase: number | undefined): UnitPrice | undefined => (perBase === undefined ? undefined : makeUnitPrice(perBase, baseUnit));
  const promo = best?.offer.promotion;
  const facts: GroceryBuyNowFacts = {
    variant: 'grocery',
    currentUnitPrice: unit(C),
    currentShelfPrice: best?.o.shelfPrice,
    currentRetailerId: best?.o.retailerId,
    currentObservedAt: best?.o.observedAt,
    currentSourceUrl: best?.o.sourceUrl,
    currentMatchType: best?.o.matchType,
    promotion: promo ? { description: promo.descriptionRaw, validTo: promo.validTo } : undefined,
    avgPaidUnitPrice: unit(avgPaid),
    minPaidUnitPrice: unit(minPaid),
    nPaid,
    pctDiffVsAvgPaid: C !== undefined && avgPaid ? C / avgPaid - 1 : undefined,
    marketPercentile: pctile,
    market90dMin: nDays ? unit(Math.min(...series.map((s) => s.value))) : undefined,
    market90dMedian: nDays ? unit(median(series.map((s) => s.value))) : undefined,
    nMarketDays: nDays,
    marketSpanDays: spanDays,
    householdSignal: sH,
    marketSignal: sM,
    combinedSignal: P,
    cyclicDiscount: cyclic,
    perishable: input.perishable,
    replenishment: { status: R.status, nextDueOn: R.nextDueOn },
  };
  const base = { householdId: input.householdId, productId: input.productId, variant: 'grocery' as const, now, facts };

  // gates
  if (!best || !P) {
    const limitations = [lim(!best ? 'no_fresh_price' : 'too_little_history')];
    if (!best && !(g2 || g3)) limitations.push(lim('too_little_history'));
    limitations.push(lim('no_stock_data'));
    return finish({ ...base, verdict: 'insufficient_data', confidence: 'none', reasons: [], limitations });
  }

  // decision table
  let verdict: Verdict;
  const codes: ReasonCode[] = [];
  if (P === 'good') {
    if (R.status !== 'not_due') verdict = 'buy_now';
    else if (!input.perishable) {
      verdict = 'buy_now';
      codes.push('stock_up_ok');
    } else verdict = 'buy_if_needed';
  } else if (P === 'neutral') {
    if (R.status === 'due') verdict = 'buy_if_needed';
    else verdict = cyclic ? 'wait' : 'buy_if_needed';
  } else if (R.status === 'due') {
    verdict = 'buy_if_needed';
    codes.push('price_high_but_needed');
  } else verdict = 'wait';

  // confidence
  const points =
    Number(nPaid >= 6) +
    Number(nDays >= 30) +
    Number(hoursBetween(best.o.observedAt, now) <= cfg.confidenceFreshHours) +
    Number(!conflict) +
    Number(best.o.matchType === 'exact') +
    Number(R.status !== 'insufficient');
  const confidence: ConfidenceLevel = points >= 5 ? 'high' : points >= 3 ? 'medium' : 'low';

  // reasons (deterministic text from facts)
  const reasons: Reason[] = [];
  const add = (code: ReasonCode, text: string): void => {
    reasons.push({ code, text });
  };
  const cur = facts.currentUnitPrice!;
  if (sH === 'good') add('below_usual_paid', `${fmtUnit(cur)} is ${pct(facts.pctDiffVsAvgPaid!)} below the ${fmtUnit(facts.avgPaidUnitPrice!)} you usually pay.`);
  if (sH === 'bad') add('above_usual_paid', `${fmtUnit(cur)} is ${pct(facts.pctDiffVsAvgPaid!)} above the ${fmtUnit(facts.avgPaidUnitPrice!)} you usually pay.`);
  if (sM === 'good') add('low_vs_market', pctile === 0 ? `No lower price on any of the ${nDays} days checked in the last 90.` : `It was cheaper on only ${pct(pctile!)} of the ${nDays} days checked in the last 90.`);
  if (sM === 'bad') add('high_vs_market', `It was cheaper on ${pct(pctile!)} of the ${nDays} days checked in the last 90.`);
  if (promo?.validTo && daysBetween(dayOf(now), dayOf(promo.validTo)) <= cfg.promoEndsSoonDays && Date.parse(promo.validTo) >= nowMs) add('promo_ends_soon', `The offer "${promo.descriptionRaw}" ends on ${dayOf(promo.validTo)}.`);
  if ((R.status === 'due' || R.status === 'soon') && (verdict === 'buy_now' || verdict === 'buy_if_needed')) add('due_soon', `You usually buy this around ${R.nextDueOn ?? 'now'}.`);
  if (codes.includes('stock_up_ok')) add('stock_up_ok', 'You are not due yet, but it keeps well, so this is a fair time to stock up.');
  if (codes.includes('price_high_but_needed')) add('price_high_but_needed', 'The price is high, but you are likely due for a restock.');
  if (verdict === 'wait' && cyclic) add('discounts_recur', 'This product has been discounted repeatedly over the last 90 days.');

  // limitations (always included when true)
  const limitations: Limitation[] = [];
  if (conflict) limitations.push(lim('signals_conflict'));
  if (best.o.matchType === 'equivalent') limitations.push(lim('equivalent_product_price'));
  if (best.offer.usedMemberPrice) limitations.push(lim('membership_price'));
  limitations.push(lim('no_stock_data'));
  if (P === 'good' && R.status === 'not_due' && input.perishable) limitations.push(lim('perishable'));
  if (verdict === 'wait') limitations.push(lim('past_prices_not_guarantee'));

  return finish({ ...base, verdict, confidence, reasons, limitations });
}

// ───────────────────────── appliance engine a1.0 ─────────────────────────

export interface ApplianceOfferInput {
  observation: PriceObservation;
  extras: ApplianceOfferExtras;
}
export interface ApplianceBuyNowInput {
  householdId: Id;
  productId: Id;
  now: IsoDateTime;
  urgency: ShortlistUrgency;
  /** Every observation (any age, any retailer) of this exact model, with its extras. */
  offers: ApplianceOfferInput[];
  saleWindows: Array<{ name: string; startsOn: IsoDate }>;
  annualKwh?: number;
  tariffSgdPerKwh: number;
}

export function decideAppliance(input: ApplianceBuyNowInput): BuyNowRecommendation {
  const cfg = BUY_NOW_CONFIG.appliance;
  const { now } = input;
  const nowMs = Date.parse(now);
  const valid = input.offers.filter((x) => x.observation.validationStatus === 'valid' && Date.parse(x.observation.observedAt) <= nowMs);

  const isCurrent = (x: ApplianceOfferInput): boolean => {
    const o = x.observation;
    if (o.availability === 'out_of_stock') return false;
    if (o.validTo && Date.parse(o.validTo) < nowMs) return false;
    const age = hoursBetween(o.observedAt, now);
    return o.source === 'manual_in_store' ? age <= cfg.freshManualDays * 24 : age <= cfg.freshOnlineHours;
  };
  const current = valid.filter(isCurrent);
  let best: ApplianceOfferInput | undefined;
  for (const x of current) if (!best || x.extras.landedPrice < best.extras.landedPrice || (x.extras.landedPrice === best.extras.landedPrice && x.observation.observedAt > best.observation.observedAt)) best = x;

  const seriesAll = dailyMin(valid.filter((x) => daysBetween(dayOf(x.observation.observedAt), dayOf(now)) <= cfg.historyDays).map((x) => ({ day: dayOf(x.observation.observedAt), value: x.extras.landedPrice })));
  const nDays = seriesAll.length;
  const spanDays = nDays ? daysBetween(seriesAll[0].day, seriesAll[nDays - 1].day) : 0;
  const retailersObserved = new Set(current.map((x) => x.observation.retailerId)).size;
  const histOk = nDays >= cfg.minDays && spanDays >= cfg.minSpanDays;
  const crossOk = retailersObserved >= cfg.minRetailersCrossOnly;

  const C = best?.extras.landedPrice;
  const vals = seriesAll.map((s) => s.value);
  const min180 = vals.length ? Math.min(...vals) : undefined;
  const pctile = C !== undefined && vals.length ? share(vals, (v) => v < C) : undefined;
  const perRetailer = new Map<Id, number>();
  for (const x of current) perRetailer.set(x.observation.retailerId, Math.min(perRetailer.get(x.observation.retailerId) ?? Infinity, x.extras.landedPrice));
  const medianCurrent = perRetailer.size ? median([...perRetailer.values()]) : undefined;

  let signal: PriceSignal | undefined;
  let nearLow = false;
  if (C !== undefined && histOk && min180 !== undefined && pctile !== undefined) {
    nearLow = C <= cfg.goodNearMin * min180;
    signal = nearLow || pctile <= cfg.goodPctile ? 'good' : pctile >= cfg.badPctile ? 'bad' : 'neutral';
  } else if (C !== undefined && crossOk && medianCurrent !== undefined) {
    signal = C <= cfg.crossGoodVsMedian * medianCurrent ? 'good' : 'neutral';
  }

  const saleSoon = input.saleWindows
    .map((w) => ({ ...w, d: daysBetween(dayOf(now), w.startsOn) }))
    .filter((w) => w.d >= 0 && w.d <= cfg.saleSoonDays)
    .sort((a, b) => a.d - b.d)[0];

  const facts: ApplianceBuyNowFacts = {
    variant: 'appliance',
    currentLandedPrice: C,
    currentShelfPrice: best?.observation.shelfPrice,
    currentRetailerId: best?.observation.retailerId,
    currentObservedAt: best?.observation.observedAt,
    currentSource: best?.observation.source,
    currentSourceUrl: best?.observation.sourceUrl,
    min180d: min180,
    median180d: vals.length ? median(vals) : undefined,
    percentile180d: pctile,
    nMarketDays: nDays,
    marketSpanDays: spanDays,
    retailersObserved,
    signal,
    urgency: input.urgency,
    saleSoon: saleSoon ? { name: saleSoon.name, startsOn: saleSoon.startsOn } : undefined,
    estimatedAnnualEnergyCost: input.annualKwh !== undefined ? Math.round(input.annualKwh * input.tariffSgdPerKwh * 100) / 100 : undefined,
  };
  const base = { householdId: input.householdId, productId: input.productId, variant: 'appliance' as const, now, facts };

  if (!best || !signal) {
    return finish({ ...base, verdict: 'insufficient_data', confidence: 'none', reasons: [], limitations: [lim(!best ? 'no_fresh_price' : 'too_little_history'), lim('no_stock_data')] });
  }

  const urgent = input.urgency === 'replace_broken';
  let verdict: Verdict;
  const reasons: Reason[] = [];
  const add = (code: ReasonCode, text: string): void => {
    reasons.push({ code, text });
  };
  if (signal === 'good') verdict = 'buy_now';
  else if (signal === 'neutral') verdict = urgent ? 'buy_now' : saleSoon ? 'wait' : 'buy_if_needed';
  else verdict = urgent ? 'buy_if_needed' : 'wait';

  if (signal === 'good') {
    if (nearLow) add('near_180d_low', `${fmtMoney(C!)} landed is within 2% of the lowest in the last 180 days (${fmtMoney(min180!)}).`);
    else if (histOk) add('low_vs_market', `Only ${pct(pctile!)} of the ${nDays} days checked had a lower landed price.`);
    else add('low_vs_market', `${fmtMoney(C!)} landed is at least 5% below the median of ${retailersObserved} retailers (${fmtMoney(medianCurrent!)}).`);
  }
  if (signal === 'bad') add('high_vs_market', `${pct(pctile!)} of the ${nDays} days checked had a lower landed price.`);
  if (signal === 'neutral' && urgent) add('urgent_need', 'The price is middling, but you need a replacement.');
  if (saleSoon && verdict === 'wait') add('sale_season_soon', `${saleSoon.name} starts on ${saleSoon.startsOn}.`);
  if (best.observation.promotion?.validTo && Date.parse(best.observation.promotion.validTo) >= nowMs && daysBetween(dayOf(now), dayOf(best.observation.promotion.validTo)) <= BUY_NOW_CONFIG.promoEndsSoonDays) {
    add('promo_ends_soon', `The offer "${best.observation.promotion.descriptionRaw}" ends on ${dayOf(best.observation.promotion.validTo)}.`);
  }

  const extrasKnown = best.extras.deliveryFee !== undefined && best.extras.installationFee !== undefined;
  const points =
    Number(nDays >= 30) +
    Number(retailersObserved >= 3) +
    Number(hoursBetween(best.observation.observedAt, now) <= BUY_NOW_CONFIG.confidenceFreshHours && best.observation.source !== 'manual_in_store') +
    1 + // no signal conflict exists in the appliance variant
    Number(extrasKnown);
  const confidence: ConfidenceLevel = points >= 4 ? 'high' : points >= 2 ? 'medium' : 'low';

  const limitations: Limitation[] = [];
  if (best.observation.source === 'manual_in_store') limitations.push(lim('manual_in_store_quote'));
  if (!extrasKnown) limitations.push(lim('extras_unknown'));
  limitations.push(lim('no_stock_data'));
  if (verdict === 'wait') limitations.push(lim('past_prices_not_guarantee'));

  return finish({ ...base, verdict, confidence, reasons, limitations });
}

// ───────────────────────── Dataset adapters ─────────────────────────

export function buildGroceryInput(productId: Id, ds: Dataset, now: IsoDateTime = ds.now): GroceryBuyNowInput {
  const product = productById(ds, productId);
  if (!product) throw new Error(`unknown product ${productId}`);
  const tracked = ds.trackedProducts.find((t) => t.productId === productId);
  const includeEquivalents = !!tracked?.includeEquivalents;
  const category = ds.categories.find((c) => c.id === product.categoryId);
  const equivalents = includeEquivalents && product.equivalenceGroupId ? ds.products.filter((p) => p.equivalenceGroupId === product.equivalenceGroupId && p.id !== productId).map((p) => p.id) : [];
  const observations: PriceObservation[] = ds.observations
    .filter((o) => o.productId === productId || equivalents.includes(o.productId))
    .map((o) => (o.productId === productId ? o : { ...o, matchType: 'equivalent' as MatchType }));
  return {
    householdId: ds.household.id,
    productId,
    now,
    membershipPrograms: ds.household.membershipPrograms,
    perishable: !!category?.perishable,
    typicalBaseQuantity: typicalBaseQuantity(ds, productId),
    observations,
    includeEquivalents,
    paid: paidLines(ds, productId).map((l) => ({ purchasedAt: l.purchase.purchasedAt, baseQuantity: l.line.baseQuantity!, netPaid: l.netCents / 100 })),
    replenishment: (() => {
      const r = replenishmentFor(productId, ds, dayOf(now));
      return { status: r.status, nextDueOn: r.nextDueOn };
    })(),
  };
}

export function recommendGrocery(productId: Id, ds: Dataset, now: IsoDateTime = ds.now): BuyNowRecommendation {
  return decideGrocery(buildGroceryInput(productId, ds, now));
}

export function buildApplianceInput(productId: Id, ds: Dataset, now: IsoDateTime = ds.now, urgency?: ShortlistUrgency): ApplianceBuyNowInput {
  const appliance = ds.appliances.find((a) => a.id === productId);
  if (!appliance) throw new Error(`unknown appliance ${productId}`);
  const shortlist = ds.shortlists.find((s) => s.items.some((i) => i.productId === productId));
  return {
    householdId: ds.household.id,
    productId,
    now,
    urgency: urgency ?? shortlist?.urgency ?? 'browsing',
    offers: ds.observations.filter((o) => o.productId === productId && ds.applianceExtras[o.id]).map((o) => ({ observation: o, extras: ds.applianceExtras[o.id] })),
    saleWindows: ds.config.saleWindows,
    annualKwh: appliance.spec.annualKwh,
    tariffSgdPerKwh: ds.config.tariffSgdPerKwh,
  };
}

export function recommendAppliance(productId: Id, ds: Dataset, now: IsoDateTime = ds.now, urgency?: ShortlistUrgency): BuyNowRecommendation {
  return decideAppliance(buildApplianceInput(productId, ds, now, urgency));
}

/** Recommendations for every tracked grocery product and every shortlisted appliance. */
export function recommendAll(ds: Dataset): BuyNowRecommendation[] {
  const groceries = ds.trackedProducts.map((t) => recommendGrocery(t.productId, ds));
  const ids = [...new Set(ds.shortlists.flatMap((s) => s.items.map((i) => i.productId)))];
  return [...groceries, ...ids.map((id) => recommendAppliance(id, ds))];
}

