import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ScreenHeader } from "@/components/layout/Screen";
import { BarcodeScanner } from "@/components/groceries/BarcodeScanner";
import { createFormOptions, sampleBarcodes } from "@/lib/groceries";

export const metadata = { title: "Scan a barcode" };

export default function ScanPage() {
  return (
    <div>
      <ScreenHeader title="Scan a barcode" subline="Point at a barcode on the shelf, or type the number.">
        <Link href="/groceries" className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium underline decoration-accent decoration-2 underline-offset-[0.2em]">
          <ArrowLeft className="size-4" aria-hidden /> All products
        </Link>
      </ScreenHeader>
      <BarcodeScanner sample={sampleBarcodes()} categories={createFormOptions()} />
    </div>
  );
}
