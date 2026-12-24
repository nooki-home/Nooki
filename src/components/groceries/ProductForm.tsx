"use client";

import { useId, useState } from "react";
import clsx from "clsx";
import type { Product } from "@/core/domain/types";
import { useDataset } from "@/components/data/StoreProvider";
import { GROCERY_CATEGORIES } from "@/lib/view/groceryCategories";
import { productFormErrors, productRecord, type ProductForm as Values } from "@/lib/view/groceryRecords";
import { field, fieldLabel, primary } from "./styles";
import { useWrite } from "./useWrite";

interface Props {
  /** Edit this product instead of creating one. */
  existing?: Product;
  /** Scanned or typed code saved with a new product. */
  barcode?: string;
  /** Open Food Facts answer, used only where nothing has been typed. */
  draft?: { name?: string; brand?: string; quantityText?: string };
  onSaved?: (productId: string) => void;
  submitLabel: string;
}

export function ProductForm({ existing, barcode, draft, onSaved, submitLabel }: Props) {
  const ds = useDataset();
  const ids = { n: useId(), b: useId(), p: useId(), c: useId() };
  const [typed, setTyped] = useState<Partial<Values>>({});
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const { run, error, busy, note, disabled } = useWrite();

  const categories = ds.categories.length ? ds.categories.filter((c) => c.domain !== "appliance") : GROCERY_CATEGORIES;
  const v: Values = {
    name: typed.name ?? existing?.name ?? draft?.name ?? "",
    brand: typed.brand ?? (existing ? (existing.brand ?? "") : (draft?.brand ?? "")),
    pack: typed.pack ?? existing?.packSize.label ?? draft?.quantityText ?? "",
    categoryId: typed.categoryId ?? existing?.categoryId ?? "",
  };
  const errors = productFormErrors(v, existing?.packSize);
  const shown = tried ? errors : {};
  const set = (k: keyof Values) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setSaved(false);
    setTyped((t) => ({ ...t, [k]: e.target.value }));
  };

  const text = (k: "name" | "brand" | "pack", id: string, label: string) => (
    <div>
      <label htmlFor={id} className={fieldLabel}>{label}</label>
      <input id={id} value={v[k]} onChange={set(k)} disabled={disabled} aria-invalid={Boolean(shown[k])} className={field} />
      {shown[k] && <span className="mt-1 block text-[0.875rem] font-semibold">{shown[k]}</span>}
    </div>
  );

  return (
    <form
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setTried(true);
        if (Object.keys(errors).length) return;
        let id = "";
        const ok = await run(async (s) => {
          const { product, barcodeIndex } = productRecord(v, Date.now(), { existing, barcode });
          id = product.id;
          // Index first: the screen shows "found" as soon as the product exists.
          if (barcodeIndex) await s.put("barcode", barcodeIndex);
          await s.put("product", product);
        });
        if (!ok) return;
        setSaved(true);
        onSaved?.(id);
      }}
    >
      <div className="space-y-3">
        {text("name", ids.n, "Product name")}
        {text("brand", ids.b, "Brand (optional)")}
        {text("pack", ids.p, "Pack size, e.g. 2 x 1 L or 500 g")}
        <div>
          <label htmlFor={ids.c} className={fieldLabel}>Category</label>
          <select id={ids.c} value={v.categoryId} onChange={set("categoryId")} disabled={disabled} aria-invalid={Boolean(shown.categoryId)} className={field}>
            <option value="">Choose a category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {shown.categoryId && <span className="mt-1 block text-[0.875rem] font-semibold">{shown.categoryId}</span>}
        </div>
      </div>
      <button type="submit" disabled={disabled || busy} className={clsx(primary, "mt-4 w-full sm:w-auto")}>{submitLabel}</button>
      {note && <p className="mt-2 text-[0.875rem] text-muted">{note}</p>}
      {error && <p role="alert" className="mt-2 text-[0.875rem] font-semibold">{error}</p>}
      {saved && existing && <p role="status" className="mt-2 text-[0.875rem] text-muted">Saved.</p>}
    </form>
  );
}
