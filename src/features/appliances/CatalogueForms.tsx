"use client";

import { useState } from "react";
import { useDataset } from "@/components/data/StoreProvider";
import { primaryBtn } from "@/components/appliances/fields";
import type { ShortlistUrgency } from "@/core/domain/types";
import { APPLIANCE_CATEGORIES, memberId, newAppliance, newShortlist, parseMoney } from "./model";
import { Field, Select, money, text } from "./fields";
import { save, useWrite, WriteStatus } from "./useWrite";

export function AddModelForm() {
  const w = useWrite();
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const num = (k: string) => (text(fd, k) ? Number(text(fd, k)) : undefined);
    const ok = await w.run(async (store) => {
      const a = newAppliance({ brand: text(fd, "brand"), name: text(fd, "name"), model: text(fd, "model"), categoryId: text(fd, "category"), warrantyMonths: num("warranty"), annualKwh: num("kwh") }, Date.now());
      await save(store, "appliance", a);
      return `${a.brand} ${a.name} added. Open it to put it on a shortlist.`;
    });
    if (ok) form.reset();
  }
  return (
    <div className="sheet p-4">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <fieldset disabled={w.readOnly || w.busy} className="grid gap-4 sm:grid-cols-2">
          <Field label="Brand" name="brand" />
          <Field label="Name, for example 2-door fridge 380 L" name="name" />
          <Field label="Model number" name="model" />
          <Select label="Type" name="category" options={APPLIANCE_CATEGORIES} />
          <Field label="Warranty in months (optional)" name="warranty" type="number" min="0" step="1" />
          <Field label="Energy use, kWh a year (optional)" name="kwh" type="number" min="0" />
          <div className="sm:col-span-2"><button type="submit" className={primaryBtn}>Add model</button></div>
        </fieldset>
      </form>
      <div className="mt-2"><WriteStatus w={w} /></div>
    </div>
  );
}

export function NewShortlistForm() {
  const ds = useDataset();
  const w = useWrite();
  const [open, setOpen] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const ok = await w.run(async (store) => {
      const s = newShortlist(
        { name: text(fd, "name"), categoryId: text(fd, "category"), urgency: text(fd, "urgency") as ShortlistUrgency, budgetMax: parseMoney(text(fd, "budget"), "Budget") },
        memberId(ds.members),
        Date.now(),
      );
      await save(store, "shortlist", s);
      return `Shortlist "${s.name}" created.`;
    });
    if (ok) form.reset();
  }
  return (
    <details className="sheet p-4" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer content-center text-[0.9375rem] font-medium">New shortlist</summary>
      <form onSubmit={(e) => void submit(e)} noValidate className="mt-2">
        <fieldset disabled={w.readOnly || w.busy} className="grid gap-4 sm:grid-cols-2">
          <Field label="Shortlist name" name="name" />
          <Select label="Type" name="category" options={APPLIANCE_CATEGORIES} />
          <Select label="How soon" name="urgency" defaultValue="planned" options={[{ id: "replace_broken", label: "Replacing a broken one" }, { id: "planned", label: "Planned purchase" }, { id: "browsing", label: "Just browsing" }]} />
          <Field label="Budget up to (S$, optional)" name="budget" {...money} />
          <div className="sm:col-span-2"><button type="submit" className={primaryBtn}>Create shortlist</button></div>
        </fieldset>
      </form>
      <div className="mt-2"><WriteStatus w={w} /></div>
    </details>
  );
}
