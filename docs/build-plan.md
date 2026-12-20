# Nooki Build Task Plan v1.0

Date: 17 Nov 2026. Inputs: `decisions.md` (D1-D21), `product-spec.md`, `functional-spec.md` (function IDs), `architecture.md`. Scope: production build of MVP1 (detailed), then MVP2 to Phase 5 (epics only).

## 0. Conventions

**Model policy**
- **Haiku**: simple, repetitive, well-defined, minimal reasoning (config, seed data, boilerplate CRUD, copy).
- **Sonnet**: standard implementation, features, refactoring, tests, moderate debugging.
- **Opus**: architecture decisions, hard debugging, ambiguous requirements, system-wide impact (RLS, extraction pipeline and reconciliation, Buy Now correctness, dedupe/idempotency).
- **Fable**: not available on this account. Optional escalation target only, if it becomes available.

**Escalation policy**
1. A task is reviewed against its acceptance criteria (tests green plus reviewer check).
2. Two failed review rounds on the same task move it up one tier (Haiku to Sonnet to Opus). Failed means acceptance criteria unmet or a regression found.
3. A failed round at Opus: stop, write down the blocker, and ask the owner. Fable is optional only if available.
4. Any task touching RLS, money, dedupe or idempotency gets an Opus review even when built by Sonnet.
5. Never change a pre-registered rule (D15 auto-approval, tolerances, thresholds) to make a test pass. Fix the code or raise a decision.

**Definition of done (every task):** typecheck, lint (including module boundaries via dependency-cruiser) and unit tests pass; acceptance criteria demonstrated by a test; no household data readable across households; migrations apply cleanly from empty.

**Sizing:** S under half a day, M about 1 day, L 2-3 days. Task IDs refer to `functional-spec.md` function IDs.

## 1. MVP1 task list

### Wave 0 foundations

**T-01 Repo scaffold**
- Next.js App Router + TS + Tailwind, Vitest, ESLint with `no-restricted-imports`, dependency-cruiser config for the module layout in architecture section 2, `output: 'export'` static build config, GitHub Actions CI (typecheck, lint, unit, build). Deploy is T-35.
- Deps: none. Functions: PLAT-05 (partial). Size S, risk low. **Haiku** - boilerplate with a known layout.
- Accept: CI green on empty app; a deliberate `consumables` to `durables` import fails lint; static export builds (`out/`).
- Artifact: repo skeleton, `.github/workflows/ci.yml`, `.dependency-cruiser.cjs`, `src/core/` boundary rule (core imports nothing outside core).

**T-02 Supabase local and environment wiring**
- Supabase CLI project setup: `supabase init`, local stack, link to the free-plan project (`ap-southeast-1`), `supabase/functions/` skeleton with import map to `src/core`, `.env.example` (anon key and URL only), typed env loader, pgTAP harness (`supabase test db`) in CI.
- Deps: none. Functions: HH-05 (infra). Size S, risk low. **Haiku** - configuration only.
- Accept: `supabase db reset` and a trivial pgTAP test pass locally and in CI; missing env var fails fast.
- Artifact: `supabase/config.toml`, `supabase/functions/_shared/`, `src/lib/env.ts`, CI job.

### Wave 1

**T-03 Core lib (money, dates, units, errors, logger, zod)**
- Integer-cent money, SGD `S$x.xx` formatting, SGT date parsing, unit-price basis helpers, error types, structured logger.
- Deps: T-01. Functions: PLAT-06. Size M, risk med. **Sonnet** - standard, test-driven; money is well specified.
- Accept: property tests show no float drift; formatting always 2 decimals; 9% GST helpers match architecture 5.1.2 formulas.
- Artifact: `src/lib/{money,dates,units,errors,logger,zod}`.

**T-04 Schema A: household, members, invites, config, catalogue reference**
- Enums, `household`, `member`, `invite`, `app_config`, `retailer`, `category`, `product`, `product_barcode`, `equivalence_group`, `product_alias` (architecture 3.1-3.3).
- Deps: T-02. Functions: HH-01..03, CAT-01, BAR-03. Size M, risk high. **Opus** - foundational schema, system-wide impact.
- Accept: migration applies from empty; CHECK constraints reject bad pack/measurement basis; one barcode maps to one variant; many barcodes per product allowed.
- Artifact: `supabase/migrations/0001_*.sql`.

**T-12 App shell, PWA and design tokens**
- Layout: bottom tabs on phone, sidebar on desktop; nav (Home, Groceries, Appliances, Shopping, Insights, Settings); manifest and service worker; chosen visual variant (D7) tokens; empty states.
- Deps: T-01. Functions: PLAT-05, HOME-01 (shell). Size M, risk low. **Sonnet** - standard UI.
- Accept: installable; phone viewport shows bottom tabs, desktop shows sidebar; Lighthouse PWA check passes.
- Artifact: `src/app/(app)/layout.tsx`, `src/components/*`.

### Wave 2

**T-05 Schema B: receipts, extraction, purchases, jobs, audit, Telegram, caches**
- `document` (UNIQUE household+sha256), `receipt`, `extraction_run`, `extracted_line`, `review_line`, `receipt_adjustment`, `purchase`, `purchase_line` (`UNIQUE purchase.receipt_id`), `job`, `audit_log`, `notification_channel`, `telegram_update`, `barcode_lookup_cache`, `tracked_product` (architecture 3.4-3.9).
- Deps: T-04. Functions: REV-04, PLAT-01, PLAT-04 (schema). Size L, risk high. **Opus** - raw/verified separation and idempotency keys are structural.
- Accept: migrations apply; duplicate hash insert rejected; second commit for one receipt fails; `purchase*` rows cannot reference an unapproved receipt.
- Artifact: `supabase/migrations/0002_*.sql`, regenerated DB types.

**T-10 Authentication**
- Supabase Auth magic link (+ passkey), client-side session handling (supabase-js), sign-in/out, client route guards (RLS is the real barrier, no server middleware on a static site).
- Deps: T-02, T-03. Functions: HH-04. Size M, risk med. **Sonnet** - standard integration.
- Accept: no session means redirect and no data; session cookie refresh works on Server Components and Actions.
- Artifact: `src/app/(auth)/*`, `src/lib/db/server.ts`.

**T-14 AI provider abstraction and Claude adapter**
- `ExtractionProvider` and `Explainer` interfaces, Claude adapter with structured output (extraction JSON schema v1 from architecture 5.1.1), prompt versioning, provider/model/prompt version recorded per result, fake provider for tests.
- Deps: T-03. Functions: PLAT-03, EXT-01 (adapter). Size M, risk med. **Sonnet** - well-specified adapter.
- Accept: result row carries provider, model, prompt version; schema-invalid output rejected by zod; refusal mapped to `refused`; fake provider drives tests.
- Artifact: `src/adapters/extraction/claude.ts`, `src/adapters/contracts.ts`, schema file.

**T-16 Deterministic reconciliation**
- Pure functions per architecture 5.1.2 in integer cents: `line_arith`, `total_reconciles` (+-1 cent), `gst_plausible` (warning only), exclusive/inclusive GST modes, receipt-level adjustments.
- Deps: T-03. Functions: EXT-02. Size M, risk high. **Opus** - money correctness drives auto-approval.
- Accept: table-driven tests incl. S$0.01 pass and S$0.02 fail edges; exclusive and inclusive GST; discounts; rounding of 9/109; 100% of branches covered.
- Artifact: `src/modules/consumables/receipts/reconcile.ts` + tests.

### Wave 3

**T-06 RLS policies, storage policies and RPCs**
- `app.is_member()`, policies generated for every household-owned table, service-role-only tables, reference-table rules, `accept_invite()` RPC, last-member-removal trigger, `household-docs` and `scrape-evidence` bucket policies (architecture 4).
- Deps: T-04, T-05. Functions: HH-05, HH-03, PLAT-02. Size L, risk high. **Opus** - RLS errors are silent cross-household leaks.
- Accept: every household-owned table has RLS enabled and policies; no role checks (D16); direct bucket insert by client is denied; invite token validated server-side.
- Artifact: `supabase/migrations/0003_rls.sql`.

**T-07 Audit and immutability triggers**
- Trigger-written `audit_log` (entity, member, time, before, after, reason); append-only; immutability for `extraction_run`/`extracted_line`; recompute-job enqueue on purchase edits.
- Deps: T-05. Functions: PLAT-01, REV-06 (DB side). Size M, risk high. **Opus** - financial integrity.
- Accept: edit of an approved purchase writes before/after; UPDATE/DELETE on `audit_log` refused even for members; raw extraction rows cannot be updated.
- Artifact: `supabase/migrations/0004_audit.sql`.

**T-09 Seed data**
- Retailers (FairPrice, Sheng Siong, Cold Storage, Giant, RedMart) with name aliases, categories, default `app_config` (thresholds, models, rule parameters), demo-free.
- Deps: T-05. Functions: CAT-01, CAT-03 (support). Size S, risk low. **Haiku** - static data.
- Accept: `supabase db reset` loads seed; alias "NTUC FAIRPRICE" resolves to fairprice.
- Artifact: `supabase/seed.sql`.

**T-13 Job queue and drain Edge Function**
- `enqueue()`, claim with `FOR UPDATE SKIP LOCKED`, lock reclaim after 5 min, backoff `2^attempts*30s` (cap 1 h), dead-lettering, idempotency keys, `jobs-drain` Edge Function with shared secret (Supabase secret), `pg_cron` + `pg_net` every minute, direct-invoke fast path from enqueueing functions, error visibility.
- Deps: T-05, T-03. Functions: PLAT-04. Size L, risk high. **Opus** - concurrency and idempotency.
- Accept: two concurrent workers never run the same job; a crashed job is reclaimed; same idempotency key enqueues once; failure retries then ends `dead` and is visible; drain rejects a wrong secret.
- Artifact: `src/modules/platform/jobs/*`, `supabase/functions/jobs-drain/index.ts`, migration `0005_jobs.sql`.

**T-18 Product matching**
- Order per architecture 5.2: barcode, alias exact, trigram >=0.85 (suggest only), LLM top-3 from supplied candidates (suggest only), none. Records `ident_source`, `match_type`, confidence; confirmed choices upsert alias.
- Deps: T-05. Functions: CAT-03, BAR-05, BAR-06. Size M, risk med. **Sonnet** - defined algorithm.
- Accept: prior mapping auto-matches as "prior mapping"; fuzzy and LLM matches never count as known; model cannot return a product not in the candidate list.
- Artifact: `src/modules/consumables/matching/*`.

### Wave 4

**T-08 pgTAP isolation and integrity suite**
- For every table: user of household B sees zero rows of household A and cannot write; storage isolation; audit and immutability tests.
- Deps: T-06, T-07. Functions: HH-05, PLAT-01, PLAT-02. Size M, risk med. **Sonnet** - test authoring (Opus reviews per policy).
- Accept: suite iterates the catalogue of household-owned tables and fails if a new table lacks RLS; runs in CI.
- Artifact: `supabase/tests/rls_*.sql`.

**T-11 Household management UI and actions**
- Create household, switch active household, invite link/email, accept, remove member (not last), settings page.
- Deps: T-06, T-10, T-12. Functions: HH-01, HH-02, HH-03. Size M, risk med. **Sonnet** - standard CRUD via supabase-js under RLS (Edge Function only for invites).
- Accept: user in two households sees only the active one's data; two members can perform every action; removed member loses access immediately.
- Artifact: `src/modules/platform/household/*`, settings routes.

**T-15 Document upload and private storage**
- `receipt-ingest` Edge Function creates `document` row and signed upload URL; `confirmUpload`; MIME whitelist, 20 MB limit, sha256 dedupe; HEIC to JPEG conversion (client-side before upload); PDF password detection; 5-minute signed read links.
- Deps: T-06, T-10. Functions: CAP-02, CAP-03, PLAT-02, REV-04 (file hash). Size M, risk med. **Sonnet** - standard feature.
- Accept: unsupported type rejected and nothing stored; same file twice yields one receipt and a message; password PDF refused with message; unauthenticated URL denied.
- Artifact: `src/modules/platform/documents/*`.

**T-17 Normalise and semantic dedupe**
- Retailer alias resolution, SGT date parse, line `kind` (bag charge as fee), seed `review_line` (only if `edited_by is null`), receipt adjustments, semantic duplicate (retailer+receipt no.+date, or retailer+time+-3 min+total), override audited.
- Deps: T-05, T-09, T-03. Functions: REV-04, EXT-01 (post-processing). Size M, risk high. **Opus** - dedupe and idempotent re-seeding.
- Accept: Telegram+upload of one receipt flags the second as duplicate and never auto-approves; re-run does not overwrite member edits; re-processing never creates a second purchase.
- Artifact: `src/modules/consumables/receipts/normalise.ts`, `dedupe.ts`.

**T-25 Catalogue management**
- Product CRUD with brand, category, pack size, measurement basis; variants; equivalence "alternative" vs "exact"; search; manual create with optional barcode.
- Deps: T-06, T-09, T-12. Functions: CAT-01, BAR-03, BAR-04. Size M, risk low. **Sonnet** - standard CRUD (Haiku for form boilerplate if split).
- Accept: two pack sizes are distinct variants; alternative never labelled exact; created product with barcode resolves on re-scan with source "manual".
- Artifact: `src/modules/platform/catalogue/*`, UI.

### Wave 5

**T-19 Auto-approval and commit transaction**
- D15 rules R1-R4 stored in `receipt.approval_checks`; commit in one transaction (purchase, lines with pro-rata `allocated_adjustment` and remainder-cent rule, alias upserts, status, tracked suggestions, recompute jobs); member approve with `version` optimistic lock and explicit mismatch acknowledgement audited.
- Deps: T-16, T-17, T-18, T-07. Functions: REV-03, REV-05, REV-04. Size L, risk high. **Opus** - core product decision rule and transactional correctness.
- Accept: all four rules true yields auto-approved with no human action; unmatched line goes to review with reason; 100% model confidence plus S$0.02 mismatch goes to review; two concurrent approvals yield one purchase; allocated adjustments sum exactly to the discount.
- Artifact: `src/modules/consumables/receipts/{approve,commit}.ts`.

**T-21 Capture UI**
- Camera capture (multi-page), image and PDF upload, local retry queue for failed uploads without duplicates, processing state.
- Deps: T-12, T-15. Functions: CAP-01, CAP-02, CAP-03. Size M, risk med. **Sonnet** - standard feature.
- Accept: failed upload is kept locally and retried without creating a duplicate; receipt appears as processing; clear error for unsupported file.
- Artifact: `src/app/(app)/groceries/capture/*`.

**T-26 Barcode scan and resolution**
- Check-digit validation and GTIN-14 normalisation; resolver chain (product_barcode, cache TTLs, Open Food Facts adapter with descriptive UA, paid provider interface stub); draft proposal and confirmation; scan UI; provenance display.
- Deps: T-25, T-03. Functions: BAR-01, BAR-02, BAR-03, BAR-06. Size M, risk med. **Sonnet** - defined flow.
- Accept: cached barcode makes no external call; OFF hit stored with source `open_food_facts` and confidence; invalid check digit prompts rescan; no hit offers BAR-04/BAR-05.
- Artifact: `src/adapters/barcode/open-food-facts.ts`, resolver, scan UI.

**T-27 Telegram webhook and ingest**
- `telegram-webhook` Edge Function: webhook secret check, `telegram_update` idempotency (`ON CONFLICT DO NOTHING`), chat and sender verification, photo/PDF fetch job `tg_fetch`, enters pipeline with `capture_channel='telegram'`, 1 s response, `/link` and `/me` code flows (hashed, 10-min expiry).
- Deps: T-13, T-15, T-06. Functions: CAP-05. Size L, risk high. **Opus** - replay safety, identity mapping and security.
- Accept: replayed `update_id` is a no-op; unlinked chat or unknown sender stores nothing and gets linking instructions; wrong secret returns 401; receipt has source telegram and sender recorded.
- Artifact: `supabase/functions/telegram-webhook/index.ts`, `supabase/functions/_shared/telegram-ingest.ts`.

### Wave 6

**T-20 Extraction job pipeline**
- Job `extract:{receipt_id}` wiring: provider call, store raw `extraction_run`/`extracted_line`, retry once on schema-invalid then `needs_review` ("extraction failed"), refusal handling, normalise, reconcile, match, dedupe, auto-approve or review, notify.
- Deps: T-13, T-14, T-15, T-19. Functions: EXT-01, EXT-02, REV-03, REV-04. Size L, risk high. **Opus** - pipeline-wide ordering, failure paths, idempotency.
- Accept: with fake provider: clean receipt becomes auto-approved purchase; schema-invalid twice goes to review "extraction failed"; re-extraction adds a new run and keeps the old; raw data never appears in history; replaying the job creates no second purchase.
- Artifact: `src/modules/consumables/receipts/jobs.ts`.

**T-22 Manual purchase entry**
- Form for retailer, date, lines, discounts, tax, total; same reconcile and approval path with source "manual".
- Deps: T-12, T-19. Functions: CAP-04. Size M, risk med. **Sonnet** - form over existing services.
- Accept: lines not summing to total (+-S$0.01) go to review with mismatch shown; valid entry is auto-approval eligible.
- Artifact: `src/app/(app)/groceries/new/*`.

**T-23 Review queue and review/approve UI**
- Queue (oldest first, reason chips), side-by-side original and editable lines, low-confidence highlight, product pick/create, live rule results, approve/reject, explicit mismatch override with reason, optimistic-lock conflict message.
- Deps: T-12, T-19, T-25. Functions: REV-01, REV-02, REV-05, CAT-03. Size L, risk med. **Sonnet** - large but standard UI.
- Accept: auto-approved receipts not in queue; line edit audit-logged; Approve blocked until reconciled or override given; reject creates no purchase.
- Artifact: `src/app/(app)/groceries/review/*`.

**T-29 Dashboard queries and rising-price rule**
- Aggregates per product (count, total qty, last date, lowest/avg/highest unit price with retailer and date), filters (date, category, brand, retailer), default sort by purchase count, rising-price rule (parameters in architecture), history excludes unapproved.
- Deps: T-19. Functions: DASH-01, DASH-02, DASH-04, CAT-02. Size M, risk med. **Sonnet** - SQL and services with tests.
- Accept: retailer filter recomputes from that retailer only; receipt in review excluded; infrequent product never flagged; flagged product shows first/last price and dates.
- Artifact: `src/modules/consumables/dashboard/*`.

### Wave 7

**T-24 Edit approved purchase and audit view**
- Edit UI for approved purchases, per-record audit history, aggregates recompute.
- Deps: T-23, T-07. Functions: REV-06, PLAT-01. Size M, risk med. **Sonnet**.
- Accept: price change updates dashboard stats and shows who/when/before/after.
- Artifact: purchase detail and audit panel.

**T-28 Notifier adapter and Telegram settings**
- `Notifier` interface, Telegram implementation, Settings: generate link codes, link chat/member, test message; outcome replies (received, auto-approved, needs review) with deep link.
- Deps: T-27, T-11, T-20. Functions: NOTIF-06, CAP-05. Size M, risk med. **Sonnet**.
- Accept: sender receives outcome for each result; adapter swappable by interface (fake in tests).
- Artifact: `src/adapters/notifier/telegram.ts`, settings UI.

**T-30 Dashboard UI, product detail and price chart**
- Product list (search, sort, filters, empty state with reset), product detail with purchases and unit-price chart showing pack size and basis, points linking to receipts, no trend line under 2 points.
- Deps: T-29, T-12. Functions: DASH-01, DASH-02, DASH-03, DASH-04. Size M, risk low. **Sonnet**.
- Accept: 5 purchases give 5 linked points; empty filter state offers reset; pack size and basis shown beside every unit price.
- Artifact: `src/app/(app)/groceries/*`.

**T-31 Home screen**
- Cards: frequent products, rising prices, review queue count; later-phase cards hidden until data exists.
- Deps: T-29, T-12. Functions: HOME-01. Size S, risk low. **Sonnet**.
- Accept: no price cards or zeros when no market data.
- Artifact: `src/app/(app)/home/*`.

**T-32 Golden receipt set and live extraction eval**
- Fixture set of >=20 anonymised real SG receipts (owner supplied) hand-labelled to the extraction schema, mixed retailers, photos and PDFs, incl. discounts and bag charges; harness measuring field accuracy, reconciliation pass rate and auto-approval rate; `@live` flag; baseline recorded.
- Deps: T-14, T-20 (+ owner receipts). Functions: EXT-01, EXT-02, REV-03. Size M, risk high. **Sonnet** builds harness; **Opus** analyses failures and prompt changes.
- Accept: harness runs offline against stored responses and live on demand; report lists per-field accuracy; no prompt/model change merges with regression.
- Artifact: `tests/fixtures/receipts/*`, `tests/golden/*`, baseline report.

**T-34 Health, observability and Supabase keep-alive**
- `health` Edge Function, structured logs, job and error dashboard in Settings, nightly pg_cron job that keeps the free project active, usage-vs-free-limit panel (DB and storage size).
- Deps: T-13, T-02. Functions: PLAT-04 (visibility). Size S, risk low. **Haiku** - config.
- Accept: health function returns OK; service-role key absent from the built site (CI grep check); failed jobs visible; nightly job runs without gaps.
- Artifact: `supabase/functions/health/index.ts`, settings system page.

**T-35 GitHub Pages deploy workflow**
- `.github/workflows/pages.yml`: on push to default or prototype branch, build static export, upload Pages artifact, deploy; set `basePath`/`assetPrefix` for `https://<owner>.github.io/<repo>/`; inject only `NEXT_PUBLIC_SUPABASE_URL` and anon key at build.
- Deps: T-01. Functions: PLAT-05 (deploy). Size S, risk low. **Haiku** - config. (Owner sets Pages source to "GitHub Actions".)
- Accept: push produces a live site at the Pages URL; deep links and PWA manifest work under the base path; build contains no secret.
- Artifact: `.github/workflows/pages.yml`.

**T-36 Weekly backup workflow**
- `.github/workflows/backup.yml`: weekly schedule runs `pg_dump` against the Supabase DB (connection string in Actions secret), encrypts it and stores it as an encrypted artifact or uploads to the owner's Drive; optional `household-docs` sync; documented restore drill.
- Deps: T-02. Functions: PLAT-04 (ops). Size S, risk med. **Sonnet** - scripting plus secrets handling.
- Accept: scheduled and manual runs produce an encrypted dump; restore into a scratch project passes smoke test; no plaintext dump in logs or public artifacts.
- Artifact: `.github/workflows/backup.yml`, `docs/restore.md` (if requested).

**T-37 Secrets checklist and secret-scan CI check**
- Secrets checklist (what goes where: Supabase secrets vs GitHub Actions secrets vs never); CI job that fails if a key-looking string is committed (Anthropic `sk-ant-`, Telegram token pattern, JWT/service-role patterns, `.env` files); lint rule: no non-`NEXT_PUBLIC_` secret env var read anywhere in `src/`; workflows with secrets never run on forked PRs.
- Deps: T-01, T-02. Functions: PLAT-05 (security). Size S, risk med. **Sonnet** (Opus review per policy: secrets).
- Accept: a planted fake key fails CI; the built site contains only the anon key; checklist reviewed by owner.
- Artifact: `.github/workflows/secret-scan.yml`, `docs/secrets-checklist.md` (if requested).

### Wave 8

**T-33 End-to-end tests and release gate**
- Playwright against local Supabase and the static build (or the deployed Pages site): capture, review, approve, dashboard; Telegram replay; duplicate; RLS via two users.
- Deps: T-21, T-23, T-30, T-28. Functions: all MVP1 acceptance paths. Size M, risk med. **Sonnet**.
- Accept: green on preview; all MVP1 function acceptance criteria mapped to a test in a coverage table.
- Artifact: `tests/e2e/*`, coverage table.

## 2. Dependency graph

```mermaid
flowchart TD
  T01 --> T03; T01 --> T12; T02 --> T04; T02 --> T10; T03 --> T10
  T04 --> T05; T03 --> T14; T03 --> T16
  T04 --> T06; T05 --> T06; T05 --> T07; T05 --> T09; T05 --> T13; T03 --> T13; T05 --> T18
  T06 --> T08; T07 --> T08
  T06 --> T11; T10 --> T11; T12 --> T11
  T06 --> T15; T10 --> T15
  T05 --> T17; T09 --> T17; T03 --> T17
  T06 --> T25; T09 --> T25; T12 --> T25
  T16 --> T19; T17 --> T19; T18 --> T19; T07 --> T19
  T12 --> T21; T15 --> T21
  T25 --> T26; T03 --> T26
  T13 --> T27; T15 --> T27; T06 --> T27
  T13 --> T20; T14 --> T20; T15 --> T20; T19 --> T20
  T12 --> T22; T19 --> T22
  T12 --> T23; T19 --> T23; T25 --> T23
  T19 --> T29
  T23 --> T24; T07 --> T24
  T27 --> T28; T11 --> T28; T20 --> T28
  T29 --> T30; T12 --> T30
  T29 --> T31; T12 --> T31
  T14 --> T32; T20 --> T32
  T13 --> T34; T02 --> T34
  T01 --> T35; T02 --> T36; T01 --> T37; T02 --> T37
  T21 --> T33; T23 --> T33; T30 --> T33; T28 --> T33
```

## 3. Parallel waves

Tasks in a wave touch disjoint paths. Migrations are separate numbered files (`0001`-`0005`); rebase the number on merge, never edit another task's file.

| Wave | Tasks | Disjoint because |
|---|---|---|
| 0 | T-01, T-02 | repo root config vs `supabase/` |
| 1 | T-03, T-04, T-12 | `src/lib` / `supabase/migrations/0001` / `src/components` + layout |
| 2 | T-05, T-10, T-14, T-16 | migration 0002 / `src/app/(auth)` / `src/adapters/extraction` / `consumables/receipts/reconcile.ts` |
| 3 | T-06, T-07, T-09, T-13, T-18 | migrations 0003, 0004, seed, `platform/jobs` + 0005, `consumables/matching` |
| 4 | T-08, T-11, T-15, T-17, T-25 | `supabase/tests` / `platform/household` / `platform/documents` / `receipts/{normalise,dedupe}` / `platform/catalogue` |
| 5 | T-19, T-21, T-26, T-27 | `receipts/{approve,commit}` / capture UI / barcode / telegram ingest |
| 6 | T-20, T-22, T-23, T-29 | `receipts/jobs.ts` / manual entry UI / review UI / `consumables/dashboard` |
| 7 | T-24, T-28, T-30, T-31, T-32, T-34 | purchase detail / notifier + settings / groceries UI / home UI / `tests/golden` / `functions/health` |
| 0-1 (config) | T-35, T-36, T-37 | `pages.yml` / `backup.yml` / `secret-scan.yml`; schedule any time after their deps |
| 8 | T-33 | `tests/e2e` |

## 4. Verification gates

| Gate | After | Must pass before next wave |
|---|---|---|
| G0 | W0 | CI green; boundary lint demonstrably fails on a bad import; pgTAP harness runs |
| G1 | W1 | Money/date/unit unit tests; migration 0001 applies from empty; PWA installs, bottom tabs vs sidebar |
| G2 | W2 | Migration 0002 applies; reconciliation table tests 100% branch coverage; fake-provider extraction returns schema-valid result; auth gate blocks anonymous |
| G3 | W3 | **RLS isolation test (pgTAP): household B sees zero rows of household A on every table, and cannot write**; audit and immutability tests; job queue concurrency test (no double-run, reclaim, dead-letter); matching tests |
| G4 | W4 | RLS suite in CI and fails on a table lacking RLS; same-file upload yields one receipt; semantic dedupe cases; two-household switching shows only active data |
| G5 | W5 | D15 rule tests (all four rules, S$0.01 and S$0.02 edges, confidence ignored); concurrent-approve test; Telegram replay and unlinked-sender tests; barcode cache/OFF tests |
| G6 | W6 | Integration (fake provider, local Supabase): upload to auto-approved purchase, schema-invalid to review, job replay creates no duplicate; dashboard excludes unapproved |
| G7 | W7 | **Golden receipt set (>=20 real SG receipts): record baseline field accuracy, reconciliation pass rate, auto-approval rate; no auto-approved receipt in the set has a wrong total or line price (auto-approval error target <=2%)**; audit view; Telegram outcome messages; service key not in client bundle; secret-scan CI green; backup workflow has run once |
| G8 | W8 | Pages deploy live; Playwright E2E green on local Supabase + static build; every MVP1 function acceptance criterion mapped to a test; owner walkthrough sign-off; prepare success-metric measurement (auto-approval rate target >=60%) |

## 5. MVP2 to Phase 5 outline

Models: Opus for correctness-critical engines, Sonnet for features, Haiku for boilerplate adapters/config.

### MVP2 Price intelligence

| Epic | Functions | Depends on | Model |
|---|---|---|---|
| Retailer terms review and per-retailer enable gate (owner) | PRICE-05, PRICE-06 | MVP1 | Owner + Sonnet (checklist) |
| Scraper framework (Edge Function `scraper-run`; heavy adapters in GitHub Actions): rate limiter (DB clock, >=3 s), robots.txt, tracked-only, kill switch, scrape runs, evidence storage, per-store settings in `scraper_adapter` config table (not in repo) | PRICE-05, PRICE-06, PRICE-07 | MVP1, job queue | Opus |
| Five retailer adapters + HTML fixtures + weekly canary | PRICE-01 | scraper framework | Sonnet (Haiku for fixtures) |
| Price observations schema/RLS (household-null reference rows) | PRICE-01, PRICE-02 | MVP1 schema | Opus |
| Unit-price normalisation and exact/alternative comparison | PRICE-03, PRICE-04 | observations, catalogue | Opus |
| Household vs market views, DASH-05, source/timestamp UI | PRICE-02, DASH-05 | observations | Sonnet |
| Buy Now engine g1.0 (table-driven), explanation with number-check and template fallback, verdict history | BUY-01..04 | normalisation, observations | Opus (engine), Sonnet (UI/explainer) |
| Telegram price-drop alerts (>=10%), per-type toggles | NOTIF-01, NOTIF-02 | Buy Now, notifier | Sonnet |

### Phase 3 Grocery optimisation

| Epic | Functions | Depends on | Model |
|---|---|---|---|
| Replenishment estimates (min history, range) | LIST-02 | MVP1 history | Opus (statistics edge cases) |
| Shared shopping list | LIST-01 | MVP2 prices | Sonnet |
| Smart suggestions with verdicts | LIST-03 | replenishment, Buy Now | Sonnet |
| Basket optimisation (potential savings only) | LIST-04 | prices, list | Opus |
| Spending views and insights | SPEND-01, SPEND-03 | MVP1 purchases | Sonnet |
| Potential vs realised savings ledger | SPEND-02 | Buy Now, purchases | Opus |
| Weekly digest | NOTIF-03 | savings, replenishment | Sonnet |

### Phase 4 Appliance intelligence

| Epic | Functions | Depends on | Model |
|---|---|---|---|
| Durables schema, specs, RLS | APP-01 | MVP2 schema | Opus |
| Appliance catalogue and search (fridges, washers/dryers, ACs) | APP-01 | durables schema | Sonnet |
| Appliance online price adapters | APP-02 | scraper framework | Sonnet |
| In-store manual quote (photo to extraction, labelled) | APP-03 | provider abstraction | Sonnet |
| Shortlist and spec/cost comparison | APP-04, APP-05 | catalogue | Sonnet |
| Appliance Buy Now a1.0 | APP-06 | prices, Buy Now framework | Opus |
| Purchase to asset hand-off | APP-07 | Phase 5 asset register | Sonnet |

### Phase 5 Home asset management

| Epic | Functions | Depends on | Model |
|---|---|---|---|
| Asset register and documents (private storage) | ASSET-01, ASSET-02 | durables schema | Sonnet |
| Warranty tracking and alerts | ASSET-03, NOTIF-04 | register, notifier | Sonnet |
| Maintenance and service history, reminders | ASSET-04, NOTIF-05 | register | Sonnet |
| Asset insights | ASSET-05 | register | Haiku |

## 6. Owner prerequisites

| # | Needed | By | Used for |
|---|---|---|---|
| 1 | Supabase project, free plan (region `ap-southeast-1`), URL, anon key, service-role key, DB password; enable `pg_cron`, `pg_net`; install Supabase CLI | T-02 / W0 | Database, auth, storage, Edge Functions, jobs |
| 2 | Anthropic API key with prepaid credits (and approval of model and monthly budget); stored as Supabase secret, never in repo | T-14 / W2 | Receipt extraction (D8) |
| 3 | Telegram bot token from BotFather (free), plus bot username; webhook secret chosen; stored as Supabase secret | T-27 / W5 | Telegram capture (D14) |
| 4 | Make the GitHub repo `Vibe-coder-Milo/TEGO` public; set Pages source to "GitHub Actions"; add Actions secrets (DB connection string for backup, etc.) | T-35, T-36, T-37 | Hosting (D19), public repo (D21) |
| 5 | At least 20 (target 30+) real SG receipts across FairPrice, Sheng Siong, Cold Storage, Giant, RedMart (photos and e-receipt PDFs), personal details redacted; consent to use as test fixtures | T-32 / W7 | Golden set; accuracy gate |
| 6 | Chosen Home-screen visual variant (D7) | T-12 / W1 | Design tokens |
| 7 | Retailer terms review per retailer (D11) before any scraper is enabled; scraper settings entered in the config table, not committed | MVP2 start | Scraping legality gate |
| 8 | Confirmation of D13 thresholds, GST handling assumptions, and custom domain decision (optional; default is the github.io URL) | before MVP2 / launch | Alerts, production URL |
