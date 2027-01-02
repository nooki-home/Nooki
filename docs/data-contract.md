# Nooki data contract (`nooki-data` repo) v1

Status: binding for v1 (D23-D33). Date: 20 Dec 2026. Companion: `sync-design.md` (how devices read and write this), `architecture.md` (who runs what).
Vocabulary: `src/domain/types.ts` stays the core model. This file says how those types are stored as files. Where a stored shape differs from the in-memory type, the loader (`src/core/load.ts`) builds the in-memory type; the rest of the engine (selectors, Buy Now) never sees files.

## 1. Ground rules

| # | Rule |
|---|---|
| C1 | Repo `<owner>/nooki-data`, **private**, branch `main`. The app refuses to read or write a public repo. |
| C2 | One JSON file per record (exceptions: price files, §4.6, and single-document config files). Plain JSON, UTF-8, no encryption (D25). |
| C3 | Canonical serialisation: keys sorted, 2-space indent, `\n` at end. Same record = same bytes = same git blob SHA on every device and in Actions. |
| C4 | **Single writer per file.** Every path below is owned by exactly one writer: `app` (a device) or one named Action. A second writer is allowed only on the "create-once, then app-owned" pattern (§3). |
| C5 | Records are never removed from the tree in v1. Delete = tombstone (§2.3). Git history is the undo and the backup. |
| C6 | Money is SGD with 2 decimals in JSON (`12.35`), except where a record says `currency: "MYR"` (D43: a Johor Bahru receipt's extraction and review, and Jaya Grocer shelf prices, are in ringgit; a purchase is always in S$ and keeps the ringgit in `original`); all sums are done in integer cents in `src/core/money.ts`. Dates `YYYY-MM-DD`, timestamps ISO 8601 with `+08:00` offset (Singapore) or `Z`; they must be real calendar dates and times (no 02-30, no T24:00). |
| C7 | No secrets in any file. The GitHub token, the Claude OAuth token and the Telegram bot token never appear in this repo (the last two are Actions secrets of this repo). |
| C8 | Unknown fields and unknown collections are kept and written back (a newer app version must not be damaged by an older device). |

## 2. Files, IDs and envelope

### 2.1 IDs

| Kind | Format | Example |
|---|---|---|
| Record id | `<prefix>_<ULID>`: 2-3 letter prefix + `_` + 26-char lowercase Crockford ULID | `rc_01jfz3k9q8w2c7d5x0m4t6v1bn` |
| Regex | `^[a-z]{2,3}_[0-9a-hjkmnp-tv-z]{26}$` | |
| Month key | `YYYY-MM` from the ULID's timestamp in Asia/Singapore. The month never changes after creation, so a record's path never moves. | `2026-12` |
| Natural keys | Barcode files use GTIN-14 (`^\d{14}$`); retailer slugs `^[a-z][a-z0-9-]{1,31}$` | `09556001012345`, `fairprice` |
| Deterministic ids (Actions) | `<prefix>_` + first 26 chars of base32(sha256(dedupeKey)) so a re-run writes the same path (idempotent) | notifications, scrape runs |

Prefixes: `rc` receipt, `ex` extraction run, `pu` purchase, `pr` product, `ap` appliance product, `al` alias, `sl` shopping item, `sh` shortlist, `as` asset, `dc` document, `qt` manual quote, `nt` notification, `au` audit, `rn` job run, `bl` barcode lookup request, `ct` conflict copy.

### 2.2 Envelope (every record file)

```ts
interface Envelope<K extends string, T> {
  _kind: K;            // e.g. "receipt.review"; must match the folder
  _v: 1;               // schema version of this kind
  id: Id;
  updatedAt: number;   // ms; hybrid clock: max(Date.now(), previous.updatedAt + 1)
  updatedBy: string;   // "dev_<8 hex>" (device), or "action:<workflow>"
  restoredFrom?: number; // updatedAt of a tombstone this write knowingly undid (sync-design §5)
  data: T;
}
```

### 2.3 Tombstone

```json
{ "_kind": "shopping.item", "_v": 1, "id": "sl_01jf…", "updatedAt": 1766200000000, "updatedBy": "dev_3fa9c2d1", "deleted": true }
```
About 130 bytes; never pruned in v1 (same reasoning as Altitude: pruning lets a long-offline device resurrect records).

### 2.4 Repo marker

`nooki.json` (app writes on first setup, never again):
```json
{ "format": "nooki-data", "version": 1, "createdAt": "2026-12-21T09:00:00+08:00", "timezone": "Asia/Singapore" }
```
A different `format` → app stops (`not_nooki_repo`). A higher `version` → app becomes read-only (`remote_newer`).

## 3. Repo layout and writers

```
nooki.json                                   app (once)
settings/profile.json                        app        Household ("me"), membership programmes, GST
settings/alerts.json                         app        alert switches + thresholds (NotificationPreference[])
settings/scrapers.json                       app        per-store enable + terms review (owner approval)
settings/jobs.json                           app        receipt-reader model alias and per-run cap
members/<id>.json                            app        one file: the owner (D23); kept so members can be added later
products/<id>.json                           app        grocery + household-supply Product (incl. barcodes[])
appliances/<id>.json                         app        Appliance (Product + spec)
barcodes/<gtin14>.json                       app        barcode -> productId index (fast scan lookup)
stars/<productId>.json                       app        TrackedProduct (a "star"; scraper reads these)
aliases/<id>.json                            app        ProductAlias (learned receipt text -> product)
listings/<retailer>/<productId>.json         app        confirmed RetailerListing (URL the owner approved)
inbox/YYYY-MM/<receiptId>/capture.json       app        create-once: capture request (triggers receipt-reader)
inbox/YYYY-MM/<receiptId>/p1.jpg (p2, p3)    app        create-once: compressed photo(s) or receipt.pdf
inbox/YYYY-MM/<receiptId>/retry-<n>.json     app        create-once: ask the reader to run again
receipts/YYYY-MM/<receiptId>/extraction-<n>.json  receipt-reader  immutable result of run n
receipts/YYYY-MM/<receiptId>/review.json     app        review edits + decision
purchases/YYYY-MM/<purchaseId>.json          create-once by receipt-reader (auto-approve) or app (manual approve); afterwards app-owned
quotes/YYYY-MM/<id>.json                     app        manual in-store / online price (PriceObservation, source manual_*)
prices/YYYY-MM/<retailer>/<productId>.json   scraper    month of observations for one product at one store
candidates/<retailer>/<productId>.json       scraper    reserved: search results awaiting confirmation (only stores whose robots allow search; unused in v1)
promotions/YYYY-MM/<retailer>.json           scraper    promotions seen this month
lookups/<gtin14>.json                        app        create-once request: resolve this barcode
lookups/<gtin14>.result.json                 barcode-lookup  Open Food Facts result (or not_found)
shopping/<id>.json                           app        ShoppingListItem
shortlists/<id>.json                         app        Shortlist (+ items[])
assets/<id>.json                             app        Asset (+ warranties, serviceRecords, reminders, document refs)
documents/YYYY-MM/<id>.json                  app        StoredDocument metadata (manuals, warranty cards, quote photos)
files/YYYY-MM/<documentId>.<jpg|pdf>         app        create-once bytes for documents
notifications/YYYY-MM/<id>.json              create-once by alerts; app may set readAt
state/alerts.json                            alerts     last-sent dedupe keys, last digest week
state/scrapers.json                          scraper    circuit breaker, consecutive failures, robots hash per store
runs/YYYY-MM/<id>.json                       each Action  ScrapeRun / ExtractionRun summary / alerts run (health page)
audit/YYYY-MM/<id>.json                      app + each Action (append-only, unique ids: never conflicts)
conflicts/<deviceId>.json                    app        not synced: lives in IndexedDB only (listed here so nobody adds it)
.github/workflows/*.yml                      owner      receipt-reader, scraper, alerts, barcode-lookup
.github/nooki-code.txt                       owner      pinned commit SHA of the public Nooki repo the Actions run
```

Single-writer exceptions, and why they are safe:

| Path | Writers | Why no conflict |
|---|---|---|
| `purchases/…` | reader creates (auto-approve) or app creates (manual approve); app edits after | Creator differs per receipt (auto vs manual are exclusive outcomes of one decision); the reader never edits after create; app edits go through normal per-record merge |
| `notifications/…` | alerts creates; app sets `readAt` | alerts never rewrites an existing id (deterministic id, skip if exists) |
| `audit/…` | everyone | append-only, unique ULID per entry, never edited |
| `inbox/…`, `files/…`, `lookups/<gtin>.json` | app | create-once, immutable |

Receipt status is **derived**, never stored in a contended field (§4.3).

## 4. Record types (stored shapes)

Types reference `src/domain/types.ts` (`D.` below). `Stored<T>` = `Envelope<kind, T>`. `householdId` fields are kept and always `"hh_me"` in v1 (D23), so members can be added later without a migration.

### 4.1 Settings and me

```ts
type ProfileFile   = Stored<'settings.profile', D.Household>;              // membershipPrograms drive member-price rules
// D43: optional exchangeRate { myrPerSgd: number (1 to 10, at most 4 decimals), setAt: ISO } = "S$1 = RM x",
// typed by the owner in Settings. Used for ringgit receipts (converted when saved) and the "In JB" price line.
type AlertsFile    = Stored<'settings.alerts', {
  telegramEnabled: boolean;           // chat id + token are Actions secrets, not here
  quietStart: string; quietEnd: string;   // 'HH:MM' SGT; defaults '22:00' and '08:00'
  rules: Array<{ eventType: D.NotificationEventType; enabled: boolean;
                 params: { dropPct?: number; leadDays?: number; digestDow?: number; digestHour?: number } }>;
}>;
type ScrapersFile  = Stored<'settings.scrapers', { stores: Array<Pick<D.ScraperAdapterConfig,
  'retailerId' | 'adapterKey' | 'enabled' | 'termsReviewedAt' | 'termsUrl' | 'termsNotes' | 'minIntervalMs' | 'maxListingsPerRun'>> }>;
type JobsFile      = Stored<'settings.jobs', { receiptModel: 'sonnet' | 'opus'; maxReceiptsPerRun: number }>;
type MemberFile    = Stored<'member', D.Member>;                            // one file in v1
```
Alert settings, as the alerts job applies them. A missing rule means the alert is **on** with the default params; `enabled: false` switches off both the Telegram message and the inbox record. A file that fails validation stops the run: nothing is sent.

| `eventType` | Param (range, checked by the schema) | Default | Meaning |
|---|---|---|---|
| `price_drop` | `dropPct` (1 to 90) | 10 | Threshold for a star with no `alertDropPct` of its own (0). A star's own value wins. Also used by the digest. |
| `running_out` | `leadDays` (whole, 0 to 14) | 2 | Alert from this many days before the estimated run-out date to 3 days after (D35). |
| `warranty_expiry` | `leadDays` (whole, 0 to 365) | 30 | Alert from this many days before `endsOn`, up to the day before it. |
| `maintenance_due` | `leadDays` (whole, 0 to 365) | none | Only for a reminder whose own `leadDays` is 0; otherwise the reminder's own value wins. |
| `weekly_digest` | `digestDow` (0 = Sunday to 6), `digestHour` (0 to 23) | 0, 18 | Sent by the first run at or after that day and hour (SGT), or by a run on the following day. |

- **Run times limit `digestHour` and `digestDow`.** The job only runs daily at 08:17 SGT and on Sunday at 18:43 SGT (`.github/workflows/alerts.yml`). A digest hour is honoured at the next run after it: Sunday 20:00 goes out Monday 08:17, Wednesday 09:00 goes out Thursday 08:17. Sending closer to another day or hour needs a change to the workflow schedule.
- **Quiet hours** (`quietStart` up to but not including `quietEnd`, may cross midnight; equal values mean none) apply even when `rules` is empty. A window that covers 08:17 holds the daily alerts for as long as it is set, except what the Sunday 18:43 run picks up.

Rule: the scraper refuses a store whose `enabled` is true but `termsReviewedAt` is empty (D11).

Initial `settings/scrapers.json` (D34, D43): `fairprice` enabled (terms approved), `redmart` enabled (terms approved; Lazada pages), `sheng-siong` enabled as a polite single-request adapter that records `blocked_by_site` when it gets a bot challenge, `cold-storage` enabled (D43: site fixed, terms reviewed 2 Jan 2027), `giant` disabled (`termsNotes: "Online shop giantonline.com.sg unreachable on 2 Jan 2027; retest with probe"`), `jaya-grocer` enabled (D43; `termsNotes` starts "Prices from Jaya's online store (KL); JB branches may differ."). Each store has its own switch. A file saved before D43 has no `jaya-grocer` entry: Settings shows it from the defaults and writes it the first time it is switched; the scraper treats a store missing from the file as off. Lotus's, AEON and Giant JB have no entry and no adapter (receipts only).

### 4.2 Catalogue

```ts
type ProductFile   = Stored<'product', D.Product>;                   // barcodes[] embedded
type ApplianceFile = Stored<'appliance', D.Appliance>;
type BarcodeFile   = Stored<'barcode', { gtin14: string; productId: Id; symbology: D.BarcodeSymbology }>;
type StarFile      = Stored<'star', D.TrackedProduct>;               // id = productId; tombstone = unstarred
type AliasFile     = Stored<'alias', D.ProductAlias>;
type ListingFile   = Stored<'listing', D.RetailerListing>;          // owner-confirmed URL; scraper fetches only these
type CandidateFile = Stored<'listing.candidates', { productId: Id; retailerId: Id; searchedAt: string;
  results: Array<{ url: string; titleRaw: string; packTextRaw?: string; priceSeen?: number }> }>;
```
Categories, equivalence groups and retailers are **reference data in code** (`src/core/reference/`), versioned with the app. Owner-made categories are a later feature.

Example `stars/pr_01jf….json`:
```json
{ "_kind": "star", "_v": 1, "data": { "alertDropPct": 10, "createdAt": "2026-12-21T10:02:00+08:00",
  "householdId": "hh_me", "includeEquivalents": false, "productId": "pr_01jfz3k9q8w2c7d5x0m4t6v1bn" },
  "id": "pr_01jfz3k9q8w2c7d5x0m4t6v1bn", "updatedAt": 1766282520000, "updatedBy": "dev_3fa9c2d1" }
```

### 4.3 Receipts (capture → extraction → review)

```ts
// inbox/YYYY-MM/<rc>/capture.json   (app, create-once)
type CaptureFile = Stored<'receipt.capture', {
  receiptId: Id;
  captureChannel: 'app_camera' | 'app_upload_image' | 'app_upload_pdf' | 'manual_entry';
  pages: Array<{ path: string; mimeType: 'image/jpeg' | 'application/pdf'; byteSize: number; sha256: string; width?: number; height?: number }>;
  capturedAt: string;
}>;

// inbox/YYYY-MM/<rc>/retry-<n>.json  (app, create-once)
type RetryFile = Stored<'receipt.retry', { receiptId: Id; n: number; model?: 'sonnet' | 'opus'; reason: string }>;

// receipts/YYYY-MM/<rc>/extraction-<n>.json  (receipt-reader, immutable)
type ExtractionFile = Stored<'receipt.extraction', {
  run: D.ExtractionRun;                 // provider 'claude-code-action', model alias, promptVersion 'r2', schemaVersion '1.1'
                                        // (files written before D43 say 'r1' / '1' and stay valid)
  extracted?: D.ExtractedReceiptV1;     // absent when run.status != 'succeeded'; schema 1.1 adds optional
                                        // retailer.address, retailer.country, totals.currency, totals.taxLabel
  extractedLines: D.ExtractedLine[];
  proposed: {                           // deterministic output of src/core/receipts
    retailerId?: Id; storeLabel?: string; purchasedAt?: string; receiptNumber?: string;
    currency?: 'MYR';                   // D43: present for a ringgit receipt; every amount in proposed is then RM
    printedTotal?: number; gstMode?: D.GstMode; gstAmount?: number; roundingAdjustment: number;
    reviewLines: D.ReviewLine[]; adjustments: D.ReceiptAdjustment[];
    reconciliation: D.Reconciliation; approvalChecks: D.ApprovalCheck[];
    duplicateOfReceiptId?: Id;
  };
  decision: 'auto_approved' | 'needs_review' | 'duplicate' | 'failed';
  purchaseId?: Id;                      // set when decision = auto_approved (purchase file written in the same commit)
}>;

// receipts/YYYY-MM/<rc>/review.json  (app)
type ReviewFile = Stored<'receipt.review', {
  receiptId: Id;
  basedOnExtraction?: number;           // n of the extraction the edits started from
  header: { [K in 'retailerId' | 'storeLabel' | 'purchasedAt' | 'receiptNumber' | 'printedTotal' | 'gstMode' | 'gstAmount' | 'roundingAdjustment']?: D.Receipt[K] | null };
  reviewLines: D.ReviewLine[];          // the full working copy; replaces the proposed lines, even when empty
  adjustments: D.ReceiptAdjustment[];   // likewise
  decision?: { status: 'approved' | 'rejected' | 'not_duplicate'; at: string; purchaseId?: Id; reason?: string;
               acknowledgedDifference?: number };   // approve despite R1 fail needs explicit acknowledgement
}>;
```

Review edits win over the extraction's proposal when `review.json` exists (loader, `src/core/load.ts`):
- `header`: a key that is **absent** is untouched, so the extraction's proposed value stands; a key set to **`null`** means the reviewer cleared it, so the field is empty and the proposed value does not come back (`roundingAdjustment` cleared reads as 0); any other value replaces the proposal.
- `reviewLines` and `adjustments` are always the full working copy: once `review.json` exists they replace the proposed ones, and `[]` means the reviewer deleted them all. The app therefore writes the full copy in every review file, including one that only records a decision.

Extraction file size: a record file over 256 KB (canonical JSON) is skipped by the loader as `too_large`. `extractedLines` carries every model line (same text, nulls shown as absent), so the receipt job writes `extracted.lines` as `[]` (`slimExtraction`, `src/core/receipts/slim.ts`); with 120 lines of maximum-length strings the file is then about 0.2 MB. The job calls `fitsRecordCap(path, value)` (`src/core/schema`, canonical JSON byte size against the same cap) before it writes, and treats a file that still does not fit as a failed read.

Duplicates (R3, `src/core/receipts/dedupe.ts`): checks 2-4 compare against settled receipts and also against receipts not settled yet (`processing`, `needs_review`), where the earlier receipt id wins and the later one is flagged; rejected and duplicate receipts are never a twin. Dates are compared as the SGT date of the parsed instant. `recheckDuplicate` repeats the test at approval time with the edited header and the receipts as they are then.

Derived `ReceiptStatus` (`src/core/load.ts`, pure, tested):

| Condition (first match wins) | Status |
|---|---|
| review.decision = approved | `approved` |
| review.decision = rejected | `rejected` |
| latest extraction decision = auto_approved | `auto_approved` |
| latest extraction decision = duplicate and no `not_duplicate` | `duplicate` |
| latest extraction exists (needs_review or failed) | `needs_review` (failed shows "Couldn't read, enter by hand or retry") |
| capture only, or a retry newer than the latest extraction | `processing` |

Currency (D43): a receipt is in its store's currency (`Receipt.currency`, derived by the loader from the store in the header, else `proposed.currency`; absent = SGD). Extraction and review amounts stay in that currency. Approval check `R5_currency` is added only for a ringgit receipt (needs the owner's rate) or one whose printed evidence contradicts its store's country; `verifyAutoApproval` requires every present check to pass and R5 on every ringgit receipt. A ringgit receipt uses its own printed tax line (SST), not the Singapore 9% GST checks (D36 does not apply).

Manual entry: app writes `capture.json` with `captureChannel: 'manual_entry'`, `pages: []` and goes straight to `review.json`; the reader skips captures with no pages.

### 4.4 Purchases (paid prices)

```ts
type PurchaseFile = Stored<'purchase', D.Purchase>;   // lines[] embedded, priceKind 'paid' on every line
```
Created only from an approved or auto-approved receipt, or a manual purchase (`source: 'manual'`). Month = creation month.

D43: every amount field is in S$. A purchase from a ringgit receipt converts each amount at the owner's rate when it is saved (the line parts are converted so they still add up exactly to the converted total) and keeps `original: { currency: 'MYR', myrPerSgd, subtotal, adjustmentsTotal, gstAmount, total, lines: [{ lineNo, lineTotalPaid, allocatedAdjustment }] }` with the printed ringgit amounts and the rate used; `original.lines` must be the purchase's lines in order. A later change of rate never changes a saved purchase.

### 4.5 Manual quotes (market prices the owner types or photographs)

```ts
type QuoteFile = Stored<'quote', D.PriceObservation & { source: 'manual_in_store' | 'manual_online';
  extras?: D.ApplianceOfferExtras }>;  // sourceUrl = "nooki://documents/<dc id>" or the https page
```

### 4.6 Price observations (scraper, one file per product × store × month)

```ts
type PriceMonthFile = Stored<'prices.month', {
  retailerId: Id; productId: Id; month: string;            // id = "<retailer>.<productId>.<month>"
  observations: Array<Omit<D.PriceObservation, 'promotion'> & { promotionId?: Id; scrapeRunId: Id;
    extras?: D.ApplianceOfferExtras }>;   // appliance offers only; strict, same shape as on a quote
}>;
type PromotionMonthFile = Stored<'promotions.month', { retailerId: Id; month: string; promotions: D.Promotion[] }>;
```
At most one observation per listing per SGT day (the scraper replaces that day's entry if it re-runs). Every observation has `sourceUrl` (https, retailer domain), `observedAt`, `sourceAdapter`, `validationStatus`. `currency` is the store's own (D43): `MYR` for `jaya-grocer` (shelf and effective price in ringgit), `SGD` for every other store; a file whose observation has another currency fails validation. Manual quotes (§4.5) stay `SGD`. The loader puts ringgit observations in `Dataset.myrObservations`, never in `observations`, so no S$ rule reads them. A page may give several promotions (Cold Storage: a price cut and a multi-buy note): each is stored; the observation links the price cut if there is one (it sets `effectivePrice`), else the first.

Example:
```json
{ "_kind": "prices.month", "_v": 1, "id": "fairprice.pr_01jfz3k9q8w2c7d5x0m4t6v1bn.2026-12",
  "updatedAt": 1766340000000, "updatedBy": "action:scraper",
  "data": { "month": "2026-12", "productId": "pr_01jfz3k9q8w2c7d5x0m4t6v1bn", "retailerId": "fairprice",
    "observations": [ { "availability": "in_stock", "channel": "online", "currency": "SGD", "effectivePrice": 4.95,
      "id": "po_01jg0a…", "matchType": "exact", "membershipRequired": false, "observedAt": "2026-12-21T01:14:09+08:00",
      "packSize": { "packQuantity": 1, "packUnit": "l", "packCount": 1, "baseUnit": "ml", "baseQuantity": 1000, "label": "1 L" }, "priceKind": "market",
      "productId": "pr_01jfz3k9q8w2c7d5x0m4t6v1bn", "retailerId": "fairprice", "scrapeRunId": "rn_01jg0a…",
      "shelfPrice": 5.45, "source": "scraper", "sourceAdapter": "fairprice@1.0.0",
      "sourceUrl": "https://www.fairprice.com.sg/product/…", "unitPrice": { "…": "…" },
      "validationFlags": [], "validationStatus": "valid" } ] } }
```

### 4.7 Shopping, appliances, assets

```ts
type ShoppingFile  = Stored<'shopping.item', D.ShoppingListItem>;   // source 'telegram' unused in v1
type ShortlistFile = Stored<'shortlist', D.Shortlist>;              // items[] embedded
type AssetFile     = Stored<'asset', Omit<D.Asset, 'documents'> & { documents: Array<Omit<D.AssetDocument, 'document'>> }>;
type DocumentFile  = Stored<'document', Omit<D.StoredDocument, 'previewUrl'>>;   // storagePath = files/YYYY-MM/<id>.jpg
```
An asset may carry `retailerName` (shop typed under "Bought at: Other", used only when `retailerId` is absent), `freebies` (free text, up to 2,000 characters) and `freebiesReceived` (set only with `freebies`). A purchase receipt added on the appliance form is an ordinary document with role `receipt` (added Jan 2027, D42).

Warranties, service records and reminders live inside the asset file (one owner edits one asset at a time; whole-record merge is fine).

### 4.8 Barcode lookups (Open Food Facts via Action, see architecture §6.1)

```ts
type LookupRequest = Stored<'lookup.request', { gtin14: string; requestedAt: string }>;
type LookupResult  = Stored<'lookup.result', { gtin14: string; status: 'found' | 'not_found' | 'error';
  draft?: { brand?: string; name?: string; quantityText?: string; packSize?: D.PackSize; imageUrl?: string };
  source: 'barcode_off'; fetchedAt: string }>;
```

### 4.9 Notifications, job state, runs, audit

```ts
type NotificationFile = Stored<'notification', Omit<D.Notification, 'deliveries'> & {
  delivery: { channel: 'telegram'; status: D.DeliveryStatus; attempts: number; sentAt?: string; lastError?: string } }>;
// One per alert, create-once. dedupeKey by eventType: price_drop `drop:<product>:<store>:<saleStartCents>:<saleStartDate>`,
// running_out `due:<product>:<SGT date of last purchase>`, warranty_expiry `warranty:<asset>:<endsOn>`,
// maintenance_due `reminder:<reminder>:<dueOn>`, weekly_digest `digest:<isoWeek>`. The id is derived from the key.
type AlertsState  = Stored<'state.alerts', { sentKeys: Record<string, string>; lastDigestWeek?: string }>;  // keys older than 120 d dropped
type ScraperState = Stored<'state.scrapers', { stores: Record<string, {
  lastOutcome: 'ok' | 'partial' | 'blocked_by_site' | 'rate_limited' | 'tls_error' | 'robots_disallowed' | 'off';
  lastOutcomeAt: string;              // the app shows this per store (D34), e.g. "Sheng Siong: blocked by site, 21 Dec"
  consecutiveFailures: number; circuitOpenUntil?: string; robotsSha256?: string; disabledReason?: string; lastRunId?: Id }> }>;
type RunFile      = Stored<'run', { workflow: 'receipt-reader' | 'scraper' | 'alerts' | 'barcode-lookup';
  startedAt: string; finishedAt: string; status: 'succeeded' | 'partial' | 'failed';
  summary: Record<string, number | string>; scrape?: D.ScrapeRun; error?: string; codeSha: string }>;
type AuditFile    = Stored<'audit', Omit<D.AuditEntry, 'id'> & { id: Id }>;   // string id (ULID) replaces the numeric one
```
Audit is written for every change to a receipt decision, a purchase, or a quote (D16 kept: who/when/before/after; "who" is the device or Action).

## 5. Images and files

| Item | Rule |
|---|---|
| Format | Receipt photos re-encoded in the browser to JPEG (canvas), long edge ≤ 2,400 px, short edge ≤ 1,200 px, quality stepped 0.8 → 0.5 until ≤ 400 KB. Re-encoding strips EXIF (location). HEIC never stored. |
| PDF | E-receipts (RedMart) stored as-is if ≤ 2 MB, else refused with a message. |
| Pages | Up to 3 photos per receipt (`p1.jpg` … `p3.jpg`) for long receipts. |
| Dedupe | `sha256` of the stored bytes is in `capture.json`; the app warns before committing a hash it already has (R3 file check), the reader checks again. |
| Path | `inbox/YYYY-MM/<receiptId>/pN.jpg`; documents `files/YYYY-MM/<documentId>.jpg`. Create-once, never edited. |
| Upload | Git blob (base64) in the same commit as `capture.json`, so the reader never sees a capture without its photo. |
| Display | Fetched on demand by blob SHA, cached in IndexedDB (LRU, 60 MB cap); thumbnails generated on device, not stored. |
| Retention | Kept for good (receipts are evidence). Deleting a receipt tombstones its records; the photo stays in history. A "purge photo" action (rewrite history) is out of scope for v1. |

## 6. Size estimates (one household, per year)

| Collection | Count / yr | Avg size | Per yr |
|---|---|---|---|
| Receipt photos (45/month) | 540 | 300 KB | 160 MB |
| Receipt JSON (capture + extraction + review) | 1,620 files | 6 KB | 10 MB |
| Purchases | 540 | 4 KB | 2 MB |
| Price files (40 stars × 5 stores × 12) | 2,400 | 6 KB | 14 MB |
| Notifications | 400 | 1 KB | 0.4 MB |
| Audit | 2,000 | 1.5 KB | 3 MB |
| Catalogue, aliases, shopping, assets, quotes, docs JSON | ~1,500 | 1-3 KB | 3 MB |
| Document photos (manuals, warranty cards, quotes) | 60 | 300 KB | 18 MB |
| **Total working tree** | ~9,000 files | | **~210 MB/yr** (≈ 40 MB without photos) |

Git history adds the old versions of edited JSON (small). GitHub recommends repos stay under 1 GB and warns at 5 GB: about 4 years before photos need attention (risk R6 in architecture). The data the app loads at startup (JSON only) is ~40 MB after year 1 on the wire once, then only changes.

## 7. Validation on read (devices and Actions)

| Check | On failure |
|---|---|
| Path matches §3 pattern and `_kind`; id regex | file ignored, listed in Settings › Data health |
| `_v` higher than this app knows | record kept untouched, shown read-only ("Update Nooki to edit") |
| zod schema of the kind (`src/core/schema/`) | ignored + listed (never "fixed" silently) |
| Plain JSON only: no `__proto__`/`constructor` keys, depth ≤ 8, string ≤ 20,000 chars, file ≤ 256 KB (JSON) | ignored + listed |
| Money fields finite and ≤ S$100,000; dates parse | ignored + listed |
| Text from files is rendered by React only (escaped); URLs rendered as links only if `https:` and, for prices, on the retailer's domain | n/a |
