"use client";

import { useState } from "react";
import Link from "next/link";
import { useDataset } from "@/components/data/StoreProvider";
import { inputCls, labelCls, primaryBtn, secondaryBtn } from "@/components/appliances/fields";
import type { Appliance } from "@/core/domain/types";
import { applianceTitle } from "@/lib/appliances";
import { assetHref } from "@/lib/view/routes";
import { APPLIANCE_CATEGORIES, assetFromInput, memberId, newShortlist, storedAsset, withItem, withoutItem } from "./model";
import { save, useWrite, WriteStatus } from "./useWrite";

/** Shortlist add and remove, and "bought" (adds an asset, closes the shortlists that held the model). */
export function ApplianceActions({ appliance: a }: { appliance: Appliance }) {
  const ds = useDataset();
  const w = useWrite();
  const title = applianceTitle(a);
  const shortlists = ds.shortlists.filter((s) => s.status === "open" && s.categoryId === a.categoryId);
  const [sel, setSel] = useState("");
  const current = shortlists.find((s) => s.id === sel) ?? shortlists[0];
  const has = current?.items.some((i) => i.productId === a.id);
  const [confirmBought, setConfirmBought] = useState(false);
  const owned = ds.assets.find((x) => x.productId === a.id);

  const toggle = () =>
    w.run(async (store) => {
      const now = Date.now();
      const by = memberId(ds.members);
      const kind = APPLIANCE_CATEGORIES.find((c) => c.id === a.categoryId)?.label ?? "Appliance";
      const list = current ?? newShortlist({ name: `${kind} shortlist`, categoryId: a.categoryId, urgency: "planned" }, by, now);
      const next = has ? withoutItem(list, a.id) : withItem(list, a.id, by, now);
      await save(store, "shortlist", next);
      return has ? `Removed from "${list.name}".` : `${title} added to "${list.name}".`;
    });

  const bought = () =>
    w.run(async (store) => {
      const asset = assetFromInput(
        { nickname: "", brand: a.brand ?? a.name, modelNumber: a.modelNumber, categoryId: a.categoryId, room: "", serialNumber: "", retailerId: "", purchasedOn: ds.today, installedOn: "", status: "active", notes: "" },
        Date.now(),
      );
      await save(store, "asset", storedAsset({ ...asset, productId: a.id }));
      for (const s of store.dataset().shortlists.filter((s) => s.status === "open" && s.items.some((i) => i.productId === a.id))) {
        await save(store, "shortlist", { ...s, status: "decided", decidedProductId: a.id });
      }
      setConfirmBought(false);
      return "Added to the asset register. Add the serial number and warranty there.";
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {shortlists.length > 0 && (
          <div className="min-w-0 flex-1">
            <label htmlFor="sl-pick" className={labelCls}>Shortlist</label>
            <select id="sl-pick" value={current?.id} onChange={(e) => setSel(e.target.value)} className={inputCls}>
              {shortlists.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        )}
        <button type="button" disabled={w.readOnly || w.busy} className={secondaryBtn} onClick={() => void toggle()}>
          {has ? "Remove from shortlist" : "Add to shortlist"}
        </button>
      </div>

      {!confirmBought ? (
        <button type="button" disabled={w.readOnly || w.busy} className={primaryBtn} onClick={() => setConfirmBought(true)}>Mark as bought</button>
      ) : (
        <div role="group" aria-label="Confirm purchase" className="border-t border-hairline pt-3">
          <p className="text-[0.9375rem]">Record {title} as bought today? It goes into the asset register and any shortlist holding it is closed.</p>
          <div className="mt-2 flex flex-wrap gap-3">
            <button type="button" disabled={w.busy} className={primaryBtn} onClick={() => void bought()}>Yes, add to asset register</button>
            <button type="button" className={secondaryBtn} onClick={() => setConfirmBought(false)}>Not yet</button>
          </div>
        </div>
      )}
      <WriteStatus w={w} />
      {owned && (
        <p className="border-t border-hairline pt-3 text-[0.9375rem]">
          In your asset register. <Link href={assetHref(owned.id)} className="hit-24 font-medium underline decoration-accent decoration-2 underline-offset-[0.2em]">Open it</Link>
        </p>
      )}
    </div>
  );
}
