"use client";

import { applianceHref } from "@/lib/view/routes";
import { useId, useState } from "react";
import Link from "next/link";
import { formatSGD, plural } from "@/lib/format";
import { Panel } from "@/components/layout/Screen";
import { verdictLabel, type VerdictKind } from "@/components/tag/Verdict";
import { inputCls } from "./fields";

export type CompareItem = {
  id: string;
  title: string;
  model: string;
  landed?: number;
  offerAt?: string;
  capacity?: string;
  width?: number;
  size?: string;
  noise?: number;
  energyTicks?: number;
  energyWords: string;
  warrantyMonths?: number;
  energyCost?: number;
  verdict: VerdictKind;
  low6m?: number;
  note?: string;
};
export type CompareList = { id: string; name: string; items: CompareItem[] };

const YEARS = 5;

type Row = {
  label: string;
  value: (i: CompareItem) => string;
  /** numeric score and which direction is best */
  score?: (i: CompareItem) => number | undefined;
  best?: "low" | "high";
  tag?: string;
};

const ROWS: Row[] = [
  { label: "Landed price today", value: (i) => (i.landed !== undefined ? formatSGD(i.landed) : "No current offer"), score: (i) => i.landed, best: "low", tag: "Lowest price" },
  { label: "Where", value: (i) => i.offerAt ?? "Not available" },
  { label: "Capacity", value: (i) => i.capacity ?? "Not listed" },
  { label: "Size (w x h x d)", value: (i) => i.size ?? "Not listed" },
  { label: "Noise", value: (i) => (i.noise !== undefined ? `${i.noise} dB` : "Not listed"), score: (i) => i.noise, best: "low", tag: "Quietest" },
  { label: "Energy rating (NEA)", value: (i) => i.energyWords, score: (i) => i.energyTicks, best: "high", tag: "Best rating" },
  { label: "Warranty", value: (i) => (i.warrantyMonths ? `${i.warrantyMonths} months` : "Not listed"), score: (i) => i.warrantyMonths, best: "high", tag: "Longest warranty" },
  { label: "Running cost a year", value: (i) => (i.energyCost !== undefined ? formatSGD(i.energyCost) : "Not listed"), score: (i) => i.energyCost, best: "low", tag: "Cheapest to run" },
  {
    label: `Price plus ${YEARS} years running`,
    value: (i) => (i.landed !== undefined && i.energyCost !== undefined ? formatSGD(i.landed + YEARS * i.energyCost) : "Not available"),
    score: (i) => (i.landed !== undefined && i.energyCost !== undefined ? i.landed + YEARS * i.energyCost : undefined),
    best: "low",
    tag: "Best value over time",
  },
  { label: "Buy now check", value: (i) => verdictLabel(i.verdict) },
];

function winners(items: CompareItem[], r: Row): Set<string> {
  if (!r.score || !r.best) return new Set();
  const vals = items.map((i) => ({ id: i.id, v: r.score!(i) })).filter((x): x is { id: string; v: number } => x.v !== undefined);
  if (vals.length < 2) return new Set();
  const target = r.best === "low" ? Math.min(...vals.map((x) => x.v)) : Math.max(...vals.map((x) => x.v));
  const w = vals.filter((x) => x.v === target);
  return w.length === vals.length ? new Set() : new Set(w.map((x) => x.id));
}

export function CompareView({ lists }: { lists: CompareList[] }) {
  const uid = useId();
  const [sel, setSel] = useState(lists[0]?.id);
  const list = lists.find((l) => l.id === sel);

  if (!list) {
    return <Panel flush><div className="px-4 py-6"><p className="font-semibold">No open shortlists</p><p className="mt-1 text-[0.9375rem] text-muted">Add models to a shortlist from an appliance page, then compare them here.</p></div></Panel>;
  }
  const items = list.items;
  const outOfRange = items.length < 2 || items.length > 4;

  return (
    <div>
      <label htmlFor={`${uid}-sl`} className="mb-1 block text-[0.875rem] font-medium text-muted">Shortlist</label>
      <select id={`${uid}-sl`} value={sel} onChange={(e) => setSel(e.target.value)} className={`${inputCls} max-w-md`}>
        {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>

      {outOfRange ? (
        <p role="status" className="mt-5 text-[1rem]">Compare works with 2 to 4 models. This shortlist has {plural(items.length, "model")}; add or remove them from a model&rsquo;s page.</p>
      ) : (
        <>
          <div className="sheet mt-5 overflow-x-auto" tabIndex={0} role="region" aria-label="Comparison table, scrolls sideways on small screens">
            <table className="w-full min-w-[34rem] border-collapse text-left text-[0.9375rem]">
              <caption className="sr-only">{list.name}: specs, price and running cost side by side</caption>
              <thead>
                <tr className="border-b border-hairline align-bottom">
                  <th scope="col" className="sticky left-0 bg-[var(--color-paper-hi)] px-3 py-3 text-[0.875rem] font-medium text-muted">Model</th>
                  {items.map((i) => (
                    <th key={i.id} scope="col" className="px-3 py-3 align-bottom">
                      <Link href={applianceHref(i.id)} className="hit-24 font-semibold underline decoration-accent decoration-2 underline-offset-[0.2em]">{i.title}</Link>
                      <span className="block text-[0.8125rem] font-normal text-muted">{i.model}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {ROWS.map((r) => {
                  const w = winners(items, r);
                  return (
                    <tr key={r.label}>
                      <th scope="row" className="sticky left-0 bg-[var(--color-paper-hi)] px-3 py-2.5 text-[0.875rem] font-medium text-muted">{r.label}</th>
                      {items.map((i) => (
                        <td key={i.id} className="font-num px-3 py-2.5 align-top text-text">
                          {r.value(i)}
                          {w.has(i.id) && <span className="block font-sans text-[0.8125rem] font-semibold text-accent-text">{r.tag}</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2.5 text-[0.8125rem] text-muted">
            Landed price is today&rsquo;s best offer including delivery and installation where stated. Running cost uses rated energy use at the household tariff; the {YEARS}-year line is price plus {YEARS} years of that, nothing else. A label like &ldquo;Lowest price&rdquo; marks the best in that row only.
          </p>
          {items.some((i) => i.note) && (
            <ul className="mt-4 space-y-1 text-[0.9375rem]">
              {items.filter((i) => i.note).map((i) => <li key={i.id}><span className="font-semibold">{i.title}:</span> <span className="text-muted">{i.note}</span></li>)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
