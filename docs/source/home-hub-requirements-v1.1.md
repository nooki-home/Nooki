# Home Hub — Product Background & Requirements v1.1 (12 Nov 2026)

Source: TEGO Google Drive folder, `Home_Hub_Product_Background_and_Requirements_v1.1.pdf`. Text transcribed verbatim in substance.

## 1. Product Vision
Build a personal, AI-powered household management and purchasing intelligence platform. The platform helps a household understand what it buys, how much it pays, when it should buy again, where it can find better prices, and what household products and appliances it owns. Begins with grocery intelligence and expands into household purchasing and asset management.

Core philosophy: Capture once. Understand continuously. Compare intelligently. Buy at the right time.

Personal household application, not commercial SaaS. Architecture must still be modular, secure, extensible and maintainable.

## 2. Product Modules

### Module A — Grocery Intelligence
- Capture receipts through camera, image upload, PDF upload, dedicated email forwarding and manual entry.
- Preserve the original receipt file in secure application storage.
- Extract retailer, transaction date, receipt number, product descriptions, quantities, unit prices, discounts, taxes and totals.
- Maintain raw receipt data separately from verified product and purchase records.
- Support automatic approval for high-confidence receipts and manual review for uncertain records.
- Maintain household purchase history and product catalogue.
- Support barcode scanning in MVP 1.
- Match exact products and equivalent alternatives.
- Track actual prices paid and observed retailer prices separately.
- Provide price history, purchase frequency and replenishment estimates.
- Generate shopping lists and purchase recommendations.

### Module B — Product Purchase Dashboard
Searchable, sortable dashboard of products purchased. Default ranking: most frequently purchased first.
- Product name and brand; category; number of purchases; total quantity purchased.
- Last purchased date.
- Lowest / average / highest historical unit price paid.
- Retailer and date associated with relevant price records.
- Filter by date range, category, brand and retailer.
- View individual purchase records and historical prices in a chart.
- Identify frequently purchased products with increasing prices.
- Compare current prices with the household's actual purchase history.
Use consistent unit-price calculations where pack sizes differ. Display pack size and measurement basis to avoid misleading comparisons.

### Module C — Barcode and Product Identification (MVP 1)
- Scan EAN, UPC, GTIN.
- Resolve identifiers through external catalogues or authorised data sources.
- Maintain internal product-to-barcode mapping.
- Cache verified product info to reduce repeated external lookups.
- Support multiple barcodes / packaging variants.
- Manual product search and creation when no reliable match exists.
- Receipt-based matching when barcode unavailable.
- Record source and confidence of product identification.
A barcode is an identifier, not a complete product database. Do not assume every product has a discoverable or globally consistent catalogue entry.

### Module D — Price Intelligence and "Should I Buy Now?"
Two separate price histories: (1) household transaction history — prices actually paid, from approved receipts and manual purchase records; (2) retailer market history — observed prices, promotions and availability from permitted retailer data access.
Fields: product and variant; retailer; price and currency; unit-price basis; observation timestamp and validity period; online or in-store channel; promotion and membership conditions; source and verification status.
Initial Singapore retailers: FairPrice, Sheng Siong, Cold Storage, Giant, RedMart.
"Should I Buy Now?" considers: current price vs household average and lowest paid; current vs market history; promotion value and validity; unit-price comparison; purchase frequency and estimated replenishment need; existing stock info if available; data freshness and confidence.
Outputs: Buy now / Wait for a better price / Buy if needed / Insufficient data.
Every recommendation must explain its reasoning and identify limitations. Do not imply precise inventory or guaranteed future prices without evidence.

### Module E — Home Appliances and Durable Goods
Separate module for one-off/infrequent purchases. Initial categories may include refrigerators, washers and dryers, air conditioners, TVs and monitors, robot vacuums, coffee machines, kitchen appliances.
- Capture or search products and models; compare prices across retailers; track current and historical prices; save shortlisted products.
- Compare specifications, warranty, energy efficiency and ownership costs.
- Track promotions, delivery, installation and bundled items.
- "Should I buy now?" where sufficient price history exists.
- Save purchased appliances into a household asset register.
Appliance records: brand and model; specifications; purchase price and retailer; purchase date; serial number; warranty provider and expiry; original receipt; product manual; installation and servicing records; maintenance reminders.
Own comparison and lifecycle logic — not just another grocery category.

### Module F — Household Spending and Home Inventory
- Spending across groceries and durable goods; by category, retailer, time period.
- Household purchase history; actual and potential savings; home asset register; warranty and maintenance tracking.
Clearly distinguish potential savings from realised savings. Realised savings require a subsequent verified purchase or other reliable evidence.

## 3. Shared Platform Architecture
Common foundations: household and member management; authentication and household data isolation; product catalogue and variants; retailer catalogue; price observations and history; receipt and document storage; purchase records; notifications; recommendation engine; analytics and audit logs.
Separate business logic for recurring consumables and durable assets. Modular monolith, no unnecessary microservices.
Tech baseline: Next.js, React, TypeScript; Tailwind + reusable components; Supabase PostgreSQL, Auth, private Storage; OCR and AI provider abstraction; background processing and scheduled jobs; Vercel hosting and GitHub.

## 4. MVP Priorities
- MVP 1 — Grocery Capture and Product Intelligence: household and auth; receipt capture and original file storage; OCR and structured extraction; validation and review workflow; duplicate detection and idempotent processing; product catalogue and purchase history; barcode scanning and product resolution; product purchase dashboard (frequency ranking, lowest/avg/highest paid).
- MVP 2 — Price Intelligence: retailer data adapters; price observation storage; household and market price history; unit-price normalisation; exact and alternative comparisons; "Should I Buy Now?"; price-drop notifications.
- Phase 3 — Grocery Optimisation: consumption estimates and replenishment; smart shopping lists; basket optimisation; spending and savings analytics.
- Phase 4 — Appliance Intelligence: appliance catalogue; retailer price comparison; historical price tracking; spec comparison; shortlisting and recommendations.
- Phase 5 — Home Asset Management: appliance register; receipts and manuals; warranty tracking; maintenance and service history; reminders and asset insights.

## 5. Data and Accuracy Principles
- Original receipts retained.
- Raw extracted data traceable to source.
- Verified purchases distinguishable from unapproved extraction results.
- Actual transaction prices and observed retailer prices never silently mixed.
- Every market price has a source and timestamp.
- Historical prices only presented when supported by stored observations.
- Product matches distinguish exact matches from equivalent alternatives.
- Recommendations expose reasoning and confidence.
- Household records isolated through database access controls.
- Corrections to financial records auditable.

## 6. Product Design Principles
Premium minimalist visual language with detailed analytics available when needed.
Primary navigation: Home; Groceries; Appliances; Shopping / Comparisons; Insights; Settings and Household.
Home dashboard surfaces actionable information: products frequently purchased; products currently cheaper than usual; items likely due for replenishment; recommended purchases; appliance prices being monitored; upcoming warranties and maintenance.

## 7. Outstanding Product Decisions (now resolved — see docs/decisions.md)
Final name and domain; barcode provider; retailer data access per SG retailer; appliance timing and first categories; offline retailers for appliances; notification channels and thresholds.
