/**
 * Notifications (Telegram + in-app) and non-receipt audit entries. Message numbers are COMPUTED
 * from the dataset modules at build time (nothing typed by hand).
 */
import type { AuditEntry, Notification, NotificationDelivery, PriceObservation } from '../../domain/types.ts';
import { appliances, applianceObservations } from './appliances.ts';
import { assets } from './assets.ts';
import { displayName, defByProductId, products } from './catalogue.ts';
import { HOUSEHOLD_ID, household, notificationChannels } from './household.ts';
import { TODAY, addMinutes, addDays, at, daysBetween, rnd } from '../../domain/helpers.ts';
import { groceryScrapeRuns, observations, trackedProducts } from './market.ts';
import { purchases, receipts } from './receipts.ts';
import { retailers } from './retailers.ts';
import { formatCents } from '../../money.ts';

const CH = notificationChannels[0].id;
const rname = (id: string): string => retailers.find((r) => r.id === id)?.name ?? id;
// Same money format as the app and the alert rules: "S$1,149.00".
const sgd = (n: number): string => formatCents(Math.round(n * 100));
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function deliver(n: string, createdAt: string, opts: { deferToMorning?: boolean; fail?: boolean } = {}): NotificationDelivery[] {
  if (opts.fail) {
    return [{ id: `dlv-${n}`, notificationId: n, channelId: CH, status: 'failed', attempts: 5, lastError: 'Telegram 429 Too Many Requests (retry_after 31)' }];
  }
  const hour = Number(createdAt.slice(11, 13));
  const quiet = hour >= 22 || hour < 8;
  const sentAt = quiet || opts.deferToMorning ? at(createdAt.slice(0, 10), '08:00:09') : addMinutes(createdAt, 0.2);
  return [{ id: `dlv-${n}`, notificationId: n, channelId: CH, status: 'sent', attempts: 1, providerMessageId: String(5000 + Math.floor(rnd(n) * 4000)), sentAt }];
}

interface Draft extends Omit<Notification, 'id' | 'deliveries' | 'householdId'> {
  tg?: boolean;
  fail?: boolean;
}
const drafts: Draft[] = [];

// ── price drops (grocery): first day a tracked product is >= 10% below the household's average paid ──
function avgPaidBefore(productId: string, date: string): { avg: number; n: number } | undefined {
  let spent = 0;
  let qty = 0;
  let n = 0;
  for (const p of purchases) {
    if (p.purchasedAt.slice(0, 10) >= date || daysBetween(p.purchasedAt.slice(0, 10), date) > 365) continue;
    for (const l of p.lines) {
      if (l.productId !== productId || !l.baseQuantity) continue;
      spent += l.lineTotalPaid + l.allocatedAdjustment;
      qty += l.baseQuantity;
      n++;
    }
  }
  return n >= 2 ? { avg: spent / qty, n } : undefined;
}
const hhPrograms = household.membershipPrograms;
const unitFor = (o: PriceObservation): number => {
  const price = o.membershipRequired && !hhPrograms.includes(o.membershipProgram ?? '') ? o.shelfPrice : o.effectivePrice;
  return price / o.packSize.baseQuantity;
};

const dropDays = new Map<string, boolean>();
const drops: Array<{ obs: PriceObservation; avg: number; pct: number }> = [];
for (const o of observations) {
  if (o.validationStatus !== 'valid' || !trackedProducts.some((t) => t.productId === o.productId)) continue;
  const k = `${o.productId}|${o.retailerId}`;
  const date = o.observedAt.slice(0, 10);
  const base = avgPaidBefore(o.productId, date);
  const hit = !!base && unitFor(o) <= 0.9 * base.avg;
  if (hit && !dropDays.get(k)) drops.push({ obs: o, avg: base!.avg, pct: 1 - unitFor(o) / base!.avg });
  dropDays.set(k, hit);
}
for (const x of drops.sort((a, b) => b.obs.observedAt.localeCompare(a.obs.observedAt)).slice(0, 6)) {
  const p = products.find((q) => q.id === x.obs.productId)!;
  const def = defByProductId(p.id);
  const per = x.obs.unitPrice.displayBasis;
  const now = unitFor(x.obs) * per.per;
  const date = x.obs.observedAt.slice(0, 10);
  drafts.push({
    eventType: 'price_drop',
    dedupeKey: `price_drop:${p.id}:${x.obs.retailerId}:${date}`,
    title: `${displayName(def)} is ${(x.pct * 100).toFixed(0)}% below your usual price`,
    body: `${rname(x.obs.retailerId)} has ${displayName(def)} ${p.packSize.label} at ${sgd(x.obs.effectivePrice)}${x.obs.membershipRequired ? ` (${x.obs.membershipProgram} price)` : ''}: ${sgd(now)} ${per.label} vs your average ${sgd(x.avg * per.per)}. Market price, ${date}.`,
    deepLink: `/groceries/${p.id}`,
    productId: p.id,
    createdAt: addMinutes(x.obs.observedAt, 10),
    readAt: date < addDays(TODAY, -3) ? addMinutes(x.obs.observedAt, 600) : undefined,
    tg: true,
    fail: date === drops.map((d) => d.obs.observedAt.slice(0, 10)).sort()[0],
  });
}

// ── appliance price drop: flash deal on a shortlisted fridge ──
{
  const lg = appliances.find((a) => a.modelNumber === 'GN-B422SQCL')!;
  const flash = applianceObservations.filter((o) => o.productId === lg.id && o.promotion && o.observedAt.slice(0, 10) >= '2026-11-13').sort((a, b) => a.observedAt.localeCompare(b.observedAt))[0];
  if (flash) {
    drafts.push({
      eventType: 'price_drop',
      dedupeKey: `price_drop:${lg.id}:${flash.retailerId}:${flash.observedAt.slice(0, 10)}`,
      title: `Shortlisted ${lg.brand} ${lg.modelNumber} is on a flash deal`,
      body: `${rname(flash.retailerId)} online: ${sgd(flash.effectivePrice)} (usual ${sgd(flash.shelfPrice)}), ${flash.promotion!.descriptionRaw}. Market price, valid to ${flash.promotion!.validTo!.slice(0, 10)}.`,
      deepLink: `/appliances/${lg.id}`,
      productId: lg.id,
      createdAt: addMinutes(flash.observedAt, 10),
      tg: true,
    });
  }
}

// ── receipts ──
for (const r of receipts.filter((x) => x.status === 'needs_review')) {
  const failed = r.approvalChecks?.find((c) => !c.passed);
  drafts.push({
    eventType: 'receipt_needs_review',
    dedupeKey: `receipt:${r.id}:needs_review`,
    title: `Receipt from ${rname(r.retailerId!)} needs a check`,
    body: failed?.detail ?? 'Please review this receipt.',
    deepLink: `/capture/review/${r.id}`,
    receiptId: r.id,
    createdAt: addMinutes(r.createdAt, 2),
    tg: true,
  });
}
for (const r of receipts.filter((x) => x.status === 'auto_approved').slice(-2)) {
  drafts.push({
    eventType: 'receipt_processed',
    dedupeKey: `receipt:${r.id}:auto_approved`,
    title: `Receipt added: ${rname(r.retailerId!)}, ${sgd(r.printedTotal!)}`,
    body: `${r.reviewLines.filter((l) => l.kind === 'product').length} items matched and approved automatically.`,
    deepLink: `/groceries/receipts/${r.id}`,
    receiptId: r.id,
    createdAt: addMinutes(r.approvedAt!, 1),
    readAt: addMinutes(r.approvedAt!, 90),
  });
}

// ── asset events ──
for (const a of assets) {
  for (const w of a.warranties) {
    const lead = 30;
    const notifyOn = addDays(w.endsOn, -lead);
    if (notifyOn <= TODAY && w.endsOn >= TODAY) {
      drafts.push({
        eventType: 'warranty_expiry',
        dedupeKey: `warranty:${w.id}:${w.endsOn}`,
        title: `${a.nickname ?? a.brand} warranty ends in ${daysBetween(notifyOn, w.endsOn)} days`,
        body: `${w.provider} ${w.kind} warranty on ${a.brand} ${a.modelNumber} ends ${w.endsOn}. Claim line: ${w.claimContact}.`,
        deepLink: `/appliances/assets/${a.id}`,
        assetId: a.id,
        createdAt: at(notifyOn, '09:00:00'),
        tg: true,
      });
    }
  }
  for (const rem of a.reminders) {
    if (rem.kind !== 'maintenance') continue;
    const notifyOn = addDays(rem.dueOn, -rem.leadDays);
    if (notifyOn <= TODAY) {
      drafts.push({
        eventType: 'maintenance_due',
        dedupeKey: `reminder:${rem.id}:${rem.dueOn}`,
        title: `${rem.title}: due ${rem.dueOn}`,
        body: `${a.nickname ?? a.brand} (${a.brand} ${a.modelNumber}). Last done ${rem.lastCompletedOn ?? 'never'}; every ${rem.intervalMonths} months.`,
        deepLink: `/appliances/assets/${a.id}`,
        assetId: a.id,
        createdAt: at(notifyOn, '09:00:00'),
        tg: true,
      });
    }
  }
}

// ── scraper alert (Giant partial run) ──
for (const run of groceryScrapeRuns.filter((r) => r.status !== 'succeeded')) {
  drafts.push({
    eventType: 'scraper_alert',
    dedupeKey: `scraper:${run.id}`,
    title: `${rname(run.retailerId)} price check was partial`,
    body: `${run.fetched} of ${run.listingsRequested} listings fetched; ${run.httpErrors} HTTP errors. Yesterday's prices are still used (under 48 hours old).`,
    deepLink: '/settings/scrapers',
    createdAt: run.finishedAt!,
    tg: true,
  });
}

// ── weekly digest (Sunday 15 Nov 09:00), numbers as of that moment ──
{
  const at9 = '2026-11-15T09:00:00+08:00';
  const review = receipts.filter((r) => r.status === 'needs_review' && r.createdAt <= at9).length;
  const nDrops = drafts.filter((d) => d.eventType === 'price_drop' && d.createdAt <= at9 && d.createdAt >= '2026-11-08').length;
  const expiring = assets.flatMap((a) => a.warranties).filter((w) => w.endsOn >= '2026-11-15' && daysBetween('2026-11-15', w.endsOn) <= 60).length;
  const weekSpend = purchases.filter((p) => p.purchasedAt >= '2026-11-08' && p.purchasedAt < at9).reduce((s, p) => s + p.total, 0);
  drafts.push({
    eventType: 'weekly_digest',
    dedupeKey: 'digest:hh-tan:2026-W46',
    title: 'Your week at home',
    body: `Groceries ${sgd(weekSpend)} last 7 days. ${plural(review, 'receipt')} to review, ${plural(nDrops, 'price drop')} on tracked items, ${plural(expiring, 'warranty', 'warranties')} ending within 60 days.`,
    deepLink: '/insights',
    createdAt: at9,
    readAt: '2026-11-15T12:40:00+08:00',
    tg: true,
  });
}

export const notifications: Notification[] = drafts
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  .map((d, i) => {
    const id = `ntf-${String(i + 1).padStart(3, '0')}`;
    const { tg, fail, ...rest } = d;
    return { ...rest, id, householdId: HOUSEHOLD_ID, deliveries: tg ? deliver(id, d.createdAt, { fail }).map((x) => ({ ...x, notificationId: id })) : [] };
  });

export const extraAudit: Array<Omit<AuditEntry, 'id'>> = [
  {
    householdId: HOUSEHOLD_ID,
    actorMemberId: 'usr-grace',
    actorKind: 'member',
    tableName: 'reminder',
    recordId: 'rem-ac-living-service',
    action: 'update',
    before: { lastCompletedOn: '2025-11-26', dueOn: '2026-05-26' },
    after: { lastCompletedOn: '2026-05-26', dueOn: '2026-11-26' },
    changedFields: ['lastCompletedOn', 'dueOn'],
    reason: 'Marked chemical wash as done',
    createdAt: '2026-05-26T17:20:00+08:00',
  },
  {
    householdId: HOUSEHOLD_ID,
    actorMemberId: 'usr-daniel',
    actorKind: 'member',
    tableName: 'scraper_adapter',
    recordId: 'ret-giant',
    action: 'update',
    before: { enabled: false },
    after: { enabled: true, termsReviewedAt: '2026-06-04T21:30:00+08:00' },
    changedFields: ['enabled', 'termsReviewedAt'],
    reason: 'Terms reviewed; enabled nightly price checks',
    createdAt: '2026-06-04T21:31:00+08:00',
  },
  {
    householdId: HOUSEHOLD_ID,
    actorKind: 'job',
    tableName: 'price_observation',
    recordId: 'obs-sheng-siong-eggs-2026-10-03',
    action: 'update',
    before: { validationStatus: 'valid' },
    after: { validationStatus: 'quarantined' },
    changedFields: ['validationStatus'],
    reason: 'Price below 50% of 30-day median (possible decimal misparse)',
    createdAt: '2026-10-03T03:00:00+08:00',
  },
];
