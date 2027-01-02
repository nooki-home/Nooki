// Loader: record files (docs/data-contract.md) -> the in-memory Dataset the engine reads (L-01).
//
// Pure and total: it never throws on a bad file and never reads a clock or the network. Each file goes through
// `parseRecordFile` (path, size, plain JSON, version, schema, path/record agreement). A file that fails is
// skipped and listed in `issues`; a file with a future `_v` is also listed in `untouched` so the app can show it
// read-only and write it back as it is. Tombstones remove the record they name. Receipt status is derived from the
// receipt's files (status.ts), never read from a field.
//
// What the files cannot carry is left empty or defaulted, never invented (see the `Dataset` notes in load.test.ts):
// invites, channel chat ids, receipt photos as documents.

import type { AppConfig, BarcodeLookup, Dataset } from "./domain/dataset.ts";
import type {
  Appliance,
  ApplianceListing,
  ApplianceOfferExtras,
  AuditEntry,
  Category,
  EquivalenceGroup,
  ExtractedLine,
  ExtractionRun,
  Household,
  Id,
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
  ReceiptAdjustment,
  ReceiptStatus,
  Retailer,
  RetailerListing,
  ReviewLine,
  ScrapeRun,
  ScraperAdapterConfig,
  Shortlist,
  ShoppingListItem,
  StoredDocument,
  TrackedProduct,
  Asset,
} from "./domain/types.ts";
import { ulidTimeMs, parseId } from "./ids.ts";
import { toSgtIso, todaySgt } from "./dates.ts";
import { RETAILERS, retailerById } from "./reference/retailers.ts";
import { deriveReceiptStatus } from "./receipts/status.ts";
import { parseRecordFile } from "./schema/file.ts";
import type { FileFailureCode } from "./schema/file.ts";
import type { PathInfo } from "./paths.ts";

// ───────────────────────── public types ─────────────────────────

export type LoadIssueCode = FileFailureCode | "not_nooki_repo" | "remote_newer" | "unexpected";

export interface LoadIssue {
  path: string;
  code: LoadIssueCode;
  message: string;
}

export interface LoadOptions {
  /** The clock reading, in epoch ms (core never reads the clock). Default: the newest `updatedAt` in the files. */
  nowMs?: number;
  /** Reference data that lives in code (data-contract 4.2). Categories and groups have no home in src/core yet. */
  reference?: {
    retailers?: readonly Retailer[];
    categories?: readonly Category[];
    equivalenceGroups?: readonly EquivalenceGroup[];
  };
  /** Engine configuration (tariff, sale windows). Not stored in the data repo. */
  config?: AppConfig;
}

export interface LoadResult {
  dataset: Dataset;
  /** Files that were skipped, with the reason. Shown in Settings > Data health; nothing is "fixed". */
  issues: LoadIssue[];
  /** Paths of files with a future `_v`: kept as they are, shown read-only ("Update Nooki to edit"). */
  untouched: string[];
  /** `nooki.json` says a newer layout: the app must not write. */
  readOnly: boolean;
  /** `nooki.json` is missing or is not a nooki-data marker. */
  notNookiRepo: boolean;
  /** Paths whose tombstone removed a record (for the sync layer and Data health). */
  deleted: string[];
}

export const DEFAULT_CONFIG: AppConfig = { tariffSgdPerKwh: 0.31, saleWindows: [] };
export const DEFAULT_RUN_WINDOW = "01:00-05:00";
export const DEFAULT_ADAPTER_VERSION = "0.0.0";
/** The one notification channel the v1 data repo has (Telegram; chat id and token are Actions secrets). */
export const TELEGRAM_CHANNEL_ID = "telegram";
export const HOUSEHOLD_ID = "hh_me";

// ───────────────────────── helpers ─────────────────────────

type Rec<T> = { info: PathInfo; id: string; updatedAt: number; data: T };
type Json = Record<string, unknown>;

const compact = <T extends object>(o: T): T => {
  const out: Json = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
};

const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byKey = <T>(key: (t: T) => string) => (a: T, b: T): number => {
  const x = key(a);
  const y = key(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

function idTimeIso(id: string): string {
  try {
    return toSgtIso(ulidTimeMs(parseId(id).ulid));
  } catch {
    return "1970-01-01T08:00:00+08:00";
  }
}


// ───────────────────────── loader ─────────────────────────

export function loadDataset(files: ReadonlyMap<string, string>, opts: LoadOptions = {}): LoadResult {
  const issues: LoadIssue[] = [];
  const untouched: string[] = [];
  const deleted: string[] = [];
  let marker: { format: string; version: number } | undefined;
  let newestUpdatedAt = 0;
  const kinds = new Map<string, Array<Rec<Json>>>();

  const paths = [...files.keys()].sort();
  for (const path of paths) {
    if (path.startsWith(".github/") || path === "README.md" || path === ".gitignore" || path === ".gitattributes") continue;
    let r: ReturnType<typeof parseRecordFile>;
    try {
      r = parseRecordFile(path, files.get(path) as string);
    } catch (e) {
      issues.push({ path, code: "unexpected", message: e instanceof Error ? e.message : "unexpected error" });
      continue;
    }
    if (!r.ok) {
      if (r.code === "not_a_record") continue; // photos and PDFs: bytes, not records
      issues.push({ path, code: r.code, message: r.message });
      if (r.code === "future_version") untouched.push(path);
      continue;
    }
    if (r.kind === "repo.marker") {
      marker = r.value as { format: string; version: number };
      continue;
    }
    const v = r.value as { id: string; updatedAt: number; data?: Json };
    newestUpdatedAt = Math.max(newestUpdatedAt, v.updatedAt);
    if (r.deleted) {
      deleted.push(path);
      continue;
    }
    const list = kinds.get(r.kind) ?? [];
    list.push({ info: r.info, id: v.id, updatedAt: v.updatedAt, data: v.data as Json });
    kinds.set(r.kind, list);
  }

  let notNookiRepo = false;
  let readOnly = false;
  if (marker === undefined || marker.format !== "nooki-data") {
    notNookiRepo = true;
    issues.push({ path: "nooki.json", code: "not_nooki_repo", message: marker ? `format "${marker.format}" is not nooki-data` : "nooki.json is missing" });
  } else if (marker.version > 1) {
    readOnly = true;
    issues.push({ path: "nooki.json", code: "remote_newer", message: `layout version ${marker.version} is newer than this app knows` });
  }

  const of = <T = Json>(kind: string): Array<Rec<T>> => (kinds.get(kind) ?? []) as unknown as Array<Rec<T>>;
  const nowMs = opts.nowMs ?? newestUpdatedAt;
  const now = toSgtIso(nowMs);

  // ---- household, members ----
  const profile = of<Household>("settings.profile")[0]?.data;
  const household: Household = profile ?? {
    id: HOUSEHOLD_ID, name: "Me", currency: "SGD", timezone: "Asia/Singapore", gstRate: 0.09, membershipPrograms: [], createdAt: now,
  };
  const members = of<Member>("member").map((r) => r.data).sort(byKey((m) => m.userId));

  // ---- catalogue ----
  const products = of<Product>("product").map((r) => r.data).sort(byId);
  const appliances = of<Appliance>("appliance").map((r) => r.data).sort(byId);
  const aliases = of<ProductAlias>("alias").map((r) => r.data).sort(byId);
  const retailerListings = of<RetailerListing>("listing").map((r) => r.data).sort(byId);
  const trackedProducts = of<TrackedProduct>("star").map((r) => r.data).sort(byKey((t) => t.productId));

  // ---- documents (files/*.jpg|pdf are bytes; these are the metadata records) ----
  const documents = of<StoredDocument>("document").map((r) => r.data).sort(byId);
  const documentById = new Map(documents.map((d) => [d.id, d]));

  // ---- market prices ----
  const promotions = of<{ promotions: Promotion[] }>("promotions.month").flatMap((r) => r.data.promotions).sort(byId);
  const promotionById = new Map(promotions.map((p) => [p.id, p]));
  const applianceExtras: Record<Id, ApplianceOfferExtras> = {};
  const observations: PriceObservation[] = [];
  // D43: ringgit shelf prices (Jaya Grocer) are kept apart, so every S$ rule (Buy now, usual price, alerts, charts,
  // Where to shop) reads S$ prices only; the product page shows these on their own "In JB" line.
  const myrObservations: PriceObservation[] = [];
  // G2 M7: an observation id is unique across all price files; a repeat is reported and the first (by path) kept.
  const observationIds = new Set<string>();
  for (const r of of<{ observations: Array<Json> }>("prices.month")) {
    for (const o of r.data.observations) {
      if (observationIds.has(o.id as string)) {
        issues.push({ path: r.info.path, code: "path_mismatch", message: `observation ${String(o.id)} is already in another price file` });
        continue;
      }
      observationIds.add(o.id as string);
      const { promotionId, scrapeRunId: _run, extras, ...rest } = o as Json & { promotionId?: string; scrapeRunId?: string; extras?: ApplianceOfferExtras };
      void _run;
      if (extras !== undefined) applianceExtras[o.id as string] = extras;
      const promotion = promotionId !== undefined ? promotionById.get(promotionId) : undefined;
      (rest.currency === "MYR" ? myrObservations : observations).push(compact({ ...rest, promotion }) as unknown as PriceObservation);
    }
  }
  for (const r of of<Json & { extras?: ApplianceOfferExtras }>("quote")) {
    const { extras, ...obs } = r.data;
    observations.push(obs as unknown as PriceObservation);
    if (extras !== undefined) applianceExtras[(obs as { id: string }).id] = extras;
  }
  observations.sort(byId);
  myrObservations.sort(byId);

  const applianceIds = new Set(appliances.map((a) => a.id));
  const listingById = new Map(retailerListings.map((l) => [l.id, l]));
  // Latest VALID observation per appliance and store (G2 H4): quarantined/rejected prices are never offered,
  // and instants are compared as instants ("…01:00Z" is later than "…08:30+08:00"), ties broken by id.
  const latest = new Map<string, PriceObservation>();
  const instant = (o: PriceObservation) => Date.parse(o.observedAt);
  for (const o of observations) {
    if (!applianceIds.has(o.productId) || o.validationStatus !== "valid" || !Number.isFinite(instant(o))) continue;
    const k = `${o.productId}|${o.retailerId}`;
    const cur = latest.get(k);
    if (!cur || instant(cur) < instant(o) || (instant(cur) === instant(o) && cur.id < o.id)) latest.set(k, o);
  }
  const applianceListings: ApplianceListing[] = [...latest.values()]
    .sort((a, b) => a.productId.localeCompare(b.productId) || a.retailerId.localeCompare(b.retailerId))
    .map((o) => compact({
      listing: o.retailerListingId !== undefined ? listingById.get(o.retailerListingId) : undefined,
      observation: o,
      // No extras on file (an offer that was stored without any): the landed price is the price itself, nothing is assumed.
      extras: applianceExtras[o.id] ?? { bundledItems: [], landedPrice: o.effectivePrice },
      label: o.source === "manual_in_store" ? "In-store, manual" : "Online",
    }));

  // ---- scraper config, runs ----
  const scrapeRuns = of<{ workflow: string; scrape?: ScrapeRun }>("run")
    .filter((r) => r.data.workflow === "scraper" && r.data.scrape !== undefined)
    .map((r) => r.data.scrape as ScrapeRun)
    .sort(byId);
  const stateStores = of<{ stores: Record<string, { consecutiveFailures: number; circuitOpenUntil?: string; disabledReason?: string; lastRunId?: string }> }>("state.scrapers")[0]?.data.stores ?? {};
  const scraperConfigs: ScraperAdapterConfig[] = (of<{ stores: Array<Json> }>("settings.scrapers")[0]?.data.stores ?? []).map((s) => {
    const retailerId = s.retailerId as string;
    const st = stateStores[retailerId];
    const lastRun = st?.lastRunId !== undefined ? scrapeRuns.find((r) => r.id === st.lastRunId) : [...scrapeRuns].reverse().find((r) => r.retailerId === retailerId);
    return compact({
      retailerId,
      adapterKey: s.adapterKey as string,
      adapterVersion: lastRun?.adapterVersion ?? DEFAULT_ADAPTER_VERSION,
      enabled: s.enabled as boolean,
      termsReviewedAt: s.termsReviewedAt as string | undefined,
      termsUrl: s.termsUrl as string | undefined,
      termsNotes: s.termsNotes as string | undefined,
      minIntervalMs: s.minIntervalMs as number,
      runWindow: DEFAULT_RUN_WINDOW,
      maxListingsPerRun: s.maxListingsPerRun as number,
      consecutiveFailures: st?.consecutiveFailures ?? 0,
      circuitOpenUntil: st?.circuitOpenUntil,
      disabledReason: st?.disabledReason,
      lastRun,
    });
  });

  // ---- shortlists, assets ----
  const shortlists = of<Shortlist>("shortlist").map((r) => r.data).sort(byId);
  const assets: Asset[] = of<Json>("asset").map((r) => {
    const a = r.data as unknown as Omit<Asset, "documents"> & { documents: Array<{ assetId: Id; documentId: Id; role: Asset["documents"][number]["role"] }> };
    return { ...a, documents: a.documents.map((d) => compact({ ...d, document: documentById.get(d.documentId) })) } as Asset;
  }).sort(byId);

  // ---- purchases (filtered below to the ones the receipts' current decisions point at) ----
  const allPurchases = of<Purchase>("purchase").map((r) => r.data).sort(byId);
  const purchaseById = new Map(allPurchases.map((p) => [p.id, p]));

  // ---- receipts: capture + retries + extractions + review, status derived ----
  type Cap = { receiptId: string; captureChannel: Receipt["captureChannel"]; pages: Array<Json>; capturedAt: string };
  type Ext = { run: ExtractionRun; extracted?: ExtractionRun["parsed"]; extractedLines: ExtractedLine[]; decision: "auto_approved" | "needs_review" | "duplicate" | "failed"; purchaseId?: string; proposed: Json };
  type Rev = { header: Record<string, unknown>; reviewLines: ReviewLine[]; adjustments: ReceiptAdjustment[]; decision?: { status: "approved" | "rejected" | "not_duplicate"; at: string; purchaseId?: string; reason?: string } };
  const group = new Map<string, { capture?: Cap; retries: number[]; extractions: Array<{ n: number; data: Ext }>; review?: Rev }>();
  const slot = (id: string) => {
    let g = group.get(id);
    if (!g) group.set(id, (g = { retries: [], extractions: [] }));
    return g;
  };
  for (const r of of<Cap>("receipt.capture")) slot(r.info.receiptId as string).capture = r.data;
  for (const r of of<Json>("receipt.retry")) slot(r.info.receiptId as string).retries.push(r.info.n as number);
  for (const r of of<Ext>("receipt.extraction")) {
    const g = slot(r.info.receiptId as string);
    // G2 M2: each extraction-<n>.json is its own run; a copy of another run's file is not a new read.
    if (g.extractions.some((e) => e.data.run.id === r.data.run.id)) {
      issues.push({ path: r.info.path, code: "path_mismatch", message: "extraction run id already used by another extraction of this receipt" });
      continue;
    }
    g.extractions.push({ n: r.info.n as number, data: r.data });
  }
  for (const r of of<Rev>("receipt.review")) slot(r.info.receiptId as string).review = r.data;

  const receipts: Receipt[] = [...group.entries()].map(([id, g]) => {
    const { status } = deriveReceiptStatus({
      capture: g.capture ? { captureChannel: g.capture.captureChannel as never, pages: g.capture.pages as never } : undefined,
      extractions: g.extractions.map((e) => ({ n: e.n, decision: e.data.decision })),
      retries: g.retries.map((n) => ({ n })),
      review: g.review ? { decision: g.review.decision ? { status: g.review.decision.status } : undefined } : undefined,
    });
    const latestExt = g.extractions.reduce<{ n: number; data: Ext } | undefined>((b, e) => (b === undefined || e.n > b.n ? e : b), undefined)?.data;
    const prop = (latestExt?.proposed ?? {}) as Json;
    const rev = g.review;
    // Review wins when the review file exists: a key it carries replaces the proposed value, and `null` means the
    // reviewer cleared it (the proposed value does not come back). Absent keys fall back to the proposal.
    const header: Json = pick(prop, HEADER_KEYS);
    for (const [k, v] of Object.entries(rev?.header ?? {})) {
      if (v === null) delete header[k];
      else if (v !== undefined) header[k] = v;
    }
    const clearedRounding = rev?.header.roundingAdjustment === null;
    // The review file holds the full working copy: when it exists its lines and adjustments replace the proposed
    // ones, even when empty (the reviewer deleted them all).
    const useReview = rev !== undefined;
    // G2 H3: only the current decision's purchase counts (a retry that ends in review retires the old one).
    const purchaseId = status === "approved" ? rev?.decision?.purchaseId : status === "auto_approved" ? latestExt?.purchaseId : undefined;
    const purchase = purchaseId !== undefined ? purchaseById.get(purchaseId) : undefined;
    const approvedAt = status === "approved" ? rev?.decision?.at : status === "auto_approved" ? purchase?.createdAt : undefined;
    const run = latestExt?.run;
    // D43: a receipt is in its store's currency (the store the reviewer chose wins); unknown store: what was read.
    const store = typeof header.retailerId === "string" ? retailerById(header.retailerId) : undefined;
    const currency = store ? store.currency : prop.currency === "MYR" ? "MYR" : "SGD";
    return compact({
      id,
      householdId: HOUSEHOLD_ID,
      currency: currency === "MYR" ? "MYR" : undefined,
      captureChannel: g.capture?.captureChannel ?? "manual_entry",
      status: status as ReceiptStatus,
      retailerId: header.retailerId as string | undefined,
      retailerNameRaw: latestExt?.extracted?.retailer.name ?? undefined,
      storeLabel: header.storeLabel as string | undefined,
      purchasedAt: header.purchasedAt as string | undefined,
      receiptNumber: header.receiptNumber as string | undefined,
      printedTotal: header.printedTotal as number | undefined,
      gstMode: header.gstMode as Receipt["gstMode"],
      gstAmount: header.gstAmount as number | undefined,
      roundingAdjustment: (header.roundingAdjustment as number | undefined) ?? (clearedRounding ? undefined : (prop.roundingAdjustment as number | undefined)) ?? 0,
      duplicateOfReceiptId: prop.duplicateOfReceiptId as string | undefined,
      approvalChecks: prop.approvalChecks as Receipt["approvalChecks"],
      reconciliation: prop.reconciliation as Receipt["reconciliation"],
      latestExtraction: run ? compact({ ...run, parsed: latestExt?.extracted }) : undefined,
      extractedLines: latestExt?.extractedLines ?? [],
      reviewLines: useReview ? rev.reviewLines : ((prop.reviewLines as ReviewLine[] | undefined) ?? []),
      adjustments: useReview ? rev.adjustments : ((prop.adjustments as ReceiptAdjustment[] | undefined) ?? []),
      purchaseId,
      approvedByMemberId: status === "approved" ? purchase?.approvedByMemberId : undefined,
      approvedAt,
      rejectedReason: status === "rejected" ? rev?.decision?.reason : undefined,
      createdAt: g.capture?.capturedAt ?? idTimeIso(id),
      pages: g.capture ? g.capture.pages.map((p) => ({ path: p.path, mimeType: p.mimeType, byteSize: p.byteSize, sha256: p.sha256 })) as Receipt["pages"] : undefined,
      readRequest: g.capture ? Math.max(1, ...g.retries, ...g.extractions.map((e) => e.n)) : undefined,
    }) as Receipt;
  }).sort(byId);

  const currentPurchase = new Map(receipts.filter((r) => r.purchaseId !== undefined).map((r) => [r.purchaseId as string, r.id]));
  const purchases = allPurchases.filter((p) => p.source === "manual" || (p.receiptId !== undefined && currentPurchase.get(p.id) === p.receiptId));

  // ---- notifications, channel, preferences ----
  const alertsSettings = of<{ telegramEnabled: boolean; quietStart: string; quietEnd: string; rules: Array<{ eventType: NotificationPreference["eventType"]; enabled: boolean; params: NotificationPreference["params"] }> }>("settings.alerts")[0]?.data;
  const notifications: Notification[] = of<Json>("notification").map((r) => {
    const { delivery, ...n } = r.data as unknown as Omit<Notification, "deliveries"> & { delivery: { status: Notification["deliveries"][number]["status"]; attempts: number; sentAt?: string; lastError?: string } };
    return compact({
      ...n,
      deliveries: [compact({ id: `${n.id}.d1`, notificationId: n.id, channelId: TELEGRAM_CHANNEL_ID, status: delivery.status, attempts: delivery.attempts, lastError: delivery.lastError, sentAt: delivery.sentAt })],
    }) as Notification;
  }).sort(byId);
  const notificationChannels: NotificationChannel[] = alertsSettings || notifications.length > 0
    ? [{ id: TELEGRAM_CHANNEL_ID, householdId: HOUSEHOLD_ID, kind: "telegram", externalRef: "", displayName: "Telegram", enabled: alertsSettings?.telegramEnabled ?? false }]
    : [];
  const notificationPreferences: NotificationPreference[] = (alertsSettings?.rules ?? []).map((rule) => ({
    householdId: HOUSEHOLD_ID, eventType: rule.eventType, channelId: TELEGRAM_CHANNEL_ID, enabled: rule.enabled, params: rule.params,
    quietStart: alertsSettings!.quietStart, quietEnd: alertsSettings!.quietEnd,
  }));

  // ---- audit: ids are ULIDs in files, numbers in memory (order of id = order of time) ----
  const audit: AuditEntry[] = of<Json>("audit").map((r) => r.data as unknown as Omit<AuditEntry, "id"> & { id: string })
    .sort(byId)
    .map((a, i) => compact({ ...a, id: i + 1 }) as unknown as AuditEntry);

  const shoppingItems = of<ShoppingListItem>("shopping.item").map((r) => r.data).sort(byId);
  const barcodeLookups = of<BarcodeLookup>("lookup.result").map((r) => r.data).sort(byKey((l) => l.gtin14));

  const ref = opts.reference ?? {};
  const dataset: Dataset = {
    today: todaySgt(nowMs),
    now,
    household,
    members,
    invites: [],
    retailers: [...(ref.retailers ?? RETAILERS)],
    categories: [...(ref.categories ?? [])],
    equivalenceGroups: [...(ref.equivalenceGroups ?? [])],
    products,
    appliances,
    aliases,
    documents,
    receipts,
    purchases,
    retailerListings,
    observations,
    promotions,
    applianceExtras,
    applianceListings,
    trackedProducts,
    scraperConfigs,
    scrapeRuns,
    shortlists,
    assets,
    notificationChannels,
    notificationPreferences,
    notifications,
    audit,
    config: opts.config ?? DEFAULT_CONFIG,
    ...(myrObservations.length ? { myrObservations } : {}),
    ...(shoppingItems.length ? { shoppingItems } : {}),
    ...(barcodeLookups.length ? { barcodeLookups } : {}),
  };
  return { dataset, issues, untouched, readOnly, notNookiRepo, deleted };
}

const HEADER_KEYS = ["retailerId", "storeLabel", "purchasedAt", "receiptNumber", "printedTotal", "gstMode", "gstAmount"] as const;

function pick(o: Json, keys: readonly string[]): Json {
  const out: Json = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}
