// Words and numbers for the charts' screen-reader text and tables. Pure, so the summaries are tested.
import { formatSGD } from "./format.ts";

export type SpendSeriesLike = { key: string; label: string };
export type SpendRowLike = { month: string } & Record<string, number | string>;

/** "Dec*" (the month so far) reads as "Dec, so far" for a screen reader and in the table. */
export function monthWords(month: string): string {
  return month.endsWith("*") ? `${month.slice(0, -1)}, so far` : month;
}

/** The month's spending across the groups shown, to the cent. */
export function rowTotal(row: SpendRowLike, series: ReadonlyArray<SpendSeriesLike>): number {
  return Math.round(series.reduce((s, g) => s + Number(row[g.key] ?? 0), 0) * 100) / 100;
}

/** Whole dollars with a thousands comma, for a label over a bar: 1234.5 -> "S$1,235". */
export function sgdWhole(v: number): string {
  return formatSGD(Math.round(v)).replace(/\.00$/, "");
}

/**
 * One sentence that says what the stacked bars show: the span, each month's total, and the highest month.
 * e.g. "Spending by month, Jul to Dec, so far. Jul S$412, Aug S$380, … Highest: Sep, S$455."
 */
export function spendSummary(rows: ReadonlyArray<SpendRowLike>, series: ReadonlyArray<SpendSeriesLike>): string {
  if (!rows.length) return "Spending by month: no spending yet.";
  const totals = rows.map((r) => ({ month: monthWords(r.month), total: rowTotal(r, series) }));
  const top = totals.reduce((a, b) => (b.total > a.total ? b : a));
  const span = totals.length === 1 ? totals[0]!.month : `${totals[0]!.month} to ${totals[totals.length - 1]!.month}`;
  const each = totals.map((t) => `${t.month} ${sgdWhole(t.total)}`).join("; ");
  return `Spending by month, ${span}. ${each}. Highest: ${top.month}, ${sgdWhole(top.total)}. Split by ${series
    .map((s) => s.label)
    .join(", ")}; the table has each amount.`;
}

/**
 * Round axis ticks that cover [min, max]: steps of 1, 2, 2.5 or 5 times a power of ten, at most `maxTicks` of them,
 * e.g. 3.15 to 4.50 -> 3.00, 3.50, 4.00, 4.50 (not 3.15, 3.60, 4.05, 4.50).
 */
export function niceTicks(min: number, max: number, maxTicks = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (max < min) [min, max] = [max, min];
  if (max === min) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  const raw = (max - min) / Math.max(1, maxTicks - 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10, 20]) {
    const step = m * pow;
    const lo = Math.floor(round(min / step)) * step;
    const hi = Math.ceil(round(max / step)) * step;
    const n = Math.round((hi - lo) / step) + 1;
    if (n <= maxTicks) return Array.from({ length: n }, (_, i) => round(lo + i * step));
  }
  return [min, max];
}

/** What the price chart shows, in one sentence for a screen reader. Values are per `per` (e.g. "pack"). */
export function priceSummary(
  points: ReadonlyArray<{ market?: number; paid?: number; high?: number }>,
  per: string,
): string {
  const vals = (k: "market" | "paid" | "high") => points.map((p) => p[k]).filter((v): v is number => v !== undefined);
  const range = (v: number[]) =>
    v.length === 0 ? "" : Math.min(...v) === Math.max(...v) ? formatSGD(v[0]!) : `${formatSGD(Math.min(...v))} to ${formatSGD(Math.max(...v))}`;
  const paid = vals("paid");
  const market = vals("market");
  const parts = ["Price history, per " + per + "."];
  if (paid.length) parts.push(`You paid ${range(paid)} (monthly average).`);
  if (market.length) parts.push(`Lowest shelf price ranged ${range(market)}, latest ${formatSGD(market[market.length - 1]!)}.`);
  return parts.join(" ");
}
