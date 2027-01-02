import type { ApprovalRuleId, ExtractedLine, ReceiptStatus } from "@/core/domain/types";

/** Pure helpers for receipt capture and review (CAP-*, EXT-02, REV-03). No dataset access here. */

export const STATUS_LABEL: Record<ReceiptStatus, string> = {
  auto_approved: "Auto-approved",
  approved: "Approved",
  needs_review: "To check",
  processing: "Being read",
  duplicate: "Duplicate",
  rejected: "Rejected",
};

export const STATUS_TONE: Record<ReceiptStatus, "neutral" | "positive" | "warning" | "negative" | "accent"> = {
  auto_approved: "positive",
  approved: "positive",
  needs_review: "warning",
  processing: "accent",
  duplicate: "neutral",
  rejected: "negative",
};

export const RULE_LABEL: Record<ApprovalRuleId, string> = {
  R1_total_reconciles: "Lines add up to the printed total",
  R2_retailer_and_date: "Store and date found",
  R3_not_duplicate: "Not a duplicate of another receipt",
  R4_all_lines_matched: "Every line matched to a product",
  R5_currency: "Ringgit receipt has an exchange rate",
};

/** A check's saved detail in plain words. The receipt job writes the terse form, so this is done on screen. */
export function plainDetail(detail: string): string {
  const sum = /^(?:Computed|Lines sum) ((?:S\$|RM)[\d,.]+) vs printed ((?:S\$|RM)[\d,.]+) \(diff ((?:S\$|RM)[\d,.]+)\)$/.exec(detail);
  if (sum) return sum[1] === sum[2] ? `Lines and printed total are both ${sum[1]}` : `Lines add up to ${sum[1]}, the receipt says ${sum[2]} (${sum[3]} apart)`;
  const missing = /^Missing (.+)$/.exec(detail);
  if (missing) return `No ${missing[1].replace("retailer", "store").replace(" and ", " or ")} found`;
  const lines = /^Unmatched line\(s\): (.+)$/.exec(detail);
  if (lines) return `${/[,and]/.test(lines[1]) ? "Lines" : "Line"} ${lines[1]} not matched to a product`;
  const count = /^(\d+) product lines have no matched product$/.exec(detail);
  if (count) return `${count[1]} ${count[1] === "1" ? "item" : "items"} not matched to a product`;
  return detail;
}

/** Smallest unit of money: avoid float drift when summing. */
export const cents = (n: number) => Math.round(n * 100);
export const fromCents = (c: number) => c / 100;
export const round2 = (n: number) => fromCents(cents(n));

/** Quantity × unit price − line discount, to the cent. */
export function lineAmount(quantity: number, unitPrice: number, discount = 0): number {
  return fromCents(Math.round(quantity * unitPrice * 100) - cents(discount));
}

export interface ReconcileResult {
  linesTotal: number;
  adjustmentsTotal: number;
  gstAdded: number;
  computedTotal: number;
  printedTotal?: number;
  difference?: number;
  withinTolerance: boolean;
}

/** EXT-02: code sums lines, adjustments and GST added (exclusive receipts only) and compares to the printed total. */
export function reconcile(lineTotals: number[], adjustments: number[], printedTotal?: number, gstAdded = 0): ReconcileResult {
  const linesTotal = fromCents(lineTotals.reduce((s, n) => s + cents(n), 0));
  const adjustmentsTotal = fromCents(adjustments.reduce((s, n) => s + cents(n), 0));
  const computedTotal = fromCents(cents(linesTotal) + cents(adjustmentsTotal) + cents(gstAdded));
  if (printedTotal === undefined || Number.isNaN(printedTotal)) {
    return { linesTotal, adjustmentsTotal, gstAdded, computedTotal, withinTolerance: false };
  }
  const difference = fromCents(cents(printedTotal) - cents(computedTotal));
  return {
    linesTotal,
    adjustmentsTotal,
    gstAdded,
    computedTotal,
    printedTotal,
    difference,
    withinTolerance: Math.abs(cents(printedTotal) - cents(computedTotal)) <= 1,
  };
}

/** Time in Singapore, e.g. "17 Nov 2026, 9:41 am". */
export function formatDateTime(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Singapore",
  })
    .format(date)
    .replace("Sept", "Sep");
}

/** Plain JSON shape passed from server pages to the client components. */
export interface ReceiptSummary {
  id: string;
  status: ReceiptStatus;
  storeName: string;
  /** ISO date-time used for sorting and display, if known. */
  when?: string;
  total?: number;
  /** D43: the currency `total` is in (absent: S$). */
  currency?: "SGD" | "MYR";
  itemCount: number;
  /** Failed approval checks, in words. */
  problems: string[];
  duplicateOfId?: string;
  duplicateOfLabel?: string;
  channel: string;
}

export const CHANNEL_LABEL: Record<string, string> = {
  app_camera: "Camera",
  app_upload_image: "Image upload",
  app_upload_pdf: "PDF upload",
  telegram: "Telegram",
  manual_entry: "Manual entry",
};

export type SampleOutcome = "auto" | "review" | "duplicate";

/** The reader was unsure of some part of the line. */
export const isLowConfidence = (l: Pick<ExtractedLine, "confidence">): boolean =>
  Math.min(l.confidence.description, l.confidence.quantity, l.confidence.unitPrice, l.confidence.amount) < 0.8;
