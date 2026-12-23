import { ReceiptReviewScreen } from "@/features/capture/ReceiptReviewScreen";
import { receiptIds } from "@/lib/staticParams";

/** Static export: only the sample receipt ids exist as pages. */
export const dynamicParams = false;

export function generateStaticParams() {
  return receiptIds().map((id) => ({ id }));
}

export const metadata = { title: "Review receipt" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReceiptReviewScreen id={id} />;
}
