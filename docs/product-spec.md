# Nooki Product Specification v2.0

*Your Home. Your Intelligence.*

Supersedes: Home Hub Requirements v1.1. Binding decisions: `docs/decisions.md` (D1-D20). Date: 17 Nov 2026.

## 1. Summary & positioning

Nooki is an AI-powered Home Hub that helps households track purchases, compare prices, identify savings opportunities and manage household products and appliances, all in one place.

| Item | Value |
|---|---|
| Type | Personal household app (not commercial SaaS); modular, secure, extensible |
| Market | Singapore, SGD, GST 9% (D20) |
| Form | Mobile-first responsive PWA (D6) |
| Current scope | Working single-user app: screens sync to the private `nooki-data` GitHub repo; receipt reading, nightly price checks, barcode lookups and Telegram alerts run as Actions jobs there (see docs/architecture.md) |
| Repo / hosting | Public `nooki-home/Nooki`; GitHub Pages static hosting; household data in the private `nooki-data` GitHub repo, no Supabase (see docs/decisions.md) |

## 2. Vision & core philosophy

Understand what the household buys, what it pays, when to buy again, where prices are better, and what products and appliances it owns. Starts with grocery intelligence; expands to durable goods and asset management.

**Capture once. Understand continuously. Compare intelligently. Buy at the right time.**

Guiding rules:
- Code decides, AI explains: totals reconciliation, auto-approval and buy verdicts are deterministic (D8, D15, D18).
- Never mix what the household paid with what the market shows.
- Every claim is traceable to a source and a timestamp.

## 3. Users & household model

- One or more households per account; a user may belong to several (D16).
- All members have **equal rights**: capture, approve, edit, delete, invite, configure notifications.
- Every financial-record correction is audit-logged: who, when, before, after (D16).
- Household data isolated by database access controls.
- Primary user context: a Singapore household sharing a Telegram group chat (D12).

## 4. Modules

### Module A - Grocery Intelligence
| Capability | Spec (decision) |
|---|---|
| Capture | In-app camera, image upload, PDF upload, manual entry (D14). No Telegram capture: Telegram is alerts only (D28). Email forwarding deferred (see Roadmap) |
| Storage | Original receipt retained in private storage |
| Extraction | Vision LLM (Claude) reads image/PDF into strict JSON schema with per-field confidence, behind a provider abstraction; deterministic code reconciles totals (D8). Fields: retailer, date, receipt no., descriptions, quantities, unit prices, discounts, taxes, totals |
| Data separation | Raw extracted data kept separate from verified product/purchase records |
| Approval | Deterministic auto-approval; otherwise manual review (D15). Model confidence shown, never decides alone |
| Integrity | Duplicate detection and idempotent processing |
| History | Household purchase history and product catalogue |
| Matching | Exact products vs equivalent alternatives, always distinguished |
| Prices | Actual prices paid and observed retailer prices tracked separately |
| Planning | Price history, purchase frequency, replenishment estimates, shopping lists, purchase recommendations (Phase 3) |

**Auto-approval rule (D15):** all must hold: line items + discounts + tax reconcile to printed total within S$0.01; retailer and date present; not a duplicate; every line matched to a known product.

### Module B - Product Purchase Dashboard
- Searchable, sortable; default sort: most frequently purchased.
- Per product: name, brand, category, purchase count, total quantity, last purchased date, lowest/average/highest unit price paid, with retailer and date for each.
- Filters: date range, category, brand, retailer.
- Drill-down: individual purchase records; price history chart.
- Flags frequently purchased products with rising prices.
- Compares current prices with the household's own purchase history.
- Unit prices use one consistent calculation; **pack size and measurement basis always displayed**.

### Module C - Barcode & Product Identification (MVP1)
- Scan EAN, UPC, GTIN.
- Resolve via Open Food Facts plus internal barcode-to-product cache; adapter allows a paid provider later (D9).
- Fallbacks: receipt-based matching, then manual search/creation.
- Multiple barcodes/packaging variants per product.
- Record source and confidence of every identification.
- A barcode is an identifier, not a complete product database; no assumption of catalogue coverage.

### Module D - Price Intelligence & "Should I Buy Now?"
- Two separate histories: (1) household transactions (approved receipts, manual purchases); (2) retailer market history (permitted public scraping, D10).
- Retailers: FairPrice, Sheng Siong, Cold Storage, Giant, RedMart. Each adapter independently switchable.
- Observation fields: product/variant, retailer, price, currency, unit-price basis, timestamp, validity period, channel (online/in-store), promotion and membership conditions, source URL, verification status.
- **Scraping guardrails (D11):** public pages only (no login); honour robots.txt; max 1 request per 3 s per retailer; nightly; only products the household tracks; per-retailer kill switch; terms reviewed per retailer before enabling; **source URL + timestamp shown to the user on every market price**.
- **Buy Now (D18):** verdicts Buy now / Wait for a better price / Buy if needed / Insufficient data. Deterministic scoring in code decides; the LLM only writes the explanation from computed numbers and cannot change the verdict. Inputs: price vs household average/lowest; vs market history; promotion value and validity; unit price; frequency and replenishment need; stock info if available; data freshness and confidence. Every verdict states reasoning and limitations; no guaranteed future prices, no implied exact inventory.

### Module E - Home Appliances & Durable Goods
- First categories: refrigerators, washers/dryers, air conditioners (D17). Later: TVs/monitors, robot vacuums, coffee machines, kitchen appliances.
- Price sources: online via scraper adapters; **in-store manual quote / price-tag entry** (photo to LLM extraction), labelled "in-store, manual" (D17).
- Compare specs, warranty, energy efficiency, ownership cost; track promotions, delivery, installation, bundles; shortlist; Buy Now where sufficient history.
- Purchased appliances saved to the asset register.
- Appliance record: brand/model, specs, price, retailer, date, serial no., warranty provider/expiry, receipt, manual, installation and service records, maintenance reminders.
- Own comparison and lifecycle logic, separate from grocery logic.

### Module F - Household Spending & Home Inventory
- Spending across groceries and durables by category, retailer, period.
- Purchase history, home asset register, warranty and maintenance tracking.
- **Potential savings** (price differences identified) and **realised savings** (require a subsequent verified purchase or other reliable evidence) are always shown separately.

## 5. Data & accuracy principles

1. Original receipts retained.
2. Raw extractions traceable to source file.
3. Verified purchases distinguishable from unapproved extractions.
4. Paid prices and observed market prices never silently mixed.
5. Every market price shows source and timestamp.
6. Historical prices shown only when backed by stored observations.
7. Exact matches distinguished from equivalent alternatives.
8. Recommendations expose reasoning and confidence.
9. Household data isolated via database access controls.
10. Financial-record corrections audit-logged (D16).
11. Numbers come from code; the LLM never invents or alters a figure (D8, D18).

## 6. Design principles & navigation

- Premium minimalist visual language; detail on demand.
- Mobile-first PWA: bottom tab bar on phone, richer layout on desktop (D6).
- 2-3 Home-screen style variants built first; owner picks one before other screens (D7).
- Nav: Home; Groceries; Appliances; Shopping/Comparisons; Insights; Settings & Household.
- Home surfaces: frequent products; items cheaper than usual; replenishment due; recommended purchases; monitored appliance prices; upcoming warranties/maintenance.
- Prototype covers all phases' screens (D5).

## 7. Roadmap

| Phase | Scope |
|---|---|
| **MVP1** Grocery capture & product intelligence | Household and auth; capture (camera, image, PDF, manual); original file storage; vision extraction; auto-approval + review queue; duplicate detection; catalogue and purchase history; barcode scan and resolution; purchase dashboard; audit log |
| **MVP2** Price intelligence | Retailer scraper adapters with guardrails; price observations; household vs market history; unit-price normalisation; exact/alternative comparison; Buy Now; Telegram price-drop notifications |
| **Phase 3** Grocery optimisation | Consumption and replenishment estimates; smart shopping lists; basket optimisation; spending and savings analytics; weekly digest |
| **Phase 4** Appliance intelligence | Appliance catalogue; online price tracking; in-store manual quotes; spec comparison; shortlists; appliance Buy Now |
| **Phase 5** Home asset management | Asset register; receipts/manuals; warranty tracking; maintenance and service history; reminders; asset insights |
| **Later** | Email forwarding capture (moved out of MVP1, D14); WhatsApp notifications (adapter, D12); paid barcode provider (D9) |

Changes vs v1.1: email forwarding moved later (D14). Telegram capture, added by D14, was dropped by D28.

## 8. Resolved decisions

| Former open item | Resolution | Ref |
|---|---|---|
| Final name and domain | Nooki, "Your Home. Your Intelligence." (domain not covered by decisions; still to register) | decisions preamble |
| Barcode provider | Open Food Facts + internal cache; paid provider via adapter later | D9 |
| Retailer data access (SG) | Scrapers on public online stores with guardrails | D10, D11 |
| Appliance timing and first categories | Phase 4; refrigerators, washers/dryers, air conditioners | D17 |
| Offline retailers for appliances | Manual in-store quote/price-tag entry via photo + LLM | D17 |
| Notification channel | Telegram bot (group chat); WhatsApp later via adapter | D12 |
| Notification thresholds | Price drop >=10% below household average unit price on tracked items; warranty expiry 30 days ahead; maintenance due; weekly digest (proposed default) | D13 |
| Extraction approach | Vision LLM to strict JSON; deterministic reconcile | D8 |
| Auto-approval | Deterministic rule only | D15 |
| Member roles | Equal rights; audited corrections | D16 |
| Buy Now logic | Code decides, LLM explains | D18 |

## 9. Success metrics (proposed targets, to be validated)

| Metric | Definition | Target |
|---|---|---|
| Auto-approval rate | Receipts auto-approved by D15 rule / receipts captured | >=60% by end MVP1 |
| Auto-approval error rate | Auto-approved receipts later corrected | <=2% |
| Review time | Median time to clear a receipt in review | <=90 s |
| Capture-to-approved | Median time from capture to approved record | <=2 min auto; <=24 h manual |
| Product match rate | Receipt lines matched to known product | >=90% after 8 weeks |
| Potential savings surfaced | S$ per household per month from comparisons | Tracked; baseline then +target |
| Realised savings | S$ confirmed by later verified purchase | Tracked separately; >=30% of potential acted on |
| Price freshness | Tracked products with observation <=48 h old | >=95% |
| Notification usefulness | Alerts acted on / alerts sent | >=30% |
| Weekly active households | Households with >=1 capture or view per week | All pilot households |

## 10. Out of scope / non-goals

- Production build, real DB, OCR, auth or scraping in the current phase (D1, D2).
- Commercial multi-tenant SaaS, billing, public sign-up.
- Markets other than Singapore; currencies other than SGD (D20).
- Scraping behind login, circumventing robots.txt or rate limits, scraping untracked catalogues (D11).
- Precise inventory tracking or guaranteed price predictions.
- Role hierarchies or approval permissions between members (D16).
- Email forwarding capture and WhatsApp in early phases.
- Automatic purchasing or checkout.

## 11. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Retailer terms or site changes break scrapers | Stale or missing market prices | Per-retailer terms review and kill switch; freshness shown; Buy Now returns Insufficient data when stale |
| OCR/vision errors on receipts | Wrong financial records | Deterministic reconciliation; review queue; audit log |
| Weak barcode coverage for SG products | Unmatched items | Receipt matching and manual creation fallbacks |
| Unit-price comparisons misleading | Bad recommendations | Normalisation with visible pack size and basis |
| Over-trust in AI explanations | Misleading advice | Verdict set by code; explanation from computed numbers only |
| Notification fatigue | Alerts ignored | Thresholds (D13); weekly digest; per-member settings |
| Data privacy (receipts, household data) | Exposure | Private storage, access controls, private repo |
| Scope creep before prototype validated | Delay | Prototype-first (D1, D2, D7) |
| Equal rights allow accidental edits | Bad data | Audit log with before/after, revert |
