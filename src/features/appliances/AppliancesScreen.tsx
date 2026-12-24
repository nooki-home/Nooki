"use client";

import { applianceHref, assetHref } from "@/lib/view/routes";
import Link from "next/link";
import { ChevronRight, ShieldCheck, Wrench } from "lucide-react";
import { useDataset } from "@/components/data/StoreProvider";
import { upcomingAssetEvents } from "@/core/selectors/selectors";
import { recommendAppliance } from "@/core/buyNow/buyNow";
import { formatSGD } from "@/lib/format";
import { applianceById, applianceTitle, bestAnyOffer, bestOnlineOffer } from "@/lib/appliances";
import { dueWords } from "@/lib/view/dates";
import { ScreenGrid, ScreenHeader, Section, Panel, EmptyNote } from "@/components/layout/Screen";
import { Verdict } from "@/components/tag/Verdict";
import { QuoteForm } from "./QuoteForm";
import { AddModelForm, NewShortlistForm } from "./CatalogueForms";
import { RemoveShortlist } from "./RemoveShortlist";

export function AppliancesScreen() {
  const ds = useDataset();
  if (!ds.appliances.length && !ds.assets.length && !ds.shortlists.length) {
    return (
      <>
        <ScreenHeader title="Appliances" subline="Fridges, washers and air-conditioners you are weighing, and what you already own." />
        <div className="max-w-xl space-y-4">
          <Panel flush>
            <EmptyNote title="No appliances yet" body="Models you are weighing and appliances you own will show here." action={{ href: "/appliances/assets", label: "Register one you own" }} />
          </Panel>
          <h2 className="pt-3 text-[1.5rem] leading-tight">Add a model you are weighing</h2>
          <AddModelForm />
        </div>
      </>
    );
  }
  return <Appliances />;
}

function Appliances() {
  const ds = useDataset();
  const open = ds.shortlists.filter((s) => s.status === "open");
  const watchedIds = ds.appliances.map((a) => a.id);
  const events = upcomingAssetEvents(ds);
  const next = events[0];

  const strip = [
    { n: String(open.length), label: open.length === 1 ? "shortlist open" : "shortlists open", href: "#shortlists" },
    { n: String(watchedIds.length), label: watchedIds.length === 1 ? "model followed" : "models followed", href: "#watched" },
    { n: String(ds.assets.filter((a) => a.status === "active").length), label: "assets registered", href: "/appliances/assets" },
    next && next.daysUntil < 0
      ? { n: String(-next.daysUntil), label: next.daysUntil === -1 ? "day overdue, next reminder" : "days overdue, next reminder", href: "#upcoming" }
      : next && next.daysUntil === 0
        ? { n: "Today", label: "next reminder", href: "#upcoming" }
        : { n: next ? String(next.daysUntil) : "None", label: next ? (next.daysUntil === 1 ? "day to next reminder" : "days to next reminder") : "reminders coming", href: "#upcoming" },
  ];

  return (
    <ScreenGrid>
      <ScreenHeader title="Appliances" subline="Fridges, washers and air-conditioners you are weighing, and what you already own.">
        <nav aria-label="Appliances at a glance" className="sheet grid grid-cols-2 divide-x divide-hairline sm:grid-cols-4">
          {strip.map((s) => (
            <Link key={s.label} href={s.href} className="group px-3 py-3 hover:bg-surface-2 sm:px-5 sm:py-4">
              <span className="font-display block text-[2.25rem] leading-none tracking-[-0.02em]">{s.n}</span>
              <span className="mt-2 block text-[0.875rem] font-medium leading-tight text-muted group-hover:text-text">{s.label}</span>
            </Link>
          ))}
        </nav>
      </ScreenHeader>

      <Section id="shortlists" title="Open shortlists" action={{ href: "/appliances/compare", label: "Compare" }}>
        {open.length === 0 ? (
          <div className="space-y-4">
            <Panel flush><EmptyNote title="No open shortlists" body="Open a model and choose Add to shortlist." /></Panel>
            <NewShortlistForm />
          </div>
        ) : (
          <div className="space-y-4">
            {open.map((s) => (
              <Panel key={s.id} flush>
                <div className="border-b border-hairline px-4 py-3">
                  <h3 className="text-[1.125rem] leading-tight">{s.name}</h3>
                  <p className="text-[0.875rem] text-muted">
                    {s.urgency === "replace_broken" ? "Replacing a broken one" : s.urgency === "planned" ? "Planned purchase" : "Just browsing"}
                    {s.budgetMax !== undefined && <>, budget up to <span className="font-num text-text">{formatSGD(s.budgetMax)}</span></>}
                  </p>
                </div>
                <ul className="divide-y divide-hairline">
                  {[...s.items].sort((a, b) => a.rank - b.rank).map((it) => {
                    const a = applianceById(ds, it.productId);
                    if (!a) return null;
                    const offer = bestAnyOffer(ds, a.id);
                    const rec = recommendAppliance(a.id, ds, ds.now, s.urgency);
                    return (
                      <li key={it.productId}>
                        <Link href={applianceHref(a.id)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                          <span className="min-w-0 flex-1">
                            <span className="block text-[1rem] font-semibold leading-snug">{applianceTitle(a)}</span>
                            <span className="block text-[0.875rem] text-muted">
                              {offer ? (
                                <>Best offer <span className="font-num text-text">{formatSGD(offer.landed)}</span> landed at {offer.retailer}, {offer.manual ? "in-store, manual" : "online"}, seen {offer.seen}</>
                              ) : "No current offer"}
                            </span>
                            <Verdict verdict={rec.verdict} className="mt-1 block" />
                          </span>
                          <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <RemoveShortlist shortlist={s} />
              </Panel>
            ))}
            <NewShortlistForm />
          </div>
        )}
      </Section>

      <Section id="watched" title="Models and prices" action={{ href: "/appliances/compare", label: "Compare shortlist" }}>
        <Panel flush>
          <ul className="divide-y divide-hairline">
            {watchedIds.length === 0 && <li><EmptyNote title="No models yet" body="Add a model below to follow its prices." /></li>}
            {watchedIds.map((id) => {
              const a = applianceById(ds, id);
              const o = bestOnlineOffer(ds, id);
              if (!a) return null;
              return (
                <li key={id}>
                  <Link href={applianceHref(id)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[1rem] font-semibold leading-snug">{applianceTitle(a)}</span>
                      <span className="block text-[0.875rem] text-muted">{a.modelNumber}</span>
                    </span>
                    <span className="shrink-0 text-right text-[0.875rem] text-muted">
                      {o ? (
                        <>
                          <span className="font-num block text-[0.9375rem] text-text">{formatSGD(o.landed)} landed</span>
                          {o.retailer}, seen {o.seen}
                        </>
                      ) : "No fresh online price"}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Panel>
        <p className="mt-2.5 text-[0.8125rem] text-muted">Landed price is the shelf price after offers plus delivery and installation where the store states them.</p>
      </Section>

      <Section id="upcoming" title="Warranty and maintenance coming up" action={{ href: "/appliances/assets", label: "Asset register" }}>
        <Panel flush>
          {events.length === 0 ? (
            <EmptyNote title="Nothing due soon" body="Warranty ends and maintenance tasks inside 60 days show here." action={{ href: "/appliances/assets", label: "Open the register" }} />
          ) : (
            <ul className="divide-y divide-hairline">
              {events.map((e) => {
                const Icon = e.kind === "warranty_expiry" ? ShieldCheck : Wrench;
                return (
                  <li key={`${e.assetId}-${e.dueOn}-${e.title}`}>
                    <Link href={assetHref(e.assetId)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                      <Icon className="size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[1rem] font-semibold leading-snug">{e.title}</span>
                        <span className="block text-[0.875rem] text-muted">{e.assetName}</span>
                      </span>
                      <span className="shrink-0 text-right text-[0.9375rem] font-semibold">{dueWords(e.dueOn, ds.today)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </Section>

      <Section title="Add a model">
        <AddModelForm />
      </Section>

      {ds.appliances.length > 0 && (
        <Section id="quote" title="Log an in-store quote">
          <QuoteForm />
        </Section>
      )}
    </ScreenGrid>
  );
}
