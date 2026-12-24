"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ScreenHeader } from "@/components/layout/Screen";
import { BarcodeScanner } from "@/components/groceries/BarcodeScanner";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { sampleBarcodes } from "@/lib/groceries";

export function ScanScreen() {
  const ds = useDataset();
  const { mode } = useAppData();
  // Sample mode offers one of its own barcodes to try.
  const sample = useMemo(() => (mode === "sample" && ds.products.some((p) => p.barcodes.length > 0) ? sampleBarcodes(ds) : undefined), [ds, mode]);
  return (
    <div>
      <ScreenHeader title="Scan a barcode" subline="Point at a barcode on the shelf, or type the number.">
        <Link href="/groceries" className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium underline decoration-accent decoration-2 underline-offset-[0.2em]">
          <ArrowLeft className="size-4" aria-hidden /> All products
        </Link>
      </ScreenHeader>
      <BarcodeScanner sample={sample} />
    </div>
  );
}
