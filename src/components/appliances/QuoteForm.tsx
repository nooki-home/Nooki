"use client";

import { useId, useState } from "react";
import { formatSGD } from "@/lib/format";
import { areaCls, inputCls, labelCls, primaryBtn } from "./fields";

type Opt = { id: string; label: string };
type Quote = { key: number; retailer: string; appliance: string; price: number; delivery?: number; installation?: number; notes: string; photo?: string };

/** Log an in-store quote. Prototype-local: it is listed below the form and labelled "in-store, manual". */
export function QuoteForm({ retailers, appliances, defaultApplianceId }: { retailers: Opt[]; appliances: Opt[]; defaultApplianceId?: string }) {
  const uid = useId();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const price = Number(fd.get("price"));
    const num = (k: string) => (fd.get(k) === "" || fd.get(k) === null ? undefined : Number(fd.get(k)));
    if (!Number.isFinite(price) || price <= 0) {
      setError("Enter the quoted price in S$, more than zero.");
      return;
    }
    const delivery = num("delivery");
    const installation = num("installation");
    if ((delivery !== undefined && delivery < 0) || (installation !== undefined && installation < 0)) {
      setError("Delivery and installation can be zero or more.");
      return;
    }
    const retailer = retailers.find((r) => r.id === fd.get("retailer"))?.label ?? "";
    const appliance = appliances.find((a) => a.id === fd.get("appliance"))?.label ?? "";
    const photo = (fd.get("photo") as File | null)?.name || undefined;
    setError(undefined);
    setQuotes((q) => [{ key: q.length + 1, retailer, appliance, price, delivery, installation, notes: String(fd.get("notes") ?? ""), photo }, ...q]);
    setSaved(`Quote saved: ${appliance} at ${retailer}, ${formatSGD(price)}. It is labelled in-store, manual and kept apart from online prices.`);
    form.reset();
  }

  return (
    <div className="sheet p-4">
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-store`} className={labelCls}>Store</label>
          <select id={`${uid}-store`} name="retailer" className={inputCls} defaultValue={retailers[0]?.id}>
            {retailers.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-appl`} className={labelCls}>Appliance</label>
          <select id={`${uid}-appl`} name="appliance" className={inputCls} defaultValue={defaultApplianceId ?? appliances[0]?.id}>
            {appliances.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-price`} className={labelCls}>Quoted price (S$)</label>
          <input id={`${uid}-price`} name="price" type="number" inputMode="decimal" step="0.01" min="0" required aria-invalid={!!error} aria-describedby={error ? `${uid}-err` : undefined} className={inputCls} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${uid}-del`} className={labelCls}>Delivery (S$)</label>
            <input id={`${uid}-del`} name="delivery" type="number" inputMode="decimal" step="0.01" min="0" className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${uid}-inst`} className={labelCls}>Installation (S$)</label>
            <input id={`${uid}-inst`} name="installation" type="number" inputMode="decimal" step="0.01" min="0" className={inputCls} />
          </div>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${uid}-notes`} className={labelCls}>Notes</label>
          <textarea id={`${uid}-notes`} name="notes" className={areaCls} placeholder="Valid until, bundled items, who quoted" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${uid}-photo`} className={labelCls}>Photo of the price tag or quote (optional)</label>
          <input id={`${uid}-photo`} name="photo" type="file" accept="image/*" capture="environment" className={`${inputCls} py-2 text-[0.9375rem]`} />
        </div>
        <div className="sm:col-span-2">
          {error && <p id={`${uid}-err`} role="alert" className="mb-2 text-[0.9375rem] font-medium text-text">{error}</p>}
          <button type="submit" className={primaryBtn}>Save in-store quote</button>
          {saved && <p role="status" className="mt-2 text-[0.9375rem] text-text">{saved}</p>}
        </div>
      </form>
      {quotes.length > 0 && (
        <ul className="mt-4 divide-y divide-hairline border-t border-hairline">
          {quotes.map((q) => (
            <li key={q.key} className="py-3">
              <p className="text-[1rem] font-semibold">{q.appliance}</p>
              <p className="text-[0.875rem] text-muted">
                <span className="font-num text-text">{formatSGD(q.price)}</span> at {q.retailer}, in-store, manual, entered today
                {q.delivery !== undefined && <>, delivery <span className="font-num">{formatSGD(q.delivery)}</span></>}
                {q.installation !== undefined && <>, installation <span className="font-num">{formatSGD(q.installation)}</span></>}
              </p>
              {q.notes && <p className="text-[0.875rem] text-muted">{q.notes}</p>}
              {q.photo && <p className="text-[0.875rem] text-muted">Photo attached: {q.photo}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
