"use client";

import { productHref, receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import clsx from "clsx";
import { useState } from "react";
import { showSampleNotice } from "@/components/ui/SampleNotice";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { toSgtIso } from "@/core/dates";
import type { RecordData } from "@/core/schema/index";
import { kindLabel, safeLink, withReadAt } from "./alerts";
import { monthlySpendByCategory, potentialVsRealisedSavings, reviewQueue, risingPrices, spendByRetailer } from "@/core/selectors/selectors";
import { monthName } from "@/core/dates";
import type { Dataset } from "@/core/domain/dataset";
import type { SavingsEntry } from "@/core/domain/types";
import { formatDate, formatSGD, readableDates } from "@/lib/format";
import { plainDetail } from "@/lib/capture";
import { KIND_LABEL, SPEND_GROUPS } from "@/lib/insights";
import { appRoute } from "@/lib/view/deepLink";
import { amountBought, productName, retailerName } from "@/lib/view/names";
import { groceriesMonthToDate } from "@/lib/view/spend";
import { Panel, ScreenGrid, ScreenHeader, Section, EmptyNote } from "@/components/layout/Screen";
import { SpendPanel } from "@/components/insights/SpendPanel";
import { AlertsInbox, type AlertItem } from "@/components/insights/AlertsInbox";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat("en-SG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Singapore" }).format(new Date(iso));

/* ---------- pieces ---------- */

function SavingsList({ ds, entries }: { ds: Dataset; entries: SavingsEntry[] }) {
  if (entries.length === 0) return <p className="px-4 py-4 text-[0.9375rem] text-muted">None yet. A saving counts once a receipt shows you paid less.</p>;
  const lines = ds.purchases.flatMap((p) => p.lines.map((l) => ({ p, l })));
  return (
    <ul className="divide-y divide-hairline">
      {entries.slice(0, 5).map((e) => {
        const p = lines.find((x) => x.l.id === e.purchaseLineId)?.p;
        const where = p && `${retailerName(ds, p.retailerId)}, ${formatDate(p.purchasedAt)}`;
        return (
          <li key={e.id} className="px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <Link href={productHref(e.productId)} className="hit-24-block min-w-0 text-[1rem] font-semibold leading-snug hover:underline">
                {productName(ds, e.productId)}
              </Link>
              <span className="font-num shrink-0 text-[1rem] text-text">{formatSGD(e.amount)}</span>
            </div>
            <p className="mt-0.5 text-[0.875rem] text-muted">
              Paid <span className="font-num text-text">{formatSGD(e.compareUnitPrice * e.baseQuantity)}</span> for {amountBought(ds, e.productId, e.baseQuantity)}, usually{" "}
              <span className="font-num text-text">{formatSGD(e.baselineUnitPrice * e.baseQuantity)}</span>
            </p>
            {p && where && (
              <p className="mt-0.5 text-[0.8125rem] text-muted">
                {p.receiptId ? <>Receipt: <Link href={receiptHref(p.receiptId)} className="hit-24 text-text underline underline-offset-2">{where}</Link></> : <>Entered by hand: {where}</>}
                {e.attributedToAlert && <>, after a price-drop alert</>}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const Figure = ({ n, label, note, accent }: { n: string; label: string; note?: string; accent?: boolean }) => (
  <div className="px-3 py-3 sm:px-5 sm:py-4">
    <span className={clsx("font-display block leading-none tracking-[-0.02em] sm:text-[2.25rem]", n.length > 8 ? "text-[1.1875rem]" : "text-[1.4375rem]", accent ? "text-positive" : "text-text")}>{n}</span>
    <span className="mt-2 block text-[0.875rem] font-medium leading-tight text-muted">{label}</span>
    {note && <span className="mt-0.5 block text-[0.8125rem] leading-tight text-muted">{note}</span>}
  </div>
);

export function InsightsScreen() {
  const ds = useDataset();
  if (!ds.purchases.length && !ds.notifications.length) {
    return (
      <>
        <ScreenHeader title="Insights" subline="Spending, savings and alerts." />
        <Panel flush className="max-w-xl">
          <EmptyNote title="Nothing to report yet" body="Spending and savings come from checked receipts. Alerts land here too." action={{ href: "/capture", label: "Add a receipt" }} />
        </Panel>
      </>
    );
  }
  return <Insights />;
}

function Insights() {
  const ds = useDataset();
  const { mode, store } = useAppData();
  const [readError, setReadError] = useState<string>();
  const markRead = async (ids: string[]) => {
    if (mode === "sample") return showSampleNotice();
    if (!store) return;
    setReadError(undefined);
    try {
      const readAt = toSgtIso(Date.now());
      for (const id of ids) {
        const n = store.dataset().notifications.find((x) => x.id === id);
        if (n && !n.readAt) await store.put("notification", { id, data: withReadAt(n, readAt) as RecordData<"notification"> });
      }
    } catch (e) {
      setReadError(`Could not save: ${e instanceof Error ? e.message : "unknown error"}`);
    }
  };
  const hasSpend = ds.purchases.length > 0;
  const months = monthlySpendByCategory(ds);
  const spendRows = months.map((m) => {
    const row: Record<string, number | string> = { month: monthName(m.month, true) + (m.partial ? "*" : "") };
    for (const g of SPEND_GROUPS) row[g.key] = +g.cats.reduce((s, c) => s + (m.byCategory[c] ?? 0), 0).toFixed(2);
    return row as { month: string } & Record<string, number>;
  });
  const applianceBuys = months
    .map((m, idx) => ({ idx, label: monthName(m.month), amount: formatSGD(m.appliances), v: m.appliances }))
    .filter((m) => m.v > 0)
    .map(({ idx, label, amount }) => ({ idx, label, amount }));
  const spend = groceriesMonthToDate(ds);
  const last = spend.last;
  const delta = last ? spend.spend - last.sameDays : 0;

  const stores = spendByRetailer(ds);
  const topSpend = stores[0]?.spend ?? 0;
  const savings = potentialVsRealisedSavings(ds);
  const saved = savings.realised.entries;
  const rising = risingPrices(ds);
  const pending = reviewQueue(ds).actionCount;

  // A night when a store could not be read is for Settings (Stores Nooki checks), not for this inbox.
  const alerts: AlertItem[] = ds.notifications
    .filter((n) => n.eventType !== "scraper_alert")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((n) => {
      const d = n.deliveries[0];
      return {
        id: n.id,
        title: readableDates(n.title),
        body: readableDates(plainDetail(n.body)),
        kind: kindLabel(KIND_LABEL, n.eventType),
        delivery: d && d.status !== "sent" ? (d.status === "failed" ? "not sent to Telegram" : `Telegram: ${d.status}`) : undefined,
        when: `${formatDate(n.createdAt)}, ${timeOf(n.createdAt)}`,
        href: safeLink(n.deepLink ? appRoute(n.deepLink) : undefined),
        unread: !n.readAt,
      };
    });

  const period = `${formatDate(savings.periodStart)} to ${formatDate(savings.periodEnd)}`;
  return (
    <ScreenGrid>
      <ScreenHeader wide title="Insights" subline={`Spending, savings and alerts, up to ${formatDate(ds.today)}.`}>
        <div className="sheet grid grid-cols-3 divide-x divide-hairline">
          <Figure n={formatSGD(spend.spend)} label={`Groceries in ${monthName(spend.month)}`} note="month so far" />
          <Figure
            n={last ? formatSGD(Math.abs(delta)) : "n/a"}
            label={last ? `${delta < 0 ? "Less" : "More"} than the same days in ${monthName(last.month)}` : "Last month"}
            note={last ? `${monthName(last.month)} came to ${formatSGD(last.full)}` : undefined}
          />
          <Figure n={formatSGD(savings.realised.total)} label="Saved" note="against your usual prices" accent />
        </div>
      </ScreenHeader>

      <Section className="mt-9" title="Spending by month">
        {!hasSpend ? (
          <Panel flush>
            <EmptyNote title="No spending yet" body="Spending comes from checked receipts." action={{ href: "/capture", label: "Add a receipt" }} />
          </Panel>
        ) : (
        <SpendPanel
          rows={spendRows}
          series={SPEND_GROUPS}
          appliances={applianceBuys}
          summary={
            <>
              <span className="font-num text-text">{formatSGD(spend.spend)}</span> on groceries so far in {monthName(spend.month)}
              {pending > 0 && <span className="text-muted">; {pending} {pending === 1 ? "receipt is" : "receipts are"} still to check, so not counted</span>}.
            </>
          }
        />
        )}
      </Section>

      <Section title="Spending by store">
        {stores.length === 0 ? (
          <Panel flush>
            <EmptyNote title="No stores yet" body="Each store you have a checked receipt from shows here." />
          </Panel>
        ) : (
        <Panel>
          <ul className="space-y-3">
            {stores.map((s, i) => (
              <li key={s.retailerId}>
                <div className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
                  <span className={clsx("min-w-0", i === 0 && "font-semibold")}>{s.retailerName}</span>
                  {/* Read out by the bar's label below ("S$1,565.93, 52% of spending"), so not read twice run together. */}
                  <span aria-hidden className="shrink-0">
                    <span className="font-num text-text">{formatSGD(s.spend)}</span>
                    <span className="font-num ml-2 text-muted">{pct(s.share)}</span>
                  </span>
                </div>
                <div className="mt-1 h-3 bg-surface-2" role="img" aria-label={`${s.retailerName}: ${formatSGD(s.spend)}, ${pct(s.share)} of spending`}>
                  <div className="h-full" style={{ width: `${topSpend ? (s.spend / topSpend) * 100 : 0}%`, background: i === 0 ? "var(--color-accent)" : "var(--chart-ink-4)" }} />
                </div>
                <p className="mt-0.5 text-[0.8125rem] text-muted">
                  {s.purchases} {s.purchases === 1 ? "purchase" : "purchases"}, <span className="font-num">{formatSGD(s.avgBasket)}</span> on average
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[0.8125rem] text-muted">Everything so far: checked receipts and appliances.</p>
        </Panel>
        )}
      </Section>

      <Section id="savings" title="Savings">
        <Panel flush>
          <p className="border-b border-hairline px-4 py-3 text-[0.875rem] text-muted">
            What you paid below your usual price, {period}. {saved.length} {saved.length === 1 ? "item" : "items"}{saved.length > 5 && ", top 5 shown"}.
          </p>
          <SavingsList ds={ds} entries={saved} />
        </Panel>
      </Section>

      <Section title="Prices going up">
        <Panel flush>
          {rising.length === 0 ? (
            <EmptyNote title="Nothing rising" body="No product you buy often has got dearer lately." />
          ) : (
            <ul className="divide-y divide-hairline">
              {rising.slice(0, 6).map((r) => (
                <li key={r.productId}>
                  <Link href={productHref(r.productId)} className="flex items-start gap-3 px-4 py-3 hover:bg-surface-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem] font-semibold leading-snug">{r.productName}</span>
                      <span className="block text-[0.875rem] text-muted">
                        <span className="font-num text-text">{formatSGD(r.recent.displayValue)}</span> {r.recent.displayBasis.label}, was{" "}
                        <span className="font-num text-text">{formatSGD(r.prior.displayValue)}</span>
                      </span>
                      <span className="block text-[0.8125rem] text-muted">
                        Bought {r.nRecent} times lately, {r.nPrior} before that
                      </span>
                    </span>
                    <span className="font-num shrink-0 text-[1rem] font-semibold text-text">+{(r.pctChange * 100).toFixed(1)}%</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <p className="mt-2.5 text-[0.8125rem] text-muted">What you paid in the last 75 days against what you paid before that.</p>
      </Section>

      <Section id="alerts" className="lg:col-span-2" title="Alerts" action={{ href: "/settings", label: "Alert settings" }}>
        <AlertsInbox items={alerts} onRead={(ids) => void markRead(ids)} readOnly={!store} error={readError} />
      </Section>
    </ScreenGrid>
  );
}
