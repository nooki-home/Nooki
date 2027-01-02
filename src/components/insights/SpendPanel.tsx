"use client";

import { useState } from "react";
import clsx from "clsx";
import { SpendByMonth } from "@/components/charts/Charts";
import { Panel } from "@/components/layout/Screen";

type Row = { month: string } & Record<string, number | string>;
type Series = { key: string; label: string; color: string };

/** Period toggle (3 or 6 months) over the same grouped spend chart Home uses. Appliances are one-off purchases, listed apart. */
export function SpendPanel({
  rows,
  series,
  appliances,
  summary,
}: {
  rows: Row[];
  series: Series[];
  /** One entry per month with appliance purchases, newest last. `idx` is the row index it belongs to. */
  appliances: { idx: number; label: string; amount: string }[];
  summary: React.ReactNode;
}) {
  const [n, setN] = useState<3 | 6>(6);
  const shown = rows.slice(-n);
  const firstIdx = rows.length - shown.length;
  const apps = appliances.filter((a) => a.idx >= firstIdx);

  return (
    <Panel>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 basis-56 text-[1rem]">{summary}</p>
        <div role="group" aria-label="Period" className="flex rounded-control border border-hairline">
          {([3, 6] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={n === v}
              onClick={() => setN(v)}
              className={clsx(
                "min-h-11 min-w-14 px-3 text-[0.9375rem] font-medium first:rounded-l-[calc(var(--radius-sm)_-_1px)] last:rounded-r-[calc(var(--radius-sm)_-_1px)]",
                n === v ? "bg-accent text-accent-contrast" : "text-text hover:bg-surface-2",
              )}
            >
              {v} months
            </button>
          ))}
        </div>
      </div>
      <SpendByMonth data={shown} series={series} />
      <p className="mt-2 text-[0.8125rem] text-muted">* month so far. Groceries and household only.</p>
      <div className="mt-3 border-t border-hairline pt-3">
        <h3 className="text-[1rem]">Appliances, one-off purchases</h3>
        {apps.length > 0 ? (
          <ul className="mt-1 text-[0.9375rem]">
            {apps.map((a) => (
              <li key={a.label} className="flex justify-between gap-3 py-0.5">
                <span className="text-muted">{a.label}</span>
                <span className="font-num text-text">{a.amount}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[0.9375rem] text-muted">None in the last {n} months.</p>
        )}
      </div>
    </Panel>
  );
}
