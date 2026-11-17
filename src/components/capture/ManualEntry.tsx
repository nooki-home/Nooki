"use client";

import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Panel } from "@/components/layout/Screen";
import { formatSGD } from "@/lib/format";
import { lineAmount, reconcile } from "@/lib/capture";

interface Line {
  key: number;
  name: string;
  qty: string;
  price: string;
}

const inputCls =
  "min-h-11 w-full rounded-control border border-border bg-surface px-3 text-[1rem] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus)]";
const labelCls = "mb-1 block text-[0.875rem] font-medium text-text";

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function ManualEntry({
  stores,
  today,
  productNames,
}: {
  stores: { id: string; name: string }[];
  today: string;
  productNames: string[];
}) {
  const uid = useId();
  const [store, setStore] = useState("");
  const [date, setDate] = useState(today);
  const [lines, setLines] = useState<Line[]>([{ key: 1, name: "", qty: "1", price: "" }]);
  const [total, setTotal] = useState("");
  const [next, setNext] = useState(2);
  const [result, setResult] = useState<null | { matched: number; unmatched: number; reconciled: boolean }>(null);

  const amounts = lines.map((l) => {
    const q = num(l.qty);
    const p = num(l.price);
    return Number.isFinite(q) && Number.isFinite(p) ? lineAmount(q, p) : 0;
  });
  const printed = num(total);
  const rec = reconcile(amounts, [], Number.isFinite(printed) ? printed : undefined);
  const filled = lines.filter((l) => l.name.trim() && Number.isFinite(num(l.price)) && num(l.qty) > 0);
  const ready = Boolean(store && date && filled.length > 0 && Number.isFinite(printed));
  const known = new Set(productNames.map((n) => n.toLowerCase()));

  function update(key: number, patch: Partial<Line>) {
    setResult(null);
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    const matched = filled.filter((l) => known.has(l.name.trim().toLowerCase())).length;
    setResult({ matched, unmatched: filled.length - matched, reconciled: rec.withinTolerance });
  }

  return (
    <Panel>
      <form onSubmit={submit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-store`} className={labelCls}>Store</label>
            <select id={`${uid}-store`} value={store} onChange={(e) => { setStore(e.target.value); setResult(null); }} className={inputCls}>
              <option value="">Choose a store</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-date`} className={labelCls}>Date of purchase</label>
            <input id={`${uid}-date`} type="date" value={date} max={today} onChange={(e) => { setDate(e.target.value); setResult(null); }} className={inputCls} />
          </div>
        </div>

        <fieldset className="mt-5">
          <legend className="text-[0.875rem] font-medium text-text">Lines</legend>
          <datalist id={`${uid}-products`}>
            {productNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <ul className="mt-2 space-y-3">
            {lines.map((l, i) => (
              <li key={l.key} className="grid grid-cols-[minmax(0,1fr)_4.5rem_6rem_2.75rem] items-end gap-2">
                <div className="min-w-0">
                  <label htmlFor={`${uid}-n${l.key}`} className="mb-1 block text-[0.8125rem] text-muted">Item {i + 1}</label>
                  <input id={`${uid}-n${l.key}`} list={`${uid}-products`} value={l.name} onChange={(e) => update(l.key, { name: e.target.value })} className={inputCls} placeholder="Item name" />
                </div>
                <div>
                  <label htmlFor={`${uid}-q${l.key}`} className="mb-1 block text-[0.8125rem] text-muted">Qty</label>
                  <input id={`${uid}-q${l.key}`} type="number" inputMode="decimal" min="0" step="any" value={l.qty} onChange={(e) => update(l.key, { qty: e.target.value })} className={`${inputCls} font-num`} />
                </div>
                <div>
                  <label htmlFor={`${uid}-p${l.key}`} className="mb-1 block text-[0.8125rem] text-muted">Price (S$)</label>
                  <input id={`${uid}-p${l.key}`} type="number" inputMode="decimal" min="0" step="0.01" value={l.price} onChange={(e) => update(l.key, { price: e.target.value })} className={`${inputCls} font-num`} />
                </div>
                <button
                  type="button"
                  aria-label={`Remove item ${i + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => { setResult(null); setLines((ls) => ls.filter((x) => x.key !== l.key)); }}
                  className="inline-flex size-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40"
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => { setResult(null); setLines((ls) => [...ls, { key: next, name: "", qty: "1", price: "" }]); setNext((n) => n + 1); }}
            className="mt-3 inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium text-accent-text underline underline-offset-[0.2em]"
          >
            <Plus aria-hidden className="size-4" /> Add a line
          </button>
        </fieldset>

        <div className="mt-4 max-w-48">
          <label htmlFor={`${uid}-total`} className={labelCls}>Total on the receipt (S$)</label>
          <input id={`${uid}-total`} type="number" inputMode="decimal" min="0" step="0.01" value={total} onChange={(e) => { setTotal(e.target.value); setResult(null); }} className={`${inputCls} font-num`} />
        </div>

        <div className="mt-4 border-t border-hairline pt-3 text-[0.9375rem]" aria-live="polite">
          <p className="flex justify-between gap-3"><span className="text-muted">Lines add up to</span><span className="font-num font-medium text-text">{formatSGD(rec.linesTotal)}</span></p>
          <p className="mt-1 flex justify-between gap-3"><span className="text-muted">Total you entered</span><span className="font-num font-medium text-text">{Number.isFinite(printed) ? formatSGD(printed) : "Not entered"}</span></p>
          <p className="mt-2 font-medium text-text">
            {rec.difference === undefined
              ? "Enter the receipt total to check the lines."
              : rec.withinTolerance
                ? "Reconciled: the lines match the total (within S$0.01)."
                : `Does not reconcile: ${formatSGD(Math.abs(rec.difference))} ${rec.difference > 0 ? "short on the lines" : "over on the lines"}.`}
          </p>
        </div>

        <button
          type="submit"
          disabled={!ready}
          className="mt-4 inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] disabled:opacity-50"
        >
          Save purchase
        </button>
        {!ready && <p className="mt-2 text-[0.8125rem] text-muted">Needs a store, a date, at least one line with a price, and the total.</p>}

        <div aria-live="polite">
          {result && (
            <p className="mt-4 border-t border-hairline pt-3 text-[0.9375rem] text-text">
              {result.reconciled && result.unmatched === 0
                ? `Saved. Added ${result.matched} ${result.matched === 1 ? "item" : "items"} to purchase history (approved, manual entry).`
                : `Saved for review. ${[
                    !result.reconciled ? "The lines do not add up to the total." : null,
                    result.unmatched > 0 ? `${result.unmatched} ${result.unmatched === 1 ? "line has" : "lines have"} no matching product.` : null,
                  ].filter(Boolean).join(" ")} Manual entries follow the same checks as scanned receipts.`}
            </p>
          )}
        </div>
      </form>
    </Panel>
  );
}
