"use client";

import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { Panel } from "@/components/layout/Screen";
import { inputCls, labelCls, primaryBtn, SAMPLE_READ_ONLY } from "./styles";

/**
 * Start a receipt typed in by hand: store and date here, the lines on the review page, where the same checks
 * as for a scanned receipt run before it can be approved.
 */
export function ManualEntry({
  stores,
  today,
  readOnly,
  onStart,
}: {
  stores: { id: string; name: string }[];
  today: string;
  readOnly: boolean;
  onStart(input: { retailerId: string; date: string }): Promise<void>;
}) {
  const uid = useId();
  const [store, setStore] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = Boolean(store && date) && !readOnly && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await onStart({ retailerId: store, date });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the receipt.");
      setBusy(false);
    }
  }

  return (
    <Panel>
      <form onSubmit={submit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-store`} className={labelCls}>Store</label>
            <select id={`${uid}-store`} value={store} disabled={readOnly || busy} onChange={(e) => setStore(e.target.value)} className={inputCls}>
              <option value="">Choose a store</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-date`} className={labelCls}>Date of purchase</label>
            <input id={`${uid}-date`} type="date" value={date} max={today} disabled={readOnly || busy} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
        </div>
        <button type="submit" disabled={!ready} className={`${primaryBtn} mt-4`}>
          {busy && <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />}
          Start and add the lines
        </button>
        <p className="mt-2 text-[0.8125rem] text-muted">
          {readOnly ? SAMPLE_READ_ONLY : "Next you type the lines and the total. Manual entries follow the same checks as scanned receipts."}
        </p>
        {error && <p role="alert" className="mt-2 text-[0.9375rem] text-negative">{error}</p>}
      </form>
    </Panel>
  );
}
