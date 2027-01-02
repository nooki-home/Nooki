// Scrape core types (docs/architecture.md section 5, decisions D11 and D34). Pure: no network, no clock.

export const STORE_IDS = ["fairprice", "redmart", "shengsiong", "coldstorage", "jayagrocer"] as const;
export type StoreId = (typeof STORE_IDS)[number];

/** Prices are in the store's own currency: ringgit for Jaya Grocer (D43), S$ for every other store. */
export const STORE_CURRENCY: Readonly<Record<StoreId, "SGD" | "MYR">> = {
  fairprice: "SGD",
  redmart: "SGD",
  shengsiong: "SGD",
  coldstorage: "SGD",
  jayagrocer: "MYR",
};

export const AVAILABILITIES = ["in_stock", "low_stock", "out_of_stock", "unknown"] as const;
export type Availability = (typeof AVAILABILITIES)[number];

export type ParseSource = "json-ld" | "next-data" | "flight-data" | "shopify-meta";

/** What an adapter reads off one product page. Price is integer cents. */
export interface ParsedOffer {
  name: string;
  priceCents: number;
  /** The store's currency (STORE_CURRENCY); MYR prices are in sen. */
  currency: "SGD" | "MYR";
  /** Pack text as the store shows it ("1L", "2 x 500g"); null when the page has none. */
  packText: string | null;
  availability: Availability;
  source: ParseSource;
}

/** A validated price observation, ready for the job to turn into a record. */
export interface Observation {
  store: StoreId;
  url: string;
  priceCents: number;
  currency: "SGD" | "MYR";
  packText: string;
  availability: Availability;
  /** ISO 8601 with offset or Z. */
  seenAt: string;
}

export type ScrapeErrorCode =
  | "invalid_observation"
  | "no_product_data"
  | "malformed_data"
  | "invalid_price"
  | "ambiguous_price";

/** Typed failure: a parser or validator never guesses a price, it throws this. */
export class ScrapeError extends Error {
  readonly code: ScrapeErrorCode;
  constructor(code: ScrapeErrorCode, message: string) {
    super(message);
    this.name = "ScrapeError";
    this.code = code;
  }
}

export type ParseResult = ParsedOffer | "challenge" | "not_found";
