import { dataset as ds } from "@/data";
import type { Appliance, Asset, ApplianceOfferExtras, Id, PriceObservation } from "@/domain/types";
import type { PricePoint } from "@/components/charts/Charts";
import { formatDate, formatRelative } from "@/lib/format";

export const now = new Date(ds.now);
const DAY = 86_400_000;

export const retailerName = (id?: Id) => ds.retailers.find((r) => r.id === id)?.name ?? "Unknown store";
export const applianceRetailers = () => ds.retailers.filter((r) => r.sellsAppliance);
export const applianceById = (id: Id): Appliance | undefined => ds.appliances.find((a) => a.id === id);
export const applianceTitle = (a: Appliance) => [a.brand, a.name].filter(Boolean).join(" ");
export const daysFromToday = (iso: string) => Math.round((Date.parse(iso) - Date.parse(ds.today)) / DAY);

export function dueWords(iso: string): string {
  const d = daysFromToday(iso);
  if (d < -1) return `${-d} days overdue`;
  if (d === -1) return "Due yesterday";
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due in ${d} days`;
}

export function annualEnergyCost(a: Appliance): number | undefined {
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

export function toOffer(o: PriceObservation, extras: ApplianceOfferExtras | undefined, label: string): Offer {
  const manual = o.source === "manual_in_store";
  return {
    id: o.id,
    retailerId: o.retailerId,
    retailer: retailerName(o.retailerId),
    shelf: o.shelfPrice,
    effective: o.effectivePrice,
    delivery: extras?.deliveryFee,
    installation: extras?.installationFee,
    disposal: extras?.disposalFee,
    bundled: extras?.bundledItems ?? [],
    landed: extras?.landedPrice ?? o.effectivePrice,
    manual,
    label,
    seen: formatRelative(o.observedAt, now),
    observedAt: o.observedAt,
    expired: !!o.validTo && Date.parse(o.validTo) < now.getTime(),
    promo: o.promotion?.descriptionRaw,
    sourceUrl: o.sourceUrl,
    warrantyMonths: extras?.warrantyMonthsOffered,
  };
}

/** Current offers for one model, cheapest landed price first. Online and in-store quotes stay separate rows. */
export function offersFor(productId: Id): Offer[] {
  return ds.applianceListings
    .filter((l) => l.observation.productId === productId)
    .map((l) => toOffer(l.observation, l.extras, l.label))
    .sort((a, b) => a.landed - b.landed);
}

/** Best current online offer by landed price (in-store quotes are listed but never mixed in). */
export function bestOnlineOffer(productId: Id): Offer | undefined {
  return offersFor(productId).find((o) => !o.manual && !o.expired);
}

export function bestAnyOffer(productId: Id): Offer | undefined {
  return offersFor(productId).find((o) => !o.expired);
}

const SG_NOON = (day: string) => Date.parse(`${day}T12:00:00+08:00`);
function weekOf(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Landed price per week (lowest and highest across stores), online scraped prices only; the last point is today's. */
export function applianceSeries(productId: Id): PricePoint[] {
  const obs = ds.observations
    .filter((o) => o.productId === productId && o.validationStatus === "valid" && o.source !== "manual_in_store")
    .map((o) => ({ day: o.observedAt.slice(0, 10), v: ds.applianceExtras[o.id]?.landedPrice ?? o.effectivePrice, r: retailerName(o.retailerId) }));
  const latest = obs.reduce((m, x) => (x.day > m ? x.day : m), "");
  const buckets: Record<string, { t: number; low: number; lowAt: string; high: number; highAt: string }> = {};
  for (const { day, v, r } of obs) {
    const key = day === latest ? `today:${day}` : weekOf(day);
    const t = day === latest ? SG_NOON(day) : SG_NOON(key) + 3 * DAY;
    const b = (buckets[key] ??= { t, low: v, lowAt: r, high: v, highAt: r });
    if (v < b.low) Object.assign(b, { low: v, lowAt: r });
    if (v > b.high) Object.assign(b, { high: v, highAt: r });
  }
  return Object.values(buckets)
    .map((b) => ({ t: b.t, label: "", market: b.low, marketAt: b.lowAt, high: b.high, highAt: b.highAt }))
    .sort((x, y) => x.t - y.t);
}

export type WarrantyState = { text: string; active: boolean; endsOn?: string };

export function warrantyState(a: Asset): WarrantyState {
  if (!a.warranties.length) return { text: "No warranty recorded", active: false };
  const latest = a.warranties.reduce((m, w) => (w.endsOn > m.endsOn ? w : m));
  const d = daysFromToday(latest.endsOn);
  if (d < 0) return { text: `Expired on ${formatDate(latest.endsOn)}`, active: false, endsOn: latest.endsOn };
  if (d <= 60) return { text: `Covered, ends in ${d} days (${formatDate(latest.endsOn)})`, active: true, endsOn: latest.endsOn };
  return { text: `Covered until ${formatDate(latest.endsOn)}`, active: true, endsOn: latest.endsOn };
}

export const assetName = (a: Asset) => a.nickname ?? `${a.brand} ${a.modelNumber}`;

export function nextReminder(a: Asset) {
  return a.reminders.filter((r) => r.active).sort((x, y) => x.dueOn.localeCompare(y.dueOn))[0];
}

export function addMonthsIso(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export const ENERGY_WORDS = (t?: number) => (t === undefined ? "Not listed" : `${t} of 5 ticks`);
