"use client";

import { useDataset } from "@/components/data/StoreProvider";
import { recommendAppliance } from "@/core/buyNow/buyNow";
import type { ApplianceBuyNowFacts } from "@/core/domain/types";
import { annualEnergyCost, applianceById, applianceTitle, bestAnyOffer, ENERGY_WORDS } from "@/lib/appliances";
import { EmptyNote, Panel, ScreenHeader } from "@/components/layout/Screen";
import { CompareView, type CompareList } from "@/components/appliances/CompareView";
import { TrackedModels } from "@/components/appliances/CompareCard";

export function CompareScreen() {
  const ds = useDataset();
  const lists: CompareList[] = ds.shortlists
    .filter((s) => s.status === "open")
    .map((s) => ({
      id: s.id,
      name: s.name,
      items: [...s.items]
        .sort((a, b) => a.rank - b.rank)
        .flatMap((it) => {
          const a = applianceById(ds, it.productId);
          if (!a) return [];
          const offer = bestAnyOffer(ds, a.id);
          const rec = recommendAppliance(a.id, ds, ds.now, s.urgency);
          const f = rec.facts as ApplianceBuyNowFacts;
          const sp = a.spec;
          return [{
            id: a.id,
            title: applianceTitle(a),
            model: a.modelNumber,
            landed: offer?.landed,
            offerAt: offer ? `${offer.retailer}, ${offer.manual ? "in-store, manual" : "online"}, seen ${offer.seen}` : undefined,
            capacity: sp.capacityL ? `${sp.capacityL} L` : sp.capacityKg ? `${sp.capacityKg} kg` : sp.coolingBtu ? `${sp.coolingBtu} BTU` : undefined,
            width: sp.dimensionsMm?.w,
            size: sp.dimensionsMm ? `${sp.dimensionsMm.w} x ${sp.dimensionsMm.h} x ${sp.dimensionsMm.d} mm` : undefined,
            noise: sp.noiseDb,
            energyTicks: sp.energyTicks,
            energyWords: ENERGY_WORDS(sp.energyTicks),
            warrantyMonths: sp.standardWarrantyMonths,
            energyCost: annualEnergyCost(ds, a),
            verdict: rec.verdict,
            low6m: f.min180d,
            note: it.notes,
          }];
        }),
    }));
  return (
    <>
      <ScreenHeader title="Compare" subline="Side by side, from your shortlist." />
      {lists.length === 0 ? (
        <Panel flush className="max-w-xl">
          {ds.appliances.length > 0 ? (
            <>
              <EmptyNote title="Nothing to compare yet" body="Open a model below and add it to a shortlist. Models on the same shortlist appear side by side here." />
              <TrackedModels ds={ds} />
            </>
          ) : (
            <EmptyNote title="Nothing to compare yet" body="Nooki tracks no appliance models yet, so there is nothing to put side by side." />
          )}
        </Panel>
      ) : (
        <CompareView lists={lists} />
      )}
    </>
  );
}
