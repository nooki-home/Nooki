// Step 4 of the receipt pipeline (architecture §4): model output (untrusted data) → normalised header,
// lines and adjustments in integer cents. Never guesses: anything unreadable stays undefined and the
// rules downstream fail on it.
import type { ExtractedLine, ExtractedReceiptV1, GstMode, Id, ReceiptAdjustmentKind } from "../domain/types.ts";
import { isIsoDate } from "../dates.ts";
import { centsToNumber, isWithinMoneyLimit, numberToCents } from "../money.ts";
import { classifyLineKind } from "../reference/receiptLines.ts";
import { countryEvidence, resolveRetailer, retailerById, type CountryEvidence } from "../reference/retailers.ts";
import type { AdjustmentCents, Cents, LineCents } from "./types.ts";

export interface NormalisedLine extends LineCents {
  /** Position on the receipt, 1-based (re-numbered in printed order so it is unique). */
  lineNo: number;
  extractedLineId: Id;
  rawText: string;
  description: string;
  barcode?: string;
  quantity: number;
  quantityUnit?: "each" | "kg" | "g";
  unitPrice?: number;
}

export interface NormalisedAdjustment extends AdjustmentCents {
  label: string;
}

export interface NormalisedReceipt {
  retailerId?: Id;
  retailerNameRaw?: string;
  /**
   * D43: the currency every amount below is in. The store's currency when the store is known; else ringgit when the
   * receipt itself shows it (RM, MYR, a Malaysian address); else SGD.
   */
  currency: "SGD" | "MYR";
  /** Set when what the receipt shows contradicts its store's country (R5 then fails and it goes to review). */
  countryConflict?: string;
  storeLabel?: string;
  /** `YYYY-MM-DDTHH:MM:SS+08:00`, or `YYYY-MM-DD` when no time is printed (never invented). */
  purchasedAt?: string;
  receiptNumber?: string;
  printedTotal?: Cents;
  gstMode: GstMode;
  gstAmount?: Cents;
  /** Sum of the `rounding` adjustments (mirror of the adjustments list, not added twice). */
  roundingAdjustment: Cents;
  lines: NormalisedLine[];
  adjustments: NormalisedAdjustment[];
  /** Reasons the totals cannot be reconciled (passed to reconcile as `unreadable`). */
  unreadable: string[];
  extractedLines: ExtractedLine[];
  warnings: string[];
}

/** JSON money number → cents, or undefined when missing, non-finite, > 2 dp or beyond S$100,000. */
export function moneyOrUndefined(n: number | null | undefined): Cents | undefined {
  if (n === null || n === undefined) return undefined;
  try {
    const c = numberToCents(n);
    // Model output is parsed JSON: a 2-dp amount round-trips exactly (same rule as the schema's money).
    return isWithinMoneyLimit(c) && centsToNumber(c) === (n === 0 ? 0 : n) ? c : undefined;
  } catch {
    return undefined;
  }
}

/** `YYYY-MM-DD`, `DD/MM/YY`, `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YY` → `YYYY-MM-DD`; else undefined. */
export function parseReceiptDate(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isIsoDate(s) ? s : undefined;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (!m) return undefined;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const iso = `${String(year).padStart(4, "0")}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return isIsoDate(iso) ? iso : undefined;
}

/** `HH:MM`, `HH:MM:SS`, optional `AM`/`PM` → `HH:MM:SS`; else undefined. */
export function parseReceiptTime(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(raw.trim());
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const sec = m[3] === undefined ? 0 : Number(m[3]);
  if (m[4]) {
    if (h < 1 || h > 12) return undefined;
    const pm = m[4].toLowerCase() === "pm";
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (h > 23 || min > 59 || sec > 59) return undefined;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** SGT purchase time from receipt date + time. Date-only when the time is missing or unreadable. */
export function purchasedAtFrom(date: string | null | undefined, time: string | null | undefined): string | undefined {
  const d = parseReceiptDate(date);
  if (!d) return undefined;
  const t = parseReceiptTime(time);
  return t ? `${d}T${t}+08:00` : d;
}

/** Sign convention for receipt-level adjustments: discounts reduce, service charge adds, rounding as printed. */
export function signedAdjustment(kind: ReceiptAdjustmentKind, cents: Cents): Cents {
  if (kind === "receipt_discount" || kind === "voucher_discount") return cents === 0 ? 0 : -Math.abs(cents);
  if (kind === "service_charge") return Math.abs(cents);
  return cents;
}

/** GTIN-8/12/13/14 digits → GTIN-14 with a valid check digit, else undefined. */
export function toGtin14(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return undefined;
  const g = digits.padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(g[i]) * (i % 2 === 0 ? 3 : 1);
  const check = (10 - (sum % 10)) % 10;
  return check === Number(g[13]) ? g : undefined;
}

function cleanText(s: string | null | undefined): string | undefined {
  if (typeof s !== "string") return undefined;
  const t = s.trim();
  return t === "" ? undefined : t;
}

export interface NormaliseOptions {
  receiptId: Id;
  extractionRunId: Id;
}

export function normaliseExtraction(x: ExtractedReceiptV1, o: NormaliseOptions): NormalisedReceipt {
  const warnings: string[] = [];
  const retailerNameRaw = cleanText(x.retailer.name);
  // D43: the receipt's own evidence of its country decides "GIANT" (Singapore or Johor Bahru) and its currency.
  const evidence: CountryEvidence = {
    texts: [x.retailer.name, x.retailer.branch, x.retailer.uen, x.totals.taxLabel],
    address: x.retailer.address,
    currency: x.totals.currency,
    country: x.retailer.country,
  };
  const retailerId = resolveRetailer(retailerNameRaw, evidence);
  if (retailerNameRaw && !retailerId) warnings.push(`unknown or ambiguous retailer "${retailerNameRaw}"`);
  const store = retailerId === undefined ? undefined : retailerById(retailerId);
  const shows = countryEvidence(evidence);
  const currency: "SGD" | "MYR" = store ? store.currency : x.totals.currency === "MYR" || (shows.has("MY") && !shows.has("SG")) ? "MYR" : "SGD";
  let countryConflict: string | undefined;
  if (store && [...shows].some((c) => c !== store.country)) {
    countryConflict = store.country === "MY"
      ? `The receipt shows Singapore (S$, GST or a Singapore address), but ${store.name} is in Johor Bahru: check the store`
      : `The receipt shows Malaysia (RM, SST or a Malaysian address), but ${store.name} is in Singapore: check the store`;
  }

  const purchasedAt = purchasedAtFrom(x.transaction.date, x.transaction.time);
  if (x.transaction.date && !purchasedAt) warnings.push(`unreadable date "${x.transaction.date}"`);

  // A negative "total" is a refund or a misread, never a purchase to auto-approve: treat it as unreadable.
  const totalRead = moneyOrUndefined(x.totals.total);
  const printedTotal = totalRead !== undefined && totalRead >= 0 ? totalRead : undefined;
  if (x.totals.total !== null && printedTotal === undefined) warnings.push("printed total is not a valid amount");
  const gstAmount = moneyOrUndefined(x.totals.gstAmount);

  const adjustments: NormalisedAdjustment[] = [];
  for (const a of x.adjustments) {
    const c = moneyOrUndefined(a.amount);
    if (c === undefined) {
      warnings.push(`adjustment "${a.label}" is not a valid amount`);
      continue;
    }
    adjustments.push({ kind: a.kind, label: a.label, amount: signedAdjustment(a.kind, c) });
  }
  // An invalid adjustment cannot be summed: R1 must not pass rather than silently dropping money.
  const unreadable: string[] = [];
  if (adjustments.length !== x.adjustments.length) unreadable.push("a receipt-level adjustment is unreadable");
  // The model's own verdict can only send a receipt to review, never approve one.
  if (!x.documentQuality.isReceipt) unreadable.push("the document is not a receipt");

  const sorted = [...x.lines].sort((a, b) => a.lineNo - b.lineNo);
  const extractedLines: ExtractedLine[] = [];
  const lines: NormalisedLine[] = [];
  sorted.forEach((l, i) => {
    const extractedLineId = `${o.extractionRunId}.l${i + 1}`;
    const amount = moneyOrUndefined(l.amount);
    let discount: Cents | undefined = 0;
    for (const d of l.discounts) {
      const c = moneyOrUndefined(d.amount);
      discount = c === undefined || discount === undefined ? undefined : discount + Math.abs(c);
    }
    // Net amount must itself be a valid contract amount (20 discounts of S$100,000 would not be).
    const netOk = amount !== undefined && discount !== undefined && isWithinMoneyLimit(discount) && isWithinMoneyLimit(amount - discount);
    const amountMissing = !netOk;
    if (amount === undefined) warnings.push(`line ${i + 1}: amount missing or invalid`);
    if (discount === undefined || (amount !== undefined && !netOk)) warnings.push(`line ${i + 1}: discount invalid`);
    const quantity = typeof l.quantity === "number" && Number.isFinite(l.quantity) && l.quantity > 0 ? l.quantity : 1;
    // Unit price is a shelf price: a valid, non-negative 2-dp amount, else unknown (it only feeds a warning).
    const unitCents = moneyOrUndefined(l.unitPrice);
    const unitPrice = unitCents !== undefined && unitCents >= 0 ? centsToNumber(unitCents) : undefined;
    const barcode = toGtin14(l.barcode);
    extractedLines.push({
      id: extractedLineId,
      extractionRunId: o.extractionRunId,
      receiptId: o.receiptId,
      lineNo: l.lineNo,
      rawText: l.rawText,
      description: l.description,
      barcode: l.barcode ?? undefined,
      quantity: l.quantity ?? undefined,
      quantityUnit: l.quantityUnit ?? undefined,
      unitPrice: l.unitPrice ?? undefined,
      amount: l.amount ?? undefined,
      discounts: l.discounts,
      isNonProduct: l.isNonProduct,
      confidence: l.confidence,
    });
    const gross = netOk ? amount! : 0;
    const disc = netOk ? discount! : 0;
    lines.push({
      lineNo: i + 1,
      extractedLineId,
      // An unreadable amount counts as over every cap: such a line is never a fee (R1 fails on it anyway).
      kind: classifyLineKind([l.description, l.rawText], l.isNonProduct, netOk ? gross - disc : Number.POSITIVE_INFINITY),
      rawText: l.rawText,
      description: l.description,
      barcode,
      quantity,
      quantityUnit: l.quantityUnit ?? undefined,
      unitPrice,
      lineDiscount: disc,
      lineTotal: gross - disc === 0 ? 0 : gross - disc,
      amountMissing: amountMissing || undefined,
    });
  });

  const roundingAdjustment = adjustments.filter((a) => a.kind === "rounding").reduce((s, a) => s + a.amount, 0);

  return {
    retailerId,
    retailerNameRaw,
    currency,
    ...(countryConflict !== undefined && { countryConflict }),
    storeLabel: cleanText(x.retailer.branch),
    purchasedAt,
    receiptNumber: cleanText(x.transaction.receiptNumber),
    printedTotal,
    gstMode: x.totals.gstMode,
    gstAmount,
    roundingAdjustment: roundingAdjustment === 0 ? 0 : roundingAdjustment,
    lines,
    adjustments,
    unreadable,
    extractedLines,
    warnings,
  };
}
