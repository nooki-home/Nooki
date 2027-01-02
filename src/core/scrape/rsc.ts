// Cold Storage product pages (D43). The site is a Next.js app router page with no JSON-LD and no __NEXT_DATA__:
// the product is in the React Server Components flight data, the `self.__next_f.push([1, "..."])` scripts. Pure.
//
// The pushes are joined into one text of rows. A row is `<id>:<json>\n`, except a text row, `<id>:T<hex>,<text>`,
// whose length is the hex count of UTF-8 BYTES and which has no newline after it; so rows are read by byte
// length, never by splitting on newlines. Other products (related, "you may also like") are in the same data, so
// the page's product is the one object whose "slug" equals the URL's slug. Two such objects that disagree on price
// make the page ambiguous; no price is ever guessed.
import { numberToCents, isWithinMoneyLimit } from "../money.ts";
import { ScrapeError } from "./types.ts";
import type { Availability } from "./types.ts";

const PUSH_RE = /self\.__next_f\.push\((\[[\s\S]*?\])\)\s*;?\s*<\/script>/g;
const MAX_DEPTH = 80;

/** The joined flight text from every `self.__next_f.push([1, "..."])` script on the page. */
export function flightText(html: string): string {
  let text = "";
  for (const m of html.matchAll(PUSH_RE)) {
    let a: unknown;
    try {
      a = JSON.parse(m[1]);
    } catch {
      throw new ScrapeError("malformed_data", "a flight data script is not valid JSON");
    }
    if (Array.isArray(a) && a[0] === 1 && typeof a[1] === "string") text += a[1];
  }
  return text;
}

export interface FlightRow {
  id: string;
  /** "T" for a text row; undefined for a JSON (or other) row. */
  kind?: "T";
  body: string;
}

/** Split flight text into rows, using byte lengths for text rows. */
export function flightRows(text: string): FlightRow[] {
  const bytes = new TextEncoder().encode(text);
  const dec = new TextDecoder();
  const rows: FlightRow[] = [];
  let i = 0;
  while (i < bytes.length) {
    let j = i;
    while (j < bytes.length && bytes[j] !== 0x3a /* : */ && bytes[j] !== 0x0a) j++;
    if (j >= bytes.length) break;
    if (bytes[j] === 0x0a) { i = j + 1; continue; } // a line with no id: skip it
    const id = dec.decode(bytes.subarray(i, j));
    i = j + 1;
    if (bytes[i] === 0x54 /* T */) {
      let k = i + 1;
      while (k < bytes.length && bytes[k] !== 0x2c /* , */) k++;
      const hex = dec.decode(bytes.subarray(i + 1, k));
      const len = /^[0-9a-f]{1,8}$/i.test(hex) ? parseInt(hex, 16) : NaN;
      if (!Number.isFinite(len) || k + 1 + len > bytes.length) throw new ScrapeError("malformed_data", "a flight text row has a bad length");
      rows.push({ id, kind: "T", body: dec.decode(bytes.subarray(k + 1, k + 1 + len)) });
      i = k + 1 + len;
      continue;
    }
    let k = i;
    while (k < bytes.length && bytes[k] !== 0x0a) k++;
    rows.push({ id, body: dec.decode(bytes.subarray(i, k)) });
    i = k + 1;
  }
  return rows;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Every object in the flight data whose "slug" is `slug` and that carries a "price". */
export function flightProducts(html: string, slug: string): Record<string, unknown>[] {
  const hits: Record<string, unknown>[] = [];
  const walk = (v: unknown, d: number): void => {
    if (d > MAX_DEPTH) return;
    if (Array.isArray(v)) for (const x of v) walk(x, d + 1);
    else if (isRecord(v)) {
      if (v.slug === slug && "price" in v) hits.push(v);
      for (const x of Object.values(v)) walk(x, d + 1);
    }
  };
  for (const r of flightRows(flightText(html))) {
    if (r.kind === "T" || !/^[[{]/.test(r.body)) continue;
    let v: unknown;
    try {
      v = JSON.parse(r.body);
    } catch {
      continue; // a row this parser does not read; the product rows are plain JSON
    }
    walk(v, 0);
  }
  return hits;
}

/** The slug of a Cold Storage product URL (/product/<slug>), or undefined. */
export function coldStorageSlug(url: string): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  const m = /^\/product\/([^/]+)\/?$/.exec(u.pathname);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return undefined;
  }
}

export interface ColdStorageProduct {
  name: string;
  priceCents: number;
  /** The lower price when the page shows one (promoPrice below price); else undefined. */
  promoCents?: number;
  /** The store's own offer note, e.g. "Any 2 @ $10.90": a promotion, never folded into the price. */
  offerNote?: string;
  availability: Availability;
}

function priceCents(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new ScrapeError("invalid_price", `${what} is not a positive number`);
  let c: number;
  try {
    c = numberToCents(v);
  } catch {
    throw new ScrapeError("invalid_price", `${what} has more than 2 decimals`);
  }
  if (!isWithinMoneyLimit(c)) throw new ScrapeError("invalid_price", `${what} out of range`);
  return c;
}

function stock(v: unknown): Availability {
  if (typeof v !== "string") return "unknown";
  const s = v.trim().toLowerCase();
  if (s === "in stock") return "in_stock";
  if (s === "low stock" || s === "limited stock") return "low_stock";
  if (s === "out of stock" || s === "sold out") return "out_of_stock";
  return "unknown";
}

/** The page's own product, matched by the URL's slug. Throws ScrapeError, never guesses. */
export function parseColdStorageProduct(html: string, url: string): ColdStorageProduct {
  const slug = coldStorageSlug(url);
  if (slug === undefined) throw new ScrapeError("no_product_data", "not a Cold Storage product URL");
  const hits = flightProducts(html, slug);
  if (hits.length === 0) throw new ScrapeError("no_product_data", "no product with this page's slug in the flight data");
  const read = hits.map((h) => {
    const name = typeof h.name === "string" ? h.name.replace(/\s+/g, " ").trim() : "";
    if (!name) throw new ScrapeError("malformed_data", "product has no name");
    const price = priceCents(h.price, "price");
    const promo = h.promoPrice === null || h.promoPrice === undefined ? undefined : priceCents(h.promoPrice, "promoPrice");
    const note = typeof h.discountLabel === "string" && h.discountLabel.trim() !== "" ? h.discountLabel.replace(/\s+/g, " ").trim().slice(0, 200) : undefined;
    return { name, priceCents: price, promoCents: promo !== undefined && promo < price ? promo : undefined, offerNote: note, availability: stock(h.inventoryStatus) };
  });
  const first = read[0];
  if (read.some((r) => r.priceCents !== first.priceCents || r.promoCents !== first.promoCents)) {
    throw new ScrapeError("ambiguous_price", "the page lists its product twice with different prices");
  }
  return {
    name: first.name,
    priceCents: first.priceCents,
    ...(first.promoCents !== undefined && { promoCents: first.promoCents }),
    ...(first.offerNote !== undefined && { offerNote: first.offerNote }),
    availability: first.availability,
  };
}

/** "Any 2 @ $10.90" → 2 for S$10.90; undefined for a note in another form. */
export function multiBuyOf(note: string): { minQty: number; promoPrice: number } | undefined {
  const m = /^\s*(?:any\s+)?(\d{1,2})\s*(?:@|for)\s*(?:S?\$)\s*(\d{1,5}(?:\.\d{1,2})?)\s*$/i.exec(note);
  if (!m) return undefined;
  const minQty = Number(m[1]);
  const promoPrice = Number(m[2]);
  return minQty >= 2 && promoPrice > 0 ? { minQty, promoPrice } : undefined;
}
