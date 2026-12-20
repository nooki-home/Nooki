# TEGO — Decisions log (grilling session, 17 Nov 2026)

TEGO — "Your Home. Your Intelligence." — is the product name for the Home Hub described in
`docs/source/home-hub-requirements-v1.1.md`. These decisions override or resolve that document.

| # | Topic | Decision |
|---|---|---|
| D1 | Current scope | Spec + architecture docs + clickable prototype. No production build yet. |
| D2 | Prototype | Clickable Next.js UI with realistic typed mock data. No real DB, OCR, auth or scraping. |
| D3 | Repo | Repo `Vibe-coder-Milo/TEGO`. Was private; made public by D19/D21 (data stays private). |
| D4 | Docs | One Google Doc per topic in the TEGO Drive folder (Product spec, Functional spec, User journeys, Architecture & data model, Build task plan). |
| D5 | Prototype screens | All phases: MVP1 core, MVP2 price screens, Phase 3 shopping list, Appliances + assets. |
| D6 | Device | Mobile-first responsive PWA (bottom tab nav on phone, richer layout on desktop). |
| D7 | Visual | 2–3 Home-screen style variants built first; owner picks one before other screens. Premium minimalist. |
| D8 | OCR/extraction | Vision LLM (Claude) reads receipt image/PDF directly into a strict JSON schema with per-field confidence, behind a provider abstraction. Deterministic code reconciles totals. |
| D9 | Barcode | Open Food Facts + internal barcode→product cache; fallback to receipt-matching and manual creation; adapter allows a paid provider later. |
| D10 | Retailer market prices | Scrapers on retailers' public online stores (FairPrice, Sheng Siong, Cold Storage, Giant, RedMart). |
| D11 | Scraping guardrails | Public product pages only (no login); honour robots.txt; ≤1 request / 3 s per retailer; nightly; only products the household tracks; each retailer adapter independently switchable off; every observation stored with source URL + timestamp; terms reviewed per retailer before enabling. |
| D12 | Notifications | Telegram bot first (household group chat). Notification adapter so WhatsApp can be added later. |
| D13 | Notification thresholds | (proposed default) price drop ≥10% below household average unit price paid on tracked items; warranty expiry 30 days ahead; maintenance due; weekly digest. |
| D14 | Capture channels | In-app camera, image upload, PDF upload, manual entry; Telegram bot photo/PDF forwarding into review queue. Email forwarding deferred to a later phase. |
| D15 | Auto-approval | Deterministic only: line items + discounts + tax reconcile to printed total within S$0.01; retailer and date present; not a duplicate; every line matched to a known product. Otherwise manual review. Model confidence shown but never decides alone. |
| D16 | Members | One or more households; all members have equal rights. Every financial-record correction is still audit-logged with who/when/before/after. |
| D17 | Appliances | Online prices via scraper adapters + manual in-store quote/price-tag entry (photo → LLM extraction), labelled "in-store, manual". First categories: refrigerators, washers/dryers, air conditioners. |
| D18 | "Should I Buy Now?" | Deterministic, transparent scoring in code decides the verdict (Buy now / Wait / Buy if needed / Insufficient data). LLM only writes the plain-English explanation from computed numbers; it cannot change the verdict. |
| D19 | Hosting | GitHub Pages from the public GitHub repo: static export of the Next.js app, published by a GitHub Actions workflow on push. No Vercel. |
| D20 | Market | Singapore, SGD, GST 9%. |
| D21 | Free-tier architecture | The repo is public, the data is private. Code, docs and the sample-data prototype are public. All household data (receipts, purchases, prices paid, members, appliances, documents) lives only in Supabase behind Supabase Auth and per-household Row Level Security. Secrets (Anthropic API key, Telegram bot token, Supabase service-role key, scraper settings) live only in Supabase secrets and GitHub Actions encrypted secrets; never in the repo or the shipped site. The Supabase anon (public) key ships in the site by design; RLS is what protects data. Scheduled work runs on Supabase pg_cron and/or GitHub Actions schedules (free minutes). Cost target: US$0 for hosting and database on free tiers; the only running cost is Anthropic API usage (roughly US$0.10-2 per month for one household depending on model). |
| D22 | Name | Product renamed from TEGO to Nooki (cosy nook): catchy, easy to remember, clear on app stores in a quick web check. App icon: rounded arch alcove with a glowing periwinkle lamp dot. The GitHub repo keeps its current name until the owner renames it; the Pages base path follows the repo name automatically. |
