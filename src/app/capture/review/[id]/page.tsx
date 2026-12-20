import Link from "next/link";
import { dataset as ds } from "@/data";
import { EmptyNote, Panel, ScreenHeader } from "@/components/layout/Screen";
import { ReviewScreen, type AuditNote } from "@/components/capture/ReviewScreen";
import { formatDateTime } from "@/lib/capture";

/** Every id in the sample data is known at build time, so each page is pre-rendered. */
/** Static export: only the ids above exist. */
export const dynamicParams = false;

export function generateStaticParams() {
  return ds.receipts.map((r) => ({ id: String(r.id) }));
}


export const metadata = { title: "Review receipt" };

const retailerName = (id?: string) => ds.retailers.find((r) => r.id === id)?.name;
const memberName = (id?: string) => ds.members.find((m) => m.userId === id)?.displayName ?? "Someone in the household";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const receipt = ds.receipts.find((r) => r.id === id);

  if (!receipt) {
    return (
      <>
        <ScreenHeader title="Review a receipt" />
        <Panel flush className="max-w-xl">
          <EmptyNote title="We could not find that receipt" body="The link may be old, or the receipt was removed. Go back to your receipts to pick another." action={{ href: "/capture", label: "Back to receipts" }} />
        </Panel>
      </>
    );
  }

  const store = receipt.storeLabel ?? retailerName(receipt.retailerId) ?? receipt.retailerNameRaw ?? "Store not read yet";
  const dup = receipt.duplicateOfReceiptId ? ds.receipts.find((r) => r.id === receipt.duplicateOfReceiptId) : undefined;
  const history: AuditNote[] = ds.audit
    .filter((a) => a.tableName === "receipt" && a.recordId === receipt.id)
    .map((a) => ({
      who: a.actorKind === "member" ? memberName(a.actorMemberId) : "Nooki",
      when: formatDateTime(a.createdAt),
      text: a.reason ?? a.action,
    }));
  const actor = ds.members.find((m) => m.userId === "usr-grace") ?? ds.members[0];

  return (
    <>
      <ScreenHeader
        title="Review a receipt"
        subline={
          <>
            {store}{receipt.receiptNumber ? `, ${receipt.receiptNumber}` : ""},{" "}
            <Link href="/capture" className="font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em] hover:decoration-accent-text">
              All receipts
            </Link>
          </>
        }
      />
      <ReviewScreen
        receipt={receipt}
        storeName={store}
        products={ds.products.map((p) => ({ id: p.id, label: [p.brand, p.name, p.variantLabel].filter(Boolean).join(" ") }))}
        actor={actor.displayName}
        original={dup ? { id: dup.id, label: `${dup.storeLabel ?? retailerName(dup.retailerId) ?? "receipt"}, ${dup.receiptNumber ?? dup.id}` } : undefined}
        history={history}
      />
    </>
  );
}
