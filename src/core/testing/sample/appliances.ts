/**
 * Appliances (fridges, washers, air-conditioners), per-retailer listings with ~6 months of price
 * history (every 2nd night), one manual in-store quote, and the "Replace kitchen fridge" shortlist.
 */
import type {
  Appliance,
  ApplianceListing,
  ApplianceOfferExtras,
  ApplianceSpec,
  Promotion,
  PriceObservation,
  RetailerListing,
  ScrapeRun,
  ScraperAdapterConfig,
  Shortlist,
  StoredDocument,
} from '../../domain/types.ts';
import { catId } from './catalogue.ts';
import { HOUSEHOLD_ID } from './household.ts';
import { TODAY, addDays, addMinutes, at, daysBetween, fakeSha256, fnv, fromCents } from '../../domain/helpers.ts';
import { RETAILER_HOSTS, retailerId } from './retailers.ts';
import { makePackSize, unitPriceFor } from '../../domain/units.ts';

export const applianceId = (key: string): string => `appl-${key}`;

interface ApplDef {
  key: string;
  cat: 'refrigerators' | 'washers' | 'air-conditioners';
  slugCat: string;
  brand: string;
  name: string;
  model: string;
  list: number;
  spec: ApplianceSpec;
  at: string[];
  /** [date, multiplier] knots, linearly interpolated: the long-run price level. */
  curve: Array<[string, number]>;
}

const APPL_START = '2026-05-21';

export const APPL_DEFS: ApplDef[] = [
  { key: 'samsung-rt38', cat: 'refrigerators', slugCat: 'refrigerator', brand: 'Samsung', name: '2-Door Top Freezer Fridge 382 L', model: 'RT38CG6000S9', list: 1199, spec: { capacityL: 382, energyTicks: 4, annualKwh: 249, dimensionsMm: { w: 700, h: 1670, d: 690 }, noiseDb: 36, standardWarrantyMonths: 24, extra: { inverter: true, frostFree: true } }, at: ['courts', 'harvey-norman', 'best-denki'], curve: [[APPL_START, 1.06], ['2026-08-10', 1.0], ['2026-10-01', 0.96], ['2026-11-17', 0.99]] },
  { key: 'lg-gnb422', cat: 'refrigerators', slugCat: 'refrigerator', brand: 'LG', name: '2-Door Bottom Freezer Fridge 393 L', model: 'GN-B422SQCL', list: 1349, spec: { capacityL: 393, energyTicks: 4, annualKwh: 262, dimensionsMm: { w: 595, h: 1860, d: 680 }, noiseDb: 35, standardWarrantyMonths: 24, extra: { inverter: true, doorCooling: true } }, at: ['courts', 'harvey-norman'], curve: [[APPL_START, 1.0], ['2026-09-01', 1.0], ['2026-11-17', 1.0]] },
  { key: 'panasonic-nrbx471', cat: 'refrigerators', slugCat: 'refrigerator', brand: 'Panasonic', name: '2-Door Fridge 377 L', model: 'NR-BX471WGMS', list: 1399, spec: { capacityL: 377, energyTicks: 5, annualKwh: 205, dimensionsMm: { w: 650, h: 1720, d: 695 }, noiseDb: 33, standardWarrantyMonths: 24, extra: { inverter: true, nanoeX: true } }, at: ['courts', 'best-denki'], curve: [[APPL_START, 1.03], ['2026-07-15', 0.93], ['2026-10-20', 0.92], ['2026-11-12', 0.95], ['2026-11-17', 1.04]] },
  { key: 'hitachi-rwb490', cat: 'refrigerators', slugCat: 'refrigerator', brand: 'Hitachi', name: '3-Door Fridge 435 L', model: 'R-WB490PS9', list: 1899, spec: { capacityL: 435, energyTicks: 4, annualKwh: 290, dimensionsMm: { w: 680, h: 1830, d: 715 }, noiseDb: 37, standardWarrantyMonths: 24, extra: { inverter: true } }, at: ['harvey-norman', 'best-denki'], curve: [[APPL_START, 1.0], ['2026-11-17', 0.97]] },
  { key: 'lg-fv1410', cat: 'washers', slugCat: 'washer', brand: 'LG', name: 'Front Load Washer 10 kg', model: 'FV1410S4W', list: 999, spec: { capacityKg: 10, energyTicks: 4, waterTicks: 3, annualKwh: 95, dimensionsMm: { w: 600, h: 850, d: 565 }, noiseDb: 54, standardWarrantyMonths: 24, extra: { aiDirectDrive: true } }, at: ['courts', 'harvey-norman', 'best-denki'], curve: [[APPL_START, 1.0], ['2026-09-20', 0.95], ['2026-11-17', 0.97]] },
  { key: 'electrolux-ewf1042', cat: 'washers', slugCat: 'washer', brand: 'Electrolux', name: 'Front Load Washer 10 kg', model: 'EWF1042Q7WB', list: 1149, spec: { capacityKg: 10, energyTicks: 4, waterTicks: 3, annualKwh: 101, dimensionsMm: { w: 600, h: 850, d: 640 }, noiseDb: 52, standardWarrantyMonths: 24, extra: { steamCare: true } }, at: ['courts', 'harvey-norman'], curve: [[APPL_START, 1.0], ['2026-11-17', 1.0]] },
  { key: 'daikin-sys2', cat: 'air-conditioners', slugCat: 'air_conditioner', brand: 'Daikin', name: 'iSmile R32 System 2 Air-Con', model: '2MKM50RVMG', list: 2099, spec: { coolingBtu: 18000, energyTicks: 5, annualKwh: 880, standardWarrantyMonths: 12, extra: { rooms: 2, refrigerant: 'R32', wifi: true } }, at: ['courts', 'best-denki', 'harvey-norman'], curve: [[APPL_START, 1.0], ['2026-08-20', 0.97], ['2026-11-17', 0.97]] },
  { key: 'mitsubishi-sys2', cat: 'air-conditioners', slugCat: 'air_conditioner', brand: 'Mitsubishi Electric', name: 'Starmex System 2 Air-Con', model: 'MXY-2H40VG', list: 2349, spec: { coolingBtu: 18000, energyTicks: 5, annualKwh: 830, standardWarrantyMonths: 12, extra: { rooms: 2, refrigerant: 'R32', wifi: true } }, at: ['courts', 'harvey-norman'], curve: [[APPL_START, 1.0], ['2026-11-17', 1.02]] },
];

const RETAILER_FACTOR: Record<string, number> = { courts: 1.0, 'harvey-norman': 0.98, 'best-denki': 0.99 };

interface ExtrasRule {
  delivery: number;
  install: number;
  disposal?: number;
  warrantyMonths: number;
  extWarranty?: number;
  bundled: string[];
}
const EXTRAS: Record<string, Record<string, ExtrasRule>> = {
  courts: {
    refrigerators: { delivery: 0, install: 0, disposal: 30, warrantyMonths: 24, extWarranty: 129, bundled: ['Free delivery & placement'] },
    washers: { delivery: 0, install: 0, disposal: 30, warrantyMonths: 24, extWarranty: 99, bundled: ['Free delivery', 'Hose set'] },
    'air-conditioners': { delivery: 0, install: 280, warrantyMonths: 12, extWarranty: 189, bundled: ['Basic installation up to 3 m piping'] },
  },
  'harvey-norman': {
    refrigerators: { delivery: 0, install: 0, warrantyMonths: 24, bundled: ['Free delivery'] },
    washers: { delivery: 0, install: 60, warrantyMonths: 24, bundled: [] },
    'air-conditioners': { delivery: 0, install: 250, warrantyMonths: 12, bundled: ['Wi-Fi adaptor'] },
  },
  'best-denki': {
    refrigerators: { delivery: 25, install: 0, warrantyMonths: 24, bundled: [] },
    washers: { delivery: 25, install: 50, warrantyMonths: 24, bundled: ['Anti-vibration pads'] },
    'air-conditioners': { delivery: 0, install: 300, warrantyMonths: 12, bundled: ['Free cleaning of 1 unit'] },
  },
};

function knot(curve: Array<[string, number]>, date: string): number {
  if (date <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (date <= curve[i][0]) {
      const [d0, v0] = curve[i - 1];
      const [d1, v1] = curve[i];
      return v0 + ((v1 - v0) * daysBetween(d0, date)) / Math.max(1, daysBetween(d0, d1));
    }
  }
  return curve[curve.length - 1][1];
}

interface Dip {
  name: string;
  from: string;
  to: string;
  pct: Record<string, number>;
}
const DIPS: Dip[] = [
  { name: '6.18 Mid-year Sale', from: '2026-06-14', to: '2026-06-20', pct: { courts: 5, 'best-denki': 5, 'harvey-norman': 3 } },
  { name: '9.9 Super Sale', from: '2026-09-07', to: '2026-09-11', pct: { courts: 6, 'best-denki': 6, 'harvey-norman': 6 } },
  { name: '11.11 Sale', from: '2026-11-05', to: '2026-11-13', pct: { courts: 9, 'best-denki': 9, 'harvey-norman': 6 } },
];
/** A short flash deal (still live today) so one shortlisted fridge shows a "good price". */
const FLASH = { key: 'lg-gnb422', slug: 'harvey-norman', from: '2026-11-13', to: '2026-11-20', pct: 13, name: 'Weekend flash deal' };

const nine = (p: number): number => Math.round(p / 10) * 10 - 1;

export const appliances: Appliance[] = APPL_DEFS.map((d, i) => ({
  id: applianceId(d.key),
  domain: 'appliance' as const,
  categoryId: catId(d.cat),
  brand: d.brand,
  name: d.name,
  modelNumber: d.model,
  packSize: makePackSize(1, 'unit', 1, 'unit'),
  isVariableWeight: false,
  barcodes: [],
  identSource: 'scraper_listing' as const,
  identConfidence: 0.95,
  createdAt: `2026-0${6 + (i % 3)}-1${i}T20:30:00+08:00`,
  applianceCategory: d.slugCat,
  spec: { ...d.spec, specSourceUrl: `https://www.${d.brand.toLowerCase().replace(/\s+/g, '')}.com/sg/${d.model.toLowerCase()}` },
}));

export const applianceListingRecords: RetailerListing[] = [];
export const applianceObservations: PriceObservation[] = [];
export const applianceExtras: Record<string, ApplianceOfferExtras> = {};
export const appliancePromotions: Promotion[] = [];
export const applianceDocuments: StoredDocument[] = [];

const runStats: Record<string, { listings: number }> = {};

for (const def of APPL_DEFS) {
  const appl = appliances.find((a) => a.id === applianceId(def.key))!;
  for (const slug of def.at) {
    const rule = EXTRAS[slug][def.cat];
    const sku = `${String(fnv(`${slug}${def.model}`) % 900000 + 100000)}`;
    const listing: RetailerListing = {
      id: `lst-${slug}-${def.key}`,
      retailerId: retailerId(slug),
      productId: appl.id,
      retailerSku: sku,
      url: `https://${RETAILER_HOSTS[slug]}/p/${def.model.toLowerCase()}-${sku}`,
      titleRaw: `${def.brand} ${def.model} ${def.name}`,
      identification: { source: 'scraper_listing', confidence: 0.97, matchType: 'exact' },
      active: true,
      lastSeenAt: at(TODAY, '04:40:10'),
    };
    applianceListingRecords.push(listing);
    runStats[slug] = { listings: (runStats[slug]?.listings ?? 0) + 1 };

    for (let day = APPL_START; day <= TODAY; day = addDays(day, 2)) {
      const base = def.list * RETAILER_FACTOR[slug] * knot(def.curve, day);
      const shelf = nine(base);
      let effective = shelf;
      let promo: Promotion | undefined;
      const dip = DIPS.find((x) => day >= x.from && day <= x.to && x.pct[slug]);
      const flash = FLASH.key === def.key && FLASH.slug === slug && day >= FLASH.from && day <= FLASH.to ? FLASH : undefined;
      const pct = flash ? flash.pct : dip ? dip.pct[slug] : 0;
      const label = flash ? flash.name : dip?.name;
      const observedAt = at(day, `0${3 + (fnv(slug) % 2)}:${String(10 + (fnv(def.key) % 40)).padStart(2, '0')}:00`);
      if (pct) {
        effective = nine(base * (1 - pct / 100));
        promo = {
          id: `promo-${slug}-${def.key}-${label!.split(' ')[0]}-${day}`,
          retailerId: retailerId(slug),
          productId: appl.id,
          retailerListingId: listing.id,
          type: 'percent_off',
          descriptionRaw: `${label} -${pct}%`,
          percentOff: pct,
          promoPrice: effective,
          validFrom: at(flash ? flash.from : dip!.from, '00:00:00'),
          validTo: at(flash ? flash.to : dip!.to, '23:59:59'),
          sourceUrl: listing.url,
          observedAt,
        };
        appliancePromotions.push(promo);
      }
      const id = `obs-${slug}-${def.key}-${day}`;
      applianceObservations.push({
        id,
        retailerId: retailerId(slug),
        productId: appl.id,
        retailerListingId: listing.id,
        source: 'scraper',
        sourceAdapter: `${slug}@1.1.0`,
        sourceUrl: listing.url,
        observedAt,
        validFrom: promo?.validFrom,
        validTo: promo?.validTo,
        channel: 'online',
        currency: 'SGD',
        shelfPrice: shelf,
        effectivePrice: effective,
        promotion: promo,
        membershipRequired: false,
        availability: 'in_stock',
        packSize: appl.packSize,
        unitPrice: unitPriceFor(effective, 1, 'unit'),
        matchType: 'exact',
        validationStatus: 'valid',
        validationFlags: [],
        priceKind: 'market',
      });
      applianceExtras[id] = {
        deliveryFee: rule.delivery,
        installationFee: rule.install,
        disposalFee: rule.disposal,
        bundledItems: rule.bundled,
        warrantyMonthsOffered: rule.warrantyMonths,
        extendedWarrantyPrice: rule.extWarranty,
        landedPrice: effective + rule.delivery + rule.install,
      };
    }
  }
}

// ── manual in-store quote (Gain City is not scraped: terms not reviewed) ──
export const priceTagDocument: StoredDocument = {
  id: 'doc-pricetag-0012',
  householdId: HOUSEHOLD_ID,
  kind: 'price_tag',
  storagePath: 'price-tags/2026/11/doc-pricetag-0012.jpg',
  mimeType: 'image/jpeg',
  byteSize: 268_410,
  sha256: fakeSha256('pricetag|0012'),
  captureChannel: 'app_camera',
  uploadedByMemberId: 'usr-daniel',
  createdAt: '2026-11-12T15:24:00+08:00',
};
applianceDocuments.push(priceTagDocument);

const quoteAppl = appliances.find((a) => a.id === applianceId('samsung-rt38'))!;
export const manualQuote: PriceObservation = {
  id: 'obs-gain-city-samsung-rt38-quote-20261112',
  retailerId: retailerId('gain-city'),
  productId: quoteAppl.id,
  householdId: HOUSEHOLD_ID,
  source: 'manual_in_store',
  sourceUrl: `nooki://documents/${priceTagDocument.id}`,
  sourceDocumentId: priceTagDocument.id,
  observedAt: '2026-11-12T15:20:00+08:00',
  validTo: at('2026-11-30', '23:59:59'),
  channel: 'in_store',
  currency: 'SGD',
  shelfPrice: 1198,
  effectivePrice: 1098,
  membershipRequired: false,
  availability: 'unknown',
  packSize: quoteAppl.packSize,
  unitPrice: unitPriceFor(1098, 1, 'unit'),
  matchType: 'exact',
  validationStatus: 'valid',
  validationFlags: [],
  priceKind: 'market',
};
applianceObservations.push(manualQuote);
applianceExtras[manualQuote.id] = {
  deliveryFee: 40,
  installationFee: undefined, // not stated on the tag
  bundledItems: ['Free 1-year extended warranty'],
  warrantyMonthsOffered: 36,
  landedPrice: 1098 + 40,
};

/** Current offer per (appliance, retailer): the latest observation (incl. the manual quote). */
export const applianceListings: ApplianceListing[] = (() => {
  const latest = new Map<string, PriceObservation>();
  for (const o of applianceObservations) {
    const k = `${o.productId}|${o.retailerId}`;
    const cur = latest.get(k);
    if (!cur || cur.observedAt < o.observedAt) latest.set(k, o);
  }
  return [...latest.values()]
    .sort((a, b) => a.productId.localeCompare(b.productId) || a.retailerId.localeCompare(b.retailerId))
    .map((o) => ({
      listing: applianceListingRecords.find((l) => l.id === o.retailerListingId),
      observation: o,
      extras: applianceExtras[o.id],
      label: o.source === 'manual_in_store' ? 'In-store, manual' : 'Online',
    }));
})();

// ── shortlist ──
export const shortlists: Shortlist[] = [
  {
    id: 'sl-kitchen-fridge',
    householdId: HOUSEHOLD_ID,
    name: 'Replace kitchen fridge',
    categoryId: catId('refrigerators'),
    urgency: 'planned',
    budgetMax: 1500,
    status: 'open',
    items: [
      { shortlistId: 'sl-kitchen-fridge', productId: applianceId('samsung-rt38'), rank: 1, notes: 'Cheapest of the three up front and over five years; 700 mm wide fits the alcove with 20 mm to spare.', addedByMemberId: 'usr-daniel', addedAt: '2026-10-24T21:05:00+08:00' },
      { shortlistId: 'sl-kitchen-fridge', productId: applianceId('lg-gnb422'), rank: 2, notes: 'Bottom freezer is easier on Grace; at 595 mm wide, the slimmest.', addedByMemberId: 'usr-grace', addedAt: '2026-10-25T08:40:00+08:00' },
      { shortlistId: 'sl-kitchen-fridge', productId: applianceId('panasonic-nrbx471'), rank: 3, notes: '5 ticks: lowest running cost, but priciest up front.', addedByMemberId: 'usr-marcus', addedAt: '2026-10-26T19:12:00+08:00' },
    ],
    createdByMemberId: 'usr-daniel',
    createdAt: '2026-10-24T21:00:00+08:00',
  },
];

// ── scraper config for appliance retailers ──
const APPL_RUN_START: Record<string, string> = { courts: '04:30:00', 'harvey-norman': '04:36:00', 'best-denki': '04:42:00' };
export const applianceScrapeRuns: ScrapeRun[] = ['courts', 'harvey-norman', 'best-denki'].map((slug) => {
  const n = runStats[slug].listings;
  const startedAt = at(TODAY, APPL_RUN_START[slug]);
  return {
    id: `scr-${slug}-${TODAY.replaceAll('-', '')}`,
    retailerId: retailerId(slug),
    adapterVersion: '1.1.0',
    startedAt,
    finishedAt: addMinutes(startedAt, 3),
    status: 'succeeded' as const,
    listingsRequested: n,
    fetched: n,
    observationsValid: n,
    observationsQuarantined: 0,
    observationsRejected: 0,
    httpErrors: 0,
    blockedByRobots: 0,
  };
});

export const applianceScraperConfigs: ScraperAdapterConfig[] = [
  ...['courts', 'harvey-norman', 'best-denki'].map((slug) => ({
    retailerId: retailerId(slug),
    adapterKey: slug,
    adapterVersion: '1.1.0',
    enabled: true,
    termsReviewedAt: '2026-06-09T20:15:00+08:00',
    termsReviewedByMemberId: 'usr-grace',
    termsUrl: `https://${RETAILER_HOSTS[slug]}/terms`,
    termsNotes: 'Appliance product pages only. Price shown online excludes installation.',
    robotsCheckedAt: '2026-11-16T01:00:00+08:00',
    minIntervalMs: 4000,
    runWindow: '01:00-05:00',
    maxListingsPerRun: 200,
    consecutiveFailures: 0,
    lastRun: applianceScrapeRuns.find((r) => r.retailerId === retailerId(slug)),
  })),
  {
    retailerId: retailerId('gain-city'),
    adapterKey: 'gain-city',
    adapterVersion: '0.0.0',
    enabled: false,
    minIntervalMs: 3000,
    runWindow: '01:00-05:00',
    maxListingsPerRun: 0,
    consecutiveFailures: 0,
    disabledReason: 'Terms review pending; use manual in-store quotes for now.',
  },
];

void fromCents;
