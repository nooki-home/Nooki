// Records the grocery and shop screens write (docs/data-contract.md sections 4.2, 4.5, 4.7). Pure builders:
// the clock is a parameter. The store validates every one of them again on put().
import { parsePackText } from "../../../jobs/adapters/pack.ts";
import { toSgtIso, todaySgt, isIsoDate } from "../../core/dates.ts";
import { unitPriceFor } from "../../core/domain/units.ts";
import type { PackSize, Product } from "../../core/domain/types.ts";
import { newId } from "../../core/ids.ts";
import { centsToNumber, parseCents } from "../../core/money.ts";
import { buildPath } from "../../core/paths.ts";
import { hostBelongsTo } from "../../core/scrape/hosts.ts";
import { retailerById } from "../../core/reference/retailers.ts";
import { GROCERY_CATEGORIES } from "./groceryCategories.ts";

const HH = "hh_me" as const;

/** "2 × 1 L", "500g", "6 pcs". Null when the text is not understood. */
export const parsePack = (text: string): PackSize | null => parsePackText(text.replace(/\s+/g, " "));

export type Price = { ok: true; value: number } | { ok: false; error: string };
export function parsePrice(text: string): Price {
  try {
    const cents = parseCents(text);
    if (cents <= 0 || cents > 10_000_000) return { ok: false, error: "Enter a price above zero." };
    return { ok: true, value: centsToNumber(cents) };
  } catch {
    return { ok: false, error: "Enter the price as dollars and cents, like 3.45." };
  }
}

export const newRecordId = (prefix: "pr" | "qt" | "dc" | "sl" | "au" | "bl", nowMs: number): string => newId(prefix, nowMs);
export const gtin14Of = (digits: string): string => digits.padStart(14, "0");
export const lookupResultPath = (gtin14: string): string => buildPath("lookup.result", { gtin14 });
export const documentFilePath = (id: string): string => buildPath("document.file", { id, ext: "jpg" });

export const starRecord = (productId: string, nowMs: number) => ({
  id: productId,
  data: { householdId: HH, productId, includeEquivalents: false, alertDropPct: 10, createdAt: toSgtIso(nowMs) },
});

export function listingRecord(
  a: { productId: string; retailerId: string; url: string; sku: string; title: string; packText?: string },
  nowMs: number,
) {
  return {
    id: `${a.retailerId}.${a.productId}`,
    data: {
      id: newId("ls", nowMs),
      retailerId: a.retailerId,
      productId: a.productId,
      retailerSku: a.sku,
      url: a.url,
      titleRaw: a.title,
      ...(a.packText ? { packTextRaw: a.packText } : {}),
      identification: { source: "manual" as const, confidence: 1, matchType: "exact" as const },
      active: true,
      lastSeenAt: toSgtIso(nowMs),
    },
  };
}

export interface ProductForm {
  name: string;
  brand: string;
  pack: string;
  categoryId: string;
}
export type FormErrors = Partial<Record<keyof ProductForm, string>>;

export function productFormErrors(f: ProductForm, keepPack?: PackSize): FormErrors {
  const e: FormErrors = {};
  if (!f.name.trim()) e.name = "Add the product name.";
  else if (f.name.trim().length > 200) e.name = "Keep the name under 200 characters.";
  if (f.brand.trim().length > 200) e.brand = "Keep the brand under 200 characters.";
  if (f.pack.trim() !== keepPack?.label && !parsePack(f.pack)) e.pack = "Write the pack size like 500 g, 1 L, 2 x 1 L or 6 pcs.";
  if (!f.categoryId) e.categoryId = "Choose a category.";
  return e;
}

/**
 * A new product, or `existing` with the form's fields changed (everything else is kept). `barcode` adds the
 * scanned code to a new product.
 */
export function productRecord(f: ProductForm, nowMs: number, opts: { existing?: Product; barcode?: string } = {}) {
  const { existing, barcode } = opts;
  const id = existing?.id ?? newId("pr", nowMs);
  const kept = existing && f.pack.trim() === existing.packSize.label ? existing.packSize : undefined;
  const packSize = kept ?? parsePack(f.pack);
  if (!packSize) throw new Error("unreadable pack size");
  const domain = GROCERY_CATEGORIES.find((c) => c.id === f.categoryId)?.domain ?? (existing?.domain === "household_supply" ? "household_supply" : "grocery");
  const gtin14 = barcode ? gtin14Of(barcode) : undefined;
  const symbology = barcode?.length === 12 ? ("upca" as const) : ("ean13" as const);
  const data: Record<string, unknown> = {
    ...(existing ?? {
      id,
      isVariableWeight: false,
      barcodes: gtin14 ? [{ barcode: gtin14, productId: id, symbology, source: "manual", confidence: 1 }] : [],
      identSource: "manual",
      identConfidence: 1,
      createdAt: toSgtIso(nowMs),
    }),
    categoryId: f.categoryId,
    domain,
    name: f.name.trim(),
    packSize,
  };
  if (f.brand.trim()) data.brand = f.brand.trim();
  else delete data.brand;
  return {
    product: { id, data: data as unknown as Product & { domain: "grocery" | "household_supply" } },
    barcodeIndex: gtin14 ? { id: gtin14, data: { gtin14, productId: id, symbology } } : undefined,
  };
}

/** Link to a price's own page: https on the chosen store's website, or an error. */
export function checkPageUrl(retailerId: string, input: string): { ok: true; url: string } | { ok: false; error: string } {
  const retailer = retailerById(retailerId);
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return { ok: false, error: "Paste the https:// link of the page where you saw the price." };
  }
  const host = u.hostname.toLowerCase();
  const own = retailer?.website ? new URL(retailer.website).hostname.replace(/^www\./, "") : "";
  // RedMart pages also live on lazada.sg.
  const inStoreHosts = retailerId === "redmart" && hostBelongsTo("redmart", host);
  if (u.protocol !== "https:" || u.username || u.password || !(inStoreHosts || host === own || host.endsWith(`.${own}`))) {
    return { ok: false, error: `The link must be an https:// page on ${retailer?.name ?? "the store"}'s website.` };
  }
  return { ok: true, url: u.href };
}

export interface QuoteInput {
  productId: string;
  retailerId: string;
  channel: "in_store" | "online";
  price: number;
  packSize: PackSize;
  /** The day the price was seen, YYYY-MM-DD (SGT), not in the future. */
  seenOn: string;
  /** Online: the https page. In store: the id of the price-tag document. */
  sourceUrl?: string;
  documentId?: string;
}

export function quoteRecord(q: QuoteInput, nowMs: number) {
  const today = todaySgt(nowMs);
  if (!isIsoDate(q.seenOn) || q.seenOn > today) throw new Error("the date seen must be today or earlier");
  const sourceUrl = q.channel === "in_store" ? (q.documentId ? `nooki://documents/${q.documentId}` : undefined) : q.sourceUrl;
  if (!sourceUrl) throw new Error("a price needs its source: a photo or a page link");
  const id = newId("qt", nowMs);
  return {
    id,
    data: {
      id,
      householdId: HH,
      retailerId: q.retailerId,
      productId: q.productId,
      source: q.channel === "in_store" ? ("manual_in_store" as const) : ("manual_online" as const),
      sourceUrl,
      ...(q.channel === "in_store" ? { sourceDocumentId: q.documentId } : {}),
      observedAt: q.seenOn === today ? toSgtIso(nowMs) : `${q.seenOn}T12:00:00+08:00`,
      channel: q.channel,
      currency: "SGD" as const,
      shelfPrice: q.price,
      effectivePrice: q.price,
      membershipRequired: false,
      availability: "unknown" as const,
      packSize: q.packSize,
      unitPrice: unitPriceFor(q.price, q.packSize.baseQuantity, q.packSize.baseUnit),
      matchType: "exact" as const,
      validationStatus: "valid" as const,
      validationFlags: [] as string[],
      priceKind: "market" as const,
    },
  };
}

export function priceTagDocument(id: string, byteSize: number, sha256: string, nowMs: number) {
  return {
    id,
    data: {
      id,
      householdId: HH,
      kind: "price_tag" as const,
      storagePath: documentFilePath(id),
      mimeType: "image/jpeg" as const,
      byteSize,
      sha256,
      captureChannel: "app_upload_image" as const,
      createdAt: toSgtIso(nowMs),
    },
  };
}

/** Audit entry for a change to a quote (data-contract 4.9). */
export function quoteAudit(quoteId: string, action: "insert" | "delete", snapshot: Record<string, unknown>, nowMs: number) {
  const id = newId("au", nowMs);
  return {
    id,
    data: {
      id,
      householdId: HH,
      actorKind: "member" as const,
      tableName: "quotes",
      recordId: quoteId,
      action,
      ...(action === "insert" ? { after: snapshot } : { before: snapshot }),
      changedFields: Object.keys(snapshot).slice(0, 50),
      createdAt: toSgtIso(nowMs),
    },
  };
}

export const lookupRequest = (gtin14: string, nowMs: number) => ({
  id: newId("bl", nowMs),
  data: { gtin14, requestedAt: toSgtIso(nowMs) },
});
