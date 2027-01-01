"use client";

import { assetHref, productHref, receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import { ChevronRight, Receipt, Wrench, ShieldCheck } from "lucide-react";
import clsx from "clsx";
import { useDataset } from "@/components/data/StoreProvider";
import { SampleNote } from "@/components/data/SampleControls";
import { monthName } from "@/core/dates";
import { formatSGD } from "@/lib/format";
import { plainDetail } from "@/lib/capture";
import { Verdict } from "@/components/tag/Verdict";
import { dueWords, everyDays, daysFrom } from "@/lib/view/dates";
import { homeModel, MAX_CHEAPER } from "@/lib/view/home";
import { productName, retailerName } from "@/lib/view/names";
import { shelfTagFor } from "@/lib/view/shelfTag";
import { AddToList } from "@/components/shop/AddToList";
import { ShelfTag } from "@/components/tag/ShelfTag";
import { EmptyNote, Panel, ScreenHeader, Section } from "@/components/layout/Screen";
import { BasketCompare } from "@/components/charts/Charts";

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
            body="Your receipts, prices and appliances will show here once you add them. To look around first, tap Try sample data at the top."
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
  const { cheaper, running, review, spend, basket } = m;
  const weekday = new Date(ds.now).toLocaleDateString("en-SG", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Singapore" });
  const last = spend.last;
  const spendDelta = last ? spend.spend - last.sameDays : 0;

  return (
    <div className="lg:grid lg:grid-cols-2 lg:items-stretch lg:gap-x-10 lg:gap-y-10">
      <header className="band -mx-4 -mt-5 mb-12 px-4 !pb-0 pt-3 md:-mx-8 md:-mt-8 md:mb-6 md:px-8 md:pt-10 lg:col-span-2 lg:mb-0">
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)] lg:items-end lg:gap-10">
          <div>
            <h1 className="text-[2.5rem] leading-none md:text-[3.25rem]">Today</h1>
            <p className="mt-2 text-[1rem] text-ink-2">{weekday}</p>
            <SampleNote />
          </div>
          <nav aria-label="Today at a glance" className="tier relative -mb-6 mt-5 grid grid-cols-1 sm:grid-cols-3 md:mb-0 lg:mt-0 lg:grid-cols-4">
            {[
              { n: String(m.goodPriceCount), label: m.goodPriceCount === 1 ? "good price" : "good prices", href: "#cheaper", hot: m.goodPriceCount > 0, wide: false },
              { n: String(m.runningCount), label: "running low", href: "#running-out", hot: false, wide: false },
              { n: String(review.actionCount), label: review.actionCount === 1 ? "receipt to check" : "receipts to check", href: "#receipts", hot: false, wide: false },
              { n: formatSGD(spend.spend), label: "groceries this month", href: "#spending", hot: false, wide: true },
            ].map((s) => (
              <a
                key={s.href}
                href={s.href}
                className={clsx(
                  "group flex flex-row-reverse items-center justify-between gap-3 px-4 py-3 transition-colors duration-[var(--dur-micro)] hover:bg-surface-2 sm:flex-col sm:items-start sm:justify-start sm:gap-0 sm:px-5 sm:py-4",
                  s.wide && "hidden lg:block",
                )}
              >
                <span
                  className={clsx(
                    "font-display block leading-none",
                    s.wide ? "text-[2rem]" : "text-[1.75rem] sm:text-[2.5rem]",
                    s.hot ? "text-positive" : "text-accent-text",
                  )}
                >
                  {s.n}
                </span>
                <span className="block text-[1rem] font-semibold leading-tight text-text first-letter:uppercase sm:mt-2 sm:first-letter:normal-case sm:text-[0.875rem] sm:font-medium sm:text-muted">{s.label}</span>
              </a>
            ))}
          </nav>
        </div>
      </header>

        <Section id="cheaper" className="lg:order-1" title="Cheaper than usual" action={{ href: "/groceries", label: "All products" }}>
          <div className="sheet divide-y divide-hairline">
            {cheaper.length === 0 && <EmptyNote title="No good prices right now" body="Prices below what you usually pay show here." />}
            {cheaper.map(({ r }) => {
              const tag = shelfTagFor(ds, r.productId, r);
              return tag ? (
                <div key={r.id}>
                  <ShelfTag href={productHref(r.productId)} {...tag} verdict={undefined} className="!pb-2" />
                  <div className="flex items-center justify-between gap-3 px-4 pb-3">
                    {tag.verdict ? <Verdict verdict={tag.verdict} /> : <span />}
                    <AddToList productId={r.productId} />
                  </div>
                </div>
              ) : null;
            })}
          </div>
          <p className="mt-2.5 text-[0.875rem] text-muted">
            {m.goodPriceCount > cheaper.length && <>The {MAX_CHEAPER} biggest drops of {m.goodPriceCount}. </>}
            Store website prices, after any current offer.
          </p>
        </Section>

        <Section id="running-out" className="lg:order-2" title="Running low" action={{ href: "/shop", label: "Shopping list" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {running.length === 0 && (
                <li><EmptyNote title="Nothing running low" body="Nooki works this out from how often you buy things." /></li>
              )}
              {running.map((e) => {
                const d = daysFrom(ds.today, e.nextDueOn!);
                return (
                  <li key={e.productId} className="flex items-center pr-2">
                    <Link href={productHref(e.productId)} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 hover:bg-surface-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] font-semibold leading-snug">{productName(ds, e.productId)}</span>
                        <span className="block text-[0.875rem] text-muted">
                          {e.confidence === "low" ? "Rough guess: " : "About "}{everyDays(e.medianIntervalDays ?? 0)}
                        </span>
                      </span>
                      <span className={clsx("shrink-0 text-right text-[0.9375rem] font-semibold", d < 0 ? "text-warning" : "text-text")}>
                        {dueWords(e.nextDueOn!, ds.today)}
                      </span>
                    </Link>
                    <AddToList productId={e.productId} source="replenishment" compact />
                  </li>
                );
              })}
              {m.runningCount > running.length && (
                <li>
                  <Link href="/shop" className="flex min-h-11 items-center px-4 text-[0.9375rem] font-medium hover:bg-surface-2">
                    See all {m.runningCount} on the shopping list
                  </Link>
                </li>
              )}
            </ul>
          </Panel>
        </Section>

        <Section id="receipts" className="lg:order-3" title="Receipts to check" action={{ href: "/capture", label: "All receipts" }}>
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
                      <span className="block text-[0.875rem] text-muted">{issues[0] ? plainDetail(issues[0]) : "Needs a quick look"}</span>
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
            </ul>
          </Panel>
        </Section>

        <Section className="lg:order-4" title="Where to shop this week">
          <Panel>
            {basket.cheapest && basket.dearest && (
              <p className="mb-3 text-[1rem]">
                <span className="font-semibold text-text">{basket.cheapest.retailer}</span> is cheapest: {formatSGD(basket.dearest.total - basket.cheapest.total)} less than {basket.dearest.retailer} for the{" "}
                {basket.commonCount} {basket.commonCount === 1 ? "item" : "items"} you need that every store has a price for.
              </p>
            )}
            {basket.rows.length ? (
              <>
                <BasketCompare data={basket.rows} />
                <p className="mt-2 text-[0.8125rem] text-muted">Store website prices, the oldest seen {basket.age}.</p>
              </>
            ) : (
              <p className="text-[0.9375rem] text-muted">Not enough shelf prices yet to compare stores.</p>
            )}
          </Panel>
        </Section>

        <Section id="spending" className="lg:order-6" title="Spending" action={{ href: "/insights", label: "Insights" }}>
          <Panel>
            {ds.purchases.length === 0 ? (
              <p className="text-[0.9375rem] text-muted">Nothing spent yet. Spending comes from checked receipts.</p>
            ) : (
              <>
            <p className="text-[1rem]">
              <span className="font-num text-text">{formatSGD(spend.spend)}</span> on groceries so far this month
              {last && (
                <span className="text-muted">
                  , <span className="font-num">{formatSGD(Math.abs(spendDelta))}</span> {spendDelta < 0 ? "less" : "more"} than the same days in {monthName(last.month)}
                </span>
              )}
              .
            </p>
              </>
            )}
          </Panel>
        </Section>

        <Section className="lg:order-5" title="Appliances" action={{ href: "/appliances", label: "All appliances" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {!m.assetEvents.length && (
                <li><EmptyNote title="Nothing coming up" body="Warranties and upkeep for what you own show here." /></li>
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
