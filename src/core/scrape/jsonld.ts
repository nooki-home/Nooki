import { numberToCents, parseCents, isWithinMoneyLimit } from "../money.ts";
import { ScrapeError } from "./types.ts";
import type { Availability } from "./types.ts";

export interface JsonLdProduct {
  name: string;
  priceCents: number;
  availability: Availability;
}

const SCRIPT_RE = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

/** First balanced {...} or [...] value at the start of text, or null. Handles strings and escapes. */
function balancedPrefix(text: string): string | null {
  const open = text[0];
  if (open !== "{" && open !== "[") return null;
  let depth = 0;
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return text.slice(0, i + 1);
    }
  }
  return null;
}

/** Parse one JSON-LD block. FairPrice ships a stray closing brace, so fall back to the first balanced value. */
function parseBlock(raw: string): unknown | undefined {
  const text = raw.trim();
  try {
    return JSON.parse(text);
  } catch {
    const prefix = balancedPrefix(text);
    if (prefix === null) return undefined;
    try {
      return JSON.parse(prefix);
    } catch {
      return undefined;
    }
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasType(node: Record<string, unknown>, type: string): boolean {
  const t = node["@type"];
  return t === type || (Array.isArray(t) && t.includes(type));
}

function findProducts(node: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 6) return;
  if (Array.isArray(node)) {
    for (const n of node) findProducts(n, out, depth + 1);
  } else if (isRecord(node)) {
    if (hasType(node, "Product")) out.push(node);
    else if (Array.isArray(node["@graph"])) findProducts(node["@graph"], out, depth + 1);
  }
}

function priceToCents(v: unknown): number {
  let cents: number;
  try {
    if (typeof v === "string") cents = parseCents(v);
    else if (typeof v === "number") cents = numberToCents(v);
    else throw new TypeError("not a price");
  } catch {
    throw new ScrapeError("invalid_price", `unparseable price: ${JSON.stringify(v)}`);
  }
  if (cents <= 0 || !isWithinMoneyLimit(cents)) throw new ScrapeError("invalid_price", `price out of range: ${cents}`);
  return cents;
}

export function mapAvailability(v: unknown): Availability {
  if (typeof v !== "string") return "unknown";
  const last = v.trim().split("/").pop()?.toLowerCase() ?? "";
  switch (last) {
    case "instock":
    case "onlineonly":
    case "instoreonly":
      return "in_stock";
    case "limitedavailability":
      return "low_stock";
    case "outofstock":
    case "soldout":
    case "discontinued":
      return "out_of_stock";
    default:
      return "unknown";
  }
}

function offerPrices(offer: Record<string, unknown>): number[] {
  if (hasType(offer, "AggregateOffer")) {
    const low = offer.lowPrice ?? offer.price;
    const lowC = priceToCents(low);
    if (offer.highPrice !== undefined && priceToCents(offer.highPrice) !== lowC) {
      throw new ScrapeError("ambiguous_price", "AggregateOffer has a price range");
    }
    return [lowC];
  }
  const cur = offer.priceCurrency;
  if (cur !== undefined && cur !== "SGD") throw new ScrapeError("invalid_price", `unsupported currency: ${String(cur)}`);
  let price = offer.price;
  if (price === undefined && isRecord(offer.priceSpecification)) price = offer.priceSpecification.price;
  return [priceToCents(price)];
}

/**
 * Read a schema.org Product/Offer from the page's JSON-LD blocks.
 * Throws ScrapeError("no_product_data") when there is no Product at all (caller may try another source),
 * and invalid_price / ambiguous_price when the Product is there but its price cannot be trusted.
 */
export function parseJsonLdProduct(html: string): JsonLdProduct {
  const products: Record<string, unknown>[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const data = parseBlock(m[1]);
    if (data !== undefined) findProducts(data, products);
  }
  const product = products[0];
  if (!product) throw new ScrapeError("no_product_data", "no JSON-LD Product found");
  const name = typeof product.name === "string" ? product.name.trim() : "";
  if (!name) throw new ScrapeError("malformed_data", "JSON-LD Product has no name");

  const rawOffers = product.offers;
  const offers = (Array.isArray(rawOffers) ? rawOffers : [rawOffers]).filter(isRecord);
  if (offers.length === 0) throw new ScrapeError("invalid_price", "JSON-LD Product has no Offer");
  const prices = new Set(offers.flatMap(offerPrices));
  if (prices.size !== 1) throw new ScrapeError("ambiguous_price", "Offers disagree on price");
  const [priceCents] = prices;
  const availability = offers.length === 1 ? mapAvailability(offers[0].availability) : "unknown";
  return { name, priceCents, availability };
}
