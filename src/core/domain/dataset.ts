/** The Dataset shape the engines read (runtime-neutral; the sample instance lives in core/testing/sample). */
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
  ShoppingListItem,
  StoredDocument,
  TrackedProduct,
  Asset,
} from './types.ts';

/** An Open Food Facts answer (data-contract 4.8). */
export interface BarcodeLookup {
  gtin14: string;
  status: 'found' | 'not_found' | 'error';
  draft?: { brand?: string; name?: string; quantityText?: string };
}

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
  /** Market price observations in S$ (grocery + appliances, incl. the manual in-store quote). */
  observations: PriceObservation[];
  /**
   * D43: shelf prices in ringgit (Jaya Grocer's online store), kept out of `observations` so no S$ rule (Buy now,
   * usual price, alerts, Where to shop) ever reads them. Shown only on the product page's "In JB" line.
   */
  myrObservations?: PriceObservation[];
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
  /** shopping/ records. Absent when there are none (the sample dataset has none). */
  shoppingItems?: ShoppingListItem[];
  /** lookups/*.result.json: answers to barcode lookup requests. Absent when there are none. */
  barcodeLookups?: BarcodeLookup[];
  config: AppConfig;
}
