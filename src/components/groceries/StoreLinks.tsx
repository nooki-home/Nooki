"use client";

import { useId, useState } from "react";
import clsx from "clsx";
import { X } from "lucide-react";
import { useDataset } from "@/components/data/StoreProvider";
import { listingRecord } from "@/lib/view/groceryRecords";
import { productTitle, retailerName } from "@/lib/view/names";
import { checkStoreUrl } from "@/lib/view/storeUrl";
import { field, fieldLabel, primary } from "./styles";
import { useWrite } from "./useWrite";

/** Product pages the owner confirmed, one per store: the only URLs the nightly check fetches. */
export function StoreLinks({ productId }: { productId: string }) {
  const ds = useDataset();
  const inputId = useId();
  const errId = useId();
  const [text, setText] = useState("");
  const [refused, setRefused] = useState("");
  const [done, setDone] = useState("");
  const { run, error, busy, note, disabled } = useWrite();

  const p = ds.products.find((x) => x.id === productId)!;
  const links = ds.retailerListings.filter((l) => l.productId === productId);
  const starred = ds.trackedProducts.some((t) => t.productId === productId);

  return (
    <div className="sheet p-4">
      {links.length ? (
        <ul className="divide-y divide-hairline">
          {links.map((l) => (
            <li key={`${l.retailerId}.${productId}`} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-[1rem] font-semibold">{retailerName(ds, l.retailerId)}</span>
                <a href={l.url} target="_blank" rel="noreferrer" className="hit-24 block break-all text-[0.875rem] underline">{l.url}</a>
              </span>
              <button
                type="button"
                disabled={disabled || busy}
                aria-label={`Remove the ${retailerName(ds, l.retailerId)} link`}
                onClick={() => run((s) => s.remove("listing", `${l.retailerId}.${productId}`))}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-2 disabled:opacity-40"
              >
                <X className="size-5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[0.9375rem] text-muted">No store pages saved yet.</p>
      )}
      <p className="mt-2 text-[0.875rem] text-muted">
        {starred ? "This product is starred, so these pages are checked each night." : "Star this product to have these pages checked each night."}
      </p>

      <form
        noValidate
        className="mt-3 border-t border-hairline pt-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setDone("");
          const check = checkStoreUrl(text);
          if (!check.ok) return setRefused(check.reason);
          setRefused("");
          const ok = await run((s) =>
            s.put("listing", listingRecord({ productId, retailerId: check.retailerId, url: check.url, sku: check.sku, title: productTitle(p), packText: p.packSize.label }, Date.now())),
          );
          if (!ok) return;
          setText("");
          setDone(`Saved the ${check.retailerName} page.`);
        }}
      >
        <label htmlFor={inputId} className={fieldLabel}>Paste a FairPrice, RedMart or Sheng Siong product link</label>
        <div className="flex gap-2">
          <input
            id={inputId}
            type="url"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={disabled}
            aria-invalid={Boolean(refused)}
            aria-describedby={refused ? errId : undefined}
            placeholder="https://"
            className={clsx(field, "min-w-0 flex-1")}
          />
          <button type="submit" disabled={disabled || busy} className={primary}>Save link</button>
        </div>
        {refused && <p id={errId} role="alert" className="mt-2 text-[0.9375rem] font-semibold">{refused}</p>}
        {done && <p role="status" className="mt-2 text-[0.875rem] text-muted">{done}</p>}
        {note && <p className="mt-2 text-[0.875rem] text-muted">{note}</p>}
        {error && <p role="alert" className="mt-2 text-[0.875rem] font-semibold">{error}</p>}
      </form>
    </div>
  );
}
