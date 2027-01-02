// Retailers and receipt-header name aliases (reference data in code, data-contract §4.2).
// Retailer ids are the slugs used in file paths and records (`fairprice`, `prices/YYYY-MM/<retailer>/…`).
// Johor Bahru stores (D43) are country MY, currency MYR: their receipts are read in ringgit and converted at the
// owner's own rate when saved. Every other store is SG / SGD.
import type { CountryCode, CurrencyCode, Retailer } from "../domain/types.ts";

function mk(slug: string, name: string, website: string, kind: "grocery" | "appliance", country: CountryCode = "SG"): Retailer {
  const currency: CurrencyCode = country === "MY" ? "MYR" : "SGD";
  return { id: slug, slug, name, website, sellsGrocery: kind === "grocery", sellsAppliance: kind === "appliance", country, currency };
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
  // Johor Bahru (D43). Receipts only, except Jaya Grocer, whose online store (Kuala Lumpur) is checked nightly.
  mk("giant-my", "Giant JB", "https://www.giant.com.my", "grocery", "MY"),
  mk("lotuss", "Lotus's", "https://www.lotuss.com.my", "grocery", "MY"),
  mk("aeon-my", "AEON", "https://www.aeonretail.com.my", "grocery", "MY"),
  mk("jaya-grocer", "Jaya Grocer", "https://www.jayagrocer.com", "grocery", "MY"),
]);

/** The Johor Bahru stores (country MY), in list order. */
export const JB_RETAILER_IDS: readonly string[] = Object.freeze(RETAILERS.filter((r) => r.country === "MY").map((r) => r.id));

/** The currency a store's receipts and prices are in; SGD for a store Nooki does not know. */
export function currencyOfRetailer(id: string | undefined): CurrencyCode {
  return (id === undefined ? undefined : retailerById(id)?.currency) ?? "SGD";
}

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
  // "GIANT" is also Giant Malaysia: which one is decided by what else the receipt shows (resolveRetailer).
  "giant-my": ["GIANT"],
  // LOTUS'S, LOTUSS, LOTUS S; Tesco Malaysia became Lotus's in 2021 and old receipts still say TESCO.
  lotuss: ["LOTUS S", "LOTUSS", "TESCO"],
  // AEON, AEON CO (M), AEON BIG.
  "aeon-my": ["AEON", "AEON CO M", "AEON BIG"],
  "jaya-grocer": ["JAYA GROCER"],
  courts: ["COURTS"],
  "harvey-norman": ["HARVEY NORMAN"],
  "best-denki": ["BEST DENKI"],
  "gain-city": ["GAIN CITY"],
});

/** Upper case, NFKC, every run of non-alphanumerics collapsed to one space. */
export function normaliseRetailerText(raw: string): string {
  return raw.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

/** What else a receipt shows that says which country it is from (D43). Every field is data read off the receipt. */
export interface CountryEvidence {
  /** Name, branch, registration number, tax label: searched for words such as "Sdn Bhd", "SST", "GST", "Pte Ltd". */
  texts?: ReadonlyArray<string | null | undefined>;
  /** The printed address and phone: also searched for a postcode (5 digits MY, 6 digits SG) and +60 / +65. */
  address?: string | null;
  /** The printed currency, as read. */
  currency?: CurrencyCode | null;
  /** The country the reader says the receipt shows. */
  country?: CountryCode | null;
}

const MY_WORDS: readonly RegExp[] = [/\bRM\s?\d/, /\bMYR\b/, /\bSST\b/, /\bSDN\.?\s*BHD\b/, /\(M\)\s*(?:SDN\.?\s*)?BHD\b/, /\bBERHAD\b/, /\bJOHOR\b/, /\bJOHOR BAHRU\b/, /\bMALAYSIA\b/, /\+\s?60[\s-]?\d/];
const SG_WORDS: readonly RegExp[] = [/\bS\$/, /\bSGD\b/, /\bGST\b/, /\bPTE\.?\s*LTD\b/, /\bSINGAPORE\b/, /\+\s?65[\s-]?\d/];

/**
 * The countries a receipt's evidence points at: empty when it says nothing, both when it contradicts itself.
 * Only the currency, the reader's country and printed words count; nothing is inferred from prices.
 */
export function countryEvidence(e: CountryEvidence): Set<CountryCode> {
  const out = new Set<CountryCode>();
  if (e.currency === "MYR" || e.country === "MY") out.add("MY");
  if (e.currency === "SGD" || e.country === "SG") out.add("SG");
  const texts = [...(e.texts ?? []), e.address].filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.normalize("NFKC").toUpperCase());
  for (const t of texts) {
    if (MY_WORDS.some((r) => r.test(t))) out.add("MY");
    if (SG_WORDS.some((r) => r.test(t))) out.add("SG");
  }
  const address = typeof e.address === "string" ? e.address.normalize("NFKC") : "";
  if (/(?<![\d-])\d{5}(?![\d-])/.test(address)) out.add("MY");
  if (/(?<![\d-])\d{6}(?![\d-])/.test(address)) out.add("SG");
  return out;
}

/** The one country the evidence points at, or undefined (none, or both). */
export function receiptCountry(e: CountryEvidence): CountryCode | undefined {
  const c = countryEvidence(e);
  return c.size === 1 ? [...c][0] : undefined;
}

/**
 * Receipt header name → retailer id. Unknown → undefined. A name that matches stores in two countries ("GIANT") is
 * settled by the receipt's evidence (countryEvidence); with none, or evidence for both, it stays undefined, which
 * makes R2 fail and sends the receipt to review. A name that matches two stores in one country is ambiguous too.
 */
export function resolveRetailer(raw: string | null | undefined, evidence: CountryEvidence = {}): string | undefined {
  if (!raw) return undefined;
  const text = ` ${normaliseRetailerText(raw)} `;
  if (text.trim() === "") return undefined;
  const hits = new Set<string>();
  for (const [id, phrases] of Object.entries(RETAILER_NAME_ALIASES)) {
    if (phrases.some((p) => text.includes(` ${p} `))) hits.add(id);
  }
  if (hits.size === 1) return [...hits][0];
  if (hits.size === 0) return undefined;
  const country = receiptCountry(evidence);
  if (country === undefined) return undefined;
  const inCountry = [...hits].filter((id) => retailerById(id)?.country === country);
  return inCountry.length === 1 ? inCountry[0] : undefined;
}

/** Name only, no evidence: a name shared by stores in two countries is ambiguous. */
export function resolveRetailerName(raw: string | null | undefined): string | undefined {
  return resolveRetailer(raw);
}
