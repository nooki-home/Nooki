import Link from "next/link";
import { dataset as ds } from "@/data";
import { recommendAppliance } from "@/lib/buyNow";
import type { ApplianceBuyNowFacts } from "@/domain/types";
import { formatSGD, formatDate } from "@/lib/format";
import { annualEnergyCost, applianceById, applianceRetailers, applianceSeries, applianceTitle, ENERGY_WORDS, offersFor } from "@/lib/appliances";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { Verdict } from "@/components/tag/Verdict";
import { PriceWatch } from "@/components/charts/Charts";
import { ApplianceActions } from "@/components/appliances/ApplianceActions";
import { QuoteForm } from "@/components/appliances/QuoteForm";

/** Every id in the sample data is known at build time, so each page is pre-rendered. */
/** Static export: only the ids above exist. */
export const dynamicParams = false;

export function generateStaticParams() {
  return ds.appliances.map((a) => ({ id: a.id }));
}


export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = applianceById(id);
  return { title: a ? applianceTitle(a) : "Appliance not found" };
}

const feeWords = (n: number | undefined) => (n === undefined ? "not stated" : n === 0 ? "free" : formatSGD(n));

export default async function ApplianceDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = applianceById(id);
  if (!a) {
    return (
      <ScreenGrid>
        <ScreenHeader title="Appliance not found" />
        <div className="lg:col-span-2">
          <Panel flush>
            <EmptyNote title="We do not track that model" body="The link may be old, or the model was removed." action={{ href: "/appliances", label: "Back to appliances" }} />
          </Panel>
        </div>
      </ScreenGrid>
    );
  }

  const rec = recommendAppliance(a.id, ds);
  const facts = rec.facts as ApplianceBuyNowFacts;
  const offers = offersFor(a.id);
  const series = applianceSeries(a.id);
  const energy = annualEnergyCost(a);
  const s = a.spec;
  const specs: [string, string][] = [
    ["Model", a.modelNumber],
    ...(s.capacityL ? ([["Capacity", `${s.capacityL} L`]] as [string, string][]) : []),
    ...(s.capacityKg ? ([["Capacity", `${s.capacityKg} kg`]] as [string, string][]) : []),
    ...(s.coolingBtu ? ([["Cooling", `${s.coolingBtu.toLocaleString("en-SG")} BTU`]] as [string, string][]) : []),
    ["Energy rating (NEA)", ENERGY_WORDS(s.energyTicks)],
    ...(s.waterTicks ? ([["Water rating", `${s.waterTicks} of 4 ticks`]] as [string, string][]) : []),
    ...(s.annualKwh !== undefined ? ([["Energy use", `${s.annualKwh} kWh a year`]] as [string, string][]) : []),
    ...(s.dimensionsMm ? ([["Size (w x h x d)", `${s.dimensionsMm.w} x ${s.dimensionsMm.h} x ${s.dimensionsMm.d} mm`]] as [string, string][]) : []),
    ...(s.noiseDb ? ([["Noise", `${s.noiseDb} dB`]] as [string, string][]) : []),
    ["Manufacturer warranty", s.standardWarrantyMonths ? `${s.standardWarrantyMonths} months` : "Not listed"],
    ...Object.entries(s.extra ?? {}).map(([k, v]) => [k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()), typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)] as [string, string]),
  ];
  const shortlists = ds.shortlists
    .filter((sl) => sl.status === "open" && sl.categoryId === a.categoryId)
    .map((sl) => ({ id: sl.id, name: sl.name, has: sl.items.some((i) => i.productId === a.id) }));
  const chartPoints = series.length >= 3;

  return (
    <ScreenGrid>
      <ScreenHeader
        title={applianceTitle(a)}
        subline={
          <>
            {a.brand}, model {a.modelNumber}
            {facts.currentLandedPrice !== undefined && <>. Best offer <span className="font-num text-text">{formatSGD(facts.currentLandedPrice)}</span> landed</>}
          </>
        }
      >
        <p className="text-[0.9375rem]"><Link href="/appliances" className="underline decoration-accent decoration-2 underline-offset-[0.2em]">All appliances</Link></p>
      </ScreenHeader>

      <Section title="Key specs">
        <Panel flush>
          <dl className="divide-y divide-hairline">
            {specs.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 px-4 py-2.5 text-[0.9375rem]">
                <dt className="text-muted">{k}</dt>
                <dd className="font-num text-right text-text">{v}</dd>
              </div>
            ))}
            {energy !== undefined && (
              <div className="flex justify-between gap-4 px-4 py-2.5 text-[0.9375rem]">
                <dt className="text-muted">Estimated running cost a year</dt>
                <dd className="font-num text-right text-text">{formatSGD(energy)}</dd>
              </div>
            )}
          </dl>
        </Panel>
        {energy !== undefined && <p className="mt-2 text-[0.8125rem] text-muted">Running cost is the rated yearly energy use at S${ds.config.tariffSgdPerKwh.toFixed(2)} per kWh; real use varies.</p>}
        {s.specSourceUrl && <p className="mt-1 text-[0.8125rem] text-muted">Specs from the manufacturer listing.</p>}
      </Section>

      <Section title="Buy now check">
        <Panel>
          <Verdict verdict={rec.verdict} className="!text-[1.125rem]" />
          <p className="mt-1 text-[0.875rem] text-muted">Confidence: {rec.confidence === "none" ? "not enough data" : rec.confidence}. Worked out by Nooki&rsquo;s rules from landed prices over the last {facts.marketSpanDays} days, not a promise.</p>
          {rec.reasons.length > 0 && (
            <>
              <h3 className="mt-4 text-[1rem]">Why</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-[0.9375rem]">{rec.reasons.map((r) => <li key={r.code}>{r.text}</li>)}</ul>
            </>
          )}
          {facts.saleSoon && rec.reasons.every((r) => r.code !== "sale_season_soon") && (
            <p className="mt-3 text-[0.9375rem]">{facts.saleSoon.name} starts on {formatDate(facts.saleSoon.startsOn)}.</p>
          )}
          {rec.limitations.length > 0 && (
            <>
              <h3 className="mt-4 text-[1rem]">What this does not know</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-[0.9375rem] text-muted">{rec.limitations.map((l) => <li key={l.code}>{l.text}</li>)}</ul>
            </>
          )}
          {facts.min180d !== undefined && facts.median180d !== undefined && (
            <p className="mt-4 text-[0.875rem] text-muted">
              Landed price, last 6 months: lowest <span className="font-num text-text">{formatSGD(facts.min180d)}</span>, middle <span className="font-num text-text">{formatSGD(facts.median180d)}</span>.
            </p>
          )}
        </Panel>
      </Section>

      <Section className="lg:col-span-2" title="Offers across stores">
        <Panel flush>
          {offers.length === 0 ? (
            <EmptyNote title="No offers yet" body="No store listing is tracked for this model. Log an in-store quote below." />
          ) : (
            <ul className="divide-y divide-hairline">
              {offers.map((o, i) => (
                <li key={o.id} className="grid gap-x-6 gap-y-1 px-4 py-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)_auto] md:items-start">
                  <div>
                    <p className="text-[1rem] font-semibold">{o.retailer}</p>
                    <p className="text-[0.875rem] text-muted">
                      {o.label}, seen {o.seen}
                      {o.expired && ", quote expired"}
                    </p>
                    {i === 0 && !o.expired && <p className="text-[0.875rem] font-semibold text-accent-text">Lowest landed price</p>}
                  </div>
                  <p className="text-[0.875rem] text-muted">
                    Shelf <span className="font-num text-text">{formatSGD(o.shelf)}</span>
                    {o.effective !== o.shelf && <>, after offer <span className="font-num text-text">{formatSGD(o.effective)}</span></>}
                    . Delivery {feeWords(o.delivery)}, installation {feeWords(o.installation)}
                    {o.disposal !== undefined && <>, old unit removal {feeWords(o.disposal)}</>}.
                    {o.bundled.length > 0 && <> Includes {o.bundled.join(", ").toLowerCase()}.</>}
                    {o.promo && <> Offer: {o.promo}.</>}
                    {o.manual && <> Entered by hand from a store visit.</>}
                  </p>
                  <p className="md:text-right">
                    <span className="font-num font-display block text-[1.5rem] leading-none">{formatSGD(o.landed)}</span>
                    <span className="text-[0.8125rem] text-muted">landed</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <p className="mt-2 text-[0.8125rem] text-muted">Online prices come from store websites. In-store quotes are typed in by the household and never averaged with online prices.</p>
      </Section>

      <Section className="lg:col-span-2" title="Price history">
        <Panel>
          {chartPoints ? (
            <>
              <PriceWatch data={series} caption="Landed price per week, online stores only (S$)" per="unit" />
              <p className="mt-2 text-[0.8125rem] text-muted">Lowest and highest landed price each week across the stores Nooki checks, with the store named when you hover. In-store quotes are not drawn here.</p>
            </>
          ) : (
            <p className="text-[0.9375rem] text-muted">Not enough online price history yet to draw a chart.</p>
          )}
        </Panel>
      </Section>

      <Section title="Decide">
        <Panel>
          <ApplianceActions title={applianceTitle(a)} shortlists={shortlists} />
        </Panel>
      </Section>

      <Section title="Add an in-store quote">
        <QuoteForm
          retailers={applianceRetailers().map((r) => ({ id: r.id, label: r.name }))}
          appliances={[{ id: a.id, label: `${applianceTitle(a)}, ${a.modelNumber}` }]}
          defaultApplianceId={a.id}
        />
      </Section>
    </ScreenGrid>
  );
}
