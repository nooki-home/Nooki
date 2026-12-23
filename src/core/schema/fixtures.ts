// Valid sample records for every kind, shared by the schema and path tests. Not imported by app code.

import { createUlidGenerator } from "../ids.ts";
import type { RecordKind } from "./records.ts";

const NOW = Date.parse("2026-12-21T02:00:00Z");
export const T = "2026-12-21T10:02:00+08:00";
// Deterministic ids: a seeded byte source, so every test run sees the same fixture ids. (Random ids made a
// "change the last character to z" test a no-op 1 run in 32: the G2 flaky test.)
let seed = 0x2545f491;
const seededBytes = (n: number): Uint8Array =>
  Uint8Array.from({ length: n }, () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed >>> 24;
  });
const ulid = createUlidGenerator(seededBytes);
export const id = (prefix: string, offset = 0): string => `${prefix}_${ulid(NOW + offset)}`;

export const ids = {
  pr: id("pr", 1), ap: id("ap", 2), rc: id("rc", 3), ex: id("ex", 4), pu: id("pu", 5), qt: id("qt", 6),
  al: id("al", 7), sl: id("sl", 8), sh: id("sh", 9), as: id("as", 10), dc: id("dc", 11), nt: id("nt", 12),
  au: id("au", 13), rn: id("rn", 14), bl: id("bl", 15), mb: id("mb", 17),
};
export const MONTH = "2026-12";
/** Deterministic child ids (receipt line, extracted line, purchase line). */
export const childIds = { line: `${ids.rc}.l1`, extractedLine: `${ids.ex}.l1`, purchaseLine: `${ids.pu}.l1` };

const env = (_kind: string, envId: string, data: unknown) => ({
  _kind, _v: 1, id: envId, updatedAt: 1766282520000, updatedBy: "dev_3fa9c2d1", data,
});

export const packSize = { packQuantity: 1, packUnit: "l", packCount: 1, baseUnit: "ml", baseQuantity: 1000, label: "1 L" };
export const unitPrice = { perBaseUnit: 0.00495, baseUnit: "ml", displayValue: 0.495, displayBasis: { baseUnit: "ml", per: 100, label: "per 100 ml" } };
const identification = { source: "manual", confidence: 1, matchType: "exact" };
const confidence = { description: 0.9, quantity: 0.9, unitPrice: 0.9, amount: 0.9 };

export const observation = {
  id: id("po", 20), retailerId: "fairprice", productId: ids.pr, source: "scraper", observedAt: "2026-12-21T01:14:09+08:00",
  channel: "online", currency: "SGD", shelfPrice: 5.45, effectivePrice: 4.95, membershipRequired: false,
  availability: "in_stock", packSize, unitPrice, matchType: "exact", validationStatus: "valid", validationFlags: [],
  priceKind: "market", sourceAdapter: "fairprice@1.0.0", sourceUrl: "https://www.fairprice.com.sg/product/milk-123",
  scrapeRunId: ids.rn,
};

const reviewLine = {
  id: childIds.line, receiptId: ids.rc, extractedLineId: childIds.extractedLine, lineNo: 1, kind: "product", description: "MILK 1L", quantity: 1, unitPrice: 4.95,
  lineDiscount: 0, lineTotal: 4.95, productId: ids.pr, identification, suggestions: [],
};
const reconciliation = { linesTotal: 4.95, adjustmentsTotal: 0, gstAdded: 0, computedTotal: 4.95, printedTotal: 4.95, difference: 0, withinTolerance: true };
const asset = { id: ids.as, householdId: "hh_me", categoryId: "refrigerator", brand: "Acme", modelNumber: "X1", status: "active", warranties: [], documents: [], serviceRecords: [], reminders: [], createdAt: T };
const product = { id: ids.pr, categoryId: "dairy", name: "Milk", packSize, isVariableWeight: false, barcodes: [], identSource: "manual", identConfidence: 1, createdAt: T, domain: "grocery" };

/** One valid record per kind, with the path that file lives at. */
export const SAMPLES: Record<RecordKind, { path: string; value: Record<string, unknown> }> = {
  "settings.profile": { path: "settings/profile.json", value: env("settings.profile", "profile", { id: "hh_me", name: "Me", currency: "SGD", timezone: "Asia/Singapore", gstRate: 0.09, membershipPrograms: ["NTUC Link"], createdAt: T }) },
  "settings.alerts": { path: "settings/alerts.json", value: env("settings.alerts", "alerts", { telegramEnabled: true, quietStart: "22:00", quietEnd: "08:00", rules: [{ eventType: "price_drop", enabled: true, params: { dropPct: 10 } }] }) },
  "settings.scrapers": { path: "settings/scrapers.json", value: env("settings.scrapers", "scrapers", { stores: [{ retailerId: "fairprice", adapterKey: "fairprice", enabled: true, termsReviewedAt: T, minIntervalMs: 3000, maxListingsPerRun: 50 }] }) },
  "settings.jobs": { path: "settings/jobs.json", value: env("settings.jobs", "jobs", { receiptModel: "sonnet", maxReceiptsPerRun: 5 }) },
  member: { path: `members/${ids.mb}.json`, value: env("member", ids.mb, { householdId: "hh_me", userId: ids.mb, displayName: "Me", status: "active", joinedAt: T }) },
  product: { path: `products/${ids.pr}.json`, value: env("product", ids.pr, product) },
  appliance: { path: `appliances/${ids.ap}.json`, value: env("appliance", ids.ap, { ...product, id: ids.ap, domain: "appliance", applianceCategory: "refrigerator", modelNumber: "X1", spec: { energyTicks: 4, capacityL: 300, extra: { colour: "grey" } } }) },
  barcode: { path: "barcodes/09556001012345.json", value: env("barcode", "09556001012345", { gtin14: "09556001012345", productId: ids.pr, symbology: "ean13" }) },
  star: { path: `stars/${ids.pr}.json`, value: env("star", ids.pr, { alertDropPct: 10, createdAt: T, householdId: "hh_me", includeEquivalents: false, productId: ids.pr }) },
  alias: { path: `aliases/${ids.al}.json`, value: env("alias", ids.al, { id: ids.al, householdId: "hh_me", retailerId: "fairprice", normalisedText: "milk 1l", productId: ids.pr, matchType: "exact", source: "receipt_alias", confidence: 1 }) },
  listing: { path: `listings/fairprice/${ids.pr}.json`, value: env("listing", `fairprice.${ids.pr}`, { id: id("ls", 30), retailerId: "fairprice", productId: ids.pr, retailerSku: "123", url: "https://www.fairprice.com.sg/product/milk-123", titleRaw: "Milk 1L", active: true, lastSeenAt: T }) },
  "listing.candidates": { path: `candidates/fairprice/${ids.pr}.json`, value: env("listing.candidates", `fairprice.${ids.pr}`, { productId: ids.pr, retailerId: "fairprice", searchedAt: T, results: [{ url: "https://www.fairprice.com.sg/product/milk-123", titleRaw: "Milk", priceSeen: 4.95 }] }) },
  "receipt.capture": { path: `inbox/${MONTH}/${ids.rc}/capture.json`, value: env("receipt.capture", ids.rc, { receiptId: ids.rc, captureChannel: "app_camera", pages: [{ path: `inbox/${MONTH}/${ids.rc}/p1.jpg`, mimeType: "image/jpeg", byteSize: 300000, sha256: "a".repeat(64), width: 1200, height: 2400 }], capturedAt: T }) },
  "receipt.retry": { path: `inbox/${MONTH}/${ids.rc}/retry-1.json`, value: env("receipt.retry", ids.rc, { receiptId: ids.rc, n: 1, model: "opus", reason: "blurry" }) },
  "receipt.extraction": {
    path: `receipts/${MONTH}/${ids.rc}/extraction-1.json`,
    value: env("receipt.extraction", ids.ex, {
      run: { id: ids.ex, receiptId: ids.rc, provider: "claude-code-action", model: "sonnet", promptVersion: "r1", schemaVersion: "1", status: "succeeded", startedAt: T, finishedAt: T },
      extracted: {
        retailer: { name: "FairPrice", branch: null, uen: null, confidence: 0.9 },
        transaction: { date: "2026-12-21", time: "09:30", receiptNumber: "123", confidence: 0.9 },
        lines: [{ lineNo: 1, rawText: "MILK 1L", description: "Milk 1L", barcode: null, quantity: 1, quantityUnit: "each", unitPrice: 4.95, amount: 4.95, discounts: [{ label: "promo", amount: 0.5 }], isNonProduct: false, confidence }],
        adjustments: [], totals: { subtotal: 4.95, gstMode: "inclusive", gstAmount: 0.41, gstRate: 0.09, total: 4.95, confidence: 0.9 }, tenders: [{ method: "card", amount: 4.95 }],
        documentQuality: { isReceipt: true, legible: true, truncated: false, notes: null },
      },
      extractedLines: [{ id: childIds.extractedLine, extractionRunId: ids.ex, receiptId: ids.rc, lineNo: 1, rawText: "MILK", description: "Milk", discounts: [], isNonProduct: false, confidence }],
      proposed: { roundingAdjustment: 0, reviewLines: [reviewLine], adjustments: [], reconciliation, approvalChecks: [{ rule: "R1_total_reconciles", passed: true }] },
      decision: "needs_review",
    }),
  },
  "receipt.review": { path: `receipts/${MONTH}/${ids.rc}/review.json`, value: env("receipt.review", ids.rc, { receiptId: ids.rc, basedOnExtraction: 1, header: { retailerId: "fairprice", printedTotal: 4.95 }, reviewLines: [reviewLine], adjustments: [], decision: { status: "approved", at: T, purchaseId: ids.pu, acknowledgedDifference: 0 } }) },
  purchase: { path: `purchases/${MONTH}/${ids.pu}.json`, value: env("purchase", ids.pu, { id: ids.pu, householdId: "hh_me", receiptId: ids.rc, source: "receipt", retailerId: "fairprice", channel: "in_store", purchasedAt: T, subtotal: 4.95, adjustmentsTotal: 0, gstAmount: 0, total: 4.95, approvedVia: "member", lines: [{ id: childIds.purchaseLine, purchaseId: ids.pu, lineNo: 1, kind: "product", productId: ids.pr, description: "Milk", quantity: 1, unitPricePaid: 4.95, lineDiscount: 0, allocatedAdjustment: 0, lineTotalPaid: 4.95, unitPrice, priceKind: "paid" }], createdAt: T }) },
  quote: { path: `quotes/${MONTH}/${ids.qt}.json`, value: env("quote", ids.qt, { ...Object.fromEntries(Object.entries(observation).filter(([k]) => k !== "scrapeRunId")), id: ids.qt, source: "manual_in_store", sourceUrl: `nooki://documents/${ids.dc}`, extras: { bundledItems: [], landedPrice: 5.45 } }) },
  "prices.month": { path: `prices/${MONTH}/fairprice/${ids.pr}.json`, value: { ...env("prices.month", `fairprice.${ids.pr}.${MONTH}`, { month: MONTH, productId: ids.pr, retailerId: "fairprice", observations: [observation] }), updatedBy: "action:scraper" } },
  "promotions.month": { path: `promotions/${MONTH}/fairprice.json`, value: { ...env("promotions.month", `fairprice.${MONTH}`, { retailerId: "fairprice", month: MONTH, promotions: [{ id: id("pm", 60), retailerId: "fairprice", type: "percent_off", descriptionRaw: "10% off", percentOff: 10, sourceUrl: "https://www.fairprice.com.sg/promo", observedAt: T }] }), updatedBy: "action:scraper" } },
  "lookup.request": { path: "lookups/09556001012345.json", value: env("lookup.request", ids.bl, { gtin14: "09556001012345", requestedAt: T }) },
  "lookup.result": { path: "lookups/09556001012345.result.json", value: { ...env("lookup.result", ids.bl, { gtin14: "09556001012345", status: "found", draft: { name: "Milk", packSize }, source: "barcode_off", fetchedAt: T }), updatedBy: "action:barcode-lookup" } },
  "shopping.item": { path: `shopping/${ids.sl}.json`, value: env("shopping.item", ids.sl, { id: ids.sl, householdId: "hh_me", productId: ids.pr, quantity: 2, status: "open", source: "manual", createdAt: T }) },
  shortlist: { path: `shortlists/${ids.sh}.json`, value: env("shortlist", ids.sh, { id: ids.sh, householdId: "hh_me", name: "Fridge", categoryId: "refrigerator", urgency: "planned", status: "open", items: [{ shortlistId: ids.sh, productId: ids.ap, rank: 1, addedByMemberId: ids.mb, addedAt: T }], createdByMemberId: ids.mb, createdAt: T }) },
  asset: { path: `assets/${ids.as}.json`, value: env("asset", ids.as, { ...asset, warranties: [{ id: id("wr", 70), assetId: ids.as, kind: "manufacturer", provider: "Acme", startsOn: "2026-12-01", endsOn: "2028-12-01" }], documents: [{ assetId: ids.as, documentId: ids.dc, role: "manual" }] }) },
  document: { path: `documents/${MONTH}/${ids.dc}.json`, value: env("document", ids.dc, { id: ids.dc, householdId: "hh_me", kind: "manual", storagePath: `files/${MONTH}/${ids.dc}.pdf`, mimeType: "application/pdf", byteSize: 1000, sha256: "b".repeat(64), captureChannel: "app_upload_pdf", createdAt: T }) },
  notification: { path: `notifications/${MONTH}/${ids.nt}.json`, value: { ...env("notification", ids.nt, { id: ids.nt, householdId: "hh_me", eventType: "price_drop", dedupeKey: "k", title: "Drop", body: "Milk is cheaper", deepLink: `/groceries/${ids.pr}`, createdAt: T, delivery: { channel: "telegram", status: "pending", attempts: 0 } }), updatedBy: "action:alerts" } },
  "state.alerts": { path: "state/alerts.json", value: { ...env("state.alerts", "alerts", { sentKeys: { k: T }, lastDigestWeek: "2026-W51" }), updatedBy: "action:alerts" } },
  "state.scrapers": { path: "state/scrapers.json", value: { ...env("state.scrapers", "scrapers", { stores: { fairprice: { lastOutcome: "ok", lastOutcomeAt: T, consecutiveFailures: 0 } } }), updatedBy: "action:scraper" } },
  run: { path: `runs/${MONTH}/${ids.rn}.json`, value: { ...env("run", ids.rn, { workflow: "scraper", startedAt: T, finishedAt: T, status: "succeeded", summary: { fetched: 3, note: "ok" }, codeSha: "c".repeat(40) }), updatedBy: "action:scraper" } },
  audit: { path: `audit/${MONTH}/${ids.au}.json`, value: env("audit", ids.au, { id: ids.au, householdId: "hh_me", actorKind: "member", tableName: "purchase", recordId: ids.pu, action: "approve", before: { total: 4.9 }, after: { total: 4.95 }, changedFields: ["total"], createdAt: T }) },
};
