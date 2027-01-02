/**
 * ~6 months of grocery receipts (2026-05-20 .. 2026-11-17) generated deterministically from the
 * shared price model, then reduced to Purchases (approved / auto_approved receipts ONLY).
 * All arithmetic is done in integer cents so every approved receipt reconciles exactly (D15).
 */
import type {
  ApprovalCheck,
  Receipt,
  ReceiptAdjustment,
  ExtractedLine,
  ExtractionRun,
  Identification,
  LineDiscount,
  PriceChannel,
  Purchase,
  PurchaseLine,
  ProductAlias,
  ReviewLine,
  StoredDocument,
  CaptureChannel,
  AuditEntry,
  ReceiptStatus,
  ProductMatchSuggestion,
} from '../../domain/types.ts';
import { GROCERY_DEFS, defByKey, productId, products, displayName } from './catalogue.ts';
import type { GroceryDef } from './catalogue.ts';
import { HOUSEHOLD_ID, household, members } from './household.ts';
import {
  HISTORY_START,
  addDays,
  addMinutes,
  at,
  daysBetween,
  fakeSha256,
  fromCents,
  ean13Of,
  rnd,
  weekday,
} from '../../domain/helpers.ts';
import { promoOn, shelfCentsOn } from './pricing.ts';
import { retailerId } from './retailers.ts';
import { unitPriceFor } from '../../domain/units.ts';

const STORE_LABEL: Record<string, string> = {
  fairprice: 'FairPrice Finest Junction 8',
  'sheng-siong': 'Sheng Siong Ang Mo Kio Ave 3',
  'cold-storage': 'Cold Storage Junction 8',
  giant: 'Giant Ang Mo Kio Hub',
  redmart: 'RedMart (delivery)',
  lotuss: "Lotus's Mount Austin, Johor Bahru",
};
const RETAILER_RAW: Record<string, string> = {
  fairprice: 'NTUC FairPrice Co-operative Ltd',
  'sheng-siong': 'Sheng Siong Supermarket Pte Ltd',
  'cold-storage': 'Cold Storage Singapore (1983) Pte Ltd',
  giant: 'Giant Hypermarket',
  redmart: 'RedMart Limited (Lazada)',
  lotuss: "LOTUS'S STORES (MALAYSIA) SDN BHD",
};

const memberIds = members.map((m) => m.userId);
const CAT_ORDER = ['dairy', 'produce', 'meat', 'bakery', 'pantry', 'beverages', 'household', 'personal-care', 'baby'];

// ───────────────────────── trips & simulated baskets ─────────────────────────

interface Trip {
  date: string;
  time: string;
  slug: string;
  channel: PriceChannel;
  items: Array<{ def: GroceryDef; qty: number }>;
}

const LAST_REGULAR_DAY = '2026-11-14';

function buildTrips(): Trip[] {
  const trips: Trip[] = [];
  for (let w = 0; w < 27; w++) {
    const mon = addDays(HISTORY_START, w * 7);
    const wed = addDays(mon, 2);
    const sat = addDays(mon, 5);
    const sun = addDays(mon, 6);
    const mm = (k: string, base: number, span: number) =>
      String(base + Math.floor(rnd(k) * span)).padStart(2, '0');
    trips.push({ date: wed, time: `18:${mm(`wt${w}`, 10, 45)}:00`, slug: rnd(`wed${w}`) < 0.78 ? 'fairprice' : 'sheng-siong', channel: 'in_store', items: [] });
    const r = rnd(`sat${w}`);
    const satSlug = r < 0.35 ? 'sheng-siong' : r < 0.55 ? 'cold-storage' : r < 0.75 ? 'giant' : 'fairprice';
    trips.push({ date: sat, time: `10:${mm(`st${w}`, 5, 50)}:00`, slug: satSlug, channel: 'in_store', items: [] });
    if (w % 3 === 1) trips.push({ date: sun, time: `20:${mm(`rt${w}`, 0, 50)}:00`, slug: 'redmart', channel: 'online', items: [] });
  }
  return trips.filter((t) => t.date >= '2026-05-20' && t.date <= LAST_REGULAR_DAY).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

function allowedSlugs(def: GroceryDef): string[] {
  const base = def.bulky ? ['fairprice', 'sheng-siong', 'giant', 'redmart'] : ['fairprice', 'sheng-siong', 'cold-storage', 'giant'];
  return base.filter((s) => !(def.notAt ?? []).includes(s));
}

function simulate(trips: Trip[]): void {
  for (const def of GROCERY_DEFS) {
    const ok = allowedSlugs(def);
    let next = addDays(HISTORY_START, Math.floor(rnd(`start|${def.key}`) * def.intervalDays));
    let n = 0;
    while (next <= LAST_REGULAR_DAY) {
      const trip = trips.find((t) => t.date >= next && ok.includes(t.slug));
      if (!trip) break;
      n++;
      let qty = def.typicalQty;
      if (def.variable) qty = Math.round(def.typicalQty * (0.75 + 0.5 * rnd(`kg|${def.key}|${n}`)) * 100) / 100;
      else if (rnd(`q|${def.key}|${n}`) < 0.12) qty += 1;
      trip.items.push({ def, qty });
      next = addDays(trip.date, Math.max(1, Math.round(def.intervalDays * (0.85 + 0.3 * rnd(`iv|${def.key}|${n}`)))));
    }
  }
}

// ───────────────────────── pricing a basket (integer cents) ─────────────────────────

interface CoreLine {
  kind: 'product' | 'fee';
  def?: GroceryDef;
  description: string;
  rawText: string;
  qty: number;
  quantityUnit: 'each' | 'kg';
  unitCents: number;
  amountCents: number;
  discountCents: number;
  discountLabel?: string;
  /** product line not in the catalogue (needs review) */
  unmatched?: boolean;
}

function priceItem(def: GroceryDef, slug: string, date: string, qty: number): CoreLine {
  const unit = shelfCentsOn(def, slug, date);
  const amount = Math.round(qty * unit);
  let discount = 0;
  let label: string | undefined;
  const promo = promoOn(def, slug, date);
  if (promo && date >= promo.validFrom && date <= promo.validTo) {
    if (promo.type === 'multi_buy') {
      const min = promo.minQty ?? 2;
      if (qty >= min) {
        discount = Math.floor(qty / min) * (min * unit - promo.promoPriceCents);
        label = promo.descriptionRaw;
      }
    } else if (promo.type === 'member_price') {
      if (promo.membershipProgram && household.membershipPrograms.includes(promo.membershipProgram)) {
        discount = Math.round(qty * (unit - promo.promoPriceCents));
        label = promo.descriptionRaw;
      }
    } else {
      discount = Math.round(qty * (unit - promo.promoPriceCents));
      label = promo.descriptionRaw;
    }
    if (discount <= 0) {
      discount = 0;
      label = undefined;
    }
  }
  const raw = `${def.brand ?? ''} ${def.name}`.trim().toUpperCase().slice(0, 28);
  return {
    kind: 'product',
    def,
    description: displayName(def),
    rawText: raw,
    qty,
    quantityUnit: def.variable ? 'kg' : 'each',
    unitCents: unit,
    amountCents: amount,
    discountCents: discount,
    discountLabel: label,
  };
}

interface Core {
  lines: CoreLine[];
  /** receipt-level discount (negative cents), 0 if none */
  voucherCents: number;
  voucherLabel?: string;
  roundingCents: number;
  subtotalCents: number;
  totalCents: number;
  gstCents: number;
}

const net = (l: CoreLine): number => l.amountCents - l.discountCents;
const round5 = (c: number): number => Math.round(c / 5) * 5;

function buildCore(slug: string, date: string, channel: PriceChannel, productLines: CoreLine[], seed: string): Core {
  const lines = [...productLines];
  const productNet = lines.reduce((s, l) => s + net(l), 0);
  if (channel === 'online') {
    if (productNet < 6000) lines.push({ kind: 'fee', description: 'Delivery fee', rawText: 'DELIVERY FEE', qty: 1, quantityUnit: 'each', unitCents: 590, amountCents: 590, discountCents: 0 });
  } else if (rnd(`bag|${seed}`) < 0.35) {
    const n = 1 + Math.floor(rnd(`bagn|${seed}`) * 3);
    lines.push({ kind: 'fee', description: 'Carrier bag charge', rawText: 'CARRIER BAG CHARGE', qty: n, quantityUnit: 'each', unitCents: 5, amountCents: 5 * n, discountCents: 0 });
  }
  const subtotal = lines.reduce((s, l) => s + net(l), 0);
  let voucher = 0;
  let voucherLabel: string | undefined;
  if (slug === 'fairprice' && subtotal >= 5000 && rnd(`v|${seed}`) < 0.25) {
    voucher = -300;
    voucherLabel = 'NTUC $3 Plus! voucher';
  } else if (slug === 'redmart' && subtotal >= 6000 && rnd(`v|${seed}`) < 0.4) {
    voucher = -500;
    voucherLabel = 'RedMart $5 off $60';
  }
  let rounding = 0;
  if (channel === 'in_store' && rnd(`cash|${seed}`) < 0.12) rounding = round5(subtotal + voucher) - (subtotal + voucher);
  const total = subtotal + voucher + rounding;
  return {
    lines,
    voucherCents: voucher,
    voucherLabel,
    roundingCents: rounding,
    subtotalCents: subtotal,
    totalCents: total,
    gstCents: Math.round(((subtotal + voucher) * 9) / 109),
  };
}

/** Pro-rata allocation of a (negative) receipt-level amount over product lines; remainder to the largest. */
function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!total || !sum) return weights.map(() => 0);
  const out = weights.map((w) => Math.trunc((total * w) / sum));
  const rem = total - out.reduce((a, b) => a + b, 0);
  let big = 0;
  weights.forEach((w, i) => {
    if (w > weights[big]) big = i;
  });
  out[big] += rem;
  return out;
}

// ───────────────────────── receipt assembly ─────────────────────────

export const aliases: ProductAlias[] = [];
export const documents: StoredDocument[] = [];
export const receiptAudit: AuditEntry[] = [];
const aliasSeen = new Map<string, Identification['source']>();
let auditSeq = 1;
let aliasSeq = 1;

const conf = (k: string, lo = 0.93): number => Math.round((lo + rnd(k) * (0.995 - lo)) * 1000) / 1000;

interface AssembleOpts {
  seq: number;
  date: string;
  time: string;
  slug: string;
  channel: PriceChannel;
  core: Core;
  mode: 'normal' | 'mismatch' | 'unmatched';
}

function assemble(o: AssembleOpts): { receipt: Receipt; purchase?: Purchase } {
  const id = `rcpt-${String(o.seq).padStart(3, '0')}`;
  const rid = retailerId(o.slug);
  const purchasedAt = at(o.date, o.time);
  const createdAt = addMinutes(purchasedAt, 25 + Math.floor(rnd(`cr|${id}`) * 150));
  const capRoll = rnd(`cap|${id}`);
  const capture: CaptureChannel = o.channel === 'online' ? 'app_upload_pdf' : capRoll < 0.45 ? 'app_camera' : capRoll < 0.75 ? 'telegram' : 'app_upload_image';
  const uploader = capture === 'telegram' ? memberIds[Math.floor(rnd(`up|${id}`) * 2)] : memberIds[Math.floor(rnd(`up|${id}`) * 3)];
  const doc: StoredDocument = {
    id: `doc-${id}`,
    householdId: HOUSEHOLD_ID,
    kind: 'receipt',
    storagePath: `receipts/${o.date.slice(0, 4)}/${o.date.slice(5, 7)}/${id}.${capture === 'app_upload_pdf' ? 'pdf' : 'jpg'}`,
    mimeType: capture === 'app_upload_pdf' ? 'application/pdf' : 'image/jpeg',
    byteSize: 180_000 + Math.floor(rnd(`sz|${id}`) * 700_000),
    sha256: fakeSha256(`receipt|${id}`),
    captureChannel: capture,
    uploadedByMemberId: uploader,
    createdAt,
  };
  documents.push(doc);

  const core = o.core;
  const productIdx = core.lines.map((l, i) => (l.kind === 'product' ? i : -1)).filter((i) => i >= 0);
  const alloc = allocate(core.voucherCents, productIdx.map((i) => net(core.lines[i])));

  // identification per product line
  let manualLines = 0;
  const idents: Array<Identification | undefined> = core.lines.map((l) => {
    if (l.kind !== 'product' || l.unmatched || !l.def) return undefined;
    const pid = productId(l.def.key);
    const key = `${o.slug}|${pid}`;
    if (o.mode !== 'normal') return { source: 'barcode_cache' as const, confidence: 0.95, matchType: 'exact' as const };
    const seen = aliasSeen.get(key);
    if (seen) return { source: 'receipt_alias' as const, confidence: 0.98, matchType: 'exact' as const };
    const hasBarcode = !l.def.variable && products.find((p) => p.id === pid)!.barcodes.length > 0;
    const manual = !hasBarcode || rnd(`first|${key}`) < 0.2;
    const approver = memberIds[o.seq % 3];
    aliasSeen.set(key, manual ? 'manual' : 'barcode_cache');
    aliases.push({
      id: `alias-${String(aliasSeq++).padStart(3, '0')}`,
      householdId: HOUSEHOLD_ID,
      retailerId: rid,
      normalisedText: l.rawText.toLowerCase(),
      productId: pid,
      matchType: 'exact',
      source: manual ? 'manual' : 'barcode_cache',
      confidence: manual ? 1 : 0.95,
    });
    if (manual) {
      manualLines++;
      return { source: 'manual' as const, confidence: 1, matchType: 'exact' as const, verifiedByMemberId: approver, verifiedAt: addMinutes(createdAt, 20) };
    }
    return { source: 'barcode_cache' as const, confidence: 0.95, matchType: 'exact' as const };
  });

  const runId = `exr-${id}`;
  const extraction: ExtractionRun = {
    id: runId,
    receiptId: id,
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    promptVersion: 'receipt-extract-v1.3',
    schemaVersion: 'extracted-receipt-v1',
    status: 'succeeded',
    inputTokens: 1900 + core.lines.length * 55,
    outputTokens: 380 + core.lines.length * 85,
    costUsd: 0,
    startedAt: addMinutes(createdAt, 1),
    finishedAt: addMinutes(createdAt, 1.4),
  };
  extraction.costUsd = Math.round(((extraction.inputTokens! * 3 + extraction.outputTokens! * 15) / 1e6) * 10000) / 10000;

  // misread for the mismatch receipt: first multi-pack line's extracted amount is 0.40 too low
  const misreadIdx = o.mode === 'mismatch' ? productIdx[Math.min(1, productIdx.length - 1)] : -1;

  const extractedLines: ExtractedLine[] = [];
  const reviewLines: ReviewLine[] = [];
  const purchaseLines: PurchaseLine[] = [];
  const pid2 = `pur-${id.slice(5)}`;
  let productPos = 0;
  core.lines.forEach((l, i) => {
    const lineNo = i + 1;
    const isProduct = l.kind === 'product';
    const printedBarcode = isProduct && l.def && idents[i]?.source === 'barcode_cache' ? ean13Of(products.find((p) => p.id === productId(l.def!.key))?.barcodes[0]?.barcode ?? '0') : undefined;
    const a = isProduct ? alloc[productPos++] : 0;
    const misread = i === misreadIdx;
    const extractedAmount = misread ? l.amountCents - 40 : l.amountCents;
    const discounts: LineDiscount[] = l.discountCents ? [{ label: l.discountLabel ?? 'Promotion', amount: fromCents(l.discountCents) }] : [];
    extractedLines.push({
      id: `exl-${id}-${lineNo}`,
      extractionRunId: runId,
      receiptId: id,
      lineNo,
      rawText: l.rawText,
      description: l.description,
      barcode: printedBarcode,
      quantity: l.qty,
      quantityUnit: l.quantityUnit,
      unitPrice: fromCents(l.unitCents),
      amount: fromCents(extractedAmount),
      discounts,
      isNonProduct: !isProduct,
      confidence: {
        description: conf(`d|${id}|${i}`),
        quantity: conf(`q|${id}|${i}`, 0.95),
        unitPrice: conf(`u|${id}|${i}`, 0.95),
        amount: misread ? 0.58 : conf(`a|${id}|${i}`, 0.95),
      },
    });
    const suggestions: ProductMatchSuggestion[] = [];
    if (l.unmatched) {
      const fuzzy = l.def ? productId(l.def.key) : undefined;
      if (fuzzy) suggestions.push({ productId: fuzzy, matchType: 'equivalent', source: 'receipt_fuzzy', confidence: 0.58 });
    }
    reviewLines.push({
      id: `rvl-${id}-${lineNo}`,
      receiptId: id,
      extractedLineId: `exl-${id}-${lineNo}`,
      lineNo,
      kind: isProduct ? 'product' : 'fee',
      description: l.description,
      quantity: l.qty,
      quantityUnit: l.quantityUnit,
      unitPrice: fromCents(l.unitCents),
      lineDiscount: fromCents(l.discountCents),
      lineTotal: fromCents(extractedAmount - l.discountCents),
      productId: l.unmatched ? undefined : l.def ? productId(l.def.key) : undefined,
      identification: idents[i],
      suggestions,
      editedByMemberId: idents[i]?.verifiedByMemberId,
      editedAt: idents[i]?.verifiedAt,
    });
    if (!l.unmatched) {
      const baseQty = l.def ? products.find((p) => p.id === productId(l.def!.key))!.packSize.baseQuantity * l.qty : undefined;
      const paidNet = net(l);
      purchaseLines.push({
        id: `pl-${id.slice(5)}-${lineNo}`,
        purchaseId: pid2,
        lineNo,
        kind: isProduct ? 'product' : 'fee',
        productId: l.def ? productId(l.def.key) : undefined,
        description: l.description,
        identification: idents[i],
        quantity: l.qty,
        baseQuantity: baseQty !== undefined ? Math.round(baseQty * 1000) / 1000 : undefined,
        unitPricePaid: fromCents(l.unitCents),
        lineDiscount: fromCents(l.discountCents),
        allocatedAdjustment: fromCents(a),
        lineTotalPaid: fromCents(paidNet),
        unitPrice: baseQty && l.def ? unitPriceFor(fromCents(paidNet + a), baseQty, products.find((p) => p.id === productId(l.def!.key))!.packSize.baseUnit) : undefined,
        priceKind: 'paid',
      });
    }
  });

  const adjustments: ReceiptAdjustment[] = [];
  if (core.voucherCents) adjustments.push({ id: `adj-${id}-1`, receiptId: id, kind: 'voucher_discount', label: core.voucherLabel ?? 'Voucher', amount: fromCents(core.voucherCents), source: 'extracted' });
  if (core.roundingCents) adjustments.push({ id: `adj-${id}-2`, receiptId: id, kind: 'rounding', label: 'Rounding', amount: fromCents(core.roundingCents), source: 'extracted' });

  const extractedSum = reviewLines.reduce((s, l) => s + Math.round(l.lineTotal * 100), 0);
  const adjSum = core.voucherCents + core.roundingCents;
  const computed = extractedSum + adjSum;
  const diff = core.totalCents - computed;
  const reconciles = Math.abs(diff) <= 1;
  const unmatchedCount = core.lines.filter((l) => l.unmatched).length;
  const checks: ApprovalCheck[] = [
    { rule: 'R1_total_reconciles', passed: reconciles, detail: reconciles ? undefined : `Lines sum S$${(computed / 100).toFixed(2)} vs printed S$${(core.totalCents / 100).toFixed(2)} (diff S$${(Math.abs(diff) / 100).toFixed(2)})` },
    { rule: 'R2_retailer_and_date', passed: true },
    { rule: 'R3_not_duplicate', passed: true },
    { rule: 'R4_all_lines_matched', passed: unmatchedCount === 0 && manualLines === 0, detail: unmatchedCount ? `${unmatchedCount} product lines have no matched product` : manualLines ? `${manualLines} ${manualLines === 1 ? "line" : "lines"} needed member verification` : undefined },
  ];

  let status: ReceiptStatus;
  if (o.mode !== 'normal') status = 'needs_review';
  else status = manualLines > 0 ? 'approved' : 'auto_approved';
  const approver = memberIds[o.seq % 3];
  const approvedAt = status === 'approved' ? addMinutes(createdAt, 22) : status === 'auto_approved' ? addMinutes(createdAt, 2) : undefined;

  const receipt: Receipt = {
    id,
    householdId: HOUSEHOLD_ID,
    documentId: doc.id,
    document: doc,
    captureChannel: capture,
    status,
    retailerId: rid,
    retailerNameRaw: RETAILER_RAW[o.slug],
    storeLabel: STORE_LABEL[o.slug],
    purchasedAt,
    receiptNumber: `${o.slug.slice(0, 2).toUpperCase()}${String(Math.floor(rnd(`rn|${id}`) * 9_000_000) + 1_000_000)}`,
    printedTotal: fromCents(core.totalCents),
    gstMode: 'inclusive',
    gstAmount: fromCents(core.gstCents),
    roundingAdjustment: fromCents(core.roundingCents),
    approvalChecks: status === 'approved' ? checks.map((c) => (c.rule === 'R4_all_lines_matched' ? { ...c, detail: `${c.detail}; verified by member` } : c)) : checks,
    reconciliation: {
      linesTotal: fromCents(extractedSum),
      adjustmentsTotal: fromCents(adjSum),
      gstAdded: 0,
      computedTotal: fromCents(computed),
      printedTotal: fromCents(core.totalCents),
      difference: fromCents(diff),
      withinTolerance: reconciles,
      gstPlausible: true,
    },
    latestExtraction: extraction,
    extractedLines,
    reviewLines,
    adjustments,
    approvedByMemberId: status === 'approved' ? approver : undefined,
    approvedAt,
    createdByMemberId: uploader,
    createdAt,
  };

  if (status !== 'approved' && status !== 'auto_approved') return { receipt };

  const purchase: Purchase = {
    id: pid2,
    householdId: HOUSEHOLD_ID,
    receiptId: id,
    source: 'receipt',
    retailerId: rid,
    channel: o.channel,
    purchasedAt,
    subtotal: fromCents(core.subtotalCents),
    adjustmentsTotal: fromCents(adjSum),
    gstAmount: fromCents(core.gstCents),
    total: fromCents(core.totalCents),
    approvedVia: status === 'approved' ? 'member' : 'auto',
    approvedByMemberId: status === 'approved' ? approver : undefined,
    lines: purchaseLines,
    createdAt: approvedAt!,
  };
  receipt.purchaseId = purchase.id;
  receiptAudit.push({
    id: auditSeq++,
    householdId: HOUSEHOLD_ID,
    actorMemberId: status === 'approved' ? approver : undefined,
    actorKind: status === 'approved' ? 'member' : 'system',
    tableName: 'receipt',
    recordId: id,
    action: 'approve',
    before: { status: 'needs_review' },
    after: { status, purchaseId: purchase.id, printedTotal: receipt.printedTotal },
    changedFields: ['status', 'purchaseId'],
    reason: status === 'approved' ? 'Verified product match(es) and approved' : 'Auto-approved: R1-R4 passed',
    createdAt: approvedAt!,
  });
  return { receipt, purchase };
}

// ───────────────────────── build everything ─────────────────────────

function catRank(def: GroceryDef): number {
  return CAT_ORDER.indexOf(def.cat);
}

export const receipts: Receipt[] = [];
export const purchases: Purchase[] = [];

(function build() {
  const trips = buildTrips();
  simulate(trips);
  let seq = 1;
  for (const trip of trips) {
    if (!trip.items.length) continue;
    const items = [...trip.items].sort((a, b) => catRank(a.def) - catRank(b.def) || a.def.name.localeCompare(b.def.name));
    const lines = items.map((it) => priceItem(it.def, trip.slug, trip.date, it.qty));
    const core = buildCore(trip.slug, trip.date, trip.channel, lines, `${trip.date}|${trip.slug}`);
    const { receipt, purchase } = assemble({ seq: seq++, date: trip.date, time: trip.time, slug: trip.slug, channel: trip.channel, core, mode: 'normal' });
    receipts.push(receipt);
    if (purchase) purchases.push(purchase);
  }

  // ── special receipts (last few days) ──
  const K = (key: string, qty: number, slug: string, date: string) => priceItem(defByKey(key), slug, date, qty);

  // needs_review #1: S$0.40 total mismatch (a line amount was misread), Cold Storage, Sun 15 Nov
  {
    const date = '2026-11-15';
    const slug = 'cold-storage';
    const lines = [K('meiji-milk', 2, slug, date), K('marigold-yoghurt', 1, slug, date), K('fuji-apples', 2, slug, date), K('salmon', 1, slug, date), K('gardenia-original', 1, slug, date)];
    const core = buildCore(slug, date, 'in_store', lines, 'special-1');
    const { receipt } = assemble({ seq: seq++, date, time: '16:22:00', slug, channel: 'in_store', core, mode: 'mismatch' });
    receipts.push(receipt);
  }
  // needs_review #2: two lines could not be matched, Sheng Siong, Mon 16 Nov (totals reconcile)
  {
    const date = '2026-11-16';
    const slug = 'sheng-siong';
    const lines: CoreLine[] = [K('eggs', 1, slug, date), K('banana', 1, slug, date), K('gardenia-original', 1, slug, date), K('chicken-breast', 0.62, slug, date)];
    const mk = (raw: string, desc: string, cents: number, fuzzy?: string): CoreLine => ({
      kind: 'product', description: desc, rawText: raw, qty: 1, quantityUnit: 'each', unitCents: cents, amountCents: cents, discountCents: 0, unmatched: true, def: fuzzy ? defByKey(fuzzy) : undefined,
    });
    lines.push(mk('SS HB ROLLED OATS 1KG', 'SS house brand rolled oats 1 kg', 285, 'oats'), mk('GOLDEN BOY CASHEW 200G', 'Golden Boy roasted cashew 200 g', 690));
    const core = buildCore(slug, date, 'in_store', lines, 'special-2');
    const { receipt } = assemble({ seq: seq++, date, time: '19:05:00', slug, channel: 'in_store', core, mode: 'unmatched' });
    receipts.push(receipt);
  }
  // D43 needs_review #3: a Johor Bahru receipt in ringgit (Lotus's, Sat 14 Nov), RM45.60. The amounts stay in RM; the
  // owner's rate (S$1 = RM 3.30) converts them to S$ when it is approved. One line is not matched yet.
  {
    const date = '2026-11-14';
    const slug = 'lotuss';
    const rm = (key: string | undefined, raw: string, desc: string, sen: number, unmatched = false): CoreLine => ({
      kind: 'product', def: key ? defByKey(key) : undefined, description: desc, rawText: raw, qty: 1, quantityUnit: 'each', unitCents: sen, amountCents: sen, discountCents: 0, unmatched,
    });
    const lines: CoreLine[] = [
      rm('eggs', 'LTS GRADE A EGGS 10S', 'Grade A eggs 10s', 1120),
      rm('gardenia-original', 'GARDENIA ORIGINAL 400G', 'Gardenia Original Classic 400 g', 450),
      rm(undefined, 'MILO ACTIV-GO 1KG', 'Milo Activ-Go 1 kg', 2990, true),
    ];
    const subtotal = lines.reduce((s, l) => s + net(l), 0);
    const core: Core = { lines, voucherCents: 0, roundingCents: 0, subtotalCents: subtotal, totalCents: subtotal, gstCents: 0 };
    const { receipt } = assemble({ seq: seq++, date, time: '11:48:00', slug, channel: 'in_store', core, mode: 'unmatched' });
    receipt.currency = 'MYR';
    receipt.gstMode = 'absent';
    receipt.gstAmount = undefined;
    receipt.receiptNumber = 'LT0145560';
    if (receipt.reconciliation) receipt.reconciliation = { ...receipt.reconciliation, gstPlausible: undefined };
    receipt.approvalChecks = [
      ...(receipt.approvalChecks ?? []).map((c) => (c.rule === 'R4_all_lines_matched' ? { ...c, detail: '1 product lines have no matched product' } : c)),
      { rule: 'R5_currency', passed: true },
    ];
    receipts.push(receipt);
  }
  // duplicate: Telegram re-forward of the latest approved receipt
  {
    const orig = [...receipts].reverse().find((r) => r.status === 'approved' || r.status === 'auto_approved')!;
    const newId = `rcpt-${String(seq++).padStart(3, '0')}`;
    const copy: Receipt = JSON.parse(JSON.stringify(orig).split(orig.id).join(newId).split(`pur-${orig.id.slice(5)}`).join('pur-none'));
    copy.id = newId;
    copy.status = 'duplicate';
    copy.duplicateOfReceiptId = orig.id;
    copy.captureChannel = 'telegram';
    copy.createdByMemberId = memberIds[1];
    copy.createdAt = '2026-11-15T10:12:00+08:00';
    copy.purchaseId = undefined;
    copy.approvedByMemberId = undefined;
    copy.approvedAt = undefined;
    copy.document = { ...orig.document!, id: `doc-${newId}`, storagePath: `receipts/2026/11/${newId}.jpg`, captureChannel: 'telegram', uploadedByMemberId: memberIds[1], createdAt: copy.createdAt };
    copy.documentId = copy.document.id;
    copy.approvalChecks = (copy.approvalChecks ?? []).map((c) => (c.rule === 'R3_not_duplicate' ? { ...c, passed: false, detail: `Same file hash as ${orig.id}` } : c));
    copy.rejectedReason = undefined;
    documents.push(copy.document);
    receipts.push(copy);
  }
  // processing: just forwarded on Telegram this morning
  {
    const newId = `rcpt-${String(seq++).padStart(3, '0')}`;
    const createdAt = '2026-11-17T08:41:00+08:00';
    const doc: StoredDocument = {
      id: `doc-${newId}`, householdId: HOUSEHOLD_ID, kind: 'receipt', storagePath: `receipts/2026/11/${newId}.jpg`, mimeType: 'image/jpeg', byteSize: 412_880,
      sha256: fakeSha256(`receipt|${newId}`), captureChannel: 'telegram', uploadedByMemberId: memberIds[0], createdAt,
    };
    documents.push(doc);
    receipts.push({
      id: newId, householdId: HOUSEHOLD_ID, documentId: doc.id, document: doc, captureChannel: 'telegram', status: 'processing', roundingAdjustment: 0,
      latestExtraction: { id: `exr-${newId}`, receiptId: newId, provider: 'anthropic', model: 'claude-sonnet-5-5', promptVersion: 'receipt-extract-v1.3', schemaVersion: 'extracted-receipt-v1', status: 'running', startedAt: '2026-11-17T08:41:20+08:00' },
      extractedLines: [], reviewLines: [], adjustments: [], createdByMemberId: memberIds[0], createdAt,
    });
  }

  // one audited correction on an approved receipt: member fixed a fuzzy match (Farmhouse -> Meiji)
  const target = purchases.find((p) => p.approvedVia === 'member' && p.lines.some((l) => l.productId === 'prod-meiji-milk' && l.identification?.source === 'manual'));
  if (target) {
    const line = target.lines.find((l) => l.productId === 'prod-meiji-milk')!;
    receiptAudit.push({
      id: auditSeq++,
      householdId: HOUSEHOLD_ID,
      actorMemberId: target.approvedByMemberId,
      actorKind: 'member',
      tableName: 'review_line',
      recordId: `rvl-${target.receiptId}-${line.lineNo}`,
      action: 'update',
      before: { productId: 'prod-farmhouse-milk', identificationSource: 'receipt_fuzzy', confidence: 0.61 },
      after: { productId: 'prod-meiji-milk', identificationSource: 'manual', confidence: 1 },
      changedFields: ['productId', 'identification'],
      reason: 'Fuzzy match picked Farmhouse milk; the item on the receipt is Meiji Fresh Milk 1 L',
      createdAt: addMinutes(target.createdAt, -3),
    });
  }
  void daysBetween;
  void weekday;
})();
