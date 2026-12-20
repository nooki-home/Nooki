/**
 * Scraped grocery market prices (PriceObservation, priceKind 'market') for the household's
 * tracked products: nightly for 8 weeks (2026-09-22 .. 2026-11-17), plus listings, scrape runs and
 * adapter configs. Uses the same price model as receipts but is a SEPARATE record type.
 */
import type {
  PriceObservation,
  Promotion,
  RetailerListing,
  ScrapeRun,
  ScraperAdapterConfig,
  TrackedProduct,
  ValidationStatus,
} from '../../domain/types.ts';
import { GROCERY_DEFS, productId, products, displayName } from './catalogue.ts';
import type { GroceryDef } from './catalogue.ts';
import { HOUSEHOLD_ID } from './household.ts';
import { TODAY, addDays, at, fnv, fromCents, rnd, addMinutes } from '../../domain/helpers.ts';
import { promoOn, shelfCentsOn } from './pricing.ts';
import { GROCERY_SLUGS, RETAILER_HOSTS, retailerId } from './retailers.ts';
import { unitPriceFor } from '../../domain/units.ts';

export const MARKET_START = '2026-09-22';
const SLOT: Record<string, string> = { fairprice: '02:05', 'sheng-siong': '02:50', 'cold-storage': '03:20', giant: '03:45', redmart: '04:10' };
const SLOT_MIN: Record<string, number> = { fairprice: 125, 'sheng-siong': 170, 'cold-storage': 200, giant: 225, redmart: 250 };

export const trackedDefs: GroceryDef[] = GROCERY_DEFS.filter((d) => d.tracked);

export const trackedProducts: TrackedProduct[] = trackedDefs.map((d) => ({
  householdId: HOUSEHOLD_ID,
  productId: productId(d.key),
  includeEquivalents: !!d.includeEquivalents,
  alertDropPct: 10,
  createdAt: '2026-06-02T21:10:00+08:00',
}));

const sku = (slug: string, key: string): string => String(10_000_000 + (fnv(`sku|${slug}|${key}`) % 80_000_000));

export const retailerListings: RetailerListing[] = [];
const listingIdx: Record<string, number> = {};
for (const slug of GROCERY_SLUGS) {
  let n = 0;
  for (const d of trackedDefs) {
    if ((d.notAt ?? []).includes(slug)) continue;
    const pid = productId(d.key);
    const product = products.find((p) => p.id === pid)!;
    const s = sku(slug, d.key);
    retailerListings.push({
      id: `lst-${slug}-${d.key}`,
      retailerId: retailerId(slug),
      productId: pid,
      retailerSku: s,
      url: `https://${RETAILER_HOSTS[slug]}/product/${d.key}-${s}`,
      titleRaw: `${displayName(d)} ${product.packSize.label}`,
      packTextRaw: product.packSize.label,
      identification: { source: 'scraper_listing', confidence: 0.98, matchType: 'exact' },
      active: true,
      lastSeenAt: at(TODAY, `${SLOT[slug]}:30`),
    });
    listingIdx[`${slug}|${d.key}`] = n++;
  }
}

const money = (c: number): number => fromCents(c);

export const observations: PriceObservation[] = [];
export const promotions: Promotion[] = [];

/** Giant's scrape on the last night was partial: these listings failed with HTTP errors. */
const giantFailedToday = new Set(
  trackedDefs.filter((d) => !(d.notAt ?? []).includes('giant') && rnd(`giantfail|${d.key}`) < 0.3).map((d) => d.key),
);
const FORCED_OOS = new Set(['meiji-milk@sheng-siong|2026-11-16', 'meiji-milk@sheng-siong|2026-11-17']);

const stats: Record<string, { valid: number; quarantined: number; rejected: number; failed: number; listings: number }> = {};

for (let day = MARKET_START; day <= TODAY; day = addDays(day, 1)) {
  for (const slug of GROCERY_SLUGS) {
    for (const d of trackedDefs) {
      if ((d.notAt ?? []).includes(slug)) continue;
      const st = (stats[slug] ??= { valid: 0, quarantined: 0, rejected: 0, failed: 0, listings: 0 });
      const lastDay = day === TODAY;
      if (lastDay) st.listings++;
      if (lastDay && slug === 'giant' && giantFailedToday.has(d.key)) {
        st.failed++;
        continue;
      }
      const pid = productId(d.key);
      const product = products.find((p) => p.id === pid)!;
      const idx = listingIdx[`${slug}|${d.key}`];
      const hh = Math.floor((SLOT_MIN[slug] + (idx * 3) / 60) / 60);
      const mm = Math.floor(SLOT_MIN[slug] + (idx * 3) / 60) % 60;
      const ss = (idx * 3) % 60;
      const observedAt = at(day, `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`);
      const listing = retailerListings.find((l) => l.id === `lst-${slug}-${d.key}`)!;

      let shelf = shelfCentsOn(d, slug, day);
      const plan = promoOn(d, slug, day);
      let effective = shelf;
      let promotion: Promotion | undefined;
      let membershipRequired = false;
      let membershipProgram: string | undefined;
      if (plan) {
        promotion = {
          id: `promo-${slug}-${d.key}-${plan.validFrom}`,
          retailerId: retailerId(slug),
          productId: pid,
          retailerListingId: listing.id,
          type: plan.type,
          descriptionRaw: plan.descriptionRaw,
          minQty: plan.minQty,
          promoPrice: money(plan.promoPriceCents),
          percentOff: plan.percentOff,
          membershipProgram: plan.membershipProgram,
          validFrom: at(plan.validFrom, '00:00:00'),
          validTo: at(plan.validTo, '23:59:59'),
          sourceUrl: listing.url,
          observedAt,
        };
        if (plan.type === 'percent_off' || plan.type === 'price_cut') effective = plan.promoPriceCents;
        if (plan.type === 'member_price') {
          effective = plan.promoPriceCents;
          membershipRequired = true;
          membershipProgram = plan.membershipProgram;
        }
        if (!promotions.some((p) => p.id === promotion!.id)) promotions.push(promotion);
      }

      let status: ValidationStatus = 'valid';
      let flags: string[] = [];
      if (slug === 'sheng-siong' && d.key === 'eggs' && day === '2026-10-03') {
        shelf = 30;
        effective = 30;
        promotion = undefined;
        membershipRequired = false;
        membershipProgram = undefined;
        status = 'quarantined';
        flags = ['price_below_50pct_of_30d_median', 'possible_decimal_misparse'];
      } else if (slug === 'cold-storage' && d.key === 'pampers' && day === '2026-10-21') {
        shelf = 745;
        effective = 745;
        promotion = undefined;
        membershipRequired = false;
        membershipProgram = undefined;
        status = 'rejected';
        flags = ['pack_size_mismatch', 'listing_is_trial_pack_22s'];
      }
      const st2 = stats[slug];
      if (status === 'valid') {
        if (lastDay) st2.valid++;
      } else if (lastDay) {
        if (status === 'quarantined') st2.quarantined++;
        else st2.rejected++;
      }

      const avRoll = rnd(`av|${slug}|${d.key}|${day}`);
      const availability = FORCED_OOS.has(`${d.key}@${slug}|${day}`) ? 'out_of_stock' : day >= '2026-11-16' ? 'in_stock' : avRoll < 0.02 ? 'out_of_stock' : avRoll < 0.06 ? 'low_stock' : 'in_stock';

      observations.push({
        id: `obs-${slug}-${d.key}-${day}`,
        retailerId: retailerId(slug),
        productId: pid,
        retailerListingId: listing.id,
        source: 'scraper',
        sourceAdapter: `${slug}@1.3.0`,
        sourceUrl: listing.url,
        observedAt,
        validFrom: promotion ? promotion.validFrom : undefined,
        validTo: promotion ? promotion.validTo : undefined,
        channel: 'online',
        currency: 'SGD',
        shelfPrice: money(shelf),
        effectivePrice: money(effective),
        promotion,
        membershipRequired,
        membershipProgram,
        availability,
        packSize: product.packSize,
        unitPrice: unitPriceFor(money(effective), product.packSize.baseQuantity, product.packSize.baseUnit),
        matchType: 'exact',
        validationStatus: status,
        validationFlags: flags,
        priceKind: 'market',
      });
    }
  }
}

const RUN_START: Record<string, string> = { fairprice: '02:00:00', 'sheng-siong': '02:45:00', 'cold-storage': '03:15:00', giant: '03:40:00', redmart: '04:05:00' };

export const groceryScrapeRuns: ScrapeRun[] = GROCERY_SLUGS.map((slug) => {
  const s = stats[slug];
  const partial = slug === 'giant';
  const startedAt = at(TODAY, RUN_START[slug]);
  return {
    id: `scr-${slug}-${TODAY.replaceAll('-', '')}`,
    retailerId: retailerId(slug),
    adapterVersion: '1.3.0',
    startedAt,
    finishedAt: addMinutes(startedAt, 2 + Math.round((s.listings * 3) / 60)),
    status: partial ? 'partial' : 'succeeded',
    listingsRequested: s.listings,
    fetched: s.listings - s.failed,
    observationsValid: s.valid,
    observationsQuarantined: s.quarantined,
    observationsRejected: s.rejected,
    httpErrors: s.failed,
    blockedByRobots: 0,
  };
});

export const groceryScraperConfigs: ScraperAdapterConfig[] = GROCERY_SLUGS.map((slug, i) => ({
  retailerId: retailerId(slug),
  adapterKey: slug,
  adapterVersion: '1.3.0',
  enabled: true,
  termsReviewedAt: `2026-06-0${2 + (i % 3)}T21:30:00+08:00`,
  termsReviewedByMemberId: 'usr-daniel',
  termsUrl: `https://${RETAILER_HOSTS[slug]}/terms-of-use`,
  termsNotes: 'Public product pages only; no login; honours robots.txt; 1 request / 3 s.',
  robotsCheckedAt: '2026-11-16T01:00:00+08:00',
  minIntervalMs: slug === 'redmart' ? 5000 : 3000,
  runWindow: '01:00-05:00',
  maxListingsPerRun: 500,
  consecutiveFailures: slug === 'giant' ? 1 : 0,
  lastRun: groceryScrapeRuns.find((r) => r.retailerId === retailerId(slug)),
}));
