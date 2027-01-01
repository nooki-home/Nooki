"use client";

import Link from "next/link";
import { useDataset } from "@/components/data/StoreProvider";
import { formatDate, formatSGD } from "@/lib/format";
import { assetName, warrantyState } from "@/lib/appliances";
import { retailerName } from "@/lib/view/names";
import { Column, EmptyNote, Fold, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { AssetUpkeep, Warranties } from "./AssetUpkeep";
import { AssetDocuments } from "./AssetDocuments";
import { AssetForm } from "./AssetForm";
import { boughtAt } from "./model";
import { DeleteAsset } from "./DeleteAsset";

export function AssetDetailScreen({ id }: { id: string }) {
  const ds = useDataset();
  const a = ds.assets.find((x) => x.id === id);
  if (!a) {
    return (
      <ScreenGrid>
        <ScreenHeader title="Appliance not found" />
        <div className="lg:col-span-2">
          <Panel flush><EmptyNote title="We could not find that appliance" body="The link may be old, or it was removed." action={{ href: "/appliances", label: "All appliances" }} /></Panel>
        </div>
      </ScreenGrid>
    );
  }
  const w = warrantyState(ds, a);
  const facts: [string, React.ReactNode][] = [
    ["Brand and model", `${a.brand} ${a.modelNumber}`],
    ["Serial number", a.serialNumber ?? "Not entered yet"],
    ["Room", a.room ?? "Not set"],
    ["Bought", [a.purchasedOn && formatDate(a.purchasedOn), boughtAt(a, (id) => retailerName(ds, id))].filter(Boolean).join(", ") || "Not recorded"],
    ["Price paid", a.purchasePrice === undefined ? "Not recorded" : a.purchasePrice === 0 ? "On another record" : <span key="p" className="font-num">{formatSGD(a.purchasePrice)}</span>],
    ["Installed", a.installedOn ? formatDate(a.installedOn) : "Not recorded"],
    ...(a.freebies
      ? [["Freebies", <span key="f">{a.freebies}. {a.freebiesReceived ? "Received." : <span className="font-semibold text-warning">Not received yet.</span>}</span>] as [string, React.ReactNode]]
      : []),
    ["Status", a.status === "active" ? "In use" : a.status === "sold" ? "Sold" : "Disposed of"],
  ];

  return (
    <ScreenGrid>
      <ScreenHeader title={assetName(a)} subline={<>{a.brand} {a.modelNumber}. <span className="text-text">{w.text}</span></>}>
        <p className="text-[0.9375rem]"><Link href="/appliances" className="hit-24 underline decoration-accent decoration-2 underline-offset-[0.2em]">All appliances</Link></p>
      </ScreenHeader>

      {/* What needs doing and who to call come before the reference facts. Two columns that stack on a phone. */}
      <Column>
        <AssetUpkeep asset={a} part="reminders" />
        <Warranties asset={a} />
        <AssetDocuments asset={a} />
      </Column>

      <Column>
      <AssetUpkeep asset={a} part="service" />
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
      </Column>

      <div className="mt-9 lg:col-span-2 lg:mt-0">
        <Fold title="Edit or delete this appliance">
        {/* Keyed: a change from another device redraws the fields. */}
        <AssetForm key={JSON.stringify([a.nickname, a.brand, a.modelNumber, a.room, a.serialNumber, a.status, a.purchasePrice, a.retailerId, a.retailerName, a.freebies, a.freebiesReceived, a.documents.length])} asset={a} />
        <DeleteAsset id={a.id} />
        </Fold>
      </div>
    </ScreenGrid>
  );
}
