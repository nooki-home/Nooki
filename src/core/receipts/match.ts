// R4 matching (architecture §4 step 6), in this order:
//   1. barcode → barcodes/ index (exact)
//   2. alias exact on (retailer, normalised text) → aliases/ (exact)
//   3. token similarity ≥ 0.85 → suggestion only (never sets productId)
//   4. else none. No LLM product suggestions in v1.
import type { Id, Identification, LineKind, ProductMatchSuggestion } from "../domain/types.ts";
import { FUZZY_SUGGESTION_MIN, MAX_SUGGESTIONS } from "./rules.ts";
import { normaliseLineText, tokenSimilarity } from "./text.ts";
import type { MatchContext } from "./types.ts";

export interface MatchableLine {
  kind: LineKind;
  /** GTIN-14 (already normalised and check-digit verified), if printed. */
  barcode?: string;
  rawText: string;
  description: string;
}

export interface MatchResult {
  productId?: Id;
  identification?: Identification;
  suggestions: ProductMatchSuggestion[];
}

const EXACT = (source: Identification["source"]): Identification => ({ source, confidence: 1, matchType: "exact" });

export function matchLine(line: MatchableLine, ctx: MatchContext): MatchResult {
  if (line.kind !== "product") return { suggestions: [] };

  if (line.barcode) {
    const pid = ctx.barcodes.get(line.barcode);
    if (pid && ctx.knownProductIds.has(pid)) return { productId: pid, identification: EXACT("barcode_cache"), suggestions: [] };
  }

  const texts = [...new Set([normaliseLineText(line.rawText), normaliseLineText(line.description)])].filter((t) => t !== "");
  if (ctx.retailerId) {
    for (const t of texts) {
      const hits = ctx.aliases.filter(
        (a) => a.retailerId === ctx.retailerId && a.matchType === "exact" && normaliseLineText(a.normalisedText) === t &&
          ctx.knownProductIds.has(a.productId),
      );
      const ids = new Set(hits.map((h) => h.productId));
      // Two aliases pointing at different products for the same text: not exact, leave it to review.
      if (ids.size === 1) return { productId: hits[0].productId, identification: EXACT("receipt_alias"), suggestions: [] };
    }
  }

  const best = new Map<Id, number>();
  const consider = (productId: Id, text: string) => {
    if (!ctx.knownProductIds.has(productId)) return;
    for (const t of texts) {
      const s = tokenSimilarity(t, text);
      if (s >= FUZZY_SUGGESTION_MIN && s > (best.get(productId) ?? 0)) best.set(productId, s);
    }
  };
  for (const a of ctx.aliases) if (!ctx.retailerId || a.retailerId === ctx.retailerId) consider(a.productId, a.normalisedText);
  for (const p of ctx.productNames ?? []) consider(p.productId, p.text);
  const suggestions = [...best.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_SUGGESTIONS)
    .map(([productId, s]): ProductMatchSuggestion => ({
      productId,
      matchType: "exact",
      source: "receipt_fuzzy",
      confidence: Math.round(s * 1000) / 1000,
    }));
  return { suggestions };
}
