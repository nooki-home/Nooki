// Purchase from an approved or auto-approved receipt (data-contract §4.4, architecture §4 step 9).
// Receipt-level adjustments are allocated to lines in cents (allocate.ts); nothing is lost:
//   Σ(lineTotalPaid + allocatedAdjustment) + gstAmount(if exclusive) == computed total.
// D43: a ringgit receipt is built in sen first, then every amount is converted to S$ at the owner's rate at save time
// (convertKeepingSum, so the S$ parts still add up to the S$ total exactly), and `original` keeps the printed ringgit
// amounts and the rate. Every amount field stays in S$, so totals, Insights and "usual price" need no change.
import type { GstMode, Id, PackSize, PriceChannel, Purchase, PurchaseLine, ReceiptAdjustment, ReviewLine } from "../domain/types.ts";
import { unitPriceFor } from "../domain/units.ts";
import { convertKeepingSum, isValidRate, myrToSgdCents } from "../fx.ts";
import { addCents, centsToNumber, numberToCents, scaleCents, type Cents } from "../money.ts";
import { allocateAdjustments } from "./allocate.ts";
import { moneyOrUndefined } from "./normalise.ts";
import { adjustmentsToCents, reviewLinesToCents } from "./reconcile.ts";

export interface BuildPurchaseInput {
  purchaseId: Id;
  receiptId: Id;
  householdId: Id;
  retailerId: Id;
  channel: PriceChannel;
  purchasedAt: string;
  reviewLines: readonly ReviewLine[];
  adjustments: readonly ReceiptAdjustment[];
  gstMode?: GstMode;
  gstAmount?: number;
  approvedVia: "auto" | "member";
  approvedByMemberId?: Id;
  createdAt: string;
  /** Pack size of a product, for baseQuantity and unit price (omitted when unknown). */
  packSizeOf?: (productId: Id) => PackSize | undefined;
  /** D43: the receipt's amounts are ringgit; convert them at S$1 = RM myrPerSgd (the owner's rate now). */
  fromMyr?: { myrPerSgd: number };
}

function baseQuantityOf(line: ReviewLine, pack: PackSize | undefined): number | undefined {
  if (!pack) return undefined;
  let q: number;
  if (pack.baseUnit === "g" && line.quantityUnit === "kg") q = Math.round(line.quantity * 1000 * 1000) / 1000;
  else if (pack.baseUnit === "g" && line.quantityUnit === "g") q = line.quantity;
  else q = Math.round(pack.baseQuantity * line.quantity * 1000) / 1000;
  return q > 0 ? q : undefined; // a quantity that rounds to 0 has no base quantity
}

/** Printed price per unit in cents: gross ÷ quantity, half-up to the cent (money is 2 dp, C6). */
function unitPricePaidCents(grossCents: number, quantity: number): number {
  const q = Math.round(quantity * 1000);
  if (q <= 0) throw new TypeError("quantity must be positive");
  return scaleCents(grossCents, 1000, q);
}

/** Price each in cents: as printed when it is a 2-dp amount, else gross ÷ quantity. */
function printedUnitCents(rl: ReviewLine, grossCents: Cents): Cents {
  if (rl.unitPrice !== undefined) {
    try {
      return numberToCents(rl.unitPrice);
    } catch {
      // a price with more decimals: fall back to the line's own figures
    }
  }
  return unitPricePaidCents(grossCents, rl.quantity);
}

export function buildPurchase(input: BuildPurchaseInput): Purchase {
  const lines = reviewLinesToCents(input.reviewLines);
  const bad = lines.find((l) => l.amountMissing);
  if (bad) throw new TypeError(`line ${bad.lineNo} has an invalid amount`);
  const noQty = input.reviewLines.find((l) => !(Number.isFinite(l.quantity) && l.quantity > 0));
  if (noQty) throw new TypeError(`line ${noQty.lineNo} has no positive quantity`);
  const adj = adjustmentsToCents(input.adjustments);
  if (adj.unreadable.length) throw new TypeError(adj.unreadable.join("; "));

  const adjustmentsTotal = addCents(...adj.adjustments.map((a) => a.amount));
  const allocated = allocateAdjustments(lines, adjustmentsTotal);
  const subtotal = addCents(...lines.map((l) => l.lineTotal));
  const gstCents = input.gstAmount === undefined ? 0 : moneyOrUndefined(input.gstAmount);
  if (gstCents === undefined) throw new TypeError("GST amount is not a valid amount");
  const total = addCents(subtotal, adjustmentsTotal, input.gstMode === "exclusive" ? gstCents : 0);

  // S$ amounts in cents: as read for an S$ receipt; converted at the owner's rate for a ringgit one (D43).
  const exclusive = input.gstMode === "exclusive";
  let lineS = lines.map((l) => l.lineTotal);
  let allocS = [...allocated];
  let gstS = gstCents;
  let discS = lines.map((l) => l.lineDiscount);
  const fx = input.fromMyr;
  // Price each as printed; converted only for a ringgit receipt (an S$ receipt keeps the number as read).
  let unitS: Cents[] = [];
  if (fx) {
    if (!isValidRate(fx.myrPerSgd)) throw new TypeError("the exchange rate is not valid");
    const n = lines.length;
    const parts = convertKeepingSum([...lineS, ...allocS, ...(exclusive ? [gstCents] : [])], fx.myrPerSgd);
    lineS = parts.slice(0, n);
    allocS = parts.slice(n, 2 * n);
    gstS = exclusive ? parts[2 * n] : myrToSgdCents(gstCents, fx.myrPerSgd);
    discS = discS.map((c) => myrToSgdCents(c, fx.myrPerSgd));
    unitS = input.reviewLines.map((rl, i) => myrToSgdCents(printedUnitCents(rl, lines[i].lineTotal + lines[i].lineDiscount), fx.myrPerSgd));
  }
  const subtotalS = addCents(...lineS);
  const adjustmentsS = addCents(...allocS);
  const totalS = addCents(subtotalS, adjustmentsS, exclusive ? gstS : 0);

  const purchaseLines: PurchaseLine[] = input.reviewLines.map((rl, i) => {
    const pack = rl.productId ? input.packSizeOf?.(rl.productId) : undefined;
    const baseQuantity = rl.kind === "product" ? baseQuantityOf(rl, pack) : undefined;
    const paid = lineS[i] + allocS[i];
    return {
      id: `${input.purchaseId}.l${rl.lineNo}`,
      purchaseId: input.purchaseId,
      lineNo: rl.lineNo,
      kind: rl.kind,
      productId: rl.productId,
      description: rl.description,
      identification: rl.identification,
      quantity: rl.quantity,
      baseQuantity,
      unitPricePaid: fx ? centsToNumber(unitS[i]) : rl.unitPrice ?? centsToNumber(unitPricePaidCents(lines[i].lineTotal + lines[i].lineDiscount, rl.quantity)),
      lineDiscount: centsToNumber(discS[i]),
      allocatedAdjustment: centsToNumber(allocS[i]),
      lineTotalPaid: centsToNumber(lineS[i]),
      unitPrice: baseQuantity && pack && paid > 0 ? unitPriceFor(paid / 100, baseQuantity, pack.baseUnit) : undefined,
      priceKind: "paid",
    };
  });

  const purchase: Purchase = {
    id: input.purchaseId,
    householdId: input.householdId,
    receiptId: input.receiptId,
    source: "receipt",
    retailerId: input.retailerId,
    channel: input.channel,
    purchasedAt: input.purchasedAt,
    subtotal: centsToNumber(subtotalS),
    adjustmentsTotal: centsToNumber(adjustmentsS),
    gstAmount: centsToNumber(gstS),
    total: centsToNumber(totalS),
    approvedVia: input.approvedVia,
    approvedByMemberId: input.approvedByMemberId,
    lines: purchaseLines,
    createdAt: input.createdAt,
  };
  if (fx) {
    purchase.original = {
      currency: "MYR",
      myrPerSgd: fx.myrPerSgd,
      subtotal: centsToNumber(subtotal),
      adjustmentsTotal: centsToNumber(adjustmentsTotal),
      gstAmount: centsToNumber(gstCents),
      total: centsToNumber(total),
      lines: input.reviewLines.map((rl, i) => ({ lineNo: rl.lineNo, lineTotalPaid: centsToNumber(lines[i].lineTotal), allocatedAdjustment: centsToNumber(allocated[i]) })),
    };
  }
  return purchase;
}
