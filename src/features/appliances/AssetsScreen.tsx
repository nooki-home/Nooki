"use client";

import { assetHref } from "@/lib/view/routes";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { secondary } from "@/components/groceries/styles";
import { useDataset } from "@/components/data/StoreProvider";
import { formatDate, formatSGD } from "@/lib/format";
import { assetName, nextReminder, warrantyState } from "@/lib/appliances";
import { dueWords } from "@/lib/view/dates";
import { retailerName } from "@/lib/view/names";
import { EmptyNote, ScreenHeader } from "@/components/layout/Screen";
import { AssetForm } from "./AssetForm";
import { boughtAt } from "./model";

export function AssetsScreen() {
  const ds = useDataset();
  const [adding, setAdding] = useState(false);
  // What needs doing soonest comes first; appliances with nothing due keep their order after it.
  const due = (a: (typeof ds.assets)[number]) => nextReminder(a)?.dueOn ?? "9999";
  const assets = [...ds.assets].sort((a, b) => due(a).localeCompare(due(b)));
  return (
    <>
      <ScreenHeader title="Appliances" subline="Warranties, servicing and papers for what you own.">
        <button type="button" aria-expanded={adding} onClick={() => setAdding((a) => !a)} className={secondary}>
          <Plus className="size-5" aria-hidden /> Add an appliance
        </button>
      </ScreenHeader>
      {adding && (
        <section className="mb-10">
          <h2 className="mb-3 text-[1.5rem] leading-tight">New appliance</h2>
          <AssetForm />
        </section>
      )}
      <div className="sheet">
        {assets.length === 0 ? (
          <EmptyNote title="Nothing registered yet" body="Add an appliance you own to keep its warranty, servicing and papers here." />
        ) : (
          <ul className="divide-y divide-hairline">
            {assets.map((a) => {
              const w = warrantyState(ds, a);
              const r = nextReminder(a);
              return (
                <li key={a.id}>
                  <Link href={assetHref(a.id)} className="flex items-center gap-3 px-4 py-3.5 hover:bg-surface-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1.0625rem] font-semibold leading-snug">{assetName(a)}</span>
                      <span className="block text-[0.875rem] text-muted">{a.brand} {a.modelNumber}{a.room && <>, {a.room}</>}</span>
                      <span className="block text-[0.875rem] text-muted">
                        {a.purchasedOn ? <>Bought {formatDate(a.purchasedOn)}{boughtAt(a, (id) => retailerName(ds, id)) && <> at {boughtAt(a, (id) => retailerName(ds, id))}</>}</> : "Purchase date not recorded"}
                        {a.purchasePrice !== undefined && a.purchasePrice > 0 && <>, <span className="font-num text-text">{formatSGD(a.purchasePrice)}</span></>}
                        {a.purchasePrice === 0 && <>, price on another record</>}
                      </span>
                      <span className="mt-1 block text-[0.875rem]"><span className="font-semibold">{w.text}</span></span>
                      {a.freebies && !a.freebiesReceived && <span className="block text-[0.875rem] font-semibold text-warning">Freebie to collect: {a.freebies}</span>}
                      <span className={`block text-[0.875rem] ${r && r.dueOn < ds.today ? "font-semibold text-warning" : "text-muted"}`}>{r ? `${r.title}: ${dueWords(r.dueOn, ds.today).toLowerCase()} (${formatDate(r.dueOn)})` : "No reminder set"}</span>
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="mt-2.5 text-[0.8125rem] text-muted">Sorted by what is due next.</p>
    </>
  );
}
