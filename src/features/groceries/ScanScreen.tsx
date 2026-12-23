"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ScreenHeader } from "@/components/layout/Screen";
import { BarcodeScanner } from "@/components/groceries/BarcodeScanner";
import { useDataset } from "@/components/data/StoreProvider";
import { createFormOptions, sampleBarcodes } from "@/lib/groceries";

export function ScanScreen() {
  const ds = useDataset();
  const sample = useMemo(() => sampleBarcodes(ds), [ds]);
  const categories = useMemo(() => createFormOptions(ds), [ds]);
  return (
    <div>
      <ScreenHeader title="Scan a barcode" subline="Point at a barcode on the shelf, or type the number.">
        <Link href="/groceries" className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium underline decoration-accent decoration-2 underline-offset-[0.2em]">
          <ArrowLeft className="size-4" aria-hidden /> All products
        </Link>
      </ScreenHeader>
      <BarcodeScanner sample={sample} categories={categories} />
    </div>
  );
}
