"use client";

import { useId, useState } from "react";
import clsx from "clsx";
import { X } from "lucide-react";
import { useDataset } from "@/components/data/StoreProvider";
import { formatRelative, formatSGD } from "@/lib/format";
import * as records from "@/lib/view/groceryRecords";
import { retailerName } from "@/lib/view/names";
import { encodePhoto } from "./photo";
import { field, fieldLabel, primary } from "./styles";
import { useWrite } from "./useWrite";

type Channel = "in_store" | "online";

/** Shelf prices the owner saw: market prices labelled "manual", each with the page or photo it came from. */
export function ManualPrices({ productId }: { productId: string }) {
  const ds = useDataset();
  const ids = { s: useId(), c: useId(), p: useId(), d: useId(), u: useId(), f: useId() };
  const [store, setStore] = useState("");
  const [channel, setChannel] = useState<Channel>("in_store");
  const [price, setPrice] = useState("");
  const [seenOn, setSeenOn] = useState("");
  const [link, setLink] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState(false);
  const [round, setRound] = useState(0);
  const { run, error, busy, note, disabled } = useWrite();

  const p = ds.products.find((x) => x.id === productId)!;
  const quotes = ds.observations
    .filter((o) => o.productId === productId && (o.source === "manual_in_store" || o.source === "manual_online"))
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  const date = seenOn || ds.today;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDone(false);
    const amount = records.parsePrice(price);
    if (!store) return setProblem("Choose the store.");
    if (!amount.ok) return setProblem(amount.error);
    if (date > ds.today) return setProblem("The date cannot be in the future.");
    let sourceUrl: string | undefined;
    if (channel === "online") {
      const page = records.checkPageUrl(store, link);
      if (!page.ok) return setProblem(page.error);
      sourceUrl = page.url;
    } else if (!photo) {
      return setProblem("Add a photo of the price tag: an in-store price is kept with its proof.");
    }
    setProblem("");
    const ok = await run(async (s) => {
      const now = Date.now();
      let documentId: string | undefined;
      if (channel === "in_store") {
        const { bytes, sha256 } = await encodePhoto(photo!);
        documentId = records.newRecordId("dc", now);
        await s.putFile(records.documentFilePath(documentId), bytes, "image/jpeg");
        await s.put("document", records.priceTagDocument(documentId, bytes.length, sha256, now));
      }
      const quote = records.quoteRecord({ productId, retailerId: store, channel, price: amount.value, packSize: p.packSize, seenOn: date, sourceUrl, documentId }, now);
      await s.put("quote", quote);
      await s.put("audit", records.quoteAudit(quote.id, "insert", quote.data, now));
    });
    if (!ok) return;
    setPrice("");
    setLink("");
    setPhoto(null);
    setRound((n) => n + 1);
    setDone(true);
  };

  return (
    <div className="sheet p-4">
      {quotes.length > 0 ? (
        <ul aria-label="Prices you entered" className="divide-y divide-hairline">
          {quotes.map((q) => (
            <li key={q.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-[1rem] font-semibold">{retailerName(ds, q.retailerId)}</span>
                <span className="block text-[0.875rem] text-muted">
                  Entered by hand, {q.source === "manual_in_store" ? "in the shop" : "online"}, seen {formatRelative(q.observedAt, ds.now)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <span className="font-num text-[1rem]">{formatSGD(q.effectivePrice)}</span>
                <button
                  type="button"
                  disabled={disabled || busy}
                  aria-label={`Remove the ${formatSGD(q.effectivePrice)} price at ${retailerName(ds, q.retailerId)}`}
                  onClick={() =>
                    run(async (s) => {
                      await s.remove("quote", q.id);
                      await s.put("audit", records.quoteAudit(q.id, "delete", { effectivePrice: q.effectivePrice, retailerId: q.retailerId, productId }, Date.now()));
                    })
                  }
                  className="inline-flex size-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 disabled:opacity-40"
                >
                  <X className="size-5" aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[0.9375rem] text-muted">No prices entered by hand.</p>
      )}

      <form noValidate onSubmit={submit} className="mt-3 border-t border-hairline pt-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.s} className={fieldLabel}>Store</label>
            <select id={ids.s} value={store} onChange={(e) => setStore(e.target.value)} disabled={disabled} className={field}>
              <option value="">Choose a store</option>
              {ds.retailers.filter((r) => r.sellsGrocery).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={ids.c} className={fieldLabel}>Where you saw it</label>
            <select id={ids.c} value={channel} onChange={(e) => setChannel(e.target.value as Channel)} disabled={disabled} className={field}>
              <option value="in_store">In the shop</option>
              <option value="online">Online</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.p} className={fieldLabel}>Price for one pack ({p.packSize.label}), S$</label>
            <input id={ids.p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} disabled={disabled} className={clsx(field, "font-num")} />
          </div>
          <div>
            <label htmlFor={ids.d} className={fieldLabel}>Date seen</label>
            <input id={ids.d} type="date" max={ds.today} value={date} onChange={(e) => setSeenOn(e.target.value)} disabled={disabled} className={field} />
          </div>
        </div>
        {channel === "online" ? (
          <div className="mt-3">
            <label htmlFor={ids.u} className={fieldLabel}>Link of the page</label>
            <input id={ids.u} type="url" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} disabled={disabled} className={field} />
          </div>
        ) : (
          <div className="mt-3">
            <label htmlFor={ids.f} className={fieldLabel}>Photo of the price tag</label>
            <input key={round} id={ids.f} type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} disabled={disabled} className="block min-h-11 w-full text-[0.9375rem]" />
          </div>
        )}
        <button type="submit" disabled={disabled || busy} className={clsx(primary, "mt-4 w-full sm:w-auto")}>Save price</button>
        {problem && <p role="alert" className="mt-2 text-[0.9375rem] font-semibold">{problem}</p>}
        {done && <p role="status" className="mt-2 text-[0.875rem] text-muted">Price saved.</p>}
        {note && <p className="mt-2 text-[0.875rem] text-muted">{note}</p>}
        {error && <p role="alert" className="mt-2 text-[0.875rem] font-semibold">{error}</p>}
      </form>
    </div>
  );
}
