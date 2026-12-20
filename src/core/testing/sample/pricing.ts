/**
 * Deterministic retailer price model. The SAME function drives (a) what the household paid on
 * receipts and (b) what scrapers observed, so paid and market prices are mutually consistent
 * while remaining separate record types.
 */
import type { IsoDate, PromoType } from '../../domain/types.ts';
import { addDays, daysBetween, rnd, HISTORY_START } from '../../domain/helpers.ts';
import type { GroceryDef } from './catalogue.ts';

export interface RetailerPricing {
  factor: number;
  program?: string;
}
export const RETAILER_PRICING: Record<string, RetailerPricing> = {
  fairprice: { factor: 1.0, program: 'FairPrice Plus!' },
  'sheng-siong': { factor: 0.97 },
  'cold-storage': { factor: 1.1, program: 'yuu Rewards' },
  giant: { factor: 1.01, program: 'yuu Rewards' },
  redmart: { factor: 1.04, program: 'RedMart Plus' },
};

export interface PromoPlan {
  type: PromoType;
  descriptionRaw: string;
  minQty?: number;
  /** multi_buy: total for minQty packs; otherwise per pack. */
  promoPriceCents: number;
  percentOff?: number;
  membershipProgram?: string;
  validFrom: IsoDate;
  validTo: IsoDate;
}

const roundTo = (n: number, step: number): number => Math.round(n / step) * step;
const floorTo = (n: number, step: number): number => Math.floor(n / step) * step;
const money = (cents: number): string => (cents / 100).toFixed(2);

export function shelfCentsOn(def: GroceryDef, slug: string, date: IsoDate): number {
  const t = Math.max(0, daysBetween(HISTORY_START, date));
  const jitter = 1 + (rnd(`jit|${def.key}|${slug}`) - 0.5) * 0.06;
  const raw = def.price * RETAILER_PRICING[slug].factor * jitter * (1 + (def.drift * t) / 182) * 100;
  return Math.max(5, roundTo(raw, 5));
}

/** Promo weeks run Thursday to Wednesday (2026-05-21 is a Thursday). */
export function promoWeek(date: IsoDate): { index: number; from: IsoDate; to: IsoDate } {
  const off = daysBetween('2026-05-21', date);
  const index = Math.floor(off / 7);
  const from = addDays('2026-05-21', index * 7);
  return { index, from, to: addDays(from, 6) };
}

/** Hand-placed offers so the prototype tells a few clear stories on "today". */
function forcedPromo(def: GroceryDef, slug: string, date: IsoDate): PromoPlan | undefined | null {
  const w = promoWeek(date);
  const cur = w.from === '2026-11-12';
  const shelf = shelfCentsOn(def, slug, w.from);
  const k = `${def.key}@${slug}`;
  if (cur && k === 'meiji-milk@cold-storage') {
    return { type: 'multi_buy', minQty: 2, promoPriceCents: 640, descriptionRaw: '2 for S$6.40', validFrom: '2026-11-12', validTo: '2026-11-19' };
  }
  if (cur && k === 'rice-umbrella@fairprice') {
    const p = floorTo(shelf * 0.84, 5);
    return { type: 'percent_off', percentOff: 16, promoPriceCents: p, descriptionRaw: 'Save 16%', validFrom: '2026-11-12', validTo: '2026-11-25' };
  }
  if (cur && k === 'pampers@giant') {
    const p = floorTo(shelf * 0.86, 5);
    return { type: 'member_price', membershipProgram: 'yuu Rewards', promoPriceCents: p, descriptionRaw: `yuu Rewards member price S$${money(p)}`, validFrom: '2026-11-12', validTo: '2026-11-18' };
  }
  if (cur && k === 'pampers@redmart') {
    const p = floorTo(shelf * 0.82, 5);
    return { type: 'member_price', membershipProgram: 'RedMart Plus', promoPriceCents: p, descriptionRaw: `RedMart Plus member price S$${money(p)}`, validFrom: '2026-11-12', validTo: '2026-11-23' };
  }
  if (cur && (k === 'eggs@fairprice' || k === 'eggs@sheng-siong' || k === 'eggs@giant' || k === 'chicken-breast@fairprice' || k === 'indomie@fairprice')) return null; // explicitly no promo
  return undefined;
}

export function promoOn(def: GroceryDef, slug: string, date: IsoDate): PromoPlan | undefined {
  const forced = forcedPromo(def, slug, date);
  if (forced === null) return undefined;
  if (forced) return forced;
  const w = promoWeek(date);
  const base = `${def.key}|${slug}|${w.index}`;
  if (rnd(`promo|${base}`) > 0.13) return undefined;
  const shelf = shelfCentsOn(def, slug, w.from);
  const roll = rnd(`kind|${base}`);
  const program = RETAILER_PRICING[slug].program;
  let plan: PromoPlan;
  if (def.variable || roll < 0.4) {
    const pct = [10, 15, 20, 25][Math.floor(rnd(`pct|${base}`) * 4)];
    const p = floorTo(shelf * (1 - pct / 100), 5);
    plan = { type: 'percent_off', percentOff: pct, promoPriceCents: p, descriptionRaw: `Save ${pct}%`, validFrom: w.from, validTo: w.to };
  } else if (roll < 0.72) {
    const total = floorTo(2 * shelf * (0.86 + rnd(`mb|${base}`) * 0.06), 10);
    plan = { type: 'multi_buy', minQty: 2, promoPriceCents: total, descriptionRaw: `2 for S$${money(total)}`, validFrom: w.from, validTo: w.to };
  } else if (program) {
    const p = floorTo(shelf * (0.86 + rnd(`mp|${base}`) * 0.06), 5);
    const label = program === 'yuu Rewards' ? 'yuu Rewards member price' : `${program} members`;
    plan = { type: 'member_price', membershipProgram: program, promoPriceCents: p, descriptionRaw: `${label} S$${money(p)}`, validFrom: w.from, validTo: w.to };
  } else {
    const p = floorTo(shelf * 0.88, 5);
    plan = { type: 'percent_off', percentOff: 12, promoPriceCents: p, descriptionRaw: 'Save 12%', validFrom: w.from, validTo: w.to };
  }
  if (plan.type !== 'multi_buy' && plan.promoPriceCents >= shelf) return undefined;
  if (plan.type === 'multi_buy' && plan.promoPriceCents >= 2 * shelf) return undefined;
  return plan;
}
