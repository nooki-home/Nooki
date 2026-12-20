# Nooki Architecture & Data Model v1.0

*Your Home. Your Intelligence.*

Status: target design for the production build (the current deliverable is a mock-data prototype, D1/D2). Date: 17 Nov 2026.
Inputs: `docs/source/home-hub-requirements-v1.1.md`; binding decisions `docs/decisions.md` (D1-D21 win where they differ).
Companion: `docs/domain-types.ts` (camelCase TypeScript mirror of this model, used by the prototype).

Ground rules carried into every section:

| Rule | Where enforced |
|---|---|
| Code decides, LLM explains (D8, D15, D18) | Reconciliation, auto-approval, buy verdict are pure functions; LLM output never written to a decision column |
| Paid prices and market prices never mixed | Separate tables (`purchase_line` vs `price_observation`); no view or query unions them without a `price_kind` label |
| Every market price has source + URL + timestamp | `NOT NULL` + `CHECK` on `price_observation` |
| Raw extraction separate from verified records | `extraction_run` / `extracted_line` immutable; `purchase*` only written on approval |
| Household isolation | Postgres RLS on every household-owned table; private Storage bucket |
| Financial corrections auditable (D16) | Trigger-written, append-only `audit_log` |

---

## 1. System overview

| Concern | Choice | Why |
|---|---|---|
| App | Static PWA: Next.js (App Router) with `output: 'export'`, TypeScript, client components; talks to Supabase directly via `supabase-js` (Auth, PostgREST under RLS, Storage with signed URLs). No Next.js server, Server Actions or API routes | Free static hosting; D19, D21 |
| Server-side code | Supabase Edge Functions (Deno, TypeScript), one folder per function in `supabase/functions/<name>/index.ts`; used for everything that needs a secret or runs server-side (list in 1.2). Pure business logic is shared with the web app via a runtime-neutral core package (section 2) | Secrets never reach the browser; one language |
| UI | Tailwind + own component library; mobile-first PWA (D6) | |
| DB / Auth / Files | Supabase Postgres 16, Supabase Auth (email magic link + passkey), private Storage | Requirements baseline; RLS gives isolation in the DB, not in app code |
| Hosting | **GitHub Pages** from the public repo, published by `.github/workflows/pages.yml` on push (D19); Supabase free-plan project in `ap-southeast-1` (Singapore) | US$0 hosting; data residency close to users; latency |
| Background work | **Postgres job queue table (`job`) + `pg_cron`**. `pg_cron` enqueues scheduled work and every minute calls `pg_net.http_post` to the `jobs-drain` Edge Function (shared-secret header, secret in Supabase secrets). Edge Functions that enqueue user-triggered work also invoke `jobs-drain` directly so jobs start in seconds. Worker claims with `FOR UPDATE SKIP LOCKED` and runs within the Edge Function wall-clock limit (verify current limit; design for short batches and re-queue the rest) | Retries, backoff, dead-lettering and idempotency live in SQL and are inspectable; no extra vendor (Inngest/QStash) for a single household; per-retailer rate limiting needs a DB-held clock anyway |
| LLM | Anthropic Claude via `@anthropic-ai/sdk` (called from Edge Functions only), behind `ExtractionProvider` / `Explainer`. Default model `claude-opus-5-5` (configurable per task in `app_config`) with structured outputs (`output_config.format` JSON schema) | D8; strict schema |
| Barcode | Open Food Facts API + internal cache (D9) | |
| Notifications | Telegram Bot API (webhook mode, received by an Edge Function) behind `Notifier` (D12) | |
| Scraping | `fetch` + `cheerio`/JSON-LD parsing per retailer adapter, run by the `scraper-run` Edge Function (or a scheduled GitHub Actions job that calls it); no headless browser by default; per-store settings live in the `scraper_adapter` config table | Cheap, free tiers; an adapter that needs a headless browser runs in GitHub Actions instead (separate decision) |
| Cost | Hosting and DB US$0 on free tiers; only running cost is Anthropic API usage (section 12) | D21 |

### 1.1 Component diagram

```mermaid
flowchart LR
  subgraph Clients
    PWA[Nooki static PWA<br/>GitHub Pages, Next.js export]
    TG[Telegram household group]
  end

  subgraph GH["GitHub (public repo)"]
    PAGES[GitHub Pages<br/>static files only]
    GHA[GitHub Actions<br/>pages deploy, CI, backup,<br/>optional scrape schedule]
  end

  subgraph Supabase["Supabase free plan (ap-southeast-1)"]
    AUTH[Auth]
    PG[(Postgres + RLS<br/>PostgREST)]
    ST[(Private Storage<br/>household-docs, signed URLs)]
    CRON[pg_cron + pg_net]
    subgraph EF["Edge Functions (Deno, TypeScript)"]
      INGEST[receipt-ingest<br/>extract, reconcile, auto-approve]
      TGW[telegram-webhook]
      DRAIN[jobs-drain worker]
      BUY[buy-now-explain]
      NOTIFY[notify-sender]
      SCRAPE[scraper-run]
      BARCODE[barcode-lookup proxy + cache]
    end
    CORE[[core: pure TS modules<br/>reconcile, buy-now, units, money]]
  end

  subgraph External
    CLAUDE[Anthropic Claude API]
    OFF[Open Food Facts]
    RET[Retailer public web stores<br/>FairPrice, Sheng Siong, Cold Storage, Giant, RedMart]
    TGAPI[Telegram Bot API]
  end

  PAGES --> PWA
  GHA -- publish --> PAGES
  PWA -- supabase-js, anon key --> AUTH & PG & ST
  PWA -- invoke with user JWT --> INGEST & BUY & BARCODE
  TG --> TGAPI --> TGW
  TGW & INGEST & BUY & NOTIFY & SCRAPE & BARCODE --> PG & ST
  CRON -- enqueue + POST every 1 min --> DRAIN
  DRAIN --> INGEST & NOTIFY & SCRAPE
  GHA -. optional scheduled call .-> SCRAPE
  INGEST & BUY --> CLAUDE
  BARCODE --> OFF
  SCRAPE --> RET
  NOTIFY & TGW --> TGAPI
  INGEST & BUY -. import .-> CORE
  PWA -. import .-> CORE
```

### 1.2 Edge Functions

| Function | Purpose | Caller | Secrets used |
|---|---|---|---|
| `receipt-ingest` | Issue signed upload URL, confirm upload, Claude vision extraction, deterministic reconciliation, matching, D15 auto-approve | PWA (user JWT), `jobs-drain` | `ANTHROPIC_API_KEY`, service role |
| `telegram-webhook` | Receipt photos/PDFs in; verify webhook secret and sender; enqueue `tg_fetch` | Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, service role |
| `jobs-drain` | Claim and run queued jobs | `pg_cron` via `pg_net` | `JOBS_DRAIN_SECRET`, service role |
| `buy-now-explain` | Run engine (shared core), call Claude only to write the explanation | PWA (user JWT) | `ANTHROPIC_API_KEY` |
| `notify-sender` | Telegram alerts and digests behind `Notifier` | `jobs-drain` | `TELEGRAM_BOT_TOKEN` |
| `scraper-run` | Scrape batches per adapter within rate limits | `jobs-drain`, optional GitHub Actions schedule | service role |
| `barcode-lookup` | Open Food Facts proxy with `barcode_lookup_cache` | PWA (user JWT) | service role |

Functions called by the PWA verify the user JWT and act under the caller's identity where possible; the service-role key is used only where a write is intentionally outside client RLS.

---

## 2. Module boundaries and folder layout

| Layer | Owns | May depend on |
|---|---|---|
| `platform` | household/members/invites, catalogue (product, barcode, equivalence, category), retailers, documents & storage, purchases (verified), price observations & promotions, notifications, recommendation persistence, savings ledger, audit, jobs, config | `lib`, `adapters` |
| `consumables` | receipt ingest/extraction/reconciliation/approval, receipt-line → product matching, grocery dashboard queries, replenishment, grocery buy-now scoring, shopping list | `platform`, `lib`, `adapters` |
| `durables` | appliance catalogue specs, listings + offer extras, shortlists, appliance buy-now scoring, asset register, warranties, service records, reminders | `platform`, `lib`, `adapters` |
| `adapters` | external I/O implementations only (no business rules) | `lib` |

Rules: `consumables` and `durables` never import each other; modules expose only `index.ts` (public API); enforced with ESLint `no-restricted-imports` + `dependency-cruiser` in CI. All DB access goes through module repositories (`*.repo.ts`); Edge Function handlers and client code call module services only. Modules split into a runtime-neutral core (pure TS, no Node/Deno/DOM APIs, no I/O) and thin I/O wrappers, so reconciliation and the Buy Now engines run unchanged in the browser and in Edge Functions.

```
/
├─ src/
│  ├─ app/                         # static-export routes only (thin, client-side data via supabase-js)
│  │  └─ (app)/home|groceries|appliances|shop|insights|settings/...
│  ├─ core/                        # runtime-neutral pure TS, imported by web app AND Edge Functions
│  │  ├─ consumables/{reconcile,matching-rules,buy-now,replenishment}/
│  │  ├─ durables/buy-now/
│  │  └─ lib/{money,units,dates,zod,errors}/
│  ├─ modules/                     # client-side module code (repos via supabase-js, services, UI hooks)
│  │  ├─ platform/{household,catalogue,retailers,documents,purchases,prices,
│  │  │            notifications,recommendations,savings,audit,jobs,config}/
│  │  ├─ consumables/{receipts,matching,dashboard,replenishment,buy-now,shopping-list}/
│  │  └─ durables/{appliances,shortlist,buy-now,assets,reminders}/
│  ├─ adapters/                    # browser-safe contracts only; secret-bearing adapters live in functions
│  │  └─ contracts.ts              # interfaces in §6
│  ├─ lib/{db,logger}/
│  └─ components/                  # design system
├─ supabase/
│  ├─ functions/<name>/index.ts    # Edge Functions (1.2); import ../../src/core via import map
│  ├─ functions/_shared/adapters/{extraction/claude,barcode/open-food-facts,
│  │                               retailers/{fairprice,sheng-siong,cold-storage,giant,redmart},
│  │                               notifier/telegram}.ts
│  ├─ migrations/*.sql, seed.sql, tests/*.sql    # pgTAP RLS tests
│  └─ config.toml
├─ .github/workflows/{ci,pages,backup,scrape}.yml
├─ tests/{unit,integration,e2e,fixtures/receipts}/
└─ docs/
```

Each module folder: `index.ts` (public API), `service.ts`, `repo.ts`, `schema.ts` (zod), `*.test.ts`, `jobs.ts` (job handlers registered with platform/jobs and run by `jobs-drain`). Pure rules live in `src/core`; a boundary lint rule forbids `src/core` importing anything outside `src/core`.

---

## 3. Postgres schema

Conventions: `uuid` PKs (`gen_random_uuid()`), `timestamptz` everywhere (UI renders `Asia/Singapore`), money `numeric(12,2)` in SGD, unit prices `numeric(14,6)`, enums as Postgres `enum` types, `created_at timestamptz not null default now()`, `updated_at` maintained by trigger. Every household-owned table carries `household_id` (denormalised onto child rows for RLS and indexing). Soft delete (`deleted_at`) only on financial records; everything else hard deletes.

### 3.1 Enums

| Enum | Values |
|---|---|
| `product_domain` | `grocery`, `household_supply`, `appliance` |
| `base_unit` | `g`, `ml`, `unit` |
| `pack_unit` | `g`, `kg`, `ml`, `l`, `unit` |
| `barcode_symbology` | `ean13`, `ean8`, `upca`, `upce`, `gtin14` |
| `ident_source` | `barcode_off`, `barcode_cache`, `barcode_paid`, `receipt_alias`, `receipt_fuzzy`, `llm_suggested`, `manual`, `scraper_listing` |
| `match_type` | `exact`, `equivalent` |
| `capture_channel` | `app_camera`, `app_upload_image`, `app_upload_pdf`, `telegram`, `manual_entry` |
| `receipt_status` | `processing`, `needs_review`, `auto_approved`, `approved`, `rejected`, `duplicate` |
| `extraction_status` | `queued`, `running`, `succeeded`, `schema_invalid`, `refused`, `failed` |
| `price_channel` | `online`, `in_store` |
| `observation_source` | `scraper`, `manual_in_store`, `manual_online` |
| `validation_status` | `valid`, `quarantined`, `rejected` |
| `availability` | `in_stock`, `low_stock`, `out_of_stock`, `unknown` |
| `promo_type` | `price_cut`, `percent_off`, `multi_buy`, `bundle`, `member_price`, `gift_with_purchase` |
| `verdict` | `buy_now`, `wait`, `buy_if_needed`, `insufficient_data` |
| `confidence_level` | `high`, `medium`, `low`, `none` |
| `job_status` | `queued`, `running`, `succeeded`, `failed`, `dead` |
| `notif_channel_kind` | `telegram`, `whatsapp`, `email` |
| `delivery_status` | `pending`, `sent`, `failed`, `suppressed` |
| `audit_action` | `insert`, `update`, `delete`, `approve`, `reject`, `restore`, `merge` |

### 3.2 Household & members

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `household` | `id uuid`, `name text not null`, `currency char(3) default 'SGD'`, `timezone text default 'Asia/Singapore'`, `gst_rate numeric(5,4) default 0.09`, `membership_programs text[] default '{}'` (e.g. `{'fairprice_linkpoints'}`), `created_at` | PK `id`; `CHECK (currency='SGD')` (D20) |
| `member` | `household_id uuid`, `user_id uuid → auth.users`, `display_name text not null`, `telegram_user_id bigint null`, `status text check in ('active','left')`, `joined_at` | PK `(household_id,user_id)`; UNIQUE `(household_id, telegram_user_id)`; idx `user_id`. **No role column - equal rights (D16)** |
| `household_invite` | `id`, `household_id`, `email citext`, `token_hash bytea not null`, `invited_by uuid`, `expires_at`, `accepted_at null`, `accepted_by null` | PK `id`; UNIQUE `token_hash`; idx `(household_id)` |

### 3.3 Reference catalogue (shared across households)

Product facts and public market prices contain no household data, so they are shared reference data: readable by any authenticated user, written only by server code (service role) after validation.

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `retailer` | `id`, `slug text`, `name`, `website text`, `sells_grocery bool`, `sells_appliance bool`, `logo_path text` | PK; UNIQUE `slug` |
| `category` | `id`, `parent_id null → category`, `slug`, `name`, `domain product_domain`, `perishable bool default false`, `default_base_unit base_unit` | PK; UNIQUE `slug`; idx `parent_id` |
| `equivalence_group` | `id`, `name text` (e.g. "Fresh milk, full cream"), `category_id`, `base_unit base_unit not null`, `created_by_household_id null`, `created_at` | PK; all members of a group must share `base_unit` (trigger) |
| `product` | `id`, `domain product_domain`, `category_id`, `brand text`, `name text not null`, `variant_label text` (e.g. "Full cream"), `model_number text null` (appliances), `pack_quantity numeric(12,3) not null`, `pack_unit pack_unit not null`, `pack_count int not null default 1`, `base_unit base_unit not null`, `base_quantity numeric(14,3) GENERATED ALWAYS AS (pack_quantity * CASE pack_unit WHEN 'kg' THEN 1000 WHEN 'l' THEN 1000 ELSE 1 END * pack_count) STORED`, `is_variable_weight bool default false` (loose produce priced per kg), `equivalence_group_id null`, `image_path null`, `ident_source ident_source not null`, `ident_confidence numeric(4,3) not null`, `created_by_household_id null`, `merged_into_product_id null`, `created_at`, `updated_at` | PK; `CHECK (pack_quantity>0 AND pack_count>0)`; `CHECK ident_confidence between 0 and 1`; `CHECK` unit compatibility (`base_unit='g'` ⇔ `pack_unit in ('g','kg')`, `ml` ⇔ `ml,l`, `unit` ⇔ `unit`); UNIQUE `(brand, model_number)` where `domain='appliance'`; idx `equivalence_group_id`, `category_id`; trigram GIN on `brand||' '||name` |
| `product_barcode` | `barcode text`, `product_id`, `symbology barcode_symbology`, `packaging_note text null` (e.g. "CNY pack"), `source ident_source not null`, `confidence numeric(4,3) not null`, `verified_by uuid null`, `verified_at null`, `created_at` | PK `barcode` (normalised to GTIN-14, check digit validated in app + `CHECK (barcode ~ '^[0-9]{14}$')`); idx `product_id`. Many barcodes → one product |
| `barcode_lookup_cache` | `barcode text`, `provider text`, `outcome text check in ('found','not_found','error')`, `payload jsonb`, `fetched_at`, `expires_at` | PK `(barcode, provider)`; idx `expires_at` |
| `appliance_spec` | `product_id`, `spec jsonb not null` (zod-validated per category: capacity_l, kg, btu, energy_ticks 1-5 (NEA), annual_kwh, water_ticks, dimensions_mm, noise_db...), `energy_ticks smallint null`, `annual_kwh numeric null`, `standard_warranty_months int null`, `spec_source_url text`, `updated_at` | PK `product_id`; `CHECK energy_ticks between 1 and 5` |

### 3.4 Documents & receipts (raw / working layer)

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `document` | `id`, `household_id`, `kind text check in ('receipt','price_tag','manual','warranty_card','invoice','service_report','photo')`, `storage_path text not null` (`{household_id}/{document_id}.{ext}`), `mime_type text`, `byte_size int`, `sha256 bytea not null`, `capture_channel capture_channel`, `uploaded_by uuid null` (null for system), `telegram_message_ref text null`, `created_at` | PK; UNIQUE `(household_id, sha256)` - exact-file dedupe; `CHECK byte_size <= 20971520`; `CHECK mime_type in ('image/jpeg','image/png','image/webp','image/heic','application/pdf')` |
| `receipt` | `id`, `household_id`, `document_id null` (null = manual entry), `status receipt_status not null default 'processing'`, `retailer_id null`, `retailer_name_raw text null`, `store_label text null`, `purchased_at timestamptz null`, `receipt_number text null`, `printed_total numeric(12,2) null`, `gst_mode text check in ('inclusive','exclusive','absent')`, `gst_amount numeric(12,2) null`, `rounding_adjustment numeric(12,2) default 0`, `duplicate_of_receipt_id null`, `approval_checks jsonb null` (per-rule pass/fail, §5.1.5), `latest_extraction_run_id null`, `approved_by uuid null`, `approved_at null`, `rejected_reason text null`, `version int not null default 1`, `created_by uuid null`, `created_at`, `updated_at` | PK; UNIQUE `document_id`; **partial UNIQUE `(household_id, retailer_id, receipt_number, (purchased_at::date))` WHERE `status in ('auto_approved','approved')` AND `receipt_number is not null`**; idx `(household_id, status, created_at desc)`; `CHECK (status<>'duplicate' OR duplicate_of_receipt_id IS NOT NULL)` |
| `extraction_run` | `id`, `receipt_id`, `household_id`, `provider text`, `model text`, `prompt_version text`, `schema_version text`, `status extraction_status`, `raw_response jsonb null` (verbatim model JSON), `parsed jsonb null` (schema-validated), `input_tokens int`, `output_tokens int`, `cost_usd numeric(10,6)`, `error text null`, `started_at`, `finished_at` | PK; idx `(receipt_id, started_at desc)`; **immutable after `finished_at` set** (trigger raises on UPDATE) |
| `extracted_line` | `id`, `extraction_run_id`, `receipt_id`, `household_id`, `line_no int`, `raw_text text`, `description text`, `barcode text null`, `quantity numeric(12,3) null`, `quantity_unit text null` (`each`/`kg`/`g`), `unit_price numeric(12,4) null`, `line_amount numeric(12,2) null`, `discounts jsonb` (array of {label, amount}), `is_non_product bool` (bag charge, deposit), `field_confidence jsonb not null` | PK; UNIQUE `(extraction_run_id, line_no)`; **immutable** (trigger) |
| `review_line` | `id`, `receipt_id`, `household_id`, `extracted_line_id null` (null = added by reviewer), `line_no int`, `kind text check in ('product','fee','deposit','other')`, `description text`, `quantity numeric(12,3) not null`, `quantity_unit text`, `unit_price numeric(12,4)`, `line_discount numeric(12,2) default 0`, `line_total numeric(12,2) not null` (net, after line discounts), `product_id null`, `match_type match_type null`, `match_source ident_source null`, `match_confidence numeric(4,3) null`, `edited_by uuid null`, `edited_at null` | PK; UNIQUE `(receipt_id, line_no)`; `CHECK (kind<>'product' OR product_id IS NULL OR match_type IS NOT NULL)`; idx `product_id` |
| `receipt_adjustment` | `id`, `receipt_id`, `household_id`, `kind text check in ('receipt_discount','voucher_discount','service_charge','rounding')`, `label text`, `amount numeric(12,2)` (negative = reduces total), `source text check in ('extracted','reviewer')` | PK; idx `receipt_id`. Tenders (cash, NETS, CDC vouchers, LinkPoints redemption) are **not** adjustments; stored only in `extraction_run.parsed` |
| `product_alias` | `id`, `household_id`, `retailer_id`, `normalised_text text` (upper, whitespace-collapsed, digits kept), `product_id`, `match_type match_type`, `source ident_source`, `confidence numeric(4,3)`, `created_by uuid`, `created_at`, `last_used_at` | PK; UNIQUE `(household_id, retailer_id, normalised_text)`; trigram GIN on `normalised_text` |

### 3.5 Verified purchases (paid prices only)

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `purchase` | `id`, `household_id`, `receipt_id null` (null = manual purchase record), `source text check in ('receipt','manual')`, `retailer_id not null`, `channel price_channel`, `purchased_at timestamptz not null`, `subtotal numeric(12,2)`, `adjustments_total numeric(12,2)`, `gst_amount numeric(12,2)`, `total numeric(12,2) not null`, `approved_via text check in ('auto','member')`, `approved_by uuid null`, `version int default 1`, `deleted_at null`, `created_at`, `updated_at` | PK; UNIQUE `receipt_id`; idx `(household_id, purchased_at desc)`, `(household_id, retailer_id)`; `CHECK (source='manual' OR receipt_id IS NOT NULL)` |
| `purchase_line` | `id`, `purchase_id`, `household_id`, `line_no`, `kind text check in ('product','fee','deposit','other')`, `product_id null`, `description text`, `match_type match_type null`, `ident_source ident_source null`, `ident_confidence numeric(4,3) null`, `quantity numeric(12,3) not null` (packs, or kg for variable weight), `base_quantity numeric(14,3) null` (computed by `lib/units.normalise()` at write), `unit_price_paid numeric(12,4)`, `line_discount numeric(12,2) default 0`, `allocated_adjustment numeric(12,2) default 0` (pro-rata share of receipt-level discounts), `line_total_paid numeric(12,2) not null`, `unit_price_per_base numeric(14,6) GENERATED ALWAYS AS ((line_total_paid + allocated_adjustment) / NULLIF(base_quantity,0)) STORED`, `deleted_at null` | PK; UNIQUE `(purchase_id,line_no)`; `CHECK (kind<>'product' OR (product_id IS NOT NULL AND match_type IS NOT NULL AND ident_source IS NOT NULL AND base_quantity > 0))`; idx `(household_id, product_id, purchase_id)`; idx `(product_id)` |

`v_paid_price` (view, `security_invoker`): purchase_line ⨝ purchase, adds `price_kind='paid'`, excludes `deleted_at`. Used by dashboard and engine. Unit price display: per 100 g / 100 ml / 1 unit (`lib/units.displayBasis`).

### 3.6 Market prices (observed prices only)

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `retailer_listing` | `id`, `retailer_id`, `product_id null`, `retailer_sku text`, `url text not null`, `title_raw text`, `pack_text_raw text`, `match_type match_type null`, `match_source ident_source null`, `match_confidence numeric(4,3) null`, `match_verified_by uuid null`, `active bool default true`, `first_seen_at`, `last_seen_at` | PK; UNIQUE `(retailer_id, retailer_sku)`; idx `product_id`; `CHECK url ~ '^https://'` |
| `price_observation` | `id`, `retailer_id not null`, `product_id not null`, `retailer_listing_id null`, `household_id null` (non-null only for manual captures; public scrapes are null), `source observation_source not null`, `source_adapter text null` (`fairprice@1.3.0`), `source_url text not null`, `source_document_id null` (price-tag photo), `observed_at timestamptz not null`, `valid_from null`, `valid_to null`, `channel price_channel not null`, `currency char(3) default 'SGD'`, `shelf_price numeric(12,2) not null`, `effective_price numeric(12,2) not null` (after unconditional promo), `promotion_id null`, `membership_required bool default false`, `membership_program text null`, `availability availability default 'unknown'`, `base_quantity numeric(14,3) not null`, `unit_price_per_base numeric(14,6) GENERATED ALWAYS AS (effective_price / base_quantity) STORED`, `match_type match_type not null`, `validation_status validation_status not null`, `validation_flags text[] default '{}'`, `scrape_run_id null`, `raw_excerpt jsonb null` (≤4 KB of parsed fields, not HTML), `created_at` | PK; `CHECK source_url ~ '^(https://|tego://documents/)'` (manual in-store uses internal document URI); `CHECK (source='scraper') = (household_id IS NULL)`; `CHECK (source<>'manual_in_store' OR (channel='in_store' AND source_document_id IS NOT NULL AND source_url LIKE 'tego://documents/%'))`; `CHECK effective_price > 0 AND effective_price <= shelf_price`; UNIQUE `(retailer_listing_id, observed_at::date)` WHERE source='scraper' (one per listing per day - idempotent re-runs); idx `(product_id, observed_at desc) WHERE validation_status='valid'`; idx `(retailer_id, product_id, observed_at desc)`; BRIN on `observed_at` |
| `promotion` | `id`, `retailer_id`, `retailer_listing_id null`, `product_id null`, `type promo_type`, `description_raw text not null`, `min_qty int null`, `promo_price numeric(12,2) null`, `percent_off numeric(5,2) null`, `membership_program text null`, `valid_from null`, `valid_to null`, `source_url text not null`, `observed_at not null`, `scrape_run_id null` | PK; idx `(product_id, valid_to)` |
| `appliance_offer` | `price_observation_id`, `delivery_fee numeric(12,2) null`, `installation_fee numeric(12,2) null`, `disposal_fee numeric(12,2) null`, `bundled_items text[] default '{}'`, `warranty_months_offered int null`, `extended_warranty_price numeric(12,2) null`, `landed_price numeric(12,2) not null` (= `effective_price + coalesce(delivery_fee,0) + coalesce(installation_fee,0)`, written by the insert function in the same transaction; a generated column cannot read `price_observation`) | PK `price_observation_id` |
| `tracked_product` | `household_id`, `product_id`, `include_equivalents bool default false`, `alert_drop_pct numeric(5,2) default 10` (D13), `created_by`, `created_at` | PK `(household_id, product_id)`; drives scrape scope (D11) |
| `scraper_adapter` | `retailer_id`, `adapter_key text`, `adapter_version text`, `enabled bool not null default false`, `terms_reviewed_at null`, `terms_reviewed_by uuid null`, `terms_url text null`, `terms_notes text null`, `robots_checked_at null`, `robots_txt_sha256 bytea null`, `min_interval_ms int not null default 3000`, `run_window text default '01:00-05:00'` (SGT), `max_listings_per_run int default 500`, `user_agent text not null`, `consecutive_failures int default 0`, `circuit_open_until null`, `disabled_reason text null`, `updated_at` | PK `retailer_id`; **`CHECK (NOT enabled OR terms_reviewed_at IS NOT NULL)`**; **`CHECK (min_interval_ms >= 3000)`** (D11) |
| `retailer_rate_limit` | `retailer_id`, `next_allowed_at timestamptz` | PK; slot reserved by `UPDATE … SET next_allowed_at = greatest(now(), next_allowed_at) + min_interval RETURNING` |
| `scrape_run` | `id`, `retailer_id`, `adapter_version`, `started_at`, `finished_at null`, `status text`, `listings_requested int`, `fetched int`, `obs_valid int`, `obs_quarantined int`, `obs_rejected int`, `http_errors int`, `blocked_by_robots int`, `notes text` | PK; idx `(retailer_id, started_at desc)` |

### 3.7 Durables: shortlists and asset register

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `shortlist` | `id`, `household_id`, `name`, `category_id`, `urgency text check in ('replace_broken','planned','browsing')`, `budget_max numeric(12,2) null`, `status text check in ('open','decided','abandoned')`, `decided_product_id null`, `created_by`, `created_at` | PK; idx `household_id` |
| `shortlist_item` | `shortlist_id`, `product_id`, `household_id`, `notes text`, `rank smallint`, `added_by`, `added_at` | PK `(shortlist_id, product_id)` |
| `asset` | `id`, `household_id`, `product_id null`, `category_id`, `brand`, `model_number`, `nickname`, `room text`, `serial_number text null`, `purchase_line_id null`, `purchase_price numeric(12,2) null`, `retailer_id null`, `purchased_on date null`, `installed_on date null`, `status text check in ('active','disposed','sold')`, `disposed_on null`, `notes`, `deleted_at null`, `created_at`, `updated_at` | PK; UNIQUE `(household_id, brand, serial_number)` WHERE serial not null; idx `(household_id, status)` |
| `warranty` | `id`, `asset_id`, `household_id`, `kind text check in ('manufacturer','extended','retailer')`, `provider text`, `starts_on date`, `ends_on date not null`, `coverage text`, `claim_contact text`, `document_id null` | PK; idx `(household_id, ends_on)`; `CHECK ends_on >= starts_on` |
| `asset_document` | `asset_id`, `document_id`, `household_id`, `role text check in ('receipt','manual','warranty_card','installation','service_report','photo')` | PK `(asset_id, document_id)` |
| `service_record` | `id`, `asset_id`, `household_id`, `service_type text check in ('installation','maintenance','repair','inspection')`, `performed_on date`, `provider text`, `cost numeric(12,2) null`, `description text`, `document_id null`, `created_by`, `deleted_at null` | PK; idx `(asset_id, performed_on desc)` |
| `reminder` | `id`, `household_id`, `asset_id null`, `kind text check in ('warranty_expiry','maintenance','custom')`, `title`, `interval_months int null`, `due_on date not null`, `lead_days int default 30` (D13 warranty 30 d), `last_completed_on null`, `active bool`, `last_notified_for date null` | PK; idx `(household_id, active, due_on)`; `last_notified_for` makes notification idempotent per due date |

### 3.8 Planning, recommendations, savings

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `shopping_list_item` | `id`, `household_id`, `product_id null`, `equivalence_group_id null`, `free_text null`, `quantity numeric(12,3) default 1`, `status text check in ('open','bought','removed')`, `source text check in ('manual','replenishment','recommendation','telegram')`, `recommendation_id null`, `added_by null`, `created_at`, `done_at null`, `purchase_line_id null` | PK; `CHECK num_nonnulls(product_id, equivalence_group_id, free_text) >= 1`; idx `(household_id, status)`; partial UNIQUE `(household_id, product_id)` WHERE status='open' |
| `replenishment_estimate` | `household_id`, `product_id` (or group anchor), `computed_at`, `method text check in ('quantity_rate','median_interval')`, `n_purchases int`, `n_intervals_used int`, `median_interval_days numeric`, `iqr_days numeric`, `last_purchased_at`, `next_due_on date null`, `window_start date null`, `window_end date null`, `status text check in ('due','soon','not_due','insufficient')`, `confidence confidence_level` | PK `(household_id, product_id)` (upsert nightly) |
| `recommendation` | `id`, `household_id`, `product_id`, `variant text check in ('grocery','appliance')`, `engine_version text`, `input_hash bytea`, `verdict verdict`, `confidence confidence_level`, `facts jsonb not null`, `reasons jsonb not null` (array of {code, params}), `limitations jsonb not null`, `explanation text null`, `explanation_model text null`, `explanation_valid bool null`, `computed_at`, `expires_at` | PK; UNIQUE `(household_id, product_id, engine_version, input_hash)`; idx `(household_id, computed_at desc)` |
| `savings_entry` | `id`, `household_id`, `kind text check in ('potential','realised')`, `product_id`, `recommendation_id null`, `price_observation_id null`, `purchase_line_id null`, `baseline_unit_price numeric(14,6)`, `compare_unit_price numeric(14,6)`, `base_quantity numeric(14,3)`, `amount numeric(12,2)`, `attributed_to_alert bool default false`, `computed_at` | PK; **`CHECK (kind<>'realised' OR purchase_line_id IS NOT NULL)`**; `CHECK (kind<>'potential' OR price_observation_id IS NOT NULL)`; UNIQUE `(purchase_line_id)` WHERE kind='realised' |

### 3.9 Notifications, audit, jobs, config

| Table | Columns | Keys / constraints / indexes |
|---|---|---|
| `notification_channel` | `id`, `household_id`, `kind notif_channel_kind`, `external_ref text` (Telegram chat_id), `display_name`, `verified_at null`, `enabled bool`, `link_code_hash bytea null`, `link_code_expires_at null`, `created_by` | PK; UNIQUE `(kind, external_ref)` |
| `notification_preference` | `household_id`, `event_type text check in ('price_drop','warranty_expiry','maintenance_due','weekly_digest','receipt_processed','receipt_needs_review','scraper_alert')`, `channel_id`, `enabled bool`, `params jsonb` (`{"dropPct":10}`, `{"leadDays":30}`, `{"dow":0,"hour":9}`), `quiet_start time default '22:00'`, `quiet_end time default '08:00'` | PK `(household_id, event_type, channel_id)` |
| `notification` | `id`, `household_id`, `event_type`, `dedupe_key text not null`, `title`, `body`, `deep_link text`, `payload jsonb`, `created_at` | PK; **UNIQUE `(household_id, dedupe_key)`** (e.g. `price_drop:{product}:{obs_date}`, `warranty:{warranty_id}:{ends_on}`) |
| `notification_delivery` | `id`, `notification_id`, `channel_id`, `status delivery_status`, `attempts int`, `next_attempt_at`, `provider_message_id text null`, `last_error text null`, `sent_at null` | PK; UNIQUE `(notification_id, channel_id)`; idx `(status, next_attempt_at)` |
| `telegram_update` | `update_id bigint`, `received_at`, `chat_id bigint`, `status text`, `job_id null` | PK `update_id` (webhook idempotency) |
| `audit_log` | `id bigserial`, `household_id`, `actor_user_id uuid null`, `actor_kind text check in ('member','system','job')`, `table_name text`, `record_id uuid`, `action audit_action`, `before jsonb null`, `after jsonb null`, `changed_fields text[]`, `reason text null`, `request_id text null`, `created_at` | PK; idx `(household_id, table_name, record_id, created_at)`; **append-only**: `REVOKE UPDATE, DELETE` from all roles; written only by `SECURITY DEFINER` trigger `audit_financial()` on `purchase`, `purchase_line`, `receipt` (status, totals, retailer, date), `review_line` (after first edit), `receipt_adjustment`, `asset` (purchase_price, serial), `service_record` (cost), `warranty`, `savings_entry`. Actor from `auth.uid()`, else `current_setting('tego.actor', true)` set by server jobs |
| `job` | `id`, `kind text`, `payload jsonb`, `idempotency_key text not null`, `household_id null`, `status job_status`, `priority smallint default 5`, `attempts int default 0`, `max_attempts int default 5`, `run_after timestamptz default now()`, `locked_by text null`, `locked_until null`, `last_error text null`, `created_at`, `finished_at null` | PK; **UNIQUE `idempotency_key`**; idx `(status, priority, run_after)` |
| `app_config` | `key text`, `value jsonb`, `updated_by`, `updated_at` | PK `key` (model ids, engine thresholds, feature flags) |

### 3.10 ER diagram (core relations)

```mermaid
erDiagram
  HOUSEHOLD ||--o{ MEMBER : has
  HOUSEHOLD ||--o{ DOCUMENT : stores
  HOUSEHOLD ||--o{ RECEIPT : captures
  DOCUMENT |o--o| RECEIPT : "source file"
  RECEIPT ||--o{ EXTRACTION_RUN : "raw (immutable)"
  EXTRACTION_RUN ||--o{ EXTRACTED_LINE : "raw (immutable)"
  RECEIPT ||--o{ REVIEW_LINE : "working copy"
  EXTRACTED_LINE |o--o| REVIEW_LINE : seeds
  RECEIPT ||--o{ RECEIPT_ADJUSTMENT : has
  RECEIPT |o--o| PURCHASE : "approved into"
  HOUSEHOLD ||--o{ PURCHASE : verified
  PURCHASE ||--o{ PURCHASE_LINE : "paid prices"
  PRODUCT ||--o{ PURCHASE_LINE : bought
  PRODUCT ||--o{ PRODUCT_BARCODE : "1..n barcodes"
  EQUIVALENCE_GROUP |o--o{ PRODUCT : groups
  CANookiRY ||--o{ PRODUCT : classifies
  HOUSEHOLD ||--o{ PRODUCT_ALIAS : learns
  PRODUCT ||--o{ PRODUCT_ALIAS : "receipt text"
  RETAILER ||--o{ RETAILER_LISTING : lists
  PRODUCT ||--o{ RETAILER_LISTING : "exact/equivalent"
  RETAILER_LISTING ||--o{ PRICE_OBSERVATION : "market prices"
  PRODUCT ||--o{ PRICE_OBSERVATION : observed
  PRICE_OBSERVATION |o--o| APPLIANCE_OFFER : extras
  PROMOTION |o--o{ PRICE_OBSERVATION : applies
  RETAILER ||--|| SCRAPER_ADAPTER : config
  SCRAPE_RUN ||--o{ PRICE_OBSERVATION : produced
  HOUSEHOLD ||--o{ TRACKED_PRODUCT : tracks
  PRODUCT ||--o| APPLIANCE_SPEC : specs
  HOUSEHOLD ||--o{ SHORTLIST : has
  SHORTLIST ||--o{ SHORTLIST_ITEM : contains
  HOUSEHOLD ||--o{ ASSET : owns
  ASSET ||--o{ WARRANTY : covered
  ASSET ||--o{ SERVICE_RECORD : serviced
  ASSET ||--o{ REMINDER : reminds
  ASSET ||--o{ ASSET_DOCUMENT : files
  PURCHASE_LINE |o--o| ASSET : "becomes"
  HOUSEHOLD ||--o{ SHOPPING_LIST_ITEM : plans
  HOUSEHOLD ||--o{ RECOMMENDATION : receives
  HOUSEHOLD ||--o{ SAVINGS_ENTRY : "potential/realised"
  PURCHASE_LINE |o--o{ SAVINGS_ENTRY : "realised evidence"
  HOUSEHOLD ||--o{ NOTIFICATION : emits
  NOTIFICATION ||--o{ NOTIFICATION_DELIVERY : "per channel"
  HOUSEHOLD ||--o{ AUDIT_LOG : "append-only"
```

---

## 4. Row Level Security and storage

### 4.1 Pattern

```sql
create function app.is_member(hid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from member m
                 where m.household_id = hid and m.user_id = auth.uid() and m.status = 'active');
$$;

-- applied to every household-owned table (generated in a migration loop)
alter table purchase enable row level security;
create policy hh_select on purchase for select to authenticated using (app.is_member(household_id));
create policy hh_insert on purchase for insert to authenticated with check (app.is_member(household_id));
create policy hh_update on purchase for update to authenticated
  using (app.is_member(household_id)) with check (app.is_member(household_id));
create policy hh_delete on purchase for delete to authenticated using (app.is_member(household_id));
```

| Table group | select | insert/update/delete |
|---|---|---|
| Household-owned (purchases, receipts, review lines, assets, shortlists, lists, prefs, …) | member | member - **all members equal (D16)**; no role checks anywhere |
| `member` | members of same household | insert only via `accept_invite()` RPC (security definer, validates token); update own row; any member may remove any member except the last one (trigger) |
| `extraction_run`, `extracted_line` | member | **service role only** (immutable raw layer) |
| `audit_log` | member | none (trigger only) |
| `recommendation`, `replenishment_estimate`, `savings_entry` | member | service role only (engine output; members cannot edit a verdict) |
| Reference: `retailer`, `category`, `product`, `product_barcode`, `equivalence_group`, `retailer_listing`, `promotion`, `appliance_spec` | any authenticated | service role (household-created products go through an Edge Function that validates, sets `created_by_household_id`, writes audit) |
| `price_observation` | `household_id IS NULL OR app.is_member(household_id)` | service role (manual in-store capture via Edge Function) |
| `scraper_adapter`, `scrape_run`, `job`, `app_config`, `retailer_rate_limit`, `barcode_lookup_cache`, `telegram_update` | none for `authenticated` (settings UI reads adapter status through an Edge Function that returns status only, never settings) | service role |

Rules: performance - policies call `app.is_member()` once per statement via `(select app.is_member(household_id))` and every `household_id` column is indexed. pgTAP tests (`supabase/tests/rls_*.sql`) assert a user from household B sees zero rows of household A for every table. The browser has only the anon key plus the user's JWT, so RLS is the sole barrier for client reads/writes. Service-role key is used only inside specific Edge Functions (`jobs-drain`, `telegram-webhook`, `receipt-ingest`, `scraper-run`, `barcode-lookup`) and GitHub Actions secrets; never shipped to the browser or committed.

### 4.2 Storage

| Bucket | Public | Path | Policy |
|---|---|---|---|
| `household-docs` | No | `{household_id}/{document_id}.{ext}` | `select`: `bucket_id='household-docs' and app.is_member(((storage.foldername(name))[1])::uuid)`; `insert`/`update`/`delete`: none for clients - uploads use **signed upload URLs** issued by the `receipt-ingest` Edge Function after creating the `document` row; reads via 5-minute signed URLs |
| `scrape-evidence` | No | `{retailer}/{yyyy-mm-dd}/{scrape_run_id}.json.gz` | service role only; 30-day lifecycle |

Size limit 20 MB, MIME whitelist as `document` CHECK. HEIC converted to JPEG client-side (before upload) or in `receipt-ingest` before extraction; original kept.

---

## 5. Pipelines

Common job mechanics: every job has an `idempotency_key`; handlers are written to be re-runnable (upserts keyed by natural keys). Retry with exponential backoff `run_after = now() + 2^attempts * 30 s` (cap 1 h); after `max_attempts` → `dead` + `scraper_alert`/ops log. A job lock (`locked_until = now()+5 min`) is reclaimed if a function dies or hits its runtime limit.

### 5.1 Receipt ingest → purchase

```mermaid
sequenceDiagram
  participant U as Member (app / Telegram)
  participant API as Edge Function / TG webhook
  participant DB as Postgres
  participant W as jobs-drain Edge Function
  participant LLM as ExtractionProvider (Claude)
  U->>API: image/PDF (or manual entry)
  API->>API: sha256(file bytes)
  API->>DB: insert document (UNIQUE household_id,sha256)
  alt hash already exists
    API-->>U: "Already uploaded" (link to existing receipt)
  else new
    API->>DB: insert receipt(status=processing), job extract:{receipt_id}
    W->>LLM: extract(file) strict JSON
    LLM-->>W: ExtractedReceipt + confidences
    W->>DB: extraction_run + extracted_lines (immutable)
    W->>W: normalise → review_lines, reconcile, match products, semantic dedupe
    W->>W: evaluate D15 rules
    alt all rules pass
      W->>DB: tx: receipt=auto_approved, purchase + purchase_lines, aliases
    else any rule fails
      W->>DB: receipt=needs_review (+ failed checks)
    end
    W->>U: notification (receipt_processed / needs_review)
  end
```

| Step | Detail | Idempotency / failure |
|---|---|---|
| 1 Capture | App: signed upload URL from `receipt-ingest`, then `confirmUpload(documentId)`. Telegram: §5.4. Manual entry: creates `receipt` with `document_id=null` + `review_lines` directly, goes to step 6 | Client retries reuse `documentId` |
| 2 File dedupe | `sha256` over raw bytes; `UNIQUE(household_id, sha256)` | Duplicate file → no new receipt; user shown existing one |
| 3 Extraction | Job `extract:{receipt_id}:{attempt_group}`. Provider called with image/PDF + system prompt v`n`; response must validate against schema (§5.1.1) with zod after the API's structured-output guarantee. `stop_reason=refusal` → `refused`; schema-invalid → retry once with same input, then `needs_review` with empty lines (member enters manually) | Raw response stored even on failure; re-extraction creates a new `extraction_run` (old one kept) |
| 4 Normalise | Retailer name → `retailer` via alias table (`"NTUC FAIRPRICE" → fairprice`); date parsed as SGT; per-line `kind` (bag charge "PLASTIC BAG" → `fee`); seed `review_line` from extracted lines; extracted receipt-level discounts → `receipt_adjustment` | Re-seeding deletes/recreates `review_line` only if no member has edited (`edited_by is null`) |
| 5 Semantic dedupe | Duplicate if an approved/auto-approved receipt exists in the household with (a) same retailer + `receipt_number` + date, or (b) same retailer + `purchased_at` ±3 min + same `printed_total` | → `status=duplicate`, `duplicate_of_receipt_id` set; member can override ("not a duplicate", audited) |
| 6 Reconcile | §5.1.2 | Pure function, unit-tested |
| 7 Match products | §5.2 per `kind='product'` line | |
| 8 Auto-approve | §5.1.3 | |
| 9 Commit | Single transaction: `purchase`, `purchase_line` (incl. `allocated_adjustment` pro-rata by line_total, remainder cent to largest line), `product_alias` upserts, `receipt.status`, `tracked_product` suggestions, enqueue `recompute:{household}:{product}` jobs (replenishment, buy-now, realised savings) | `UNIQUE purchase.receipt_id` - a second commit fails harmlessly |
| 10 Review (manual) | Member edits `review_line`/header; each save re-runs reconcile and shows rule results; "Approve" runs step 9 with `approved_via='member'` (allowed even if reconciliation fails, but the UI requires an explicit "totals differ by S$x" acknowledgement, stored in audit `reason`) | `version` optimistic lock prevents two members approving concurrently |
| Post-approval correction | Edits to `purchase`/`purchase_line` allowed to any member; trigger writes `audit_log` before/after; recompute jobs enqueued | |

#### 5.1.1 Extraction JSON schema (v1, sent as `output_config.format`)

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["retailer", "transaction", "lines", "adjustments", "totals", "tenders", "documentQuality"],
  "properties": {
    "retailer": {
      "type": "object", "additionalProperties": false,
      "required": ["name", "branch", "uen", "confidence"],
      "properties": {
        "name": {"type": ["string", "null"]},
        "branch": {"type": ["string", "null"]},
        "uen": {"type": ["string", "null"], "description": "SG business registration no. if printed"},
        "confidence": {"type": "number"}
      }
    },
    "transaction": {
      "type": "object", "additionalProperties": false,
      "required": ["date", "time", "receiptNumber", "confidence"],
      "properties": {
        "date": {"type": ["string", "null"], "description": "YYYY-MM-DD as printed (SG receipts are DD/MM/YY)"},
        "time": {"type": ["string", "null"], "description": "HH:MM 24h"},
        "receiptNumber": {"type": ["string", "null"]},
        "confidence": {"type": "number"}
      }
    },
    "lines": {
      "type": "array",
      "items": {
        "type": "object", "additionalProperties": false,
        "required": ["lineNo", "rawText", "description", "barcode", "quantity", "quantityUnit", "unitPrice", "amount", "discounts", "isNonProduct", "confidence"],
        "properties": {
          "lineNo": {"type": "integer"},
          "rawText": {"type": "string", "description": "verbatim printed text, all physical rows of the item"},
          "description": {"type": "string"},
          "barcode": {"type": ["string", "null"]},
          "quantity": {"type": ["number", "null"]},
          "quantityUnit": {"type": ["string", "null"], "enum": ["each", "kg", "g", null]},
          "unitPrice": {"type": ["number", "null"]},
          "amount": {"type": ["number", "null"], "description": "printed line amount before line discounts"},
          "discounts": {
            "type": "array",
            "items": {"type": "object", "additionalProperties": false,
                      "required": ["label", "amount"],
                      "properties": {"label": {"type": "string"}, "amount": {"type": "number", "description": "positive number = money off"}}}
          },
          "isNonProduct": {"type": "boolean", "description": "bag charge, deposit, service fee"},
          "confidence": {
            "type": "object", "additionalProperties": false,
            "required": ["description", "quantity", "unitPrice", "amount"],
            "properties": {"description": {"type": "number"}, "quantity": {"type": "number"}, "unitPrice": {"type": "number"}, "amount": {"type": "number"}}
          }
        }
      }
    },
    "adjustments": {
      "type": "array",
      "description": "receipt-level discounts/vouchers/service charge/rounding; NOT payment tenders",
      "items": {"type": "object", "additionalProperties": false,
                "required": ["kind", "label", "amount"],
                "properties": {"kind": {"type": "string", "enum": ["receipt_discount", "voucher_discount", "service_charge", "rounding"]},
                               "label": {"type": "string"},
                               "amount": {"type": "number", "description": "signed: negative reduces total"}}}
    },
    "totals": {
      "type": "object", "additionalProperties": false,
      "required": ["subtotal", "gstMode", "gstAmount", "gstRate", "total", "confidence"],
      "properties": {
        "subtotal": {"type": ["number", "null"]},
        "gstMode": {"type": "string", "enum": ["inclusive", "exclusive", "absent"]},
        "gstAmount": {"type": ["number", "null"]},
        "gstRate": {"type": ["number", "null"]},
        "total": {"type": ["number", "null"]},
        "confidence": {"type": "number"}
      }
    },
    "tenders": {
      "type": "array",
      "items": {"type": "object", "additionalProperties": false,
                "required": ["method", "amount"],
                "properties": {"method": {"type": "string", "description": "CASH, NETS, VISA, PAYNOW, CDC voucher, LinkPoints"},
                               "amount": {"type": "number"}}}
    },
    "documentQuality": {
      "type": "object", "additionalProperties": false,
      "required": ["isReceipt", "legible", "truncated", "notes"],
      "properties": {"isReceipt": {"type": "boolean"}, "legible": {"type": "boolean"},
                     "truncated": {"type": "boolean"}, "notes": {"type": ["string", "null"]}}
    }
  }
}
```

Prompt rules: transcribe only what is printed; never compute or infer missing amounts (use `null`); confidences in [0,1]; multi-row items (weight line under name) are one line. Confidences are displayed in review but never used by the approval rules (D15).

#### 5.1.2 Deterministic reconciliation (all money in integer cents)

| Check | Formula | Tolerance |
|---|---|---|
| `line_arith` (per line) | `round(quantity × unit_price) == amount` when all three present | ±1 cent; failures flag the line only |
| `total_reconciles` | `Σ(line_total = amount − Σ line discounts) + Σ adjustments + (gstMode='exclusive' ? gst_amount : 0) == printed_total` | **±1 cent (S$0.01)** - D15 |
| `gst_plausible` (warning only) | inclusive: `gst_amount ≈ round(taxable × 9/109)`; exclusive: `≈ round(subtotal × 0.09)` | ±2 cents; never blocks |

#### 5.1.3 Auto-approval (D15, exactly)

Auto-approve **iff all** hold; stored per rule in `receipt.approval_checks`:

| # | Rule | Source of truth |
|---|---|---|
| R1 | `total_reconciles` passes (line items + discounts + tax reconcile to printed total within S$0.01) | §5.1.2 |
| R2 | `retailer_id` resolved **and** `purchased_at` present | normalise step |
| R3 | Not a duplicate (file hash and semantic checks) | §5.1 steps 2, 5 |
| R4 | Every `kind='product'` line has `product_id` set with `match_type='exact'` from a deterministic source (`receipt_alias`, `barcode_*`, or member-verified) - `receipt_fuzzy`/`llm_suggested` matches do not count as "known" | §5.2 |

No model-confidence term exists in the rule set. Otherwise → `needs_review`.

### 5.2 Product matching (receipt line → product)

Order (first hit wins; stores `ident_source`, `match_type`, confidence):

1. Barcode on line → `product_barcode` → `exact`, conf 1.0 (`barcode_cache`).
2. `product_alias` exact on `(household, retailer, normalised_text)` → alias's match_type, conf 1.0 (`receipt_alias`).
3. Trigram similarity ≥ 0.85 against aliases for same retailer, then product names → **suggestion only** (`receipt_fuzzy`, conf = similarity).
4. LLM suggestion (top-3 from candidate list the code supplies; model may not invent products) → **suggestion only** (`llm_suggested`).
5. None → reviewer picks, creates product (pack size required), or marks `equivalent` to an existing product.

Exact vs equivalent: `exact` = same product id (same brand, variant, pack size); `equivalent` = the line is attached to a product in the same `equivalence_group` because the exact SKU isn't in the catalogue (e.g. different pack size). Confirmed reviewer choices upsert `product_alias` (`source='manual'`), so the next receipt auto-matches.

### 5.3 Barcode resolution (D9)

| Step | Action |
|---|---|
| 1 | Validate check digit; normalise to GTIN-14 |
| 2 | `product_barcode` hit → return product (`barcode_cache`, conf 1.0) |
| 3 | `barcode_lookup_cache` unexpired → use payload (positive TTL 90 d, `not_found` TTL 14 d, `error` TTL 1 h) |
| 4 | `BarcodeProvider` chain: Open Food Facts (`/api/v2/product/{code}` with fields filter, descriptive User-Agent with no personal data) → (later) paid provider |
| 5 | Found → propose product draft (brand, name, quantity parsed to pack_quantity/unit) → member confirms → `product` + `product_barcode` (`barcode_off`, conf 0.8; 1.0 once member-confirmed) |
| 6 | Not found → search catalogue / receipt-based match ("pick from your recent purchases") / manual create (`manual`) |

Multiple barcodes per product: scanning a new code for a confirmed product adds a `product_barcode` row with `packaging_note`.

### 5.4 Telegram ingest (D14)

| Step | Detail |
|---|---|
| Webhook auth | `X-Telegram-Bot-Api-Secret-Token` must equal secret; else 401 |
| Idempotency | `INSERT telegram_update(update_id) ON CONFLICT DO NOTHING`; conflict → 200 and stop |
| Chat → household | `notification_channel(kind='telegram', external_ref=chat_id, verified_at not null)`; linking by `/link <code>` where code is generated in Settings (hashed, 10-min expiry) |
| Sender check | `from.id` must match a `member.telegram_user_id` of that household (members link via `/me <code>`); else polite reject, nothing stored |
| Payload | photo (largest size) or document (PDF/image ≤ 20 MB) → enqueue `tg_fetch:{update_id}` → `getFile` + download → step 2 of §5.1 with `capture_channel='telegram'`, `uploaded_by=member` |
| Reply | "Got it - processing" immediately; later result message with deep link `/receipts/{id}` |
| Respond fast | Webhook returns 200 within 1 s; all work in jobs |

### 5.5 Retailer price scraping (D10, D11)

| Guardrail | Mechanism |
|---|---|
| Public pages only, no login | Adapter interface has no credential input; adapters use plain GET without cookies jar persistence |
| robots.txt | Fetched at run start; `robots_txt_sha256` stored; disallowed URL → skip (`blocked_by_robots++`); robots change → adapter auto-disabled pending review |
| ≤ 1 request / 3 s / retailer | `retailer_rate_limit` slot reservation before every HTTP call; `min_interval_ms ≥ 3000` CHECK; one worker per retailer at a time (advisory lock `pg_try_advisory_lock(hash(retailer))`) |
| Nightly | `pg_cron` at 01:00 SGT enqueues `scrape_plan:{retailer}:{date}` per enabled adapter (or a GitHub Actions schedule calls `scraper-run`) |
| Only tracked products | Plan = distinct product ids in `tracked_product` (+ group members if `include_equivalents`) with an active `retailer_listing`; discovery searches only for tracked products lacking a listing (max 1 search per product per week) |
| Independent switch | `scraper_adapter.enabled`; worker re-checks before each batch so switching off stops mid-run |
| Terms reviewed | CHECK prevents enabling without `terms_reviewed_at` |
| Settings not in repo | Per-store selectors, endpoints and parsing hints are rows in `scraper_adapter` config (service-role only), not hard-coded; the public repo reveals only store names (D21) |
| Circuit breaker | 5 consecutive HTTP 403/429/5xx → `circuit_open_until = now()+24h`, `scraper_alert` notification |
| Evidence | Every observation stores `source_url`, `observed_at`, `scrape_run_id`, adapter version, small parsed excerpt |

Job shape: `scrape_plan` splits work into `scrape_batch:{retailer}:{date}:{n}` of ≤ 60 listings (60 × 3 s = 180 s; verify against the current Edge Function wall-clock limit and shrink batches if needed). Idempotent via one-observation-per-listing-per-day unique index.

Observation validation (deterministic, before insert):

| Check | Outcome |
|---|---|
| Parsed price > 0, currency SGD, URL is the retailer's domain | else `rejected` |
| Pack size parsed and base unit compatible with product | else `quarantined` (`pack_mismatch`) |
| Unit price within [0.4×, 2.5×] of 90-day median for product at that retailer (if ≥ 5 obs) | else `quarantined` (`outlier`) |
| `effective_price ≤ shelf_price`; promo `valid_to ≥ observed_at` | else `quarantined` |
| Listing `match_type='equivalent'` | stored valid, but flagged so engine treats as equivalent |
| Quarantined | excluded from engine and charts; Settings › Data quality lets a member accept (re-labelled valid, audited) or reject |

Manual appliance price (D17): photo of price tag/quote → `ExtractionProvider.extractPriceTag()` → member confirms fields → `price_observation(source='manual_in_store', channel='in_store', household_id, source_url='tego://documents/{id}', source_document_id)`, UI label "In-store, manual".

### 5.6 Notifications (D12, D13)

| Event | Trigger (deterministic) | Dedupe key |
|---|---|---|
| `price_drop` | New valid observation for tracked product where `unit_price_per_base ≤ (1 − dropPct/100) × household avg paid unit price (365 d, n ≥ 2)`; default dropPct 10 | `price_drop:{product}:{retailer}:{observed_date}` |
| `warranty_expiry` | `warranty.ends_on − 30 d ≤ today` | `warranty:{id}:{ends_on}` |
| `maintenance_due` | `reminder.due_on − lead_days ≤ today` and `last_notified_for ≠ due_on` | `reminder:{id}:{due_on}` |
| `weekly_digest` | Sunday 09:00 SGT (configurable): due items, price drops, pending reviews, upcoming warranties | `digest:{household}:{iso_week}` |
| `receipt_processed` / `receipt_needs_review` | pipeline end | `receipt:{id}:{status}` |

Delivery: `notification` row (unique dedupe) → one `notification_delivery` per enabled channel → job `deliver:{delivery_id}` → `Notifier.send()`; quiet hours defer `next_attempt_at`; Telegram 429 honours `retry_after`; max 5 attempts then `failed`. WhatsApp later = new `Notifier` implementation + `notif_channel_kind` value; no schema change.

---

## 6. Adapter interfaces (TypeScript)

```ts
// src/adapters/contracts.ts
export type Result<T> = { ok: true; value: T } | { ok: false; error: AdapterError };
export interface AdapterError { code: 'rate_limited' | 'not_found' | 'blocked' | 'invalid_response' | 'refused' | 'timeout' | 'upstream'; message: string; retryAfterMs?: number }

// D8 - vision extraction
export interface ExtractionProvider {
  readonly id: string;                  // 'anthropic'
  readonly model: string;               // from app_config, e.g. 'claude-opus-5-5'
  readonly schemaVersion: string;       // 'receipt-v1'
  extractReceipt(input: { bytes: Uint8Array; mimeType: string; hints?: { retailerSlug?: string } }):
    Promise<Result<{ data: ExtractedReceiptV1; raw: unknown; usage: { inputTokens: number; outputTokens: number; costUsd: number } }>>;
  extractPriceTag(input: { bytes: Uint8Array; mimeType: string }):
    Promise<Result<{ data: ExtractedPriceTagV1; raw: unknown; usage: { inputTokens: number; outputTokens: number; costUsd: number } }>>;
}

// D9 - barcode lookup
export interface BarcodeProvider {
  readonly id: string;                  // 'open_food_facts'
  lookup(gtin14: string): Promise<Result<
    | { found: true; brand?: string; name?: string; quantityText?: string; categories?: string[]; imageUrl?: string; sourceUrl: string }
    | { found: false }
  >>;
}

// D10/D11 - retailer market prices
export interface ScrapeContext {
  userAgent: string;
  fetch(url: string): Promise<Result<{ status: number; body: string; finalUrl: string }>>; // rate-limited + robots-checked by platform, adapters cannot bypass
  now(): Date;
}
export interface ListingCandidate { retailerSku: string; url: string; title: string; packText?: string }
export interface ScrapedOffer {
  retailerSku: string; url: string; observedAt: Date; title: string; packText?: string;
  shelfPrice: number; effectivePrice: number; currency: 'SGD';
  availability: 'in_stock' | 'low_stock' | 'out_of_stock' | 'unknown';
  promotion?: { type: 'price_cut' | 'percent_off' | 'multi_buy' | 'bundle' | 'member_price' | 'gift_with_purchase'; description: string; minQty?: number; promoPrice?: number; percentOff?: number; membershipProgram?: string; validFrom?: Date; validTo?: Date };
  applianceExtras?: { deliveryFee?: number; installationFee?: number; bundledItems?: string[]; warrantyMonths?: number };
}
export interface RetailerPriceAdapter {
  readonly retailerSlug: 'fairprice' | 'sheng-siong' | 'cold-storage' | 'giant' | 'redmart' | (string & {});
  readonly version: string;
  readonly allowedHosts: string[];      // platform rejects URLs outside these
  search(ctx: ScrapeContext, query: { brand?: string; name: string; packText?: string; gtin?: string }): Promise<Result<ListingCandidate[]>>;
  fetchOffer(ctx: ScrapeContext, listing: { retailerSku: string; url: string }): Promise<Result<ScrapedOffer>>;
}

// D12 - notifications
export interface OutboundMessage { title: string; body: string; deepLink?: string; imageUrl?: string; dedupeKey: string }
export interface Notifier {
  readonly kind: 'telegram' | 'whatsapp' | 'email';
  send(target: { externalRef: string }, msg: OutboundMessage): Promise<Result<{ providerMessageId: string }>>;
  verifyInbound?(headers: Headers, rawBody: string): boolean;   // webhook auth
}

// D18 - explanation only
export interface Explainer {
  explain(input: { verdict: Verdict; confidence: ConfidenceLevel; facts: BuyNowFacts; reasons: ReasonCode[]; limitations: LimitationCode[] }):
    Promise<Result<{ headline: string; body: string }>>;
}
```

(`ExtractedReceiptV1`, `Verdict`, `BuyNowFacts`, etc. are defined in `docs/domain-types.ts`.) Fakes for every interface live in `tests/fakes/` and are used by unit/integration tests and the prototype.

---

## 7. "Should I Buy Now?" engine (D18)

Pure function `decide(input, config) → { verdict, confidence, reasons[], limitations[], facts }` in `consumables/buy-now` and `durables/buy-now`; versioned (`engine_version = 'g1.0'` / `'a1.0'`); thresholds live in `app_config` and changing them requires a new engine version. Results cached in `recommendation` keyed by `input_hash` (sha256 of canonical input).

### 7.1 Grocery variant (g1.0)

**Inputs** (all unit prices = SGD per base unit, from §3 generated columns):

| Symbol | Definition |
|---|---|
| `C` | Current best offer: min `unit_price_per_base` over `price_observation` for product P (exact listings; equivalents only if `tracked_product.include_equivalents`) with `validation_status='valid'`, `observed_at ≥ now − 48 h`, (`valid_to` null or ≥ now), `availability ≠ out_of_stock`, and membership price only if program ∈ `household.membership_programs`. Multi-buy promo counted only if `min_qty × pack ≤ 2 × median base quantity per household purchase` |
| `H` | Paid history: `v_paid_price` rows for P (exact only) in last 365 d. `avgPaid` = quantity-weighted mean unit price; `minPaid`; `nPaid` = number of purchases |
| `M` | Market history: valid observations for P in last 90 d → daily min unit price series `S` (one value per day with ≥ 1 obs). `nDays = |S|`, `spanDays` = first→last day; `pctile(C)` = share of `S` strictly below `C` |
| `R` | Replenishment status from §7.4: `due`, `soon`, `not_due`, `insufficient` |
| `perishable` | `category.perishable` |
| `cyclicDiscount` | In `S`, ≥ 2 separate runs (separated by ≥ 7 days) with value ≤ 0.90 × C |

**Gates (minimum samples & freshness)**

| Gate | Requirement | If failed |
|---|---|---|
| G1 current offer | `C` exists (≤ 48 h old) | `insufficient_data` (limitation `no_fresh_price`) |
| G2 household baseline usable | `nPaid ≥ 3` | baseline signal unavailable |
| G3 market baseline usable | `nDays ≥ 14` and `spanDays ≥ 30` | market signal unavailable |
| G4 at least one baseline | G2 or G3 | `insufficient_data` (limitation `too_little_history`) |

**Signals** (each: `good` / `neutral` / `bad`):

| Signal | good | bad | neutral |
|---|---|---|---|
| Household `sH` (if G2) | `C ≤ 0.90 × avgPaid` (matches D13 alert threshold) | `C ≥ 1.05 × avgPaid` | otherwise |
| Market `sM` (if G3) | `pctile(C) ≤ 0.20` | `pctile(C) ≥ 0.60` | otherwise |

Combined price signal `P`: if both available and one `good` while the other `bad` → `neutral` + limitation `signals_conflict`; else if any `bad` → `bad`; else if any `good` → `good`; else `neutral`.

**Decision table**

| P | R | Verdict |
|---|---|---|
| good | due / soon / insufficient | **Buy now** |
| good | not_due, non-perishable | **Buy now** (reason `stock_up_ok`) |
| good | not_due, perishable | **Buy if needed** (limitation `perishable`) |
| neutral | due | **Buy if needed** |
| neutral | soon / not_due / insufficient, `cyclicDiscount` true | **Wait for a better price** |
| neutral | soon / not_due / insufficient, `cyclicDiscount` false | **Buy if needed** |
| bad | due | **Buy if needed** (reason `price_high_but_needed`) |
| bad | soon / not_due / insufficient | **Wait for a better price** |
| any | any, gate G1 or G4 fails | **Insufficient data** |

**Confidence** (only when verdict ≠ insufficient; else `none`): one point each for: `nPaid ≥ 6`; `nDays ≥ 30`; `C` observed ≤ 24 h ago; no `signals_conflict`; `C` from an exact listing (not equivalent); `R ∈ {due, soon, not_due}` (not insufficient). **High ≥ 5, Medium 3-4, Low ≤ 2.**

**Facts payload** (all numbers the explanation may cite): `currentUnitPrice`, `currentRetailer`, `currentObservedAt`, `currentSourceUrl`, `promotion{description,validTo}`, `avgPaidUnitPrice`, `minPaidUnitPrice`, `nPaid`, `pctDiffVsAvgPaid`, `marketPercentile`, `market90dMin/Median`, `nMarketDays`, `replenishment{status,nextDueOn}`, `displayBasis` (per 100 g etc.), `matchType`.

**Reason codes**: `below_usual_paid`, `above_usual_paid`, `low_vs_market`, `high_vs_market`, `promo_ends_soon` (validTo ≤ 3 d), `due_soon`, `stock_up_ok`, `price_high_but_needed`, `discounts_recur`.
**Limitation codes** (always included when true): `no_fresh_price`, `too_little_history`, `signals_conflict`, `equivalent_product_price`, `membership_price`, `no_stock_data` (always - Nooki has no inventory, req §D), `perishable`, `past_prices_not_guarantee` (always on `wait`).

### 7.2 Appliance variant (a1.0)

| Item | Rule |
|---|---|
| Price compared | `landed = effective_price + delivery + installation` (bundled items listed, not valued) |
| `C` | Min landed price for exact model across retailers, observations ≤ 72 h old (manual in-store quotes ≤ 14 d, labelled) |
| History | Daily min landed price, last 180 d → series `S`; need `nDays ≥ 10` and `spanDays ≥ 30`, **or** ≥ 3 retailers with current offers (cross-retailer only) |
| Signals | `good` if `C ≤ 1.02 × min(S)` or `pctile(C) ≤ 0.25`; `bad` if `pctile(C) ≥ 0.60`; cross-retailer-only mode: `good` if C ≤ 0.95 × median of current retailer offers |
| Sale calendar | `app_config.sg_sale_windows` (e.g. GSS Jun-Jul, 9.9, 11.11, Black Friday, 12.12); `saleSoon` = a window starts within 21 d |
| Need | `shortlist.urgency`: `replace_broken`, `planned`, `browsing` |

| Signal | Urgency | Verdict |
|---|---|---|
| good | any | Buy now |
| neutral | replace_broken | Buy now (reason `urgent_need`) |
| neutral | planned / browsing, `saleSoon` | Wait (limitation `past_prices_not_guarantee`) |
| neutral | planned / browsing, no sale soon | Buy if needed |
| bad | replace_broken | Buy if needed |
| bad | planned / browsing | Wait |
| gates fail | any | Insufficient data |

Confidence points: `nDays ≥ 30`; ≥ 3 retailers observed; `C` ≤ 24 h old and online (not manual); no conflict; offer extras fully known. High ≥ 4, Medium 2-3, Low ≤ 1. Ownership-cost fact (not in verdict): `annual_kwh × app_config.tariff_sgd_per_kwh`.

### 7.3 Explanation contract

| Rule | Enforcement |
|---|---|
| LLM input = `{verdict, confidence, facts, reasons, limitations}` only; no raw tables, no free text from users | `Explainer` signature |
| Output schema `{headline ≤ 80 chars, body ≤ 600 chars}` via structured output | zod |
| Verdict label in headline must equal the computed verdict's display label if mentioned; text may not contain another verdict label | regex check |
| Every number in output must match a fact value after formatting (2 dp money, 0 dp %) | number-extraction validator |
| Must mention every `limitation` present (by its display phrase) | check |
| On any failure → deterministic template text from reason/limitation codes; `explanation_valid=false` logged | fallback always available; the UI never blocks on LLM |
| Verdict/confidence columns written before explanation is requested; explanation job cannot update them (column-level `GRANT UPDATE (explanation, explanation_model, explanation_valid)`) | DB grant |

### 7.4 Replenishment estimate

Per household × product (or equivalence group when tracked with equivalents), nightly and after each approved purchase:

| Step | Rule |
|---|---|
| Events | Verified purchase dates of the product in last 365 d; same-day purchases merged (quantities summed) |
| Minimum | ≥ 3 events (≥ 2 intervals) else `insufficient` |
| Outliers | Drop intervals > 3 × median or < 1 day |
| Method A `quantity_rate` (if base quantities vary > 25 % CV) | rate_i = base_qty bought at event i / interval_i; `rate` = median of last ≤ 8; `nextDue = last + last_base_qty / rate` |
| Method B `median_interval` (otherwise) | `nextDue = last + median(last ≤ 8 intervals)` |
| Window | `nextDue ± max(2 d, IQR/2)` |
| Status | `due` if today ≥ window_start; `soon` if within 10 d of window_start; else `not_due` |
| Confidence | High: ≥ 6 intervals and CV ≤ 0.35; Medium: ≥ 4 intervals; Low: 2-3 |
| Wording | "Usually bought every ~X days; likely due around D" - never "you have run out" (no inventory data) |

### 7.5 Potential vs realised savings

| Kind | Created when | Amount | Display |
|---|---|---|---|
| Potential | A `buy_now` recommendation or `price_drop` notification exists with `C` < `avgPaid` | `(avgPaid − C) × typical base qty (median per purchase)` | "Potential", never summed with realised; expires with the observation |
| Realised | A verified `purchase_line` of P (exact, or equivalent flagged) has unit price < baseline, where baseline = quantity-weighted avg paid over the 365 d **before** that purchase with ≥ 3 prior purchases | `(baseline − paid unit price) × base_quantity`, ≥ S$0.01 | "Realised vs your usual price"; `attributed_to_alert=true` if a recommendation/alert for P existed within 14 d before purchase |
| Appliance realised | Asset purchase with ≥ 10 market days of history | `median(S over prior 90 d) − paid landed price` | "Realised vs typical market price" (labelled market baseline) |

Negative differences are not stored as savings (shown as "paid above usual" in insights instead). Recomputed idempotently (unique per purchase_line).

---

## 8. Security & privacy

| Area | Measure |
|---|---|
| Auth | Supabase Auth magic link + passkeys; session held by supabase-js in the browser (static site has no server cookies), short JWT expiry with refresh; invites single-use hashed tokens, 7-day expiry |
| Isolation | RLS (§4) + pgTAP tests in CI; no table without RLS (CI query asserts `relrowsecurity` on all public tables) |
| Secrets | Supabase secrets (Edge Functions): `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `JOBS_DRAIN_SECRET`; GitHub Actions encrypted secrets for the same keys where a workflow needs them (backup, scrape). Never in the repo, `.env` committed files or the shipped site; CI fails if a key-looking string is committed |
| Public repo (D21) | Code, docs and sample data are public; household data is not. Anon key is public by design and only RLS protects data. Service-role key only in Edge Functions and Actions secrets. Actions secrets are not exposed to workflows triggered from forked PRs (keep it that way: no `pull_request_target` with secrets; secret-using workflows run only on push to protected branches or schedule). Scraper per-store settings live in the `scraper_adapter` config table, not code |
| LLM data | Receipts contain no card numbers beyond last 4 digits; extraction prompt excludes tenders' card numbers; Anthropic API (no training on API data); stored raw responses are household-scoped |
| Files | Private bucket, signed URLs (5 min), MIME sniffing on upload, EXIF stripped from derivatives (originals untouched, private) |
| Web | CSP via `<meta>` tag (GitHub Pages cannot set headers; allow only own origin, Supabase URL and Telegram-free assets), Edge Functions check `Origin` and JWT, webhook secret checked, Supabase Auth rate limits on auth routes |
| Scraper etiquette | Honest User-Agent naming the project generically (no personal email), rate limits, robots, terms review recorded |
| PDPA | Personal household app; data export (JSON + files zip) and household delete (cascades, storage purge job) in Settings |

## 9. Backups & data lifecycle

| Item | Policy |
|---|---|
| DB | Free plan has no point-in-time recovery: weekly GitHub Actions `pg_dump` (`backup.yml`) to an encrypted workflow artifact or the owner's Drive; Pro (optional upgrade) adds daily backups |
| Storage | Weekly sync of `household-docs` to the same encrypted destination |
| Retention | Receipts/files forever (user-deletable); `extraction_run.raw_response` forever; `scrape-evidence` 30 d; `job` rows 30 d; `telegram_update` 30 d; `audit_log` forever |
| Restore drill | Quarterly restore into a scratch project, run smoke tests |

## 10. Observability

| Signal | Implementation |
|---|---|
| Logs | Structured JSON (`lib/logger`), `request_id` propagated into jobs and `audit_log`; Supabase function logs |
| Errors | Sentry free tier (client + Edge Functions), PII scrubbing; or Supabase logs only |
| Job health | `/settings/system` page: queue depth, dead jobs, last run per job kind; alert (Telegram `scraper_alert`) if dead jobs > 0 or nightly scrape missing |
| Pipeline metrics (SQL views) | extraction success rate, auto-approve rate, mean reviewer corrections per receipt, reconciliation failure reasons, per-retailer scrape success/quarantine rate, LLM tokens & cost per month |
| Accuracy tracking | Every reviewer edit to a `review_line` field is diffed against `extracted_line` → per-field error rate by retailer (drives prompt changes) |

## 11. Testing strategy

| Level | Scope | Tooling |
|---|---|---|
| Unit | units/normalisation, money (cents), reconciliation, D15 rules, matching order, buy-now decision tables (table-driven: every row of §7.1/§7.2 + gate edge cases), replenishment, savings | Vitest |
| Golden receipts | ≥ 30 anonymised SG receipts per retailer (FairPrice, Sheng Siong, Cold Storage, Giant, RedMart e-receipt PDF) with hand-labelled JSON; run nightly against the live provider; track field accuracy; prompt/model change requires no regression | Vitest + fixtures, flagged `@live` |
| Adapter contract | Recorded HTML fixtures per retailer; parser tests; weekly live canary on 3 known products | Vitest |
| DB | Migrations apply cleanly; RLS isolation; immutability triggers; audit trigger before/after; CHECK constraints | pgTAP via `supabase test db` |
| Integration | Job worker with fake adapters end-to-end (upload → purchase; duplicate; Telegram update replay) | Vitest + local Supabase |
| E2E | Capture → review → approve; dashboard; buy-now card; asset with warranty reminder | Playwright against local Supabase + static build (or the deployed Pages site) |
| CI | typecheck, lint (incl. boundaries), unit, pgTAP, build on every PR; E2E on preview | GitHub Actions |

## 12. Cost notes (single household, monthly, estimates)

Prices below are current per-million-token figures supplied by the owner; verify against provider pricing pages before relying on them.

| Item | Assumption | Est. |
|---|---|---|
| Hosting (GitHub Pages) | Free tier, public repo | US$0 |
| Supabase | Free plan (DB, Auth, Storage, Edge Functions, pg_cron) | US$0 |
| GitHub Actions | Free minutes; nightly scrape + weekly backup + CI | US$0 |
| Open Food Facts, Telegram, Sentry free | free | US$0 |
| Claude extraction | ~45 receipts/month; ~3k input + ~1.5k output tokens each (image + prompt) | see below |
| Claude explanations | ~300/month, ~800 in / 200 out, cached by `input_hash` | well under US$0.50 on Sonnet 5.5 or Haiku 5.5 |
| **Total** | | **US$0.10-2 per month, all Anthropic usage** |

| Model (input / output per MTok) | Per receipt | ~45 receipts/month |
|---|---|---|
| Opus 5.5 ($4 / $20) | ~US$0.04 | ~US$2 |
| Sonnet 5.5 ($2 / $10) | ~US$0.02 | under US$1 |
| Haiku 5.5 ($0.10 / $0.50) | well under a cent | well under US$0.50 |

Levers:
- Test Sonnet 5.5 and Haiku 5.5 against the golden receipt set (T-32) before defaulting to Opus 5.5; switch per task in `app_config` only if accuracy holds.
- Message Batches halve the price for non-urgent receipts.
- Cache the fixed system prompt + schema.
- Optional paid upgrade later: Supabase Pro (~US$25/month) for no project pausing and backups.

### 12.1 Free-tier constraints and mitigations

State as constraints to verify against current provider pricing pages, not guaranteed numbers.

| Constraint | Mitigation |
|---|---|
| Supabase free plan caps database size and storage size | Receipts stored once, compressed JPEG/PDF; monitor usage in `/settings/system`; export or prune old files if near cap |
| Supabase free plan caps Edge Function invocations (and per-invocation runtime) | One drain call per minute is well within caps for one household; batch small jobs per drain; keep scraping light |
| Free projects pause after inactivity | Nightly `pg_cron` / Actions jobs keep it active; alert if a nightly run is missing |
| No point-in-time recovery on free plan | Weekly GitHub Actions `pg_dump` to encrypted artifact or owner's Drive; quarterly restore drill |
| GitHub Pages is static only and public | All server logic in Edge Functions; no secrets or household data in the build |
| GitHub Actions free minutes | Ample for one nightly scrape, weekly backup and CI; keep workflows short |

## 13. Risks and open questions

| # | Risk / question | Impact | Mitigation / next step |
|---|---|---|---|
| 1 | Retailer terms of use may prohibit automated access even for public pages; sites may change or add bot protection | Legal exposure; data gaps | D11 guardrails; per-retailer terms review recorded before enable; personal, non-commercial, low-volume use; adapters default off; manual price entry as fallback; prefer official feeds/APIs if offered |
| 2 | RedMart / Cold Storage pages are JS-rendered | Adapter may need headless browser (cost, Edge Function limits) | Prefer embedded JSON/JSON-LD; if a store needs a headless browser, run that adapter in GitHub Actions instead of an Edge Function; else mark unsupported (separate decision) |
| 2a | Edge Function runtime, memory and invocation limits constrain scraping and long extractions | Truncated batches, missed nightly run | Keep scraping light (small batches, resumable via job queue); verify current limits; move heavy adapters to Actions |
| 2b | Public repo exposes the scraping plan | Retailers or others see which stores are scraped | Only store names are public; selectors, endpoints and settings live in the `scraper_adapter` config table (D21); adapters default off |
| 3 | OCR accuracy on SG thermal receipts (faded, crumpled, long receipts, abbreviated names like "FP CHKN BRST", weighed items, "2 @ 3.95") | Low auto-approve rate; review burden | Golden-receipt suite; multi-row item rules in prompt; aliases learned per retailer make R4 pass over time; target ≥ 60 % auto-approve after 2 months (to be measured) |
| 4 | Long receipts > 1 image | Partial extraction | Allow multi-page capture (`document` group) - schema change TBD; `documentQuality.truncated` forces review |
| 5 | GST-inclusive vs exclusive and 5-cent cash rounding | False reconciliation failures | Explicit `gstMode` and `rounding` adjustment in schema |
| 6 | Shared product catalogue across households | A household-created product visible to others | Acceptable (product facts only); revisit if Nooki ever becomes multi-tenant SaaS |
| 7 | Equivalence groups are subjective | Misleading "equivalent" comparisons | Always labelled; base unit must match; engine uses exact by default |
| 8 | No inventory data | Replenishment over/under-estimates | Wording rules; "I still have some" snooze on shopping items (open question: store as event?) |
| 9 | Open Food Facts coverage of SG house brands (FairPrice, Pasar) is low | Many manual creations | Receipt-based matching first; consider paid provider later via `BarcodeProvider` |
| 10 | Membership/app-only prices (LinkPoints, Sheng Siong app deals) | Over-optimistic `C` | Counted only for programs listed on the household |
| Open | Email forwarding (deferred, D14) - inbound address design | | Later phase |
| Open | Do appliance sale windows belong in config or a table? | | Config in v1 |
| Open | Should a member be able to delete a purchase outright, or only soft-delete? | | v1: soft delete only, audited |
