"use client";

import { useRouter } from "next/navigation";
import { useDataset } from "@/components/data/StoreProvider";
import { areaCls, labelCls, primaryBtn } from "@/components/appliances/fields";
import type { Asset } from "@/core/domain/types";
import { applianceRetailers } from "@/lib/appliances";
import { assetHref } from "@/lib/view/routes";
import { APPLIANCE_CATEGORIES, assetFromInput, parseMoney, storedAsset, withWarranty } from "./model";
import { Field, Select, money, text } from "./fields";
import { save, useWrite, WriteStatus } from "./useWrite";

/** Register an asset (with its first warranty), or edit one's details. */
export function AssetForm({ asset }: { asset?: Asset }) {
  const ds = useDataset();
  const w = useWrite();
  const router = useRouter();
  const categories = APPLIANCE_CATEGORIES.map((c) => ({ id: c.id as string, label: c.label as string }));
  if (asset && !categories.some((c) => c.id === asset.categoryId)) categories.push({ id: asset.categoryId, label: asset.categoryId });
  const stores = [{ id: "", label: "Not recorded" }, ...applianceRetailers(ds).map((r) => ({ id: r.id, label: r.name }))];
  if (asset?.retailerId && !stores.some((r) => r.id === asset.retailerId)) stores.push({ id: asset.retailerId, label: asset.retailerId });

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    let created: string | undefined;
    const ok = await w.run(async (store) => {
      const now = Date.now();
      // Edit over the latest copy, not the one this form was drawn from.
      const prev = asset && store.dataset().assets.find((x) => x.id === asset.id);
      let next = assetFromInput(
        {
          nickname: text(fd, "nickname"), brand: text(fd, "brand"), modelNumber: text(fd, "model"), categoryId: text(fd, "category"),
          room: text(fd, "room"), serialNumber: text(fd, "serial"), retailerId: text(fd, "retailer"), purchasedOn: text(fd, "purchasedOn"),
          installedOn: text(fd, "installedOn"), purchasePrice: parseMoney(text(fd, "price"), "Price"),
          status: (text(fd, "status") || "active") as Asset["status"], notes: text(fd, "notes"),
        },
        now,
        prev,
      );
      const endsOn = text(fd, "warrantyEnds");
      if (!asset && endsOn) {
        next = withWarranty(next, { kind: "manufacturer", provider: next.brand, startsOn: next.purchasedOn ?? ds.today, endsOn }, now);
      }
      await save(store, "asset", storedAsset(next));
      created = next.id;
      return asset ? "Details saved." : "Appliance added.";
    });
    if (ok && !asset && created) router.push(assetHref(created));
  }

  return (
    <div className="sheet p-4">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <fieldset disabled={w.readOnly || w.busy} className="grid gap-4 sm:grid-cols-2">
          <Field label="What you call it (optional)" name="nickname" defaultValue={asset?.nickname} />
          <Field label="Brand" name="brand" defaultValue={asset?.brand} />
          <Field label="Model number" name="model" defaultValue={asset?.modelNumber} />
          <Select label="Type" name="category" defaultValue={asset?.categoryId} options={categories} />
          <Field label="Room" name="room" defaultValue={asset?.room} />
          <Field label="Serial number" name="serial" defaultValue={asset?.serialNumber} />
          <Select label="Bought at" name="retailer" defaultValue={asset?.retailerId ?? ""} options={stores} />
          <Field label="Price paid (S$)" name="price" {...money} defaultValue={asset?.purchasePrice} />
          <Field label="Date bought" name="purchasedOn" type="date" defaultValue={asset?.purchasedOn} />
          <Field label="Date installed" name="installedOn" type="date" defaultValue={asset?.installedOn} />
          {asset ? (
            <Select label="Status" name="status" defaultValue={asset.status} options={[{ id: "active", label: "In use" }, { id: "sold", label: "Sold" }, { id: "disposed", label: "Disposed of" }]} />
          ) : (
            <Field label="Warranty ends (optional)" name="warrantyEnds" type="date" />
          )}
          <div className="sm:col-span-2">
            <label className={labelCls}>
              Notes
              <textarea name="notes" className={`${areaCls} mt-1`} defaultValue={asset?.notes} />
            </label>
          </div>
          <div className="sm:col-span-2"><button type="submit" className={primaryBtn}>{asset ? "Save details" : "Save appliance"}</button></div>
        </fieldset>
      </form>
      <div className="mt-2"><WriteStatus w={w} /></div>
    </div>
  );
}
