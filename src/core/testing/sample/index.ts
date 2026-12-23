/**
 * Nooki mock data layer. "Today" is 2026-11-17 (Asia/Singapore), currency SGD, GST 9%.
 *
 *   import { dataset } from '@/core/testing/sample';
 *
 * Everything is derived deterministically at module load (no randomness, no network). Paid prices
 * (Purchase lines, derived ONLY from approved / auto-approved receipts) and market prices
 * (PriceObservation) are separate arrays and are never mixed without their PriceKind label.
 */
import type { AuditEntry } from '../../domain/types.ts';
import type { AppConfig, Dataset } from '../../domain/dataset.ts';
import { applianceDocuments, applianceExtras, applianceListings, applianceObservations, appliancePromotions, applianceScrapeRuns, applianceScraperConfigs, appliances, applianceListingRecords, shortlists } from './appliances.ts';
import { assetDocuments, assets } from './assets.ts';
import { categories, equivalenceGroups, products } from './catalogue.ts';
import { household, invites, members, notificationChannels, notificationPreferences } from './household.ts';
import { NOW, TODAY } from '../../domain/helpers.ts';
import { groceryScrapeRuns, groceryScraperConfigs, observations, promotions, retailerListings, trackedProducts } from './market.ts';
import { extraAudit, notifications } from './notifications.ts';
import { aliases, documents, purchases, receiptAudit, receipts } from './receipts.ts';
import { retailers } from './retailers.ts';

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

export type { AppConfig, Dataset };
export { TODAY, NOW };
export { ean13Of, isValidEan13 } from '../../domain/helpers.ts';
export default dataset;
