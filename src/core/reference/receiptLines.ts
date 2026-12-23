// Non-product receipt lines recognised by code (architecture §4 step 4: "bag charge etc. → kind: fee").
// Classification is deterministic: the model's isNonProduct flag alone never turns a line into a fee.
import type { LineKind } from "../domain/types.ts";

/** Patterns run on lower-case text with runs of non-alphanumerics collapsed to one space. */
export const FEE_PATTERNS: readonly RegExp[] = Object.freeze([
  /\b(carrier |plastic |paper )?bags? (charge|fee)\b/,
  /\bdelivery (fee|charge)\b/,
  /\bservice (fee|charge)\b/,
  /\bpacking (fee|charge)\b/,
  /\bsmall order (fee|charge)\b/,
  /\bpick ?up (fee|charge)\b/,
]);

export const DEPOSIT_PATTERNS: readonly RegExp[] = Object.freeze([/\b(bottle |container )?deposit\b/]);

function simplify(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Kind of an extracted line. Fee or deposit only when the printed text matches a pattern above;
 * otherwise a line the model calls non-product becomes `other` (which R4 does not accept), and
 * everything else is `product`.
 */
export function classifyLineKind(texts: ReadonlyArray<string | null | undefined>, modelSaysNonProduct: boolean): LineKind {
  const t = texts.filter((x): x is string => typeof x === "string").map(simplify).join(" | ");
  if (FEE_PATTERNS.some((re) => re.test(t))) return "fee";
  if (DEPOSIT_PATTERNS.some((re) => re.test(t))) return "deposit";
  return modelSaysNonProduct ? "other" : "product";
}
