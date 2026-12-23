import type { Dataset } from "@/core/domain/dataset";
import type { Appliance, Asset, ApplianceOfferExtras, Id, PriceObservation } from "@/core/domain/types";
import { formatDate, formatRelative } from "./format";
import { daysFrom } from "./view/dates";
import { retailerName } from "./view/names";

export const applianceRetailers = (ds: Dataset) => ds.retailers.filter((r) => r.sellsAppliance);
export const applianceById = (ds: Dataset, id: Id): Appliance | undefined => ds.appliances.find((a) => a.id === id);
export const applianceTitle = (a: Appliance) => [a.brand, a.name].filter(Boolean).join(" ");

export function annualEnergyCost(ds: Dataset, a: Appliance): number | undefined {
  return a.spec.annualKwh !== undefined ? Math.round(a.spec.annualKwh * ds.config.tariffSgdPerKwh * 100) / 100 : undefined;
}

export interface Offer {
  id: Id;
  retailerId: Id;
  retailer: string;
  shelf: number;
  effective: number;
  delivery?: number;
  installation?: number;
  disposal?: number;
  bundled: string[];
  landed: number;
  manual: boolean;
  label: string;
  seen: string;
  observedAt: string;
  expired: boolean;
  promo?: string;
  sourceUrl: string;
  warrantyMonths?: number;
}

export function toOffer(ds: Dataset, o: PriceObservation, extras: ApplianceOfferExtras | undefined, label: string): Offer {
  const manual = o.source === "manual_in_store";
  return {
    id: o.id,
    retailerId: o.retailerId,
    retailer: retailerName(ds, o.retailerId),
    shelf: o.shelfPrice,
    effective: o.effectivePrice,
    delivery: extras?.deliveryFee,
    installation: extras?.installationFee,
    disposal: extras?.disposalFee,
    bundled: extras?.bundledItems ?? [],
    landed: extras?.landedPrice ?? o.effectivePrice,
    manual,
    label,
    seen: formatRelative(o.observedAt, ds.now),
    observedAt: o.observedAt,
    expired: !!o.validTo && Date.parse(o.validTo) < Date.parse(ds.now),
    promo: o.promotion?.descriptionRaw,
    sourceUrl: o.sourceUrl,
    warrantyMonths: extras?.warrantyMonthsOffered,
  };
}

/** Current offers for one model, cheapest landed price first. Online and in-store quotes stay separate rows. */
export function offersFor(ds: Dataset, productId: Id): Offer[] {
  return ds.applianceListings
    .filter((l) => l.observation.productId === productId)
    .map((l) => toOffer(ds, l.observation, l.extras, l.label))
    .sort((a, b) => a.landed - b.landed);
}

/** Best current online offer by landed price (in-store quotes are listed but never mixed in). */
export function bestOnlineOffer(ds: Dataset, productId: Id): Offer | undefined {
  return offersFor(ds, productId).find((o) => !o.manual && !o.expired);
}

export function bestAnyOffer(ds: Dataset, productId: Id): Offer | undefined {
  return offersFor(ds, productId).find((o) => !o.expired);
}

export type WarrantyState = { text: string; active: boolean; endsOn?: string };

export function warrantyState(ds: Dataset, a: Asset): WarrantyState {
  if (!a.warranties.length) return { text: "No warranty recorded", active: false };
  const latest = a.warranties.reduce((m, w) => (w.endsOn > m.endsOn ? w : m));
  const d = daysFrom(ds.today, latest.endsOn);
  if (d < 0) return { text: `Expired on ${formatDate(latest.endsOn)}`, active: false, endsOn: latest.endsOn };
  if (d <= 60) return { text: `Covered, ends ${d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`} (${formatDate(latest.endsOn)})`, active: true, endsOn: latest.endsOn };
  return { text: `Covered until ${formatDate(latest.endsOn)}`, active: true, endsOn: latest.endsOn };
}

export const assetName = (a: Asset) => a.nickname ?? `${a.brand} ${a.modelNumber}`;

export function nextReminder(a: Asset) {
  return a.reminders.filter((r) => r.active).sort((x, y) => x.dueOn.localeCompare(y.dueOn))[0];
}

export const ENERGY_WORDS = (t?: number) => (t === undefined ? "Not listed" : `${t} of 5 ticks`);
