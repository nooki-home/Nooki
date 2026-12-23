// Receipt-level adjustments spread over purchase lines (architecture §4 step 9): pro-rata in integer
// cents, the remainder to the largest line, so the allocations always sum exactly to the total.
import { assertCents } from "../money.ts";
import type { Cents, LineCents } from "./types.ts";

/**
 * Split `total` cents over `weights` (≥ 0 integers) pro rata. Each share is truncated toward zero and the
 * remainder goes to the largest weight (first on ties). If every weight is 0, everything goes to the first.
 * Σ result === total, always. Throws when there is something to allocate but nowhere to put it.
 */
export function allocateCents(total: Cents, weights: readonly number[]): Cents[] {
  assertCents(total, "total");
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) throw new RangeError(`weights must be non-negative integers, got ${w}`);
  }
  if (weights.length === 0) {
    if (total !== 0) throw new RangeError("cannot allocate a non-zero amount over no lines");
    return [];
  }
  const out = weights.map(() => 0);
  if (total === 0) return out;
  const sum = weights.reduce((a, b) => a + b, 0);
  let big = 0;
  weights.forEach((w, i) => {
    if (w > weights[big]) big = i;
  });
  if (sum === 0) {
    out[big] = total;
    return out;
  }
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  let given = 0;
  weights.forEach((w, i) => {
    // BigInt keeps abs × w exact even for large receipts.
    const share = Number((BigInt(abs) * BigInt(w)) / BigInt(sum));
    out[i] = sign * share;
    given += share;
  });
  out[big] += sign * (abs - given);
  return out.map((c) => (c === 0 ? 0 : c));
}

/**
 * Allocation of the adjustments total over receipt lines. Weights are the product lines' net totals
 * (receipt-level vouchers are for goods); if no product line has a positive total, every line with a
 * positive total is used; failing that, the first line takes it all.
 */
export function allocateAdjustments(lines: readonly LineCents[], adjustmentsTotal: Cents): Cents[] {
  const pos = (l: LineCents) => Math.max(0, l.lineTotal);
  let weights = lines.map((l) => (l.kind === "product" ? pos(l) : 0));
  if (weights.every((w) => w === 0)) weights = lines.map(pos);
  return allocateCents(adjustmentsTotal, weights);
}
