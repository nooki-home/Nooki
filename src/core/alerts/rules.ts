/**
 * D28 alert rules (docs/architecture.md section 6). Pure: a Dataset, today's date (SGT, passed in) and the
 * ids already sent go in; the alerts still to send come out. No I/O, no clock reads.
 *
 * Rules and dedupe ids:
 *   price drop   drop:<product>:<retailer>:<priceCents>:<sale start date>
 *                One alert per sale: the id names the price and the night the drop began. While later nights
 *                stay at or below that price the id does not change, so a sale over several nights (or one that
 *                deepens) alerts once. When the price goes back above it, the sale is over; a later drop is a
 *                new sale with a new id.
 *   running out  due:<product>:<lastPurchasedOn>
 *                Window: leadDays (settings, default 2) before the estimated date to 3 days after (D35).
 *                Keyed on the last purchase (SGT date), which does not move from day to day the way the
 *                estimated due date can, so the same "running out" episode never alerts twice.
 *   warranty     warranty:<asset>:<endsOn>
 *   maintenance  reminder:<reminder>:<dueOn>
 */
import { addDays, daysBetween, parseIsoTimestamp, sgtDate } from '../dates.ts';
import type { Dataset } from '../domain/dataset.ts';
import type { Id, IsoDate, NotificationEventType, PriceObservation, TrackedProduct } from '../domain/types.ts';
import { formatCents, numberToCents } from '../money.ts';
import { median, paidLines, productById, replenishmentEstimates } from '../selectors/selectors.ts';

export type AlertKind = 'price_drop' | 'running_out' | 'warranty' | 'maintenance' | 'digest';

export interface Alert {
  /** Stable dedupe id; the same event always gets the same id. */
  id: string;
  kind: AlertKind;
  /** Plain text, no markup. */
  text: string;
}

export const ALERT_CONFIG = {
  /*
   * defaultDropPct, runningOutDays, warrantyDays, digestDow and digestHour are defaults only: the owner's alert
   * settings replace them (alertParams below).
   */
  /** Default price-drop threshold when neither the star nor the settings give one (D13/D28). */
  defaultDropPct: 10,
  /** Running out: nextDueOn <= today + this many days. */
  runningOutDays: 2,
  /** Running out: stay quiet once nextDueOn is more than this many days past (D35). */
  runningOutGraceDays: 3,
  /** Warranty: endsOn - this many days <= today < endsOn. */
  warrantyDays: 30,
  /** Usual price from purchases: paid in the last N days, at least M purchases. */
  usualPaidDays: 365,
  usualPaidMinPurchases: 2,
  /** Fallback usual price: market median over N days, needing observations spanning at least M days. */
  usualMarketDays: 90,
  usualMarketMinSpanDays: 14,
  /** A drop counts when the observation is from today or the night before. */
  dropLookbackDays: 1,
  /** Quiet hours in SGT, [start, end) as minutes after midnight: 22:00-08:00. */
  quietStartMin: 22 * 60,
  quietEndMin: 8 * 60,
  /** At most this many messages per run; the rest fold into one summary. */
  maxPerRun: 10,
  /** Weekly digest: Sunday (0) from 18:00 SGT. */
  digestDow: 0,
  digestHour: 18,
} as const;

/** The owner's alert settings with the defaults filled in. A switched-off rule keeps its params. */
export function alertParams(ds: Dataset) {
  const of = (type: NotificationEventType) => ds.notificationPreferences.find((p) => p.eventType === type)?.params ?? {};
  return {
    dropPct: of('price_drop').dropPct ?? ALERT_CONFIG.defaultDropPct,
    runningOutLeadDays: of('running_out').leadDays ?? ALERT_CONFIG.runningOutDays,
    warrantyLeadDays: of('warranty_expiry').leadDays ?? ALERT_CONFIG.warrantyDays,
    /** Only for a reminder with no lead of its own (leadDays 0). */
    maintenanceLeadDays: of('maintenance_due').leadDays ?? 0,
    digestDow: of('weekly_digest').digestDow ?? ALERT_CONFIG.digestDow,
    digestHour: of('weekly_digest').digestHour ?? ALERT_CONFIG.digestHour,
  };
}

export type SentIds = Iterable<string>;

const nameOf = (ds: Dataset, productId: Id): string => {
  const p = productById(ds, productId);
  return p ? [p.brand, p.name].filter(Boolean).join(' ') : productId;
};
const retailerName = (ds: Dataset, id: Id): string => ds.retailers.find((r) => r.id === id)?.name ?? id;
/** The SGT calendar date of an ISO instant ("2026-12-22T17:00:00Z" is 23 Dec in Singapore). */
export function sgtDateOfIso(iso: string): IsoDate {
  const ms = parseIsoTimestamp(iso);
  return ms === null ? iso.slice(0, 10) : sgtDate(ms);
}
const dateOfIso = sgtDateOfIso;
const money = (sgd: number): string => formatCents(numberToCents(Math.round(sgd * 100) / 100));

// ───────────────────────── price drop ─────────────────────────

export interface PriceDrop {
  productId: Id;
  retailerId: Id;
  observationId: Id;
  observedOn: IsoDate;
  /** Pack prices in SGD for the observed pack (usual = usual unit price x observed pack size). */
  nowSgd: number;
  usualSgd: number;
  /** Whole percent below usual, rounded down (never overstates). */
  pctBelow: number;
  usualBasis: 'paid' | 'market';
  /** The sale this drop belongs to: the night it began and the price (cents) that night. Stable across nights. */
  saleStartOn: IsoDate;
  saleStartCents: number;
}

interface Usual {
  perBaseUnit: number;
  basis: 'paid' | 'market';
}

/** Usual unit price: quantity-weighted paid average over 365 d (>= 2 purchases), else 90 d market median (>= 14 d span). */
export function usualUnitPrice(ds: Dataset, tracked: TrackedProduct, today: IsoDate, excludeObservationId?: Id): Usual | undefined {
  const lines = paidLines(ds, tracked.productId, tracked.includeEquivalents).filter((l) => {
    const age = daysBetween(l.date, today);
    return age >= 0 && age <= ALERT_CONFIG.usualPaidDays;
  });
  if (new Set(lines.map((l) => l.purchase.id)).size >= ALERT_CONFIG.usualPaidMinPurchases) {
    const spent = lines.reduce((s, l) => s + l.netCents, 0);
    const qty = lines.reduce((s, l) => s + l.line.baseQuantity!, 0);
    if (qty > 0 && spent > 0) return { perBaseUnit: spent / 100 / qty, basis: 'paid' };
  }
  const market = ds.observations.filter((o) => {
    if (o.productId !== tracked.productId || o.validationStatus !== 'valid' || o.id === excludeObservationId) return false;
    const age = daysBetween(dateOfIso(o.observedAt), today);
    return age >= 0 && age <= ALERT_CONFIG.usualMarketDays;
  });
  if (!market.length) return undefined;
  const dates = market.map((o) => dateOfIso(o.observedAt)).sort();
  if (daysBetween(dates[0], dates[dates.length - 1]) < ALERT_CONFIG.usualMarketMinSpanDays) return undefined;
  return { perBaseUnit: median(market.map((o) => o.unitPrice.perBaseUnit)), basis: 'market' };
}

/** Integer-safe test of obs <= (1 - pct/100) x usual (an exact 10% drop counts). */
export function isDropAtLeast(obsPerUnit: number, usualPerUnit: number, dropPct: number): boolean {
  const scale = 1e8;
  return Math.round(obsPerUnit * scale) * 100 <= Math.round(usualPerUnit * scale) * (100 - dropPct);
}

/** Same reachability rule as selectors offerFor: a member-only price needs a named programme the household has. */
function usable(ds: Dataset, o: PriceObservation): boolean {
  if (o.validationStatus !== 'valid' || o.availability === 'out_of_stock') return false;
  return !o.membershipRequired || (o.membershipProgram !== undefined && ds.household.membershipPrograms.includes(o.membershipProgram));
}

const instant = (o: PriceObservation): number => parseIsoTimestamp(o.observedAt) ?? 0;

/**
 * Where the sale that `latest` belongs to began. Walks this product's usable observations at this retailer in
 * time order (last 90 days): a qualifying drop opens a sale at its unit price; the sale lasts while each later
 * observation stays at or below that price, and ends at the first one above it.
 */
function saleStart(ds: Dataset, t: TrackedProduct, retailerId: Id, latest: PriceObservation, pct: number): PriceObservation {
  const from = addDays(dateOfIso(latest.observedAt), -ALERT_CONFIG.usualMarketDays);
  const series = ds.observations
    .filter((o) => o.productId === t.productId && o.retailerId === retailerId && usable(ds, o) && instant(o) <= instant(latest) && dateOfIso(o.observedAt) >= from)
    .sort((a, b) => instant(a) - instant(b) || a.id.localeCompare(b.id));
  let open: PriceObservation | undefined;
  for (const o of series) {
    if (open && o.unitPrice.perBaseUnit <= open.unitPrice.perBaseUnit) continue;
    open = undefined;
    const usual = usualUnitPrice(ds, t, dateOfIso(o.observedAt), o.id);
    if (usual && isDropAtLeast(o.unitPrice.perBaseUnit, usual.perBaseUnit, pct)) open = o;
  }
  return open ?? latest;
}

/**
 * Price drops on starred products from observations dated within `lookbackDays` before `today` (inclusive).
 * One drop per product and retailer: the latest qualifying observation.
 */
export function findPriceDrops(ds: Dataset, today: IsoDate, lookbackDays: number = ALERT_CONFIG.dropLookbackDays): PriceDrop[] {
  const out: PriceDrop[] = [];
  for (const t of ds.trackedProducts) {
    const best = new Map<Id, PriceObservation>();
    for (const o of ds.observations) {
      if (o.productId !== t.productId || !usable(ds, o)) continue;
      const age = daysBetween(dateOfIso(o.observedAt), today);
      if (age < 0 || age > lookbackDays) continue;
      const prev = best.get(o.retailerId);
      if (!prev || instant(o) > instant(prev)) best.set(o.retailerId, o);
    }
    // The star's own threshold wins; 0 means it has none.
    const pct = t.alertDropPct > 0 ? t.alertDropPct : alertParams(ds).dropPct;
    for (const o of best.values()) {
      const usual = usualUnitPrice(ds, t, today, o.id);
      if (!usual || !isDropAtLeast(o.unitPrice.perBaseUnit, usual.perBaseUnit, pct)) continue;
      const nowCents = numberToCents(o.effectivePrice);
      const usualCents = Math.round(usual.perBaseUnit * o.packSize.baseQuantity * 100);
      const start = saleStart(ds, t, o.retailerId, o, pct);
      out.push({
        productId: t.productId,
        retailerId: o.retailerId,
        observationId: o.id,
        observedOn: dateOfIso(o.observedAt),
        nowSgd: nowCents / 100,
        usualSgd: usualCents / 100,
        pctBelow: Math.floor((1 - o.unitPrice.perBaseUnit / usual.perBaseUnit) * 100 + 1e-9),
        usualBasis: usual.basis,
        saleStartOn: dateOfIso(start.observedAt),
        saleStartCents: numberToCents(start.effectivePrice),
      });
    }
  }
  return out.sort((a, b) => a.productId.localeCompare(b.productId) || a.retailerId.localeCompare(b.retailerId));
}

// ───────────────────────── alert builders ─────────────────────────

function priceDropAlerts(ds: Dataset, today: IsoDate): Alert[] {
  return findPriceDrops(ds, today).map((d) => ({
    id: `drop:${d.productId}:${d.retailerId}:${d.saleStartCents}:${d.saleStartOn}`,
    kind: 'price_drop' as const,
    text: `Price drop: ${nameOf(ds, d.productId)} is ${money(d.nowSgd)} at ${retailerName(ds, d.retailerId)}, ${d.pctBelow}% below your usual ${money(d.usualSgd)}.`,
  }));
}

function runningOutAlerts(ds: Dataset, today: IsoDate): Alert[] {
  const limit = addDays(today, alertParams(ds).runningOutLeadDays);
  const floor = addDays(today, -ALERT_CONFIG.runningOutGraceDays);
  const out: Alert[] = [];
  for (const e of replenishmentEstimates(ds, today)) {
    if (!e.nextDueOn || e.confidence === 'none' || e.nextDueOn > limit || e.nextDueOn < floor) continue;
    const every = e.medianIntervalDays !== undefined ? ` Usually bought every ~${Math.round(e.medianIntervalDays)} days.` : '';
    const lastOn = e.lastPurchasedAt ? dateOfIso(e.lastPurchasedAt) : e.nextDueOn;
    out.push({ id: `due:${e.productId}:${lastOn}`, kind: 'running_out', text: `May be running out: ${nameOf(ds, e.productId)}.${every}` });
  }
  return out;
}

function assetName(a: Dataset['assets'][number]): string {
  return a.nickname ?? `${a.brand} ${a.modelNumber}`;
}

function warrantyAlerts(ds: Dataset, today: IsoDate): Alert[] {
  const out: Alert[] = [];
  const lead = alertParams(ds).warrantyLeadDays;
  for (const a of ds.assets) {
    if (a.status !== 'active') continue;
    for (const w of a.warranties) {
      if (addDays(w.endsOn, -lead) > today || today >= w.endsOn) continue;
      const left = daysBetween(today, w.endsOn);
      out.push({ id: `warranty:${a.id}:${w.endsOn}`, kind: 'warranty', text: `Warranty ending: ${assetName(a)} (${w.provider}) ends in ${left} ${left === 1 ? 'day' : 'days'}, on ${w.endsOn}.` });
    }
  }
  return out;
}

/** Done for this due date when marked complete on or after the start of its lead window. */
function completedForDue(r: { dueOn: IsoDate; leadDays: number; lastCompletedOn?: IsoDate }): boolean {
  return r.lastCompletedOn !== undefined && r.lastCompletedOn >= addDays(r.dueOn, -r.leadDays);
}

function maintenanceAlerts(ds: Dataset, today: IsoDate): Alert[] {
  const out: Alert[] = [];
  const fallbackLead = alertParams(ds).maintenanceLeadDays;
  for (const a of ds.assets) {
    if (a.status !== 'active') continue;
    for (const r of a.reminders) {
      const leadDays = r.leadDays > 0 ? r.leadDays : fallbackLead;
      if (!r.active || addDays(r.dueOn, -leadDays) > today || completedForDue({ ...r, leadDays })) continue;
      // Warranty-expiry reminders are covered by the warranty rule when a matching warranty exists.
      if (r.kind === 'warranty_expiry' && a.warranties.some((w) => w.endsOn === r.dueOn)) continue;
      const days = daysBetween(today, r.dueOn);
      const when = days < 0 ? `overdue by ${-days} ${days === -1 ? 'day' : 'days'}` : days === 0 ? 'due today' : `due in ${days} ${days === 1 ? 'day' : 'days'}`;
      out.push({ id: `reminder:${r.id}:${r.dueOn}`, kind: 'maintenance', text: `Reminder: ${r.title} for ${assetName(a)} is ${when} (${r.dueOn}).` });
    }
  }
  return out;
}

/** All D28 daily alerts due today, minus ids already sent. Digest is separate (see digest.ts). */
export function dueAlerts(ds: Dataset, today: IsoDate, sentIds: SentIds = []): Alert[] {
  const sent = new Set(sentIds);
  const seen = new Set<string>();
  const all = [...priceDropAlerts(ds, today), ...runningOutAlerts(ds, today), ...warrantyAlerts(ds, today), ...maintenanceAlerts(ds, today)];
  return all.filter((a) => {
    if (sent.has(a.id) || seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  });
}

// ───────────────────────── delivery helpers (pure) ─────────────────────────

/** True inside quiet hours (22:00-08:00 SGT). `minutesSgt` = minutes after local midnight. */
export function isQuietHours(minutesSgt: number): boolean {
  return minutesSgt >= ALERT_CONFIG.quietStartMin || minutesSgt < ALERT_CONFIG.quietEndMin;
}

/** Cap a run at `max` messages; the rest fold into one "and N more" message (which is not itself deduped). */
export function batchAlerts(alerts: Alert[], max: number = ALERT_CONFIG.maxPerRun): { send: Alert[]; overflowText?: string; overflowIds: string[] } {
  if (alerts.length <= max) return { send: alerts, overflowIds: [] };
  const rest = alerts.slice(max);
  return { send: alerts.slice(0, max), overflowText: `...and ${rest.length} more alerts. Open Nooki to see them.`, overflowIds: rest.map((a) => a.id) };
}
