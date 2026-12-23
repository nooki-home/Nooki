// D15, exactly as written: auto-approve only if
//   R1 line items + discounts + tax reconcile to the printed total within S$0.01;
//   R2 retailer and date present;
//   R3 not a duplicate;
//   R4 every line matched to a known product.
// Otherwise manual review. Model confidence is not an input here: it is shown, never decides.
import type { ApprovalCheck, Id, Identification, LineKind } from "../domain/types.ts";
import { addDays, isIsoDate, parseIsoTimestamp, sgtDate, todaySgt } from "../dates.ts";
import { centsToDecimalString } from "../money.ts";
import { RETAILER_IDS } from "../reference/retailers.ts";
import { EARLIEST_PURCHASE_DATE, MAX_CHECK_DETAIL_CHARS, MAX_PURCHASE_DATE_AHEAD_DAYS } from "./rules.ts";
import type { DuplicateResult, ExtractionDecision, ReconciliationCents } from "./types.ts";

export interface D15Line {
  lineNo: number;
  kind: LineKind;
  productId?: Id;
  identification?: Identification;
}

export interface D15Input {
  reconciliation: ReconciliationCents;
  retailerId?: Id;
  purchasedAt?: string;
  duplicate: DuplicateResult;
  lines: readonly D15Line[];
  knownProductIds: ReadonlySet<Id>;
  /** Defaults to the reference retailers. */
  knownRetailerIds?: ReadonlySet<Id>;
  /** Clock reading (epoch ms) for the R2 date window; core never reads the clock itself. */
  nowMs: number;
}

export interface D15Result {
  checks: ApprovalCheck[];
  passed: boolean;
}

/**
 * A purchase date is present when it is a real `YYYY-MM-DD` date, optionally with a valid timestamp, and its
 * Singapore date lies in [2000-01-01, today (SGT) + 1 day]. A receipt "from 2099" or "0001" is not dated.
 */
export function isPresentDate(purchasedAt: string | undefined, nowMs: number): boolean {
  if (!purchasedAt) return false;
  let date: string;
  if (purchasedAt.length === 10) {
    if (!isIsoDate(purchasedAt)) return false;
    date = purchasedAt;
  } else {
    const ms = isIsoDate(purchasedAt.slice(0, 10)) ? parseIsoTimestamp(purchasedAt) : null;
    if (ms === null) return false;
    date = sgtDate(ms);
  }
  return date >= EARLIEST_PURCHASE_DATE && date <= addDays(todaySgt(nowMs), MAX_PURCHASE_DATE_AHEAD_DAYS);
}

/** Sources that identify a product exactly; fuzzy and LLM suggestions never count. */
const EXACT_SOURCES: ReadonlySet<Identification["source"]> = new Set<Identification["source"]>([
  "barcode_off", "barcode_cache", "barcode_paid", "receipt_alias", "manual", "scraper_listing",
]);

/** Fee and deposit lines are recognised by code (reference/receiptLines); `other` lines are unmatched. */
export function isLineMatched(l: D15Line, knownProductIds: ReadonlySet<Id>): boolean {
  if (l.kind === "fee" || l.kind === "deposit") return true;
  if (l.kind !== "product") return false;
  return (
    l.productId !== undefined &&
    knownProductIds.has(l.productId) &&
    l.identification?.matchType === "exact" &&
    EXACT_SOURCES.has(l.identification.source)
  );
}

const money = (c: number) => `S$${centsToDecimalString(c)}`;

/** Detail text within the contract's cap, so a hostile 500-line receipt still yields a valid file. */
function clip(s: string): string {
  return s.length <= MAX_CHECK_DETAIL_CHARS ? s : `${s.slice(0, MAX_CHECK_DETAIL_CHARS - 1)}…`;
}

function listNos(nos: readonly number[]): string {
  const shown = nos.slice(0, 20).join(", ");
  return nos.length > 20 ? `${shown} and ${nos.length - 20} more` : shown;
}

export function evaluateD15(input: D15Input): D15Result {
  const r = input.reconciliation;
  const r1 = r.withinTolerance;
  let r1Detail: string;
  if (r.blockers.length > 0) r1Detail = `Cannot reconcile: ${r.blockers.join("; ")}`;
  else
    r1Detail = `Computed ${money(r.computedTotal)} vs printed ${money(r.printedTotal ?? 0)} (diff ${money(
      Math.abs(r.difference ?? 0),
    )})`;

  const retailerOk = input.retailerId !== undefined && (input.knownRetailerIds ?? RETAILER_IDS).has(input.retailerId);
  const dateOk = isPresentDate(input.purchasedAt, input.nowMs);
  const r2Missing = [retailerOk ? "" : "retailer", dateOk ? "" : "date"].filter(Boolean);

  const unmatched = input.lines.filter((l) => !isLineMatched(l, input.knownProductIds));
  // "Every line matched to a known product" is never true of a receipt with no product line at all.
  const noProduct = !input.lines.some((l) => l.kind === "product");

  const checks: ApprovalCheck[] = [
    { rule: "R1_total_reconciles", passed: r1, detail: clip(r1Detail) },
    { rule: "R2_retailer_and_date", passed: r2Missing.length === 0, detail: r2Missing.length ? `Missing ${r2Missing.join(" and ")}` : undefined },
    {
      rule: "R3_not_duplicate",
      passed: !input.duplicate.isDuplicate,
      detail: input.duplicate.isDuplicate ? `Possible duplicate of ${input.duplicate.duplicateOfReceiptId} (${input.duplicate.reason})` : undefined,
    },
    {
      rule: "R4_all_lines_matched",
      passed: unmatched.length === 0 && !noProduct,
      detail: unmatched.length
        ? `Unmatched line(s): ${listNos(unmatched.map((l) => l.lineNo))}`
        : noProduct ? "No product line" : undefined,
    },
  ];
  return { checks, passed: checks.every((c) => c.passed) };
}

/** Extraction decision: failed run → failed; R3 fails → duplicate; all four pass → auto_approved; else review. */
export function decide(runSucceeded: boolean, d15: D15Result | undefined): ExtractionDecision {
  if (!runSucceeded || !d15) return "failed";
  if (d15.checks.some((c) => c.rule === "R3_not_duplicate" && !c.passed)) return "duplicate";
  return d15.passed ? "auto_approved" : "needs_review";
}
