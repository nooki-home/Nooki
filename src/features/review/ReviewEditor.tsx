"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, Pencil, Plus, Trash2, Search, CheckCircle2 } from "lucide-react";
import type { Dataset } from "@/core/domain/dataset";
import type { LineKind, Receipt, ReceiptAdjustmentKind } from "@/core/domain/types";
import { centsToNumber } from "@/core/money";
import { newId, isId } from "@/core/ids";
import { parseIsoTimestamp, toSgtIso } from "@/core/dates";
import { Panel } from "@/components/layout/Screen";
import { ChecksList } from "@/components/capture/ReviewScreen";
import { inputCls, labelCls, primaryBtn, secondaryBtn, smallLabelCls, textBtn } from "@/components/capture/styles";
import { showSampleNotice } from "@/components/ui/SampleNotice";
import { ProductForm } from "@/components/groceries/ProductForm";
import { formatDate, formatMoneyIn, formatTime } from "@/lib/format";
import { myrWithSgd, ownerRate } from "@/lib/view/jb";
import type { NookiStore } from "@/storage/store";
import {
  draftFromReceipt,
  draftToCopy,
  keptDecision,
  linesToCheck,
  liveChecks,
  matchLines,
  newLine,
  newProductDraft,
  notDuplicateOf,
  parseMoneyText,
  planApproval,
  planDecision,
  productLabel,
  recomputeLineTotal,
  reviewData,
  searchProducts,
  type Draft,
  type LineDraft,
  type ProductOption,
  receiptCurrency,
} from "./model";
import { saveReview, writeApproval, writeDecision } from "./actions";

const KIND_LABEL: Record<LineKind, string> = { product: "Product", fee: "Fee (bag, delivery)", deposit: "Deposit", other: "Other" };
const ADJ_LABEL: Record<ReceiptAdjustmentKind, string> = { receipt_discount: "Receipt discount", voucher_discount: "Voucher", service_charge: "Service charge", rounding: "Rounding" };
const SOURCE_WORDS: Record<string, string> = {
  barcode_off: "barcode lookup", barcode_cache: "barcode on file", barcode_paid: "barcode lookup", receipt_alias: "learned from earlier receipts",
  receipt_fuzzy: "similar name", llm_suggested: "reader's suggestion", manual: "chosen by you", scraper_listing: "store listing",
};
const pct = (n: number) => `${Math.round(n * 100)}%`;
/** Cents in the receipt's own currency (D43: ringgit for a JB store). */
const moneyIn = (cur: "SGD" | "MYR", c: number) => formatMoneyIn(cur, centsToNumber(c));
/** A typed amount shown back as money ("2.8" reads "S$2.80"); text that is not an amount stays as typed. */
const moneyTextIn = (cur: "SGD" | "MYR", t: string) => {
  const c = parseMoneyText(t);
  return typeof c === "number" ? moneyIn(cur, c) : `${cur === "MYR" ? "RM " : "S$"}${t}`;
};

type Save = { state: "idle" | "saving" | "saved" | "blocked" | "error"; message?: string };

/** `readOnly`: sample data. The form still works (nothing is saved); approving or rejecting shows the sample notice. */
export function ReviewEditor({ receipt, ds, store, readOnly }: { receipt: Receipt; ds: Dataset; store: NookiStore<Dataset> | null; readOnly: boolean }) {
  const uid = useId();
  // The receipt as it was when the screen opened: the working copy is built against it, so the store's own
  // refresh after each save does not count as a new edit.
  const [base] = useState(receipt);
  const [draft, setDraft] = useState<Draft>(() => draftFromReceipt(receipt));
  const [edited, setEdited] = useState(false);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ copy: unknown; error: string | null }>({ copy: null, error: null });
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [dupReason, setDupReason] = useState("");
  const [searchFor, setSearchFor] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const decided = useRef(false);

  const products: ProductOption[] = useMemo(() => ds.products.map((p) => ({ id: p.id, label: productLabel(p) })), [ds.products]);
  const labelOf = (id?: string) => products.find((p) => p.id === id)?.label;
  const known = useMemo(() => new Set(ds.products.map((p) => p.id)), [ds.products]);
  const knownRetailers = useMemo(() => new Set(ds.retailers.map((r) => r.id)), [ds.retailers]);
  const nowMs = parseIsoTimestamp(ds.now) ?? 0;
  const copy = useMemo(() => draftToCopy(draft, base), [draft, base]);
  // D43: a Johor Bahru receipt is read and reviewed in ringgit and saved in S$ at the owner's rate.
  const cur = receiptCurrency(base, copy.header.retailerId);
  const sym = cur === "MYR" ? "RM" : "S$";
  const tax = cur === "MYR" ? "Tax" : "GST";
  const rate = ownerRate(ds);
  const money = (c: number) => moneyIn(cur, c);
  const moneyText = (t: string) => moneyTextIn(cur, t);
  const notDup = notDuplicateOf(receipt);
  const checks = useMemo(
    () => liveChecks(base, copy, { receipts: ds.receipts, knownProductIds: known, nowMs, notDuplicateOf: notDup, knownRetailerIds: knownRetailers, myrPerSgd: rate }),
    [base, copy, ds.receipts, known, nowMs, notDup, knownRetailers, rate],
  );
  const failed = checks.d15.checks.filter((c) => !c.passed);
  const rec = checks.reconciliation;
  // Only what needs a look starts open. Nothing closes by itself while someone is typing in it.
  const [openLines, setOpenLines] = useState<ReadonlySet<number>>(() => linesToCheck(base, draft, new Set(rec.lineFlags.map((f) => f.lineNo))));
  const [headerOpen, setHeaderOpen] = useState(() => failed.some((c) => c.rule === "R2_retailer_and_date"));
  const [totalsOpen, setTotalsOpen] = useState(() => failed.some((c) => c.rule === "R1_total_reconciles"));
  const [moreHeader, setMoreHeader] = useState(false);
  const [gstOpen, setGstOpen] = useState(false);
  // Lines read clearly when the screen opened fold behind one button. With a wrong total and no line to blame,
  // any of them may be the wrong one, so all stay in view.
  const [settled] = useState<ReadonlySet<number>>(() => {
    const isOff = failed.some((c) => c.rule === "R1_total_reconciles");
    if (isOff && openLines.size === 0) return new Set();
    const fine = draft.lines.filter((l) => !openLines.has(l.lineNo) && (l.kind !== "product" || l.productId));
    return new Set(fine.length > 3 ? fine.map((l) => l.lineNo) : []);
  });
  const [showSettled, setShowSettled] = useState(false);
  const actor = ds.members.find((m) => m.status === "active" && isId(m.userId))?.userId;
  const problemFields = new Set(copy.problems.map((p) => p.field));

  // Edits are saved to review.json (the full working copy) a moment after typing stops.
  useEffect(() => {
    if (!edited || readOnly || !store || copy.problems.length) return;
    const t = setTimeout(() => {
      if (decided.current) return;
      saveReview(store, reviewData(receipt.id, copy, keptDecision(receipt, ds.audit)))
        .then(() => setSaved({ copy, error: null }))
        .catch((e: unknown) => setSaved({ copy, error: e instanceof Error ? e.message : "Could not save." }));
    }, 900);
    return () => clearTimeout(t);
    // Only a change of the working copy saves; a dataset refresh does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copy, edited]);
  const save: Save = !edited || readOnly
    ? { state: "idle" }
    : copy.problems.length
      ? { state: "blocked", message: "Not saved yet: fix the fields marked below." }
      : saved.copy !== copy
        ? { state: "saving" }
        : saved.error
          ? { state: "error", message: saved.error }
          : { state: "saved" };

  const change = (fn: (d: Draft) => Draft) => {
    setDraft(fn);
    setEdited(true);
    setAck(false);
    setError(null);
  };
  const setLine = (lineNo: number, patch: Partial<LineDraft>, recompute = false) =>
    change((d) => ({
      ...d,
      lines: d.lines.map((l) => {
        if (l.lineNo !== lineNo) return l;
        const next = { ...l, ...patch };
        if (recompute) {
          const t = recomputeLineTotal(next);
          if (t !== null) next.total = t;
        }
        return next;
      }),
    }));

  const showLine = (lineNo: number, open: boolean) =>
    setOpenLines((s) => {
      const next = new Set(s);
      if (open) next.add(lineNo);
      else next.delete(lineNo);
      return next;
    });
  const openSearch = (lineNo: number | null) => {
    setSearchFor(lineNo);
    setQuery("");
    setCreating(false);
  };
  const choose = (lineNo: number, productId: string) => {
    change((d) => ({ ...d, lines: matchLines(d.lines, lineNo, productId) }));
    openSearch(null);
  };
  const addLine = () => {
    const line = newLine(draft.lines);
    change((d) => ({ ...d, lines: [...d.lines, line] }));
    showLine(line.lineNo, true);
  };

  const disabled = busy || !store;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      decided.current = false;
      setError(e instanceof Error ? e.message : "Something went wrong; nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  function approve() {
    if (readOnly) return showSampleNotice();
    if (!store) return;
    void run(async () => {
      // R3 again with the receipts as they are now: another copy may have arrived since the screen opened.
      const now = store.dataset();
      const fresh = liveChecks(base, copy, {
        receipts: now.receipts, knownProductIds: new Set(now.products.map((p) => p.id)), nowMs: parseIsoTimestamp(now.now) ?? nowMs, notDuplicateOf: notDup,
        knownRetailerIds: new Set(now.retailers.map((r) => r.id)), myrPerSgd: ownerRate(now),
      });
      const shown = new Set(failed.map((c) => c.rule));
      const surprise = fresh.d15.checks.find((c) => !c.passed && !shown.has(c.rule));
      if (surprise) throw new Error(`A check changed just now: ${surprise.detail ?? surprise.rule}. Look at the checks again before approving.`);
      const at = Date.now();
      const plan = planApproval({
        receipt: { ...base, status: receipt.status }, copy, checks: fresh, acknowledged: ack, products: now.products, aliases: now.aliases, at: toSgtIso(at), actorMemberId: actor, myrPerSgd: ownerRate(now),
        ids: { purchaseId: newId("pu", at), auditId: newId("au", at), newAliasId: () => newId("al", at) },
      });
      if (!plan.ok) throw new Error(plan.message);
      decided.current = true;
      await writeApproval(store, plan);
    });
  }

  function decide(status: "rejected" | "not_duplicate", reason: string) {
    if (readOnly) return showSampleNotice();
    if (!store) return;
    void run(async () => {
      const at = Date.now();
      const plan = planDecision({ receipt, copy, status, reason, auditId: newId("au", at), at: toSgtIso(at), actorMemberId: actor });
      if (!plan.ok) throw new Error(plan.message);
      decided.current = status === "rejected";
      await writeDecision(store, plan);
    });
  }

  const r1 = failed.find((c) => c.rule === "R1_total_reconciles");
  const others = failed.length - 1;
  const ackText =
    r1 && rec.difference !== undefined && rec.blockers.length === 0
      ? `Totals differ by ${money(Math.abs(rec.difference))}${others > 0 ? ` and ${others} more ${others === 1 ? "check has" : "checks have"} not passed` : ""}. Approve anyway`
      : `${failed.length} ${failed.length === 1 ? "check has" : "checks have"} not passed. Approve anyway`;
  const lineWarnings = rec.lineFlags.map((f) => `Line ${draft.lines.findIndex((l) => l.lineNo === f.lineNo) + 1}: quantity × price is ${money(f.expected)}, the amount is ${money(f.actual)} before discount.`);
  if (cur === "SGD" && rec.gstPlausible === false && draft.gstMode === "inclusive") lineWarnings.push("The GST amount is not about 9/109 of the total. GST-inclusive receipts are only warned about, not blocked.");

  const isFolded = (l: LineDraft) =>
    !showSettled && settled.has(l.lineNo) && !openLines.has(l.lineNo) && !copy.problems.some((p) => p.field.startsWith(`line${l.lineNo}.`));
  const folded = draft.lines.filter(isFolded);
  const foldedCents = folded.reduce((t, l) => { const c = parseMoneyText(l.total); return t + (typeof c === "number" ? c : 0); }, 0);
  const showMoreHeader = moreHeader || problemFields.has("time");
  const showGst = gstOpen || problemFields.has("gstAmount");

  const fieldProps = (field: string) => ({ "aria-invalid": problemFields.has(field) || undefined });

  return (
    <div className="space-y-4">
      <ChecksList checks={checks.d15.checks} warnings={lineWarnings} note={checks.duplicateOverridden ? "You marked this receipt as not a duplicate of the receipt it matches; that match no longer counts against it." : undefined} />

      <Panel>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[1.125rem]">Store and date</h3>
          {!headerOpen && <button type="button" onClick={() => setHeaderOpen(true)} className={textBtn}><Pencil aria-hidden className="size-4" /> Edit store and date</button>}
        </div>
        {!headerOpen && (
          <p className="text-[0.9375rem] text-text">
            {[draft.storeLabel || ds.retailers.find((r) => r.id === draft.retailerId)?.name, draft.date && formatDate(draft.date), draft.time && formatTime(draft.time)].filter(Boolean).join(", ")}
          </p>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-2" hidden={!headerOpen}>
          <div>
            <label htmlFor={`${uid}-store`} className={labelCls}>Store</label>
            <select id={`${uid}-store`} value={draft.retailerId} disabled={disabled} onChange={(e) => change((d) => ({ ...d, retailerId: e.target.value }))} className={inputCls}>
              <option value="">Choose a store</option>
              {ds.retailers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
          <div hidden={!showMoreHeader}>
            <label htmlFor={`${uid}-branch`} className={labelCls}>Branch (optional)</label>
            <input id={`${uid}-branch`} value={draft.storeLabel} disabled={disabled} onChange={(e) => change((d) => ({ ...d, storeLabel: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${uid}-date`} className={labelCls}>Date</label>
            <input id={`${uid}-date`} type="date" value={draft.date} max={ds.today} disabled={disabled} {...fieldProps("date")} onChange={(e) => change((d) => ({ ...d, date: e.target.value }))} className={inputCls} />
          </div>
          <div hidden={!showMoreHeader}>
            <label htmlFor={`${uid}-time`} className={labelCls}>Time (optional)</label>
            <input id={`${uid}-time`} type="time" value={draft.time} disabled={disabled} {...fieldProps("time")} onChange={(e) => change((d) => ({ ...d, time: e.target.value }))} className={inputCls} />
          </div>
          {!showMoreHeader && <button type="button" onClick={() => setMoreHeader(true)} className={`${textBtn} justify-self-start text-left sm:col-span-2`}>Branch, time and receipt number</button>}
          <div className="sm:col-span-2" hidden={!showMoreHeader}>
            <label htmlFor={`${uid}-no`} className={labelCls}>Receipt number (optional)</label>
            <input id={`${uid}-no`} value={draft.receiptNumber} disabled={disabled} onChange={(e) => change((d) => ({ ...d, receiptNumber: e.target.value }))} className={`${inputCls} font-num`} />
          </div>
        </div>
      </Panel>

      <Panel>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[1.125rem]">Lines</h3>
          {draft.lines.some((l) => !openLines.has(l.lineNo)) && (
            <button type="button" onClick={() => setOpenLines(new Set(draft.lines.map((l) => l.lineNo)))} className={textBtn}>Edit all lines</button>
          )}
        </div>
        {draft.lines.length === 0 && <p className="mt-2 text-[0.9375rem] text-muted">No lines yet. Add each item and its amount as printed.</p>}
        <ul className="mt-2 divide-y divide-hairline">
          {draft.lines.map((l, i) => {
            const n = i + 1;
            const f = (k: string) => `line${l.lineNo}.${k}`;
            const suggestions = (l.base?.suggestions ?? []).filter((x) => labelOf(x.productId)).slice(0, 3);
            const invalid = copy.problems.some((p) => p.field.startsWith(`line${l.lineNo}.`));
            const open = openLines.has(l.lineNo) || invalid;
            if (isFolded(l)) return null;
            const amount = parseMoneyText(l.total);
            const results = searchFor === l.lineNo ? searchProducts(query, products) : [];
            return (
              <li key={l.lineNo} className="py-3" data-line={n}>
                {open ? (
                  <>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                      <div className="min-w-0">
                        <label htmlFor={`${uid}-d${l.lineNo}`} className={smallLabelCls}>Line {n}</label>
                        <input id={`${uid}-d${l.lineNo}`} value={l.description} disabled={disabled} {...fieldProps(f("description"))} onChange={(e) => setLine(l.lineNo, { description: e.target.value })} className={inputCls} placeholder="What was bought" />
                      </div>
                      <button type="button" aria-label={`Remove line ${n}`} disabled={disabled} onClick={() => change((d) => ({ ...d, lines: d.lines.filter((x) => x.lineNo !== l.lineNo) }))} className="inline-flex size-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40">
                        <Trash2 aria-hidden className="size-4" />
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="col-span-2 sm:col-span-4 sm:max-w-xs">
                        <label htmlFor={`${uid}-k${l.lineNo}`} className={smallLabelCls}>Kind</label>
                        <select id={`${uid}-k${l.lineNo}`} value={l.kind} disabled={disabled} onChange={(e) => setLine(l.lineNo, { kind: e.target.value as LineKind })} className={inputCls}>
                          {(Object.keys(KIND_LABEL) as LineKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`${uid}-q${l.lineNo}`} className={smallLabelCls}>Quantity</label>
                        <input id={`${uid}-q${l.lineNo}`} inputMode="decimal" value={l.qty} disabled={disabled} {...fieldProps(f("qty"))} onChange={(e) => setLine(l.lineNo, { qty: e.target.value }, true)} className={`${inputCls} font-num`} />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-u${l.lineNo}`} className={smallLabelCls}>Price each ({sym})</label>
                        <input id={`${uid}-u${l.lineNo}`} inputMode="decimal" value={l.unitPrice} disabled={disabled} {...fieldProps(f("unitPrice"))} onChange={(e) => setLine(l.lineNo, { unitPrice: e.target.value }, true)} className={`${inputCls} font-num`} />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-x${l.lineNo}`} className={smallLabelCls}>Discount ({sym})</label>
                        <input id={`${uid}-x${l.lineNo}`} inputMode="decimal" value={l.discount} disabled={disabled} {...fieldProps(f("discount"))} onChange={(e) => setLine(l.lineNo, { discount: e.target.value }, true)} className={`${inputCls} font-num`} />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-t${l.lineNo}`} className={smallLabelCls}>Amount ({sym})</label>
                        <input id={`${uid}-t${l.lineNo}`} inputMode="decimal" value={l.total} disabled={disabled} {...fieldProps(f("total"))} onChange={(e) => setLine(l.lineNo, { total: e.target.value })} className={`${inputCls} font-num`} />
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[0.9375rem] font-medium text-text">{l.description}</p>
                      <p className="font-num text-[0.8125rem] text-muted">
                        {l.qty}{l.unitPrice && ` × ${moneyText(l.unitPrice)}`}{(parseMoneyText(l.discount) ?? 0) !== 0 && `, discount ${moneyText(l.discount)}`}
                        {l.kind !== "product" && `, ${KIND_LABEL[l.kind]}`}
                      </p>
                    </div>
                    <span className="font-num shrink-0 text-[0.9375rem] text-text">{typeof amount === "number" ? money(amount) : l.total}</span>
                    <button type="button" aria-label={`Edit line ${n}`} onClick={() => showLine(l.lineNo, true)} className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text">
                      <Pencil aria-hidden className="size-4" />
                    </button>
                  </div>
                )}
                {l.kind === "product" && (open || !l.productId || searchFor === l.lineNo) && (
                  <div className="mt-2">
                    <p className="text-[0.875rem] text-text">
                      Product: <span className="font-medium">{labelOf(l.productId) ?? "none yet"}</span>
                      {l.productId && l.identification && (
                        <span className="text-muted">, {SOURCE_WORDS[l.identification.source] ?? l.identification.source}{l.identification.source === "manual" ? "" : `, ${pct(l.identification.confidence)} sure`}</span>
                      )}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-4">
                      {!l.productId && suggestions.map((x) => (
                        <button key={x.productId} type="button" disabled={disabled} onClick={() => choose(l.lineNo, x.productId)} className={textBtn}>
                          Use {labelOf(x.productId)} ({pct(x.confidence)} similar name)
                        </button>
                      ))}
                      <button type="button" disabled={disabled} aria-expanded={searchFor === l.lineNo} onClick={() => openSearch(searchFor === l.lineNo ? null : l.lineNo)} className={textBtn}>
                        <Search aria-hidden className="size-4" /> {l.productId ? "Change product" : "Find the product"}
                      </button>
                      {l.productId && (
                        <button type="button" disabled={disabled} onClick={() => setLine(l.lineNo, { productId: undefined, identification: undefined })} className={textBtn}>Not this product</button>
                      )}
                    </div>
                    {searchFor === l.lineNo && (
                      <div className="mt-2">
                        <label htmlFor={`${uid}-s${l.lineNo}`} className={smallLabelCls}>Search the catalogue</label>
                        <input id={`${uid}-s${l.lineNo}`} type="search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} className={inputCls} placeholder="Brand or name" />
                        {query.trim() && (
                          <ul className="mt-1 divide-y divide-hairline border-y border-hairline" aria-label="Matching products">
                            {results.length === 0 && <li className="py-2 text-[0.875rem] text-muted">No product matches.</li>}
                            {results.map((p) => (
                              <li key={p.id}>
                                <button type="button" onClick={() => choose(l.lineNo, p.id)} className="flex min-h-11 w-full items-center px-2 text-left text-[0.9375rem] text-text hover:bg-surface-2">
                                  {p.label}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                        <p className="mt-1 text-[0.8125rem] text-muted">Your choice is remembered for this store&rsquo;s receipt text when you approve.</p>
                        {creating ? (
                          <div className="mt-3 border-t border-hairline pt-3">
                            <p className="mb-2 text-[0.9375rem] font-medium text-text">New product</p>
                            <ProductForm draft={newProductDraft(l.description)} submitLabel="Add and use for this line" onSaved={(id) => choose(l.lineNo, id)} />
                          </div>
                        ) : (
                          <button type="button" disabled={disabled} onClick={() => setCreating(true)} className={textBtn}>
                            <Plus aria-hidden className="size-4" /> Add as a new product
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {open && !invalid && (
                  <button type="button" onClick={() => showLine(l.lineNo, false)} aria-label={`Done with line ${n}`} className={`${textBtn} mt-1`}>Done</button>
                )}
              </li>
            );
          })}
        </ul>
        {folded.length > 0 && (
          <button type="button" onClick={() => setShowSettled(true)} className="flex min-h-11 w-full items-center justify-between gap-3 border-t border-hairline py-2 text-left text-[0.9375rem] text-text hover:bg-surface-2">
            <span className="flex items-center gap-2"><CheckCircle2 aria-hidden className="size-5 shrink-0 text-positive" /> <span className="underline underline-offset-2">Show {folded.length} lines read clearly</span></span>
            <span className="font-num shrink-0">{money(foldedCents)}</span>
          </button>
        )}
        <button type="button" disabled={disabled} onClick={addLine} className={`${textBtn} mt-2`}>
          <Plus aria-hidden className="size-4" /> Add a line
        </button>
      </Panel>

      <Panel>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[1.125rem]">Totals</h3>
          {!totalsOpen && <button type="button" onClick={() => setTotalsOpen(true)} className={textBtn}><Pencil aria-hidden className="size-4" /> Edit totals</button>}
        </div>
        {draft.adjustments.length > 0 && (
          <ul className="mt-2 space-y-2">
            {draft.adjustments.map((a) => (
              <li key={a.id} className="grid grid-cols-[minmax(0,1fr)_7rem_auto] items-end gap-2">
                <p className="pb-3 text-[0.9375rem] text-text">{a.label} <span className="text-muted">({ADJ_LABEL[a.kind]})</span></p>
                <div>
                  <label htmlFor={`${uid}-a-${a.id}`} className={smallLabelCls}>Amount ({sym})</label>
                  <input id={`${uid}-a-${a.id}`} inputMode="decimal" value={a.amount} disabled={disabled} {...fieldProps(`adj.${a.id}`)} onChange={(e) => change((d) => ({ ...d, adjustments: d.adjustments.map((x) => (x.id === a.id ? { ...x, amount: e.target.value } : x)) }))} className={`${inputCls} font-num`} />
                </div>
                <button type="button" aria-label={`Remove ${a.label}`} disabled={disabled} onClick={() => change((d) => ({ ...d, adjustments: d.adjustments.filter((x) => x.id !== a.id) }))} className="inline-flex size-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40">
                  <Trash2 aria-hidden className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-3" hidden={!totalsOpen}>
          <div>
            <label htmlFor={`${uid}-total`} className={labelCls}>Printed total ({sym})</label>
            <input id={`${uid}-total`} inputMode="decimal" value={draft.printedTotal} disabled={disabled} {...fieldProps("printedTotal")} onChange={(e) => change((d) => ({ ...d, printedTotal: e.target.value }))} className={`${inputCls} font-num`} />
          </div>
          {!showGst && <button type="button" onClick={() => setGstOpen(true)} className={`${textBtn} justify-self-start self-end`}>Edit {tax}</button>}
          <div hidden={!showGst}>
            <label htmlFor={`${uid}-gstm`} className={labelCls}>{tax}</label>
            <select id={`${uid}-gstm`} value={draft.gstMode} disabled={disabled} onChange={(e) => change((d) => ({ ...d, gstMode: e.target.value as Draft["gstMode"] }))} className={inputCls}>
              <option value="">Not shown</option>
              <option value="inclusive">Included in prices</option>
              <option value="exclusive">Added on top</option>
              <option value="absent">{`No ${tax}`}</option>
            </select>
          </div>
          <div hidden={!showGst}>
            <label htmlFor={`${uid}-gst`} className={labelCls}>{tax} amount ({sym})</label>
            <input id={`${uid}-gst`} inputMode="decimal" value={draft.gstAmount} disabled={disabled || draft.gstMode === "absent" || draft.gstMode === ""} {...fieldProps("gstAmount")} onChange={(e) => change((d) => ({ ...d, gstAmount: e.target.value }))} className={`${inputCls} font-num`} />
          </div>
        </div>
        <dl className="mt-3 space-y-1 border-t border-hairline pt-2 text-[0.9375rem]" aria-label="Totals worked out">
          {rec.linesTotal !== rec.computedTotal && <div className="flex justify-between gap-3"><dt className="text-muted">Lines (after line discounts)</dt><dd className="font-num text-text">{money(rec.linesTotal)}</dd></div>}
          {rec.adjustmentsTotal !== 0 && <div className="flex justify-between gap-3"><dt className="text-muted">Receipt adjustments</dt><dd className="font-num text-text">{money(rec.adjustmentsTotal)}</dd></div>}
          {rec.gstAdded !== 0 && <div className="flex justify-between gap-3"><dt className="text-muted">{tax} added</dt><dd className="font-num text-text">{money(rec.gstAdded)}</dd></div>}
          <div className="flex justify-between gap-3"><dt className="font-medium text-text">Adds up to</dt><dd className="font-num font-medium text-text" data-testid="computed-total">{money(rec.computedTotal)}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Printed total</dt><dd className="font-num text-text" data-testid="printed-total">{rec.printedTotal === undefined ? "Not entered" : cur === "MYR" ? myrWithSgd(centsToNumber(rec.printedTotal), rate) : money(rec.printedTotal)}</dd></div>
          {rec.difference !== undefined && rec.difference !== 0 && (
            <div className="flex justify-between gap-3"><dt className="text-muted">Difference</dt><dd className="font-num font-medium text-negative">{money(Math.abs(rec.difference))}</dd></div>
          )}
        </dl>
      </Panel>

      {copy.problems.length > 0 && (
        <Panel>
          <p className="text-[0.9375rem] font-medium text-text">Fix these to save:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[0.875rem] text-negative">
            {copy.problems.map((p) => <li key={p.field}>{p.message}</li>)}
          </ul>
        </Panel>
      )}

      <Panel>
        {failed.length > 0 && (
          <label className="mb-3 flex min-h-11 items-start gap-3 text-[0.9375rem] text-text">
            <input type="checkbox" checked={ack} disabled={disabled} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent-2)]" />
            <span>{ackText}. Your choice is noted on the receipt.</span>
          </label>
        )}
        <div className="flex flex-wrap gap-3">
          <button type="button" disabled={disabled || (failed.length > 0 && !ack) || copy.problems.length > 0} onClick={approve} className={primaryBtn}>
            {busy && <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />}
            {failed.length > 0 ? "Approve anyway" : "Approve receipt"}
          </button>
          <button type="button" disabled={disabled} onClick={() => setRejecting((v) => !v)} aria-expanded={rejecting} className={secondaryBtn}>Reject receipt</button>
        </div>
        {failed.length > 0 && !ack && <p className="mt-2 text-[0.875rem] text-muted">Fix the lines above, or tick the box to approve it as it is.</p>}
        {rejecting && (
          <div className="mt-3">
            <label htmlFor={`${uid}-rej`} className={labelCls}>Reason for rejecting</label>
            <input id={`${uid}-rej`} value={rejectReason} disabled={disabled} onChange={(e) => setRejectReason(e.target.value)} className={inputCls} />
            <p className="mt-1 text-[0.8125rem] text-muted">The photo and what was read are kept. No purchase is created.</p>
            <button type="button" disabled={disabled || !rejectReason.trim()} onClick={() => decide("rejected", rejectReason)} className={`${secondaryBtn} mt-2 text-negative`}>Confirm rejection</button>
          </div>
        )}
        {receipt.status === "duplicate" && (
          <div className="mt-4 border-t border-hairline pt-3">
            <p className="text-[0.9375rem] font-medium text-text">Not a copy?</p>
            <label htmlFor={`${uid}-dup`} className={smallLabelCls}>Why is it a different receipt?</label>
            <input id={`${uid}-dup`} value={dupReason} disabled={disabled} onChange={(e) => setDupReason(e.target.value)} className={inputCls} />
            <button type="button" disabled={disabled || !dupReason.trim()} onClick={() => decide("not_duplicate", dupReason)} className={`${secondaryBtn} mt-2`}>Mark as not a duplicate</button>
          </div>
        )}
        <div className="mt-3 min-h-5 text-[0.875rem]" aria-live="polite">
          {error ? (
            <p role="alert" className="text-negative">{error}</p>
          ) : save.state === "saving" ? (
            <p className="text-muted">Saving…</p>
          ) : save.state === "saved" ? (
            <p className="flex items-center gap-1 text-muted"><CheckCircle2 aria-hidden className="size-4 text-positive" /> Changes saved on this device.</p>
          ) : save.state === "blocked" || save.state === "error" ? (
            <p className="text-negative">{save.message}</p>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}
