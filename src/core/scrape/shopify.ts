// Jaya Grocer product pages (D43): a Shopify store with no JSON-LD. The price is in the page's own inline
// analytics object, `var meta = {"product":{..."handle":"...","variants":[{"id":...,"price":1790,...}]}}`, in sen
// (1790 = RM17.90), and the store currency in `Shopify.currency = {"active":"MYR",...}`. Pure.
//
// A product with more than one variant and no ?variant= in the URL has no single price: the parser throws
// ambiguous_price (the job counts it rejected and stores nothing), never a guess. Stock is not on the page in a
// form this reads, so availability is "unknown".
import { isWithinMoneyLimit } from "../money.ts";
import { ScrapeError } from "./types.ts";

const META_RE = /\bvar\s+meta\s*=\s*(\{"product":[\s\S]*?\});\s*\n/;
const CURRENCY_RE = /\bShopify\.currency\s*=\s*(\{[^}\n]*\})\s*;/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The handle and optional variant id of a Jaya Grocer product URL (/products/<handle>[?variant=<id>]). */
export function shopifyProductRef(url: string): { handle: string; variant?: string } | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  const m = /^\/products\/([^/]+)\/?$/.exec(u.pathname);
  if (!m) return undefined;
  let handle: string;
  try {
    handle = decodeURIComponent(m[1]);
  } catch {
    return undefined;
  }
  const variant = u.searchParams.get("variant") ?? undefined;
  if (variant !== undefined && !/^\d{1,20}$/.test(variant)) return undefined;
  return { handle, ...(variant !== undefined && { variant }) };
}

export interface ShopifyProduct {
  name: string;
  /** Sen: RM17.90 is 1790. */
  priceCents: number;
  currency: "MYR";
}

/** The page's product price in ringgit. Throws ScrapeError, never guesses. */
export function parseShopifyProduct(html: string, url: string): ShopifyProduct {
  const ref = shopifyProductRef(url);
  if (!ref) throw new ScrapeError("no_product_data", "not a /products/<handle> URL");

  const cur = CURRENCY_RE.exec(html);
  if (!cur) throw new ScrapeError("no_product_data", "no Shopify.currency on the page");
  let currency: unknown;
  try {
    currency = JSON.parse(cur[1]);
  } catch {
    throw new ScrapeError("malformed_data", "Shopify.currency is not valid JSON");
  }
  if (!isRecord(currency) || currency.active !== "MYR") throw new ScrapeError("invalid_price", "the page is not priced in ringgit");

  const m = META_RE.exec(html);
  if (!m) throw new ScrapeError("no_product_data", "no product meta on the page");
  let meta: unknown;
  try {
    meta = JSON.parse(m[1]);
  } catch {
    throw new ScrapeError("malformed_data", "product meta is not valid JSON");
  }
  const product = isRecord(meta) ? meta.product : undefined;
  if (!isRecord(product)) throw new ScrapeError("no_product_data", "meta has no product");
  if (product.handle !== ref.handle) throw new ScrapeError("no_product_data", "the page's product is not the one in the URL");
  const variants = Array.isArray(product.variants) ? product.variants.filter(isRecord) : [];
  if (variants.length === 0) throw new ScrapeError("no_product_data", "product has no variants");

  let v: Record<string, unknown> | undefined;
  if (ref.variant !== undefined) {
    v = variants.find((x) => String(x.id) === ref.variant);
    if (!v) throw new ScrapeError("no_product_data", "the URL's variant is not on the page");
  } else if (variants.length === 1) {
    v = variants[0];
  } else {
    throw new ScrapeError("ambiguous_price", `${variants.length} variants and no ?variant= in the URL`);
  }

  const price = v.price;
  if (typeof price !== "number" || !Number.isSafeInteger(price) || price <= 0 || !isWithinMoneyLimit(price)) {
    throw new ScrapeError("invalid_price", "variant price is not a positive whole number of sen");
  }
  const rawName = typeof v.name === "string" ? v.name : "";
  const title = typeof v.public_title === "string" ? v.public_title : "";
  // "Tong Garden 3 In 1 Gift Set 390g - 1 UNIT" → "Tong Garden 3 In 1 Gift Set 390g"
  const name = (title && rawName.endsWith(` - ${title}`) ? rawName.slice(0, -(title.length + 3)) : rawName).replace(/\s+/g, " ").trim();
  if (!name) throw new ScrapeError("malformed_data", "variant has no name");
  return { name, priceCents: price, currency: "MYR" };
}
