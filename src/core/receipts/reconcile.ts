// R1 (architecture §4 step 7), in integer cents:
//   Σ(amount − line discounts) + Σ adjustments + (exclusive GST ? gstAmount : 0) == printedTotal, within 1 cent.
// R1 also needs at least one line item, and (D36) on a GST-exclusive receipt the GST amount must be within
// 1 cent of 9% of the taxable subtotal. Per-line qty × unit price checks and the GST-inclusive
// plausibility check are warnings only; they never decide approval.
// G2 bounds (each only blocks R1): printed total > 0; no negative product line; |rounding| ≤ 5 cents;
// receipt-level discounts no larger than the line items; service charge ≤ 10% of the line items (+1 cent).
import type { GstMode, Reconciliation, ReceiptAdjustment, ReviewLine } from "../domain/types.ts";
import { addCents, centsToDecimalString, centsToNumber, scaleCents } from "../money.ts";
import { GST_RATE_PERCENT } from "../reference/tax.ts";
import { moneyOrUndefined } from "./normalise.ts";
import { GST_EXCLUSIVE_TOLERANCE_CENTS, MAX_ROUNDING_CENTS, MAX_SERVICE_CHARGE_PERCENT, R1_TOLERANCE_CENTS } from "./rules.ts";
import type { AdjustmentCents, Cents, LineCents, LineFlag, ReconcileInput, ReconciliationCents, ReviewHeader } from "./types.ts";

/** Integer thousandths of `n`, or undefined if `n` has more than 3 decimals. */
function thousandths(n: number): number | undefined {
  if (!Number.isFinite(n)) return undefined;
  const scaled = n * 1000;
  const r = Math.round(scaled);
  return Math.abs(scaled - r) <= 1e-6 * Math.max(1, Math.abs(scaled)) && Number.isSafeInteger(r) ? r : undefined;
}

/** round(quantity × unitPrice) in cents, exact integer arithmetic; undefined if not representable. */
export function qtyTimesUnitPriceCents(quantity: number, unitPrice: number): Cents | undefined {
  const q = thousandths(quantity);
  const u = thousandths(unitPrice); // unit price in 1/1000 dollar (1/10 cent): per-kg prices can have 3 dp
  if (q === undefined || u === undefined) return undefined;
  try {
    return scaleCents(u, q, 10_000); // (u/1000 $) × (q/1000) × 100 ¢/$
  } catch {
    return undefined;
  }
}

/** GST implied by a taxable amount at 9%: inclusive → 9/109 of it, exclusive → 9/100 of it. */
export function expectedGstCents(taxable: Cents, mode: "inclusive" | "exclusive"): Cents {
  return mode === "inclusive"
    ? scaleCents(taxable, GST_RATE_PERCENT, 100 + GST_RATE_PERCENT)
    : scaleCents(taxable, GST_RATE_PERCENT, 100);
}

/** "S$1.20" or "RM1.20": the receipt's own currency in rule text (D43). */
export function moneyWords(cents: Cents, currency: "SGD" | "MYR" = "SGD"): string {
  const s = centsToDecimalString(cents);
  const sym = currency === "MYR" ? "RM" : "S$";
  return s.startsWith("-") ? `-${sym}${s.slice(1)}` : `${sym}${s}`;
}

export function reconcile(input: ReconcileInput): ReconciliationCents {
  const blockers: string[] = [...(input.unreadable ?? [])];
  const sgGst = (input.taxRule ?? "sg_gst") === "sg_gst";
  const cur = input.currency ?? "SGD";
  const lineFlags: LineFlag[] = [];
  // "Line items ... reconcile" (D15): a receipt with no lines (e.g. total 0.00 and nothing else) never passes.
  if (input.lines.length === 0) blockers.push("no line items");

  const linesTotal = addCents(...input.lines.map((l) => l.lineTotal));
  const adjustmentsTotal = addCents(...input.adjustments.map((a) => a.amount));
  for (const l of input.lines) if (l.amountMissing) blockers.push(`line ${l.lineNo} has no readable amount`);
  for (const l of input.lines) {
    if (!l.amountMissing && l.kind === "product" && l.lineTotal < 0) blockers.push(`product line ${l.lineNo} is negative`);
  }

  const sumOf = (kinds: readonly string[]) => addCents(...input.adjustments.filter((a) => kinds.includes(a.kind)).map((a) => a.amount));
  const rounding = sumOf(["rounding"]);
  if (input.adjustments.some((a) => a.kind === "rounding" && Math.abs(a.amount) > MAX_ROUNDING_CENTS) || Math.abs(rounding) > MAX_ROUNDING_CENTS) {
    blockers.push(`rounding beyond ±${moneyWords(MAX_ROUNDING_CENTS, cur)}`);
  }
  const discounts = sumOf(["receipt_discount", "voucher_discount"]);
  if (-discounts > Math.max(0, linesTotal)) blockers.push("receipt-level discounts exceed the line items");
  const serviceCharge = sumOf(["service_charge"]);
  if (serviceCharge > scaleCents(Math.max(0, linesTotal), MAX_SERVICE_CHARGE_PERCENT, 100) + 1) {
    blockers.push(`service charge above ${MAX_SERVICE_CHARGE_PERCENT}% of the line items`);
  }

  const exclusive = input.gstMode === "exclusive";
  if (exclusive && input.gstAmount === undefined) blockers.push(sgGst ? "GST is exclusive but no GST amount was read" : "tax is added on top but no tax amount was read");
  const gstAdded = exclusive ? (input.gstAmount ?? 0) : 0;
  const computedTotal = addCents(linesTotal, adjustmentsTotal, gstAdded);

  if (input.printedTotal === undefined) blockers.push("no printed total");
  else if (input.printedTotal <= 0) blockers.push("printed total is not positive");
  const difference = input.printedTotal === undefined ? undefined : input.printedTotal - computedTotal;

  for (const l of input.lines) {
    if (l.amountMissing || l.unitPrice === undefined || l.quantity === undefined) continue;
    const expected = qtyTimesUnitPriceCents(l.quantity, l.unitPrice);
    const actual = l.lineTotal + l.lineDiscount; // printed amount before the line discount
    if (expected !== undefined && expected !== actual) {
      lineFlags.push({ lineNo: l.lineNo, code: "qty_times_unit_price_mismatch", expected, actual });
    }
  }

  let gstPlausible: boolean | undefined;
  // A Malaysian receipt (taxRule "printed") carries SST or service tax, not GST: its own tax line is used as printed
  // (added on top when exclusive, above) and no Singapore 9% check applies.
  if (sgGst && (input.gstMode === "inclusive" || exclusive) && input.gstAmount !== undefined) {
    const taxable = addCents(
      linesTotal,
      ...input.adjustments.filter((a) => a.kind !== "rounding").map((a) => a.amount),
    );
    const expected = expectedGstCents(taxable, exclusive ? "exclusive" : "inclusive");
    if (exclusive) {
      // D36: a decision, not a warning. GST added on top must be 9% of the taxable subtotal ± 1 cent.
      gstPlausible = Math.abs(input.gstAmount - expected) <= GST_EXCLUSIVE_TOLERANCE_CENTS;
      if (!gstPlausible) {
        blockers.push(
          `GST S$${centsToDecimalString(input.gstAmount)} is not 9% of the taxable S$${centsToDecimalString(taxable)} ` +
            `(expected S$${centsToDecimalString(expected)} ± S$0.01)`,
        );
      }
    } else {
      // Inclusive: per-line GST rounding can drift by up to half a cent a line; warning only.
      const tolerance = Math.max(2, input.lines.length);
      gstPlausible = Math.abs(input.gstAmount - expected) <= tolerance;
    }
  }

  const withinTolerance =
    blockers.length === 0 && difference !== undefined && Math.abs(difference) <= R1_TOLERANCE_CENTS;

  return {
    linesTotal,
    adjustmentsTotal,
    gstAdded,
    computedTotal,
    printedTotal: input.printedTotal,
    difference: difference === 0 ? 0 : difference,
    withinTolerance,
    gstPlausible,
    blockers,
    lineFlags,
  };
}

/** Cents result → the contract's `Reconciliation` (SGD dollars). */
export function toReconciliation(r: ReconciliationCents): Reconciliation {
  return {
    linesTotal: centsToNumber(r.linesTotal),
    adjustmentsTotal: centsToNumber(r.adjustmentsTotal),
    gstAdded: centsToNumber(r.gstAdded),
    computedTotal: centsToNumber(r.computedTotal),
    printedTotal: r.printedTotal === undefined ? undefined : centsToNumber(r.printedTotal),
    difference: r.difference === undefined ? undefined : centsToNumber(r.difference),
    withinTolerance: r.withinTolerance,
    gstPlausible: r.gstPlausible,
  };
}

/** Review lines (dollars, `lineTotal` net of `lineDiscount`) → rule lines in cents. Bad money → amountMissing. */
export function reviewLinesToCents(lines: readonly ReviewLine[]): LineCents[] {
  return lines.map((l) => {
    const lineTotal = moneyOrUndefined(l.lineTotal);
    const lineDiscount = moneyOrUndefined(l.lineDiscount);
    const ok = lineTotal !== undefined && lineDiscount !== undefined;
    return {
      lineNo: l.lineNo,
      kind: l.kind,
      lineTotal: lineTotal ?? 0,
      lineDiscount: lineDiscount ?? 0,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      amountMissing: ok ? undefined : true,
    };
  });
}

export function adjustmentsToCents(adjustments: readonly ReceiptAdjustment[]): {
  adjustments: AdjustmentCents[];
  unreadable: string[];
} {
  const out: AdjustmentCents[] = [];
  const unreadable: string[] = [];
  for (const a of adjustments) {
    const c = moneyOrUndefined(a.amount);
    if (c === undefined) unreadable.push(`adjustment "${a.label}" is not a valid amount`);
    else out.push({ kind: a.kind, amount: c });
  }
  return { adjustments: out, unreadable };
}

/** R1 on the review working copy (device and job run the same code). */
export function reconcileReview(
  header: Pick<ReviewHeader, "printedTotal" | "gstMode" | "gstAmount">,
  reviewLines: readonly ReviewLine[],
  adjustments: readonly ReceiptAdjustment[],
  currency: "SGD" | "MYR" = "SGD",
): ReconciliationCents {
  const adj = adjustmentsToCents(adjustments);
  const unreadable = [...adj.unreadable];
  const printedTotal = moneyOrUndefined(header.printedTotal);
  if (header.printedTotal !== undefined && printedTotal === undefined) unreadable.push("printed total is not a valid amount");
  const gstAmount = moneyOrUndefined(header.gstAmount);
  if (header.gstAmount !== undefined && gstAmount === undefined) unreadable.push("GST amount is not a valid amount");
  const gstMode: GstMode | undefined = header.gstMode;
  return reconcile({
    lines: reviewLinesToCents(reviewLines),
    adjustments: adj.adjustments,
    gstMode,
    gstAmount,
    printedTotal,
    unreadable,
    taxRule: taxRuleFor(currency),
    currency,
  });
}

/** Singapore GST rules for S$ receipts; a ringgit receipt's own tax lines (D43). */
export function taxRuleFor(currency: "SGD" | "MYR" | undefined): "sg_gst" | "printed" {
  return currency === "MYR" ? "printed" : "sg_gst";
}
