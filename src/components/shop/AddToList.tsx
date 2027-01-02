"use client";

import Link from "next/link";
import clsx from "clsx";
import { Check, Plus } from "lucide-react";
import { useDataset } from "@/components/data/StoreProvider";
import { secondary } from "@/components/groceries/styles";
import { useWrite } from "@/components/groceries/useWrite";
import { addToList, onList } from "@/lib/view/shoppingList";
import { productName } from "@/lib/view/names";

/** Put a product on the shopping list from any screen; once it is there, a link to the list. `compact` is icon-only. */
export function AddToList({ productId, source = "manual", compact = false }: { productId: string; source?: "manual" | "replenishment"; compact?: boolean }) {
  const ds = useDataset();
  const { run, error, busy, note, disabled } = useWrite();
  const name = productName(ds, productId);
  const cls = compact ? "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-text hover:bg-surface-2 disabled:opacity-40" : clsx(secondary, "shrink-0");
  if (onList(ds, productId)) {
    return (
      <Link href="/shop" aria-label={compact ? `${name} is on your list, open the list` : `On your list: ${name}, open the list`} className={cls}>
        <Check className="size-4" aria-hidden /> {!compact && "On your list"}
      </Link>
    );
  }
  return (
    <span className="inline-flex shrink-0 flex-col items-end">
      <button
        type="button"
        aria-label={compact ? `Add ${name} to the list` : `Add to list: ${name}`}
        title={note || undefined}
        disabled={disabled || busy}
        onClick={() => run((s) => s.put("shopping.item", addToList(s.dataset(), { productId }, source, Date.now())))}
        className={cls}
      >
        <Plus className="size-4" aria-hidden /> {!compact && "Add to list"}
      </button>
      {error && <span role="alert" className="text-[0.8125rem] font-semibold text-text">{error}</span>}
    </span>
  );
}
