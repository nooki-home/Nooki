# Nooki Functional Specification

Companion to `product-spec.md` v2.0. Decisions: `docs/decisions.md`. Phase key: MVP1, MVP2, P3, P4, P5, Later.
Buy Now scoring detail: see Architecture doc, Buy Now engine. Prototype (D1, D2) renders these functions with typed mock data only.

---
## 1. Capture (CAP)

### CAP-01 Capture receipt by camera - MVP1
- **Inputs:** camera photo(s) of one receipt (multi-page allowed).
- **Behaviour:** stores original file privately; creates a receipt in "processing"; triggers EXT-01.
- **Outputs:** receipt record linked to original file, status processing.
- **Acceptance:**
  - Given a signed-in member, when they take a photo and confirm, then the original is stored and the receipt appears as processing.
  - Given poor connectivity, when upload fails, then the photo is kept locally and retried; no duplicate is created.

### CAP-02 Upload receipt image - MVP1
- **Inputs:** JPG/PNG/HEIC file(s).
- **Behaviour:** as CAP-01.
- **Acceptance:**
  - Given a supported image, when uploaded, then original stored and extraction starts.
  - Given an unsupported file type, when uploaded, then it is rejected with a clear message and nothing is stored.

### CAP-03 Upload receipt PDF - MVP1
- **Inputs:** PDF (e-receipt, multi-page).
- **Behaviour:** as CAP-01; every page passed to extraction.
- **Acceptance:**
  - Given a multi-page PDF, when uploaded, then all pages are read into one receipt.
  - Given a password-protected PDF, then the user is told it cannot be read.

### CAP-04 Manual purchase entry - MVP1
- **Inputs:** retailer, date, line items (product, qty, unit price, discount), tax, total.
- **Behaviour:** goes through the same reconciliation (EXT-02) and approval rule (REV-03) as extracted receipts; source = "manual".
- **Acceptance:**
  - Given lines that do not sum to the entered total (+/- S$0.01), when saved, then it goes to review with the mismatch shown.
  - Given a valid entry, when saved, then it is eligible for auto-approval.

### CAP-05 Telegram capture - MVP1 (D14)
- **Inputs:** photo or PDF sent to the Nooki Telegram bot (direct or household group).
- **Behaviour:** bot maps the Telegram chat/user to a household member; file enters pipeline as CAP-01; bot replies "received"; receipt lands in review queue (or auto-approved per REV-03) and the bot replies with the outcome.
- **Acceptance:**
  - Given a linked chat, when a receipt photo is sent, then a receipt record exists with source "telegram" and the sender recorded.
  - Given an unlinked chat, when a file is sent, then it is rejected with linking instructions and nothing is stored.

### CAP-06 Email forwarding capture - Later (D14)
- Deferred. Not built in MVP1-P5. Receipts@ address, sender allow-list and attachment parsing to be specified when scheduled.
- **Acceptance:** n/a until scheduled; UI shows no email option.

---
## 2. Extraction & Review (EXT, REV)

### EXT-01 Vision extraction to strict JSON - MVP1 (D8)
- **Inputs:** original image/PDF.
- **Behaviour:** vision LLM, via provider abstraction (PLAT-03), returns strict-schema JSON: retailer, date, receipt no., lines (description, qty, unit price, discount, tax), totals; per-field confidence. Output validated against schema; invalid output retried then sent to review.
- **Outputs:** raw extraction record (kept separate from verified purchases).
- **Acceptance:**
  - Given a clear receipt, when extracted, then a schema-valid raw record with per-field confidence is stored.
  - Given schema-invalid output after retries, then the receipt goes to review with status "extraction failed".
  - Given any extraction, then raw data is never shown as a verified purchase.

### EXT-02 Deterministic totals reconciliation - MVP1 (D8, D15)
- **Behaviour:** code (not LLM) sums lines, discounts and tax and compares to printed total; tolerance S$0.01; GST at 9% sanity-checked.
- **Outputs:** reconciled yes/no, difference amount.
- **Acceptance:**
  - Given lines + discounts + tax within S$0.01 of printed total, then reconciled = yes.
  - Given a difference over S$0.01, then reconciled = no and the difference is displayed in review.

### REV-01 Review queue - MVP1
- **Behaviour:** lists receipts needing review (failed rule, extraction failed, manual mismatch), oldest first, with reason chips.
- **Acceptance:**
  - Given receipts failing any D15 condition, then they appear in the queue with the failing reason(s).
  - Given an auto-approved receipt, then it is not in the queue.

### REV-02 Review and correct receipt - MVP1
- **Inputs:** edits to header fields, lines, discounts, tax, total; product matches.
- **Behaviour:** side-by-side original and extracted data; low-confidence fields highlighted; model confidence is informational. Each edit audit-logged (PLAT-01).
- **Acceptance:**
  - Given a receipt in review, when a member edits a line, then before/after, member and time are logged.
  - Given an edit that breaks reconciliation, then Approve is blocked until reconciled or the member explicitly overrides with a reason.

### REV-03 Auto-approval rule - MVP1 (D15)
- **Behaviour:** deterministic. Auto-approve only if ALL: (1) lines + discounts + tax reconcile to printed total within S$0.01; (2) retailer present; (3) date present; (4) not a duplicate (REV-04); (5) every line matched to a known product. Else send to review. Model confidence is displayed but never decides.
- **Outputs:** status approved (method "auto") or in review (with failed conditions).
- **Acceptance:**
  - Given all five conditions true, when processed, then status = approved, method = auto, with no human action.
  - Given one line with no product match, then status = in review, reason "unmatched line".
  - Given 100% model confidence but a S$0.02 mismatch, then it goes to review.

### REV-04 Duplicate detection and idempotent processing - MVP1
- **Behaviour:** detects same file (hash) and same retailer + date + receipt no. + total; reprocessing the same file never creates a second purchase.
- **Acceptance:**
  - Given the same file uploaded twice, then only one purchase record exists and the user is told.
  - Given the same receipt via Telegram and upload, then the second is flagged duplicate and not auto-approved.

### REV-05 Approve / reject receipt - MVP1
- **Behaviour:** approve creates verified purchase records and updates history and catalogue; reject keeps the original and raw data, creates no purchase; any member may do either (D16).
- **Acceptance:**
  - Given a reconciled receipt in review, when a member approves, then verified purchases exist, method = "manual", approver recorded.
  - Given a rejected receipt, then no purchase or price record is created.

### REV-06 Edit approved purchase - MVP1 (D16)
- **Behaviour:** any member may correct an approved record; history and aggregates recompute; fully audit-logged with before/after.
- **Acceptance:**
  - Given an approved purchase, when any member changes a price, then dashboard stats update and an audit entry exists.

---
## 3. Product Catalogue & History (CAT)

### CAT-01 Product catalogue - MVP1
- **Behaviour:** products with brand, category, pack size, measurement basis, variants, linked barcodes; exact match vs equivalent-alternative relationship stored explicitly.
- **Acceptance:**
  - Given two pack sizes of one product, then they are variants with distinct pack sizes.
  - Given an equivalent alternative, then it is marked "alternative", never "exact".

### CAT-02 Household purchase history - MVP1
- **Behaviour:** chronological verified purchases per household with link to receipt and original file; unapproved extractions excluded.
- **Acceptance:**
  - Given a receipt in review, then its lines do not appear in history or dashboard statistics.

### CAT-03 Receipt line to product matching - MVP1
- **Behaviour:** match by barcode (if printed), prior mappings, then fuzzy description; records method and confidence; unmatched lines flagged.
- **Acceptance:**
  - Given a previously confirmed description, then it auto-matches with method "prior mapping".
  - Given no match above the matching threshold, then the line is unmatched.

---
## 4. Product Purchase Dashboard (DASH)

### DASH-01 Product list - MVP1
- **Outputs:** per product: name, brand, category, purchase count, total quantity, last purchased, lowest/avg/highest unit price paid with retailer and date.
- **Behaviour:** search; sortable; default sort most frequently purchased.
- **Acceptance:**
  - Given a household with history, when the dashboard opens, then products are sorted by purchase count descending.
  - Given a product, then lowest, average and highest prices each show retailer and date.

### DASH-02 Filters - MVP1
- **Inputs:** date range, category, brand, retailer.
- **Acceptance:**
  - Given a filter by retailer, then stats recompute from that retailer's purchases only.
  - Given filters yielding nothing, then an empty state with reset is shown.

### DASH-03 Product detail and price chart - MVP1
- **Behaviour:** list of individual purchases; line chart of unit price paid over time; points only from stored purchases.
- **Acceptance:**
  - Given 5 purchases, then the chart has 5 points each linking to its receipt.
  - Given fewer than 2 purchases, then no trend line is drawn.

### DASH-04 Rising-price flag - MVP1
- **Behaviour:** flags frequently purchased products whose unit price paid is trending up (rule parameters in Architecture doc); shows the evidence (first/last price, dates).
- **Acceptance:**
  - Given a product flagged, then the card shows the price change with dates.
  - Given an infrequently purchased product, then it is not flagged.

### DASH-05 Current vs household history - MVP2
- **Behaviour:** compares latest market price (with source and timestamp) against household lowest/avg paid, on a normalised unit basis.
- **Acceptance:**
  - Given a market price, then it is labelled "market" with source URL and timestamp, separate from "paid".

### HOME-01 Home screen - MVP1 (D5, D7)
- **Behaviour:** actionable cards (frequent products; cheaper-than-usual items [MVP2]; replenishment due [P3]; recommended purchases; appliance prices watched [P4]; warranties/maintenance [P5]). Cards for later phases hidden until data exists. 2-3 style variants prototyped first.
- **Acceptance:**
  - Given a household with no market data, then price cards are absent, not zero.

---
## 5. Barcode & Identification (BAR)

### BAR-01 Scan barcode - MVP1
- **Inputs:** camera scan of EAN/UPC/GTIN.
- **Acceptance:**
  - Given a valid EAN-13, when scanned, then lookup starts within 2 s.
  - Given an invalid check digit, then the user is prompted to rescan or type it.

### BAR-02 Resolve identifier - MVP1 (D9)
- **Behaviour:** check internal cache, then Open Food Facts; cache verified results; provider behind an adapter (paid provider later).
- **Outputs:** product candidate with source and confidence.
- **Acceptance:**
  - Given a cached barcode, then no external call is made.
  - Given an OFF hit, then the result is stored with source "open_food_facts" and confidence.
  - Given no hit, then fallback BAR-04/BAR-05 offered.

### BAR-03 Barcode-product mapping and variants - MVP1
- **Behaviour:** many barcodes per product; one barcode maps to one variant.
- **Acceptance:**
  - Given a second barcode for a product, then both resolve to it.

### BAR-04 Manual product search / create - MVP1
- **Behaviour:** search catalogue; create product with brand, category, pack size, basis; optionally attach scanned barcode.
- **Acceptance:**
  - Given a created product with barcode, then re-scanning resolves to it with source "manual".

### BAR-05 Receipt-based matching fallback - MVP1
- **Behaviour:** when no barcode, match from receipt descriptions (CAT-03).
- **Acceptance:**
  - Given a receipt-only product, then identification source is "receipt".

### BAR-06 Identification provenance - MVP1
- **Behaviour:** every identification stores source, confidence, timestamp, and who confirmed.
- **Acceptance:**
  - Given any product link, then source and confidence are visible in detail.

---
## 6. Price Intelligence (PRICE)

### PRICE-01 Retailer adapters and price observations - MVP2 (D10)
- **Behaviour:** one adapter each for FairPrice, Sheng Siong, Cold Storage, Giant, RedMart; stores observation: product/variant, retailer, price, currency, unit-price basis, observed-at, validity period, channel, promotion and membership conditions, source URL, verification status.
- **Acceptance:**
  - Given a successful fetch, then an observation with all fields incl. source URL and timestamp is stored.
  - Given a missing price on a page, then no observation is stored and the failure is logged.

### PRICE-02 Household vs market price history - MVP2
- **Behaviour:** two separate series per product, never merged or averaged together; chart overlays with distinct styling and legend.
- **Acceptance:**
  - Given both series, then they are visually and textually distinct ("You paid" vs "Market").
  - Given no market observations, then no market history is drawn.

### PRICE-03 Unit-price normalisation and pack size display - MVP2
- **Behaviour:** converts to a common basis (per 100 g, per 100 ml, per unit, per sheet etc.); multipacks and weights handled; **pack size and measurement basis shown beside every unit price**; if bases are incompatible, no comparison is made.
- **Acceptance:**
  - Given 1 kg at S$4.00 and 500 g at S$2.40, then S$0.40 vs S$0.48 per 100 g shown with pack sizes.
  - Given incompatible bases (per unit vs per kg with unknown weight), then the comparison is withheld with a reason.

### PRICE-04 Exact and alternative comparison - MVP2
- **Behaviour:** compares same product across retailers (exact) and separately lists equivalent alternatives labelled as such.
- **Acceptance:**
  - Given an alternative cheaper product, then it appears under "Alternatives", never ranked as the same product.
  - Given each result, then retailer, price, unit price, source and timestamp show.

### PRICE-05 Scraping guardrails - MVP2 (D11)
- **Rules:** public product pages only (no login); robots.txt honoured; at most 1 request per 3 s per retailer; nightly schedule; only products the household tracks; terms reviewed per retailer before enabling; every observation stores source URL + timestamp.
- **UI:** every market price shows retailer, source link and timestamp ("as of"); stale prices (older than freshness window in Architecture doc) marked stale.
- **Acceptance:**
  - Given a market price anywhere in the UI, then source and timestamp are visible without extra navigation beyond a tap/hover.
  - Given a robots.txt disallow, then the page is not fetched.
  - Given a run, then request spacing per retailer is >= 3 s.
  - Given an untracked product, then it is never fetched.

### PRICE-06 Adapter switch and health - MVP2 (D11)
- **Behaviour:** each retailer adapter can be disabled independently; disabled retailers show "not monitored"; health and last successful run visible in Settings.
- **Acceptance:**
  - Given a disabled adapter, then no requests are made and existing observations stay with their timestamps.

### PRICE-07 Track a product - MVP2
- **Behaviour:** products become tracked via purchase, shortlist or manual "track"; only tracked products are scraped.
- **Acceptance:**
  - Given an untrack action, then the product is dropped from the next nightly run; history is kept.

---
## 7. Should I Buy Now? (BUY)

### BUY-01 Verdict - MVP2 (D18)
- **Inputs:** household history; market history; promotion value/validity; normalised unit price; purchase frequency and replenishment estimate; stock info if provided; data freshness/confidence.
- **Behaviour:** deterministic scoring in code returns exactly one of: Buy now / Wait for a better price / Buy if needed / Insufficient data. See Architecture doc, Buy Now engine for scoring. Insufficient data when required evidence is missing or stale.
- **Acceptance:**
  - Given identical inputs, then the verdict is identical every time.
  - Given stale or missing market data, then verdict = Insufficient data.
  - Given any verdict, then it carries data freshness and confidence.

### BUY-02 Explanation - MVP2 (D18)
- **Behaviour:** LLM writes plain-English reasoning from the computed numbers supplied; cannot change the verdict; output checked so figures quoted match computed values; fallback to templated text if mismatch.
- **Acceptance:**
  - Given a verdict, then the explanation lists reasons and limitations.
  - Given an explanation containing a number not in the computed inputs, then it is discarded and the template is used.
  - Given an LLM outage, then the verdict still shows with template text.

### BUY-03 Limitations disclosure - MVP2
- **Behaviour:** no guaranteed future prices; no implied exact inventory; stock is "as you told us" with date.
- **Acceptance:**
  - Given any verdict, then a limitations line is present and no prediction is stated as certain.

### BUY-04 Verdict history - MVP2
- **Behaviour:** verdicts stored with inputs and time so they can be reviewed and later compared to outcomes (feeds realised savings, SPEND-03).
- **Acceptance:**
  - Given a past verdict, then its inputs snapshot is viewable.

---
## 8. Shopping Lists & Replenishment (LIST)

### LIST-01 Shopping list - P3
- **Behaviour:** household-shared list; add manually, from replenishment, from Buy Now; each item shows best known price with source/timestamp.
- **Acceptance:**
  - Given any member adds an item, then all members see it.
  - Given an item with market data, then the best price shows retailer, source and timestamp.

### LIST-02 Consumption and replenishment estimate - P3
- **Behaviour:** estimates next due date from purchase intervals; shown as an estimate with basis (n purchases); minimum history required in Architecture doc.
- **Acceptance:**
  - Given fewer than the minimum purchases, then no estimate is shown.
  - Given an estimate, then the basis and range are visible.

### LIST-03 Smart list suggestions - P3
- **Behaviour:** suggests items due, with Buy Now verdict.
- **Acceptance:**
  - Given an item due with verdict Wait, then it is shown with the verdict and reason.

### LIST-04 Basket optimisation - P3
- **Behaviour:** proposes retailer split for a list; shows total vs single-retailer total; marks potential (not realised) savings; includes limitations (delivery fees if known, stale data).
- **Acceptance:**
  - Given a list, then the result shows each item's retailer, price, source and timestamp and the difference as "potential saving".

---
## 9. Appliances (APP)

### APP-01 Appliance catalogue and search - P4
- **Behaviour:** products/models for refrigerators, washers/dryers, air conditioners (D17); brand, model, specs, energy rating, warranty.
- **Acceptance:**
  - Given a category, then models list with key specs; other categories are not offered.

### APP-02 Online price tracking - P4 (D10, D11)
- **Behaviour:** scraper adapters, same guardrails as PRICE-05; current and historical price per retailer.
- **Acceptance:**
  - Given a shortlisted model, then each retailer price shows source, timestamp, promotion conditions.

### APP-03 In-store manual quote - P4 (D17)
- **Inputs:** retailer/store, photo of quote or price tag (or typed), date, validity.
- **Behaviour:** vision LLM extracts to schema; member confirms values; stored as observation with channel "in-store, manual", source = photo, entered-by and timestamp. Never mixed with scraped series silently.
- **Acceptance:**
  - Given a price-tag photo, when extracted and confirmed, then an observation labelled "in-store, manual" is saved with the photo.
  - Given a manual quote, then it is labelled as such wherever shown and excluded from automatic freshness claims.

### APP-04 Spec and cost comparison - P4
- **Behaviour:** side-by-side specs, warranty, energy efficiency, ownership cost estimate (price + estimated running cost, with assumptions displayed).
- **Acceptance:**
  - Given 2-4 shortlisted models, then differences are highlighted and assumptions are visible.

### APP-05 Shortlist - P4
- **Behaviour:** save, remove, annotate models; shared across members.
- **Acceptance:**
  - Given a member shortlists a model, then all members see it and its prices are tracked.

### APP-06 Appliance Buy Now - P4 (D18)
- **Behaviour:** same verdict set and rules-decide principle as BUY-01 where sufficient history exists; otherwise Insufficient data. Includes delivery, installation, bundles when known.
- **Acceptance:**
  - Given less than the required history, then verdict = Insufficient data.

### APP-07 Record purchase to asset - P4/P5
- **Behaviour:** purchased appliance creates an asset register entry (ASSET-01) prefilled from receipt/quote.
- **Acceptance:**
  - Given an approved appliance receipt, then an asset is created linked to the receipt.

---
## 10. Assets (ASSET)

### ASSET-01 Asset register - P5
- **Fields:** brand/model, specs, purchase price, retailer, date, serial no., receipt link.
- **Acceptance:**
  - Given a new asset, then required fields validate and the entry is listed.

### ASSET-02 Documents - P5
- **Behaviour:** attach receipt, manual, installation records; stored privately.
- **Acceptance:**
  - Given an attached manual, then only household members can open it.

### ASSET-03 Warranty tracking - P5
- **Inputs:** provider, start, expiry.
- **Behaviour:** status active / expiring (<=30 days, D13) / expired.
- **Acceptance:**
  - Given expiry in 30 days, then status = expiring and NOTIF-04 is queued.

### ASSET-04 Maintenance and service history - P5
- **Behaviour:** log services; define recurring maintenance tasks with interval.
- **Acceptance:**
  - Given a recurring task logged as done, then next due date is recalculated.

### ASSET-05 Asset insights - P5
- **Behaviour:** age, total ownership cost, upcoming warranty/maintenance.
- **Acceptance:**
  - Given an asset, then cost = purchase price + logged service costs.

---
## 11. Spending & Savings (SPEND)

### SPEND-01 Spending views - P3
- **Behaviour:** spend by category, retailer, time period across groceries and durables; from approved purchases only.
- **Acceptance:**
  - Given approved purchases, then totals equal the sum of approved receipts for the period; unapproved excluded.

### SPEND-02 Potential vs realised savings - P3
- **Behaviour:** **potential** = identified price difference not yet acted on; **realised** = only after a subsequent verified purchase (or other reliable evidence recorded) at a lower comparable unit price. Always shown as separate figures with distinct labels.
- **Acceptance:**
  - Given a Buy Now showing a cheaper option, then it adds to potential only.
  - Given a later approved purchase at the cheaper comparable unit price, then the saving moves to realised with the receipt as evidence.
  - Given no evidence, then realised stays unchanged.

### SPEND-03 Insights - P3
- **Behaviour:** price rises, top categories, savings trend; each figure derived from stored data.
- **Acceptance:**
  - Given any insight, then drill-down shows underlying records.

---
## 12. Household & Members (HH)

### HH-01 Create and manage household - MVP1
- **Behaviour:** create household; a user may belong to one or more households (D16); switch active household.
- **Acceptance:**
  - Given a user in two households, then data shown is only from the active one.

### HH-02 Invite members - MVP1
- **Behaviour:** invite by link/email; accepted member has full rights immediately.
- **Acceptance:**
  - Given an accepted invite, then the member can do everything any member can (D16).

### HH-03 Equal rights - MVP1 (D16)
- **Rules:** no owner/admin tiers for data or settings actions; any member can approve, edit, delete, invite, remove members, and configure integrations. Removal of the last member is blocked.
- **Acceptance:**
  - Given two members, then both can perform every action.
  - Given a member removed, then access ends immediately and their past audit entries remain.

### HH-04 Authentication - MVP1
- **Behaviour:** member sign-in via auth provider; session-based; Telegram identity linked in Settings (CAP-05).
- **Acceptance:**
  - Given no session, then no household data is accessible.

### HH-05 Data isolation - MVP1
- **Behaviour:** database-level access control per household.
- **Acceptance:**
  - Given a member of household A, when requesting household B records by ID, then access is denied.

---
## 13. Notifications (NOTIF)

### NOTIF-01 Telegram channel - MVP2 (D12)
- **Behaviour:** bot posts to household group chat or members' DMs; channel behind a notification adapter (WhatsApp later); per-household enable/disable and per-type toggles.
- **Acceptance:**
  - Given a linked group, then a test message can be sent from Settings.
  - Given a type disabled, then none are sent.

### NOTIF-02 Price-drop alert - MVP2 (D13)
- **Rule (proposed default):** tracked item's current market unit price is >=10% below the household average unit price paid. Message: product, new price, retailer, source link, timestamp, % below average. Rate-limited to one alert per product per observation change.
- **Acceptance:**
  - Given average paid S$0.50/100 g and market S$0.44, then an alert is sent (12% below).
  - Given market S$0.46 (8% below), then none.
  - Given an alert, then it contains source and timestamp.

### NOTIF-03 Weekly digest - P3 (D13)
- **Behaviour:** weekly summary: top price drops, items due, savings (potential and realised separately), upcoming warranties.
- **Acceptance:**
  - Given nothing to report, then no digest is sent.

### NOTIF-04 Warranty expiry alert - P5 (D13)
- **Rule:** 30 days before expiry (default).
- **Acceptance:**
  - Given a warranty expiring in 30 days, then one alert is sent; none repeated for the same expiry.

### NOTIF-05 Maintenance due alert - P5 (D13)
- **Acceptance:**
  - Given a task reaching its due date, then an alert is sent once.

### NOTIF-06 Receipt outcome message - MVP1 (D14)
- **Behaviour:** reply to Telegram captures: received, auto-approved, or needs review.
- **Acceptance:**
  - Given a Telegram receipt processed, then the sender gets the outcome.

---
## 14. Platform (PLAT)

### PLAT-01 Audit log - MVP1 (D16)
- **Behaviour:** immutable log for every financial-record correction and approval: entity, member, timestamp, before, after, reason (optional). Viewable per record.
- **Acceptance:**
  - Given any edit to an approved purchase, then an entry with who/when/before/after exists.
  - Given an attempt to alter an audit entry, then it is refused.

### PLAT-02 Private file storage - MVP1
- **Behaviour:** originals and documents in private storage; access via short-lived signed links for household members only.
- **Acceptance:**
  - Given an unauthenticated URL request, then access is denied.

### PLAT-03 AI provider abstraction - MVP1 (D8)
- **Behaviour:** extraction and explanation calls go through an interface; provider swappable; model, version and prompt version recorded with each result.
- **Acceptance:**
  - Given a result, then provider/model are recorded.

### PLAT-04 Background jobs and schedules - MVP1
- **Behaviour:** async extraction; nightly scraper runs (MVP2); retries; failures logged and visible.
- **Acceptance:**
  - Given a failed job, then it retries then surfaces an error state.

### PLAT-05 PWA shell - MVP1 (D6)
- **Behaviour:** installable; bottom tab nav on phone, richer desktop layout; nav: Home, Groceries, Appliances, Shopping/Comparisons, Insights, Settings & Household.
- **Acceptance:**
  - Given a phone viewport, then bottom tab navigation shows; on desktop, a sidebar layout.

### PLAT-06 Currency and tax - MVP1 (D20)
- **Behaviour:** all values SGD; GST 9% handling in reconciliation.
- **Acceptance:**
  - Given any monetary value, then it is displayed as S$ with 2 decimals.

---
## Function count by module

| Module | Count |
|---|---|
| CAP | 6 |
| EXT/REV | 2 / 6 |
| CAT | 3 |
| DASH (+HOME-01) | 5 (+1) |
| BAR | 6 |
| PRICE | 7 |
| BUY | 4 |
| LIST | 4 |
| APP | 7 |
| ASSET | 5 |
| SPEND | 3 |
| HH | 5 |
| NOTIF | 6 |
| PLAT | 6 |
| **Total** | **76** |
