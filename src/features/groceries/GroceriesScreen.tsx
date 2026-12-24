"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { EmptyNote, Panel, ScreenHeader, Section } from "@/components/layout/Screen";
import { ProductDashboard, ScanLink } from "@/components/groceries/ProductDashboard";
import { ProductForm } from "@/components/groceries/ProductForm";
import { StarButton } from "@/components/groceries/StarButton";
import { secondary } from "@/components/groceries/styles";
import { useDataset } from "@/components/data/StoreProvider";
import { dashboardData } from "@/lib/groceries";
import { productTitle } from "@/lib/view/names";
import { productHref } from "@/lib/view/routes";

export function GroceriesScreen() {
  const ds = useDataset();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const data = useMemo(() => dashboardData(ds), [ds]);
  const bought = new Set(data.rows.map((r) => r.id));
  const notBought = ds.products.filter((p) => !bought.has(p.id));

  return (
    <div>
      <ScreenHeader title="Groceries" subline="What you buy, how often, and what you paid.">
        <div className="flex flex-col gap-2 sm:flex-row">
          <ScanLink className="w-full sm:w-auto" />
          <button type="button" aria-expanded={adding} onClick={() => setAdding((a) => !a)} className={secondary}>
            <Plus className="size-5" aria-hidden /> Add a product
          </button>
        </div>
      </ScreenHeader>

      {adding && (
        <Panel className="mb-6 max-w-xl">
          <h2 className="mb-3 text-[1.5rem] leading-tight">New product</h2>
          <ProductForm submitLabel="Create product" onSaved={(id) => router.push(productHref(id))} />
        </Panel>
      )}

      {ds.products.length === 0 ? (
        <Panel flush className="max-w-xl">
          <EmptyNote title="No products yet" body="Products appear after your first approved receipt, or add one yourself." action={{ href: "/capture", label: "Add a receipt" }} />
        </Panel>
      ) : (
        data.rows.length > 0 && <ProductDashboard data={data} />
      )}

      {notBought.length > 0 && (
        <Section title="Not bought yet" className="mt-9">
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {notBought.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-1 pl-4 pr-1">
                  <Link href={productHref(p.id)} className="hit-24 min-w-0 py-2">
                    <span className="block text-[1rem] font-semibold">{productTitle(p)}</span>
                    <span className="block text-[0.875rem] text-muted">{p.packSize.label}</span>
                  </Link>
                  <StarButton productId={p.id} name={productTitle(p)} />
                </li>
              ))}
            </ul>
          </Panel>
        </Section>
      )}
    </div>
  );
}
