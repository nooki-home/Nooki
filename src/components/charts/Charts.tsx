"use client";

import { useId, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { monthWords, niceTicks, priceSummary, rowTotal, sgdWhole, spendSummary } from "@/lib/chartText";

/*
 * Chart rules (DESIGN.md): one series argues in cobalt, the others are navy
 * tints or lighter cobalt; 1px gridlines, few of them; series named in words
 * beside the marks, never by colour alone; every chart has a text equivalent.
 */

const mono = "var(--font-outlier)";
const axis = { fontSize: 12, fill: "var(--chart-axis)", fontFamily: mono };
const tooltipStyle = {
  background: "var(--color-sheet)",
  border: "1px solid var(--color-rule)",
  borderRadius: 10,
  color: "var(--color-ink)",
  fontSize: 13,
  fontFamily: mono,
};
const sgd2 = (v: number) => `S$${v.toFixed(2)}`;

/* ---------- Spending by category per month ---------- */

export type SpendSeries = { key: string; label: string; color: string };
export type SpendRow = { month: string } & Record<string, number | string>;

/**
 * Stacked bars, one per month, each group a step of the navy-to-cobalt ramp (every step at least 3:1 on the card),
 * 2px card-coloured gaps between segments, and the month's total printed over its bar. Screen readers get one
 * sentence and a table with every amount; the same table opens on screen with "Show as table".
 */
export function SpendByMonth({ data, series: all }: { data: SpendRow[]; series: SpendSeries[] }) {
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const last = data[data.length - 1];
  // A group with no spending in any month shown has no bar to explain, so it gets no legend row ("Bags & fees S$0").
  const series = all.filter((s) => data.some((row) => Number(row[s.key] ?? 0) > 0));
  const rows: (SpendRow & { __total: number })[] = data.map((row) => ({ ...row, __total: rowTotal(row, series) }));
  const topSeries = (row: SpendRow) => series.findLastIndex((s) => Number(row[s.key] ?? 0) > 0);
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div role="img" aria-label={spendSummary(data, series)} className="h-56 lg:h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 22, right: 0, left: 0, bottom: 0 }} barCategoryGap="28%" accessibilityLayer={false}>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tick={axis} />
              <YAxis tickLine={false} axisLine={false} tick={axis} tickFormatter={sgdWhole} width={56} tickCount={4} />
              <Tooltip cursor={{ fill: "var(--color-sheet-2)" }} contentStyle={tooltipStyle} formatter={(v) => sgd2(Number(v))} />
              {series.map((s, si) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  stackId="spend"
                  fill={s.color}
                  stroke="var(--color-sheet)"
                  strokeWidth={2}
                  maxBarSize={28}
                  isAnimationActive={false}
                >
                  {/* The month's total, printed once over the topmost segment that has spending. */}
                  <LabelList
                    dataKey="__total"
                    content={(props) => {
                      const { x, y, width, index } = props as { x?: number | string; y?: number | string; width?: number | string; index?: number };
                      const row = index === undefined ? undefined : rows[index];
                      if (!row || topSeries(row) !== si) return null;
                      return (
                        <text
                          x={Number(x) + Number(width) / 2}
                          y={Number(y) - 6}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={600}
                          fontFamily={mono}
                          fill="var(--color-ink)"
                        >
                          {sgdWhole(row.__total)}
                        </text>
                      );
                    }}
                  />
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
        {/* Direct labels for the latest month, top segment first, so colour is never the only cue. */}
        <div aria-hidden className="text-[0.8125rem] sm:flex sm:flex-col sm:justify-end sm:pb-7">
          {last && <p className="mb-1.5 text-muted">{monthWords(String(last.month))}</p>}
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-1">
            {[...series].reverse().map((s) => (
              <li key={s.key} className="flex min-w-0 items-center gap-2">
                <span className="size-3 shrink-0 rounded-[3px]" style={{ background: s.color }} />
                <span className="min-w-0 text-muted">
                  {s.label}{" "}
                  <span className="font-num whitespace-nowrap font-medium text-text">{last ? sgdWhole(Number(last[s.key] ?? 0)) : ""}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <button
        type="button"
        aria-expanded={showTable}
        aria-controls={tableId}
        onClick={() => setShowTable((v) => !v)}
        className="-ml-1 mt-1 inline-flex min-h-11 items-center px-1 text-[0.9375rem] font-medium text-accent-text underline-offset-[0.2em] hover:underline"
      >
        {showTable ? "Hide table" : "Show as table"}
      </button>
      {/* Always in the page for screen readers; shown on screen when asked for. */}
      <div id={tableId} className={showTable ? "mt-1 overflow-x-auto" : "sr-only"}>
        <table className="w-full min-w-[22rem] border-collapse text-left text-[0.875rem]">
          <caption className="sr-only">Spending by month, by group</caption>
          <thead>
            <tr className="border-b border-hairline text-muted">
              <th scope="col" className="py-1.5 pr-3 font-medium">Month</th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">Total</th>
              {series.map((s) => (
                <th key={s.key} scope="col" className="py-1.5 pl-3 text-right font-medium">{s.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((r) => (
              <tr key={String(r.month)}>
                <th scope="row" className="py-1.5 pr-3 font-medium text-text">{monthWords(String(r.month))}</th>
                <td className="font-num py-1.5 pr-3 text-right font-semibold text-text">{sgd2(r.__total)}</td>
                {series.map((s) => (
                  <td key={s.key} className="font-num py-1.5 pl-3 text-right text-text">{sgd2(Number(r[s.key] ?? 0))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------- Same basket at each retailer ---------- */

export type BasketRow = { retailer: string; total: number; missing: number };

export function BasketCompare({ data }: { data: BasketRow[] }) {
  const sorted = [...data].sort((a, b) => a.total - b.total);
  const cheapest = sorted[0]?.retailer;
  const min = Math.floor((sorted[0]?.total ?? 0) * 0.9);
  return (
    <div style={{ height: sorted.length * 34 + 8 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={sorted} layout="vertical" margin={{ top: 0, right: 72, left: 0, bottom: 0 }} barCategoryGap={8}>
          <XAxis type="number" hide domain={[0, "dataMax"]} />
          <YAxis
            type="category"
            dataKey="retailer"
            tickLine={false}
            axisLine={false}
            width={100}
            tick={{ fontSize: 14, fill: "var(--color-ink)" }}
          />
          <Bar dataKey="total" maxBarSize={20} radius={[0, 2, 2, 0]} isAnimationActive={false}>
            {sorted.map((r) => (
              <Cell key={r.retailer} fill={r.retailer === cheapest ? "var(--color-accent)" : "var(--chart-ink-4)"} />
            ))}
            <LabelList
              dataKey="total"
              position="right"
              formatter={(v) => sgd2(Number(v))}
              style={{ fontSize: 13, fill: "var(--color-ink)", fontFamily: mono }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <span className="sr-only">Lowest basket total starts near {sgdWhole(min)}</span>
    </div>
  );
}

/* ---------- Price history ---------- */

const ROWS: { key: "paid" | "market" | "high"; at: "paidAt" | "marketAt" | "highAt"; label: string; color: string }[] = [
  { key: "paid", at: "paidAt", label: "You paid, month average", color: "var(--chart-peri-1)" },
  { key: "market", at: "marketAt", label: "Lowest shelf price", color: "var(--chart-peri-2)" },
  { key: "high", at: "highAt", label: "Highest shelf price", color: "var(--chart-peri-3)" },
];

function PriceTip({ active, payload, per }: { active?: boolean; payload?: { payload: PricePoint }[]; per: string }) {
  const d = payload?.[0]?.payload;
  if (!active || !d) return null;
  const when =
    d.paid !== undefined && d.market === undefined
      ? new Date(d.t).toLocaleDateString("en-SG", { month: "long", year: "numeric", timeZone: "Asia/Singapore" })
      : `Week of ${new Date(d.t).toLocaleDateString("en-SG", { day: "numeric", month: "short", timeZone: "Asia/Singapore" }).replace("Sept", "Sep")}`;
  return (
    <div className="min-w-56 rounded-control border border-border bg-surface px-3 py-2.5 text-[0.8125rem] shadow-float">
      <p className="mb-1.5 font-medium text-text">{when}</p>
      <ul className="space-y-1.5">
        {ROWS.filter((r) => d[r.key] !== undefined).map((r) => (
          <li key={r.key} className="flex items-start gap-2">
            <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: r.color }} />
            <span className="flex-1">
              <span className="text-muted">{r.label}</span>
              <span className="block font-medium text-text">
                <span className="font-num">{sgd2(d[r.key]!)}</span> per {per}
                {d[r.at] && <span className="font-normal text-muted"> at {d[r.at]}</span>}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type PricePoint = {
  t: number;
  label: string;
  /** Lowest shelf price in the period, and the store that had it. */
  market?: number;
  marketAt?: string;
  /** Highest shelf price in the period, and the store that had it. */
  high?: number;
  highAt?: string;
  /** Average paid that month, and the stores bought from. */
  paid?: number;
  paidAt?: string;
};

/** First of each month (Singapore time) inside the data's span. */
function monthTicks(data: PricePoint[]) {
  if (!data.length) return [];
  const SG = 8 * 3_600_000;
  const min = data[0].t;
  const max = data[data.length - 1].t;
  const start = new Date(min + SG);
  const out: number[] = [];
  for (let y = start.getUTCFullYear(), m = start.getUTCMonth() + 1; ; m++) {
    const t = Date.UTC(y, m, 1) - SG;
    if (t > max) break;
    out.push(t);
  }
  return out;
}

/**
 * One product's price over time in periwinkle shades: what you paid (monthly
 * average, deepest), the lowest and highest shelf price (weekly), and today's
 * lowest price marked at the end.
 */
export function PriceWatch({
  data,
  caption,
  per,
}: {
  data: PricePoint[];
  /** Axis title, e.g. "Price per pack, 12 × 330 ml cans". */
  caption: string;
  /** Tooltip suffix, e.g. "pack" or "100 g". */
  per: string;
}) {
  const lastMarket = [...data].reverse().find((p) => p.market !== undefined);
  const values = data.flatMap((p) => [p.market, p.high, p.paid]).filter((v): v is number => v !== undefined);
  const yTicks = niceTicks(Math.min(...values), Math.max(...values));
  return (
    <div className="flex flex-1 flex-col">
      <p className="mb-1 text-[0.8125rem] text-muted">{caption}</p>
      <div role="img" aria-label={priceSummary(data, per)} className="h-60 lg:h-72">
        <ResponsiveContainer width="100%" height="100%">
          {/* The "today" label sits above and left of its dot, so the plot can run to the right edge on a phone. */}
          <ComposedChart data={data} margin={{ top: 24, right: 12, left: 0, bottom: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickLine={false}
              axisLine={false}
              tick={axis}
              ticks={monthTicks(data)}
              tickFormatter={(t: number) => new Date(t).toLocaleDateString("en-SG", { month: "short", timeZone: "Asia/Singapore" }).replace("Sept", "Sep")}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tick={axis}
              width={56}
              ticks={yTicks}
              domain={yTicks.length ? [yTicks[0]!, yTicks[yTicks.length - 1]!] : ["auto", "auto"]}
              interval={0}
              tickFormatter={sgd2}
            />
            <Tooltip
              content={<PriceTip per={per} />}
              cursor={{ stroke: "var(--color-rule)", strokeWidth: 1 }}
              wrapperStyle={{ outline: "none", zIndex: 5 }}
            />
            <Line
              dataKey="high"
              name="Highest shelf price"
              type="linear"
              stroke="var(--chart-peri-3)"
              strokeWidth={2}
              dot={{ r: 2.5, fill: "var(--chart-peri-3)", stroke: "none" }}
              connectNulls
              isAnimationActive={false}
            />
            <Line
              dataKey="market"
              name="Lowest shelf price"
              type="linear"
              stroke="var(--chart-peri-2)"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              dot={{ r: 2.5, fill: "var(--chart-peri-2)", stroke: "none" }}
              activeDot={{ r: 4, fill: "var(--chart-peri-2)", stroke: "var(--color-sheet)", strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
            />
            <Line
              dataKey="paid"
              name="You paid (monthly average)"
              type="linear"
              stroke="var(--chart-peri-1)"
              strokeWidth={2.5}
              dot={{ r: 3.5, fill: "var(--chart-peri-1)", stroke: "var(--color-sheet)", strokeWidth: 1.5 }}
              activeDot={{ r: 5, fill: "var(--chart-peri-1)", stroke: "var(--color-sheet)", strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
            />
            {lastMarket?.market !== undefined && (
              <ReferenceDot
                x={lastMarket.t}
                y={lastMarket.market}
                r={5}
                fill="var(--chart-peri-2)"
                stroke="var(--color-sheet)"
                strokeWidth={2}
                label={({ viewBox }: { viewBox?: { x?: number; y?: number } }) => (
                  <text
                    x={(viewBox?.x ?? 0) - 2}
                    y={(viewBox?.y ?? 0) - 10}
                    textAnchor="end"
                    fontSize={12}
                    fontWeight={600}
                    fontFamily={mono}
                    fill="var(--accent-text)"
                    stroke="var(--color-sheet)"
                    strokeWidth={4}
                    paintOrder="stroke"
                  >
                    {`today ${sgd2(lastMarket.market!)}`}
                  </text>
                )}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
