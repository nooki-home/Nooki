"use client";

import { receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import { useId, useState } from "react";
import { CheckCircle2, XCircle, Info } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Panel, ScreenGrid, Section } from "@/components/layout/Screen";
import { formatSGD } from "@/lib/format";
import {
  CHANNEL_LABEL,
  RULE_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  formatDateTime,
  lineAmount,
  reconcile,
} from "@/lib/capture";
import type { Receipt } from "@/core/domain/types";

export interface AuditNote {
  who: string;
  when: string;
  text: string;
}

const SOURCE_WORDS: Record<string, string> = {
  barcode_off: "barcode lookup",
  barcode_cache: "barcode on file",
  barcode_paid: "barcode lookup",
  receipt_alias: "learned from earlier receipts",
  receipt_fuzzy: "similar name",
  llm_suggested: "reader's suggestion",
  manual: "chosen by a member",
  scraper_listing: "store listing",
};

interface EditLine {
  id: string;
  description: string;
  kind: string;
  discount: number;
  baseTotal: number;
  baseQty: number;
  basePrice: number | undefined;
  qty: string;
  price: string;
  edited: boolean;
  productId?: string;
  baseProductId?: string;
  source?: string;
  confidence?: number;
  lowConfidence: boolean;
  suggestion?: { productId: string; source: string; confidence: number };
}

const inputCls =
  "min-h-11 w-full rounded-control border border-border bg-surface px-3 text-[1rem] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus)]";
const pct = (n: number) => `${Math.round(n * 100)}%`;
const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function ReviewScreen({
  receipt,
  storeName,
  products,
  actor,
  original,
  history,
  now,
}: {
  receipt: Receipt;
  storeName: string;
  products: { id: string; label: string }[];
  actor: string;
  original?: { id: string; label: string };
  history: AuditNote[];
  /** The dataset clock (ISO timestamp): approval notes are stamped with it, not the device clock. */
  now: string;
}) {
  const uid = useId();
  const label = (id?: string) => products.find((p) => p.id === id)?.label ?? "No product";
  const editable = receipt.status === "needs_review" || receipt.status === "duplicate";

  const [lines, setLines] = useState<EditLine[]>(() =>
    receipt.reviewLines.map((l) => {
      const ex = receipt.extractedLines.find((e) => e.id === l.extractedLineId);
      const minConf = ex ? Math.min(ex.confidence.description, ex.confidence.quantity, ex.confidence.unitPrice, ex.confidence.amount) : 1;
      const s = l.suggestions[0];
      return {
        id: l.id,
        description: l.description,
        kind: l.kind,
        discount: l.lineDiscount,
        baseTotal: l.lineTotal,
        baseQty: l.quantity,
        basePrice: l.unitPrice,
        qty: String(l.quantity),
        price: l.unitPrice === undefined ? "" : l.unitPrice.toFixed(2),
        edited: false,
        productId: l.productId,
        baseProductId: l.productId,
        source: l.identification?.source,
        confidence: l.identification?.confidence,
        lowConfidence: minConf < 0.8,
        suggestion: s ? { productId: s.productId, source: s.source, confidence: s.confidence } : undefined,
      };
    }),
  );
  const [totalText, setTotalText] = useState(receipt.printedTotal === undefined ? "" : receipt.printedTotal.toFixed(2));
  const [differentReceipt, setDifferentReceipt] = useState(false);
  const [dupReason, setDupReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [outcome, setOutcome] = useState<null | { kind: "approved" | "rejected"; items: number; note: AuditNote; changes: string[] }>(null);

  const amountOf = (l: EditLine) => {
    if (!l.edited) return l.baseTotal;
    const q = num(l.qty);
    const p = num(l.price);
    return Number.isFinite(q) && Number.isFinite(p) ? lineAmount(q, p, l.discount) : l.baseTotal;
  };
  const gstAdded = receipt.gstMode === "exclusive" ? (receipt.gstAmount ?? 0) : 0;
  const printed = num(totalText);
  const rec = reconcile(
    lines.map(amountOf),
    receipt.adjustments.map((a) => a.amount),
    Number.isFinite(printed) ? printed : undefined,
    gstAdded,
  );
  const unmatched = lines.filter((l) => l.kind === "product" && !l.productId);
  const origDup = receipt.approvalChecks?.find((c) => c.rule === "R3_not_duplicate");
  const dupOk = !origDup || origDup.passed || (differentReceipt && dupReason.trim().length > 0);

  const checks = [
    {
      rule: "R1_total_reconciles" as const,
      passed: rec.withinTolerance,
      detail:
        rec.difference === undefined
          ? "No printed total entered"
          : rec.withinTolerance
            ? `Lines ${formatSGD(rec.computedTotal)} against printed ${formatSGD(rec.printedTotal!)}`
            : `Lines ${formatSGD(rec.computedTotal)} against printed ${formatSGD(rec.printedTotal!)}, difference ${formatSGD(Math.abs(rec.difference))}`,
    },
    {
      rule: "R2_retailer_and_date" as const,
      passed: Boolean(receipt.retailerId && receipt.purchasedAt),
      detail: receipt.retailerId && receipt.purchasedAt ? `${storeName}, ${formatDateTime(receipt.purchasedAt)}` : "The store or the date could not be read",
    },
    {
      rule: "R3_not_duplicate" as const,
      passed: dupOk,
      detail: dupOk
        ? origDup && !origDup.passed
          ? "Marked as a different receipt, with a reason"
          : "No matching receipt found"
        : (origDup?.detail ?? "Looks like a copy of another receipt"),
    },
    {
      rule: "R4_all_lines_matched" as const,
      passed: unmatched.length === 0,
      detail: unmatched.length === 0 ? "All product lines have a product" : `${unmatched.length} product ${unmatched.length === 1 ? "line has" : "lines have"} no product yet`,
    },
  ];
  const allPass = checks.every((c) => c.passed);

  function patch(id: string, p: Partial<EditLine>) {
    setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)));
  }

  function changeList(): string[] {
    const out: string[] = [];
    for (const l of lines) {
      if (l.edited) {
        const q = num(l.qty);
        const p = num(l.price);
        if (q !== l.baseQty) out.push(`${l.description}: quantity ${l.baseQty} to ${l.qty}`);
        if (l.basePrice !== undefined && p !== l.basePrice) out.push(`${l.description}: price ${formatSGD(l.basePrice)} to ${formatSGD(p)}`);
      }
      if (l.productId !== l.baseProductId) out.push(`${l.description}: matched to ${label(l.productId)}`);
    }
    if (receipt.printedTotal !== undefined && printed !== receipt.printedTotal) out.push(`Printed total ${formatSGD(receipt.printedTotal)} to ${formatSGD(printed)}`);
    if (differentReceipt && origDup && !origDup.passed) out.push(`Marked as a different receipt: ${dupReason.trim()}`);
    return out;
  }

  function approve() {
    if (!allPass) return;
    const items = lines.filter((l) => l.kind === "product").length;
    const changes = changeList();
    setOutcome({
      kind: "approved",
      items,
      changes,
      note: { who: actor, when: formatDateTime(now), text: changes.length ? `Approved with ${changes.length} ${changes.length === 1 ? "change" : "changes"}` : "Approved with no changes" },
    });
  }

  function reject() {
    if (!rejectReason.trim()) return;
    setOutcome({
      kind: "rejected",
      items: 0,
      changes: [],
      note: { who: actor, when: formatDateTime(now), text: `Rejected: ${rejectReason.trim()}` },
    });
  }

  const status = outcome ? (outcome.kind === "approved" ? "approved" : "rejected") : receipt.status;
  const printedLines = receipt.extractedLines;

  return (
    <ScreenGrid>
      <Section title="As extracted">
        <Panel>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
            <span className="text-[0.875rem] text-muted">{CHANNEL_LABEL[receipt.captureChannel] ?? receipt.captureChannel}</span>
          </div>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.9375rem]">
            <dt className="text-muted">Store</dt>
            <dd className="font-medium text-text">{receipt.retailerNameRaw ?? "Not read"}{receipt.storeLabel ? ` (${receipt.storeLabel})` : ""}</dd>
            <dt className="text-muted">Date</dt>
            <dd className="font-medium text-text">{receipt.purchasedAt ? formatDateTime(receipt.purchasedAt) : "Not read"}</dd>
            <dt className="text-muted">Receipt no.</dt>
            <dd className="font-num font-medium text-text">{receipt.receiptNumber ?? "Not read"}</dd>
            <dt className="text-muted">Printed total</dt>
            <dd className="font-num font-medium text-text">{receipt.printedTotal !== undefined ? formatSGD(receipt.printedTotal) : "Not read"}</dd>
          </dl>
          {original && (
            <p className="mt-3 text-[0.9375rem] text-text">
              Possible duplicate of{" "}
              <Link href={receiptHref(original.id)} className="hit-24 font-medium underline decoration-accent decoration-2 underline-offset-[0.2em] hover:decoration-accent-text">
                {original.label}
              </Link>
              .
            </p>
          )}
          <h3 className="mt-5 text-[1.125rem]">Lines as printed</h3>
          {printedLines.length === 0 ? (
            <p className="mt-2 text-[0.9375rem] text-muted">Nothing has been read from this receipt yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-hairline border-y border-hairline">
              {printedLines.map((l) => {
                const low = Math.min(l.confidence.description, l.confidence.quantity, l.confidence.unitPrice, l.confidence.amount) < 0.8;
                return (
                  <li key={l.id} className="py-2.5 text-[0.9375rem]">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 break-words font-num text-[0.875rem] text-text">{l.rawText}</span>
                      <span className="font-num shrink-0 font-medium text-text">{l.amount !== undefined ? formatSGD(l.amount) : "No amount"}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[0.8125rem] text-muted">
                      <span className="font-num">
                        {l.quantity ?? "?"} {l.quantityUnit === "each" || !l.quantityUnit ? "×" : l.quantityUnit} {l.unitPrice !== undefined ? formatSGD(l.unitPrice) : "price unknown"}
                      </span>
                      {l.discounts.map((d) => (
                        <span key={d.label} className="font-num">{d.label}: -{formatSGD(d.amount)}</span>
                      ))}
                      {low && <span className="font-medium text-warning">Read with low confidence: check this line</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {receipt.adjustments.length > 0 && (
            <ul className="mt-2 text-[0.9375rem]">
              {receipt.adjustments.map((a) => (
                <li key={a.id} className="flex justify-between gap-3 py-1">
                  <span className="text-muted">{a.label}</span>
                  <span className="font-num text-text">{a.amount < 0 ? "-" : ""}{formatSGD(Math.abs(a.amount))}</span>
                </li>
              ))}
            </ul>
          )}
          {receipt.gstAmount !== undefined && receipt.gstMode !== "absent" && (
            <p className="mt-2 flex justify-between gap-3 text-[0.9375rem]">
              <span className="text-muted">GST {receipt.gstMode === "inclusive" ? "(already in the prices)" : "(added on top)"}</span>
              <span className="font-num text-text">{formatSGD(receipt.gstAmount)}</span>
            </p>
          )}
        </Panel>
      </Section>

      <Section title={editable ? "Check and correct" : "Result of the checks"} className="mt-12 lg:mt-0">
        <div className="space-y-4">
          {receipt.status === "processing" && (
            <Panel>
              <p className="text-[1rem] font-semibold text-text">Still being read</p>
              <p className="mt-1 text-[0.9375rem] text-muted">Check back in a moment. Nothing to review until the reader has finished.</p>
            </Panel>
          )}

          {receipt.status !== "processing" && (
            <>
              <Panel>
                <h3 className="text-[1.125rem]">Approval checks</h3>
                <ul className="mt-2 divide-y divide-hairline" aria-label="Approval checks">
                  {(editable ? checks : (receipt.approvalChecks ?? []).map((c) => ({ rule: c.rule, passed: c.passed, detail: c.detail }))).map((c) => (
                    <li key={c.rule} className="flex items-start gap-3 py-2.5">
                      {c.passed ? <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-positive" /> : <XCircle aria-hidden className="mt-0.5 size-5 shrink-0 text-negative" />}
                      <div className="min-w-0">
                        <p className="text-[0.9375rem] font-medium text-text">
                          {RULE_LABEL[c.rule]}: <span className={c.passed ? "text-positive" : "text-negative"}>{c.passed ? "Passed" : "Not passed"}</span>
                        </p>
                        {c.detail && <p className="font-num text-[0.8125rem] text-muted">{c.detail}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
                {!editable && (
                  <p className="mt-2 flex items-start gap-2 text-[0.875rem] text-muted">
                    <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                    This receipt is {STATUS_LABEL[receipt.status].toLowerCase()}, so it is shown as recorded and cannot be edited here.
                  </p>
                )}
              </Panel>

              {editable && !outcome && origDup && !origDup.passed && (
                <Panel>
                  <label className="flex min-h-11 items-center gap-3 text-[0.9375rem] text-text">
                    <input type="checkbox" checked={differentReceipt} onChange={(e) => setDifferentReceipt(e.target.checked)} className="size-5 accent-[var(--color-accent-2)]" />
                    This is a different receipt, not a copy
                  </label>
                  {differentReceipt && (
                    <div className="mt-2">
                      <label htmlFor={`${uid}-dup`} className="mb-1 block text-[0.875rem] font-medium text-text">Why is it different?</label>
                      <input id={`${uid}-dup`} value={dupReason} onChange={(e) => setDupReason(e.target.value)} className={inputCls} />
                    </div>
                  )}
                </Panel>
              )}

              {editable && (
                <Panel>
                  <h3 className="text-[1.125rem]">Lines</h3>
                  <ul className="mt-2 divide-y divide-hairline">
                    {lines.map((l) => {
                      const amt = amountOf(l);
                      const suggestedLabel = l.suggestion ? label(l.suggestion.productId) : undefined;
                      return (
                        <li key={l.id} className="py-3">
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="min-w-0 text-[1rem] font-semibold text-text">{l.description}</p>
                            <p className="font-num shrink-0 text-[1rem] font-medium text-text">{formatSGD(amt)}</p>
                          </div>
                          {l.lowConfidence && <p className="text-[0.8125rem] font-medium text-warning">Read with low confidence: check quantity and price</p>}
                          <div className="mt-2 grid grid-cols-2 gap-3">
                            <div>
                              <label htmlFor={`${uid}-q-${l.id}`} className="mb-1 block text-[0.8125rem] text-muted">Quantity</label>
                              <input id={`${uid}-q-${l.id}`} type="number" inputMode="decimal" min="0" step="any" value={l.qty} disabled={!!outcome} onChange={(e) => patch(l.id, { qty: e.target.value, edited: true })} className={`${inputCls} font-num`} />
                            </div>
                            <div>
                              <label htmlFor={`${uid}-p-${l.id}`} className="mb-1 block text-[0.8125rem] text-muted">Price each (S$)</label>
                              <input id={`${uid}-p-${l.id}`} type="number" inputMode="decimal" min="0" step="0.01" value={l.price} disabled={!!outcome} onChange={(e) => patch(l.id, { price: e.target.value, edited: true })} className={`${inputCls} font-num`} />
                            </div>
                          </div>
                          {l.discount > 0 && <p className="font-num mt-1 text-[0.8125rem] text-muted">Discount on this line: -{formatSGD(l.discount)}</p>}
                          {l.kind === "product" && (
                            <div className="mt-2">
                              <label htmlFor={`${uid}-m-${l.id}`} className="mb-1 block text-[0.8125rem] text-muted">Product</label>
                              <select
                                id={`${uid}-m-${l.id}`}
                                value={l.productId ?? ""}
                                disabled={!!outcome}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  patch(l.id, v ? { productId: v, source: v === l.baseProductId ? undefined : "manual", confidence: v === l.baseProductId ? undefined : 1 } : { productId: undefined, source: undefined, confidence: undefined });
                                }}
                                className={inputCls}
                              >
                                <option value="">Choose a product…</option>
                                {l.suggestion && <option value={l.suggestion.productId}>Suggested: {suggestedLabel}</option>}
                                {products.filter((p) => p.id !== l.suggestion?.productId).map((p) => (
                                  <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                              </select>
                              <p className="mt-1 text-[0.8125rem] text-muted">
                                {l.productId
                                  ? l.productId === l.baseProductId && l.source
                                    ? `Matched by ${SOURCE_WORDS[l.source] ?? l.source}, ${pct(l.confidence ?? 0)} sure`
                                    : "Chosen by you"
                                  : l.suggestion
                                    ? `Best guess: ${suggestedLabel}, from ${SOURCE_WORDS[l.suggestion.source] ?? l.suggestion.source}, ${pct(l.suggestion.confidence)} sure. Not applied until you pick it.`
                                    : "No match found. Pick the product from the catalogue."}
                              </p>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </Panel>
              )}

              <Panel>
                <h3 className="text-[1.125rem]">Totals</h3>
                <dl className="mt-2 space-y-1 text-[0.9375rem]">
                  <div className="flex justify-between gap-3"><dt className="text-muted">Lines (after line discounts)</dt><dd className="font-num text-text">{formatSGD(editable ? rec.linesTotal : (receipt.reconciliation?.linesTotal ?? 0))}</dd></div>
                  {receipt.adjustments.map((a) => (
                    <div key={a.id} className="flex justify-between gap-3"><dt className="text-muted">{a.label}</dt><dd className="font-num text-text">{a.amount < 0 ? "-" : ""}{formatSGD(Math.abs(a.amount))}</dd></div>
                  ))}
                  {receipt.gstAmount !== undefined && receipt.gstMode !== "absent" && (
                    <div className="flex justify-between gap-3"><dt className="text-muted">GST {receipt.gstMode === "inclusive" ? "included" : "added"}</dt><dd className="font-num text-text">{formatSGD(receipt.gstAmount)}</dd></div>
                  )}
                  <div className="flex justify-between gap-3 border-t border-hairline pt-1"><dt className="font-medium text-text">Adds up to</dt><dd className="font-num font-medium text-text">{formatSGD(editable ? rec.computedTotal : (receipt.reconciliation?.computedTotal ?? 0))}</dd></div>
                </dl>
                {editable && (
                  <div className="mt-3 max-w-48">
                    <label htmlFor={`${uid}-total`} className="mb-1 block text-[0.875rem] font-medium text-text">Printed total (S$)</label>
                    <input id={`${uid}-total`} type="number" inputMode="decimal" min="0" step="0.01" value={totalText} disabled={!!outcome} onChange={(e) => setTotalText(e.target.value)} className={`${inputCls} font-num`} />
                  </div>
                )}
                <p className="mt-3 text-[0.9375rem] font-medium text-text" aria-live="polite">
                  {(editable ? rec.withinTolerance : receipt.reconciliation?.withinTolerance)
                    ? "Reconciled: lines match the printed total (within S$0.01)."
                    : `Does not reconcile${(editable ? rec.difference : receipt.reconciliation?.difference) !== undefined ? `: difference ${formatSGD(Math.abs((editable ? rec.difference : receipt.reconciliation?.difference)!))}` : ""}.`}
                </p>
              </Panel>
            </>
          )}

          {editable && !outcome && (
            <Panel>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={!allPass}
                  onClick={approve}
                  className="inline-flex min-h-11 items-center rounded-control bg-accent px-5 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] disabled:opacity-50"
                >
                  Approve receipt
                </button>
                <button
                  type="button"
                  onClick={() => setRejecting((v) => !v)}
                  aria-expanded={rejecting}
                  className="inline-flex min-h-11 items-center rounded-control border border-border bg-surface px-5 text-[0.9375rem] font-medium text-text hover:bg-surface-2"
                >
                  Reject receipt
                </button>
              </div>
              {!allPass && <p className="mt-2 text-[0.875rem] text-muted">You can approve once every check above is passed.</p>}
              {rejecting && (
                <div className="mt-3">
                  <label htmlFor={`${uid}-rej`} className="mb-1 block text-[0.875rem] font-medium text-text">Reason for rejecting</label>
                  <input id={`${uid}-rej`} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} className={inputCls} />
                  <p className="mt-1 text-[0.8125rem] text-muted">The original is kept. No purchase is created.</p>
                  <button
                    type="button"
                    disabled={!rejectReason.trim()}
                    onClick={reject}
                    className="mt-2 inline-flex min-h-11 items-center rounded-control border border-border bg-surface px-5 text-[0.9375rem] font-medium text-negative hover:bg-surface-2 disabled:opacity-50"
                  >
                    Confirm rejection
                  </button>
                </div>
              )}
            </Panel>
          )}

          <div aria-live="polite">
            {outcome && (
              <Panel>
                <p className="flex items-start gap-2 text-[1rem] font-semibold text-text">
                  {outcome.kind === "approved" ? <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-positive" /> : <XCircle aria-hidden className="mt-0.5 size-5 shrink-0 text-negative" />}
                  {outcome.kind === "approved" ? `Saved. Added ${outcome.items} ${outcome.items === 1 ? "item" : "items"} to purchase history.` : "Rejected. Nothing was added to purchase history."}
                </p>
                <div className="mt-3 border-t border-hairline pt-3">
                  <h3 className="text-[1.125rem]">Audit note</h3>
                  <p className="mt-1 text-[0.9375rem] text-text">{outcome.note.who}, {outcome.note.when}: {outcome.note.text}.</p>
                  {outcome.changes.length > 0 && (
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[0.875rem] text-muted">
                      {outcome.changes.map((c) => <li key={c}>{c}</li>)}
                    </ul>
                  )}
                </div>
                <Link href="/capture" className="mt-3 inline-flex min-h-11 items-center text-[0.9375rem] font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em] hover:decoration-accent-text">
                  Back to receipts
                </Link>
              </Panel>
            )}
          </div>

          {history.length > 0 && (
            <Panel>
              <h3 className="text-[1.125rem]">History</h3>
              <ul className="mt-2 space-y-1 text-[0.875rem] text-muted">
                {history.map((h, i) => (
                  <li key={i}>{h.who}, {h.when}: {h.text}</li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </Section>
    </ScreenGrid>
  );
}
