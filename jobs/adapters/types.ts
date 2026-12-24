// Store adapter contract (docs/architecture.md section 5). An adapter is pure: it says which URLs belong to
// the store and how to read a page (both rules live in src/core/scrape). It never fetches; jobs/lib/http.ts owns every request and stop rule.
import type { ParseResult, StoreId } from "../../src/core/scrape/index.ts";

export interface PromotionDraft {
  type: "price_cut" | "percent_off" | "multi_buy" | "bundle" | "member_price" | "gift_with_purchase";
  descriptionRaw: string;
  minQty?: number;
  promoPrice?: number;
  percentOff?: number;
  membershipProgram?: string;
  validTo?: string;
}

export interface StoreAdapter {
  /** Retailer slug used in paths and records, e.g. "sheng-siong". */
  retailerId: string;
  adapterKey: string;
  version: string;
  /** Core parser id; absent for adapters that have no parser (disabled stores). */
  storeId?: StoreId;
  /** False: the job never fetches product pages for this store (it records `off`). Probe still works. */
  enabledInCode: boolean;
  /** Why it is off in code (shown in state). */
  disabledReason?: string;
  /** Page used by probe mode (one robots request plus this one request). */
  probeUrl: string;
  /** True only for URLs this store may be asked for: https, the store's host, and never a search page. */
  urlAllowed(url: string): boolean;
  parse(html: string, url: string, status: number): ParseResult;
  /** Promotions shown on the page; most pages carry none the parser can read. */
  promotions?(html: string, url: string): PromotionDraft[];
}
