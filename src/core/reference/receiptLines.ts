// Non-product receipt lines recognised by code (architecture §4 step 4: "bag charge etc. → kind: fee").
// Classification is deterministic: the model's isNonProduct flag alone never turns a line into a fee.
// Fee and deposit lines skip R4 (they are not products), so the match is strict: every text the model
// gave for the line (rawText and description) must, on its own, be just a fee/deposit phrase (numbers
// such as a printed amount or quantity aside). "WAGYU BEEF" with description "Bag charge", or
// "SALMON SERVICE CHARGE", stays a product line and must match a known product.
import type { LineKind } from "../domain/types.ts";

export interface NonProductPattern {
  re: RegExp;
  /** Largest amount (cents, net of discounts) such a line can plausibly be; above it the line is `other`. */
  maxCents: number;
}

/** Whole-text patterns, run on lower-case text with runs of non-alphanumerics collapsed to one space. */
export const FEE_PATTERNS: readonly NonProductPattern[] = Object.freeze([
  { re: /^(?:(?:carrier|plastic|paper) )?bags? (?:charge|fee)$/, maxCents: 100 },
  { re: /^delivery (?:fee|charge)$/, maxCents: 2000 },
  { re: /^service (?:fee|charge)$/, maxCents: 2000 },
  { re: /^packing (?:fee|charge)$/, maxCents: 500 },
  { re: /^small order (?:fee|charge)$/, maxCents: 1000 },
  { re: /^pick ?up (?:fee|charge)$/, maxCents: 1000 },
]);

export const DEPOSIT_PATTERNS: readonly NonProductPattern[] = Object.freeze([{ re: /^(?:(?:bottle|container) )?deposit$/, maxCents: 500 }]);

/** Lower case, NFKC, non-alphanumerics → one space, purely numeric tokens (amounts, quantities) and "x"/"@" dropped. */
function simplify(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((t) => t !== "" && !/^\d+$/.test(t) && t !== "x")
    .join(" ");
}

/** Every text matches a pattern, and the amount (when known) is within the cap of every matching pattern. */
function allMatch(texts: readonly string[], patterns: readonly NonProductPattern[], amountCents: number | undefined): boolean {
  if (texts.length === 0) return false;
  return texts.every((t) => {
    const hits = patterns.filter((p) => p.re.test(t));
    return hits.length > 0 && (amountCents === undefined || hits.every((p) => amountCents <= p.maxCents));
  });
}

/**
 * Kind of an extracted line. Fee or deposit only when every non-empty text of the line is a phrase above
 * and the amount is within that phrase's cap (a "bag charge" of S$50 is not a bag charge); otherwise a line
 * the model calls non-product, or a fee-worded line over its cap, becomes `other` (which R4 does not accept),
 * and everything else is `product`. `amountCents` is the line's net amount; pass it whenever it is known.
 */
export function classifyLineKind(
  texts: ReadonlyArray<string | null | undefined>,
  modelSaysNonProduct: boolean,
  amountCents?: number,
): LineKind {
  const t = texts.filter((x): x is string => typeof x === "string").map(simplify).filter((x) => x !== "");
  if (allMatch(t, FEE_PATTERNS, amountCents)) return "fee";
  if (allMatch(t, DEPOSIT_PATTERNS, amountCents)) return "deposit";
  if (allMatch(t, FEE_PATTERNS, undefined) || allMatch(t, DEPOSIT_PATTERNS, undefined)) return "other"; // over its cap
  return modelSaysNonProduct ? "other" : "product";
}
