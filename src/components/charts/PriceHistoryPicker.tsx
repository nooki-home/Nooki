"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { PriceWatch, type PricePoint } from "./Charts";

export type PriceSeries = { points: PricePoint[]; usual?: number; basis: string };

export type PriceHistoryOption = {
  id: string;
  name: string;
  group: "Cheaper than usual" | "You buy often";
  /** Price per pack, or per weight for loose produce. */
  pack: PriceSeries;
  /** Loose produce priced by weight rather than by pack. */
  soldByWeight?: boolean;
};

/** Price history for one product at a time, chosen from a standard select. */
export function PriceHistoryPicker({ options }: { options: PriceHistoryOption[] }) {
  const [id, setId] = useState(options[0]?.id);
  const selectId = useId();
  const current = options.find((o) => o.id === id) ?? options[0];
  if (!current) return <p className="text-muted">No price history yet. It appears after your first approved receipt.</p>;

  const groups = ["Cheaper than usual", "You buy often"] as const;
  return (
    <div className="flex flex-1 flex-col">
      <label htmlFor={selectId} className="sr-only">
        Product
      </label>
      <div className="relative mb-3">
        <select
          id={selectId}
          value={current.id}
          onChange={(e) => setId(e.target.value)}
          className="h-11 w-full appearance-none rounded-control border border-muted bg-surface pl-3 pr-10 text-[1rem] font-medium text-text transition-colors duration-[var(--dur-micro)] hover:border-text"
        >
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {options
                .filter((o) => o.group === g)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      </div>
      <PriceWatch
        key={current.id}
        data={current.pack.points}
        caption={current.soldByWeight ? `Price per ${current.pack.basis}, sold by weight` : `Price per pack, ${current.pack.basis}`}
        per={current.soldByWeight ? current.pack.basis : "pack"}
      />
      {!current.pack.points.some((p) => p.market !== undefined) && (
        <p className="mt-1 text-[0.8125rem] text-muted">No shelf prices tracked for this product yet, so only what you paid is shown.</p>
      )}
    </div>
  );
}
