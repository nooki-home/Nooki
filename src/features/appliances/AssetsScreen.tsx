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
import { CompareCard } from "@/components/appliances/CompareCard";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import type { WarrantyState } from "@/lib/appliances";
import { boughtAt } from "./model";

/** The warranty in one or two words, for the card's corner; the full sentence is on the appliance's page. */
function warrantyBadge(today: string, w: WarrantyState): { label: string; tone: BadgeTone } {
  if (!w.endsOn) return { label: "No warranty", tone: "neutral" };
  if (!w.active) return { label: "Warranty expired", tone: "neutral" };
  const days = Math.round((Date.parse(w.endsOn) - Date.parse(today)) / 86_400_000);
  if (days <= 60) return { label: days <= 1 ? "Warranty ends soon" : `Warranty ends in ${days} days`, tone: "warning" };
  return { label: "Under warranty", tone: "accent" };
}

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
      <CompareCard ds={ds} className="mb-6" />
      {assets.length === 0 ? (
        <div className="sheet">
          <EmptyNote title="Nothing registered yet" body="Add an appliance you own to keep its warranty, servicing and papers here." />
        </div>
      ) : (
        // A card each: one column on a phone, two from iPad up, so a wide screen is not one long thin list.
        <ul className="grid gap-4 md:grid-cols-2">
          {assets.map((a) => {
            const w = warrantyState(ds, a);
            const badge = warrantyBadge(ds.today, w);
            const r = nextReminder(a);
            const shop = boughtAt(a, (id) => retailerName(ds, id));
            return (
              <li key={a.id} className="flex">
                <Link href={assetHref(a.id)} className="sheet group flex w-full flex-col p-4 transition-colors hover:bg-surface-2">
                  <span className="block text-[1.0625rem] font-semibold leading-snug">{assetName(a)}</span>
                  <span className="block text-[0.875rem] text-muted">{a.brand} <span className="whitespace-nowrap">{a.modelNumber}</span>{a.room && <>, {a.room}</>}</span>
                  <Badge tone={badge.tone} className="mt-2 self-start whitespace-nowrap">{badge.label}</Badge>
                  <span className="mt-3 block text-[0.875rem] text-muted">
                    {a.purchasedOn ? <>Bought {formatDate(a.purchasedOn)}{shop && <> at {shop}</>}</> : "Purchase date not recorded"}
                    {a.purchasePrice !== undefined && a.purchasePrice > 0 && <>, <span className="font-num text-text">{formatSGD(a.purchasePrice)}</span></>}
                    {a.purchasePrice === 0 && <>, price on another record</>}
                  </span>
                  {a.freebies && !a.freebiesReceived && <span className="block text-[0.875rem] font-semibold text-warning">Freebie to collect: {a.freebies}</span>}
                  <span aria-hidden className="flex-1" />
                  <span className="mt-3 flex items-center justify-between gap-3 border-t border-hairline pt-3">
                    <span className={`text-[0.875rem] ${r && r.dueOn < ds.today ? "font-semibold text-warning" : "text-text"}`}>
                      {r ? `${r.title}: ${dueWords(r.dueOn, ds.today).toLowerCase()} (${formatDate(r.dueOn)})` : <span className="text-muted">No reminder set</span>}
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2.5 text-[0.8125rem] text-muted">Sorted by what is due next.</p>
    </>
  );
}
