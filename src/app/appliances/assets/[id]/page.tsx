import Link from "next/link";
import { FileText } from "lucide-react";
import { dataset as ds } from "@/data";
import { formatDate, formatSGD } from "@/lib/format";
import { assetName, retailerName, warrantyState } from "@/lib/appliances";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { AssetUpkeep } from "@/components/appliances/AssetUpkeep";

/** Every id in the sample data is known at build time, so each page is pre-rendered. */
/** Static export: only the ids above exist. */
export const dynamicParams = false;

export function generateStaticParams() {
  return ds.assets.map((a) => ({ id: a.id }));
}


export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = ds.assets.find((x) => x.id === id);
  return { title: a ? assetName(a) : "Asset not found" };
}

const ROLE: Record<string, string> = { receipt: "Purchase receipt", manual: "Manual", warranty_card: "Warranty card", installation: "Installation record", service_report: "Service report", photo: "Photo" };
const WARR: Record<string, string> = { manufacturer: "Manufacturer", extended: "Extended", retailer: "Retailer" };
const mb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

export default async function AssetDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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
  const w = warrantyState(a);
  const facts: [string, React.ReactNode][] = [
    ["Brand and model", `${a.brand} ${a.modelNumber}`],
    ["Serial number", a.serialNumber ?? "Not entered yet"],
    ["Room", a.room ?? "Not set"],
    ["Bought", a.purchasedOn ? `${formatDate(a.purchasedOn)}${a.retailerId ? `, ${retailerName(a.retailerId)}` : ""}` : "Not recorded"],
    ["Price paid", a.purchasePrice === undefined ? "Not recorded" : a.purchasePrice === 0 ? "On another record" : <span key="p" className="font-num">{formatSGD(a.purchasePrice)}</span>],
    ["Installed", a.installedOn ? formatDate(a.installedOn) : "Not recorded"],
    ["Status", a.status === "active" ? "Active" : a.status === "sold" ? "Sold" : "Disposed"],
  ];

  return (
    <ScreenGrid>
      <ScreenHeader title={assetName(a)} subline={<>{a.brand} {a.modelNumber}. <span className="text-text">{w.text}</span></>}>
        <p className="text-[0.9375rem]"><Link href="/appliances/assets" className="underline decoration-accent decoration-2 underline-offset-[0.2em]">Asset register</Link></p>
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

      <Section title="Warranty">
        <Panel flush>
          {a.warranties.length === 0 ? (
            <EmptyNote title="No warranty recorded" body="Add the provider and dates from the warranty card." />
          ) : (
            <ul className="divide-y divide-hairline">
              {a.warranties.map((x) => {
                const over = x.endsOn < ds.today;
                return (
                  <li key={x.id} className="px-4 py-3">
                    <p className="text-[1rem] font-semibold">{x.provider}, {WARR[x.kind].toLowerCase()}</p>
                    <p className="text-[0.875rem] text-muted">{formatDate(x.startsOn)} to {formatDate(x.endsOn)}: <span className="font-semibold text-text">{over ? "expired" : "active"}</span></p>
                    {x.coverage && <p className="text-[0.875rem] text-muted">Covers: {x.coverage}</p>}
                    {x.claimContact && <p className="text-[0.875rem] text-muted">To claim: {x.claimContact}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </Section>

      <Section title="Documents">
        <Panel flush>
          {a.documents.length === 0 ? (
            <EmptyNote title="No documents yet" body="Receipts, manuals and warranty cards you upload are kept here." />
          ) : (
            <ul className="divide-y divide-hairline">
              {a.documents.map((d) => (
                <li key={d.documentId} className="flex items-center gap-3 px-4 py-3">
                  <FileText className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[1rem] font-semibold">{ROLE[d.role] ?? d.role}</span>
                    <span className="block text-[0.875rem] text-muted">
                      {d.document ? `${d.document.mimeType === "application/pdf" ? "PDF" : "Image"}, ${mb(d.document.byteSize)}, added ${formatDate(d.document.createdAt)}` : "File"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <p className="mt-2 text-[0.8125rem] text-muted">Stored privately; sample documents have no preview in this prototype.</p>
      </Section>

      <AssetUpkeep
        reminders={a.reminders.filter((r) => r.active).map((r) => ({ id: r.id, title: r.title, dueOn: r.dueOn, intervalMonths: r.intervalMonths }))}
        records={a.serviceRecords.map((r) => ({ id: r.id, type: r.serviceType, on: r.performedOn, provider: r.provider, cost: r.cost, description: r.description }))}
        today={ds.today}
      />
    </ScreenGrid>
  );
}
