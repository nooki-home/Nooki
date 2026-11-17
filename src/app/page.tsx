import Link from "next/link";
import { ChevronRight, Receipt, Wrench, ShieldCheck, Refrigerator } from "lucide-react";
import clsx from "clsx";
import { dataset as ds } from "@/data";
import {
  frequentProducts,
  monthlySpendByCategory,
  paidLines,
  productStats,
  validMarketObservations,
  replenishmentEstimates,
  retailerBasketComparison,
  reviewQueue,
  upcomingAssetEvents,
} from "@/lib/selectors";
import { recommendAll, recommendAppliance } from "@/lib/buyNow";
import { formatRelative, formatSGD } from "@/lib/format";
import type { GroceryBuyNowFacts, ApplianceBuyNowFacts } from "@/domain/types";
import { ShelfTag } from "@/components/tag/ShelfTag";
import { Verdict } from "@/components/tag/Verdict";
import { BasketCompare, SpendByMonth, type PricePoint } from "@/components/charts/Charts";
import { PriceHistoryPicker, type PriceHistoryOption } from "@/components/charts/PriceHistoryPicker";

const now = new Date(ds.now);
const product = (id: string) => ds.products.find((p) => p.id === id);
const retailer = (id?: string) => ds.retailers.find((r) => r.id === id)?.name ?? "Unknown store";
const title = (id: string) => {
  const p = product(id);
  return p ? [p.brand, p.name].filter(Boolean).join(" ") : id;
};
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const monthName = (ym: string, style: "short" | "long" = "long") => {
  const n = MONTHS[Number(ym.slice(5, 7)) - 1];
  return style === "short" ? n.slice(0, 3) : n;
};
const days = (iso: string) => Math.round((Date.parse(iso) - Date.parse(ds.today)) / 86_400_000);

function dueText(iso?: string) {
  if (!iso) return "No estimate yet";
  const d = days(iso);
  if (d < -1) return `${-d} days overdue`;
  if (d === -1) return "Due yesterday";
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due in ${d} days`;
}

const CONFIDENCE: Record<string, string> = { high: "regular buy", medium: "fairly regular", low: "rough guess" };

/* ---------- data for today ---------- */

const groceryRecs = recommendAll(ds).filter((r) => r.variant === "grocery");

const cheaper = groceryRecs
  .map((r) => ({ r, f: r.facts as GroceryBuyNowFacts }))
  .filter(({ r, f }) => r.verdict === "buy_now" && (f.pctDiffVsAvgPaid ?? 0) < 0 && f.currentUnitPrice && f.currentShelfPrice)
  .sort((a, b) => (a.f.pctDiffVsAvgPaid ?? 0) - (b.f.pctDiffVsAvgPaid ?? 0))
  .slice(0, 3);

const running = replenishmentEstimates(ds)
  .filter((e) => (e.status === "due" || e.status === "soon") && e.confidence !== "none" && e.nextDueOn)
  .sort((a, b) => {
    const rank = { high: 0, medium: 1, low: 2, none: 3 } as const;
    return (a.nextDueOn ?? "").localeCompare(b.nextDueOn ?? "") || rank[a.confidence] - rank[b.confidence];
  })
  .filter((e) => days(e.nextDueOn!) <= 3)
  .slice(0, 4);

const review = reviewQueue(ds);


/* ---------- charts ---------- */

const GROUPS = [
  { key: "fresh", label: "Fresh", color: "var(--chart-ink-1)", cats: ["cat-dairy", "cat-produce", "cat-meat", "cat-bakery"] },
  { key: "pantry", label: "Pantry & drinks", color: "var(--chart-ink-2)", cats: ["cat-pantry", "cat-beverages"] },
  { key: "home", label: "Household & baby", color: "var(--chart-ink-3)", cats: ["cat-household", "cat-personal-care", "cat-baby"] },
  { key: "other", label: "Bags & fees", color: "var(--chart-ink-4)", cats: ["other"] },
];

const months = monthlySpendByCategory(ds).slice(-6);
const spendData = months.map((m) => {
  const row: Record<string, number | string> = {
    month: monthName(m.month, "short") + (m.partial ? "*" : ""),
  };
  for (const g of GROUPS) row[g.key] = +g.cats.reduce((s, c) => s + (m.byCategory[c] ?? 0), 0).toFixed(2);
  return row as { month: string } & Record<string, number>;
});
const thisMonth = months.at(-1)!;
const lastMonth = months.at(-2)!;
const applianceMonths = months.filter((m) => m.appliances > 0);

const weekNeeds = replenishmentEstimates(ds).filter((e) => e.status === "due" || e.status === "soon");
const basket = retailerBasketComparison(weekNeeds.map((e) => ({ productId: e.productId, quantity: 1 })), ds);
const basketRows = basket.retailers
  .filter((r) => r.commonTotal > 0)
  .map((r) => ({ retailer: r.retailerName, total: +r.commonTotal.toFixed(2), missing: r.missing.length }));
const basketObserved = basket.retailers.flatMap((r) => r.lines.map((l) => l.observedAt)).filter(Boolean) as string[];
const basketAge = basketObserved.length ? formatRelative(basketObserved.sort()[0], now) : "date unknown";
const cheapestBasket = [...basketRows].sort((a, b) => a.total - b.total)[0];
const dearestBasket = [...basketRows].sort((a, b) => b.total - a.total)[0];

const SG_NOON = (day: string) => Date.parse(`${day}T12:00:00+08:00`);
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;

/** Average paid per calendar month, placed mid-month, so the line shows the trend rather than each trip. */
function monthlyAverage(paid: { t: number; v: number; r: string }[]): { t: number; v: number; r: string }[] {
  const byMonth: Record<string, { vs: number[]; rs: Set<string> }> = {};
  for (const { t, v, r } of paid) {
    const key = new Date(t + 8 * 3_600_000).toISOString().slice(0, 7);
    const m = (byMonth[key] ??= { vs: [], rs: new Set() });
    m.vs.push(v);
    m.rs.add(r);
  }
  return Object.entries(byMonth).map(([m, { vs, rs }]) => ({
    t: SG_NOON(`${m}-15`),
    v: Math.round(mean(vs) * 100) / 100,
    r: [...rs].join(", "),
  }));
}

/** Monday of the week a day falls in, as YYYY-MM-DD. */
function weekOf(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Shelf prices summarised weekly (lowest and highest across stores), so the
 * lines show the trend rather than every daily flicker; the final point is
 * today's own prices. Paid values are merged on the same time axis.
 */
function mergeSeries(
  market: { day: string; v: number; r: string }[],
  paid: { t: number; v: number; r: string }[],
): PricePoint[] {
  const latest = market.reduce((m, x) => (x.day > m ? x.day : m), "");
  const buckets: Record<string, { t: number; low: number; lowAt: string; high: number; highAt: string }> = {};
  for (const { day, v, r } of market) {
    const key = day === latest ? `today:${day}` : weekOf(day);
    const t = day === latest ? SG_NOON(day) : SG_NOON(key) + 3 * 86_400_000;
    const b = (buckets[key] ??= { t, low: v, lowAt: r, high: v, highAt: r });
    if (v < b.low) Object.assign(b, { low: v, lowAt: r });
    if (v > b.high) Object.assign(b, { high: v, highAt: r });
  }
  return [
    ...Object.values(buckets).map((b) => ({ t: b.t, label: "", market: b.low, marketAt: b.lowAt, high: b.high, highAt: b.highAt })),
    ...paid.map(({ t, v, r }) => ({ t, label: "", paid: v, paidAt: r })),
  ].sort((x, y) => x.t - y.t);
}

function historyFor(productId: string, group: PriceHistoryOption["group"]): PriceHistoryOption | undefined {
  const p = product(productId);
  const stats = productStats(productId, ds);
  if (!p || !stats) return undefined;
  const obs = validMarketObservations(ds, productId);
  const paid = paidLines(ds, productId);
  const unitBasis = stats.averagePaidUnitPrice.displayBasis.label.replace(/^per /, "");

  const unitPoints = mergeSeries(
    obs.map((o) => ({ day: o.observedAt.slice(0, 10), v: o.unitPrice.displayValue, r: retailer(o.retailerId) })),
    monthlyAverage(
      paid
        .filter((l) => l.line.unitPrice)
        .map((l) => ({ t: SG_NOON(l.date), v: l.line.unitPrice!.displayValue, r: retailer(l.purchase.retailerId) })),
    ),
  );
  const unit = { points: unitPoints, usual: stats.averagePaidUnitPrice.displayValue, basis: unitBasis };

  // Sold by weight: there is no fixed pack, so the per-weight price is the price.
  if (p.isVariableWeight) {
    return unitPoints.length >= 3 ? { id: productId, group, name: title(productId), pack: unit, soldByWeight: true } : undefined;
  }
  const paidPack = paid.map((l) => ({ t: SG_NOON(l.date), v: l.netCents / 100 / l.line.quantity, r: retailer(l.purchase.retailerId) }));
  const packPoints = mergeSeries(
    obs.map((o) => ({ day: o.observedAt.slice(0, 10), v: o.effectivePrice, r: retailer(o.retailerId) })),
    monthlyAverage(paidPack),
  );
  if (packPoints.length < 3) return undefined;
  return {
    id: productId,
    group,
    name: title(productId),
    pack: { points: packPoints, usual: mean(paidPack.map((x) => x.v)), basis: p.packSize.label },
  };
}

const cheaperIds = cheaper.map(({ r }) => r.productId);
const historyOptions: PriceHistoryOption[] = [
  ...cheaperIds.map((id) => historyFor(id, "Cheaper than usual")),
  ...frequentProducts(ds, 12)
    .filter((p) => !cheaperIds.includes(p.productId))
    .slice(0, 8)
    .map((p) => historyFor(p.productId, "You buy often")),
].filter((o): o is PriceHistoryOption => Boolean(o));

/* ---------- appliances & home ---------- */

const shortlist = ds.shortlists.find((s) => s.status === "open");
const topPick = shortlist?.items.slice().sort((a, b) => a.rank - b.rank)[0];
const topAppliance = topPick ? ds.appliances.find((a) => a.id === topPick.productId) : undefined;
const applianceRec = topPick ? recommendAppliance(topPick.productId, ds) : undefined;
const applianceFacts = applianceRec?.facts as ApplianceBuyNowFacts | undefined;
const assetEvents = upcomingAssetEvents(ds).slice(0, 2);

/* ---------- view ---------- */

function Section({
  id,
  title,
  action,
  children,
  className,
}: {
  id?: string;
  title: string;
  action?: { href: string; label: string };
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={clsx("mt-9 flex scroll-mt-20 flex-col lg:mt-0", className)}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-[1.5rem] leading-tight">{title}</h2>
        {action && (
          <Link
            href={action.href}
            className="shrink-0 text-[0.9375rem] font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em] hover:decoration-accent-text"
          >
            {action.label}
          </Link>
        )}
      </div>
      <div className="flex flex-1 flex-col [&>*:first-child]:flex-1">{children}</div>
    </section>
  );
}

function Panel({ children, flush = false }: { children: React.ReactNode; flush?: boolean }) {
  return <div className={clsx("sheet flex flex-col", !flush && "p-4")}>{children}</div>;
}

export default function HomePage() {
  const weekday = now.toLocaleDateString("en-SG", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Singapore" });
  const spendDelta = thisMonth.groceries - lastMonth.groceries;

  return (
    <div className="lg:grid lg:grid-cols-2 lg:items-stretch lg:gap-x-10 lg:gap-y-10">
      <header className="proof -mx-4 -mt-5 mb-6 px-4 pb-2 pt-6 md:-mx-8 md:-mt-8 md:px-8 md:pt-10 lg:col-span-2 lg:mb-0">
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)] lg:items-end lg:gap-10">
          <div>
            <h1 className="text-[2.75rem] leading-[0.98] md:text-[3.5rem]">Today</h1>
            <p className="mt-2 text-[1rem] text-muted">{weekday}</p>
            <p className="mt-1 text-[0.8125rem] text-muted">Prototype with sample prices and receipts.</p>
          </div>
          <nav aria-label="Today at a glance" className="sheet mt-5 grid grid-cols-3 divide-x divide-hairline lg:mt-0 lg:grid-cols-4">
            {[
              { n: String(cheaper.length), label: cheaper.length === 1 ? "good price" : "good prices", href: "#cheaper", hot: cheaper.length > 0, wide: false },
              { n: String(running.length), label: "running out", href: "#running-out", hot: false, wide: false },
              { n: String(review.actionCount), label: review.actionCount === 1 ? "receipt to check" : "receipts to check", href: "#receipts", hot: false, wide: false },
              { n: formatSGD(thisMonth.groceries), label: "groceries this month", href: "#spending", hot: false, wide: true },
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
            {cheaper.map(({ r, f }) => (
              <ShelfTag
                key={r.id}
                href={`/groceries/${r.productId}`}
                name={title(r.productId)}
                pack={product(r.productId)?.packSize.label ?? ""}
                price={Math.round(f.currentUnitPrice!.perBaseUnit * (product(r.productId)?.packSize.baseQuantity ?? 0) * 100) / 100 || f.currentShelfPrice!}
                wasPrice={f.currentShelfPrice}
                unitPrice={f.currentUnitPrice!.displayValue}
                unitBasis={f.currentUnitPrice!.displayBasis.label.replace(/^per /, "")}
                usualUnitPrice={f.avgPaidUnitPrice?.displayValue}
                retailer={retailer(f.currentRetailerId)}
                seen={f.currentObservedAt ? formatRelative(f.currentObservedAt, now) : "date unknown"}
                verdict={r.verdict}
                promo={f.promotion?.description}
              />
            ))}
          </div>
          <p className="mt-2.5 text-[0.875rem] text-muted">
            Prices after each store’s current offer, from store websites. Savings are potential until you buy and the receipt comes in.
          </p>
        </Section>

        <Section id="running-out" className="lg:order-3" title="Running out" action={{ href: "/shop", label: "Shopping list" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {running.map((e) => {
                const d = days(e.nextDueOn!);
                return (
                  <li key={e.productId}>
                    <Link href={`/groceries/${e.productId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] font-semibold leading-snug">{title(e.productId)}</span>
                        <span className="block text-[0.875rem] text-muted">
                          {CONFIDENCE[e.confidence]}, about every {Math.round(e.medianIntervalDays ?? 0)} days
                        </span>
                      </span>
                      <span className={clsx("shrink-0 text-right text-[0.9375rem] font-semibold", d <= 0 ? "text-accent-text" : "text-text")}>
                        {dueText(e.nextDueOn)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </Section>

        <Section id="receipts" className="lg:order-5" title="Receipts to check" action={{ href: "/capture", label: "All receipts" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {review.needsReview.map(({ receipt, issues }) => (
                <li key={receipt.id}>
                  <Link href={`/capture/review/${receipt.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                    <Receipt className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem] font-semibold">{retailer(receipt.retailerId)}</span>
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
            {cheapestBasket && dearestBasket && (
              <p className="mb-3 text-[1rem]">
                <span className="font-semibold text-text">{cheapestBasket.retailer}</span> is cheapest for the {basket.commonItems.length} things you’ll need this week that every store lists:{" "}
                {formatSGD(dearestBasket.total - cheapestBasket.total)} less than {dearestBasket.retailer}.
              </p>
            )}
            <BasketCompare data={basketRows} />
            <p className="mt-2 text-[0.8125rem] text-muted">Shelf prices from each store’s website, oldest seen {basketAge}.</p>
          </Panel>
        </Section>

        {historyOptions.length > 0 && (
          <Section className="lg:order-2" title="Price history" action={{ href: "/groceries", label: "All products" }}>
            <Panel>
              <PriceHistoryPicker options={historyOptions} />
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
              <p className="mt-1 text-[0.8125rem] text-muted">Shelf prices are weekly, after store offers, across the stores TEGO checks; member prices not included.</p>
            </Panel>
          </Section>
        )}

        <Section id="spending" className="lg:order-7 lg:col-span-2" title="Spending" action={{ href: "/insights", label: "Insights" }}>
          <Panel>
            <p className="mb-3 text-[1rem]">
              <span className="font-num text-text">{formatSGD(thisMonth.groceries)}</span> on groceries so far this month
              {lastMonth && (
                <span className="text-muted">
                  {" "}
                  (<span className="font-num">{formatSGD(Math.abs(spendDelta))}</span> {spendDelta < 0 ? "under" : "over"} all of {monthName(lastMonth.month)})
                </span>
              )}
              .
            </p>
            <SpendByMonth data={spendData} series={GROUPS} />
            <p className="mt-2 text-[0.8125rem] text-muted">
              * month so far.
              {applianceMonths.map((m) => (
                <span key={m.month}>
                  {" "}
                  Appliances not shown: {formatSGD(m.appliances)} in{" "}
                  {monthName(m.month)}.
                </span>
              ))}
            </p>
          </Panel>
        </Section>

        <Section className="lg:order-6" title="Home & appliances" action={{ href: "/appliances", label: "Open" }}>
          <Panel flush>
            <ul className="divide-y divide-hairline">
              {topAppliance && applianceRec && (
                <li>
                  <Link href={`/appliances/${topAppliance.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                    <Refrigerator className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem] font-semibold leading-snug">
                        {topAppliance.brand} {topAppliance.name}
                      </span>
                      <span className="block text-[0.875rem] text-muted">
                        {applianceFacts?.currentShelfPrice != null && (
                          <>
                            <span className="font-num text-text">{formatSGD(applianceFacts.currentShelfPrice)}</span> at{" "}
                            {retailer(applianceFacts.currentRetailerId)}
                            {applianceFacts.currentObservedAt && <>, seen {formatRelative(applianceFacts.currentObservedAt, now)}</>}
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
              {assetEvents.map((e) => {
                const Icon = e.kind === "warranty_expiry" ? ShieldCheck : Wrench;
                return (
                  <li key={`${e.assetId}-${e.dueOn}`}>
                    <Link href={`/appliances/assets/${e.assetId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                      <Icon className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] font-semibold leading-snug">{e.title}</span>
                        <span className="block text-[0.875rem] text-muted">{e.assetName}</span>
                      </span>
                      <span className="font-num shrink-0 text-[0.9375rem] text-text">{e.daysUntil} days</span>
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
