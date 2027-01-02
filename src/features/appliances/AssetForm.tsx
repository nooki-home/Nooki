"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useDataset } from "@/components/data/StoreProvider";
import { areaCls, labelCls, primaryBtn } from "@/components/appliances/fields";
import type { Asset } from "@/core/domain/types";
import { applianceRetailers } from "@/lib/appliances";
import { assetHref } from "@/lib/view/routes";
import { APPLIANCE_CATEGORIES, OTHER_STORE, assetFromInput, assetInputProblems, parseMoney, storedAsset, withWarranty, type AssetInput } from "./model";
import { Check, Field, FieldGroup, Select, money, picked, text } from "./fields";
import { save, saveDocument, useWrite, WriteStatus } from "./useWrite";

const LABELS: Record<string, string> = {
  brand: "Brand",
  model: "Model number",
  retailerName: "Shop name",
  price: "Price paid",
  purchasedOn: "Date bought",
  installedOn: "Date installed",
};

/** Register an appliance (with its first warranty and purchase receipt), or edit one's details. One form, one save. */
export function AssetForm({ asset }: { asset?: Asset }) {
  const ds = useDataset();
  const w = useWrite();
  const router = useRouter();
  const categories = APPLIANCE_CATEGORIES.map((c) => ({ id: c.id as string, label: c.label as string }));
  if (asset && !categories.some((c) => c.id === asset.categoryId)) categories.push({ id: asset.categoryId, label: asset.categoryId });
  const stores = [{ id: "", label: "Not recorded" }, ...applianceRetailers(ds).map((r) => ({ id: r.id, label: r.name }))];
  if (asset?.retailerId && !stores.some((r) => r.id === asset.retailerId)) stores.push({ id: asset.retailerId, label: asset.retailerId });
  stores.push({ id: OTHER_STORE, label: "Other (type the shop)" });

  const [store, setStore] = useState(asset?.retailerId ?? (asset?.retailerName ? OTHER_STORE : ""));
  const [freebies, setFreebies] = useState(asset?.freebies ?? "");
  const receipts = asset?.documents.filter((d) => d.role === "receipt").length ?? 0;
  // Problems found on the last Save, by input name. Each shows under its field until that field is changed.
  const [problems, setProblems] = useState<{ field: string; label: string; message: string }[]>([]);
  const problemFor = (field: string) => problems.find((p) => p.field === field)?.message;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (w.readOnly || w.busy) return;
    const input: AssetInput = {
      nickname: text(fd, "nickname"), brand: text(fd, "brand"), modelNumber: text(fd, "model"), categoryId: text(fd, "category"),
      room: text(fd, "room"), serialNumber: text(fd, "serial"), retailerId: text(fd, "retailer"), retailerName: text(fd, "retailerName"),
      purchasedOn: text(fd, "purchasedOn"), installedOn: text(fd, "installedOn"),
      freebies: text(fd, "freebies"), freebiesReceived: fd.get("freebiesReceived") === "on",
      status: (text(fd, "status") || "active") as Asset["status"], notes: text(fd, "notes"),
    };
    const found: { field: string; message: string }[] = assetInputProblems(input, Date.now());
    try {
      input.purchasePrice = parseMoney(text(fd, "price"), "The price");
    } catch (err) {
      // Price sits between Bought at and the dates, so it keeps its place in form order.
      const at = found.findIndex((p) => p.field === "purchasedOn" || p.field === "installedOn");
      const p = { field: "price", message: err instanceof Error ? err.message : "Check the price." };
      if (at < 0) found.push(p);
      else found.splice(at, 0, p);
    }
    setProblems(found.map((p) => ({ ...p, label: LABELS[p.field] ?? p.field })));
    if (found.length) {
      // Focus waits a frame so the field is already marked invalid, and its error read, when focus lands.
      requestAnimationFrame(() => {
        const el = form.elements.namedItem(found[0]!.field);
        if (el instanceof HTMLElement) el.focus();
      });
      return;
    }
    let created: string | undefined;
    const ok = await w.run(async (s) => {
      const now = Date.now();
      // Edit over the latest copy, not the one this form was drawn from.
      const prev = asset && s.dataset().assets.find((x) => x.id === asset.id);
      let next = assetFromInput(input, now, prev);
      const endsOn = text(fd, "warrantyEnds");
      if (!asset && endsOn) {
        next = withWarranty(next, { kind: "manufacturer", provider: next.brand, startsOn: next.purchasedOn ?? ds.today, endsOn }, now);
      }
      // The receipt is checked and stored only once the fields above are valid, so a typo never leaves a stray file.
      const file = picked(fd, "receipt");
      if (file) {
        const documentId = await saveDocument(s, file, "receipt");
        next = { ...next, documents: [...next.documents, { assetId: next.id, documentId, role: "receipt" }] };
      }
      await save(s, "asset", storedAsset(next));
      created = next.id;
      if (asset) {
        const input = form.elements.namedItem("receipt");
        if (input instanceof HTMLInputElement) input.value = "";
        return file ? "Details and receipt saved." : "Details saved.";
      }
      return file ? "Appliance and receipt saved." : "Appliance added.";
    });
    if (ok && !asset && created) router.push(assetHref(created));
  }

  return (
    <div className="sheet p-4 sm:p-6">
      <form
        onSubmit={(e) => void submit(e)}
        onInput={(e) => {
          const name = (e.target as HTMLInputElement).name;
          if (problems.some((p) => p.field === name)) setProblems((ps) => ps.filter((p) => p.field !== name));
        }}
        noValidate
      >
        <fieldset disabled={w.readOnly || w.busy} className="min-w-0 space-y-6">
          <FieldGroup title="The appliance">
            <Select label="Type" name="category" defaultValue={asset?.categoryId} options={categories} />
            <Field label="Brand" name="brand" defaultValue={asset?.brand} autoComplete="off" error={problemFor("brand")} />
            <Field label="Model number" name="model" defaultValue={asset?.modelNumber} autoComplete="off" error={problemFor("model")} />
            <Field label="What you call it (optional)" name="nickname" defaultValue={asset?.nickname} placeholder="e.g. Kitchen fridge" />
            <Field label="Room (optional)" name="room" defaultValue={asset?.room} />
            <Field label="Serial number (optional)" name="serial" defaultValue={asset?.serialNumber} autoComplete="off" />
          </FieldGroup>

          <FieldGroup title="Purchase">
            <Select label="Bought at" name="retailer" value={store} onChange={(e) => setStore(e.target.value)} options={stores} />
            {store === OTHER_STORE && (
              <Field label="Shop name" name="retailerName" defaultValue={asset?.retailerName} placeholder="e.g. Gain City, Sim Lim Square" required error={problemFor("retailerName")} />
            )}
            <Field label="Price paid (S$, optional)" name="price" {...money} defaultValue={asset?.purchasePrice} error={problemFor("price")} />
            <Field label="Date bought" name="purchasedOn" type="date" max={ds.today} defaultValue={asset?.purchasedOn} error={problemFor("purchasedOn")} />
            <Field label="Date installed (optional)" name="installedOn" type="date" max={ds.today} defaultValue={asset?.installedOn} error={problemFor("installedOn")} />
            {!asset && <Field label="Warranty ends (optional)" name="warrantyEnds" type="date" />}
            <Field
              label={receipts > 0 ? "Add another receipt (optional)" : "Purchase receipt (optional)"}
              name="receipt"
              type="file"
              accept="image/*,application/pdf"
              hint={receipts > 0 ? `${receipts} receipt${receipts === 1 ? "" : "s"} already kept under Documents.` : "A photo or PDF, kept with this appliance for warranty claims."}
            />
          </FieldGroup>

          <FieldGroup title="Freebies">
            <Field
              wide
              label="Freebies that come with it (optional)"
              name="freebies"
              value={freebies}
              onChange={(e) => setFreebies(e.target.value)}
              placeholder="e.g. S$100 voucher, free vacuum"
            />
            {freebies.trim() && (
              <div className="flex items-end"><Check label="Received already" name="freebiesReceived" defaultChecked={asset?.freebiesReceived} /></div>
            )}
          </FieldGroup>

          <FieldGroup title="Other">
            {asset && (
              <Select label="Status" name="status" defaultValue={asset.status} options={[{ id: "active", label: "In use" }, { id: "sold", label: "Sold" }, { id: "disposed", label: "Disposed of" }]} />
            )}
            <div className="col-span-full">
              <label className={labelCls}>
                Notes (optional)
                <textarea name="notes" className={`${areaCls} mt-1`} defaultValue={asset?.notes} />
              </label>
            </div>
          </FieldGroup>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline pt-5">
            <button type="submit" className={primaryBtn}>{asset ? "Save details" : "Save appliance"}</button>
            {problems.length > 0 && (
              <p className="text-[0.9375rem] font-medium text-negative">
                {problems.length === 1 ? "Check 1 field" : `Check ${problems.length} fields`}: {problems.map((p) => p.label).join(", ")}.
              </p>
            )}
            <WriteStatus w={w} />
          </div>
        </fieldset>
      </form>
    </div>
  );
}
