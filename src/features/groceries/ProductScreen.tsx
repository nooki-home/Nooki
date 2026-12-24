"use client";

import { productHref, receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useDataset } from "@/components/data/StoreProvider";
import { paidLines, productStats, replenishmentFor } from "@/core/selectors/selectors";
import { recommendGrocery } from "@/core/buyNow/buyNow";
import type { GroceryBuyNowFacts } from "@/core/domain/types";
import { formatDate, formatSGD } from "@/lib/format";
import { SOURCE_LABEL } from "@/lib/groceries";
import { dueClause, everyDays } from "@/lib/view/dates";
import { categoryName, productTitle, retailerName } from "@/lib/view/names";
import { productSeries } from "@/lib/view/series";
import { shelfTagFor } from "@/lib/view/shelfTag";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { ShelfTag } from "@/components/tag/ShelfTag";
import { Verdict } from "@/components/tag/Verdict";
import { PriceWatch } from "@/components/charts/Charts";
import { ManualPrices } from "@/components/groceries/ManualPrices";
import { ProductForm } from "@/components/groceries/ProductForm";
import { AddToList } from "@/components/shop/AddToList";
import { StarButton } from "@/components/groceries/StarButton";
import { StoreLinks } from "@/components/groceries/StoreLinks";

const CONFIDENCE_WORDS = { high: "High confidence", medium: "Medium confidence", low: "Low confidence", none: "No confidence" } as const;
const REPL_CONF = { high: "a regular buy", medium: "fairly regular", low: "a rough guess", none: "not enough to say" } as const;

function NotFound({ id }: { id: string }) {
  return (
    <div>
      <ScreenHeader title="Product not found" subline="Nothing in the catalogue has this link." />
      <div className="sheet">
        <EmptyNote
          title="We could not find that product"
          body={`There is no product with the id "${id}". It may have been removed, or the link is mistyped.`}
          action={{ href: "/groceries", label: "Back to groceries" }}
        />
      </div>
    </div>
  );
}

export function ProductScreen({ productId }: { productId: string }) {
  const ds = useDataset();
  const p = ds.products.find((x) => x.id === productId);
  if (!p) return <NotFound id={productId} />;

  const title = productTitle(p);
  const stats = productStats(productId, ds);
  const rec = recommendGrocery(productId, ds);
  const f = rec.facts as GroceryBuyNowFacts;
  const series = productSeries(ds, productId);
  const tag = shelfTagFor(ds, productId, rec);
  const repl = replenishmentFor(productId, ds);
  const lines = paidLines(ds, productId).slice().reverse();
  const basis = stats?.averagePaidUnitPrice.displayBasis.label.replace(/^per /, "") ?? f.currentUnitPrice?.displayBasis.label.replace(/^per /, "") ?? "";
  const gtinShown = (g: string) => g.replace(/^0/, "");

  const replText = (() => {
    if (repl.status === "insufficient" || repl.confidence === "none" || !repl.nextDueOn)
      return "Not enough purchases yet to estimate when you will run out.";
    const every = repl.medianIntervalDays ? `You buy this about ${everyDays(repl.medianIntervalDays)} (${REPL_CONF[repl.confidence]}). ` : "";
    return `${every}It is ${dueClause(repl.nextDueOn, ds.today)}, around ${formatDate(repl.nextDueOn)}.`;
  })();

  return (
    <div>
      <ScreenHeader title={title} subline={`${p.packSize.label}, ${categoryName(ds, p.categoryId)}`}>
        <div className="flex items-center justify-between gap-3">
          <Link href="/groceries" className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium underline decoration-accent decoration-2 underline-offset-[0.2em]">
            <ArrowLeft className="size-4" aria-hidden /> All products
          </Link>
          <span className="flex items-center gap-1">
            <AddToList productId={productId} />
            <StarButton productId={productId} name={title} />
          </span>
        </div>
      </ScreenHeader>

      <ScreenGrid>
        <Section title="Best price right now" className="lg:order-1">
          {tag ? (
            <div className="sheet">
              <ShelfTag href={productHref(productId)} {...tag} />
            </div>
          ) : (
            <Panel>
              <p className="text-[1rem] font-semibold">No shelf price tracked</p>
              <p className="mt-1 text-[0.9375rem] text-muted">There is no recent price for this product. Save a store link below, or enter a price you saw.</p>
            </Panel>
          )}
        </Section>

        <Section title="Should I buy now?" className="lg:order-2">
          <Panel>
            <p className="font-display text-[1.75rem] leading-tight">
              <Verdict verdict={rec.verdict} className="!text-[1.75rem] !font-normal font-display" />
            </p>
            <p className="mt-1 text-[0.9375rem] text-muted">{CONFIDENCE_WORDS[rec.confidence]} in this call.</p>

            {rec.reasons.length > 0 && (
              <>
                <h3 className="mt-4 text-[1.125rem]">Why</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-[1rem]">{rec.reasons.map((r) => <li key={r.code}>{r.text}</li>)}</ul>
              </>
            )}
            {rec.limitations.length > 0 && (
              <>
                <h3 className="mt-4 text-[1.125rem]">What to keep in mind</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-[0.9375rem] text-muted">{rec.limitations.map((l) => <li key={l.code}>{l.text}</li>)}</ul>
              </>
            )}

            <h3 className="mt-4 text-[1.125rem]">The facts behind it</h3>
            <dl className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-[0.9375rem]">
              {f.currentUnitPrice && (<><dt className="text-muted">Shelf price, per {basis}</dt><dd className="font-num text-right">{formatSGD(f.currentUnitPrice.displayValue)}</dd></>)}
              {f.avgPaidUnitPrice && (<><dt className="text-muted">You usually pay, per {basis}</dt><dd className="font-num text-right">{formatSGD(f.avgPaidUnitPrice.displayValue)}</dd></>)}
              {f.minPaidUnitPrice && (<><dt className="text-muted">Lowest you paid, per {basis}</dt><dd className="font-num text-right">{formatSGD(f.minPaidUnitPrice.displayValue)}</dd></>)}
              {f.pctDiffVsAvgPaid !== undefined && (<><dt className="text-muted">Shelf vs what you usually pay</dt><dd className="font-num text-right">{f.pctDiffVsAvgPaid < 0 ? "−" : "+"}{Math.abs(Math.round(f.pctDiffVsAvgPaid * 100))}%</dd></>)}
              {f.market90dMedian && (<><dt className="text-muted">Typical shelf price, 90 days</dt><dd className="font-num text-right">{formatSGD(f.market90dMedian.displayValue)}</dd></>)}
              {f.marketPercentile !== undefined && (<><dt className="text-muted">Cheaper than this share of shelf days</dt><dd className="font-num text-right">{Math.round((1 - f.marketPercentile) * 100)}%</dd></>)}
              <dt className="text-muted">Purchases / days of shelf prices</dt><dd className="font-num text-right">{f.nPaid} / {f.nMarketDays}</dd>
            </dl>
            <p className="mt-3 text-[0.8125rem] text-muted">Shelf prices are market prices from store websites or entered by you; paid prices come from your approved receipts. A saving is potential until you buy it.</p>
          </Panel>
        </Section>

        <Section title="Price history" className="lg:order-3 lg:col-span-2">
          <Panel>
            {series && series.points.length >= 2 ? (
              <>
                <PriceWatch data={series.points} caption={series.caption} per={series.per} />
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
                  <li className="flex items-center gap-1.5"><span aria-hidden className="h-[3px] w-4 bg-[var(--chart-peri-1)]" /> What you paid, monthly average</li>
                  <li className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-4 bg-[var(--chart-peri-2)]" /> Lowest shelf price</li>
                  <li className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-4 bg-[var(--chart-peri-3)]" /> Highest shelf price</li>
                </ul>
                {!series.hasMarket && <p className="mt-1 text-[0.8125rem] text-muted">No shelf prices tracked for this product yet, so only what you paid is shown.</p>}
                <p className="mt-1 text-[0.8125rem] text-muted">Shelf prices are weekly, after store offers; member prices not included. Hover or tap a point for the store.</p>
              </>
            ) : (
              <p className="text-[1rem] text-muted">Not enough history for a chart yet. It needs at least two prices, from receipts or store listings.</p>
            )}
          </Panel>
        </Section>

        <Section title="When you will need it again" className="lg:order-4">
          <Panel>
            <p className="text-[1rem]">{replText}</p>
            {stats && (
              <p className="mt-2 text-[0.9375rem] text-muted">
                Bought {stats.purchaseCount} {stats.purchaseCount === 1 ? "time" : "times"}, {stats.totalQuantity} in total, last on {formatDate(stats.lastPurchasedAt)}. Lowest paid{" "}
                <span className="font-num text-text">{formatSGD(stats.lowestPaid.unitPrice.displayValue)}</span> at {retailerName(ds, stats.lowestPaid.retailerId)}, highest{" "}
                <span className="font-num text-text">{formatSGD(stats.highestPaid.unitPrice.displayValue)}</span> at {retailerName(ds, stats.highestPaid.retailerId)}, per {basis}.
              </p>
            )}
          </Panel>
        </Section>

        <Section title="Store pages" className="lg:order-5">
          <StoreLinks key={productId} productId={productId} />
        </Section>

        <Section title="Prices you entered" className="lg:order-5">
          <ManualPrices key={productId} productId={productId} />
        </Section>

        <Section title="Product details" className="lg:order-5">
          <Panel>
            <details>
              <summary className="min-h-11 cursor-pointer py-2.5 text-[1rem] font-medium">Edit name, brand, pack size or category</summary>
              <div className="mt-3">
                <ProductForm key={productId} existing={p} submitLabel="Save changes" />
              </div>
            </details>
          </Panel>
        </Section>

        <Section title="Barcodes and how we know" className="lg:order-5">
          <Panel>
            <p className="text-[1rem]">
              Identified by <span className="font-semibold">{SOURCE_LABEL[p.identSource] ?? p.identSource}</span>,{" "}
              <span className="font-num">{Math.round(p.identConfidence * 100)}%</span> sure.
            </p>
            {p.barcodes.length ? (
              <ul className="mt-3 divide-y divide-hairline">
                {p.barcodes.map((b) => (
                  <li key={b.barcode} className="py-2">
                    <span className="font-num text-[1rem]">{gtinShown(b.barcode)}</span>
                    <span className="block text-[0.875rem] text-muted">
                      {b.packagingNote ?? "Main pack"}, {SOURCE_LABEL[b.source] ?? b.source}, <span className="font-num">{Math.round(b.confidence * 100)}%</span> sure
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[0.9375rem] text-muted">{p.isVariableWeight ? "No barcode: this is sold loose or by weight, so receipts identify it." : "No barcode saved for this product."}</p>
            )}
          </Panel>
        </Section>

        <Section title="Your purchases" className="lg:order-6 lg:col-span-2">
          {lines.length ? (
            <Panel flush>
              <ul className="divide-y divide-hairline">
                {lines.map((l) => (
                  <li key={l.line.id} className="flex items-start justify-between gap-4 px-4 py-3 sm:grid sm:grid-cols-[7rem_minmax(0,1fr)_6rem_6rem_11rem] sm:items-baseline">
                    <div className="min-w-0 sm:contents">
                      <span className="block text-[1rem] font-semibold sm:font-normal">{formatDate(l.date)}</span>
                      <span className="block text-[0.9375rem] text-muted sm:text-text">
                        {l.purchase.receiptId ? (
                          <Link href={receiptHref(l.purchase.receiptId)} className="hit-24 underline decoration-accent decoration-2 underline-offset-[0.2em]">{retailerName(ds, l.purchase.retailerId)}</Link>
                        ) : retailerName(ds, l.purchase.retailerId)}
                        <span className="font-num sm:hidden">, {l.line.quantity} {l.line.quantity === 1 ? "pack" : "packs"}</span>
                      </span>
                      <span className="font-num hidden text-right text-[0.9375rem] sm:block">{l.line.quantity} {l.line.quantity === 1 ? "pack" : "packs"}</span>
                    </div>
                    <div className="shrink-0 text-right sm:contents">
                      <span className="font-num block text-[1rem] sm:text-right">{formatSGD(l.netCents / 100)}</span>
                      <span className="font-num block text-[0.875rem] text-muted sm:text-right">
                        {l.line.unitPrice ? `${formatSGD(l.line.unitPrice.displayValue)} ${l.line.unitPrice.displayBasis.label}` : ""}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : (
            <Panel>
              <p className="text-[1rem] font-semibold">Never bought</p>
              <p className="mt-1 text-[0.9375rem] text-muted">There is no purchase history, so Nooki will not guess. Scan the receipt when you buy it.</p>
            </Panel>
          )}
          <p className="mt-2 text-[0.8125rem] text-muted">Price paid is after discounts and any share of receipt-level discounts.</p>
        </Section>
      </ScreenGrid>
    </div>
  );
}
