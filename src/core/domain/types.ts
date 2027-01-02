/**
 * SOURCE OF TRUTH: docs/domain-types.ts. This file is a verbatim copy so the prototype can import it
 * via "@/domain/types". Keep in sync: edit docs/domain-types.ts first, then re-copy
 * (tail -n +1 docs/domain-types.ts after this header).
 */

/**
 * Nooki domain types (camelCase mirror of docs/architecture.md §3).
 * Standalone: no imports. Usable by the prototype with typed mock data.
 *
 * Conventions:
 * - IDs are strings (UUIDs in production).
 * - Dates/times are ISO 8601 strings: IsoDateTime "2026-11-17T09:30:00+08:00", IsoDate "2026-11-17".
 * - Money is SGD in dollars with 2 dp (D20). Unit prices are SGD per base unit (g / ml / unit).
 * - Paid prices (PurchaseLine) and market prices (PriceObservation) are distinct types and never share a list
 *   without the PriceKind label.
 */

// ───────────────────────── primitives ─────────────────────────

export type Id = string;
export type IsoDateTime = string;
export type IsoDate = string;
/** SGD amount in dollars, 2 dp. */
export type MoneySgd = number;
/** 0..1 */
export type Probability = number;
/** SGD everywhere by default; MYR only for Johor Bahru receipts and Jaya Grocer shelf prices (D43). */
export type CurrencyCode = 'SGD' | 'MYR';
export type CountryCode = 'SG' | 'MY';

/** The owner's own exchange rate (D43): "S$1 = RM myrPerSgd", typed in Settings. Never a bank or API rate. */
export interface ExchangeRate {
  /** Ringgit per Singapore dollar, e.g. 3.3 (at most 4 decimals, 1 to 10). */
  myrPerSgd: number;
  /** When the owner last changed it. */
  setAt: IsoDateTime;
}

export type ProductDomain = 'grocery' | 'household_supply' | 'appliance';
export type BaseUnit = 'g' | 'ml' | 'unit';
export type PackUnit = 'g' | 'kg' | 'ml' | 'l' | 'unit';
export type PriceChannel = 'online' | 'in_store';
export type PriceKind = 'paid' | 'market';
export type MatchType = 'exact' | 'equivalent';
export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'none';

export type IdentificationSource =
  | 'barcode_off'
  | 'barcode_cache'
  | 'barcode_paid'
  | 'receipt_alias'
  | 'receipt_fuzzy'
  | 'llm_suggested'
  | 'manual'
  | 'scraper_listing';

export interface Identification {
  source: IdentificationSource;
  confidence: Probability;
  matchType: MatchType;
  verifiedByMemberId?: Id;
  verifiedAt?: IsoDateTime;
}

// ───────────────────────── unit prices ─────────────────────────

export interface PackSize {
  packQuantity: number;
  packUnit: PackUnit;
  packCount: number;
  baseUnit: BaseUnit;
  /** packQuantity × unit factor (kg/l → ×1000) × packCount */
  baseQuantity: number;
  /** Human label, e.g. "2 × 1 L" */
  label: string;
}

/** How unit prices are displayed: per 100 g, per 100 ml, per 1 unit, per 1 kg. */
export interface DisplayBasis {
  baseUnit: BaseUnit;
  per: 1 | 100 | 1000;
  label: string; // "per 100 g"
}

export interface UnitPrice {
  /** SGD per single base unit (g / ml / unit). */
  perBaseUnit: number;
  baseUnit: BaseUnit;
  /** Convenience: perBaseUnit × displayBasis.per */
  displayValue: MoneySgd;
  displayBasis: DisplayBasis;
}

export interface UnitPriceComparison {
  kind: PriceKind;
  unitPrice: UnitPrice;
  packSize: PackSize;
  matchType: MatchType;
}

// ───────────────────────── household ─────────────────────────

export interface Household {
  id: Id;
  name: string;
  currency: CurrencyCode;
  timezone: 'Asia/Singapore' | (string & {});
  gstRate: number; // 0.09
  membershipPrograms: string[];
  createdAt: IsoDateTime;
  /** S$1 = RM x, set by the owner; absent until they set it (ringgit amounts then go to review). */
  exchangeRate?: ExchangeRate;
}

/** All members have equal rights (D16) – deliberately no role field. */
export interface Member {
  householdId: Id;
  userId: Id;
  displayName: string;
  email?: string;
  avatarUrl?: string;
  telegramUserId?: number;
  status: 'active' | 'left';
  joinedAt: IsoDateTime;
}

export interface HouseholdInvite {
  id: Id;
  householdId: Id;
  email: string;
  invitedByMemberId: Id;
  expiresAt: IsoDateTime;
  acceptedAt?: IsoDateTime;
}

// ───────────────────────── catalogue ─────────────────────────

export type RetailerSlug = 'fairprice' | 'sheng-siong' | 'cold-storage' | 'giant' | 'redmart' | (string & {});

export interface Retailer {
  id: Id;
  slug: RetailerSlug;
  name: string;
  website?: string;
  sellsGrocery: boolean;
  sellsAppliance: boolean;
  logoUrl?: string;
  /** Where the shop is: SG (Singapore) or MY (Johor Bahru, D43). */
  country: CountryCode;
  /** The currency its receipts and shelf prices are in. */
  currency: CurrencyCode;
}

export interface Category {
  id: Id;
  parentId?: Id;
  slug: string;
  name: string;
  domain: ProductDomain;
  perishable: boolean;
  defaultBaseUnit: BaseUnit;
}

export interface EquivalenceGroup {
  id: Id;
  name: string;
  categoryId: Id;
  baseUnit: BaseUnit;
}

export type BarcodeSymbology = 'ean13' | 'ean8' | 'upca' | 'upce' | 'gtin14';

export interface Barcode {
  /** Normalised GTIN-14 */
  barcode: string;
  productId: Id;
  symbology: BarcodeSymbology;
  packagingNote?: string;
  source: IdentificationSource;
  confidence: Probability;
  verifiedAt?: IsoDateTime;
}

export interface Product {
  id: Id;
  domain: ProductDomain;
  categoryId: Id;
  brand?: string;
  name: string;
  variantLabel?: string;
  modelNumber?: string;
  packSize: PackSize;
  isVariableWeight: boolean;
  equivalenceGroupId?: Id;
  imageUrl?: string;
  barcodes: Barcode[];
  identSource: IdentificationSource;
  identConfidence: Probability;
  createdAt: IsoDateTime;
}

/** Alias of Product's packaging variant via Barcode (multiple barcodes per product). */
export type ProductVariant = Barcode;

export interface ProductAlias {
  id: Id;
  householdId: Id;
  retailerId: Id;
  normalisedText: string;
  productId: Id;
  matchType: MatchType;
  source: IdentificationSource;
  confidence: Probability;
}

// ───────────────────────── documents & receipts (raw / working) ─────────────────────────

export type CaptureChannel = 'app_camera' | 'app_upload_image' | 'app_upload_pdf' | 'telegram' | 'manual_entry';
export type DocumentKind = 'receipt' | 'price_tag' | 'manual' | 'warranty_card' | 'invoice' | 'service_report' | 'photo';

export interface StoredDocument {
  id: Id;
  householdId: Id;
  kind: DocumentKind;
  storagePath: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'application/pdf';
  byteSize: number;
  sha256: string;
  captureChannel: CaptureChannel;
  uploadedByMemberId?: Id;
  /** Signed URL for display (prototype: static path). */
  previewUrl?: string;
  createdAt: IsoDateTime;
}

export type ReceiptStatus = 'processing' | 'needs_review' | 'auto_approved' | 'approved' | 'rejected' | 'duplicate';
export type GstMode = 'inclusive' | 'exclusive' | 'absent';

export type ApprovalRuleId = 'R1_total_reconciles' | 'R2_retailer_and_date' | 'R3_not_duplicate' | 'R4_all_lines_matched'
  /** D43: ringgit receipts only. The store's currency is known and the owner's exchange rate is set. */
  | 'R5_currency';

export interface ApprovalCheck {
  rule: ApprovalRuleId;
  passed: boolean;
  detail?: string; // e.g. "Lines sum S$84.30 vs printed S$84.35 (diff S$0.05)"
}

export interface Reconciliation {
  linesTotal: MoneySgd;
  adjustmentsTotal: MoneySgd;
  gstAdded: MoneySgd;
  computedTotal: MoneySgd;
  printedTotal?: MoneySgd;
  difference?: MoneySgd;
  withinTolerance: boolean; // |difference| <= 0.01
  gstPlausible?: boolean;
}

export interface FieldConfidence {
  description: Probability;
  quantity: Probability;
  unitPrice: Probability;
  amount: Probability;
}

export interface LineDiscount {
  label: string;
  amount: MoneySgd; // positive = money off
}

/** Immutable model output for one receipt line. */
export interface ExtractedLine {
  id: Id;
  extractionRunId: Id;
  receiptId: Id;
  lineNo: number;
  rawText: string;
  description: string;
  barcode?: string;
  quantity?: number;
  quantityUnit?: 'each' | 'kg' | 'g';
  unitPrice?: number;
  amount?: MoneySgd;
  discounts: LineDiscount[];
  isNonProduct: boolean;
  confidence: FieldConfidence;
}

export type LineKind = 'product' | 'fee' | 'deposit' | 'other';

export interface ProductMatchSuggestion {
  productId: Id;
  matchType: MatchType;
  source: IdentificationSource;
  confidence: Probability;
}

/** Editable working copy used in the review queue. */
export interface ReviewLine {
  id: Id;
  receiptId: Id;
  extractedLineId?: Id;
  lineNo: number;
  kind: LineKind;
  description: string;
  quantity: number;
  quantityUnit?: 'each' | 'kg' | 'g';
  unitPrice?: number;
  lineDiscount: MoneySgd;
  lineTotal: MoneySgd;
  productId?: Id;
  identification?: Identification;
  suggestions: ProductMatchSuggestion[];
  editedByMemberId?: Id;
  editedAt?: IsoDateTime;
}

export type ReceiptAdjustmentKind = 'receipt_discount' | 'voucher_discount' | 'service_charge' | 'rounding';

export interface ReceiptAdjustment {
  id: Id;
  receiptId: Id;
  kind: ReceiptAdjustmentKind;
  label: string;
  amount: MoneySgd; // negative reduces total
  source: 'extracted' | 'reviewer';
}

export type ExtractionStatus = 'queued' | 'running' | 'succeeded' | 'schema_invalid' | 'refused' | 'failed';

export interface ExtractionRun {
  id: Id;
  receiptId: Id;
  provider: string;
  model: string;
  promptVersion: string;
  schemaVersion: string;
  status: ExtractionStatus;
  parsed?: ExtractedReceiptV1;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  error?: string;
  startedAt: IsoDateTime;
  finishedAt?: IsoDateTime;
}

/** One stored page of a captured receipt (capture.json `pages[]`). */
export interface ReceiptPage {
  path: string;
  mimeType: 'image/jpeg' | 'application/pdf';
  byteSize: number;
  sha256: string;
}

export interface Receipt {
  id: Id;
  householdId: Id;
  documentId?: Id;
  document?: StoredDocument;
  captureChannel: CaptureChannel;
  status: ReceiptStatus;
  retailerId?: Id;
  retailerNameRaw?: string;
  /** Currency the receipt is printed in (D43); absent means SGD. Amounts on the receipt are in this currency. */
  currency?: CurrencyCode;
  storeLabel?: string;
  purchasedAt?: IsoDateTime;
  receiptNumber?: string;
  printedTotal?: MoneySgd;
  gstMode?: GstMode;
  gstAmount?: MoneySgd;
  roundingAdjustment: MoneySgd;
  duplicateOfReceiptId?: Id;
  approvalChecks?: ApprovalCheck[];
  reconciliation?: Reconciliation;
  latestExtraction?: ExtractionRun;
  extractedLines: ExtractedLine[];
  reviewLines: ReviewLine[];
  adjustments: ReceiptAdjustment[];
  purchaseId?: Id;
  approvedByMemberId?: Id;
  approvedAt?: IsoDateTime;
  rejectedReason?: string;
  createdByMemberId?: Id;
  createdAt: IsoDateTime;
  /** Stored pages from capture.json (file dedupe, photo display). Absent without a capture file. */
  pages?: ReceiptPage[];
  /** Highest read request so far: n of the newest extraction-<n> or retry-<n> (the capture is request 1). The next retry is n + 1. */
  readRequest?: number;
}

// Extraction schema v1 (architecture §5.1.1), camelCase as returned by the provider.
export interface ExtractedReceiptV1 {
  retailer: {
    name: string | null;
    branch: string | null;
    uen: string | null;
    /** Schema 1.1 (D43): printed address and phone, as printed. */
    address?: string | null;
    /** Schema 1.1: the country the receipt shows (address, currency, tax). */
    country?: CountryCode | null;
    confidence: Probability;
  };
  transaction: { date: string | null; time: string | null; receiptNumber: string | null; confidence: Probability };
  lines: Array<{
    lineNo: number;
    rawText: string;
    description: string;
    barcode: string | null;
    quantity: number | null;
    quantityUnit: 'each' | 'kg' | 'g' | null;
    unitPrice: number | null;
    amount: number | null;
    discounts: LineDiscount[];
    isNonProduct: boolean;
    confidence: FieldConfidence;
  }>;
  adjustments: Array<{ kind: ReceiptAdjustmentKind; label: string; amount: number }>;
  totals: {
    subtotal: number | null;
    gstMode: GstMode;
    gstAmount: number | null;
    gstRate: number | null;
    total: number | null;
    /** Schema 1.1: currency printed (RM -> MYR, S$ -> SGD). */
    currency?: CurrencyCode | null;
    /** Schema 1.1: the tax's own label, e.g. "GST", "SST", "Service tax". */
    taxLabel?: string | null;
    confidence: Probability;
  };
  tenders: Array<{ method: string; amount: number }>;
  documentQuality: { isReceipt: boolean; legible: boolean; truncated: boolean; notes: string | null };
}

export interface ExtractedPriceTagV1 {
  retailerName: string | null;
  brand: string | null;
  modelNumber: string | null;
  productName: string | null;
  price: number | null;
  promoPrice: number | null;
  promoText: string | null;
  validTo: string | null;
  bundledItems: string[];
  confidence: Probability;
}

// ───────────────────────── verified purchases (paid prices) ─────────────────────────

export interface Purchase {
  id: Id;
  householdId: Id;
  receiptId?: Id;
  source: 'receipt' | 'manual';
  retailerId: Id;
  channel: PriceChannel;
  purchasedAt: IsoDateTime;
  subtotal: MoneySgd;
  adjustmentsTotal: MoneySgd;
  gstAmount: MoneySgd;
  total: MoneySgd;
  approvedVia: 'auto' | 'member';
  approvedByMemberId?: Id;
  lines: PurchaseLine[];
  createdAt: IsoDateTime;
  /**
   * D43: the receipt was in ringgit. Every amount above is in S$, converted at the owner's rate when it was saved;
   * this keeps what was printed and the rate used, so a later rate change never rewrites the purchase.
   */
  original?: PurchaseOriginal;
}

export interface PurchaseOriginal {
  currency: 'MYR';
  /** The rate used: S$1 = RM myrPerSgd. */
  myrPerSgd: number;
  subtotal: number;
  adjustmentsTotal: number;
  gstAmount: number;
  total: number;
  lines: Array<{ lineNo: number; lineTotalPaid: number; allocatedAdjustment: number }>;
}

export interface PurchaseLine {
  id: Id;
  purchaseId: Id;
  lineNo: number;
  kind: LineKind;
  productId?: Id;
  description: string;
  identification?: Identification;
  quantity: number;
  baseQuantity?: number;
  unitPricePaid: number;
  lineDiscount: MoneySgd;
  allocatedAdjustment: MoneySgd;
  lineTotalPaid: MoneySgd;
  /** (lineTotalPaid + allocatedAdjustment) / baseQuantity */
  unitPrice?: UnitPrice;
  priceKind: 'paid';
}

/** One row in the Product Purchase Dashboard (Module B). */
export interface ProductPurchaseSummary {
  productId: Id;
  productName: string;
  brand?: string;
  categoryId: Id;
  packSize: PackSize;
  purchaseCount: number;
  totalQuantity: number;
  totalBaseQuantity: number;
  totalSpent: MoneySgd;
  lastPurchasedAt: IsoDateTime;
  lowestPaid: PricePoint;
  averagePaidUnitPrice: UnitPrice;
  highestPaid: PricePoint;
  priceTrend: 'rising' | 'falling' | 'flat' | 'unknown';
}

export interface PricePoint {
  kind: PriceKind;
  unitPrice: UnitPrice;
  retailerId: Id;
  at: IsoDateTime;
  purchaseLineId?: Id;
  priceObservationId?: Id;
}

// ───────────────────────── market prices ─────────────────────────

export type ObservationSource = 'scraper' | 'manual_in_store' | 'manual_online';
export type ValidationStatus = 'valid' | 'quarantined' | 'rejected';
export type Availability = 'in_stock' | 'low_stock' | 'out_of_stock' | 'unknown';
export type PromoType = 'price_cut' | 'percent_off' | 'multi_buy' | 'bundle' | 'member_price' | 'gift_with_purchase';

export interface Promotion {
  id: Id;
  retailerId: Id;
  productId?: Id;
  retailerListingId?: Id;
  type: PromoType;
  descriptionRaw: string;
  minQty?: number;
  promoPrice?: MoneySgd;
  percentOff?: number;
  membershipProgram?: string;
  validFrom?: IsoDateTime;
  validTo?: IsoDateTime;
  sourceUrl: string;
  observedAt: IsoDateTime;
}

export interface RetailerListing {
  id: Id;
  retailerId: Id;
  productId?: Id;
  retailerSku: string;
  url: string;
  titleRaw: string;
  packTextRaw?: string;
  identification?: Identification;
  active: boolean;
  lastSeenAt: IsoDateTime;
}

export interface PriceObservation {
  id: Id;
  retailerId: Id;
  productId: Id;
  retailerListingId?: Id;
  householdId?: Id; // only for manual captures
  source: ObservationSource;
  sourceAdapter?: string;
  /** Required. https URL, or nooki://documents/{id} for manual in-store captures. */
  sourceUrl: string;
  sourceDocumentId?: Id;
  observedAt: IsoDateTime;
  validFrom?: IsoDateTime;
  validTo?: IsoDateTime;
  channel: PriceChannel;
  currency: CurrencyCode;
  shelfPrice: MoneySgd;
  effectivePrice: MoneySgd;
  promotion?: Promotion;
  membershipRequired: boolean;
  membershipProgram?: string;
  availability: Availability;
  packSize: PackSize;
  unitPrice: UnitPrice;
  matchType: MatchType;
  validationStatus: ValidationStatus;
  validationFlags: string[];
  priceKind: 'market';
}

export interface TrackedProduct {
  householdId: Id;
  productId: Id;
  includeEquivalents: boolean;
  alertDropPct: number; // default 10 (D13)
  createdAt: IsoDateTime;
}

export interface ScraperAdapterConfig {
  retailerId: Id;
  adapterKey: string;
  adapterVersion: string;
  enabled: boolean;
  termsReviewedAt?: IsoDateTime;
  termsReviewedByMemberId?: Id;
  termsUrl?: string;
  termsNotes?: string;
  robotsCheckedAt?: IsoDateTime;
  minIntervalMs: number; // >= 3000 (D11)
  runWindow: string; // "01:00-05:00"
  maxListingsPerRun: number;
  consecutiveFailures: number;
  circuitOpenUntil?: IsoDateTime;
  disabledReason?: string;
  lastRun?: ScrapeRun;
}

export interface ScrapeRun {
  id: Id;
  retailerId: Id;
  adapterVersion: string;
  startedAt: IsoDateTime;
  finishedAt?: IsoDateTime;
  status: 'running' | 'succeeded' | 'partial' | 'failed' | 'stopped';
  listingsRequested: number;
  fetched: number;
  observationsValid: number;
  observationsQuarantined: number;
  observationsRejected: number;
  httpErrors: number;
  blockedByRobots: number;
}

// ───────────────────────── "Should I Buy Now?" ─────────────────────────

export type Verdict = 'buy_now' | 'wait' | 'buy_if_needed' | 'insufficient_data';

export const VERDICT_LABELS: Record<Verdict, string> = {
  buy_now: 'Buy now',
  wait: 'Wait for a better price',
  buy_if_needed: 'Buy if needed',
  insufficient_data: 'Insufficient data',
};

export type PriceSignal = 'good' | 'neutral' | 'bad';
export type ReplenishmentStatus = 'due' | 'soon' | 'not_due' | 'insufficient';

export type ReasonCode =
  | 'below_usual_paid'
  | 'above_usual_paid'
  | 'low_vs_market'
  | 'high_vs_market'
  | 'promo_ends_soon'
  | 'due_soon'
  | 'stock_up_ok'
  | 'price_high_but_needed'
  | 'discounts_recur'
  | 'near_180d_low'
  | 'urgent_need'
  | 'sale_season_soon';

export type LimitationCode =
  | 'no_fresh_price'
  | 'too_little_history'
  | 'signals_conflict'
  | 'equivalent_product_price'
  | 'membership_price'
  | 'no_stock_data'
  | 'perishable'
  | 'past_prices_not_guarantee'
  | 'manual_in_store_quote'
  | 'extras_unknown';

export interface Reason {
  code: ReasonCode;
  /** Display text generated deterministically from facts. */
  text: string;
}

export interface Limitation {
  code: LimitationCode;
  text: string;
}

export interface GroceryBuyNowFacts {
  variant: 'grocery';
  currentUnitPrice?: UnitPrice;
  currentShelfPrice?: MoneySgd;
  currentRetailerId?: Id;
  currentObservedAt?: IsoDateTime;
  currentSourceUrl?: string;
  currentMatchType?: MatchType;
  promotion?: { description: string; validTo?: IsoDateTime };
  avgPaidUnitPrice?: UnitPrice;
  minPaidUnitPrice?: UnitPrice;
  nPaid: number;
  pctDiffVsAvgPaid?: number; // -0.14 = 14% below
  marketPercentile?: number; // 0..1
  market90dMin?: UnitPrice;
  market90dMedian?: UnitPrice;
  nMarketDays: number;
  marketSpanDays: number;
  householdSignal?: PriceSignal;
  marketSignal?: PriceSignal;
  combinedSignal?: PriceSignal;
  cyclicDiscount: boolean;
  perishable: boolean;
  replenishment: { status: ReplenishmentStatus; nextDueOn?: IsoDate };
}

export interface ApplianceBuyNowFacts {
  variant: 'appliance';
  currentLandedPrice?: MoneySgd;
  currentShelfPrice?: MoneySgd;
  currentRetailerId?: Id;
  currentObservedAt?: IsoDateTime;
  currentSource?: ObservationSource;
  currentSourceUrl?: string;
  min180d?: MoneySgd;
  median180d?: MoneySgd;
  percentile180d?: number;
  nMarketDays: number;
  marketSpanDays: number;
  retailersObserved: number;
  signal?: PriceSignal;
  urgency: ShortlistUrgency;
  saleSoon?: { name: string; startsOn: IsoDate };
  estimatedAnnualEnergyCost?: MoneySgd;
}

export type BuyNowFacts = GroceryBuyNowFacts | ApplianceBuyNowFacts;

export interface BuyNowRecommendation {
  id: Id;
  householdId: Id;
  productId: Id;
  variant: 'grocery' | 'appliance';
  engineVersion: string; // "g1.0" | "a1.0"
  verdict: Verdict;
  confidence: ConfidenceLevel;
  reasons: Reason[];
  limitations: Limitation[];
  facts: BuyNowFacts;
  /** LLM-written plain-English text from facts only; cannot change verdict (D18). */
  explanation?: { headline: string; body: string; model?: string; valid: boolean };
  computedAt: IsoDateTime;
  expiresAt: IsoDateTime;
}

// ───────────────────────── replenishment & shopping ─────────────────────────

export interface ReplenishmentEstimate {
  householdId: Id;
  productId: Id;
  computedAt: IsoDateTime;
  method: 'quantity_rate' | 'median_interval';
  nPurchases: number;
  nIntervalsUsed: number;
  medianIntervalDays?: number;
  iqrDays?: number;
  lastPurchasedAt?: IsoDateTime;
  nextDueOn?: IsoDate;
  windowStart?: IsoDate;
  windowEnd?: IsoDate;
  status: ReplenishmentStatus;
  confidence: ConfidenceLevel;
}

export type ShoppingListItemStatus = 'open' | 'bought' | 'removed';
export type ShoppingListItemSource = 'manual' | 'replenishment' | 'recommendation' | 'telegram';

export interface ShoppingListItem {
  id: Id;
  householdId: Id;
  productId?: Id;
  equivalenceGroupId?: Id;
  freeText?: string;
  quantity: number;
  status: ShoppingListItemStatus;
  source: ShoppingListItemSource;
  recommendationId?: Id;
  /** Best current market offer (if known), always labelled market. */
  bestOffer?: Pick<PriceObservation, 'retailerId' | 'effectivePrice' | 'unitPrice' | 'observedAt' | 'sourceUrl' | 'priceKind'>;
  addedByMemberId?: Id;
  createdAt: IsoDateTime;
  doneAt?: IsoDateTime;
  purchaseLineId?: Id;
}

// ───────────────────────── savings ─────────────────────────

export interface SavingsEntry {
  id: Id;
  householdId: Id;
  kind: 'potential' | 'realised';
  productId: Id;
  recommendationId?: Id;
  priceObservationId?: Id; // required for potential
  purchaseLineId?: Id; // required for realised
  baselineUnitPrice: number;
  compareUnitPrice: number;
  baseQuantity: number;
  amount: MoneySgd;
  baselineKind: 'household_avg_paid' | 'market_median';
  attributedToAlert: boolean;
  computedAt: IsoDateTime;
}

// ───────────────────────── appliances & shortlists ─────────────────────────

export type ApplianceCategorySlug = 'refrigerator' | 'washer' | 'dryer' | 'washer_dryer' | 'air_conditioner' | (string & {});

export interface ApplianceSpec {
  capacityL?: number;
  capacityKg?: number;
  coolingBtu?: number;
  energyTicks?: 1 | 2 | 3 | 4 | 5; // NEA energy label
  waterTicks?: 1 | 2 | 3 | 4;
  annualKwh?: number;
  dimensionsMm?: { w: number; h: number; d: number };
  noiseDb?: number;
  standardWarrantyMonths?: number;
  extra?: Record<string, string | number | boolean>;
  specSourceUrl?: string;
}

export interface Appliance extends Product {
  domain: 'appliance';
  applianceCategory: ApplianceCategorySlug;
  modelNumber: string;
  spec: ApplianceSpec;
}

export interface ApplianceOfferExtras {
  deliveryFee?: MoneySgd;
  installationFee?: MoneySgd;
  disposalFee?: MoneySgd;
  bundledItems: string[];
  warrantyMonthsOffered?: number;
  extendedWarrantyPrice?: MoneySgd;
  landedPrice: MoneySgd;
}

/** A retailer's current offer for an appliance model (market price + extras). */
export interface ApplianceListing {
  listing?: RetailerListing;
  observation: PriceObservation;
  extras: ApplianceOfferExtras;
  /** "In-store, manual" when observation.source === 'manual_in_store' (D17). */
  label: string;
}

export type ShortlistUrgency = 'replace_broken' | 'planned' | 'browsing';

export interface ShortlistItem {
  shortlistId: Id;
  productId: Id;
  notes?: string;
  rank: number;
  addedByMemberId: Id;
  addedAt: IsoDateTime;
}

export interface Shortlist {
  id: Id;
  householdId: Id;
  name: string;
  categoryId: Id;
  urgency: ShortlistUrgency;
  budgetMax?: MoneySgd;
  status: 'open' | 'decided' | 'abandoned';
  decidedProductId?: Id;
  items: ShortlistItem[];
  createdByMemberId: Id;
  createdAt: IsoDateTime;
}

// ───────────────────────── asset register ─────────────────────────

export interface Warranty {
  id: Id;
  assetId: Id;
  kind: 'manufacturer' | 'extended' | 'retailer';
  provider: string;
  startsOn: IsoDate;
  endsOn: IsoDate;
  coverage?: string;
  claimContact?: string;
  documentId?: Id;
}

export type AssetDocumentRole = 'receipt' | 'manual' | 'warranty_card' | 'installation' | 'service_report' | 'photo';

export interface AssetDocument {
  assetId: Id;
  documentId: Id;
  role: AssetDocumentRole;
  document?: StoredDocument;
}

export interface ServiceRecord {
  id: Id;
  assetId: Id;
  serviceType: 'installation' | 'maintenance' | 'repair' | 'inspection';
  performedOn: IsoDate;
  provider?: string;
  cost?: MoneySgd;
  description: string;
  documentId?: Id;
  createdByMemberId: Id;
}

export interface Reminder {
  id: Id;
  householdId: Id;
  assetId?: Id;
  kind: 'warranty_expiry' | 'maintenance' | 'custom';
  title: string;
  intervalMonths?: number;
  dueOn: IsoDate;
  leadDays: number;
  lastCompletedOn?: IsoDate;
  active: boolean;
}

export interface Asset {
  id: Id;
  householdId: Id;
  productId?: Id;
  categoryId: Id;
  brand: string;
  modelNumber: string;
  nickname?: string;
  room?: string;
  serialNumber?: string;
  purchaseLineId?: Id;
  purchasePrice?: MoneySgd;
  retailerId?: Id;
  /** Shop name typed in when it is not in the store list ("Other"). */
  retailerName?: string;
  purchasedOn?: IsoDate;
  installedOn?: IsoDate;
  /** Free gifts promised with the purchase, and whether they have arrived. */
  freebies?: string;
  freebiesReceived?: boolean;
  status: 'active' | 'disposed' | 'sold';
  disposedOn?: IsoDate;
  notes?: string;
  warranties: Warranty[];
  documents: AssetDocument[];
  serviceRecords: ServiceRecord[];
  reminders: Reminder[];
  createdAt: IsoDateTime;
}

// ───────────────────────── notifications ─────────────────────────

export type NotificationChannelKind = 'telegram' | 'whatsapp' | 'email';
export type NotificationEventType =
  | 'price_drop'
  | 'warranty_expiry'
  | 'maintenance_due'
  | 'weekly_digest'
  | 'running_out'
  | 'receipt_processed'
  | 'receipt_needs_review'
  | 'scraper_alert';

export interface NotificationChannel {
  id: Id;
  householdId: Id;
  kind: NotificationChannelKind;
  externalRef: string; // Telegram chat_id
  displayName: string;
  verifiedAt?: IsoDateTime;
  enabled: boolean;
}

export interface NotificationPreference {
  householdId: Id;
  eventType: NotificationEventType;
  channelId: Id;
  enabled: boolean;
  params: { dropPct?: number; leadDays?: number; digestDow?: number; digestHour?: number };
  quietStart: string; // "22:00"
  quietEnd: string; // "08:00"
}

export type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'suppressed';

export interface NotificationDelivery {
  id: Id;
  notificationId: Id;
  channelId: Id;
  status: DeliveryStatus;
  attempts: number;
  providerMessageId?: string;
  lastError?: string;
  sentAt?: IsoDateTime;
}

export interface Notification {
  id: Id;
  householdId: Id;
  eventType: NotificationEventType;
  dedupeKey: string;
  title: string;
  body: string;
  deepLink?: string;
  productId?: Id;
  assetId?: Id;
  receiptId?: Id;
  deliveries: NotificationDelivery[];
  readAt?: IsoDateTime;
  createdAt: IsoDateTime;
}

// ───────────────────────── audit ─────────────────────────

export type AuditAction = 'insert' | 'update' | 'delete' | 'approve' | 'reject' | 'restore' | 'merge';

export interface AuditEntry {
  id: number;
  householdId: Id;
  actorMemberId?: Id;
  actorKind: 'member' | 'system' | 'job';
  tableName: string;
  recordId: Id;
  action: AuditAction;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  changedFields: string[];
  reason?: string;
  createdAt: IsoDateTime;
}

// ───────────────────────── home dashboard aggregate (prototype convenience) ─────────────────────────

export interface HomeDashboard {
  household: Household;
  frequentProducts: ProductPurchaseSummary[];
  cheaperThanUsual: BuyNowRecommendation[];
  dueForReplenishment: ReplenishmentEstimate[];
  recommendedPurchases: BuyNowRecommendation[];
  monitoredAppliances: ApplianceListing[];
  upcomingWarrantiesAndMaintenance: Reminder[];
  receiptsNeedingReview: Receipt[];
  savings: { potential: MoneySgd; realised: MoneySgd; periodStart: IsoDate; periodEnd: IsoDate };
}
