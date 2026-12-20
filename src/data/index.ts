/**
 * Nooki mock data layer. "Today" is 2026-11-17 (Asia/Singapore), currency SGD, GST 9%.
 *
 *   import { dataset } from '@/data';
 *
 * Everything is derived deterministically at module load (no randomness, no network). Paid prices
 * (Purchase lines, derived ONLY from approved / auto-approved receipts) and market prices
 * (PriceObservation) are separate arrays and are never mixed without their PriceKind label.
 */
import type {
  Appliance,
  ApplianceListing,
  ApplianceOfferExtras,
  AuditEntry,
  Category,
  EquivalenceGroup,
  Household,
  HouseholdInvite,
  Id,
  IsoDate,
  IsoDateTime,
  Member,
  Notification,
  NotificationChannel,
  NotificationPreference,
  PriceObservation,
  Product,
  ProductAlias,
  Promotion,
  Purchase,
  Receipt,
  Retailer,
  RetailerListing,
  ScrapeRun,
  ScraperAdapterConfig,
  Shortlist,
  StoredDocument,
  TrackedProduct,
  Asset,
} from '../domain/types.ts';
import { applianceDocuments, applianceExtras, applianceListings, applianceObservations, appliancePromotions, applianceScrapeRuns, applianceScraperConfigs, appliances, applianceListingRecords, shortlists } from './appliances.ts';
import { assetDocuments, assets } from './assets.ts';
import { categories, equivalenceGroups, products } from './catalogue.ts';
import { household, invites, members, notificationChannels, notificationPreferences } from './household.ts';
import { NOW, TODAY } from './helpers.ts';
import { groceryScrapeRuns, groceryScraperConfigs, observations, promotions, retailerListings, trackedProducts } from './market.ts';
import { extraAudit, notifications } from './notifications.ts';
import { aliases, documents, purchases, receiptAudit, receipts } from './receipts.ts';
import { retailers } from './retailers.ts';

/** app_config values the engines read (thresholds live here; changing them needs a new engine version). */
export interface AppConfig {
  tariffSgdPerKwh: number;
  /** Singapore sale windows (start dates) used by the appliance "sale soon" rule. */
  saleWindows: Array<{ name: string; startsOn: IsoDate }>;
}

export interface Dataset {
  today: IsoDate;
  now: IsoDateTime;
  household: Household;
  members: Member[];
  invites: HouseholdInvite[];
  retailers: Retailer[];
  categories: Category[];
  equivalenceGroups: EquivalenceGroup[];
  /** Grocery + household supply products. */
  products: Product[];
  appliances: Appliance[];
  aliases: ProductAlias[];
  documents: StoredDocument[];
  receipts: Receipt[];
  /** Verified purchases: derived from approved / auto_approved receipts only. */
  purchases: Purchase[];
  retailerListings: RetailerListing[];
  /** Market price observations (grocery + appliances, incl. the manual in-store quote). */
  observations: PriceObservation[];
  promotions: Promotion[];
  applianceExtras: Record<Id, ApplianceOfferExtras>;
  /** Latest offer per appliance x retailer, incl. the manual in-store quote. */
  applianceListings: ApplianceListing[];
  trackedProducts: TrackedProduct[];
  scraperConfigs: ScraperAdapterConfig[];
  scrapeRuns: ScrapeRun[];
  shortlists: Shortlist[];
  assets: Asset[];
  notificationChannels: NotificationChannel[];
  notificationPreferences: NotificationPreference[];
  notifications: Notification[];
  audit: AuditEntry[];
  config: AppConfig;
}

const audit: AuditEntry[] = [...receiptAudit, ...extraAudit.map((e) => ({ ...e, id: 0 }))]
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  .map((e, i) => ({ ...e, id: i + 1 }));

export const config: AppConfig = {
  tariffSgdPerKwh: 0.31,
  saleWindows: [
    { name: 'Black Friday', startsOn: '2026-11-27' },
    { name: '12.12 Sale', startsOn: '2026-12-12' },
    { name: '9.9 Super Sale', startsOn: '2027-09-09' },
    { name: '11.11 Sale', startsOn: '2027-11-11' },
    { name: 'Great Singapore Sale', startsOn: '2027-06-01' },
  ],
};

export const dataset: Dataset = {
  today: TODAY,
  now: NOW,
  household,
  members,
  invites,
  retailers,
  categories,
  equivalenceGroups,
  products,
  appliances,
  aliases,
  documents: [...documents, ...assetDocuments, ...applianceDocuments],
  receipts,
  purchases,
  retailerListings: [...retailerListings, ...applianceListingRecords],
  observations: [...observations, ...applianceObservations],
  promotions: [...promotions, ...appliancePromotions],
  applianceExtras,
  applianceListings,
  trackedProducts,
  scraperConfigs: [...groceryScraperConfigs, ...applianceScraperConfigs],
  scrapeRuns: [...groceryScrapeRuns, ...applianceScrapeRuns],
  shortlists,
  assets,
  notificationChannels,
  notificationPreferences,
  notifications,
  audit,
  config,
};

export { TODAY, NOW };
export { ean13Of, isValidEan13 } from './helpers.ts';
export default dataset;
