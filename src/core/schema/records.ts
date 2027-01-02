// One zod schema per record kind (docs/data-contract.md section 4). All objects are strict:
// unknown keys are rejected. `_v` is 1; a higher version is detected before validation (see file.ts).

import { z } from "zod";
import { parseIsoTimestamp, sgtMonthKey } from "../dates.ts";
import { isValidRate } from "../fx.ts";
import { currencyOfRetailer } from "../reference/retailers.ts";
import { monthKeyFromId } from "../ids.ts";
import { defineKind, fail } from "./envelope.ts";
import {
  MAX, anyId, arr, barcodeDigits, clockTime, count, gitSha, gtin14, householdId, httpsUrl, idWith, isoDate,
  isoDateTime, jsonObject, keySlug, maxEntries, money, moneyNonNeg, monthKey, nonEmptyStr, percent,
  positiveQuantity, probability, productRef, quantity, safeRecord, refId, retailerSlug, sha256Hex, str,
  appLink, childId, parentOf, purchaseTime,
} from "./primitives.ts";
import {
  applianceOfferExtras, approvalCheck, barcodeEntry, captureChannel, deliveryStatus, fieldConfidence,
  gstMode, identification, identificationSource, lineDiscount, lineKind, matchType, notificationEventType,
  countryCode, currencyCode, observationShape, packSize, promotion, quantityUnit, receiptAdjustment, receiptAdjustmentKind, reconciliation,
  reviewLine, scrapeRun, unitPrice, checkReceiptLines,
} from "./shapes.ts";

const SINGLETON = (name: string) => z.literal(name);
const MAX_PDF_BYTES = 2 * 1024 * 1024;

// ---- 4.1 Settings and me ----

/** D43: the owner's own rate, S$1 = RM myrPerSgd: positive, at most 4 decimals, 1 to 10. */
export const exchangeRate = z.strictObject({
  myrPerSgd: z.number().refine(isValidRate, { message: "exchange rate must be 1 to 10 with at most 4 decimals" }),
  setAt: isoDateTime,
});

const household = z.strictObject({
  id: householdId,
  name: nonEmptyStr(),
  currency: z.literal("SGD"),
  timezone: z.string().regex(/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/, "invalid timezone").max(MAX.short),
  gstRate: z.number().min(0).max(1),
  membershipPrograms: arr(nonEmptyStr(), 50),
  createdAt: isoDateTime,
  exchangeRate: exchangeRate.optional(),
});

/** Running out looks ahead a few days at most; a longer lead would alert for most of a buying cycle. */
const RUNNING_OUT_MAX_LEAD_DAYS = 14;

const alertRule = z.strictObject({
  eventType: notificationEventType,
  enabled: z.boolean(),
  params: z.strictObject({
    dropPct: z.number().min(1).max(90).optional(),
    leadDays: z.number().int().min(0).max(365).optional(),
    digestDow: z.number().int().min(0).max(6).optional(),
    digestHour: z.number().int().min(0).max(23).optional(),
  }),
}).refine((r) => r.eventType !== "running_out" || (r.params.leadDays ?? 0) <= RUNNING_OUT_MAX_LEAD_DAYS, {
  message: `running_out leadDays must be at most ${RUNNING_OUT_MAX_LEAD_DAYS}`,
  path: ["params", "leadDays"],
});

const scraperStoreConfig = z.strictObject({
  retailerId: retailerSlug,
  adapterKey: keySlug,
  enabled: z.boolean(),
  termsReviewedAt: isoDateTime.optional(),
  termsUrl: httpsUrl.optional(),
  termsNotes: str(MAX.text).optional(),
  /** D11: at least 3 seconds between requests to one store. */
  minIntervalMs: z.number().int().min(3000).max(86_400_000),
  maxListingsPerRun: z.number().int().min(1).max(1000),
});

const member = z.strictObject({
  householdId,
  userId: anyId,
  displayName: nonEmptyStr(),
  email: str(254).optional(),
  avatarUrl: httpsUrl.optional(),
  telegramUserId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  status: z.enum(["active", "left"]),
  joinedAt: isoDateTime,
});

export const settingsProfile = defineKind("settings.profile", SINGLETON("profile"), household);
export const settingsAlerts = defineKind(
  "settings.alerts",
  SINGLETON("alerts"),
  z.strictObject({
    telegramEnabled: z.boolean(),
    quietStart: clockTime,
    quietEnd: clockTime,
    rules: arr(alertRule, 20),
  }),
);
export const settingsScrapers = defineKind(
  "settings.scrapers",
  SINGLETON("scrapers"),
  z.strictObject({ stores: arr(scraperStoreConfig, 20) }),
);
export const settingsJobs = defineKind(
  "settings.jobs",
  SINGLETON("jobs"),
  z.strictObject({ receiptModel: z.enum(["sonnet", "opus"]), maxReceiptsPerRun: z.number().int().min(1).max(100) }),
);
export const memberRecord = defineKind("member", anyId, member);

// ---- 4.2 Catalogue ----

const productFields = {
  id: idWith("pr"),
  categoryId: refId,
  brand: str().optional(),
  name: nonEmptyStr(),
  variantLabel: str().optional(),
  packSize,
  isVariableWeight: z.boolean(),
  equivalenceGroupId: refId.optional(),
  imageUrl: httpsUrl.optional(),
  barcodes: arr(barcodeEntry, 20),
  identSource: identificationSource,
  identConfidence: probability,
  createdAt: isoDateTime,
};

const product = z.strictObject({
  ...productFields,
  domain: z.enum(["grocery", "household_supply"]),
  modelNumber: str().optional(),
});

const applianceSpec = z.strictObject({
  capacityL: quantity.optional(),
  capacityKg: quantity.optional(),
  coolingBtu: quantity.optional(),
  energyTicks: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
  waterTicks: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  annualKwh: quantity.optional(),
  dimensionsMm: z.strictObject({ w: quantity, h: quantity, d: quantity }).optional(),
  noiseDb: quantity.optional(),
  standardWarrantyMonths: count.optional(),
  extra: safeRecord(z.union([str(), z.number().min(-1e9).max(1e9), z.boolean()]))
    .refine(maxEntries(50), { message: "too many entries" })
    .optional(),
  specSourceUrl: httpsUrl.optional(),
});

const appliance = z.strictObject({
  ...productFields,
  id: idWith("ap"),
  domain: z.literal("appliance"),
  applianceCategory: refId,
  modelNumber: nonEmptyStr(),
  spec: applianceSpec,
});

const sameId = (what: string) => (id: string, data: { id: string }, ctx: z.RefinementCtx) => {
  if (data.id !== id) fail(ctx, `${what}: data.id must equal the envelope id`, ["data", "id"]);
};

const barcodesBelong = (id: string, data: { id: string; barcodes: Array<{ productId: string }> }, ctx: z.RefinementCtx) => {
  sameId("product")(id, data, ctx);
  data.barcodes.forEach((b, i) => {
    if (b.productId !== id) fail(ctx, "barcode productId must be this product", ["data", "barcodes", i, "productId"]);
  });
};

export const productRecord = defineKind("product", idWith("pr"), product, barcodesBelong);
export const applianceRecord = defineKind("appliance", idWith("ap"), appliance, barcodesBelong);

export const barcodeRecord = defineKind(
  "barcode",
  gtin14,
  z.strictObject({ gtin14, productId: productRef, symbology: z.enum(["ean13", "ean8", "upca", "upce", "gtin14"]) }),
  (id, data, ctx) => {
    if (data.gtin14 !== id) fail(ctx, "data.gtin14 must equal the envelope id", ["data", "gtin14"]);
  },
);

/** The star is keyed by its product: envelope id = productId. A tombstone means unstarred. */
export const starRecord = defineKind(
  "star",
  productRef,
  z.strictObject({
    householdId,
    productId: productRef,
    includeEquivalents: z.boolean(),
    alertDropPct: percent,
    createdAt: isoDateTime,
  }),
  (id, data, ctx) => {
    if (data.productId !== id) fail(ctx, "data.productId must equal the envelope id", ["data", "productId"]);
  },
);

export const aliasRecord = defineKind(
  "alias",
  idWith("al"),
  z.strictObject({
    id: idWith("al"),
    householdId,
    retailerId: retailerSlug,
    normalisedText: nonEmptyStr(MAX.short * 2),
    productId: productRef,
    matchType,
    source: identificationSource,
    confidence: probability,
  }),
  sameId("alias"),
);

/** Envelope id for per-store files: `<retailer>.<productId>`. */
const storeProductKey = (retailerId: string, productId: string) => `${retailerId}.${productId}`;

export const listingRecord = defineKind(
  "listing",
  z.string().regex(/^[a-z][a-z0-9-]{1,31}\.[a-z]{2,3}_[0-7][0-9a-hjkmnp-tv-z]{25}$/, "invalid listing key"),
  z.strictObject({
    id: anyId,
    retailerId: retailerSlug,
    productId: productRef,
    retailerSku: nonEmptyStr(),
    url: httpsUrl,
    titleRaw: nonEmptyStr(MAX.short * 2),
    packTextRaw: str().optional(),
    identification: identification.optional(),
    active: z.boolean(),
    lastSeenAt: isoDateTime,
  }),
  (id, data, ctx) => {
    if (id !== storeProductKey(data.retailerId, data.productId)) fail(ctx, "envelope id must be <retailer>.<productId>");
  },
);

export const candidatesRecord = defineKind(
  "listing.candidates",
  z.string().regex(/^[a-z][a-z0-9-]{1,31}\.[a-z]{2,3}_[0-7][0-9a-hjkmnp-tv-z]{25}$/, "invalid candidates key"),
  z.strictObject({
    productId: productRef,
    retailerId: retailerSlug,
    searchedAt: isoDateTime,
    results: arr(
      z.strictObject({
        url: httpsUrl,
        titleRaw: nonEmptyStr(MAX.short * 2),
        packTextRaw: str().optional(),
        priceSeen: moneyNonNeg.optional(),
      }),
      50,
    ),
  }),
  (id, data, ctx) => {
    if (id !== storeProductKey(data.retailerId, data.productId)) fail(ctx, "envelope id must be <retailer>.<productId>");
  },
);

// ---- 4.3 Receipts ----

const capturePage = z.strictObject({
  path: z.string().regex(/^inbox\/\d{4}-\d{2}\/[a-z]{2,3}_[0-7][0-9a-hjkmnp-tv-z]{25}\/(?:p[1-3]\.jpg|receipt\.pdf)$/, "invalid page path"),
  mimeType: z.enum(["image/jpeg", "application/pdf"]),
  byteSize: z.number().int().min(1).max(MAX_PDF_BYTES),
  sha256: sha256Hex,
  width: z.number().int().min(1).max(20_000).optional(),
  height: z.number().int().min(1).max(20_000).optional(),
});

export const receiptCapture = defineKind(
  "receipt.capture",
  idWith("rc"),
  z.strictObject({
    receiptId: idWith("rc"),
    captureChannel,
    pages: arr(capturePage, 3),
    capturedAt: isoDateTime,
  }),
  (id, data, ctx) => {
    if (data.receiptId !== id) fail(ctx, "envelope id must be the receiptId", ["data", "receiptId"]);
    if ((data.captureChannel === "manual_entry") !== (data.pages.length === 0)) {
      fail(ctx, "pages must be empty exactly for manual_entry", ["data", "pages"]);
    }
    const month = monthKeyFromId(data.receiptId);
    data.pages.forEach((p, i) => {
      // G2 M7: the page sits in this receipt's own inbox folder, whose month is the receipt id's month.
      if (p.path.split("/")[2] !== data.receiptId || p.path.split("/")[1] !== month) fail(ctx, "page path must be under this receipt", ["data", "pages", i, "path"]);
      if ((p.mimeType === "application/pdf") !== p.path.endsWith(".pdf")) fail(ctx, "mimeType does not match the file", ["data", "pages", i, "mimeType"]);
    });
  },
);

export const receiptRetry = defineKind(
  "receipt.retry",
  idWith("rc"),
  z.strictObject({
    receiptId: idWith("rc"),
    n: z.number().int().min(1).max(99),
    model: z.enum(["sonnet", "opus"]).optional(),
    reason: str(MAX.text),
  }),
  (id, data, ctx) => {
    if (data.receiptId !== id) fail(ctx, "envelope id must be the receiptId", ["data", "receiptId"]);
  },
);

const extractionRun = z.strictObject({
  id: idWith("ex"),
  receiptId: idWith("rc"),
  provider: nonEmptyStr(),
  model: nonEmptyStr(),
  promptVersion: nonEmptyStr(),
  schemaVersion: nonEmptyStr(),
  status: z.enum(["queued", "running", "succeeded", "schema_invalid", "refused", "failed"]),
  inputTokens: count.optional(),
  outputTokens: count.optional(),
  costUsd: z.number().min(0).max(1000).optional(),
  error: str(MAX.text).optional(),
  startedAt: isoDateTime,
  finishedAt: isoDateTime.optional(),
});

const nullable = <T extends z.ZodType>(t: T) => z.union([t, z.null()]);

/**
 * Model output caps. Strings as architecture §4 step 3 (rawText 500, description 200). Lines: 120, not the
 * architecture's 200 (G2 M5): each line costs ~1.5 KB of canonical JSON in the extraction file, and 120 typical
 * lines stay under the 256 KB record cap. Long strings on every line can still exceed it (R-03 checks size).
 */
export const EXTRACTED = { rawText: 500, description: 200, lines: 120 } as const;

/** What the model returned (schema v1). Untrusted: validated strictly by code before anything uses it. */
export const extractedReceiptV1 = z.strictObject({
  retailer: z.strictObject({
    name: nullable(str()),
    branch: nullable(str()),
    uen: nullable(str(40)),
    // Schema 1.1 (D43). Optional so extraction files written before it stay valid; the prompt asks for them.
    address: nullable(str(EXTRACTED.rawText)).optional(),
    country: nullable(countryCode).optional(),
    confidence: probability,
  }),
  transaction: z.strictObject({
    date: nullable(isoDate),
    time: nullable(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/, "invalid time")),
    receiptNumber: nullable(str()),
    confidence: probability,
  }),
  lines: arr(
    z.strictObject({
      lineNo: count,
      rawText: str(EXTRACTED.rawText),
      description: str(EXTRACTED.description),
      barcode: nullable(barcodeDigits),
      quantity: nullable(quantity),
      quantityUnit: nullable(quantityUnit),
      unitPrice: nullable(moneyNonNeg),
      amount: nullable(money),
      discounts: arr(lineDiscount, 20),
      isNonProduct: z.boolean(),
      confidence: fieldConfidence,
    }),
    EXTRACTED.lines,
  ),
  adjustments: arr(z.strictObject({ kind: receiptAdjustmentKind, label: str(), amount: money }), 50),
  totals: z.strictObject({
    subtotal: nullable(money),
    gstMode,
    gstAmount: nullable(money),
    gstRate: nullable(z.number().min(0).max(1)),
    total: nullable(money),
    currency: nullable(currencyCode).optional(),
    taxLabel: nullable(str(40)).optional(),
    confidence: probability,
  }),
  tenders: arr(z.strictObject({ method: str(), amount: money }), 10),
  documentQuality: z.strictObject({
    isReceipt: z.boolean(),
    legible: z.boolean(),
    truncated: z.boolean(),
    notes: nullable(str(MAX.text)),
  }),
});

const extractedLine = z.strictObject({
  /** `<extractionRunId>.l<n>` (deterministic). */
  id: childId("ex", "l"),
  extractionRunId: idWith("ex"),
  receiptId: idWith("rc"),
  lineNo: count,
  rawText: str(EXTRACTED.rawText),
  description: str(EXTRACTED.description),
  barcode: barcodeDigits.optional(),
  quantity: quantity.optional(),
  quantityUnit: quantityUnit.optional(),
  unitPrice: money.optional(),
  amount: money.optional(),
  discounts: arr(lineDiscount, 20),
  isNonProduct: z.boolean(),
  confidence: fieldConfidence,
});

const proposed = z.strictObject({
  retailerId: retailerSlug.optional(),
  /** D43: the receipt's currency when it is not SGD; every amount in this block is in it. */
  currency: z.literal("MYR").optional(),
  storeLabel: str().optional(),
  purchasedAt: purchaseTime.optional(),
  receiptNumber: str().optional(),
  printedTotal: moneyNonNeg.optional(),
  gstMode: gstMode.optional(),
  gstAmount: money.optional(),
  roundingAdjustment: money,
  reviewLines: arr(reviewLine, MAX.list),
  adjustments: arr(receiptAdjustment, 50),
  reconciliation,
  approvalChecks: arr(approvalCheck, 10),
  duplicateOfReceiptId: idWith("rc").optional(),
});

const EXACT_SOURCES = new Set(["barcode_off", "barcode_cache", "barcode_paid", "receipt_alias", "manual", "scraper_listing"]);
const D15_RULES = ["R1_total_reconciles", "R2_retailer_and_date", "R3_not_duplicate", "R4_all_lines_matched"] as const;

/**
 * G2 H2: what an extraction file must show for `decision: auto_approved` to be believed (pure; used by the
 * schema, so the loader never counts a file whose own contents contradict its decision). Returns the problems.
 * It re-checks the stored result, not the arithmetic: each D15 rule present once and passed, totals within
 * S$0.01, retailer and date present, no duplicate, at least one product line, every product line matched
 * exactly to a product, no `other` line.
 */
export function verifyAutoApproval(data: {
  decision: string;
  proposed: {
    retailerId?: string; purchasedAt?: string; printedTotal?: number; duplicateOfReceiptId?: string; currency?: string;
    reconciliation: { withinTolerance: boolean; difference?: number };
    approvalChecks: ReadonlyArray<{ rule: string; passed: boolean }>;
    reviewLines: ReadonlyArray<{ kind: string; productId?: string; identification?: { matchType: string; source: string } }>;
  };
}): string[] {
  if (data.decision !== "auto_approved") return [];
  const p = data.proposed;
  const problems: string[] = [];
  for (const rule of D15_RULES) {
    const c = p.approvalChecks.filter((x) => x.rule === rule);
    if (c.length !== 1 || !c[0].passed) problems.push(`${rule} is not passed`);
  }
  // D43: any further check (R5 currency) must have passed too.
  for (const c of p.approvalChecks) if (!c.passed && !(D15_RULES as readonly string[]).includes(c.rule)) problems.push(`${c.rule} is not passed`);
  if (p.currency === "MYR" && !p.approvalChecks.some((c) => c.rule === "R5_currency" && c.passed)) problems.push("R5_currency is missing for a ringgit receipt");
  if (!p.reconciliation.withinTolerance || p.reconciliation.difference === undefined || Math.abs(p.reconciliation.difference) > 0.01) {
    problems.push("totals do not reconcile");
  }
  if (p.retailerId === undefined || p.purchasedAt === undefined) problems.push("retailer or date missing");
  if (p.printedTotal === undefined || p.printedTotal <= 0) problems.push("no positive printed total");
  if (p.duplicateOfReceiptId !== undefined) problems.push("marked as a duplicate");
  if (!p.reviewLines.some((l) => l.kind === "product")) problems.push("no product line");
  p.reviewLines.forEach((l, i) => {
    if (l.kind === "other") problems.push(`line ${i + 1} is not a product, fee or deposit`);
    if (l.kind === "product" && !(l.productId !== undefined && l.identification?.matchType === "exact" && EXACT_SOURCES.has(l.identification.source))) {
      problems.push(`line ${i + 1} is not matched exactly`);
    }
  });
  return problems;
}

export const receiptExtraction = defineKind(
  "receipt.extraction",
  idWith("ex"),
  z.strictObject({
    run: extractionRun,
    extracted: extractedReceiptV1.optional(),
    extractedLines: arr(extractedLine, EXTRACTED.lines),
    proposed,
    decision: z.enum(["auto_approved", "needs_review", "duplicate", "failed"]),
    purchaseId: idWith("pu").optional(),
  }),
  (id, data, ctx) => {
    if (data.run.id !== id) fail(ctx, "envelope id must be the run id", ["data", "run", "id"]);
    if (data.run.status !== "succeeded" && data.extracted !== undefined) fail(ctx, "extracted is only allowed when the run succeeded", ["data", "extracted"]);
    if ((data.decision === "auto_approved") !== (data.purchaseId !== undefined)) fail(ctx, "purchaseId is set exactly when decision is auto_approved", ["data", "purchaseId"]);
    const seen = new Set<string>();
    data.extractedLines.forEach((l, i) => {
      if (l.receiptId !== data.run.receiptId || l.extractionRunId !== data.run.id || parentOf(l.id) !== data.run.id) fail(ctx, "line belongs to another receipt or run", ["data", "extractedLines", i]);
      if (seen.has(l.id)) fail(ctx, "duplicate extracted line id", ["data", "extractedLines", i, "id"]);
      seen.add(l.id);
    });
    checkReceiptLines(data.run.receiptId, data.proposed.reviewLines, data.proposed.adjustments, ctx, ["data", "proposed"]);
    data.proposed.reviewLines.forEach((l, i) => {
      if (l.extractedLineId !== undefined && parentOf(l.extractedLineId) !== data.run.id) fail(ctx, "extractedLineId is from another run", ["data", "proposed", "reviewLines", i, "extractedLineId"]);
    });
    if (data.proposed.duplicateOfReceiptId === data.run.receiptId) fail(ctx, "a receipt cannot duplicate itself", ["data", "proposed", "duplicateOfReceiptId"]);
    for (const problem of verifyAutoApproval(data)) fail(ctx, `auto_approved but ${problem}`, ["data", "decision"]);
    if (data.decision === "auto_approved" && data.run.status !== "succeeded") fail(ctx, "auto_approved needs a succeeded run", ["data", "decision"]);
  },
);

export const receiptReview = defineKind(
  "receipt.review",
  idWith("rc"),
  z.strictObject({
    receiptId: idWith("rc"),
    basedOnExtraction: z.number().int().min(1).max(99).optional(),
    // A key that is absent is untouched (the extraction's proposed value stands); `null` is "the reviewer cleared it".
    header: z.strictObject({
      retailerId: retailerSlug.nullable().optional(),
      storeLabel: str().nullable().optional(),
      purchasedAt: purchaseTime.nullable().optional(),
      receiptNumber: str().nullable().optional(),
      printedTotal: moneyNonNeg.nullable().optional(),
      gstMode: gstMode.nullable().optional(),
      gstAmount: money.nullable().optional(),
      roundingAdjustment: money.nullable().optional(),
    }),
    reviewLines: arr(reviewLine, MAX.list),
    adjustments: arr(receiptAdjustment, 50),
    decision: z
      .strictObject({
        status: z.enum(["approved", "rejected", "not_duplicate"]),
        at: isoDateTime,
        purchaseId: idWith("pu").optional(),
        reason: str(MAX.text).optional(),
        acknowledgedDifference: money.optional(),
      })
      .optional(),
  }),
  (id, data, ctx) => {
    if (data.receiptId !== id) fail(ctx, "envelope id must be the receiptId", ["data", "receiptId"]);
    checkReceiptLines(data.receiptId, data.reviewLines, data.adjustments, ctx, ["data"]);
  },
);

// ---- 4.4 Purchases ----

const purchaseLine = z.strictObject({
  /** `<purchaseId>.l<lineNo>` (deterministic, src/core/receipts/purchase.ts). */
  id: childId("pu", "l"),
  purchaseId: idWith("pu"),
  lineNo: count,
  kind: lineKind,
  productId: productRef.optional(),
  description: str(MAX.short * 2),
  identification: identification.optional(),
  quantity: positiveQuantity,
  baseQuantity: positiveQuantity.optional(),
  unitPricePaid: moneyNonNeg,
  lineDiscount: money,
  allocatedAdjustment: money,
  lineTotalPaid: money,
  unitPrice: unitPrice.optional(),
  priceKind: z.literal("paid"),
});

/** D43: what a ringgit receipt printed, and the rate its S$ amounts were converted at when it was saved. */
const purchaseOriginal = z.strictObject({
  currency: z.literal("MYR"),
  myrPerSgd: z.number().refine(isValidRate, { message: "exchange rate must be 1 to 10 with at most 4 decimals" }),
  subtotal: money,
  adjustmentsTotal: money,
  gstAmount: money,
  total: money,
  lines: arr(z.strictObject({ lineNo: count, lineTotalPaid: money, allocatedAdjustment: money }), MAX.list),
});

export const purchaseRecord = defineKind(
  "purchase",
  idWith("pu"),
  z.strictObject({
    id: idWith("pu"),
    householdId,
    receiptId: idWith("rc").optional(),
    source: z.enum(["receipt", "manual"]),
    retailerId: retailerSlug,
    channel: z.enum(["online", "in_store"]),
    purchasedAt: purchaseTime,
    subtotal: money,
    adjustmentsTotal: money,
    gstAmount: money,
    total: money,
    approvedVia: z.enum(["auto", "member"]),
    approvedByMemberId: anyId.optional(),
    lines: arr(purchaseLine, MAX.list),
    createdAt: isoDateTime,
    original: purchaseOriginal.optional(),
  }),
  (id, data, ctx) => {
    sameId("purchase")(id, data, ctx);
    if (data.original) {
      const own = data.lines.map((l) => l.lineNo).join(",");
      if (data.original.lines.map((l) => l.lineNo).join(",") !== own) fail(ctx, "original lines must be the purchase's lines, in order", ["data", "original", "lines"]);
    }
    const lineNos = new Set<number>();
    data.lines.forEach((l, i) => {
      if (l.purchaseId !== id) fail(ctx, "line purchaseId must be this purchase", ["data", "lines", i, "purchaseId"]);
      if (l.id !== `${id}.l${l.lineNo}`) fail(ctx, "line id must be <purchaseId>.l<lineNo>", ["data", "lines", i, "id"]);
      if (lineNos.has(l.lineNo)) fail(ctx, "duplicate lineNo", ["data", "lines", i, "lineNo"]);
      lineNos.add(l.lineNo);
    });
    if ((data.source === "receipt") !== (data.receiptId !== undefined)) fail(ctx, "receiptId is set exactly for receipt purchases", ["data", "receiptId"]);
  },
);

// ---- 4.5 Quotes, 4.6 Prices ----

const quoteSourceUrl = z.union([httpsUrl, z.string().regex(/^nooki:\/\/documents\/[a-z]{2,3}_[0-7][0-9a-hjkmnp-tv-z]{25}$/, "invalid document link")]);

export const quoteRecord = defineKind(
  "quote",
  idWith("qt"),
  z.strictObject({
    ...observationShape,
    // Quotes are typed in S$ (D43 adds ringgit only for receipts and Jaya Grocer shelf prices).
    currency: z.literal("SGD"),
    id: idWith("qt"),
    source: z.enum(["manual_in_store", "manual_online"]),
    sourceUrl: quoteSourceUrl,
    promotion: promotion.optional(),
    extras: applianceOfferExtras.optional(),
  }),
  sameId("quote"),
);

const monthObservation = z.strictObject({
  ...observationShape,
  source: z.literal("scraper"),
  sourceUrl: httpsUrl,
  promotionId: anyId.optional(),
  scrapeRunId: idWith("rn"),
  /** Appliance offer extras (delivery, bundle, landed price), same shape as on a quote. */
  extras: applianceOfferExtras.optional(),
});

export const pricesMonth = defineKind(
  "prices.month",
  z.string().regex(/^[a-z][a-z0-9-]{1,31}\.[a-z]{2,3}_[0-7][0-9a-hjkmnp-tv-z]{25}\.\d{4}-\d{2}$/, "invalid price file key"),
  z.strictObject({
    retailerId: retailerSlug,
    productId: productRef,
    month: monthKey,
    observations: arr(monthObservation, 62),
  }),
  (id, data, ctx) => {
    if (id !== `${data.retailerId}.${data.productId}.${data.month}`) fail(ctx, "envelope id must be <retailer>.<productId>.<month>");
    const seen = new Set<string>();
    data.observations.forEach((o, i) => {
      if (o.retailerId !== data.retailerId || o.productId !== data.productId) fail(ctx, "observation is for another listing", ["data", "observations", i]);
      // D43: a price is in its store's own currency (ringgit for Jaya Grocer, S$ for everyone else).
      if (o.currency !== currencyOfRetailer(data.retailerId)) fail(ctx, "currency is not the store's currency", ["data", "observations", i, "currency"]);
      // G2 M7: a month file holds that SGT month's observations only, each id once.
      const ms = parseIsoTimestamp(o.observedAt);
      if (ms === null || sgtMonthKey(ms) !== data.month) fail(ctx, "observedAt is outside the file's month", ["data", "observations", i, "observedAt"]);
      if (seen.has(o.id)) fail(ctx, "duplicate observation id", ["data", "observations", i, "id"]);
      seen.add(o.id);
    });
  },
);

export const promotionsMonth = defineKind(
  "promotions.month",
  z.string().regex(/^[a-z][a-z0-9-]{1,31}\.\d{4}-\d{2}$/, "invalid promotions key"),
  z.strictObject({ retailerId: retailerSlug, month: monthKey, promotions: arr(promotion, MAX.list) }),
  (id, data, ctx) => {
    if (id !== `${data.retailerId}.${data.month}`) fail(ctx, "envelope id must be <retailer>.<month>");
    data.promotions.forEach((p, i) => {
      if (p.retailerId !== data.retailerId) fail(ctx, "promotion is for another retailer", ["data", "promotions", i]);
    });
  },
);

// ---- 4.7 Shopping, shortlists, assets, documents ----

export const shoppingItem = defineKind(
  "shopping.item",
  idWith("sl"),
  z.strictObject({
    id: idWith("sl"),
    householdId,
    productId: productRef.optional(),
    equivalenceGroupId: refId.optional(),
    freeText: str().optional(),
    quantity: positiveQuantity,
    status: z.enum(["open", "bought", "removed"]),
    source: z.enum(["manual", "replenishment", "recommendation", "telegram"]),
    recommendationId: anyId.optional(),
    bestOffer: z
      .strictObject({
        retailerId: retailerSlug,
        effectivePrice: moneyNonNeg,
        unitPrice,
        observedAt: isoDateTime,
        sourceUrl: httpsUrl,
        priceKind: z.literal("market"),
      })
      .optional(),
    addedByMemberId: anyId.optional(),
    createdAt: isoDateTime,
    doneAt: isoDateTime.optional(),
    purchaseLineId: anyId.optional(),
  }),
  sameId("shopping item"),
);

export const shortlistRecord = defineKind(
  "shortlist",
  idWith("sh"),
  z.strictObject({
    id: idWith("sh"),
    householdId,
    name: nonEmptyStr(),
    categoryId: refId,
    urgency: z.enum(["replace_broken", "planned", "browsing"]),
    budgetMax: moneyNonNeg.optional(),
    status: z.enum(["open", "decided", "abandoned"]),
    decidedProductId: productRef.optional(),
    items: arr(
      z.strictObject({
        shortlistId: idWith("sh"),
        productId: productRef,
        notes: str(MAX.text).optional(),
        rank: count,
        addedByMemberId: anyId,
        addedAt: isoDateTime,
      }),
      50,
    ),
    createdByMemberId: anyId,
    createdAt: isoDateTime,
  }),
  (id, data, ctx) => {
    sameId("shortlist")(id, data, ctx);
    data.items.forEach((it, i) => {
      if (it.shortlistId !== id) fail(ctx, "item shortlistId must be this shortlist", ["data", "items", i, "shortlistId"]);
    });
  },
);

const assetStatusDates = {
  disposedOn: isoDate.optional(),
};

export const assetRecord = defineKind(
  "asset",
  idWith("as"),
  z.strictObject({
    id: idWith("as"),
    householdId,
    productId: productRef.optional(),
    categoryId: refId,
    brand: nonEmptyStr(),
    modelNumber: nonEmptyStr(),
    nickname: str().optional(),
    room: str().optional(),
    serialNumber: str().optional(),
    purchaseLineId: anyId.optional(),
    purchasePrice: moneyNonNeg.optional(),
    retailerId: retailerSlug.optional(),
    /** Where it was bought when that shop is not in the store list ("Other"). */
    retailerName: str().optional(),
    purchasedOn: isoDate.optional(),
    installedOn: isoDate.optional(),
    /** Free gifts that come with the purchase (vouchers, add-ons) and whether they have arrived. */
    freebies: str(MAX.text).optional(),
    freebiesReceived: z.boolean().optional(),
    status: z.enum(["active", "disposed", "sold"]),
    ...assetStatusDates,
    notes: str(MAX.text).optional(),
    warranties: arr(
      z.strictObject({
        id: anyId,
        assetId: idWith("as"),
        kind: z.enum(["manufacturer", "extended", "retailer"]),
        provider: nonEmptyStr(),
        startsOn: isoDate,
        endsOn: isoDate,
        coverage: str(MAX.text).optional(),
        claimContact: str().optional(),
        documentId: idWith("dc").optional(),
      }),
      20,
    ),
    documents: arr(
      z.strictObject({
        assetId: idWith("as"),
        documentId: idWith("dc"),
        role: z.enum(["receipt", "manual", "warranty_card", "installation", "service_report", "photo"]),
      }),
      50,
    ),
    serviceRecords: arr(
      z.strictObject({
        id: anyId,
        assetId: idWith("as"),
        serviceType: z.enum(["installation", "maintenance", "repair", "inspection"]),
        performedOn: isoDate,
        provider: str().optional(),
        cost: moneyNonNeg.optional(),
        description: str(MAX.text),
        documentId: idWith("dc").optional(),
        createdByMemberId: anyId,
      }),
      200,
    ),
    reminders: arr(
      z.strictObject({
        id: anyId,
        householdId,
        assetId: idWith("as").optional(),
        kind: z.enum(["warranty_expiry", "maintenance", "custom"]),
        title: nonEmptyStr(),
        intervalMonths: z.number().int().min(1).max(600).optional(),
        dueOn: isoDate,
        leadDays: z.number().int().min(0).max(365),
        lastCompletedOn: isoDate.optional(),
        active: z.boolean(),
      }),
      50,
    ),
    createdAt: isoDateTime,
  }),
  (id, data, ctx) => {
    sameId("asset")(id, data, ctx);
    const own = (assetId: string | undefined) => assetId === undefined || assetId === id;
    data.warranties.forEach((w, i) => { if (!own(w.assetId)) fail(ctx, "assetId must be this asset", ["data", "warranties", i, "assetId"]); });
    data.documents.forEach((d, i) => { if (!own(d.assetId)) fail(ctx, "assetId must be this asset", ["data", "documents", i, "assetId"]); });
    data.serviceRecords.forEach((s, i) => { if (!own(s.assetId)) fail(ctx, "assetId must be this asset", ["data", "serviceRecords", i, "assetId"]); });
    data.reminders.forEach((r, i) => { if (!own(r.assetId)) fail(ctx, "assetId must be this asset", ["data", "reminders", i, "assetId"]); });
  },
);

export const documentRecord = defineKind(
  "document",
  idWith("dc"),
  z.strictObject({
    id: idWith("dc"),
    householdId,
    kind: z.enum(["receipt", "price_tag", "manual", "warranty_card", "invoice", "service_report", "photo"]),
    storagePath: z.string().regex(/^files\/\d{4}-\d{2}\/[a-z]{2,3}_[0-7][0-9a-hjkmnp-tv-z]{25}\.(?:jpg|pdf)$/, "invalid storage path"),
    mimeType: z.enum(["image/jpeg", "application/pdf"]),
    byteSize: z.number().int().min(1).max(10_000_000),
    sha256: sha256Hex,
    captureChannel,
    uploadedByMemberId: anyId.optional(),
    createdAt: isoDateTime,
  }),
  (id, data, ctx) => {
    sameId("document")(id, data, ctx);
    // G2 M7: the folder month is the id's month (paths.ts files/<month>/<dc>), not any month.
    if (data.storagePath !== `files/${monthKeyFromId(id)}/${id}.${data.mimeType === "application/pdf" ? "pdf" : "jpg"}`) {
      fail(ctx, "storagePath must be files/<id month>/<id>.<ext> matching mimeType", ["data", "storagePath"]);
    }
  },
);

// ---- 4.8 Barcode lookups ----

const lookupId = idWith("bl");

export const lookupRequest = defineKind(
  "lookup.request",
  lookupId,
  z.strictObject({ gtin14, requestedAt: isoDateTime }),
);

export const lookupResult = defineKind(
  "lookup.result",
  lookupId,
  z.strictObject({
    gtin14,
    status: z.enum(["found", "not_found", "error"]),
    draft: z
      .strictObject({
        brand: str().optional(),
        name: str().optional(),
        quantityText: str().optional(),
        packSize: packSize.optional(),
        imageUrl: httpsUrl.optional(),
      })
      .optional(),
    source: z.literal("barcode_off"),
    fetchedAt: isoDateTime,
  }),
  (_id, data, ctx) => {
    if (data.status !== "found" && data.draft !== undefined) fail(ctx, "draft is only allowed when status is found", ["data", "draft"]);
  },
);

// ---- 4.9 Notifications, state, runs, audit ----

export const notificationRecord = defineKind(
  "notification",
  idWith("nt"),
  z.strictObject({
    id: idWith("nt"),
    householdId,
    eventType: notificationEventType,
    dedupeKey: nonEmptyStr(),
    title: nonEmptyStr(),
    body: str(4000),
    deepLink: appLink.optional(),
    productId: productRef.optional(),
    assetId: idWith("as").optional(),
    receiptId: idWith("rc").optional(),
    readAt: isoDateTime.optional(),
    createdAt: isoDateTime,
    delivery: z.strictObject({
      channel: z.literal("telegram"),
      status: deliveryStatus,
      attempts: z.number().int().min(0).max(100),
      sentAt: isoDateTime.optional(),
      lastError: str(MAX.text).optional(),
    }),
  }),
  sameId("notification"),
);

export const stateAlerts = defineKind(
  "state.alerts",
  SINGLETON("alerts"),
  z.strictObject({
    sentKeys: safeRecord(isoDateTime).refine(maxEntries(5000), { message: "too many keys" }),
    lastDigestWeek: str(20).optional(),
  }),
);

export const stateScrapers = defineKind(
  "state.scrapers",
  SINGLETON("scrapers"),
  z.strictObject({
    stores: z
      .record(
        retailerSlug,
        z.strictObject({
          lastOutcome: z.enum(["ok", "partial", "blocked_by_site", "rate_limited", "tls_error", "robots_disallowed", "off"]),
          lastOutcomeAt: isoDateTime,
          consecutiveFailures: count,
          circuitOpenUntil: isoDateTime.optional(),
          robotsSha256: sha256Hex.optional(),
          disabledReason: str(MAX.text).optional(),
          lastRunId: idWith("rn").optional(),
        }),
      )
      .refine(maxEntries(20), { message: "too many stores" }),
  }),
);

export const runRecord = defineKind(
  "run",
  idWith("rn"),
  z.strictObject({
    workflow: z.enum(["receipt-reader", "scraper", "alerts", "barcode-lookup"]),
    startedAt: isoDateTime,
    finishedAt: isoDateTime,
    status: z.enum(["succeeded", "partial", "failed"]),
    summary: safeRecord(z.union([str(), z.number().min(-1e12).max(1e12)]))
      .refine(maxEntries(100), { message: "too many entries" }),
    scrape: scrapeRun.optional(),
    error: str(MAX.text).optional(),
    codeSha: gitSha,
  }),
);

export const auditRecord = defineKind(
  "audit",
  idWith("au"),
  z.strictObject({
    id: idWith("au"),
    householdId,
    actorMemberId: anyId.optional(),
    actorKind: z.enum(["member", "system", "job"]),
    tableName: nonEmptyStr(),
    recordId: anyId,
    action: z.enum(["insert", "update", "delete", "approve", "reject", "restore", "merge"]),
    before: jsonObject.optional(),
    after: jsonObject.optional(),
    changedFields: arr(nonEmptyStr(), 100),
    reason: str(MAX.text).optional(),
    createdAt: isoDateTime,
  }),
  sameId("audit entry"),
);

// ---- repo marker (contract 2.4): not an envelope ----

export const repoMarker = z.strictObject({
  format: z.string().max(MAX.short),
  version: z.number().int().min(1).max(1_000_000),
  createdAt: isoDateTime,
  timezone: z.literal("Asia/Singapore"),
});

// ---- registry ----

export const RECORD_SCHEMAS = {
  "settings.profile": settingsProfile,
  "settings.alerts": settingsAlerts,
  "settings.scrapers": settingsScrapers,
  "settings.jobs": settingsJobs,
  member: memberRecord,
  product: productRecord,
  appliance: applianceRecord,
  barcode: barcodeRecord,
  star: starRecord,
  alias: aliasRecord,
  listing: listingRecord,
  "listing.candidates": candidatesRecord,
  "receipt.capture": receiptCapture,
  "receipt.retry": receiptRetry,
  "receipt.extraction": receiptExtraction,
  "receipt.review": receiptReview,
  purchase: purchaseRecord,
  quote: quoteRecord,
  "prices.month": pricesMonth,
  "promotions.month": promotionsMonth,
  "lookup.request": lookupRequest,
  "lookup.result": lookupResult,
  "shopping.item": shoppingItem,
  shortlist: shortlistRecord,
  asset: assetRecord,
  document: documentRecord,
  notification: notificationRecord,
  "state.alerts": stateAlerts,
  "state.scrapers": stateScrapers,
  run: runRecord,
  audit: auditRecord,
} as const;

export type RecordKind = keyof typeof RECORD_SCHEMAS;
export const RECORD_KINDS = Object.keys(RECORD_SCHEMAS) as RecordKind[];
export type StoredRecord<K extends RecordKind> = z.infer<(typeof RECORD_SCHEMAS)[K]["record"]>;
export type Tombstone<K extends RecordKind> = z.infer<(typeof RECORD_SCHEMAS)[K]["tombstone"]>;
export type RecordData<K extends RecordKind> = StoredRecord<K>["data"];

export function isRecordKind(k: unknown): k is RecordKind {
  return typeof k === "string" && Object.prototype.hasOwnProperty.call(RECORD_SCHEMAS, k);
}
