"use client";

import { productHref, receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import clsx from "clsx";
import { useState } from "react";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { toSgtIso } from "@/core/dates";
import type { RecordData } from "@/core/schema/index";
import { kindLabel, safeLink, withReadAt } from "./alerts";
import { monthlySpendByCategory, potentialVsRealisedSavings, reviewQueue, risingPrices, spendByRetailer } from "@/core/selectors/selectors";
import { monthName } from "@/core/dates";
import type { Dataset } from "@/core/domain/dataset";
import type { SavingsEntry } from "@/core/domain/types";
import { formatDate, formatRelative, formatSGD } from "@/lib/format";
import { KIND_LABEL, SPEND_GROUPS, quietWords, thresholdWords } from "@/lib/insights";
import { appRoute } from "@/lib/view/deepLink";
import { productName, quantityLabel, retailerName } from "@/lib/view/names";
import { groceriesMonthToDate } from "@/lib/view/spend";
import { Panel, ScreenGrid, ScreenHeader, Section, EmptyNote } from "@/components/layout/Screen";
import { SpendPanel } from "@/components/insights/SpendPanel";
import { AlertsInbox, type AlertItem } from "@/components/insights/AlertsInbox";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat("en-SG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Singapore" }).format(new Date(iso));

/* ---------- pieces ---------- */

function SavingsList({ ds, entries, kind }: { ds: Dataset; entries: SavingsEntry[]; kind: "potential" | "realised" }) {
  const receiptDate = (e: SavingsEntry) => ds.purchases.flatMap((p) => p.lines.map((l) => ({ p, l }))).find((x) => x.l.id === e.purchaseLineId);
  if (entries.length === 0) {
    return <p className="px-4 py-4 text-[0.9375rem] text-muted">{kind === "realised" ? "None yet. A saving counts once a receipt shows you paid less." : "No cheaper prices right now."}</p>;
  }
  return (
    <ul className="divide-y divide-hairline">
      {entries.slice(0, 5).map((e) => {
        const usual = e.baselineUnitPrice * e.baseQuantity;
        const other = e.compareUnitPrice * e.baseQuantity;
        const evidence = kind === "realised" ? receiptDate(e) : undefined;
        const obs = kind === "potential" ? ds.observations.find((o) => o.id === e.priceObservationId) : undefined;
        return (
          <li key={e.id} className="px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <Link href={productHref(e.productId)} className="hit-24-block min-w-0 text-[1rem] font-semibold leading-snug hover:underline">
                {productName(ds, e.productId)}
              </Link>
              <span className="font-num shrink-0 text-[1rem] text-text">{formatSGD(e.amount)}</span>
            </div>
            <p className="mt-0.5 text-[0.875rem] text-muted">
              {kind === "realised" ? "Paid" : "Shelf price"} <span className="font-num text-text">{formatSGD(other)}</span> for {quantityLabel(ds, e.productId, e.baseQuantity) || "the same amount"} vs your usual{" "}
              <span className="font-num text-text">{formatSGD(usual)}</span>
            </p>
            <p className="mt-0.5 text-[0.8125rem] text-muted">
              {evidence ? (
                evidence.p.receiptId ? (
                  <>
                    Receipt:{" "}
                    <Link href={receiptHref(evidence.p.receiptId)} className="hit-24 text-text underline underline-offset-2">
                      {retailerName(ds, evidence.p.retailerId)}, {formatDate(evidence.p.purchasedAt)}
                    </Link>
                  </>
                ) : (
                  <>Entered by hand: {retailerName(ds, evidence.p.retailerId)}, {formatDate(evidence.p.purchasedAt)}</>
                )
              ) : obs ? (
                <>
                  {retailerName(ds, obs.retailerId)}, seen {formatRelative(obs.observedAt, ds.now)}
                </>
              ) : null}
              {e.attributedToAlert && <>, after a price-drop alert</>}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

const Figure = ({ n, label, note, accent }: { n: string; label: string; note?: string; accent?: boolean }) => (
  <div className="px-3 py-3 sm:px-5 sm:py-4">
    <span className={clsx("font-display block text-[2rem] leading-none tracking-[-0.02em] sm:text-[2.25rem]", accent ? "text-accent-text" : "text-text")}>{n}</span>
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
  const rising = risingPrices(ds);
  const pending = reviewQueue(ds).actionCount;

  const alerts: AlertItem[] = [...ds.notifications]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((n) => {
      const d = n.deliveries[0];
      return {
        id: n.id,
        title: n.title,
        body: n.body,
        kind: kindLabel(KIND_LABEL, n.eventType),
        channel: d ? "Telegram" : "In-app",
        delivery: d && d.status !== "sent" ? (d.status === "failed" ? "not delivered" : d.status) : undefined,
        when: `${formatDate(n.createdAt)}, ${timeOf(n.createdAt)}`,
        href: safeLink(n.deepLink ? appRoute(n.deepLink) : undefined),
        unread: !n.readAt,
      };
    });
  const channel = ds.notificationChannels.find((c) => c.kind === "telegram");
  const prefs = ds.notificationPreferences.filter((p) => p.enabled);
  const off = ds.notificationPreferences.filter((p) => !p.enabled);

  const period = `${formatDate(savings.periodStart)} to ${formatDate(savings.periodEnd)}`;
  return (
    <ScreenGrid>
      <ScreenHeader title="Insights" subline={`Spending, savings and alerts, up to ${formatDate(ds.today)}.`}>
        <div className="sheet grid grid-cols-2 divide-hairline max-lg:[&>*:nth-child(n+3)]:border-t max-lg:[&>*:nth-child(n+3)]:border-hairline max-lg:[&>*:nth-child(even)]:border-l max-lg:[&>*:nth-child(even)]:border-hairline lg:grid-cols-4 lg:divide-x">
          <Figure n={formatSGD(spend.spend)} label={`Groceries in ${monthName(spend.month)}`} note="month so far" />
          <Figure
            n={last ? formatSGD(Math.abs(delta)) : "n/a"}
            label={last ? `${delta < 0 ? "Under" : "Over"} the same days of ${monthName(last.month)}` : "Last month"}
            note={last ? `${monthName(last.month)} was ${formatSGD(last.full)} in full` : undefined}
          />
          <Figure n={formatSGD(savings.potential.total)} label="Potential savings" note="if you buy at today’s prices" accent />
          <Figure n={formatSGD(savings.realised.total)} label="Realised savings" note="proven by receipts" />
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
              {pending > 0 && <span className="text-muted">; {pending} {pending === 1 ? "receipt is" : "receipts are"} waiting for a check and not counted</span>}.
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
                  <span className="shrink-0">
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
          <p className="mt-3 text-[0.8125rem] text-muted">All checked receipts to date, plus appliance purchases.</p>
        </Panel>
        )}
      </Section>

      <Section id="savings" className="lg:col-span-2" title="Savings">
        <p className="mb-3 max-w-[60ch] text-[1rem] text-muted">
          Potential is a cheaper price on the shelf today; it only becomes realised when a later receipt shows you paid it. The two are never added together.
        </p>
        <div className="grid gap-6 lg:grid-cols-2 lg:gap-10">
          {(["potential", "realised"] as const).map((k) => {
            const grp = savings[k];
            return (
              <div key={k} className="sheet flex flex-col">
                <div className="flex items-baseline justify-between gap-3 border-b border-hairline px-4 py-3">
                  <h3 className="text-[1.25rem]">{k === "potential" ? "Potential savings" : "Realised savings"}</h3>
                  <span className={clsx("font-display text-[1.75rem] leading-none", k === "potential" ? "text-accent-text" : "text-text")}>{formatSGD(grp.total)}</span>
                </div>
                <p className="px-4 pt-2 text-[0.8125rem] text-muted">
                  {k === "potential" ? "Not yet saved. Based on today’s best shelf price." : `Saved on receipts, ${period}.`} {grp.entries.length} {grp.entries.length === 1 ? "item" : "items"}
                  {grp.entries.length > 5 && ", top 5 shown"}.
                </p>
                <SavingsList ds={ds} entries={grp.entries} kind={k} />
              </div>
            );
          })}
        </div>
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
                        Last 75 days ({r.nRecent} buys) vs before ({r.nPrior} buys)
                      </span>
                    </span>
                    <span className="font-num shrink-0 text-[1rem] font-semibold text-text">+{(r.pctChange * 100).toFixed(1)}%</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <p className="mt-2.5 text-[0.8125rem] text-muted">What you paid, not shelf prices: the last 75 days against everything you paid before, for items bought at least twice in each.</p>
      </Section>

      <Section id="alerts" className="lg:col-span-2" title="Alerts">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] lg:items-start lg:gap-10">
          <AlertsInbox items={alerts} onRead={(ids) => void markRead(ids)} readOnly={mode === "sample" || !store} error={readError} />
          <Panel>
            <h3 className="text-[1.25rem]">Telegram</h3>
            {channel ? (
              <p className="mt-1 text-[0.9375rem]">
                <span className="font-semibold text-text">{channel.displayName}</span>
                <span className="block text-muted">
                  {channel.enabled ? "Connected" : "Switched off"}
                  {channel.verifiedAt && <>, linked {formatDate(channel.verifiedAt)}</>}
                </span>
              </p>
            ) : (
              <p className="mt-1 text-[0.9375rem] text-muted">Not connected. Alerts stay in this inbox.</p>
            )}
            <h3 className="mt-4 text-[1rem]">You are told about</h3>
            <ul className="mt-1 space-y-1.5 text-[0.9375rem]">
              {prefs.map((p) => (
                <li key={p.eventType}>{thresholdWords(p) ?? kindLabel(KIND_LABEL, p.eventType)}</li>
              ))}
            </ul>
            {off.length > 0 && (
              <p className="mt-3 text-[0.8125rem] text-muted">Switched off: {off.map((p) => kindLabel(KIND_LABEL, p.eventType).toLowerCase()).join(", ")}.</p>
            )}
            {prefs[0] && <p className="mt-2 text-[0.8125rem] text-muted">{quietWords(prefs[0])}</p>}
            <Link href="/settings" className="mt-3 inline-flex min-h-11 items-center text-[0.9375rem] font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em]">
              Change alert settings
            </Link>
          </Panel>
        </div>
      </Section>
    </ScreenGrid>
  );
}
