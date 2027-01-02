// Receipt pipeline types. Contract shapes (data-contract.md §4.3) use the contract's field names and
// money in SGD dollars (C6) so they line up with the zod schemas in src/core/schema. Everything the
// rules compute internally is integer cents (`Cents`), converted at the edges only.
import type {
  ApprovalCheck,
  ExtractedLine,
  ExtractedReceiptV1,
  ExtractionRun,
  GstMode,
  Id,
  LineKind,
  ReceiptAdjustment,
  ReceiptAdjustmentKind,
  ReceiptStatus,
  Reconciliation,
  ReviewLine,
} from "../domain/types.ts";
import type { Cents } from "../money.ts";

export type { Cents };

// ───────────────────────── contract shapes (data of each file) ─────────────────────────

export type CaptureChannelV1 = "app_camera" | "app_upload_image" | "app_upload_pdf" | "manual_entry";

export interface CapturePage {
  path: string;
  mimeType: "image/jpeg" | "application/pdf";
  byteSize: number;
  sha256: string;
  width?: number;
  height?: number;
}

/** `inbox/YYYY-MM/<rc>/capture.json` data. */
export interface CaptureData {
  receiptId: Id;
  captureChannel: CaptureChannelV1;
  pages: CapturePage[];
  capturedAt: string;
}

/** `inbox/YYYY-MM/<rc>/retry-<n>.json` data. */
export interface RetryData {
  receiptId: Id;
  n: number;
  model?: "sonnet" | "opus";
  reason: string;
}

export type ExtractionDecision = "auto_approved" | "needs_review" | "duplicate" | "failed";

/** `proposed` block of an extraction file: deterministic output of src/core/receipts. */
export interface ProposedReceipt {
  retailerId?: Id;
  /** D43: present (MYR) when the receipt is in ringgit; every amount in this block is then in ringgit. */
  currency?: "MYR";
  storeLabel?: string;
  purchasedAt?: string;
  receiptNumber?: string;
  printedTotal?: number;
  gstMode?: GstMode;
  gstAmount?: number;
  roundingAdjustment: number;
  reviewLines: ReviewLine[];
  adjustments: ReceiptAdjustment[];
  reconciliation: Reconciliation;
  approvalChecks: ApprovalCheck[];
  duplicateOfReceiptId?: Id;
}

/** `receipts/YYYY-MM/<rc>/extraction-<n>.json` data. */
export interface ExtractionData {
  run: ExtractionRun;
  extracted?: ExtractedReceiptV1;
  extractedLines: ExtractedLine[];
  proposed: ProposedReceipt;
  decision: ExtractionDecision;
  purchaseId?: Id;
}

export interface ReviewDecision {
  status: "approved" | "rejected" | "not_duplicate";
  at: string;
  purchaseId?: Id;
  reason?: string;
  acknowledgedDifference?: number;
}

export type ReviewHeader = Partial<{
  retailerId: Id;
  storeLabel: string;
  purchasedAt: string;
  receiptNumber: string;
  printedTotal: number;
  gstMode: GstMode;
  gstAmount: number;
  roundingAdjustment: number;
}>;

/** `receipts/YYYY-MM/<rc>/review.json` data. */
export interface ReviewData {
  receiptId: Id;
  basedOnExtraction?: number;
  header: ReviewHeader;
  reviewLines: ReviewLine[];
  adjustments: ReceiptAdjustment[];
  decision?: ReviewDecision;
}

// ───────────────────────── internal (cents) shapes ─────────────────────────

/** One receipt line as the rules see it. `lineTotal` is net of `lineDiscount` (ReviewLine semantics). */
export interface LineCents {
  lineNo: number;
  kind: LineKind;
  lineTotal: Cents;
  lineDiscount: Cents;
  quantity?: number;
  unitPrice?: number;
  /** True when the printed amount was missing or not a valid 2-dp number: R1 cannot pass. */
  amountMissing?: boolean;
}

export interface AdjustmentCents {
  kind: ReceiptAdjustmentKind;
  amount: Cents; // negative reduces the total
}

export interface ReconcileInput {
  lines: readonly LineCents[];
  adjustments: readonly AdjustmentCents[];
  gstMode?: GstMode;
  gstAmount?: Cents;
  printedTotal?: Cents;
  /** Reasons found upstream (e.g. an unreadable adjustment) that stop R1 from passing. */
  unreadable?: readonly string[];
  /**
   * D43. `sg_gst` (default): Singapore GST, with the 9% checks (D36 on exclusive receipts, the inclusive warning).
   * `printed`: a Malaysian receipt's SST or service tax: the printed tax line is used as it is, no rate check.
   */
  taxRule?: TaxRule;
  /** Currency the amounts are in, for the words of a blocker (default SGD). */
  currency?: "SGD" | "MYR";
}

export type TaxRule = "sg_gst" | "printed";

export type LineFlagCode = "qty_times_unit_price_mismatch";

export interface LineFlag {
  lineNo: number;
  code: LineFlagCode;
  expected: Cents;
  actual: Cents;
}

export interface ReconciliationCents {
  linesTotal: Cents;
  adjustmentsTotal: Cents;
  gstAdded: Cents;
  computedTotal: Cents;
  printedTotal?: Cents;
  /** printedTotal − computedTotal */
  difference?: Cents;
  withinTolerance: boolean;
  gstPlausible?: boolean;
  /** Why R1 could not be evaluated (missing total, missing line amount, exclusive GST without amount). */
  blockers: string[];
  lineFlags: LineFlag[];
}

/** What dedupe (R3) needs to know about one receipt. */
export interface DedupeRecord {
  receiptId: Id;
  /** sha256 of each stored page (capture.json pages[].sha256). */
  sha256s: readonly string[];
  /** Derived status; for the candidate itself it is ignored. */
  status?: ReceiptStatus;
  retailerId?: Id;
  receiptNumber?: string;
  /** `YYYY-MM-DDTHH:MM:SS+08:00`, or `YYYY-MM-DD` when the receipt prints no time. */
  purchasedAt?: string;
  printedTotal?: Cents;
}

export type DuplicateReason = "same_file" | "same_receipt_number" | "same_time_and_total" | "same_date_and_total_no_time";

export interface DuplicateResult {
  isDuplicate: boolean;
  duplicateOfReceiptId?: Id;
  reason?: DuplicateReason;
}

/** Barcode index + aliases + catalogue the matcher may use (R4). */
export interface MatchContext {
  retailerId?: Id;
  /** GTIN-14 → productId (barcodes/ files). */
  barcodes: ReadonlyMap<string, Id>;
  aliases: ReadonlyArray<{ retailerId: Id; normalisedText: string; productId: Id; matchType: "exact" | "equivalent" }>;
  /** Product ids that exist (products/ files, not tombstoned). */
  knownProductIds: ReadonlySet<Id>;
  /** Optional names for token-similarity suggestions. */
  productNames?: ReadonlyArray<{ productId: Id; text: string }>;
}
