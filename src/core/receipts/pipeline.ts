// Steps 4-8 of the receipt pipeline as one pure function: normalise → dedupe (R3) → match (R4) →
// reconcile (R1) → decide (D15). Produces the `proposed` block, `extractedLines` and `decision` of an
// extraction file (data-contract §4.3). The job (receipt-apply) and the device both call this.
import type { ExtractedReceiptV1, ExtractionRun, Id, ReceiptAdjustment, ReviewLine } from "../domain/types.ts";
import { isValidRate } from "../fx.ts";
import { centsToNumber } from "../money.ts";
import { decide, evaluateD15 } from "./approve.ts";
import { findDuplicate } from "./dedupe.ts";
import { matchLine } from "./match.ts";
import { normaliseExtraction } from "./normalise.ts";
import { reconcile, taxRuleFor, toReconciliation } from "./reconcile.ts";
import type { DedupeRecord, ExtractionData, MatchContext } from "./types.ts";

export interface ProposeInput {
  receiptId: Id;
  run: ExtractionRun;
  extracted?: ExtractedReceiptV1;
  /** sha256 of this receipt's stored pages. */
  sha256s: readonly string[];
  /** Every other receipt (capture hashes + header + derived status). */
  others: readonly DedupeRecord[];
  match: Omit<MatchContext, "retailerId">;
  /** Clock reading (epoch ms) for the R2 date window; the job passes its start time. */
  nowMs: number;
  /** D43: the owner's rate, S$1 = RM x, when set. A ringgit receipt without it goes to review (R5). */
  myrPerSgd?: number;
}

export type ProposeOutput = Pick<ExtractionData, "extractedLines" | "proposed" | "decision">;

export const reviewLineId = (receiptId: Id, lineNo: number) => `${receiptId}.l${lineNo}`;
export const adjustmentId = (receiptId: Id, n: number) => `${receiptId}.a${n}`;

export function proposeReceipt(input: ProposeInput): ProposeOutput {
  if (input.run.status !== "succeeded" || !input.extracted) {
    const rec = reconcile({ lines: [], adjustments: [], unreadable: ["extraction did not succeed"] });
    return {
      extractedLines: [],
      proposed: { roundingAdjustment: 0, reviewLines: [], adjustments: [], reconciliation: toReconciliation(rec), approvalChecks: [] },
      decision: decide(false, undefined),
    };
  }

  const n = normaliseExtraction(input.extracted, { receiptId: input.receiptId, extractionRunId: input.run.id });
  const duplicate = findDuplicate(
    {
      receiptId: input.receiptId,
      sha256s: input.sha256s,
      retailerId: n.retailerId,
      receiptNumber: n.receiptNumber,
      purchasedAt: n.purchasedAt,
      printedTotal: n.printedTotal,
    },
    input.others,
  );
  const ctx: MatchContext = { ...input.match, retailerId: n.retailerId };
  const reviewLines: ReviewLine[] = n.lines.map((l) => {
    const m = matchLine(l, ctx);
    return {
      id: reviewLineId(input.receiptId, l.lineNo),
      receiptId: input.receiptId,
      extractedLineId: l.extractedLineId,
      lineNo: l.lineNo,
      kind: l.kind,
      description: l.description,
      quantity: l.quantity,
      quantityUnit: l.quantityUnit,
      unitPrice: l.unitPrice,
      lineDiscount: centsToNumber(l.lineDiscount),
      lineTotal: centsToNumber(l.lineTotal),
      productId: m.productId,
      identification: m.identification,
      suggestions: m.suggestions,
    };
  });
  const adjustments: ReceiptAdjustment[] = n.adjustments.map((a, i) => ({
    id: adjustmentId(input.receiptId, i + 1),
    receiptId: input.receiptId,
    kind: a.kind,
    label: a.label,
    amount: centsToNumber(a.amount),
    source: "extracted",
  }));

  const rec = reconcile({
    lines: n.lines,
    adjustments: n.adjustments,
    gstMode: n.gstMode,
    gstAmount: n.gstAmount,
    printedTotal: n.printedTotal,
    unreadable: n.unreadable,
    taxRule: taxRuleFor(n.currency),
    currency: n.currency,
  });
  const d15 = evaluateD15({
    reconciliation: rec,
    currency: { currency: n.currency, rateSet: input.myrPerSgd !== undefined && isValidRate(input.myrPerSgd), conflict: n.countryConflict },
    retailerId: n.retailerId,
    purchasedAt: n.purchasedAt,
    duplicate,
    lines: reviewLines,
    knownProductIds: input.match.knownProductIds,
    nowMs: input.nowMs,
  });

  return {
    extractedLines: n.extractedLines,
    proposed: {
      retailerId: n.retailerId,
      ...(n.currency === "MYR" && { currency: "MYR" as const }),
      storeLabel: n.storeLabel,
      purchasedAt: n.purchasedAt,
      receiptNumber: n.receiptNumber,
      printedTotal: n.printedTotal === undefined ? undefined : centsToNumber(n.printedTotal),
      gstMode: n.gstMode,
      gstAmount: n.gstAmount === undefined ? undefined : centsToNumber(n.gstAmount),
      roundingAdjustment: centsToNumber(n.roundingAdjustment),
      reviewLines,
      adjustments,
      reconciliation: toReconciliation(rec),
      approvalChecks: d15.checks,
      duplicateOfReceiptId: duplicate.duplicateOfReceiptId,
    },
    decision: decide(true, d15),
  };
}
