"use client";

import { useDataset } from "@/components/data/StoreProvider";
import { primaryBtn } from "@/components/appliances/fields";
import { formatSGD } from "@/lib/format";
import { applianceRetailers, applianceTitle } from "@/lib/appliances";
import { memberId, newQuote, parseMoney, quoteAudit } from "./model";
import { Field, Select, money, picked, text } from "./fields";
import { save, saveDocument, useWrite, WriteStatus } from "./useWrite";

/** Log an in-store quote: the price-tag photo, then the quote and its audit entry. */
export function QuoteForm({ applianceId }: { applianceId?: string }) {
  const ds = useDataset();
  const w = useWrite();
  const appliances = ds.appliances.filter((a) => !applianceId || a.id === applianceId);
  const retailers = applianceRetailers(ds);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const ok = await w.run(async (store) => {
      const price = parseMoney(text(fd, "price"), "Price") ?? 0;
      const input = {
        retailerId: text(fd, "retailer"),
        productId: text(fd, "appliance"),
        price,
        delivery: parseMoney(text(fd, "delivery"), "Delivery"),
        installation: parseMoney(text(fd, "installation"), "Installation"),
        warrantyMonths: text(fd, "warranty") ? Number(text(fd, "warranty")) : undefined,
        bundled: text(fd, "bundled"),
        validUntil: text(fd, "validUntil") || undefined,
      };
      // Checked before the photo is saved, so a bad price leaves nothing behind.
      newQuote(input, Date.now());
      const photo = picked(fd, "photo");
      const documentId = photo ? await saveDocument(store, photo, "price_tag") : undefined;
      const now = Date.now();
      const quote = newQuote({ ...input, documentId }, now);
      await save(store, "quote", quote);
      const audit = quoteAudit(quote.id, "insert", memberId(store.dataset().members), now, { retailerId: quote.retailerId, productId: quote.productId, shelfPrice: price, landedPrice: quote.extras.landedPrice });
      await save(store, "audit", audit);
      return `Quote saved: ${formatSGD(price)}. It is labelled in-store, manual and kept apart from online prices.`;
    });
    if (ok) form.reset();
  }

  return (
    <div className="sheet p-4">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <fieldset disabled={w.readOnly || w.busy} className="grid gap-4 sm:grid-cols-2">
          <Select label="Store" name="retailer" options={retailers.map((r) => ({ id: r.id, label: r.name }))} />
          <Select label="Appliance" name="appliance" options={appliances.map((a) => ({ id: a.id, label: `${applianceTitle(a)}, ${a.modelNumber}` }))} />
          <Field label="Quoted price (S$)" name="price" {...money} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Delivery (S$)" name="delivery" {...money} />
            <Field label="Installation (S$)" name="installation" {...money} />
          </div>
          <Field label="Warranty (months)" name="warranty" type="number" inputMode="numeric" min="0" step="1" />
          <Field label="Quote valid until" name="validUntil" type="date" />
          <Field label="Included or bundled, comma separated" name="bundled" wide />
          <Field label="Photo of the price tag or quote (optional)" name="photo" type="file" accept="image/*" wide />
          <div className="sm:col-span-2">
            <button type="submit" className={primaryBtn}>Save in-store quote</button>
          </div>
        </fieldset>
      </form>
      <div className="mt-2"><WriteStatus w={w} /></div>
    </div>
  );
}
