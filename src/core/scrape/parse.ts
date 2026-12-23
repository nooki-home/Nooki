import { isChallenge } from "./challenge.ts";
import { parseJsonLdProduct } from "./jsonld.ts";
import { parseNextDataProduct } from "./nextdata.ts";
import { ScrapeError } from "./types.ts";
import type { ParseResult, ParsedOffer, StoreId } from "./types.ts";

const PACK_RE = /(?:\b\d+\s*[x×]\s*)?\b\d+(?:\.\d+)?\s*(?:kg|g|ml|l|lt|ltr|litres?|liters?|pcs|pc|sheets|rolls|s)\b(?:\s*[x×]\s*\d+\b)?/i;

/**
 * Every pack token in a product name. More than one ("1L Twin Pack (2 x 1L)", "100g + 50g Free") means the
 * pack is ambiguous: the caller quarantines instead of guessing which one the price is for.
 */
export function packTokens(name: string): string[] {
  const g = new RegExp(PACK_RE.source, "gi");
  return [...name.matchAll(g)].map((m) => m[0].trim());
}

/** Pack text found inside a product name ("... 2 x 500g"), or null. */
export function extractPackText(name: string): string | null {
  const m = PACK_RE.exec(name);
  return m ? m[0].trim() : null;
}

function tryNextData(html: string) {
  try {
    return parseNextDataProduct(html);
  } catch {
    return null;
  }
}

function parseFairPrice(html: string): ParsedOffer {
  const next = tryNextData(html);
  let ld;
  try {
    ld = parseJsonLdProduct(html);
  } catch (e) {
    if (!(e instanceof ScrapeError) || e.code !== "no_product_data") throw e;
    ld = null;
  }
  if (ld) {
    if (next && next.priceCents !== ld.priceCents) {
      throw new ScrapeError("ambiguous_price", "JSON-LD and __NEXT_DATA__ disagree on price");
    }
    return {
      name: ld.name,
      priceCents: ld.priceCents,
      currency: "SGD",
      packText: extractPackText(ld.name) ?? next?.displayUnit ?? null,
      availability: ld.availability,
      source: "json-ld",
    };
  }
  const n = parseNextDataProduct(html); // throws no_product_data / malformed_data / invalid_price
  return {
    name: n.name,
    priceCents: n.priceCents,
    currency: "SGD",
    packText: n.displayUnit ?? extractPackText(n.name),
    availability: n.availability,
    source: "next-data",
  };
}

function parseJsonLdOnly(html: string): ParsedOffer {
  const ld = parseJsonLdProduct(html);
  return {
    name: ld.name,
    priceCents: ld.priceCents,
    currency: "SGD",
    packText: extractPackText(ld.name),
    availability: ld.availability,
    source: "json-ld",
  };
}

/**
 * Parse one product page. Pure. Returns 'challenge' for bot-protection pages (HTTP 403 or known markers),
 * 'not_found' for HTTP 404/410, a ParsedOffer, or throws ScrapeError (never a guessed price).
 */
export function parseStorePage(store: StoreId, html: string, status?: number): ParseResult {
  if (isChallenge(html, status)) return "challenge";
  if (status === 404 || status === 410) return "not_found";
  switch (store) {
    case "fairprice":
      return parseFairPrice(html);
    case "redmart":
    case "shengsiong":
      return parseJsonLdOnly(html);
  }
}
