// Review working copy and decisions (data-contract section 4.3, architecture section 3 steps 6-7).
//
// The screen edits a Draft (text as typed). draftToCopy turns it into the review.json working copy with the
// money parsed to cents and back, never trusted as typed. liveChecks runs the same core rules the receipt job
// runs (reconcileReview for R1 incl. D36, recheckDuplicate for R3, evaluateD15 for R1-R4) on the copy, with
// the receipts as they are now. planApproval maps the copy to a Purchase (core buildPurchase), an audit entry,
// learned aliases and the review.json decision. Nothing the model read is used without these checks.
import type {
  AuditEntry,
  GstMode,
  Identification,
  LineKind,
  Product,
  ProductAlias,
  Purchase,
  Receipt,
  ReceiptAdjustment,
  ReceiptAdjustmentKind,
  ReviewLine,
} from "../../core/domain/types.ts";
import { parseIsoTimestamp, isIsoDate, toSgtIso } from "../../core/dates.ts";
import { centsToNumber, isWithinMoneyLimit, numberToCents, parseCents, type Cents } from "../../core/money.ts";
import { evaluateD15, SET_RATE_WORDS, type D15Result } from "../../core/receipts/approve.ts";
import { isValidRate } from "../../core/fx.ts";
import { retailerById } from "../../core/reference/retailers.ts";
import { recheckDuplicate } from "../../core/receipts/dedupe.ts";
import { buildPurchase } from "../../core/receipts/purchase.ts";
import { qtyTimesUnitPriceCents, reconcileReview } from "../../core/receipts/reconcile.ts";
import { normaliseLineText, tokenSimilarity, tokens } from "../../core/receipts/text.ts";
import type { DedupeRecord, DuplicateResult, ReconciliationCents, ReviewDecision, ReviewHeader } from "../../core/receipts/types.ts";
import { parsePackText } from "../../core/scrape/pack.ts";
import { isLowConfidence } from "../../lib/capture.ts";
import type { RecordData } from "../../core/schema/records.ts";

/** review.json data as the schema has it (header keys may be `null`: cleared by the reviewer). */
export type ReviewData = RecordData<"receipt.review">;

export const HOUSEHOLD_ID = "hh_me";

// ───────────────────────── draft (as typed) ─────────────────────────

export interface LineDraft {
  lineNo: number;
  kind: LineKind;
  description: string;
  qty: string;
  unitPrice: string;
  discount: string;
  total: string;
  productId?: string;
  identification?: Identification;
  /** The line as loaded (keeps extractedLineId, quantity unit and the matcher's suggestions). */
  base?: ReviewLine;
}

export interface AdjustmentDraft {
  id: string;
  kind: ReceiptAdjustmentKind;
  label: string;
  amount: string;
  source: ReceiptAdjustment["source"];
}

export interface Draft {
  retailerId: string;
  storeLabel: string;
  date: string;
  time: string;
  receiptNumber: string;
  printedTotal: string;
  gstMode: "" | GstMode;
  gstAmount: string;
  lines: LineDraft[];
  adjustments: AdjustmentDraft[];
}

const moneyText = (n: number | undefined): string => {
  if (n === undefined) return "";
  try {
    return centsToDecimalText(numberToCents(n));
  } catch {
    return String(n); // shown as typed; draftToCopy reports it as not a valid amount
  }
};
function centsToDecimalText(c: Cents): string {
  const neg = c < 0;
  const a = Math.abs(c);
  return `${neg ? "-" : ""}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

/** SGT date and HH:MM of a purchase time; a bare date has no time. */
export function splitPurchasedAt(purchasedAt: string | undefined): { date: string; time: string } {
  if (!purchasedAt) return { date: "", time: "" };
  if (purchasedAt.length === 10) return { date: purchasedAt, time: "" };
  const ms = parseIsoTimestamp(purchasedAt);
  if (ms === null) return { date: "", time: "" };
  const sgt = toSgtIso(ms);
  return { date: sgt.slice(0, 10), time: sgt.slice(11, 16) };
}

export function draftFromReceipt(r: Receipt): Draft {
  const when = splitPurchasedAt(r.purchasedAt);
  return {
    retailerId: r.retailerId ?? "",
    storeLabel: r.storeLabel ?? "",
    date: when.date,
    time: when.time,
    receiptNumber: r.receiptNumber ?? "",
    printedTotal: moneyText(r.printedTotal),
    gstMode: r.gstMode ?? "",
    gstAmount: moneyText(r.gstAmount),
    lines: r.reviewLines.map((l) => ({
      lineNo: l.lineNo,
      kind: l.kind,
      description: l.description,
      qty: String(l.quantity),
      unitPrice: moneyText(l.unitPrice),
      discount: moneyText(l.lineDiscount),
      total: moneyText(l.lineTotal),
      productId: l.productId,
      identification: l.identification,
      base: l,
    })),
    adjustments: r.adjustments.map((a) => ({ id: a.id, kind: a.kind, label: a.label, amount: moneyText(a.amount), source: a.source })),
  };
}

export function newLine(lines: readonly LineDraft[]): LineDraft {
  const lineNo = lines.reduce((m, l) => Math.max(m, l.lineNo), 0) + 1;
  return { lineNo, kind: "product", description: "", qty: "1", unitPrice: "", discount: "0.00", total: "" };
}

/** A typed amount in cents, or undefined when empty; null when it is not a valid S$ amount. */
export function parseMoneyText(text: string): Cents | undefined | null {
  const t = text.trim();
  if (t === "") return undefined;
  try {
    const c = parseCents(t);
    return isWithinMoneyLimit(c) ? c : null;
  } catch {
    return null;
  }
}

function parseQty(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(?:\.\d{1,3})?$/.test(t)) return null;
  const q = Number(t);
  return q > 0 && q <= 1_000_000 ? q : null;
}

/** Line total after a quantity or price change: round(qty x price) - discount, in exact cents. */
export function recomputeLineTotal(line: Pick<LineDraft, "qty" | "unitPrice" | "discount">): string | null {
  const q = parseQty(line.qty);
  const u = parseMoneyText(line.unitPrice);
  const d = parseMoneyText(line.discount) ?? 0;
  if (q === null || u === undefined || u === null || d === null) return null;
  const gross = qtyTimesUnitPriceCents(q, centsToNumber(u));
  return gross === undefined ? null : centsToDecimalText(gross - d);
}

// ───────────────────────── working copy (review.json) ─────────────────────────

export interface Problem {
  field: string;
  message: string;
}

export interface Copy {
  header: ReviewHeader;
  /** review.json header: every key written, `null` where the reviewer left the field empty. */
  fileHeader: ReviewData["header"];
  reviewLines: ReviewLine[];
  adjustments: ReceiptAdjustment[];
  problems: Problem[];
}

/** Parse the draft. Fields that do not parse are listed in `problems` and left out of the copy (R1 then fails). */
export function draftToCopy(d: Draft, receipt: Pick<Receipt, "id" | "roundingAdjustment" | "purchasedAt">): Copy {
  const problems: Problem[] = [];
  const money = (field: string, text: string, what: string, nonNeg = false): number | undefined => {
    const c = parseMoneyText(text);
    if (c === null || (nonNeg && c !== undefined && c < 0)) {
      problems.push({ field, message: `${what} is not a valid amount` });
      return undefined;
    }
    return c === undefined ? undefined : centsToNumber(c);
  };

  let purchasedAt: string | undefined;
  if (d.date.trim() !== "") {
    const base = splitPurchasedAt(receipt.purchasedAt);
    if (base.date === d.date && base.time === d.time && receipt.purchasedAt) purchasedAt = receipt.purchasedAt;
    else if (!isIsoDate(d.date)) problems.push({ field: "date", message: "Date is not a valid date" });
    else if (d.time.trim() === "") purchasedAt = d.date;
    else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time)) problems.push({ field: "time", message: "Time is not a valid time" });
    else purchasedAt = `${d.date}T${d.time}:00+08:00`;
  }

  const header: ReviewHeader = {};
  const set = <K extends keyof ReviewHeader>(k: K, v: ReviewHeader[K] | undefined) => {
    if (v !== undefined) header[k] = v;
  };
  set("retailerId", d.retailerId || undefined);
  set("storeLabel", d.storeLabel.trim() || undefined);
  set("purchasedAt", purchasedAt);
  set("receiptNumber", d.receiptNumber.trim() || undefined);
  set("printedTotal", money("printedTotal", d.printedTotal, "Printed total", true));
  set("gstMode", d.gstMode || undefined);
  set("gstAmount", money("gstAmount", d.gstAmount, "GST amount"));
  set("roundingAdjustment", receipt.roundingAdjustment);

  const fileHeader: ReviewData["header"] = {};
  for (const k of ["retailerId", "storeLabel", "purchasedAt", "receiptNumber", "printedTotal", "gstMode", "gstAmount", "roundingAdjustment"] as const) {
    (fileHeader as Record<string, unknown>)[k] = header[k] ?? null;
  }

  const reviewLines: ReviewLine[] = d.lines.map((l, i) => {
    const n = i + 1;
    const qty = parseQty(l.qty);
    if (qty === null) problems.push({ field: `line${l.lineNo}.qty`, message: `Line ${n}: quantity must be a number above 0` });
    const unitPrice = money(`line${l.lineNo}.unitPrice`, l.unitPrice, `Line ${n}: price each`, true);
    const discount = money(`line${l.lineNo}.discount`, l.discount, `Line ${n}: discount`);
    const total = money(`line${l.lineNo}.total`, l.total, `Line ${n}: amount`);
    if (l.total.trim() === "" ) problems.push({ field: `line${l.lineNo}.total`, message: `Line ${n}: amount is missing` });
    if (l.description.trim() === "") problems.push({ field: `line${l.lineNo}.description`, message: `Line ${n}: description is missing` });
    const product = l.kind === "product" ? l.productId : undefined;
    return {
      id: `${receipt.id}.l${l.lineNo}`,
      receiptId: receipt.id,
      extractedLineId: l.base?.extractedLineId,
      lineNo: l.lineNo,
      kind: l.kind,
      description: l.description.trim().slice(0, 500),
      quantity: qty ?? 0,
      quantityUnit: l.base?.quantityUnit,
      unitPrice,
      lineDiscount: discount ?? 0,
      // An unreadable amount is NaN here: the R1 check reads it as missing and cannot pass.
      lineTotal: total ?? Number.NaN,
      productId: product,
      identification: product ? l.identification : undefined,
      suggestions: l.base?.suggestions ?? [],
    };
  });

  const adjustments: ReceiptAdjustment[] = d.adjustments.map((a) => ({
    id: a.id,
    receiptId: receipt.id,
    kind: a.kind,
    label: a.label.trim() || "Adjustment",
    amount: money(`adj.${a.id}`, a.amount, `${a.label || "Adjustment"}`) ?? Number.NaN,
    source: a.source,
  }));

  return { header, fileHeader, reviewLines, adjustments, problems };
}

/** review.json data: the full working copy, and the decision when there is one. */
export function reviewData(receiptId: string, copy: Copy, decision?: ReviewDecision): ReviewData {
  if (copy.problems.length) throw new TypeError(copy.problems.map((p) => p.message).join("; "));
  const data: ReviewData = { receiptId, header: copy.fileHeader, reviewLines: copy.reviewLines, adjustments: copy.adjustments };
  if (decision) data.decision = decision;
  return data;
}

// ───────────────────────── live checks (core rules) ─────────────────────────

export function dedupeRecordOf(r: Receipt): DedupeRecord {
  let printedTotal: Cents | undefined;
  try {
    printedTotal = r.printedTotal === undefined ? undefined : numberToCents(r.printedTotal);
  } catch {
    printedTotal = undefined;
  }
  return {
    receiptId: r.id,
    sha256s: (r.pages ?? []).map((p) => p.sha256),
    status: r.status,
    retailerId: r.retailerId,
    receiptNumber: r.receiptNumber,
    purchasedAt: r.purchasedAt,
    printedTotal,
  };
}

/** The twin the owner already said this receipt is not a copy of (review decision not_duplicate). */
export function notDuplicateOf(r: Pick<Receipt, "status" | "duplicateOfReceiptId">): string | undefined {
  return r.status === "needs_review" ? r.duplicateOfReceiptId : undefined;
}

export interface LiveChecks {
  reconciliation: ReconciliationCents;
  duplicate: DuplicateResult;
  /** R3 found the twin the owner already marked "not a duplicate". */
  duplicateOverridden: boolean;
  d15: D15Result;
}

/**
 * D43: the currency a receipt's amounts are in: the chosen store's (ringgit for a Johor Bahru store), else what the
 * receipt was read as. Every amount on the review screen is in it; the purchase is saved in S$.
 */
export function receiptCurrency(receipt: Pick<Receipt, "currency">, retailerId: string | undefined): "SGD" | "MYR" {
  const store = retailerId ? retailerById(retailerId) : undefined;
  return store ? store.currency : receipt.currency === "MYR" ? "MYR" : "SGD";
}

export function liveChecks(
  receipt: Receipt,
  copy: Copy,
  ctx: {
    receipts: readonly Receipt[]; knownProductIds: ReadonlySet<string>; nowMs: number; notDuplicateOf?: string; knownRetailerIds?: ReadonlySet<string>;
    /** D43: the owner's rate, S$1 = RM x, when set. */
    myrPerSgd?: number;
  },
): LiveChecks {
  const h = copy.header;
  const currency = receiptCurrency(receipt, h.retailerId);
  const reconciliation = reconcileReview({ printedTotal: h.printedTotal, gstMode: h.gstMode, gstAmount: h.gstAmount }, copy.reviewLines, copy.adjustments, currency);
  const candidate = dedupeRecordOf({ ...receipt, retailerId: h.retailerId, receiptNumber: h.receiptNumber, purchasedAt: h.purchasedAt, printedTotal: h.printedTotal });
  const duplicate = recheckDuplicate(candidate, ctx.receipts.filter((r) => r.id !== receipt.id).map(dedupeRecordOf));
  const duplicateOverridden = duplicate.isDuplicate && ctx.notDuplicateOf !== undefined && duplicate.duplicateOfReceiptId === ctx.notDuplicateOf;
  const d15 = evaluateD15({
    reconciliation,
    currency: { currency, rateSet: ctx.myrPerSgd !== undefined && isValidRate(ctx.myrPerSgd) },
    retailerId: h.retailerId,
    // The stores this dataset knows (the store picker offers exactly these), so a store picked there counts.
    knownRetailerIds: ctx.knownRetailerIds,
    purchasedAt: h.purchasedAt,
    duplicate: duplicateOverridden ? { isDuplicate: false } : duplicate,
    lines: copy.reviewLines,
    knownProductIds: ctx.knownProductIds,
    nowMs: ctx.nowMs,
  });
  return { reconciliation, duplicate, duplicateOverridden, d15 };
}

// ───────────────────────── product search, aliases ─────────────────────────

export interface ProductOption {
  id: string;
  label: string;
}

export const productLabel = (p: Pick<Product, "brand" | "name" | "variantLabel">): string => [p.brand, p.name, p.variantLabel].filter(Boolean).join(" ");

/** Products whose label contains every typed word (as a word start), best token match first. */
export function searchProducts(query: string, products: readonly ProductOption[], limit = 8): ProductOption[] {
  const q = tokens(query);
  if (q.length === 0) return [];
  const hits: Array<{ p: ProductOption; score: number }> = [];
  for (const p of products) {
    const words = tokens(p.label);
    if (!q.every((t) => words.some((w) => w.startsWith(t)))) continue;
    hits.push({ p, score: tokenSimilarity(query, p.label) });
  }
  return hits.sort((a, b) => b.score - a.score || a.p.label.localeCompare(b.p.label)).slice(0, limit).map((h) => h.p);
}

const PACK = /(?:\d{1,4}\s*[x×]\s*)?\d+(?:\.\d+)?\s*(?:kg|g|ml|ltr|litres?|l|pcs?|rolls|s)\b(?:\s*[x×]\s*\d{1,4})?/i;

/** A starting point for a new product from the receipt text: "MEIJI FRESH MILK 2L" is "Meiji Fresh Milk", pack "2L". */
export function newProductDraft(text: string): { name: string; quantityText?: string } {
  const pack = PACK.exec(text)?.[0].trim();
  const good = pack !== undefined && parsePackText(pack) !== null;
  const name = (good ? text.replace(pack, " ") : text).replace(/\s+/g, " ").trim();
  // Only shouted text is recased; anything already in mixed case is the way someone wrote it.
  const cased = name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s(])\p{L}/gu, (c) => c.toUpperCase()) : name;
  return good ? { name: cased, quantityText: pack } : { name: cased };
}

/** Match a line to a product, and every other unmatched line with the same text along with it. */
export function matchLines(lines: readonly LineDraft[], lineNo: number, productId: string): LineDraft[] {
  const text = normaliseLineText(lines.find((l) => l.lineNo === lineNo)?.description ?? "");
  return lines.map((l) =>
    l.lineNo === lineNo || (l.kind === "product" && !l.productId && text !== "" && normaliseLineText(l.description) === text)
      ? { ...l, productId, identification: MANUAL_MATCH }
      : l,
  );
}

/** Lines whose figures need a look when the screen opens: unsure reading, sums that do not work, or missing parts. */
export function linesToCheck(receipt: Pick<Receipt, "extractedLines">, draft: Draft, flagged: ReadonlySet<number>): Set<number> {
  const unsure = new Set(receipt.extractedLines.filter(isLowConfidence).map((l) => l.id));
  return new Set(
    draft.lines
      .filter((l) => flagged.has(l.lineNo) || !l.description.trim() || !l.total.trim() || (l.base?.extractedLineId !== undefined && unsure.has(l.base.extractedLineId)))
      .map((l) => l.lineNo),
  );
}

/** Identification for a product the reviewer chose (exact, by a person: R4 counts it as matched). */
export const MANUAL_MATCH: Identification = { source: "manual", confidence: 1, matchType: "exact" };

/**
 * Aliases learned from lines the reviewer matched by hand: (store, normalised receipt text) -> product, so the
 * next receipt from that store matches exactly (R4). An alias that pointed the same text at another product is
 * corrected in place (same id); one that already says the same is left alone.
 */
export function learnAliases(input: {
  retailerId: string | undefined;
  lines: readonly ReviewLine[];
  rawTextOf: (line: ReviewLine) => string | undefined;
  existing: readonly ProductAlias[];
  newAliasId: () => string;
}): ProductAlias[] {
  if (!input.retailerId) return [];
  const out = new Map<string, ProductAlias>();
  for (const l of input.lines) {
    if (l.kind !== "product" || !l.productId || l.identification?.source !== "manual") continue;
    const text = normaliseLineText(input.rawTextOf(l) ?? l.description).slice(0, 400);
    if (!text) continue;
    const key = `${input.retailerId}|${text}`;
    if (out.has(key)) continue;
    const same = input.existing.filter((a) => a.retailerId === input.retailerId && normaliseLineText(a.normalisedText) === text);
    if (same.some((a) => a.productId === l.productId && a.matchType === "exact")) continue;
    const prev = same[0];
    out.set(key, {
      id: prev?.id ?? input.newAliasId(),
      householdId: HOUSEHOLD_ID,
      retailerId: input.retailerId,
      normalisedText: text,
      productId: l.productId,
      matchType: "exact",
      source: "manual",
      confidence: 1,
    });
  }
  return [...out.values()];
}

// ───────────────────────── decisions ─────────────────────────

type AuditRecord = Omit<AuditEntry, "id"> & { id: string };

const RULE_WORDS: Record<string, string> = {
  R1_total_reconciles: "R1 totals",
  R2_retailer_and_date: "R2 store and date",
  R3_not_duplicate: "R3 duplicate",
  R4_all_lines_matched: "R4 products",
  R5_currency: "R5 currency",
};

/** Header fields and working-copy parts the reviewer changed, for the audit entry. */
export function changedFields(receipt: Receipt, copy: Copy): string[] {
  const out: string[] = [];
  const before: Record<string, unknown> = {
    retailerId: receipt.retailerId, storeLabel: receipt.storeLabel, purchasedAt: receipt.purchasedAt, receiptNumber: receipt.receiptNumber,
    printedTotal: receipt.printedTotal, gstMode: receipt.gstMode, gstAmount: receipt.gstAmount,
  };
  for (const [k, v] of Object.entries(before)) if ((copy.header as Record<string, unknown>)[k] !== v) out.push(k);
  const sameLines = JSON.stringify(receipt.reviewLines.map(lineKey)) === JSON.stringify(copy.reviewLines.map(lineKey));
  if (!sameLines) out.push("reviewLines");
  if (JSON.stringify(receipt.adjustments.map((a) => [a.id, a.amount])) !== JSON.stringify(copy.adjustments.map((a) => [a.id, a.amount]))) out.push("adjustments");
  return out;
}
const lineKey = (l: ReviewLine) => [l.lineNo, l.kind, l.description, l.quantity, l.unitPrice ?? null, l.lineDiscount, l.lineTotal, l.productId ?? null];

export type ApprovalPlan =
  | { ok: false; message: string; needsAcknowledgement?: boolean }
  | { ok: true; purchase: Purchase; audit: AuditRecord; aliases: ProductAlias[]; review: ReviewData; failed: string[] };

export interface ApprovalInput {
  receipt: Receipt;
  copy: Copy;
  checks: LiveChecks;
  /** The reviewer ticked "approve anyway" for the checks that did not pass. */
  acknowledged: boolean;
  products: readonly Product[];
  aliases: readonly ProductAlias[];
  ids: { purchaseId: string; auditId: string; newAliasId: () => string };
  /** Write timestamp (ISO). */
  at: string;
  actorMemberId?: string;
  /** D43: the owner's rate, S$1 = RM x; a ringgit receipt cannot be saved without it. */
  myrPerSgd?: number;
}

/** Map an approved working copy to the records written together: aliases, purchase, audit, then review.json. */
export function planApproval(i: ApprovalInput): ApprovalPlan {
  const { receipt, copy, checks } = i;
  if (copy.problems.length) return { ok: false, message: `Fix these first: ${copy.problems.map((p) => p.message).join("; ")}.` };
  const retailerId = copy.header.retailerId;
  const purchasedAt = copy.header.purchasedAt;
  if (!retailerId || !purchasedAt) return { ok: false, message: "Choose the store and the date before approving: a purchase needs both." };
  if (copy.reviewLines.length === 0) return { ok: false, message: "Add at least one line before approving." };
  // D43: ringgit is converted to S$ when the purchase is saved, so a rate is needed; this cannot be approved anyway.
  const myr = receiptCurrency(receipt, retailerId) === "MYR";
  if (myr && !(i.myrPerSgd !== undefined && isValidRate(i.myrPerSgd))) return { ok: false, message: `${SET_RATE_WORDS}.` };
  const failed = checks.d15.checks.filter((c) => !c.passed);
  if (failed.length && !i.acknowledged) {
    return { ok: false, needsAcknowledgement: true, message: "Some checks did not pass. Tick the box to approve anyway, or correct the receipt." };
  }

  let purchase: Purchase;
  try {
    const packs = new Map(i.products.map((p) => [p.id, p.packSize]));
    purchase = buildPurchase({
      purchaseId: i.ids.purchaseId,
      receiptId: receipt.id,
      householdId: HOUSEHOLD_ID,
      retailerId,
      channel: receipt.captureChannel === "app_upload_pdf" ? "online" : "in_store",
      purchasedAt,
      reviewLines: copy.reviewLines,
      adjustments: copy.adjustments,
      gstMode: copy.header.gstMode,
      gstAmount: copy.header.gstMode === "absent" ? undefined : copy.header.gstAmount,
      approvedVia: "member",
      approvedByMemberId: i.actorMemberId,
      createdAt: i.at,
      packSizeOf: (id) => packs.get(id),
      ...(myr && { fromMyr: { myrPerSgd: i.myrPerSgd as number } }),
    });
  } catch (e) {
    return { ok: false, message: `This receipt cannot become a purchase: ${e instanceof Error ? e.message : "invalid lines"}.` };
  }

  const r1 = failed.find((c) => c.rule === "R1_total_reconciles");
  const difference = r1 && checks.reconciliation.difference !== undefined ? centsToNumber(checks.reconciliation.difference) : undefined;
  const failedWords = failed.map((c) => `${RULE_WORDS[c.rule] ?? c.rule}${c.detail ? ` (${c.detail})` : ""}`);
  const reason = failed.length ? `Approved anyway: ${failedWords.join("; ")}`.slice(0, 2000) : undefined;
  const decision: ReviewDecision = { status: "approved", at: i.at, purchaseId: purchase.id };
  if (reason) decision.reason = reason;
  if (difference !== undefined) decision.acknowledgedDifference = difference;
  const review = reviewData(receipt.id, copy, decision);

  const audit: AuditRecord = {
    id: i.ids.auditId,
    householdId: HOUSEHOLD_ID,
    actorMemberId: i.actorMemberId,
    actorKind: "member",
    tableName: "receipt",
    recordId: receipt.id,
    action: "approve",
    before: { status: receipt.status, printedTotal: receipt.printedTotal ?? null, lines: receipt.reviewLines.length },
    after: {
      status: "approved", purchaseId: purchase.id, total: purchase.total, printedTotal: copy.header.printedTotal ?? null,
      lines: purchase.lines.length, failedChecks: failed.map((c) => c.rule),
    },
    changedFields: changedFields(receipt, copy),
    reason: reason ?? "Approved, every check passed",
    createdAt: i.at,
  };

  const extracted = new Map(receipt.extractedLines.map((e) => [e.id, e.rawText]));
  const aliases = learnAliases({
    retailerId,
    lines: copy.reviewLines,
    rawTextOf: (l) => (l.extractedLineId ? extracted.get(l.extractedLineId) : undefined),
    existing: i.aliases,
    newAliasId: i.ids.newAliasId,
  });
  return { ok: true, purchase, audit, aliases, review, failed: failed.map((c) => c.rule) };
}

/** Reject or "not a duplicate": review.json with the decision (and the working copy) plus its audit entry. */
export function planDecision(i: {
  receipt: Receipt;
  copy: Copy;
  status: "rejected" | "not_duplicate";
  reason: string;
  auditId: string;
  at: string;
  actorMemberId?: string;
}): { ok: true; review: ReviewData; audit: AuditRecord } | { ok: false; message: string } {
  const reason = i.reason.trim().slice(0, 2000);
  if (!reason) return { ok: false, message: "Give a short reason." };
  if (i.copy.problems.length) return { ok: false, message: `Fix these first: ${i.copy.problems.map((p) => p.message).join("; ")}.` };
  const review = reviewData(i.receipt.id, i.copy, { status: i.status, at: i.at, reason });
  const words = i.status === "rejected" ? `Rejected: ${reason}` : `Not a duplicate of ${i.receipt.duplicateOfReceiptId ?? "another receipt"}: ${reason}`;
  const audit: AuditRecord = {
    id: i.auditId,
    householdId: HOUSEHOLD_ID,
    actorMemberId: i.actorMemberId,
    actorKind: "member",
    tableName: "receipt",
    recordId: i.receipt.id,
    action: i.status === "rejected" ? "reject" : "update",
    before: { status: i.receipt.status },
    after: { status: i.status === "rejected" ? "rejected" : "needs_review", decision: i.status },
    changedFields: ["decision"],
    reason: words.slice(0, 2000),
    createdAt: i.at,
  };
  return { ok: true, review, audit };
}

/**
 * The decision an edit-only save must carry so it does not undo an earlier "not a duplicate" (the loader does
 * not hand the review decision back, so it is rebuilt from that decision's audit entry).
 */
export function keptDecision(receipt: Receipt, audit: readonly AuditEntry[]): ReviewDecision | undefined {
  if (notDuplicateOf(receipt) === undefined) return undefined;
  const entry = [...audit].reverse().find((a) => a.tableName === "receipt" && a.recordId === receipt.id && (a.after as { decision?: unknown } | undefined)?.decision === "not_duplicate");
  const reason = entry?.reason?.replace(/^Not a duplicate of [^:]*: /, "") || "Marked not a duplicate";
  return { status: "not_duplicate", at: entry?.createdAt ?? receipt.createdAt, reason };
}
