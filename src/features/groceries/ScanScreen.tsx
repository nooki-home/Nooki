"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { EmptyNote, Panel, ScreenHeader } from "@/components/layout/Screen";
import { BarcodeScanner } from "@/components/groceries/BarcodeScanner";
import { useDataset } from "@/components/data/StoreProvider";
import { createFormOptions, sampleBarcodes } from "@/lib/groceries";

export function ScanScreen() {
  const ds = useDataset();
  // The scanner offers one of your own barcodes to try, so it needs at least one.
  const scannable = ds.products.some((p) => p.barcodes.length > 0);
  const sample = useMemo(() => (scannable ? sampleBarcodes(ds) : null), [ds, scannable]);
  const categories = useMemo(() => createFormOptions(ds), [ds]);
  return (
    <div>
      <ScreenHeader title="Scan a barcode" subline="Point at a barcode on the shelf, or type the number.">
        <Link href="/groceries" className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium underline decoration-accent decoration-2 underline-offset-[0.2em]">
          <ArrowLeft className="size-4" aria-hidden /> All products
        </Link>
      </ScreenHeader>
      {sample ? (
        <BarcodeScanner sample={sample} categories={categories} />
      ) : (
        <Panel flush className="max-w-xl">
          <EmptyNote title="Nothing to scan against yet" body="Scanning looks up your own products. Add a receipt first." action={{ href: "/capture", label: "Add a receipt" }} />
        </Panel>
      )}
    </div>
  );
}
