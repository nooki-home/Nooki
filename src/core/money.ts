// Money as integer cents (docs/data-contract.md C6). JSON holds SGD with 2 decimals (12.35);
// every sum is done here in integer cents. Floats are rejected, never silently rounded.

export type Cents = number;

/** Contract validation limit: S$100,000. */
export const MAX_MONEY_CENTS = 100_000 * 100;

export function isCents(n: unknown): n is Cents {
  return typeof n === "number" && Number.isSafeInteger(n);
}

export function assertCents(n: unknown, what = "cents"): asserts n is Cents {
  if (!isCents(n)) throw new TypeError(`${what} must be a safe integer, got ${String(n)}`);
}

/** True when the amount is within the contract's S$100,000 bound (either sign). */
export function isWithinMoneyLimit(cents: Cents): boolean {
  return isCents(cents) && Math.abs(cents) <= MAX_MONEY_CENTS;
}

const DECIMAL_RE = /^(-)?(?:S?\$)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/** Parse "3.65", "3", "3.6", "-1.20", "S$1,234.50" into cents. Rejects 3+ decimals, exponents, junk. */
export function parseCents(text: string): Cents {
  const m = DECIMAL_RE.exec(text.trim());
  if (!m) throw new TypeError(`invalid money amount: ${JSON.stringify(text)}`);
  const whole = Number(m[2].replace(/,/g, ""));
  const frac = Number((m[3] ?? "").padEnd(2, "0"));
  const cents = whole * 100 + frac;
  if (!Number.isSafeInteger(cents)) throw new RangeError(`money amount too large: ${text}`);
  return m[1] ? (cents === 0 ? 0 : -cents) : cents;
}

/** Convert a JSON money number (12.35) to cents; rejects values with more than 2 decimals or non-finite. */
export function numberToCents(n: number): Cents {
  if (typeof n !== "number" || !Number.isFinite(n)) throw new TypeError(`invalid money number: ${String(n)}`);
  const scaled = n * 100;
  const cents = Math.round(scaled);
  // Absolute tolerance (G2 M4): a relative one grew with the amount, so 6000.004 was silently rounded to 6000.00.
  // Float noise in a 2-dp amount within the money range is far below 1e-6 of a cent.
  if (Math.abs(scaled - cents) > 1e-6 || !Number.isSafeInteger(cents)) {
    throw new TypeError(`money must have at most 2 decimals: ${n}`);
  }
  return cents === 0 ? 0 : cents;
}

/** Cents to the JSON number written in files (1235 -> 12.35). */
export function centsToNumber(cents: Cents): number {
  assertCents(cents);
  return cents / 100;
}

/** Plain decimal string "3.65" / "-0.05" (no symbol, no separators). */
export function centsToDecimalString(cents: Cents): string {
  assertCents(cents);
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return neg ? `-${s}` : s;
}

/** Display: 365 -> "S$3.65", 123456789 -> "S$1,234,567.89", -5 -> "-S$0.05". */
export function formatCents(cents: Cents): string {
  assertCents(cents);
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const s = `S$${whole}.${String(abs % 100).padStart(2, "0")}`;
  return neg ? `-${s}` : s;
}

/** Overflow-checked sum of cents. */
export function addCents(...amounts: Cents[]): Cents {
  let total = 0;
  for (const a of amounts) {
    assertCents(a);
    total += a;
    if (!Number.isSafeInteger(total)) throw new RangeError("money sum overflow");
  }
  return total === 0 ? 0 : total;
}

export function subCents(a: Cents, b: Cents): Cents {
  assertCents(a);
  assertCents(b);
  const r = a - b;
  if (!Number.isSafeInteger(r)) throw new RangeError("money difference overflow");
  return r === 0 ? 0 : r;
}

/** Multiply cents by a whole quantity (e.g. 3 packs). Non-integer quantities are rejected; use scaleCents. */
export function mulCents(cents: Cents, qty: number): Cents {
  assertCents(cents);
  if (!Number.isSafeInteger(qty)) throw new TypeError(`quantity must be a safe integer, got ${String(qty)}`);
  const r = cents * qty;
  if (!Number.isSafeInteger(r)) throw new RangeError("money product overflow");
  return r === 0 ? 0 : r;
}

/**
 * cents * numerator / denominator, rounded half away from zero (integer inputs only).
 * For percentages: scaleCents(c, 7, 100). For weighed items: scaleCents(perKg, grams, 1000).
 */
export function scaleCents(cents: Cents, numerator: number, denominator: number): Cents {
  assertCents(cents);
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) {
    throw new TypeError("numerator and denominator must be safe integers, denominator non-zero");
  }
  const sign = (cents < 0 ? -1 : 1) * (numerator < 0 ? -1 : 1) * (denominator < 0 ? -1 : 1);
  const num = Math.abs(cents) * Math.abs(numerator);
  const den = Math.abs(denominator);
  if (!Number.isSafeInteger(num)) throw new RangeError("money product overflow");
  const q = Math.floor(num / den);
  const rem = num - q * den;
  const rounded = rem * 2 >= den ? q + 1 : q;
  return rounded === 0 ? 0 : sign * rounded;
}
