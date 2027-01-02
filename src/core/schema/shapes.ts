// Embedded shapes reused by several record kinds (mirrors src/core/domain/types.ts, strict).

import { z } from "zod";
import {
  MAX, anyId, arr, childId, count, gtin14, householdId, httpsUrl, idWith, isoDate, isoDateTime, money,
  moneyNonNeg, nonEmptyStr, percent, positiveQuantity, probability, productRef, quantity, rate, refId,
  retailerSlug, str,
} from "./primitives.ts";

export const baseUnit = z.enum(["g", "ml", "unit"]);
export const packUnit = z.enum(["g", "kg", "ml", "l", "unit"]);
export const matchType = z.enum(["exact", "equivalent"]);
export const priceChannel = z.enum(["online", "in_store"]);
export const gstMode = z.enum(["inclusive", "exclusive", "absent"]);
export const quantityUnit = z.enum(["each", "kg", "g"]);
export const lineKind = z.enum(["product", "fee", "deposit", "other"]);
export const barcodeSymbology = z.enum(["ean13", "ean8", "upca", "upce", "gtin14"]);
export const identificationSource = z.enum([
  "barcode_off", "barcode_cache", "barcode_paid", "receipt_alias", "receipt_fuzzy", "llm_suggested", "manual",
  "scraper_listing",
]);
export const captureChannel = z.enum(["app_camera", "app_upload_image", "app_upload_pdf", "manual_entry"]);
export const notificationEventType = z.enum([
  "price_drop", "warranty_expiry", "maintenance_due", "weekly_digest", "running_out", "receipt_processed",
  "receipt_needs_review", "scraper_alert",
]);
export const deliveryStatus = z.enum(["pending", "sent", "failed", "suppressed"]);
export const receiptAdjustmentKind = z.enum(["receipt_discount", "voucher_discount", "service_charge", "rounding"]);
/** D43: ringgit for Johor Bahru receipts and Jaya Grocer prices; S$ everywhere else. */
export const currencyCode = z.enum(["SGD", "MYR"]);
export const countryCode = z.enum(["SG", "MY"]);

export const packSize = z.strictObject({
  packQuantity: positiveQuantity,
  packUnit,
  packCount: z.number().int().min(1).max(10_000),
  baseUnit,
  baseQuantity: positiveQuantity,
  label: nonEmptyStr(),
});

export const unitPrice = z.strictObject({
  perBaseUnit: rate,
  baseUnit,
  displayValue: rate,
  displayBasis: z.strictObject({
    baseUnit,
    per: z.union([z.literal(1), z.literal(100), z.literal(1000)]),
    label: nonEmptyStr(),
  }),
});

export const identification = z.strictObject({
  source: identificationSource,
  confidence: probability,
  matchType,
  verifiedByMemberId: anyId.optional(),
  verifiedAt: isoDateTime.optional(),
});

export const barcodeEntry = z.strictObject({
  barcode: gtin14,
  productId: productRef,
  symbology: barcodeSymbology,
  packagingNote: str().optional(),
  source: identificationSource,
  confidence: probability,
  verifiedAt: isoDateTime.optional(),
});

export const lineDiscount = z.strictObject({ label: str(), amount: money });

export const fieldConfidence = z.strictObject({
  description: probability,
  quantity: probability,
  unitPrice: probability,
  amount: probability,
});

export const reviewLine = z.strictObject({
  /** `<receiptId>.l<lineNo>` (deterministic, src/core/receipts/pipeline.ts). */
  id: childId("rc", "l"),
  receiptId: idWith("rc"),
  /** `<extractionRunId>.l<n>`. */
  extractedLineId: childId("ex", "l").optional(),
  lineNo: count,
  kind: lineKind,
  description: str(),
  quantity,
  quantityUnit: quantityUnit.optional(),
  unitPrice: moneyNonNeg.optional(),
  lineDiscount: money,
  lineTotal: money,
  productId: productRef.optional(),
  identification: identification.optional(),
  suggestions: arr(
    z.strictObject({
      productId: productRef,
      matchType,
      source: identificationSource,
      confidence: probability,
    }),
    20,
  ),
  editedByMemberId: anyId.optional(),
  editedAt: isoDateTime.optional(),
});

export const receiptAdjustment = z.strictObject({
  /** `<receiptId>.a<n>` (deterministic). */
  id: childId("rc", "a"),
  receiptId: idWith("rc"),
  kind: receiptAdjustmentKind,
  label: str(),
  amount: money,
  source: z.enum(["extracted", "reviewer"]),
});

export const approvalCheck = z.strictObject({
  rule: z.enum(["R1_total_reconciles", "R2_retailer_and_date", "R3_not_duplicate", "R4_all_lines_matched", "R5_currency"]),
  passed: z.boolean(),
  detail: str(MAX.text).optional(),
});

export const reconciliation = z.strictObject({
  linesTotal: money,
  adjustmentsTotal: money,
  gstAdded: money,
  computedTotal: money,
  printedTotal: money.optional(),
  difference: money.optional(),
  withinTolerance: z.boolean(),
  gstPlausible: z.boolean().optional(),
});

export const promotion = z.strictObject({
  id: anyId,
  retailerId: retailerSlug,
  productId: productRef.optional(),
  retailerListingId: anyId.optional(),
  type: z.enum(["price_cut", "percent_off", "multi_buy", "bundle", "member_price", "gift_with_purchase"]),
  descriptionRaw: str(MAX.text),
  minQty: count.optional(),
  promoPrice: moneyNonNeg.optional(),
  percentOff: percent.optional(),
  membershipProgram: str().optional(),
  validFrom: isoDateTime.optional(),
  validTo: isoDateTime.optional(),
  sourceUrl: httpsUrl,
  observedAt: isoDateTime,
});

/** Fields of a PriceObservation shared by quotes and scraper month files (contract 4.5, 4.6). */
export const observationShape = {
  id: anyId,
  retailerId: retailerSlug,
  productId: productRef,
  retailerListingId: anyId.optional(),
  householdId: householdId.optional(),
  sourceAdapter: str().optional(),
  sourceDocumentId: idWith("dc").optional(),
  observedAt: isoDateTime,
  validFrom: isoDateTime.optional(),
  validTo: isoDateTime.optional(),
  channel: priceChannel,
  currency: currencyCode,
  shelfPrice: moneyNonNeg,
  effectivePrice: moneyNonNeg,
  membershipRequired: z.boolean(),
  membershipProgram: str().optional(),
  availability: z.enum(["in_stock", "low_stock", "out_of_stock", "unknown"]),
  packSize,
  unitPrice,
  matchType,
  validationStatus: z.enum(["valid", "quarantined", "rejected"]),
  validationFlags: arr(str(), 20),
  priceKind: z.literal("market"),
};

export const applianceOfferExtras = z.strictObject({
  deliveryFee: moneyNonNeg.optional(),
  installationFee: moneyNonNeg.optional(),
  disposalFee: moneyNonNeg.optional(),
  bundledItems: arr(str(), 20),
  warrantyMonthsOffered: count.optional(),
  extendedWarrantyPrice: moneyNonNeg.optional(),
  landedPrice: moneyNonNeg,
});

export const scrapeRun = z.strictObject({
  id: idWith("rn"),
  retailerId: retailerSlug,
  adapterVersion: nonEmptyStr(),
  startedAt: isoDateTime,
  finishedAt: isoDateTime.optional(),
  status: z.enum(["running", "succeeded", "partial", "failed", "stopped"]),
  listingsRequested: count,
  fetched: count,
  observationsValid: count,
  observationsQuarantined: count,
  observationsRejected: count,
  httpErrors: count,
  blockedByRobots: count,
});

/**
 * Cross-field rules for a receipt's working lines (extraction `proposed`, review): every line and adjustment
 * belongs to `receiptId`, line ids are `<receiptId>.l<lineNo>`, and ids and line numbers are unique.
 */
export function checkReceiptLines(
  receiptId: string,
  lines: ReadonlyArray<{ id: string; receiptId: string; lineNo: number }>,
  adjustments: ReadonlyArray<{ id: string; receiptId: string }>,
  ctx: z.RefinementCtx,
  at: Array<string | number>,
): void {
  const issue = (message: string, path: Array<string | number>) => ctx.addIssue({ code: "custom", message, path: [...at, ...path] });
  const lineNos = new Set<number>();
  lines.forEach((l, i) => {
    if (l.receiptId !== receiptId) issue("line belongs to another receipt", ["reviewLines", i, "receiptId"]);
    if (l.id !== `${receiptId}.l${l.lineNo}`) issue("line id must be <receiptId>.l<lineNo>", ["reviewLines", i, "id"]);
    if (lineNos.has(l.lineNo)) issue("duplicate lineNo", ["reviewLines", i, "lineNo"]);
    lineNos.add(l.lineNo);
  });
  const adjIds = new Set<string>();
  adjustments.forEach((a, i) => {
    if (a.receiptId !== receiptId || !a.id.startsWith(`${receiptId}.`)) issue("adjustment belongs to another receipt", ["adjustments", i]);
    if (adjIds.has(a.id)) issue("duplicate adjustment id", ["adjustments", i, "id"]);
    adjIds.add(a.id);
  });
}

export { isoDate, refId };
