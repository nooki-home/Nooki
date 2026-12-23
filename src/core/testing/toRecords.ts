// Test helper: write a Dataset (the sample) as record files that the loader reads back (L-01 round trip).
//
// The sample uses ids like `prod-meiji-milk`; the schemas require `<prefix>_<ULID>`. Ids are therefore remapped,
// deterministically and in sample order (ULID time = month start of the record + rank, so a record's path month is
// right and string order of ids equals sample order). Everything else is written as it is. What the schemas or the
// Dataset cannot carry is listed in `gaps` and removed from `expected`, which is the dataset the loader must return:
// `expected` is the sample after the id remap and after those named losses, nothing else.

import type { Dataset } from "../domain/dataset.ts";
import type { ApplianceOfferExtras, AuditEntry, Id, PriceObservation, Receipt } from "../domain/types.ts";
import { canonicalJson } from "../canonical.ts";
import { ID_REGEX, createUlidGenerator } from "../ids.ts";
import { buildPath } from "../paths.ts";
import type { BuildableKind, PathArgs } from "../paths.ts";
import { DEFAULT_RUN_WINDOW, HOUSEHOLD_ID, TELEGRAM_CHANNEL_ID } from "../load.ts";

export interface SampleRecords {
  /** Record files, path -> canonical JSON text. */
  files: Map<string, string>;
  /** sample id -> record id (also household, retailer slugs). */
  idMap: ReadonlyMap<string, string>;
  /** What the loader must return for `files`. */
  expected: Dataset;
  /** Every loss between the sample and the record files, one line each. */
  gaps: string[];
  /** The sample's own appliance extras that no record can carry (scraped offers). */
  uncarriedExtras: number;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const BASE_MS = Date.parse("2026-01-01T00:00:00+08:00");
const zeros = (n: number) => new Uint8Array(n);
const monthStart = (iso: string) => Date.parse(`${iso.slice(0, 7)}-01T00:00:00+08:00`);
const monthOf = (iso: string) => iso.slice(0, 7);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const DEV = "dev_3fa9c2d1";

export function sampleToRecords(sample: Dataset): SampleRecords {
  const gaps: string[] = [];
  const idMap = new Map<string, string>();
  const ranks = new Map<string, number>();

  const reg = (prefix: string, id: string, when?: string): void => {
    if (idMap.has(id)) return;
    const r = ranks.get(prefix) ?? 0;
    ranks.set(prefix, r + 1);
    const ms = (when === undefined ? BASE_MS : monthStart(when)) + r * 1000;
    idMap.set(id, `${prefix}_${createUlidGenerator(zeros)(ms)}`);
  };

  // ---- 1. register ids in sample order ----
  idMap.set(sample.household.id, HOUSEHOLD_ID);
  for (const r of sample.retailers) idMap.set(r.id, r.slug);
  for (const m of sample.members) reg("mb", m.userId);
  for (const p of sample.products) reg("pr", p.id);
  for (const a of sample.appliances) reg("ap", a.id);
  for (const a of sample.aliases) reg("al", a.id);
  for (const l of sample.retailerListings) reg("ls", l.id);
  for (const o of sample.observations) {
    if (o.source === "scraper") reg("po", o.id);
    else reg("qt", o.id, o.observedAt);
  }
  for (const p of sample.promotions) reg("pm", p.id);
  for (const r of sample.scrapeRuns) reg("rn", r.id);
  for (const s of sample.shortlists) reg("sh", s.id);
  for (const a of sample.assets) {
    reg("as", a.id);
    a.warranties.forEach((w) => reg("wr", w.id));
    a.serviceRecords.forEach((s) => reg("sv", s.id));
    a.reminders.forEach((r) => reg("rm", r.id));
  }
  for (const d of sample.documents) reg("dc", d.id, d.createdAt);
  // Receipt and purchase lines have deterministic child ids `<parent>.l<n>` / `<parent>.a<n>` (schema childId).
  const child = (id: string, value: string): void => {
    if (!idMap.has(id)) idMap.set(id, value);
  };
  for (const r of sample.receipts) {
    reg("rc", r.id, r.createdAt);
    if (r.latestExtraction) reg("ex", r.latestExtraction.id);
    const rc = idMap.get(r.id) as string;
    r.extractedLines.forEach((l, i) => {
      reg("ex", l.extractionRunId);
      child(l.id, `${idMap.get(l.extractionRunId)}.l${i + 1}`);
    });
    r.reviewLines.forEach((l) => child(l.id, `${rc}.l${l.lineNo}`));
    r.adjustments.forEach((l, i) => child(l.id, `${rc}.a${i + 1}`));
  }
  for (const p of sample.purchases) {
    reg("pu", p.id, p.createdAt);
    const pu = idMap.get(p.id) as string;
    p.lines.forEach((l) => child(l.id, `${pu}.l${l.lineNo}`));
  }
  for (const n of sample.notifications) reg("nt", n.id, n.createdAt);
  sample.audit.forEach((a) => reg("au", `audit#${a.id}`, a.createdAt));

  const mapStr = (s: string): string => {
    const m = idMap.get(s);
    if (m !== undefined) return m;
    if (s.startsWith("tego://documents/")) return `nooki://documents/${mapStr(s.slice("tego://documents/".length))}`;
    if (s.startsWith("/") && !s.startsWith("//")) return s.split("/").map((seg) => idMap.get(seg) ?? seg).join("/");
    return s;
  };
  const mapValue = (v: unknown): unknown => {
    if (typeof v === "string") return mapStr(v);
    if (Array.isArray(v)) return v.map(mapValue);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapValue(x)]));
    return v;
  };

  // ---- 2. the sample with remapped ids, JSON-normalised (undefined keys gone) ----
  const x = mapValue(clone(sample)) as Dataset & Json;
  const sampleExtras = sample.applianceExtras;
  x.applianceExtras = Object.fromEntries(Object.entries(sampleExtras).map(([k, v]) => [idMap.get(k) as string, clone(v)]));

  // ---- 3. named losses ----
  // Receipt photos live in capture.json pages (inbox/...), not in documents/.
  const receiptDocIds = new Set(x.receipts.map((r) => r.documentId).filter((d): d is string => d !== undefined));
  const docById = new Map(x.documents.map((d) => [d.id, d]));
  const pageOf = new Map<string, { path: string; mimeType: string; byteSize: number; sha256: string }>();
  for (const r of x.receipts) {
    const d = r.documentId ? docById.get(r.documentId) : undefined;
    if (!d) continue;
    const pdf = d.mimeType === "application/pdf";
    pageOf.set(r.id, {
      path: buildPath("inbox.page", { receiptId: r.id, file: pdf ? "receipt.pdf" : "p1.jpg" }),
      mimeType: d.mimeType, byteSize: d.byteSize, sha256: d.sha256,
    });
  }
  gaps.push("receipt photos: Dataset.documents lacks them (they are capture pages); Receipt.documentId and Receipt.document come back unset");
  x.documents = x.documents.filter((d) => !receiptDocIds.has(d.id));
  let telegram = 0;
  let emptyBarcodes = 0;
  for (const d of x.documents) {
    const ext = d.mimeType === "application/pdf" ? "pdf" : "jpg";
    d.storagePath = buildPath("document.file", { id: d.id, ext });
    if ((d.captureChannel as string) === "telegram") { d.captureChannel = "app_upload_image"; telegram++; }
  }
  gaps.push("StoredDocument.storagePath is rewritten to files/YYYY-MM/<id>.<ext> (the sample's own paths are not valid)");
  for (const a of x.assets) for (const l of a.documents) if (l.document) l.document = docById.get(l.documentId);

  for (const r of x.receipts as Array<Receipt & Json>) {
    if ((r.captureChannel as string) === "telegram") { r.captureChannel = "app_upload_image"; telegram++; }
    delete r.documentId; delete r.document; delete r.createdByMemberId; delete r.retailerNameRaw;
    if (r.status === "processing") delete r.latestExtraction;
    for (const l of r.extractedLines) if ((l.barcode as string | undefined) === "") { delete l.barcode; emptyBarcodes++; }
  }
  if (emptyBarcodes > 0) gaps.push(`${emptyBarcodes} extracted lines in the sample have barcode "" (not 8-14 digits): the barcode is dropped`);
  if (telegram > 0) gaps.push(`captureChannel "telegram" (${telegram} receipts/documents) is not a v1 channel: written as app_upload_image`);
  gaps.push("Receipt.createdByMemberId and Receipt.retailerNameRaw have no field in the receipt files: come back unset");
  gaps.push("a receipt still being read has no extraction file, so its in-flight ExtractionRun (status running) is not stored");
  gaps.push("approved receipts keep the extraction's approvalChecks (the review file stores no checks)");

  const quoteIds = new Set(x.observations.filter((o) => o.source !== "scraper").map((o) => o.id));
  const uncarriedExtras = Object.keys(x.applianceExtras).filter((k) => !quoteIds.has(k)).length;
  if (uncarriedExtras > 0) {
    gaps.push(`ApplianceOfferExtras of ${uncarriedExtras} scraped appliance prices: prices.month observations have no extras field (only quotes do), so Buy Now cannot see them`);
  }
  const keptExtras: Record<Id, ApplianceOfferExtras> = Object.fromEntries(Object.entries(x.applianceExtras).filter(([k]) => quoteIds.has(k)));
  x.applianceExtras = keptExtras;
  const obsById = new Map(x.observations.map((o) => [o.id, o]));
  for (const l of x.applianceListings) {
    l.extras = keptExtras[l.observation.id] ?? { bundledItems: [], landedPrice: obsById.get(l.observation.id)!.effectivePrice };
  }
  // the sample sorts by its own ids; after the remap the same rule (product id, then retailer) gives the remapped order
  x.applianceListings.sort((a, b) => a.observation.productId.localeCompare(b.observation.productId) || a.observation.retailerId.localeCompare(b.observation.retailerId));

  // an observation links its promotion by id; the sample embeds a copy whose observedAt is that day's, the file keeps one
  const promoById0 = new Map(x.promotions.map((pm) => [pm.id, pm]));
  let promoCopies = 0;
  for (const o of x.observations as Array<PriceObservation & Json>) {
    if (o.promotion === undefined) continue;
    const kept0 = promoById0.get(o.promotion.id);
    if (kept0 && JSON.stringify(kept0) !== JSON.stringify(o.promotion)) promoCopies++;
    if (kept0) o.promotion = kept0;
  }
  if (promoCopies > 0) gaps.push(`PriceObservation.promotion: ${promoCopies} embedded copies differ from the promotions list (observedAt per day); the file stores promotionId, the loader returns the listed promotion`);

  x.invites = [];
  gaps.push("household invites: no record kind, Dataset.invites comes back empty");

  // scraper config: the files hold the store switches, terms and (in state/scrapers.json) failure counters
  for (const c of x.scraperConfigs) {
    delete (c as Json).termsReviewedByMemberId;
    delete (c as Json).robotsCheckedAt;
    c.runWindow = DEFAULT_RUN_WINDOW;
    if (c.maxListingsPerRun < 1) c.maxListingsPerRun = 1;
  }
  gaps.push("scraper config: termsReviewedByMemberId, robotsCheckedAt and runWindow are not stored (runWindow defaults); maxListingsPerRun 0 is written as 1 (schema minimum)");

  // notifications: one delivery per file, channel is the single Telegram channel
  const channel = x.notificationChannels[0];
  x.notificationChannels = [{ id: TELEGRAM_CHANNEL_ID, householdId: HOUSEHOLD_ID, kind: "telegram", externalRef: "", displayName: "Telegram", enabled: channel?.enabled ?? false }];
  for (const p of x.notificationPreferences) p.channelId = TELEGRAM_CHANNEL_ID;
  gaps.push("notification channel: chat id, display name and verifiedAt are secrets or not stored; one synthetic Telegram channel");
  for (const n of x.notifications as Array<Json>) {
    const d = (n.deliveries as Array<Json>)[0];
    n.deliveries = [Object.fromEntries(Object.entries({
      id: `${n.id}.d1`, notificationId: n.id, channelId: TELEGRAM_CHANNEL_ID,
      status: d?.status ?? "suppressed", attempts: d?.attempts ?? 0, lastError: d?.lastError, sentAt: d?.sentAt,
    }).filter(([, v]) => v !== undefined))];
  }
  gaps.push("notification delivery: a notification has exactly one delivery; none becomes suppressed/0; delivery ids and providerMessageId are not stored");

  // audit: recordId must be a record id
  const kept: Array<Json> = [];
  sample.audit.forEach((a, i) => {
    const e = (x.audit as Array<Json>)[i];
    if (ID_REGEX.test(e.recordId as string)) kept.push({ ...e, _au: idMap.get(`audit#${a.id}`) });
    else gaps.push(`audit entry ${a.id} (${a.tableName} ${a.recordId}): recordId is not a record id, not storable`);
  });
  x.audit = kept.map((e, i) => { const { _au, ...rest } = e; void _au; return { ...rest, id: i + 1 }; }) as unknown as AuditEntry[];

  // ---- 4. write the files ----
  const files = new Map<string, string>();
  const put = (kind: string, path: string, id: string, data: unknown, updatedBy = `dev_3fa9c2d1`): void => {
    files.set(path, canonicalJson({ _kind: kind, _v: 1, id, updatedAt: Date.parse(sample.now), updatedBy, data: clone(data) }));
  };
  const p = <K extends BuildableKind>(kind: K, args: PathArgs[K]): string => buildPath(kind, args);

  files.set("nooki.json", canonicalJson({ format: "nooki-data", version: 1, createdAt: x.household.createdAt, timezone: "Asia/Singapore" }));
  put("settings.profile", "settings/profile.json", "profile", x.household);
  const prefs = x.notificationPreferences;
  put("settings.alerts", "settings/alerts.json", "alerts", {
    telegramEnabled: x.notificationChannels[0].enabled,
    quietStart: prefs[0]?.quietStart ?? "22:00", quietEnd: prefs[0]?.quietEnd ?? "08:00",
    rules: prefs.map((r) => ({ eventType: r.eventType, enabled: r.enabled, params: r.params })),
  });
  put("settings.scrapers", "settings/scrapers.json", "scrapers", {
    stores: x.scraperConfigs.map((c) => clone({
      retailerId: c.retailerId, adapterKey: c.adapterKey, enabled: c.enabled, termsReviewedAt: c.termsReviewedAt,
      termsUrl: c.termsUrl, termsNotes: c.termsNotes, minIntervalMs: c.minIntervalMs, maxListingsPerRun: c.maxListingsPerRun,
    })),
  });
  put("state.scrapers", "state/scrapers.json", "scrapers", {
    stores: Object.fromEntries(x.scraperConfigs.map((c) => [c.retailerId, clone({
      lastOutcome: c.lastRun ? (c.lastRun.status === "succeeded" ? "ok" : "partial") : "off",
      lastOutcomeAt: c.lastRun?.finishedAt ?? c.lastRun?.startedAt ?? x.now,
      consecutiveFailures: c.consecutiveFailures, disabledReason: c.disabledReason, lastRunId: c.lastRun?.id,
    })])),
  }, "action:scraper");
  for (const m of x.members) put("member", p("member", { id: m.userId }), m.userId, m);
  for (const pr of x.products) put("product", p("product", { id: pr.id }), pr.id, pr);
  for (const a of x.appliances) put("appliance", p("appliance", { id: a.id }), a.id, a);
  for (const a of x.aliases) put("alias", p("alias", { id: a.id }), a.id, a);
  for (const t of x.trackedProducts) put("star", p("star", { productId: t.productId }), t.productId, t);
  for (const l of x.retailerListings) {
    put("listing", p("listing", { retailerId: l.retailerId, productId: l.productId! }), `${l.retailerId}.${l.productId}`, l);
  }
  for (const s of x.shortlists) put("shortlist", p("shortlist", { id: s.id }), s.id, s);
  for (const a of x.assets) {
    put("asset", p("asset", { id: a.id }), a.id, { ...a, documents: a.documents.map(({ document: _d, ...rest }) => { void _d; return rest; }) });
  }
  for (const d of x.documents) put("document", p("document", { id: d.id }), d.id, d);

  // runs
  for (const r of x.scrapeRuns) {
    put("run", p("run", { id: r.id, month: monthOf(r.startedAt) }), r.id, {
      workflow: "scraper", startedAt: r.startedAt, finishedAt: r.finishedAt ?? r.startedAt,
      status: r.status === "succeeded" || r.status === "partial" ? r.status : "failed", summary: { fetched: r.fetched }, scrape: r, codeSha: "c".repeat(40),
    }, "action:scraper");
  }

  // market prices
  const runOf = new Map(x.scrapeRuns.map((r) => [r.retailerId, r.id]));
  const promoById = new Map(x.promotions.map((pm) => [pm.id, pm]));
  const months = new Map<string, { retailerId: string; productId: string; month: string; observations: Json[] }>();
  for (const o of x.observations as Array<PriceObservation & Json>) {
    if (o.source !== "scraper") {
      const { promotion, ...rest } = o;
      put("quote", p("quote", { id: o.id }), o.id, { ...rest, promotion, extras: keptExtras[o.id] });
      continue;
    }
    const month = monthOf(o.observedAt);
    const key = `${month}|${o.retailerId}|${o.productId}`;
    const f = months.get(key) ?? { retailerId: o.retailerId, productId: o.productId, month, observations: [] };
    months.set(key, f);
    const { promotion, ...rest } = o;
    f.observations.push({ ...rest, promotionId: promotion?.id, scrapeRunId: runOf.get(o.retailerId) });
    if (promotion && !promoById.has(promotion.id)) throw new Error(`promotion ${promotion.id} missing`);
  }
  for (const f of months.values()) {
    put("prices.month", p("prices.month", { retailerId: f.retailerId, productId: f.productId, month: f.month }), `${f.retailerId}.${f.productId}.${f.month}`, f, "action:scraper");
  }
  const promoMonths = new Map<string, { retailerId: string; month: string; promotions: Json[] }>();
  for (const pm of x.promotions) {
    const month = monthOf(pm.observedAt);
    const key = `${month}|${pm.retailerId}`;
    const f = promoMonths.get(key) ?? { retailerId: pm.retailerId, month, promotions: [] };
    promoMonths.set(key, f);
    f.promotions.push(pm);
  }
  for (const f of promoMonths.values()) {
    put("promotions.month", p("promotions.month", { retailerId: f.retailerId, month: f.month }), `${f.retailerId}.${f.month}`, f, "action:scraper");
  }

  // receipts
  const purchaseById = new Map(x.purchases.map((pu) => [pu.id, pu]));
  for (const r of x.receipts as Array<Receipt & Json>) {
    const page = pageOf.get(r.id);
    put("receipt.capture", p("receipt.capture", { receiptId: r.id }), r.id, {
      receiptId: r.id, captureChannel: r.captureChannel, pages: page ? [page] : [], capturedAt: r.createdAt,
    });
    if (r.latestExtraction && r.status !== "processing") {
      const { parsed: _p, ...run } = r.latestExtraction as Json;
      void _p;
      const decision = r.status === "auto_approved" ? "auto_approved" : r.status === "duplicate" ? "duplicate" : "needs_review";
      put("receipt.extraction", p("receipt.extraction", { receiptId: r.id, n: 1 }), run.id, {
        run, extractedLines: r.extractedLines,
        proposed: {
          retailerId: r.retailerId, storeLabel: r.storeLabel, purchasedAt: r.purchasedAt, receiptNumber: r.receiptNumber,
          printedTotal: r.printedTotal, gstMode: r.gstMode, gstAmount: r.gstAmount, roundingAdjustment: r.roundingAdjustment,
          reviewLines: r.reviewLines, adjustments: r.adjustments, reconciliation: r.reconciliation, approvalChecks: r.approvalChecks,
          duplicateOfReceiptId: r.duplicateOfReceiptId,
        },
        decision, purchaseId: decision === "auto_approved" ? r.purchaseId : undefined,
      }, "action:receipt-reader");
    }
    if (r.status === "approved") {
      put("receipt.review", p("receipt.review", { receiptId: r.id }), r.id, {
        receiptId: r.id, basedOnExtraction: 1,
        header: {
          retailerId: r.retailerId, storeLabel: r.storeLabel, purchasedAt: r.purchasedAt, receiptNumber: r.receiptNumber,
          printedTotal: r.printedTotal, gstMode: r.gstMode, gstAmount: r.gstAmount, roundingAdjustment: r.roundingAdjustment,
        },
        reviewLines: r.reviewLines, adjustments: r.adjustments,
        decision: { status: "approved", at: r.approvedAt, purchaseId: r.purchaseId },
      });
    }
  }
  for (const pu of x.purchases) {
    put("purchase", p("purchase", { id: pu.id }), pu.id, pu, pu.approvedVia === "auto" ? "action:receipt-reader" : DEV);
  }
  void purchaseById;

  // notifications and audit
  for (const n of x.notifications as Array<Json>) {
    const { deliveries, ...rest } = n;
    const d = deliveries[0];
    put("notification", p("notification", { id: n.id, month: monthOf(n.createdAt) }), n.id, {
      ...rest,
      delivery: { channel: "telegram", status: d.status, attempts: d.attempts, sentAt: d.sentAt, lastError: d.lastError },
    }, "action:alerts");
  }
  const auditIds = kept.map((e) => e._au as string);
  (x.audit as AuditEntry[]).forEach((a, i) => {
    const { id: _n, ...rest } = a;
    void _n;
    put("audit", p("audit", { id: auditIds[i] }), auditIds[i], { ...rest, id: auditIds[i] });
  });

  return { files, idMap, expected: clone(x) as Dataset, gaps, uncarriedExtras };
}
