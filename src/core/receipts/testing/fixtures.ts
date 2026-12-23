// Test fixtures for the receipt rules (synthetic data only; no real receipts).
import type { ExtractedReceiptV1, ExtractionRun } from "../../domain/types.ts";
import type { LineCents, MatchContext } from "../types.ts";

export const RC = "rc_01jfz3k9q8w2c7d5x0m4t6v1bn";
export const RC_EARLIER = "rc_01jfz000000000000000000000";
export const RC_LATER = "rc_01jg0000000000000000000000";
export const PR_MILK = "pr_01jfz3k9q8w2c7d5x0m4t6v1aa";
export const PR_EGGS = "pr_01jfz3k9q8w2c7d5x0m4t6v1ab";
export const MILK_GTIN = "09556001012340"; // valid check digit
/** The job's clock in these tests: 21 Dec 2026 19:00 SGT, just after the fixture receipt. */
export const NOW_MS = Date.parse("2026-12-21T19:00:00+08:00");

const CONF = { description: 0.99, quantity: 0.99, unitPrice: 0.99, amount: 0.99 };

type XLine = ExtractedReceiptV1["lines"][number];

export function xline(p: Partial<XLine> & { lineNo: number; description: string; amount: number | null }): XLine {
  return {
    rawText: p.description.toUpperCase(),
    barcode: null,
    quantity: 1,
    quantityUnit: "each",
    unitPrice: p.amount,
    discounts: [],
    isNonProduct: false,
    confidence: CONF,
    ...p,
  };
}

/** FairPrice receipt: milk 2 × 3.95 = 7.90 less 0.50 promo, eggs 3.20, bag 0.05 → 10.65 (GST inclusive). */
export function extracted(over: Partial<ExtractedReceiptV1> = {}): ExtractedReceiptV1 {
  return {
    retailer: { name: "NTUC FAIRPRICE CO-OPERATIVE LTD", branch: "Junction 8", uen: null, confidence: 0.99 },
    transaction: { date: "2026-12-21", time: "18:42", receiptNumber: "FP 0012345", confidence: 0.99 },
    lines: [
      xline({ lineNo: 1, description: "Meiji Fresh Milk 2L", rawText: "MEIJI FRESH MILK 2L", barcode: MILK_GTIN, quantity: 2, unitPrice: 3.95, amount: 7.9, discounts: [{ label: "Promo", amount: 0.5 }] }),
      xline({ lineNo: 2, description: "Pasar Fresh Eggs 10s", rawText: "PASAR FRESH EGGS 10S", amount: 3.2 }),
      xline({ lineNo: 3, description: "Carrier bag charge", rawText: "CARRIER BAG CHARGE", amount: 0.05, isNonProduct: true }),
    ],
    adjustments: [],
    totals: { subtotal: 10.65, gstMode: "inclusive", gstAmount: 0.88, gstRate: 0.09, total: 10.65, confidence: 0.99 },
    tenders: [{ method: "visa", amount: 10.65 }],
    documentQuality: { isReceipt: true, legible: true, truncated: false, notes: null },
    ...over,
  };
}

export function run(over: Partial<ExtractionRun> = {}): ExtractionRun {
  return {
    id: "ex_01jfz3k9q8w2c7d5x0m4t6v1bn",
    receiptId: RC,
    provider: "claude-code-action",
    model: "sonnet",
    promptVersion: "r1",
    schemaVersion: "1",
    status: "succeeded",
    startedAt: "2026-12-21T19:00:00+08:00",
    ...over,
  };
}

export function matchContext(): Omit<MatchContext, "retailerId"> {
  return {
    barcodes: new Map([[MILK_GTIN, PR_MILK]]),
    aliases: [{ retailerId: "fairprice", normalisedText: "pasar fresh eggs 10s", productId: PR_EGGS, matchType: "exact" }],
    knownProductIds: new Set([PR_MILK, PR_EGGS]),
  };
}

export function line(lineNo: number, lineTotal: number, p: Partial<LineCents> = {}): LineCents {
  return { lineNo, kind: "product", lineTotal, lineDiscount: 0, ...p };
}
