// Cold Storage (D43, was disabled under D34): live again. The TLS certificate is fixed and a probe passed on
// 2 Jan 2027; robots.txt disallows nothing. Known https://coldstorage.com.sg/product/<slug> pages only. The page has
// no JSON-LD: the core parser reads the product whose slug is the URL's out of the flight data (src/core/scrape/rsc.ts).
// Shelf = "price"; a lower "promoPrice" is a price cut (the effective price); a multi-buy label ("Any 2 @ $10.90") is
// an offer note recorded as a promotion, never folded into the price.
import { ScrapeError, multiBuyOf, parseColdStorageProduct } from "../../src/core/scrape/index.ts";
import { centsToNumber } from "../../src/core/money.ts";
import { liveAdapter } from "./common.ts";
import type { PromotionDraft, StoreAdapter } from "./types.ts";

/** The promotions the page shows for its own product: a price cut, then a multi-buy note. Never throws. */
export function coldStoragePromotions(html: string, url: string): PromotionDraft[] {
  let p;
  try {
    p = parseColdStorageProduct(html, url);
  } catch (e) {
    if (e instanceof ScrapeError) return [];
    throw e;
  }
  const out: PromotionDraft[] = [];
  if (p.promoCents !== undefined) {
    out.push({ type: "price_cut", descriptionRaw: `Now S$${centsToNumber(p.promoCents).toFixed(2)} (was S$${centsToNumber(p.priceCents).toFixed(2)})`, promoPrice: centsToNumber(p.promoCents) });
  }
  if (p.offerNote !== undefined) {
    const mb = multiBuyOf(p.offerNote);
    out.push({ type: "multi_buy", descriptionRaw: p.offerNote, ...(mb && { minQty: mb.minQty, promoPrice: mb.promoPrice }) });
  }
  return out;
}

export const coldStorage: StoreAdapter = {
  ...liveAdapter({ adapterKey: "cold-storage", storeId: "coldstorage", probeUrl: "https://coldstorage.com.sg/" }),
  promotions: coldStoragePromotions,
};
