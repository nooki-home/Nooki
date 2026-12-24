"use client";

import { assetHref } from "@/lib/view/routes";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useDataset } from "@/components/data/StoreProvider";
import { formatDate, formatSGD } from "@/lib/format";
import { assetName, nextReminder, warrantyState } from "@/lib/appliances";
import { dueWords } from "@/lib/view/dates";
import { retailerName } from "@/lib/view/names";
import { EmptyNote, ScreenHeader } from "@/components/layout/Screen";

export function AssetsScreen() {
  const ds = useDataset();
  const assets = ds.assets;
  return (
    <>
      <ScreenHeader title="Asset register" subline="Appliances you own, with warranty and upkeep.">
        <p className="text-[0.9375rem]"><Link href="/appliances" className="hit-24 underline decoration-accent decoration-2 underline-offset-[0.2em]">Back to appliances</Link></p>
      </ScreenHeader>
      <div className="sheet">
        {assets.length === 0 ? (
          <EmptyNote title="Nothing registered yet" body="Mark an appliance as bought and it appears here." action={{ href: "/appliances", label: "Browse appliances" }} />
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
                        {a.purchasedOn ? <>Bought {formatDate(a.purchasedOn)}{a.retailerId && <> at {retailerName(ds, a.retailerId)}</>}</> : "Purchase date not recorded"}
                        {a.purchasePrice !== undefined && a.purchasePrice > 0 && <>, <span className="font-num text-text">{formatSGD(a.purchasePrice)}</span></>}
                        {a.purchasePrice === 0 && <>, price on another record</>}
                      </span>
                      <span className="mt-1 block text-[0.875rem]"><span className="font-semibold">{w.text}</span></span>
                      <span className="block text-[0.875rem] text-muted">{r ? `${r.title}: ${dueWords(r.dueOn, ds.today).toLowerCase()} (${formatDate(r.dueOn)})` : "No reminder set"}</span>
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="mt-2.5 text-[0.8125rem] text-muted">Warranty dates come from the records you entered.</p>
    </>
  );
}
