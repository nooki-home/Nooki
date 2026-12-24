"use client";

import { productHref } from "@/lib/view/routes";
import { useId, useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Check, Minus, Plus, Undo2, X } from "lucide-react";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { useWrite, type Store } from "@/components/groceries/useWrite";
import { formatRelative, formatSGD } from "@/lib/format";
import { mergeProduct, newShoppingItem, storedList, suggestionsFor, withQuantity, withStatus } from "@/lib/view/shoppingList";
import {
  compareList,
  itemTitle,
  packLabel,
  searchCatalogue,
  suggestedItems,
  type ListItem,
} from "@/lib/shop";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { BasketCompare } from "@/components/charts/Charts";

const btn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-hairline text-text hover:bg-surface-2 disabled:opacity-40";

export function ShoppingList() {
  const ds = useDataset();
  const { mode } = useAppData();
  const { run, error, note, disabled } = useWrite();
  const stored = useMemo(() => storedList(ds), [ds]);
  // Sample data has no saved list, so it shows the running-low items as a read-only example.
  const preview = mode === "sample" && stored.length === 0;
  const list = useMemo(() => (preview ? suggestedItems(ds) : stored), [preview, ds, stored]);
  const suggestions = preview ? [] : suggestionsFor(ds);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const inputId = useId();

  const open = list.filter((i) => !i.checked);
  const bought = list.filter((i) => i.checked);
  const cmp = useMemo(() => compareList(list, ds), [list, ds]);
  const results = searchCatalogue(query, ds);
  const name = (id: string) => itemTitle({ productId: id } as ListItem, ds);
  const storeName = (id: string) => ds.retailers.find((r) => r.id === id)?.name ?? id;

  const announce = (t: string) => setNotice(t);
  const write = async (fn: (s: Store) => Promise<void>, done: string) => {
    if (await run(fn)) announce(done);
  };
  const saved = (id: string) => ds.shoppingItems?.find((i) => i.id === id);
  const tick = (id: string, status: "open" | "bought", done: string) =>
    write(async (s) => { const item = saved(id); if (item) await s.put("shopping.item", withStatus(item, status, Date.now())); }, done);
  const setQuantity = (id: string, quantity: number) =>
    write(async (s) => { const item = saved(id); if (item) await s.put("shopping.item", withQuantity(item, quantity)); }, "Quantity changed.");
  const remove = (id: string, title: string) => write((s) => s.remove("shopping.item", id), `${title} removed.`);
  const addProduct = (productId: string, source: "manual" | "replenishment", title: string) =>
    write((s) => {
      const now = Date.now();
      return s.put("shopping.item", mergeProduct(ds, productId, now) ?? newShoppingItem({ productId }, source, now));
    }, `Added ${title}.`);

  const fair = !cmp.cheapestComplete && cmp.commonCount > 0;
  const chartRows = (cmp.cheapestComplete ? cmp.stores.filter((s) => s.complete) : fair ? cmp.stores : []).map((s) => ({
    retailer: s.retailerName,
    total: fair ? s.commonTotal : s.total,
    missing: s.missing.length,
  }));
  const oldest = cmp.split.map((l) => l.observedAt).filter(Boolean).sort()[0];

  return (
    <>
      <ScreenHeader title="Shopping list" subline="What to buy, and where it costs least.">
        <dl className="sheet grid grid-cols-3 divide-x divide-hairline">
          {[
            { n: String(open.length), label: open.length === 1 ? "item on the list" : "items on the list", hot: false },
            cmp.cheapestComplete
              ? { n: formatSGD(cmp.cheapestComplete.total), label: `at ${cmp.cheapestComplete.retailerName}, cheapest full basket`, hot: false }
              : fair && cmp.cheapestCommon
                ? { n: formatSGD(cmp.cheapestCommon.commonTotal), label: `at ${cmp.cheapestCommon.retailerName}, for the ${cmp.commonCount} items every store lists`, hot: false }
                : { n: "–", label: "not enough shelf prices to compare", hot: false },
            open.length === 0
              ? { n: "–", label: "add items to compare stores", hot: false }
              : !cmp.cheapestComplete && !fair
                ? { n: "–", label: "no saving to show yet", hot: false }
              : cmp.cheapestComplete
                ? { n: formatSGD(cmp.storeSaving), label: "potential saving vs dearest store", hot: cmp.storeSaving > 0 }
                : { n: formatSGD(cmp.commonSaving), label: "potential saving vs dearest store, same items", hot: cmp.commonSaving > 0 },
          ].map((s) => (
            <div key={s.label} className="px-3 py-3 sm:px-5 sm:py-4">
              <dd className={clsx("font-display block leading-none tracking-[-0.02em]", s.n.length > 5 ? "text-[1.75rem] sm:text-[2.25rem]" : "text-[2.75rem]", s.hot ? "text-accent-text" : "text-text")}>{s.n}</dd>
              <dt className="mt-2 text-[0.875rem] font-medium leading-tight text-muted">{s.label}</dt>
            </div>
          ))}
        </dl>
      </ScreenHeader>

      <ScreenGrid>
        <Section title="Your list">
          <Panel flush>
            <div className="border-b border-hairline p-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = query.trim().slice(0, 200);
                  if (!text) return;
                  void write((s) => s.put("shopping.item", newShoppingItem({ freeText: text }, "manual", Date.now())), `Added "${text}" as written.`);
                  setQuery("");
                }}
              >
                <label htmlFor={inputId} className="block text-[0.875rem] font-medium text-muted">
                  Add an item
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    id={inputId}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search products, or type anything"
                    autoComplete="off"
                    disabled={disabled}
                    className="min-h-11 min-w-0 flex-1 rounded-control border border-hairline bg-surface px-3 text-[1rem] text-text placeholder:text-muted"
                  />
                  <button
                    type="submit"
                    disabled={disabled || !query.trim()}
                    className="min-h-11 shrink-0 rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] disabled:opacity-40"
                  >
                    Add as written
                  </button>
                </div>
              </form>
              {results.length > 0 && (
                <ul aria-label="Matching products" className="mt-2 divide-y divide-hairline border border-hairline">
                  {results.map((r) => (
                    <li key={r.productId}>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          void addProduct(r.productId, "manual", r.title);
                          setQuery("");
                        }}
                        className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-2"
                      >
                        <Plus className="size-4 shrink-0 text-muted" aria-hidden />
                        <span className="min-w-0 flex-1 text-[0.9375rem] font-medium">{r.title}</span>
                        <span className="shrink-0 text-[0.8125rem] text-muted">{r.pack}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p role="status" aria-live="polite" className="mt-2 min-h-5 text-[0.8125rem] text-muted">{note || notice}</p>
              {error && <p role="alert" className="text-[0.875rem] font-semibold">{error}</p>}
            </div>

            {open.length === 0 ? (
              <EmptyNote
                title="Your list is empty"
                body={bought.length ? "Everything is ticked off. Nice." : suggestions.length ? "Add what is running low below, or search above." : "Nothing is running low right now. Search above to add something."}
              />
            ) : (
              <ul className="divide-y divide-hairline">
                {open.map((i) => (
                  <li key={i.id} className="flex items-start gap-3 px-4 py-3">
                    <button
                      type="button"
                      aria-label={`Mark ${itemTitle(i, ds)} as bought`}
                      disabled={disabled}
                      onClick={() => tick(i.id, "bought", `${itemTitle(i, ds)} marked as bought.`)}
                      className={clsx(btn, "mt-0.5")}
                    >
                      <Check className="size-5 text-muted" aria-hidden />
                    </button>
                    <div className="min-w-0 flex-1 py-1">
                      {i.productId ? (
                        <Link href={productHref(i.productId)} className="hit-24-block text-[1rem] font-semibold leading-snug hover:underline">
                          {itemTitle(i, ds)}
                        </Link>
                      ) : (
                        <span className="block text-[1rem] font-semibold leading-snug">{itemTitle(i, ds)}</span>
                      )}
                      <span className="block text-[0.875rem] text-muted">
                        {i.productId ? packLabel(i.productId, ds) : "Free text, not priced"}
                      </span>
                      {i.reason && <span className="mt-0.5 block text-[0.875rem] text-muted">{i.reason}</span>}
                    </div>
                    <div className="flex shrink-0 items-center">
                      <button type="button" aria-label={`Fewer ${itemTitle(i, ds)}`} disabled={disabled || i.quantity <= 1} onClick={() => setQuantity(i.id, i.quantity - 1)} className={btn}>
                        <Minus className="size-4" aria-hidden />
                      </button>
                      <span className="font-num w-7 text-center text-[1rem]" aria-label={`Quantity ${i.quantity}`}>{i.quantity}</span>
                      <button type="button" aria-label={`More ${itemTitle(i, ds)}`} disabled={disabled} onClick={() => setQuantity(i.id, i.quantity + 1)} className={btn}>
                        <Plus className="size-4" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${itemTitle(i, ds)} from the list`}
                        disabled={disabled}
                        onClick={() => remove(i.id, itemTitle(i, ds))}
                        className={clsx(btn, "ml-1 border-transparent")}
                      >
                        <X className="size-5 text-muted" aria-hidden />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {bought.length > 0 && (
              <div className="border-t border-hairline">
                <p className="px-4 pt-3 text-[0.875rem] font-medium text-muted">Bought ({bought.length})</p>
                <ul className="divide-y divide-hairline">
                  {bought.map((i) => (
                    <li key={i.id} className="flex items-center gap-3 px-4 py-2">
                      <span className="min-w-0 flex-1 text-[0.9375rem] text-muted line-through">{itemTitle(i, ds)}</span>
                      <button type="button" aria-label={`Put ${itemTitle(i, ds)} back on the list`} disabled={disabled} onClick={() => tick(i.id, "open", `${itemTitle(i, ds)} put back on the list.`)} className={btn}>
                        <Undo2 className="size-4" aria-hidden />
                      </button>
                      <button type="button" aria-label={`Remove ${itemTitle(i, ds)} from the list`} disabled={disabled} onClick={() => remove(i.id, itemTitle(i, ds))} className={clsx(btn, "border-transparent")}>
                        <X className="size-5 text-muted" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {suggestions.length > 0 && (
              <div className="border-t border-hairline">
                <p className="px-4 pt-3 text-[0.875rem] font-medium text-muted">Running low ({suggestions.length})</p>
                <ul className="divide-y divide-hairline">
                  {suggestions.map((i) => (
                    <li key={i.id} className="flex items-center gap-3 px-4 py-2">
                      <button type="button" aria-label={`Add ${itemTitle(i, ds)} to the list`} disabled={disabled} onClick={() => addProduct(i.productId!, "replenishment", itemTitle(i, ds))} className={btn}>
                        <Plus className="size-4" aria-hidden />
                      </button>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.9375rem] font-medium">{itemTitle(i, ds)}</span>
                        <span className="block text-[0.875rem] text-muted">{i.reason}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
        </Section>

        <Section title="Where to buy" className="mt-9">
          {cmp.comparableCount === 0 ? (
            <Panel flush>
              <EmptyNote title="Nothing to compare yet" body="Add products from the catalogue and Nooki will price the list at each store." />
            </Panel>
          ) : cmp.stores.length === 0 ? (
            <Panel flush>
              <EmptyNote title="No store prices yet" body="Save a store link on a product and star it; prices appear after the nightly check." />
            </Panel>
          ) : (
            <Panel>
              {cmp.cheapestComplete ? (
                <p className="mb-3 text-[1rem]">
                  <span className="font-semibold">{cmp.cheapestComplete.retailerName}</span> is the cheapest store that lists everything:{" "}
                  <span className="font-num">{formatSGD(cmp.cheapestComplete.total)}</span>
                  {cmp.storeSaving > 0 && cmp.dearestComplete && (
                    <>
                      , <span className="font-num">{formatSGD(cmp.storeSaving)}</span> less than {cmp.dearestComplete.retailerName} (potential saving).
                    </>
                  )}
                  {cmp.storeSaving <= 0 && "."}
                </p>
              ) : (
                <p className="mb-3 text-[1rem]">
                  No single store lists everything at a current price, so the chart compares the {cmp.commonCount} items every store lists
                  {cmp.cheapestCommon && cmp.dearestCommon && cmp.commonSaving > 0 && (
                    <>
                      : <span className="font-semibold">{cmp.cheapestCommon.retailerName}</span> is cheapest,{" "}
                      <span className="font-num">{formatSGD(cmp.commonSaving)}</span> less than {cmp.dearestCommon.retailerName} (potential saving)
                    </>
                  )}
                  .
                </p>
              )}

              {chartRows.length > 0 && <BasketCompare data={chartRows} />}

              <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                {cmp.stores.map((s) => (
                  <li key={s.retailerId} className="py-2 text-[0.9375rem]">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-semibold">{s.retailerName}</span>
                      <span className="font-num">{s.pricedCount > 0 ? formatSGD(s.total) : "n/a"}</span>
                    </div>
                    <p className="text-[0.875rem] text-muted">
                      {s.complete
                        ? "Lists every item"
                        : `Missing ${s.missing.length} of ${cmp.comparableCount}: ${s.missing.map(name).join(", ")}`}
                    </p>
                  </li>
                ))}
              </ul>

              <h3 className="mt-5 text-[1.25rem] leading-tight">Split the shop</h3>
              <ul className="mt-2 divide-y divide-hairline">
                {cmp.split.map((l) => (
                  <li key={l.productId} className="flex items-start gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.9375rem] font-semibold leading-snug">
                        {name(l.productId)}
                        {l.quantity > 1 && <span className="font-num font-normal text-muted"> × {l.quantity}</span>}
                      </span>
                      <span className="block text-[0.8125rem] text-muted">
                        {storeName(l.retailerId)}, shelf price seen {l.observedAt ? formatRelative(l.observedAt, ds.now) : "date unknown"}
                        {l.note ? `, ${l.note}` : ""}
                      </span>
                    </span>
                    <span className="font-num shrink-0 text-[0.9375rem]">{formatSGD(l.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              {cmp.unpriced.length > 0 && (
                <p className="mt-2 text-[0.875rem] text-muted">No current price at any store for {cmp.unpriced.map(name).join(", ")}.</p>
              )}
              {cmp.splitTotal != null && (
                <p className="mt-3 text-[1rem]">
                  Buying each item at its cheapest store comes to <span className="font-num font-semibold">{formatSGD(cmp.splitTotal)}</span>
                  {cmp.cheapestComplete && cmp.unpriced.length === 0 && (
                    <>
                      {cmp.splitSaving > 0 ? (
                        <>
                          , <span className="font-num text-accent-text">{formatSGD(cmp.splitSaving)}</span> less than{" "}
                          <span className="font-num">{formatSGD(cmp.cheapestComplete.total)}</span> at {cmp.cheapestComplete.retailerName} alone. That is a potential saving; it needs{" "}
                          {new Set(cmp.split.map((l) => l.retailerId)).size} stops.
                        </>
                      ) : (
                        <>, no better than {cmp.cheapestComplete.retailerName} alone.</>
                      )}
                    </>
                  )}
                  {!(cmp.cheapestComplete && cmp.unpriced.length === 0) && "."}
                </p>
              )}
              <p className="mt-2 text-[0.8125rem] text-muted">
                Shelf prices from store websites or entered by you, after current offers{oldest ? `, oldest seen ${formatRelative(oldest, ds.now)}` : ""}. Not what you paid.
                {cmp.freeTextCount > 0 && ` ${cmp.freeTextCount} free-text ${cmp.freeTextCount === 1 ? "item is" : "items are"} not priced.`}
              </p>
            </Panel>
          )}
        </Section>
      </ScreenGrid>
    </>
  );
}
