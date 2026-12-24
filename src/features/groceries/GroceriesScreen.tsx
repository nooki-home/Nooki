"use client";

import { useMemo } from "react";
import { EmptyNote, Panel, ScreenHeader } from "@/components/layout/Screen";
import { ProductDashboard, ScanLink } from "@/components/groceries/ProductDashboard";
import { useDataset } from "@/components/data/StoreProvider";
import { dashboardData } from "@/lib/groceries";

export function GroceriesScreen() {
  const ds = useDataset();
  const data = useMemo(() => dashboardData(ds), [ds]);
  return (
    <div>
      <ScreenHeader title="Groceries" subline="What you buy, how often, and what you paid.">
        <ScanLink className="w-full sm:w-auto" />
      </ScreenHeader>
      {ds.products.length === 0 ? (
        <Panel flush className="max-w-xl">
          <EmptyNote title="No products yet" body="Products appear after your first approved receipt." action={{ href: "/capture", label: "Add a receipt" }} />
        </Panel>
      ) : (
        <ProductDashboard data={data} />
      )}
    </div>
  );
}
