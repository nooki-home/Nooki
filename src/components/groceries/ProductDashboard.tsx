"use client";

import { productHref } from "@/lib/view/routes";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import clsx from "clsx";
import { ArrowDown, ArrowUp, ArrowUpDown, ScanBarcode, Search } from "lucide-react";
import { formatDate, formatSGD, shortDate } from "@/lib/format";
import type { DashData, DashRow, RowLine } from "@/lib/groceries";
import { compareAvgPaid } from "@/lib/view/sort";
import { StarButton } from "./StarButton";
import { secondary } from "./styles";

type SortKey = "purchases" | "last" | "avg" | "name";
type Range = "3m" | "6m" | "all";

const DAY = 86_400_000;

type Computed = {
  row: DashRow;
  count: number;
  last: string;
  avg: number;
};

function compute(row: DashRow, lines: RowLine[]): Computed | undefined {
  if (!lines.length) return undefined;
  const spent = lines.reduce((s, l) => s + l.netCents, 0) / 100;
  const base = lines.reduce((s, l) => s + l.baseQuantity, 0);
  return {
    row,
    count: new Set(lines.map((l) => l.purchaseId)).size,
    last: lines.reduce((d, l) => (l.date > d ? l.date : d), ""),
    avg: (spent / base) * row.per,
  };
}

const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(Math.round(n * 100))}%`;

export function ProductDashboard({ data }: { data: DashData }) {
  const ids = { q: useId(), cat: useId(), store: useId(), range: useId() };
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [store, setStore] = useState("");
  const [range, setRange] = useState<Range>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "purchases", dir: "desc" });

  const storeName = (id: string) => data.stores.find((s) => s.id === id)?.name ?? "Unknown store";
  const filtered = Boolean(query || category || store || range !== "all");

  const items = useMemo(() => {
    const cutoff = range === "all" ? "" : new Date(Date.parse(data.today) - (range === "3m" ? 91 : 183) * DAY).toISOString().slice(0, 10);
    const q = query.trim().toLowerCase();
    const out: Computed[] = [];
    for (const row of data.rows) {
      if (category && row.categoryId !== category) continue;
      if (q && !`${row.name} ${row.category}`.toLowerCase().includes(q)) continue;
      const lines = row.lines.filter((l) => (!cutoff || l.date >= cutoff) && (!store || l.retailerId === store));
      const c = compute(row, lines);
      if (c) out.push(c);
    }
    const dir = sort.dir === "asc" ? 1 : -1;
    const val = (c: Computed): number | string =>
      sort.key === "purchases" ? c.count : sort.key === "last" ? c.last : c.row.name.toLowerCase();
    return out.sort((a, b) => {
      if (sort.key === "avg") return compareAvgPaid({ basis: a.row.basis, avg: a.avg }, { basis: b.row.basis, avg: b.avg }, dir) || b.count - a.count || a.row.name.localeCompare(b.row.name);
      const x = val(a);
      const y = val(b);
      const cmp = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
      return cmp * dir || b.count - a.count || a.row.name.localeCompare(b.row.name);
    });
  }, [data, query, category, store, range, sort]);

  const filterCount = [category, store, range !== "all"].filter(Boolean).length;
  // On a phone the filters stay folded, so the products start on the first screen.
  const filterCls = clsx(!filtersOpen && "max-lg:hidden");

  const reset = () => {
    setQuery("");
    setCategory("");
    setStore("");
    setRange("all");
  };
  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: key === "name" ? "asc" : "desc" }));

  const control = "h-11 w-full rounded-control border border-muted bg-surface px-3 text-[1rem] text-text hover:border-text";

  const COLS: { key?: SortKey; label: string; align?: "right" }[] = [
    { key: "name", label: "Product" },
    { label: "Category" },
    { key: "purchases", label: "Bought", align: "right" },
    { key: "last", label: "Last bought" },
    { key: "avg", label: "Usually paid", align: "right" },
  ];

  return (
    <div>
      <div className="sheet p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
          <div>
            <label htmlFor={ids.q} className="mb-1 block text-[0.875rem] text-muted">Search products</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input id={ids.q} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, brand or category" className={clsx(control, "pl-9")} />
            </div>
          </div>
          <div className="flex items-end gap-2 lg:hidden">
            <div className="min-w-0 flex-1">
              <label htmlFor="sort-select" className="sr-only">Sort by</label>
              <select
                id="sort-select"
                value={`${sort.key}:${sort.dir}`}
                onChange={(e) => { const [key, dir] = e.target.value.split(":"); setSort({ key: key as SortKey, dir: dir as "asc" | "desc" }); }}
                className={control}
              >
                <option value="purchases:desc">Most bought</option>
                <option value="last:desc">Bought most recently</option>
                <option value="avg:desc">Usual price, highest first</option>
                <option value="avg:asc">Usual price, lowest first</option>
                <option value="name:asc">Name, A to Z</option>
              </select>
            </div>
            <button type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((o) => !o)} className={clsx(secondary, "shrink-0")}>
              Filters{filterCount > 0 && ` (${filterCount})`}
            </button>
          </div>
          <div className={filterCls}>
            <label htmlFor={ids.cat} className="mb-1 block text-[0.875rem] text-muted">Category</label>
            <select id={ids.cat} value={category} onChange={(e) => setCategory(e.target.value)} className={control}>
              <option value="">All categories</option>
              {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className={filterCls}>
            <label htmlFor={ids.store} className="mb-1 block text-[0.875rem] text-muted">Store</label>
            <select id={ids.store} value={store} onChange={(e) => setStore(e.target.value)} className={control}>
              <option value="">All stores</option>
              {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className={filterCls}>
            <label htmlFor={ids.range} className="mb-1 block text-[0.875rem] text-muted">Bought in</label>
            <select id={ids.range} value={range} onChange={(e) => setRange(e.target.value as Range)} className={control}>
              <option value="3m">Last 3 months</option>
              <option value="6m">Last 6 months</option>
              <option value="all">All time</option>
            </select>
          </div>
        </div>
        <p className="mt-3 text-[0.875rem] text-muted" role="status" aria-live="polite">
          {items.length} {items.length === 1 ? "product" : "products"}
          {store && <> bought at {storeName(store)}</>}. Prices are what you paid, after discounts.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="sheet mt-4 px-4 py-6">
          <p className="text-[1rem] font-semibold">No products match</p>
          <p className="mt-1 text-[0.9375rem] text-muted">Nothing you bought fits these filters. Clear them to see everything again.</p>
          {filtered && (
            <button type="button" onClick={reset} className="mt-3 inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)]">
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          {/* phone and tablet: rows */}
          <ul className="sheet mt-4 divide-y divide-hairline md:hidden">
            {items.map((c) => (
              <li key={c.row.id} className="flex items-start">
                <Link href={productHref(c.row.id)} className="block min-w-0 flex-1 py-3.5 pl-4 pr-1 hover:bg-surface-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[1.0625rem] font-semibold leading-snug">{c.row.name}</p>
                      <p className="text-[0.875rem] text-muted">{c.row.pack}, {c.row.category}</p>
                    </div>
                    <p className="shrink-0 text-right text-[0.875rem] text-muted">
                      <span className="font-num block text-[1.0625rem] font-semibold text-text">{c.count}×</span>
                      bought
                    </p>
                  </div>
                  {c.row.rising && <p className="mt-1 text-[0.875rem] font-semibold text-warning">Price rising, {pct(c.row.rising.pct)} lately</p>}
                  <p className="mt-1 text-[0.875rem] text-muted">
                    Usually <span className="font-num font-semibold text-text">{formatSGD(c.avg)}</span> per {c.row.basis}, last {shortDate(c.last, data.today)}
                  </p>
                </Link>
                <StarButton productId={c.row.id} name={c.row.name} className="mr-1 mt-2" />
              </li>
            ))}
          </ul>

          {/* iPad and desktop: table (category gets its own column from lg) */}
          <div className="sheet mt-4 hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-[0.9375rem]">
              <caption className="sr-only">Products you have bought, with the prices you paid per unit</caption>
              <thead>
                <tr className="border-b border-hairline">
                  {COLS.map((col) => {
                    const active = col.key && sort.key === col.key;
                    const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
                    return (
                      <th
                        key={col.label}
                        scope="col"
                        aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : col.key ? "none" : undefined}
                        className={clsx("px-3 py-2 text-[0.875rem] font-medium text-muted first:pl-4 last:pr-4", col.align === "right" && "text-right", col.label === "Category" && "hidden lg:table-cell")}
                      >
                        {col.key ? (
                          <button type="button" onClick={() => toggle(col.key!)} className={clsx("inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap hover:text-text", active && "text-text")}>
                            {col.label}
                            <Icon className="size-3.5" aria-hidden />
                          </button>
                        ) : col.label}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {items.map((c) => (
                  <tr key={c.row.id} className="hover:bg-surface-2">
                    <td className="py-1 pl-2 pr-3 align-top">
                      {/* Star and name side by side, so a long name wraps under itself, not under the star. */}
                      <div className="flex items-start gap-1">
                        <StarButton productId={c.row.id} name={c.row.name} className="shrink-0" />
                        <div className="min-w-0 pt-2">
                          <Link href={productHref(c.row.id)} className="hit-24 font-semibold underline decoration-accent decoration-2 underline-offset-[0.2em] hover:decoration-accent-text">
                            {c.row.name}
                          </Link>
                          <span className="block text-[0.8125rem] text-muted">{c.row.pack}<span className="lg:hidden">, {c.row.category}</span></span>
                          {c.row.rising && <span className="block text-[0.8125rem] font-semibold text-warning">Price rising, {pct(c.row.rising.pct)} lately</span>}
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-3 py-3 align-top text-muted lg:table-cell">{c.row.category}</td>
                    <td className="font-num px-3 py-3 text-right align-top">{c.count}</td>
                    <td className="whitespace-nowrap px-3 py-3 align-top">{formatDate(c.last)}</td>
                    <td className="font-num whitespace-nowrap py-3 pl-3 pr-4 text-right align-top">{formatSGD(c.avg)}<span className="block text-[0.8125rem] font-sans text-muted">per {c.row.basis}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function ScanLink({ className }: { className?: string }) {
  return (
    <Link
      href="/groceries/scan"
      className={clsx("inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)]", className)}
    >
      <ScanBarcode className="size-5" aria-hidden />
      Scan a barcode
    </Link>
  );
}
