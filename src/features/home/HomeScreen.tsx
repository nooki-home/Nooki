"use client";

import { applianceHref, assetHref, productHref, receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import { ChevronRight, Receipt, Wrench, ShieldCheck, Refrigerator } from "lucide-react";
import clsx from "clsx";
import { useDataset } from "@/components/data/StoreProvider";
import { SampleNote } from "@/components/data/SampleControls";
import { monthName } from "@/core/dates";
import { formatRelative, formatSGD } from "@/lib/format";
import { SPEND_GROUPS } from "@/lib/insights";
import { dueWords, everyDays, daysFrom } from "@/lib/view/dates";
import { homeModel, MAX_CHEAPER } from "@/lib/view/home";
import { productName, retailerName } from "@/lib/view/names";
import { shelfTagFor } from "@/lib/view/shelfTag";
import { AddToList } from "@/components/shop/AddToList";
import { ShelfTag } from "@/components/tag/ShelfTag";
import { EmptyNote, Panel, ScreenHeader, Section } from "@/components/layout/Screen";
import { Verdict } from "@/components/tag/Verdict";
import { BasketCompare, SpendByMonth } from "@/components/charts/Charts";
import { PriceHistoryPicker } from "@/components/charts/PriceHistoryPicker";

const CONFIDENCE: Record<string, string> = { high: "regular buy", medium: "fairly regular", low: "rough guess" };

export function HomeScreen() {
  const ds = useDataset();
  const empty = !ds.receipts.length && !ds.purchases.length && !ds.products.length && !ds.appliances.length && !ds.assets.length;
  if (empty) {
    return (
      <>
        <ScreenHeader title="Today" subline="Nothing to act on yet." />
        <Panel flush className="max-w-xl">
          <EmptyNote
            title="Nothing here yet"
            body="Your receipts, prices and appliances will show here once you add them. To look around first, switch on Try sample data."
            action={{ href: "/capture", label: "Add a receipt" }}
          />
        </Panel>
      </>
    );
  }
  return <Today />;
}

function Today() {
  const ds = useDataset();
  const m = homeModel(ds);
  const { cheaper, running, review, spend, basket, applianceFacts, applianceRec, topAppliance } = m;
  const weekday = new Date(ds.now).toLocaleDateString("en-SG", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Singapore" });
  const last = spend.last;
  const spendDelta = last ? spend.spend - last.sameDays : 0;

  return (
    <div className="lg:grid lg:grid-cols-2 lg:items-stretch lg:gap-x-10 lg:gap-y-10">
      <header className="proof -mx-4 -mt-5 mb-6 px-4 pb-2 pt-6 md:-mx-8 md:-mt-8 md:px-8 md:pt-10 lg:col-span-2 lg:mb-0">
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)] lg:items-end lg:gap-10">
          <div>
            <h1 className="text-[2.75rem] leading-[0.98] md:text-[3.5rem]">Today</h1>
            <p className="mt-2 text-[1rem] text-muted">{weekday}</p>
            <SampleNote />
          </div>
          <nav aria-label="Today at a glance" className="sheet mt-5 grid grid-cols-3 divide-x divide-hairline lg:mt-0 lg:grid-cols-4">
            {[
              { n: String(m.goodPriceCount), label: m.goodPriceCount === 1 ? "good price" : "good prices", href: "#cheaper", hot: m.goodPriceCount > 0, wide: false },
              { n: String(m.runningCount), label: "running out", href: "#running-out", hot: false, wide: false },
              { n: String(review.actionCount), label: review.actionCount === 1 ? "receipt to check" : "receipts to check", href: "#receipts", hot: false, wide: false },
              { n: formatSGD(spend.spend), label: "groceries this month", href: "#spending", hot: false, wide: true },
            ].map((s) => (
              <a
                key={s.href}
                href={s.href}
                className={clsx(
                  "group px-3 py-3 transition-colors duration-[var(--dur-micro)] hover:bg-surface-2 sm:px-5 sm:py-4",
                  s.wide && "hidden lg:block",
                )}
              >
                <span
                  className={clsx(
                    "font-display block leading-none tracking-[-0.02em]",
                    s.wide ? "text-[2.25rem]" : "text-[2.75rem]",
                    s.hot ? "text-accent-text" : "text-text",
                  )}
                >
                  {s.n}
                </span>
                <span className="mt-2 block text-[0.875rem] font-medium leading-tight text-muted group-hover:text-text">{s.label}</span>
              </a>
            ))}
          </nav>
        </div>
      </header>

        <Section id="cheaper" className="lg:order-1" title="Cheaper than you usually pay" action={{ href: "/groceries", label: "All products" }}>
          <div className="sheet divide-y divide-hairline">
            {cheaper.length === 0 && <EmptyNote title="No good prices right now" body="Prices below what you usually pay show here." />}
            {cheaper.map(({ r }) => {
              const tag = shelfTagFor(ds, r.productId, r);
              return tag ? (
                <div key={r.id}>
                  <ShelfTag href={productHref(r.productId)} {...tag} />
                  <div className="px-4 pb-4"><AddToList productId={r.productId} /></div>
                </div>
              ) : null;
            })}
          </div>
          <p className="mt-2.5 text-[0.875rem] text-muted">
            {m.goodPriceCount > cheaper.length && <>Showing the {MAX_CHEAPER} biggest drops of {m.goodPriceCount}. </>}
            Prices after each store’s current offer, from store websites. Savings are potential until you buy and the receipt comes in.
          </p>
        </Section>

        <Section id="running-out" className="lg:order-3" title="Running out" action={{ href: "/shop", label: "Shopping list" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {running.length === 0 && (
                <li><EmptyNote title="Nothing running out" body="Nooki estimates this from repeat purchases." /></li>
              )}
              {running.map((e) => {
                const d = daysFrom(ds.today, e.nextDueOn!);
                return (
                  <li key={e.productId} className="flex items-center pr-2">
                    <Link href={productHref(e.productId)} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 hover:bg-surface-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] font-semibold leading-snug">{productName(ds, e.productId)}</span>
                        <span className="block text-[0.875rem] text-muted">
                          {CONFIDENCE[e.confidence]}, about {everyDays(e.medianIntervalDays ?? 0)}
                        </span>
                      </span>
                      <span className={clsx("shrink-0 text-right text-[0.9375rem] font-semibold", d <= 0 ? "text-accent-text" : "text-text")}>
                        {dueWords(e.nextDueOn!, ds.today)}
                      </span>
                    </Link>
                    <AddToList productId={e.productId} source="replenishment" compact />
                  </li>
                );
              })}
            </ul>
          </Panel>
        </Section>

        <Section id="receipts" className="lg:order-5" title="Receipts to check" action={{ href: "/capture", label: "All receipts" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {!review.needsReview.length && !review.processing.length && !review.duplicates.length && (
                <li><EmptyNote title="Nothing to check" body="Receipts that need a look show here." /></li>
              )}
              {review.needsReview.map(({ receipt, issues }) => (
                <li key={receipt.id}>
                  <Link href={receiptHref(receipt.id)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                    <Receipt className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem] font-semibold">{retailerName(ds, receipt.retailerId)}</span>
                      <span className="block text-[0.875rem] text-muted">{issues[0] ?? "Needs a quick look"}</span>
                    </span>
                    {receipt.printedTotal != null && (
                      <span className="font-num shrink-0 text-[0.9375rem] text-text">{formatSGD(receipt.printedTotal)}</span>
                    )}
                    <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
                          {review.processing.length > 0 && (
                <li className="flex items-center gap-3 px-4 py-3 text-muted">
                  <Receipt className="size-5 shrink-0" aria-hidden strokeWidth={1.75} />
                  <span className="flex-1 text-[0.9375rem]">
                    {review.processing.length} still being read, nothing to do yet
                  </span>
                </li>
              )}
              {review.duplicates.length > 0 && (
                <li className="flex items-center gap-3 px-4 py-3 text-muted">
                  <Receipt className="size-5 shrink-0" aria-hidden strokeWidth={1.75} />
                  <span className="flex-1 text-[0.9375rem]">
                    {review.duplicates.length} duplicate set aside, not counted twice
                  </span>
                </li>
              )}
            </ul>
          </Panel>
        </Section>

        <Section className="lg:order-4" title="Where to shop this week">
          <Panel>
            {basket.cheapest && basket.dearest && (
              <p className="mb-3 text-[1rem]">
                <span className="font-semibold text-text">{basket.cheapest.retailer}</span> is cheapest for the {basket.commonCount} things you’ll need this week that every store lists:{" "}
                {formatSGD(basket.dearest.total - basket.cheapest.total)} less than {basket.dearest.retailer}.
              </p>
            )}
            {basket.rows.length ? (
              <>
                <BasketCompare data={basket.rows} />
                <p className="mt-2 text-[0.8125rem] text-muted">Shelf prices from each store’s website, oldest seen {basket.age}.</p>
              </>
            ) : (
              <p className="text-[0.9375rem] text-muted">Not enough shelf prices yet to compare stores.</p>
            )}
          </Panel>
        </Section>

        {m.historyOptions.length > 0 && (
          <Section className="lg:order-2" title="Price history" action={{ href: "/groceries", label: "All products" }}>
            <Panel>
              <PriceHistoryPicker options={m.historyOptions} />
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
                <li className="flex items-center gap-1.5">
                  <span aria-hidden className="h-[3px] w-4 bg-[var(--chart-peri-1)]" /> What you paid, monthly average
                </li>
                <li className="flex items-center gap-1.5">
                  <span aria-hidden className="h-0.5 w-4 bg-[var(--chart-peri-2)]" /> Lowest shelf price
                </li>
                <li className="flex items-center gap-1.5">
                  <span aria-hidden className="h-0.5 w-4 bg-[var(--chart-peri-3)]" /> Highest shelf price
                </li>
              </ul>
              <p className="mt-1 text-[0.8125rem] text-muted">Shelf prices are weekly, after store offers, across the stores Nooki checks; member prices not included.</p>
            </Panel>
          </Section>
        )}

        <Section id="spending" className="lg:order-7 lg:col-span-2" title="Spending" action={{ href: "/insights", label: "Insights" }}>
          <Panel>
            {ds.purchases.length === 0 ? (
              <p className="text-[0.9375rem] text-muted">Nothing spent yet. Spending comes from checked receipts.</p>
            ) : (
              <>
            <p className="mb-3 text-[1rem]">
              <span className="font-num text-text">{formatSGD(spend.spend)}</span> on groceries so far this month
              {last && (
                <span className="text-muted">
                  {" "}
                  (<span className="font-num">{formatSGD(Math.abs(spendDelta))}</span> {spendDelta < 0 ? "under" : "over"} the same days of {monthName(last.month)})
                </span>
              )}
              .
            </p>
            <SpendByMonth data={m.spendData} series={SPEND_GROUPS} />
            <p className="mt-2 text-[0.8125rem] text-muted">
              * month so far.
              {m.applianceMonths.map((a) => (
                <span key={a.month}>
                  {" "}
                  Appliances not shown: {formatSGD(a.amount)} in{" "}
                  {monthName(a.month)}.
                </span>
              ))}
            </p>
              </>
            )}
          </Panel>
        </Section>

        <Section className="lg:order-6" title="Home & appliances" action={{ href: "/appliances", label: "Open" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {topAppliance && applianceRec && (
                <li>
                  <Link href={applianceHref(topAppliance.id)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                    <Refrigerator className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem] font-semibold leading-snug">
                        {topAppliance.brand} {topAppliance.name}
                      </span>
                      <span className="block text-[0.875rem] text-muted">
                        {applianceFacts?.currentShelfPrice != null && (
                          <>
                            <span className="font-num text-text">{formatSGD(applianceFacts.currentShelfPrice)}</span> at{" "}
                            {retailerName(ds, applianceFacts.currentRetailerId)}
                            {applianceFacts.currentObservedAt && <>, seen {formatRelative(applianceFacts.currentObservedAt, ds.now)}</>}
                          </>
                        )}
                        {applianceFacts?.min180d != null && (
                          <>
                            ; lowest in 6 months <span className="font-num text-text">{formatSGD(applianceFacts.min180d)}</span>
                          </>
                        )}
                      </span>
                      <Verdict verdict={applianceRec.verdict} className="mt-1 block" />
                    </span>
                  </Link>
                </li>
              )}
              {!(topAppliance && applianceRec) && !m.assetEvents.length && (
                <li><EmptyNote title="Nothing coming up" body="Appliances you watch, warranties and upkeep show here." /></li>
              )}
              {m.assetEvents.map((e) => {
                const Icon = e.kind === "warranty_expiry" ? ShieldCheck : Wrench;
                return (
                  <li key={`${e.assetId}-${e.dueOn}`}>
                    <Link href={assetHref(e.assetId)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                      <Icon className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] font-semibold leading-snug">{e.title}</span>
                        <span className="block text-[0.875rem] text-muted">{e.assetName}</span>
                      </span>
                      <span className="font-num shrink-0 text-right text-[0.9375rem] text-text">{dueWords(e.dueOn, ds.today)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </Section>
    </div>
  );
}
