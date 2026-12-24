"use client";

import Link from "next/link";
import { useDataset } from "@/components/data/StoreProvider";
import { formatDate, formatSGD } from "@/lib/format";
import { assetName, warrantyState } from "@/lib/appliances";
import { retailerName } from "@/lib/view/names";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { AssetUpkeep, Warranties } from "./AssetUpkeep";
import { AssetDocuments } from "./AssetDocuments";
import { AssetForm } from "./AssetForm";
import { DeleteAsset } from "./DeleteAsset";

export function AssetDetailScreen({ id }: { id: string }) {
  const ds = useDataset();
  const a = ds.assets.find((x) => x.id === id);
  if (!a) {
    return (
      <ScreenGrid>
        <ScreenHeader title="Asset not found" />
        <div className="lg:col-span-2">
          <Panel flush><EmptyNote title="That asset is not in the register" body="The link may be old, or the asset was removed." action={{ href: "/appliances/assets", label: "Back to the register" }} /></Panel>
        </div>
      </ScreenGrid>
    );
  }
  const w = warrantyState(ds, a);
  const facts: [string, React.ReactNode][] = [
    ["Brand and model", `${a.brand} ${a.modelNumber}`],
    ["Serial number", a.serialNumber ?? "Not entered yet"],
    ["Room", a.room ?? "Not set"],
    ["Bought", a.purchasedOn ? `${formatDate(a.purchasedOn)}${a.retailerId ? `, ${retailerName(ds, a.retailerId)}` : ""}` : "Not recorded"],
    ["Price paid", a.purchasePrice === undefined ? "Not recorded" : a.purchasePrice === 0 ? "On another record" : <span key="p" className="font-num">{formatSGD(a.purchasePrice)}</span>],
    ["Installed", a.installedOn ? formatDate(a.installedOn) : "Not recorded"],
    ["Status", a.status === "active" ? "Active" : a.status === "sold" ? "Sold" : "Disposed"],
  ];

  return (
    <ScreenGrid>
      <ScreenHeader title={assetName(a)} subline={<>{a.brand} {a.modelNumber}. <span className="text-text">{w.text}</span></>}>
        <p className="text-[0.9375rem]"><Link href="/appliances/assets" className="hit-24 underline decoration-accent decoration-2 underline-offset-[0.2em]">Asset register</Link></p>
      </ScreenHeader>

      <Section title="Details">
        <Panel flush>
          <dl className="divide-y divide-hairline">
            {facts.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 px-4 py-2.5 text-[0.9375rem]">
                <dt className="text-muted">{k}</dt>
                <dd className="text-right text-text">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        {a.notes && <p className="mt-2 text-[0.9375rem] text-muted">{a.notes}</p>}
      </Section>

      <Warranties asset={a} />

      <AssetUpkeep asset={a} />

      <AssetDocuments asset={a} />

      <Section title="Edit details">
        {/* Keyed: a change from another device redraws the fields. */}
        <AssetForm key={JSON.stringify([a.nickname, a.brand, a.modelNumber, a.room, a.serialNumber, a.status, a.purchasePrice])} asset={a} />
        <DeleteAsset id={a.id} />
      </Section>
    </ScreenGrid>
  );
}
