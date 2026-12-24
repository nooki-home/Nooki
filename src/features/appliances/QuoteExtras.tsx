"use client";

import { useDataset } from "@/components/data/StoreProvider";
import type { Offer } from "@/lib/appliances";
import { memberId, quoteAudit } from "./model";
import { StoredFile } from "./StoredFile";
import { save, useWrite, WriteStatus } from "./useWrite";

/** A hand-entered offer's photo, and removing it. */
export function QuoteExtras({ offer }: { offer: Offer }) {
  const ds = useDataset();
  const w = useWrite();
  const doc = ds.documents.find((d) => offer.sourceUrl === `nooki://documents/${d.id}`);
  const remove = () =>
    w.run(async (store) => {
      await store.remove("quote", offer.id);
      const audit = quoteAudit(offer.id, "delete", memberId(ds.members), Date.now(), { retailerId: offer.retailerId, shelfPrice: offer.shelf, landedPrice: offer.landed });
      await save(store, "audit", audit);
    });
  return (
    <>
      {doc && <StoredFile path={doc.storagePath} mimeType={doc.mimeType} label="Price tag photo" />}
      {!w.readOnly && (
        <button type="button" disabled={w.busy} onClick={() => void remove()} aria-label={`Remove quote from ${offer.retailer}`} className="min-h-11 text-[0.8125rem] font-medium underline underline-offset-2">
          Remove quote
        </button>
      )}
      {w.error && <WriteStatus w={w} />}
    </>
  );
}
