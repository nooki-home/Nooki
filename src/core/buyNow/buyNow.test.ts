/**
 * Run: node --test --experimental-strip-types src/lib/buyNow.test.ts
 * Covers every verdict of the grocery (g1.0) and appliance (a1.0) engines, the gates, the
 * insufficient-data path, plus integrity checks on the mock dataset.
 */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import type { ApplianceOfferExtras, PriceObservation, Promotion } from '../domain/types.ts';
import { addDays, at, fromCents } from '../domain/helpers.ts';
import { isValidEan13, ean13Of } from '../domain/helpers.ts';
import { makePackSize, unitPriceFor } from '../domain/units.ts';
import { decideAppliance, decideGrocery, recommendAll } from './buyNow.ts';
import type { ApplianceBuyNowInput, GroceryBuyNowInput, PaidHistoryEntry } from './buyNow.ts';
import { dataset } from '../testing/sample/index.ts';
import * as S from '../selectors/selectors.ts';

const NOW = '2026-11-17T09:00:00+08:00';
const TODAY = '2026-11-17';
const PACK = makePackSize(1, 'l'); // 1000 ml

// ───────────────────────── builders ─────────────────────────

interface ObsOpts {
  id: string;
  day: string;
  time?: string;
  pack: number; // SGD per pack (effective)
  shelf?: number;
  retailer?: string;
  matchType?: 'exact' | 'equivalent';
  availability?: PriceObservation['availability'];
  promotion?: Promotion;
  membershipProgram?: string;
  validTo?: string;
}
function obs(o: ObsOpts): PriceObservation {
  const shelf = o.shelf ?? o.pack;
  return {
    id: o.id,
    retailerId: o.retailer ?? 'ret-a',
    productId: 'p1',
    source: 'scraper',
    sourceUrl: 'https://example.sg/p1',
    observedAt: at(o.day, o.time ?? '02:00:00'),
    validTo: o.validTo,
    channel: 'online',
    currency: 'SGD',
    shelfPrice: shelf,
    effectivePrice: o.pack,
    promotion: o.promotion,
    membershipRequired: !!o.membershipProgram,
    membershipProgram: o.membershipProgram,
    availability: o.availability ?? 'in_stock',
    packSize: PACK,
    unitPrice: unitPriceFor(o.pack, PACK.baseQuantity, 'ml'),
    matchType: o.matchType ?? 'exact',
    validationStatus: 'valid',
    validationFlags: [],
    priceKind: 'market',
  };
}

/** `days` daily observations ending 3 days ago (older than the 48 h freshness window), cycling through `values` (SGD per 1 L pack), oldest first. */
function history(values: number[] | ((i: number) => number), days = 60): PriceObservation[] {
  const f = typeof values === 'function' ? values : (i: number) => values[i % values.length];
  return Array.from({ length: days }, (_, i) => obs({ id: `h${i}`, day: addDays(TODAY, -(days - i) - 2), pack: f(i) }));
}
const current = (pack: number, extra: Partial<ObsOpts> = {}): PriceObservation => obs({ id: 'cur', day: TODAY, pack, ...extra });

function paidAt(avg: number, n: number): PaidHistoryEntry[] {
  return Array.from({ length: n }, (_, i) => ({ purchasedAt: at(addDays(TODAY, -10 - i * 12), '18:00:00'), baseQuantity: 1000, netPaid: avg }));
}

function groceryInput(over: Partial<GroceryBuyNowInput> & { market: PriceObservation[]; cur?: PriceObservation | null }): GroceryBuyNowInput {
  const { market, cur, ...rest } = over;
  return {
    householdId: 'hh',
    productId: 'p1',
    now: NOW,
    membershipPrograms: [],
    perishable: false,
    typicalBaseQuantity: 2000,
    observations: [...market, ...(cur === null ? [] : [cur ?? current(4)])],
    includeEquivalents: false,
    paid: paidAt(4, 6),
    replenishment: { status: 'not_due' },
    ...rest,
  };
}
const codes = (xs: Array<{ code: string }>): string[] => xs.map((x) => x.code);

// flat market around 4.00 with a 50% "below" share for C=3.90
const HALF = (): PriceObservation[] => history((i) => (i % 2 ? 3.5 : 4.2));

// ───────────────────────── grocery verdicts ─────────────────────────

describe('grocery engine g1.0: verdicts', () => {
  test('good + due -> Buy now, high confidence', () => {
    const r = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4), replenishment: { status: 'due', nextDueOn: '2026-11-15' } }));
    assert.equal(r.verdict, 'buy_now');
    assert.equal(r.confidence, 'high');
    assert.equal(r.engineVersion, 'g1.0');
    assert.deepEqual(codes(r.reasons).slice(0, 2), ['below_usual_paid', 'low_vs_market']);
    assert.ok(codes(r.reasons).includes('due_soon'));
    assert.ok(codes(r.limitations).includes('no_stock_data'));
    assert.ok(!codes(r.limitations).includes('past_prices_not_guarantee'));
  });

  test('good + not_due + non-perishable -> Buy now with stock_up_ok', () => {
    const r = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4), replenishment: { status: 'not_due' } }));
    assert.equal(r.verdict, 'buy_now');
    assert.ok(codes(r.reasons).includes('stock_up_ok'));
  });

  test('good + insufficient replenishment -> Buy now (no stock_up_ok)', () => {
    const r = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4), replenishment: { status: 'insufficient' } }));
    assert.equal(r.verdict, 'buy_now');
    assert.ok(!codes(r.reasons).includes('stock_up_ok'));
    assert.equal(r.confidence, 'high'); // loses the replenishment point: 5 of 6 is still High
  });

  test('good + not_due + perishable -> Buy if needed with perishable limitation', () => {
    const r = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4), perishable: true, replenishment: { status: 'not_due' } }));
    assert.equal(r.verdict, 'buy_if_needed');
    assert.ok(codes(r.limitations).includes('perishable'));
  });

  test('neutral + due -> Buy if needed', () => {
    const r = decideGrocery(groceryInput({ market: HALF(), cur: current(3.9), replenishment: { status: 'due' } }));
    assert.equal(r.facts.variant === 'grocery' && r.facts.combinedSignal, 'neutral');
    assert.equal(r.verdict, 'buy_if_needed');
  });

  test('neutral + not_due + recurring discounts -> Wait, with past_prices_not_guarantee', () => {
    // two long discount runs (3.50 <= 0.9 x 4.00) separated by 15 days; market percentile of 4.00 is 0.5
    const m = history((i) => (i < 15 || (i >= 30 && i < 45) ? 3.5 : 4.0));
    const r = decideGrocery(groceryInput({ market: m, cur: current(4.0), replenishment: { status: 'not_due' } }));
    assert.equal(r.facts.variant === 'grocery' && r.facts.cyclicDiscount, true);
    assert.equal(r.verdict, 'wait');
    assert.ok(codes(r.reasons).includes('discounts_recur'));
    assert.ok(codes(r.limitations).includes('past_prices_not_guarantee'));
  });

  test('neutral + not_due + no recurring discounts -> Buy if needed', () => {
    const m = history((i) => (i < 30 ? 4.0 : 3.7));
    const r = decideGrocery(groceryInput({ market: m, cur: current(4.0), replenishment: { status: 'not_due' } }));
    assert.equal(r.facts.variant === 'grocery' && r.facts.cyclicDiscount, false);
    assert.equal(r.verdict, 'buy_if_needed');
  });

  test('bad + due -> Buy if needed with price_high_but_needed', () => {
    const r = decideGrocery(groceryInput({ market: history([4]), cur: current(4.5), replenishment: { status: 'due' } }));
    assert.equal(r.verdict, 'buy_if_needed');
    assert.ok(codes(r.reasons).includes('price_high_but_needed'));
    assert.ok(codes(r.reasons).includes('above_usual_paid'));
    assert.ok(codes(r.reasons).includes('high_vs_market'));
  });

  test('bad + soon / not_due -> Wait', () => {
    for (const status of ['soon', 'not_due', 'insufficient'] as const) {
      const r = decideGrocery(groceryInput({ market: history([4]), cur: current(4.5), replenishment: { status } }));
      assert.equal(r.verdict, 'wait', status);
      assert.ok(codes(r.limitations).includes('past_prices_not_guarantee'));
    }
  });

  test('conflicting household/market signals -> neutral + signals_conflict, loses a confidence point', () => {
    // household: 3.50 vs avg 4.00 = good; market: 75% of days were cheaper than 3.50 = bad
    const m = history((i) => (i < 45 ? 3.0 : 4.0));
    const r = decideGrocery(groceryInput({ market: m, cur: current(3.5), replenishment: { status: 'not_due' } }));
    assert.equal(r.facts.variant === 'grocery' && r.facts.householdSignal, 'good');
    assert.equal(r.facts.variant === 'grocery' && r.facts.marketSignal, 'bad');
    assert.equal(r.facts.variant === 'grocery' && r.facts.combinedSignal, 'neutral');
    assert.ok(codes(r.limitations).includes('signals_conflict'));
    assert.equal(r.verdict, 'buy_if_needed');
    assert.equal(r.confidence, 'high'); // 5 points: only the conflict point is lost
  });
});

describe('grocery engine g1.0: gates and insufficient data', () => {
  test('G1: price older than 48 h -> Insufficient data (no_fresh_price), confidence none', () => {
    const stale = obs({ id: 'stale', day: addDays(TODAY, -3), pack: 3.4 });
    const r = decideGrocery(groceryInput({ market: history([4]), cur: stale }));
    assert.equal(r.verdict, 'insufficient_data');
    assert.equal(r.confidence, 'none');
    assert.deepEqual(codes(r.limitations).slice(0, 1), ['no_fresh_price']);
    assert.equal(r.reasons.length, 0);
  });

  test('G1: out of stock or expired offer is not a current price', () => {
    const oos = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4, { availability: 'out_of_stock' }) }));
    assert.equal(oos.verdict, 'insufficient_data');
    const expired = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4, { validTo: '2026-11-16T23:59:59+08:00' }) }));
    assert.equal(expired.verdict, 'insufficient_data');
  });

  test('G4: fewer than 3 purchases and < 14 market days -> Insufficient data (too_little_history)', () => {
    const r = decideGrocery(groceryInput({ market: history([4], 10), cur: current(3.4), paid: paidAt(4, 2) }));
    assert.equal(r.verdict, 'insufficient_data');
    assert.ok(codes(r.limitations).includes('too_little_history'));
    assert.equal(r.confidence, 'none');
    assert.equal(r.facts.variant === 'grocery' && r.facts.nPaid, 2);
  });

  test('G2 fails but G3 passes -> market signal alone decides', () => {
    const r = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4), paid: paidAt(4, 2), replenishment: { status: 'due' } }));
    assert.equal(r.facts.variant === 'grocery' && r.facts.householdSignal, undefined);
    assert.equal(r.facts.variant === 'grocery' && r.facts.marketSignal, 'good');
    assert.equal(r.verdict, 'buy_now');
  });

  test('G3 fails but G2 passes -> household signal alone decides', () => {
    const r = decideGrocery(groceryInput({ market: history([4], 10), cur: current(3.4), replenishment: { status: 'due' } }));
    assert.equal(r.facts.variant === 'grocery' && r.facts.marketSignal, undefined);
    assert.equal(r.facts.variant === 'grocery' && r.facts.householdSignal, 'good');
    assert.equal(r.verdict, 'buy_now');
  });

  test('G3 needs a 30-day span, not just 14 observed days', () => {
    // 14 daily observations but spanning only 14 days
    const r = decideGrocery(groceryInput({ market: history([4], 14), cur: current(3.4), paid: paidAt(4, 2) }));
    assert.equal(r.verdict, 'insufficient_data');
  });
});

describe('grocery engine g1.0: offer rules and confidence', () => {
  const member: Promotion = { id: 'pm', retailerId: 'ret-a', type: 'member_price', descriptionRaw: 'LinkPoints member price S$3.20', promoPrice: 3.2, membershipProgram: 'LinkPoints', sourceUrl: 'https://example.sg', observedAt: NOW };

  test('member price counts only if the household holds the programme', () => {
    const o = current(3.2, { shelf: 4.0, membershipProgram: 'LinkPoints', promotion: member });
    const without = decideGrocery(groceryInput({ market: history([4]), cur: o, membershipPrograms: [] }));
    const withIt = decideGrocery(groceryInput({ market: history([4]), cur: o, membershipPrograms: ['LinkPoints'] }));
    assert.ok(Math.abs((without.facts as { currentUnitPrice: { perBaseUnit: number } }).currentUnitPrice.perBaseUnit - 0.004) < 1e-9);
    assert.ok(Math.abs((withIt.facts as { currentUnitPrice: { perBaseUnit: number } }).currentUnitPrice.perBaseUnit - 0.0032) < 1e-9);
    assert.ok(!codes(without.limitations).includes('membership_price'));
    assert.ok(codes(withIt.limitations).includes('membership_price'));
    assert.equal(withIt.verdict, 'buy_now');
  });

  const twoFor: Promotion = { id: 'mb', retailerId: 'ret-a', type: 'multi_buy', descriptionRaw: '2 for S$6.40', minQty: 2, promoPrice: 6.4, sourceUrl: 'https://example.sg', observedAt: NOW };
  test('multi-buy counts only if minQty x pack <= 2 x typical purchase size', () => {
    const o = current(4.0, { promotion: twoFor });
    const fits = decideGrocery(groceryInput({ market: history([4]), cur: o, typicalBaseQuantity: 2000 }));
    const tooBig = decideGrocery(groceryInput({ market: history([4]), cur: o, typicalBaseQuantity: 400 }));
    assert.ok(Math.abs((fits.facts as { currentUnitPrice: { perBaseUnit: number } }).currentUnitPrice.perBaseUnit - 0.0032) < 1e-9);
    assert.ok(Math.abs((tooBig.facts as { currentUnitPrice: { perBaseUnit: number } }).currentUnitPrice.perBaseUnit - 0.004) < 1e-9);
  });

  test('promo_ends_soon when the applied offer ends within 3 days', () => {
    const p: Promotion = { ...member, validTo: '2026-11-19T23:59:59+08:00' };
    const o = current(3.2, { shelf: 4.0, membershipProgram: 'LinkPoints', promotion: p, validTo: p.validTo });
    const r = decideGrocery(groceryInput({ market: history([4]), cur: o, membershipPrograms: ['LinkPoints'] }));
    assert.ok(codes(r.reasons).includes('promo_ends_soon'));
  });

  test('equivalent-product prices are ignored unless tracked with equivalents; flagged when used', () => {
    const eq = current(3.4, { matchType: 'equivalent' });
    const ignored = decideGrocery(groceryInput({ market: history([4]), cur: eq, includeEquivalents: false }));
    assert.equal(ignored.verdict, 'insufficient_data');
    const used = decideGrocery(groceryInput({ market: history([4]), cur: eq, includeEquivalents: true }));
    assert.equal(used.verdict, 'buy_now');
    assert.ok(codes(used.limitations).includes('equivalent_product_price'));
    assert.equal(used.facts.variant === 'grocery' && used.facts.currentMatchType, 'equivalent');
  });

  test('confidence: High >= 5, Medium 3-4, Low <= 2 points', () => {
    // 6 points: high
    const high = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4), replenishment: { status: 'due' } }));
    assert.equal(high.confidence, 'high');
    // 4 points: nPaid<6, nDays>=30, fresh, no conflict, exact, R ok -> 5 ... drop nPaid and freshness (30 h old) -> 4
    const medium = decideGrocery(groceryInput({ market: history([4]), cur: obs({ id: 'c', day: addDays(TODAY, -1), time: '02:00:00', pack: 3.4 }), paid: paidAt(4, 4), replenishment: { status: 'due' } }));
    assert.equal(medium.verdict, 'buy_now');
    assert.equal(medium.confidence, 'medium');
    // 2 points: short history (29 days observed over a 30-day span: passes G3 but < 30 days), few purchases, 30 h old, R insufficient
    const low = decideGrocery(groceryInput({ market: history([4], 28), cur: obs({ id: 'c', day: addDays(TODAY, -1), pack: 3.4 }), paid: paidAt(4, 3), replenishment: { status: 'insufficient' } }));
    assert.equal(low.verdict, 'buy_now');
    assert.equal(low.confidence, 'low');
  });

  test('facts carry every number the explanation may cite', () => {
    const r = decideGrocery(groceryInput({ market: history([4]), cur: current(3.4), replenishment: { status: 'due', nextDueOn: '2026-11-15' } }));
    const f = r.facts;
    assert.equal(f.variant, 'grocery');
    if (f.variant !== 'grocery') return;
    assert.equal(f.nPaid, 6);
    assert.equal(f.nMarketDays, 61); // 60 history days + today
    assert.equal(f.marketSpanDays, 62);
    assert.ok(Math.abs(f.pctDiffVsAvgPaid! - (3.4 / 4 - 1)) < 1e-9);
    assert.equal(f.marketPercentile, 0);
    assert.equal(f.currentUnitPrice!.displayBasis.label, 'per 100 ml');
    assert.equal(f.currentUnitPrice!.displayValue, 0.34);
    assert.equal(f.replenishment.nextDueOn, '2026-11-15');
    assert.equal(f.currentSourceUrl, 'https://example.sg/p1');
  });
});

// ───────────────────────── appliance engine ─────────────────────────

const EXTRAS = (price: number, o: Partial<ApplianceOfferExtras> = {}): ApplianceOfferExtras => ({ deliveryFee: 0, installationFee: 0, bundledItems: [], landedPrice: price, ...o });
function applOffers(values: number[] | ((i: number) => number), days = 60): ApplianceBuyNowInput['offers'] {
  const f = typeof values === 'function' ? values : (i: number) => values[i % values.length];
  return Array.from({ length: days }, (_, i) => {
    const p = f(i);
    return { observation: obs({ id: `a${i}`, day: addDays(TODAY, -(days - i) - 4), pack: p, retailer: 'ret-a' }), extras: EXTRAS(p) };
  });
}
const applCur = (p: number, o: { retailer?: string; extras?: Partial<ApplianceOfferExtras>; manual?: boolean; day?: string } = {}): ApplianceBuyNowInput['offers'][number] => {
  const ob = obs({ id: `c-${o.retailer ?? 'a'}-${p}`, day: o.day ?? TODAY, pack: p, retailer: o.retailer ?? 'ret-a' });
  if (o.manual) {
    ob.source = 'manual_in_store';
    ob.channel = 'in_store';
    ob.sourceUrl = 'nooki://documents/doc-1';
  }
  return { observation: ob, extras: EXTRAS(p + (o.extras?.deliveryFee ?? 0) + (o.extras?.installationFee ?? 0), o.extras) };
};
const SALES = [{ name: 'Black Friday', startsOn: '2026-11-27' }];
function applianceInput(over: Partial<ApplianceBuyNowInput> & { offers: ApplianceBuyNowInput['offers'] }): ApplianceBuyNowInput {
  return { householdId: 'hh', productId: 'p1', now: NOW, urgency: 'planned', saleWindows: [], annualKwh: 250, tariffSgdPerKwh: 0.3, ...over };
}
// alternating 900 / 1100 -> percentile(1000) = 0.5 (neutral), min 900
const MID = (): ApplianceBuyNowInput['offers'] => applOffers((i) => (i % 2 ? 1100 : 900));

describe('appliance engine a1.0', () => {
  test('good (within 2% of 180 d low) -> Buy now', () => {
    const r = decideAppliance(applianceInput({ offers: [...MID(), applCur(905)] }));
    assert.equal(r.verdict, 'buy_now');
    assert.equal(r.engineVersion, 'a1.0');
    assert.ok(codes(r.reasons).includes('near_180d_low'));
    assert.equal(r.facts.variant === 'appliance' && r.facts.estimatedAnnualEnergyCost, 75);
  });
  test('neutral + replace_broken -> Buy now (urgent_need)', () => {
    const r = decideAppliance(applianceInput({ urgency: 'replace_broken', offers: [...MID(), applCur(1000)] }));
    assert.equal(r.verdict, 'buy_now');
    assert.ok(codes(r.reasons).includes('urgent_need'));
  });
  test('neutral + planned + sale within 21 days -> Wait', () => {
    const r = decideAppliance(applianceInput({ saleWindows: SALES, offers: [...MID(), applCur(1000)] }));
    assert.equal(r.verdict, 'wait');
    assert.ok(codes(r.reasons).includes('sale_season_soon'));
    assert.ok(codes(r.limitations).includes('past_prices_not_guarantee'));
    assert.deepEqual(r.facts.variant === 'appliance' && r.facts.saleSoon, { name: 'Black Friday', startsOn: '2026-11-27' });
  });
  test('neutral + browsing + no sale soon -> Buy if needed', () => {
    const r = decideAppliance(applianceInput({ urgency: 'browsing', saleWindows: [{ name: 'Far sale', startsOn: '2026-12-30' }], offers: [...MID(), applCur(1000)] }));
    assert.equal(r.verdict, 'buy_if_needed');
  });
  test('bad + replace_broken -> Buy if needed; bad + planned -> Wait', () => {
    const offers = [...MID(), applCur(1200)];
    assert.equal(decideAppliance(applianceInput({ urgency: 'replace_broken', offers })).verdict, 'buy_if_needed');
    const w = decideAppliance(applianceInput({ urgency: 'planned', offers }));
    assert.equal(w.verdict, 'wait');
    assert.ok(codes(w.reasons).includes('high_vs_market'));
  });
  test('gates fail (no history, < 3 retailers) -> Insufficient data', () => {
    const r = decideAppliance(applianceInput({ offers: [applCur(1000)] }));
    assert.equal(r.verdict, 'insufficient_data');
    assert.equal(r.confidence, 'none');
    assert.ok(codes(r.limitations).includes('too_little_history'));
  });
  test('no fresh offer (online price older than 72 h) -> Insufficient data (no_fresh_price)', () => {
    const r = decideAppliance(applianceInput({ offers: [...MID(), applCur(900, { day: addDays(TODAY, -4) })] }));
    assert.equal(r.verdict, 'insufficient_data');
    assert.ok(codes(r.limitations).includes('no_fresh_price'));
  });
  test('cross-retailer mode: >= 3 current offers substitute for history', () => {
    const offers = [applCur(900, { retailer: 'ret-a' }), applCur(1000, { retailer: 'ret-b' }), applCur(1050, { retailer: 'ret-c' })];
    const good = decideAppliance(applianceInput({ offers }));
    assert.equal(good.verdict, 'buy_now'); // 900 <= 0.95 x median(900,1000,1050)=1000
    const neutral = decideAppliance(applianceInput({ offers: [applCur(990, { retailer: 'ret-a' }), applCur(1000, { retailer: 'ret-b' }), applCur(1050, { retailer: 'ret-c' })], saleWindows: SALES }));
    assert.equal(neutral.verdict, 'wait');
  });
  test('manual in-store quote: allowed up to 14 days, labelled, extras unknown lowers confidence', () => {
    const quote = applCur(900, { manual: true, day: addDays(TODAY, -5) });
    quote.extras = { bundledItems: [], deliveryFee: 15, installationFee: undefined, landedPrice: 915 };
    const r = decideAppliance(applianceInput({ offers: [...MID(), quote] }));
    assert.equal(r.verdict, 'buy_now');
    assert.ok(codes(r.limitations).includes('manual_in_store_quote'));
    assert.ok(codes(r.limitations).includes('extras_unknown'));
    assert.notEqual(r.confidence, 'high');
    const old = applCur(900, { manual: true, day: addDays(TODAY, -15) });
    assert.equal(decideAppliance(applianceInput({ offers: [...MID(), old] })).verdict, 'insufficient_data');
  });
  test('landed price (price + delivery + installation) is what is compared', () => {
    const dear = applCur(900, { extras: { deliveryFee: 25, installationFee: 300 } });
    const r = decideAppliance(applianceInput({ offers: [...MID(), dear] }));
    assert.equal(r.facts.variant === 'appliance' && r.facts.currentLandedPrice, 1225);
    assert.equal(r.verdict, 'wait'); // bad: pctile 1.0 on landed
  });
});

// ───────────────────────── dataset integrity ─────────────────────────

describe('mock dataset integrity', () => {
  const cents = (n: number): number => Math.round(n * 100);

  test('every approved receipt reconciles to its printed total within S$0.01', () => {
    const approved = dataset.receipts.filter((r) => r.status === 'approved' || r.status === 'auto_approved');
    assert.ok(approved.length >= 45);
    for (const r of approved) {
      const lines = r.reviewLines.reduce((s, l) => s + cents(l.lineTotal), 0);
      const adj = r.adjustments.reduce((s, a) => s + cents(a.amount), 0);
      const gst = r.gstMode === 'exclusive' ? cents(r.gstAmount ?? 0) : 0;
      assert.ok(Math.abs(lines + adj + gst - cents(r.printedTotal!)) <= 1, `${r.id} lines ${lines} adj ${adj} printed ${r.printedTotal}`);
      const p = dataset.purchases.find((x) => x.id === r.purchaseId)!;
      assert.ok(p, `${r.id} has a purchase`);
      assert.equal(cents(p.total), cents(r.printedTotal!));
      assert.equal(p.lines.reduce((s, l) => s + cents(l.lineTotalPaid), 0) + cents(p.adjustmentsTotal), cents(p.total), `${p.id} lines+adjustments = total`);
      assert.equal(cents(p.subtotal), p.lines.reduce((s, l) => s + cents(l.lineTotalPaid), 0));
      assert.equal(p.lines.reduce((s, l) => s + cents(l.allocatedAdjustment), 0), r.adjustments.filter((a) => a.kind !== 'rounding').reduce((s, a) => s + cents(a.amount), 0), `${p.id} allocation sums to receipt-level discounts`);
      assert.equal(r.reconciliation!.withinTolerance, true);
    }
  });

  test('purchases come only from approved receipts; statuses are as designed', () => {
    const byStatus = (s: string) => dataset.receipts.filter((r) => r.status === s);
    assert.equal(dataset.purchases.length, byStatus('approved').length + byStatus('auto_approved').length);
    for (const p of dataset.purchases) assert.ok(['approved', 'auto_approved'].includes(dataset.receipts.find((r) => r.id === p.receiptId)!.status));
    assert.equal(byStatus('needs_review').length, 3); // incl. the D43 Lotus's ringgit receipt
    assert.equal(byStatus('duplicate').length, 1);
    assert.equal(byStatus('processing').length, 1);
    assert.ok(byStatus('auto_approved').length > 20 && byStatus('approved').length > 5);
    const mismatch = byStatus('needs_review').find((r) => !r.reconciliation!.withinTolerance)!;
    assert.equal(Math.round(Math.abs(mismatch.reconciliation!.difference!) * 100), 40);
    const unmatched = byStatus('needs_review').find((r) => r.reviewLines.filter((l) => l.kind === 'product' && !l.productId).length === 2)!;
    assert.ok(unmatched.reconciliation!.withinTolerance);
    const dup = byStatus('duplicate')[0];
    assert.equal(dup.document!.sha256, dataset.receipts.find((r) => r.id === dup.duplicateOfReceiptId)!.document!.sha256);
  });

  test('paid and market prices stay separate and labelled', () => {
    assert.ok(dataset.purchases.every((p) => p.lines.every((l) => l.priceKind === 'paid')));
    assert.ok(dataset.observations.every((o) => o.priceKind === 'market' && /^(https:\/\/|nooki:\/\/documents\/)/.test(o.sourceUrl)));
    const h = S.priceHistory('prod-meiji-milk', dataset);
    assert.ok(h.paid.length > 10 && h.market.length > 100);
    assert.ok(h.paid.every((p) => p.kind === 'paid') && h.market.every((p) => p.kind === 'market'));
  });

  test('barcodes are valid EAN-13 (stored as GTIN-14)', () => {
    let n = 0;
    for (const p of dataset.products) for (const b of p.barcodes) {
      assert.equal(b.barcode.length, 14);
      assert.ok(isValidEan13(ean13Of(b.barcode)), `${p.id} ${b.barcode}`);
      n++;
    }
    assert.ok(n >= 30 && dataset.products.length >= 40);
  });

  test('assets: one reminder due in 9 days and one warranty ending in 21 days', () => {
    const ev = S.upcomingAssetEvents(dataset);
    assert.ok(ev.some((e) => e.kind === 'maintenance' && e.daysUntil === 9));
    assert.ok(ev.some((e) => e.kind === 'warranty_expiry' && e.daysUntil === 21));
    assert.equal(dataset.assets.length, 5);
  });

  test('selectors compute from data', () => {
    const stat = S.productStats('prod-meiji-milk', dataset)!;
    assert.ok(stat.purchaseCount > 15);
    assert.ok(stat.lowestPaid.unitPrice.perBaseUnit <= stat.averagePaidUnitPrice.perBaseUnit && stat.averagePaidUnitPrice.perBaseUnit <= stat.highestPaid.unitPrice.perBaseUnit);
    const months = S.monthlySpendByCategory(dataset);
    for (const m of months) assert.equal(cents(Object.values(m.byCategory).reduce((s, v) => s + v, 0)), cents(m.groceries));
    assert.ok(months.some((m) => m.appliances > 0));
    const total = S.spendByRetailer(dataset).reduce((s, r) => s + r.share, 0);
    assert.ok(Math.abs(total - 1) < 1e-9);
    const sav = S.potentialVsRealisedSavings(dataset);
    assert.ok(sav.potential.total >= 0 && sav.realised.total >= 0);
    assert.equal(S.reviewQueue(dataset).needsReview.length, 3);
    assert.ok(S.replenishmentEstimates(dataset).some((r) => r.status === 'due'));
    const cmp = S.retailerBasketComparison([{ productId: 'prod-pampers', quantity: 1 }, { productId: 'prod-eggs', quantity: 2 }], dataset);
    assert.ok(cmp.retailers.some((r) => r.missing.length > 0), 'a retailer without a listing is marked missing');
  });

  test('Buy Now runs over all tracked products and shortlisted appliances; verdicts vary', () => {
    const recs = recommendAll(dataset);
    assert.ok(recs.length >= 19);
    const verdicts = new Set(recs.map((r) => r.verdict));
    for (const v of ['buy_now', 'wait', 'buy_if_needed']) assert.ok(verdicts.has(v as never), v);
    for (const r of recs) assert.ok(r.limitations.some((l) => l.code === 'no_stock_data'));
  });
});

void fromCents;
