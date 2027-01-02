// The owner's own exchange rate for Johor Bahru receipts and prices (D43). Pure: integer arithmetic only.
//
// The rate is "S$1 = RM x", typed by the owner in Settings; Nooki never looks one up. It is a positive number with at
// most 4 decimals, from 1 to 10. Conversions are done in integer sen and cents: RM amount (sen) x 10,000 / (rate x
// 10,000), rounded half away from zero (scaleCents). When a whole receipt is converted, convertKeepingSum makes the
// converted parts add up to the converted total exactly, so a purchase still adds up after conversion.
import { assertCents, scaleCents, type Cents } from "./money.ts";

export const RATE_MIN = 1;
export const RATE_MAX = 10;
export const RATE_DECIMALS = 4;
const SCALE = 10_000;

/** The rate in ten-thousandths (3.3 -> 33000), or undefined when it is not a valid rate. */
export function rateUnits(rate: unknown): number | undefined {
  if (typeof rate !== "number" || !Number.isFinite(rate)) return undefined;
  if (rate < RATE_MIN || rate > RATE_MAX) return undefined;
  const scaled = rate * SCALE;
  const units = Math.round(scaled);
  if (Math.abs(scaled - units) > 1e-6) return undefined; // more than 4 decimals
  return units;
}

export function isValidRate(rate: unknown): rate is number {
  return rateUnits(rate) !== undefined;
}

/** What the owner typed after "S$1 = RM": a rate, or the problem in words. */
export function parseRateText(text: string): { ok: true; value: number } | { ok: false; message: string } {
  const t = text.trim();
  if (t === "") return { ok: false, message: "Enter how many ringgit one Singapore dollar buys, for example 3.30." };
  if (!/^\d{1,2}(?:\.\d{1,4})?$/.test(t)) return { ok: false, message: "Enter a number with at most 4 decimals, for example 3.30." };
  const value = Number(t);
  if (!isValidRate(value)) return { ok: false, message: `Enter a rate from ${RATE_MIN} to ${RATE_MAX}, for example 3.30.` };
  return { ok: true, value };
}

/** "3.30", "3.3125": at least 2 decimals, at most 4, as typed. */
export function rateText(rate: number): string {
  const units = rateUnits(rate);
  if (units === undefined) return String(rate);
  const whole = Math.floor(units / SCALE);
  let frac = String(units % SCALE).padStart(4, "0");
  while (frac.length > 2 && frac.endsWith("0")) frac = frac.slice(0, -1);
  return `${whole}.${frac}`;
}

/** RM amount in sen -> S$ in cents at the rate, half away from zero. */
export function myrToSgdCents(sen: Cents, myrPerSgd: number): Cents {
  assertCents(sen, "sen");
  const units = rateUnits(myrPerSgd);
  if (units === undefined) throw new RangeError(`invalid exchange rate: ${String(myrPerSgd)}`);
  return scaleCents(sen, SCALE, units);
}

/**
 * Convert every part of an amount that adds up (lines, adjustments, tax) so the converted parts add up exactly to
 * the converted sum: each part is rounded down, and the cents still missing go to the parts with the largest
 * remainders (first on ties). Returns one S$ amount per part, in order.
 */
export function convertKeepingSum(parts: readonly Cents[], myrPerSgd: number): Cents[] {
  const units = rateUnits(myrPerSgd);
  if (units === undefined) throw new RangeError(`invalid exchange rate: ${String(myrPerSgd)}`);
  parts.forEach((p) => assertCents(p, "part"));
  const total = parts.reduce((s, p) => s + p, 0);
  const target = scaleCents(total, SCALE, units);
  // Parts are within the money range (|p| ≤ 10^7 sen) and units ≤ 10^5, so p × 10^4 stays a safe integer.
  const floors: number[] = [];
  const rems: number[] = [];
  for (const p of parts) {
    const n = p * SCALE;
    if (!Number.isSafeInteger(n)) throw new RangeError("amount too large to convert");
    const q = Math.floor(n / units);
    floors.push(q);
    rems.push(n - q * units);
  }
  let missing = target - floors.reduce((s, q) => s + q, 0);
  // Σ floors ≤ the exact sum, and target is the exact sum rounded, so 0 ≤ missing ≤ parts.length.
  const order = parts.map((_, i) => i).sort((a, b) => rems[b] - rems[a] || a - b);
  const out = [...floors];
  for (const i of order) {
    if (missing <= 0) break;
    out[i] += 1;
    missing -= 1;
  }
  return out.map((c) => (c === 0 ? 0 : c));
}
