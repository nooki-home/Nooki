// Retailers and receipt-header name aliases (reference data in code, data-contract §4.2).
// Retailer ids are the slugs used in file paths and records (`fairprice`, `prices/YYYY-MM/<retailer>/…`).
import type { Retailer } from "../domain/types.ts";

function mk(slug: string, name: string, website: string, kind: "grocery" | "appliance"): Retailer {
  return { id: slug, slug, name, website, sellsGrocery: kind === "grocery", sellsAppliance: kind === "appliance" };
}

export const RETAILERS: readonly Retailer[] = Object.freeze([
  mk("fairprice", "FairPrice", "https://www.fairprice.com.sg", "grocery"),
  mk("sheng-siong", "Sheng Siong", "https://shengsiong.com.sg", "grocery"),
  mk("cold-storage", "Cold Storage", "https://coldstorage.com.sg", "grocery"),
  mk("giant", "Giant", "https://giant.sg", "grocery"),
  mk("redmart", "RedMart", "https://redmart.lazada.sg", "grocery"),
  mk("courts", "Courts", "https://www.courts.com.sg", "appliance"),
  mk("harvey-norman", "Harvey Norman", "https://www.harveynorman.com.sg", "appliance"),
  mk("best-denki", "Best Denki", "https://www.bestdenki.com.sg", "appliance"),
  mk("gain-city", "Gain City", "https://www.gaincity.com", "appliance"),
]);

export const RETAILER_IDS: ReadonlySet<string> = new Set(RETAILERS.map((r) => r.id));

export function retailerById(id: string): Retailer | undefined {
  return RETAILERS.find((r) => r.id === id);
}

/**
 * Name phrases printed on receipt headers, written in the normalised form of `normaliseRetailerText`
 * (upper case, words separated by one space). A phrase matches only as whole words.
 */
export const RETAILER_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  fairprice: ["NTUC FAIRPRICE", "FAIRPRICE", "FAIR PRICE", "FAIRPRICE FINEST", "FAIRPRICE XTRA"],
  "sheng-siong": ["SHENG SIONG"],
  "cold-storage": ["COLD STORAGE"],
  giant: ["GIANT"],
  redmart: ["REDMART", "RED MART"],
  courts: ["COURTS"],
  "harvey-norman": ["HARVEY NORMAN"],
  "best-denki": ["BEST DENKI"],
  "gain-city": ["GAIN CITY"],
});

/** Upper case, NFKC, every run of non-alphanumerics collapsed to one space. */
export function normaliseRetailerText(raw: string): string {
  return raw.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

/**
 * Receipt header name → retailer id. Unknown or ambiguous (matches two retailers) → undefined,
 * which makes R2 fail and sends the receipt to review.
 */
export function resolveRetailerName(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const text = ` ${normaliseRetailerText(raw)} `;
  if (text.trim() === "") return undefined;
  const hits = new Set<string>();
  for (const [id, phrases] of Object.entries(RETAILER_NAME_ALIASES)) {
    if (phrases.some((p) => text.includes(` ${p} `))) hits.add(id);
  }
  return hits.size === 1 ? [...hits][0] : undefined;
}
