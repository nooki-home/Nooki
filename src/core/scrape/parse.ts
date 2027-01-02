import { isChallenge } from "./challenge.ts";
import { parseJsonLdProduct } from "./jsonld.ts";
import { parseNextDataProduct } from "./nextdata.ts";
import { parseColdStorageProduct } from "./rsc.ts";
import { parseShopifyProduct } from "./shopify.ts";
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

function parseColdStorage(html: string, url: string): ParsedOffer {
  const p = parseColdStorageProduct(html, url);
  // Shelf price; the lower promo price and the multi-buy note are promotions (coldStoragePromotions), not the shelf.
  return { name: p.name, priceCents: p.priceCents, currency: "SGD", packText: extractPackText(p.name), availability: p.availability, source: "flight-data" };
}

function parseJaya(html: string, url: string): ParsedOffer {
  const p = parseShopifyProduct(html, url);
  return { name: p.name, priceCents: p.priceCents, currency: "MYR", packText: extractPackText(p.name), availability: "unknown", source: "shopify-meta" };
}

/**
 * Parse one product page. Pure. Cold Storage and Jaya Grocer need the page URL (the product is picked by its slug
 * or handle); without it they throw no_product_data. Returns 'challenge' for bot-protection pages (HTTP 403 or known markers),
 * 'not_found' for HTTP 404/410, a ParsedOffer, or throws ScrapeError (never a guessed price).
 */
export function parseStorePage(store: StoreId, html: string, status?: number, url?: string): ParseResult {
  if (isChallenge(html, status)) return "challenge";
  if (status === 404 || status === 410) return "not_found";
  switch (store) {
    case "fairprice":
      return parseFairPrice(html);
    case "redmart":
    case "shengsiong":
      return parseJsonLdOnly(html);
    case "coldstorage":
      if (url === undefined) throw new ScrapeError("no_product_data", "Cold Storage pages are read by URL slug");
      return parseColdStorage(html, url);
    case "jayagrocer":
      if (url === undefined) throw new ScrapeError("no_product_data", "Jaya Grocer pages are read by URL handle");
      return parseJaya(html, url);
  }
}
