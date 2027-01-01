"use client";

import { productHref } from "@/lib/view/routes";
import { useId, useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Check, Minus, Plus, Undo2, X } from "lucide-react";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { useWrite, type Store } from "@/components/groceries/useWrite";
import { formatRelative, formatSGD } from "@/lib/format";
import { addToList, isRunningOut, reopen, snoozeItem, storedList, suggestionsFor, withQuantity, withStatus } from "@/lib/view/shoppingList";
import {
  compareList,
  groupByAisle,
  itemTitle,
  packLabel,
  parseEntries,
  searchCatalogue,
  suggestedItems,
  type ListItem,
} from "@/lib/shop";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { BasketCompare } from "@/components/charts/Charts";
import { primary, secondary } from "@/components/groceries/styles";
import { useShoppingMode } from "./useShoppingMode";

const btn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-hairline text-text hover:bg-surface-2 disabled:opacity-40";
const plainBtn = "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40";
const textBtn = "inline-flex min-h-11 items-center text-[0.875rem] font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em] disabled:opacity-40";

export function ShoppingList() {
  const ds = useDataset();
  const { mode } = useAppData();
  const { run, error, note, disabled } = useWrite();
  const stored = useMemo(() => storedList(ds), [ds]);
  // Sample data has no saved list, so it shows the running-low items as a read-only example.
  const preview = mode === "sample" && stored.length === 0;
  const list = useMemo(() => (preview ? suggestedItems(ds).filter((i) => isRunningOut(ds, i.dueOn)) : stored), [preview, ds, stored]);
  const suggestions = suggestionsFor(ds);
  const runningLow = preview ? [] : suggestions.filter((i) => isRunningOut(ds, i.dueOn));
  const comingUp = suggestions.filter((i) => !isRunningOut(ds, i.dueOn));
  const [shopping, setShopping] = useShoppingMode();
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const inputId = useId();

  const open = list.filter((i) => !i.checked);
  const bought = list.filter((i) => i.checked);
  const cmp = useMemo(() => compareList(list, ds), [list, ds]);
  const aisles = groupByAisle(open, ds);
  const results = searchCatalogue(query, ds);
  const entries = parseEntries(query, ds);
  const name = (id: string) => itemTitle({ productId: id } as ListItem, ds);
  const storeName = (id: string) => ds.retailers.find((r) => r.id === id)?.name ?? id;

  const announce = (t: string) => setNotice(t);
  const write = async (fn: (s: Store) => Promise<void>, done: string) => {
    if (await run(fn)) announce(done);
  };
  const saved = (id: string) => ds.shoppingItems?.find((i) => i.id === id);
  const tick = (id: string, status: "open" | "bought", done: string) =>
    write(async (s) => { const item = saved(id); if (item) await s.put("shopping.item", status === "open" ? reopen(s.dataset(), item, Date.now()) : withStatus(item, status, Date.now())); }, done);
  const setQuantity = (id: string, quantity: number) =>
    write(async (s) => { const item = saved(id); if (item) await s.put("shopping.item", withQuantity(item, quantity)); }, "Quantity changed.");
  // A removal can be taken back: the removed item is kept until the next removal or undo.
  const [removed, setRemoved] = useState<{ item: NonNullable<ReturnType<typeof saved>>; title: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const remove = async (id: string, title: string) => {
    const item = saved(id);
    setAsking(null);
    if (await run((s) => s.remove("shopping.item", id))) {
      announce(`${title} removed.`);
      if (item) setRemoved({ item, title });
    }
  };
  const undoRemove = () => {
    if (!removed) return;
    const { item, title } = removed;
    setRemoved(null);
    void write((s) => s.put("shopping.item", withQuantity(item, item.quantity)), `${title} is back on the list.`);
  };
  // Each add reads the list as it is now, so adding the same thing twice raises its quantity.
  const addAll = (what: ReadonlyArray<{ productId: string } | { freeText: string }>, source: "manual" | "replenishment", done: string) =>
    write(async (s) => {
      for (const w of what) await s.put("shopping.item", addToList(s.dataset(), "productId" in w ? { productId: w.productId } : { freeText: w.freeText }, source, Date.now()));
    }, done);
  const addProduct = (productId: string, source: "manual" | "replenishment", title: string) => addAll([{ productId }], source, `Added ${title}.`);
  const addTyped = () => {
    if (!entries.length) return;
    void addAll(entries, "manual", `Added ${entries.map((e) => e.title).join(", ")}.`);
    setQuery("");
  };
  const addAsWritten = () => {
    const text = query.trim().slice(0, 200);
    void addAll([{ freeText: text }], "manual", `Added "${text}" as written.`);
    setQuery("");
  };
  const snooze = (productId: string, title: string) =>
    write((s) => s.put("shopping.item", snoozeItem(s.dataset(), productId, Date.now())), `${title} hidden for now.`);
  const clearBought = () => write(async (s) => { for (const i of bought) await s.remove("shopping.item", i.id); }, "Bought items cleared.");

  const suggestionRows = (items: ListItem[]) => (
    <ul className="divide-y divide-hairline">
      {items.map((i) => (
        <li key={i.id} className="flex items-start gap-3 px-4 py-2">
          <button type="button" aria-label={`Add ${itemTitle(i, ds)} to the list`} disabled={disabled} onClick={() => addProduct(i.productId!, "replenishment", itemTitle(i, ds))} className={btn}>
            <Plus className="size-4" aria-hidden />
          </button>
          <span className="min-w-0 flex-1">
            <span className="block text-[0.9375rem] font-medium">{itemTitle(i, ds)}</span>
            <span className="block text-[0.8125rem] text-muted">{i.reason}</span>
            <button type="button" aria-label={`Still have plenty of ${itemTitle(i, ds)}`} disabled={disabled} onClick={() => snooze(i.productId!, itemTitle(i, ds))} className={textBtn}>
              Still have plenty
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
  const boughtRows = (
    <ul className="divide-y divide-hairline">
      {bought.map((i) => (
        <li key={i.id} className="flex items-center gap-3 px-4 py-2">
          <span className="min-w-0 flex-1 text-[0.9375rem] text-muted">
            <span className="line-through">{itemTitle(i, ds)}</span>
            {i.boughtFrom && <span className="block text-[0.8125rem]">On your {i.boughtFrom} receipt</span>}
          </span>
          <button type="button" aria-label={`Put ${itemTitle(i, ds)} back on the list`} disabled={disabled} onClick={() => tick(i.id, "open", `${itemTitle(i, ds)} put back on the list.`)} className={btn}>
            <Undo2 className="size-4" aria-hidden />
          </button>
          {!shopping && (
            <button type="button" aria-label={`Remove ${itemTitle(i, ds)} from the list`} disabled={disabled} onClick={() => remove(i.id, itemTitle(i, ds))} className={plainBtn}>
              <X className="size-5" aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );

  // Comparing whole stores on one or two shared items misleads, so it needs at least half the list.
  const fair = !cmp.cheapestComplete && cmp.commonCount > 0 && cmp.commonCount * 2 >= cmp.comparableCount;
  const pricedSomewhere = cmp.comparableCount - cmp.unpriced.length;
  const nowhere = new Set(cmp.unpriced);
  const stores = [...cmp.stores].sort((a, b) => b.pricedCount - a.pricedCount || a.total - b.total);
  const chartRows = (cmp.cheapestComplete ? cmp.stores.filter((s) => s.complete) : fair ? cmp.stores : []).map((s) => ({
    retailer: s.retailerName,
    total: fair ? s.commonTotal : s.total,
    missing: s.missing.length,
  }));
  const oldest = cmp.split.map((l) => l.observedAt).filter(Boolean).sort()[0];

  if (shopping) {
    return (
      <>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h1 className="text-[1.75rem] leading-tight">{open.length === 0 ? "All done" : `${open.length} left to buy`}</h1>
          <button type="button" onClick={() => setShopping(false)} className={secondary}>Finish</button>
        </div>
        <p role="status" aria-live="polite" className="sr-only">{notice}</p>
        {note && <p className="mb-2 text-[0.8125rem] text-muted">{note}</p>}
        {error && <p role="alert" className="mb-2 text-[0.875rem] font-semibold">{error}</p>}
        <Panel flush>
          {open.length === 0 && <EmptyNote title="Everything is ticked off" body="Add the receipt when you have it, so Nooki learns what you paid." action={{ href: "/capture", label: "Add a receipt" }} />}
          {aisles.map((g) => (
            <section key={g.id} aria-label={g.name} className="border-b border-hairline last:border-b-0">
              <h2 className="bg-surface-2 px-4 py-1.5 !font-sans text-[0.875rem] !font-medium !tracking-normal !text-muted">{g.name}</h2>
              <ul className="divide-y divide-hairline">
                {g.items.map((i) => (
                  <li key={i.id}>
                    <button
                      type="button"
                      aria-label={`Mark ${itemTitle(i, ds)} as bought`}
                      disabled={disabled}
                      onClick={() => tick(i.id, "bought", `${itemTitle(i, ds)} marked as bought.`)}
                      className="flex min-h-16 w-full items-center gap-4 px-4 py-2 text-left hover:bg-surface-2 disabled:opacity-60"
                    >
                      <span className="size-7 shrink-0 rounded-control border-2 border-muted" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1.125rem] font-semibold leading-snug">{itemTitle(i, ds)}</span>
                        {i.productId && <span className="block text-[0.875rem] text-muted">{packLabel(i.productId, ds)}</span>}
                      </span>
                      {i.quantity > 1 && <span className="font-num shrink-0 text-[1.25rem] font-semibold">× {i.quantity}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Panel>
        {bought.length > 0 && (
          <section className="mt-6">
            <h2 className="mb-2 text-[1.25rem]">Bought ({bought.length})</h2>
            <Panel flush>{boughtRows}</Panel>
          </section>
        )}
      </>
    );
  }

  const saving = cmp.cheapestComplete ? cmp.storeSaving : cmp.commonSaving;
  const tiles = [
    { n: String(open.length), label: open.length === 1 ? "item to buy" : "items to buy", hot: false },
    ...(cmp.cheapestComplete
      ? [{ n: formatSGD(cmp.cheapestComplete.total), label: `for everything at ${cmp.cheapestComplete.retailerName}`, hot: false }]
      : fair && cmp.cheapestCommon
        ? [{ n: formatSGD(cmp.cheapestCommon.commonTotal), label: `at ${cmp.cheapestCommon.retailerName}, for ${cmp.commonCount} of ${cmp.comparableCount} items`, hot: false }]
        : [{ n: open.length ? `${pricedSomewhere} of ${open.length}` : "–", label: open.length ? "have a store price" : "add items to compare stores", hot: false }]),
    ...((cmp.cheapestComplete || fair) && saving > 0 ? [{ n: formatSGD(saving), label: "less than the dearest store", hot: true }] : []),
  ];

  return (
    <>
      <ScreenHeader wide title="Shopping list" subline="What to buy, and where it costs least.">
        <dl className={clsx("sheet grid divide-x divide-hairline", tiles.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
          {tiles.map((s) => (
            <div key={s.label} className="px-3 py-3 sm:px-5 sm:py-4">
              <dd className={clsx("font-display block leading-none tracking-[-0.02em]", s.n.startsWith("S$") ? "text-[1.5rem] sm:text-[2.25rem]" : s.n.length > 6 ? "text-[2rem]" : "text-[2.75rem]", s.hot ? "text-positive" : "text-text")}>{s.n}</dd>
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
                  addTyped();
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
                    placeholder="Milk, eggs, bread"
                    autoComplete="off"
                    disabled={disabled}
                    className="min-h-11 min-w-0 flex-1 rounded-control border border-hairline bg-surface px-3 text-[1rem] text-text placeholder:text-muted"
                  />
                  <button
                    type="submit"
                    disabled={disabled || !entries.length}
                    className="min-h-11 shrink-0 rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)] disabled:opacity-40"
                  >
                    {entries.length > 1 ? `Add ${entries.length}` : "Add"}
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
              {query.trim() && (entries.length > 1 || entries.some((e) => "productId" in e)) && (
                <button type="button" disabled={disabled} onClick={addAsWritten} className={textBtn}>
                  Add &ldquo;{query.trim()}&rdquo; as written
                </button>
              )}
              <p role="status" aria-live="polite" className="mt-2 flex min-h-5 flex-wrap items-center gap-x-2 text-[0.8125rem] text-muted">
                {note || notice}
                {removed && !note && (
                  <button type="button" onClick={undoRemove} disabled={disabled} className="min-h-11 font-semibold text-accent-text hover:underline">
                    Undo
                  </button>
                )}
              </p>
              {error && <p role="alert" className="text-[0.875rem] font-semibold">{error}</p>}
            </div>

            {open.length === 0 ? (
              <EmptyNote
                title="Your list is empty"
                body={bought.length ? "Everything is ticked off. Nice." : runningLow.length ? "Add what is running low below, or search above." : "Nothing is running low right now. Search above to add something."}
              />
            ) : (
              <>
                <div className="border-b border-hairline p-4">
                  <button type="button" onClick={() => setShopping(true)} className={clsx(primary, "w-full")}>Start shopping</button>
                </div>
                {aisles.map((g) => (
                  <section key={g.id} aria-label={g.name} className="border-b border-hairline last:border-b-0">
                    <h3 className="bg-surface-2 px-4 py-1.5 !font-sans text-[0.8125rem] !font-medium !tracking-normal !text-muted">{g.name}</h3>
                    <ul className="divide-y divide-hairline">
                      {g.items.map((i) => (
                        <li key={i.id} className="flex items-center gap-3 px-4 py-2">
                          <button
                            type="button"
                            aria-label={`Mark ${itemTitle(i, ds)} as bought`}
                            disabled={disabled}
                            onClick={() => tick(i.id, "bought", `${itemTitle(i, ds)} marked as bought.`)}
                            className={btn}
                          >
                            <Check className="size-5 text-muted" aria-hidden />
                          </button>
                          <div className="min-w-0 flex-1">
                            {i.productId ? (
                              <Link href={productHref(i.productId)} className="hit-24-block text-[1rem] font-semibold leading-snug hover:underline">
                                {itemTitle(i, ds)}
                              </Link>
                            ) : (
                              <span className="block text-[1rem] font-semibold leading-snug">{itemTitle(i, ds)}</span>
                            )}
                            <span className="block text-[0.8125rem] text-muted">{i.productId ? packLabel(i.productId, ds) : "Not priced"}</span>
                          </div>
                          <div className="flex shrink-0 items-center">
                            {/* Minus at 1 asks before removing (a bin beside the tick was easy to hit by mistake). */}
                            {asking === i.id ? (
                              <span className="flex items-center gap-1 pr-1 text-[0.875rem]">
                                <span className="text-text">Remove?</span>
                                <button type="button" aria-label={`Remove ${itemTitle(i, ds)} from the list`} disabled={disabled} onClick={() => remove(i.id, itemTitle(i, ds))} className="min-h-11 rounded-control px-2 font-semibold text-negative hover:bg-surface-2">Remove</button>
                                <button type="button" onClick={() => setAsking(null)} className="min-h-11 rounded-control px-2 font-medium text-text hover:bg-surface-2">Keep</button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                aria-label={i.quantity > 1 ? `Fewer ${itemTitle(i, ds)}` : `Remove ${itemTitle(i, ds)} from the list`}
                                disabled={disabled}
                                onClick={() => (i.quantity > 1 ? setQuantity(i.id, i.quantity - 1) : setAsking(i.id))}
                                className={plainBtn}
                              >
                                <Minus className="size-4" aria-hidden />
                              </button>
                            )}
                            {asking !== i.id && (
                              <>
                                <span className="font-num w-6 text-center text-[1rem]" aria-label={`Quantity ${i.quantity}`}>{i.quantity}</span>
                                <button type="button" aria-label={`More ${itemTitle(i, ds)}`} disabled={disabled} onClick={() => setQuantity(i.id, i.quantity + 1)} className={plainBtn}>
                                  <Plus className="size-4" aria-hidden />
                                </button>
                              </>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </>
            )}

            {bought.length > 0 && (
              <div className="border-t border-hairline">
                <div className="flex items-center justify-between gap-3 px-4 pt-1">
                  <p className="text-[0.875rem] font-medium text-muted">Bought ({bought.length})</p>
                  <button type="button" disabled={disabled} onClick={() => void clearBought()} className={textBtn}>Clear bought</button>
                </div>
                {boughtRows}
              </div>
            )}
            {runningLow.length > 0 && (
              <div className="border-t border-hairline">
                <div className="flex items-center justify-between gap-3 px-4 pt-1">
                  <p className="text-[0.875rem] font-medium text-muted">Running low ({runningLow.length})</p>
                  {runningLow.length > 1 && (
                    <button type="button" disabled={disabled} onClick={() => void addAll(runningLow.map((i) => ({ productId: i.productId! })), "replenishment", `Added ${runningLow.length} items.`)} className={textBtn}>
                      Add all
                    </button>
                  )}
                </div>
                {suggestionRows(runningLow)}
              </div>
            )}
            {comingUp.length > 0 && (
              <details className="border-t border-hairline">
                <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[0.875rem] font-medium text-muted">Needed later ({comingUp.length})</summary>
                {suggestionRows(comingUp)}
              </details>
            )}
          </Panel>
        </Section>

        <Section title="Where to buy" className="mt-9">
          {cmp.comparableCount === 0 ? (
            <Panel flush>
              <EmptyNote title="Nothing to compare yet" body="Add products you have bought before and Nooki will price them at each store." />
            </Panel>
          ) : cmp.stores.length === 0 ? (
            <Panel flush>
              <EmptyNote title="No store prices yet" body="Save a store link on a product and star it; prices appear after the nightly check." />
            </Panel>
          ) : (
            <Panel>
              {cmp.cheapestComplete ? (
                <p className="mb-3 text-[1rem]">
                  <span className="font-semibold">{cmp.cheapestComplete.retailerName}</span> is the cheapest store with a price for everything:{" "}
                  <span className="font-num">{formatSGD(cmp.cheapestComplete.total)}</span>
                  {cmp.storeSaving > 0 && cmp.dearestComplete && (
                    <>
                      , <span className="font-num">{formatSGD(cmp.storeSaving)}</span> less than {cmp.dearestComplete.retailerName}.
                    </>
                  )}
                  {cmp.storeSaving <= 0 && "."}
                </p>
              ) : (
                <p className="mb-3 text-[1rem]">
                  {fair && cmp.cheapestCommon && cmp.dearestCommon ? (
                    <>
                      No store has a price for everything. On the {cmp.commonCount} items they all price, <span className="font-semibold">{cmp.cheapestCommon.retailerName}</span> is cheapest
                      {cmp.commonSaving > 0 && <>, <span className="font-num">{formatSGD(cmp.commonSaving)}</span> less than {cmp.dearestCommon.retailerName}</>}.
                    </>
                  ) : (
                    <>Too few of these items have a price at every store to say which is cheapest overall. The best price for each item is below.</>
                  )}
                </p>
              )}

              {chartRows.length > 0 && <BasketCompare data={chartRows} />}

              <ul className="mt-3 divide-y divide-hairline border-y border-hairline">
                {stores.map((s) => {
                  const only = s.missing.filter((id) => !nowhere.has(id));
                  return (
                  <li key={s.retailerId} className="py-2 text-[0.9375rem]">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-semibold">{s.retailerName}</span>
                      <span className="font-num">{s.pricedCount > 0 ? formatSGD(s.total) : "n/a"}</span>
                    </div>
                    <p className="text-[0.875rem] text-muted">
                      {s.complete ? "Has a price for everything" : `${s.pricedCount} of ${cmp.comparableCount} items priced`}
                      {only.length > 0 && `, not ${only.map(name).join(", ")}`}
                    </p>
                  </li>
                  );
                })}
              </ul>

              <h3 className="mt-5 text-[1.25rem] leading-tight">Best price for each item</h3>
              <ul className="mt-2 divide-y divide-hairline">
                {cmp.split.map((l) => (
                  <li key={l.productId} className="flex items-start gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.9375rem] font-semibold leading-snug">
                        {name(l.productId)}
                        {l.quantity > 1 && <span className="font-num font-normal text-muted"> × {l.quantity}</span>}
                      </span>
                      <span className="block text-[0.8125rem] text-muted">
                        {storeName(l.retailerId)}, seen {l.observedAt ? formatRelative(l.observedAt, ds.now) : "date unknown"}
                        {l.note ? `, ${l.note}` : ""}
                      </span>
                    </span>
                    <span className="font-num shrink-0 text-[0.9375rem]">{formatSGD(l.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              {cmp.unpriced.length > 0 && (
                <p className="mt-2 text-[0.875rem] text-muted">No store price yet for {cmp.unpriced.map(name).join(", ")}.</p>
              )}
              {cmp.splitTotal != null && (
                <p className="mt-3 text-[1rem]">
                  Bought at the best prices, these come to <span className="font-num font-semibold">{formatSGD(cmp.splitTotal)}</span>
                  {cmp.cheapestComplete && cmp.unpriced.length === 0 && (
                    <>
                      {cmp.splitSaving > 0 ? (
                        <>
                          , <span className="font-num text-positive">{formatSGD(cmp.splitSaving)}</span> less than{" "}
                          <span className="font-num">{formatSGD(cmp.cheapestComplete.total)}</span> at {cmp.cheapestComplete.retailerName} alone, but it takes{" "}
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
                Store website prices or ones you entered, after any current offer{oldest ? `, the oldest seen ${formatRelative(oldest, ds.now)}` : ""}.
                {cmp.freeTextCount > 0 && ` ${cmp.freeTextCount} ${cmp.freeTextCount === 1 ? "item" : "items"} you typed in ${cmp.freeTextCount === 1 ? "has" : "have"} no price.`}
              </p>
            </Panel>
          )}
        </Section>
      </ScreenGrid>
    </>
  );
}
