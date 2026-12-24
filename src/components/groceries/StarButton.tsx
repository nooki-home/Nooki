"use client";

import clsx from "clsx";
import { Star } from "lucide-react";
import { useDataset } from "@/components/data/StoreProvider";
import { starRecord } from "@/lib/view/groceryRecords";
import { useWrite } from "./useWrite";

/** A star puts the product's saved store links into the nightly price check. */
export function StarButton({ productId, name, className }: { productId: string; name: string; className?: string }) {
  const starred = useDataset().trackedProducts.some((t) => t.productId === productId);
  const { run, error, busy, note, disabled } = useWrite();
  return (
    <span className={clsx("inline-flex shrink-0 flex-col items-end", className)}>
      <button
        type="button"
        aria-pressed={starred}
        aria-label={`Star ${name}`}
        title={note || (starred ? "Starred: its store links are checked each night" : "Star to check its prices each night")}
        disabled={disabled || busy}
        onClick={() => run((s) => (starred ? s.remove("star", productId) : s.put("star", starRecord(productId, Date.now()))))}
        className="inline-flex size-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 disabled:opacity-40"
      >
        <Star className={clsx("size-5", starred && "fill-accent text-accent-text")} aria-hidden />
      </button>
      {error && <span role="alert" className="text-[0.8125rem] font-semibold text-text">{error}</span>}
    </span>
  );
}
