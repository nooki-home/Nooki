import { dataset as ds } from "@/data";
import { recommendAppliance } from "@/lib/buyNow";
import type { ApplianceBuyNowFacts } from "@/domain/types";
import { annualEnergyCost, applianceById, applianceTitle, bestAnyOffer, ENERGY_WORDS } from "@/lib/appliances";
import { ScreenHeader } from "@/components/layout/Screen";
import { CompareView, type CompareList } from "@/components/appliances/CompareView";

export const metadata = { title: "Compare appliances" };

export default function ComparePage() {
  const lists: CompareList[] = ds.shortlists
    .filter((s) => s.status === "open")
    .map((s) => ({
      id: s.id,
      name: s.name,
      items: [...s.items]
        .sort((a, b) => a.rank - b.rank)
        .flatMap((it) => {
          const a = applianceById(it.productId);
          if (!a) return [];
          const offer = bestAnyOffer(a.id);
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
            energyCost: annualEnergyCost(a),
            verdict: rec.verdict,
            low6m: f.min180d,
            note: it.notes,
          }];
        }),
    }));
  return (
    <>
      <ScreenHeader title="Compare" subline="Side by side, from your shortlist." />
      <CompareView lists={lists} />
    </>
  );
}
